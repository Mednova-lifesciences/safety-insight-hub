from __future__ import annotations

import asyncio
import hashlib
import html
import logging
import re
import uuid
from datetime import datetime, timezone
from calendar import monthrange
from typing import Literal, Optional
from urllib.parse import urljoin, urlparse

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, HttpUrl

from ..dependencies import AuthenticatedUser, get_current_user
from ..db import get_supabase_client
from ..product_search import (build_product_search_query, classify_product_match, load_product_search_profile, is_device_profile, product_brands, product_ingredients, qualified_search_terms)

logger = logging.getLogger(__name__)
router = APIRouter()

MAX_RESULTS = 25
SOURCE_SEARCH_TIMEOUT_SECONDS = 10.0
HTTP_TIMEOUT = httpx.Timeout(20.0, connect=8.0)
SOURCE_HTTP_TIMEOUT = httpx.Timeout(SOURCE_SEARCH_TIMEOUT_SECONDS, connect=4.0)
NCBI_EMAIL = ""


class MonitorRequest(BaseModel):
    product_id: Optional[str] = None
    product: str = Field(min_length=1, max_length=300)
    synonyms: list[str] = Field(default_factory=list)
    sources: list[str] = Field(default_factory=lambda: ["pubmed", "europepmc"])
    from_date: Optional[str] = None
    to_date: Optional[str] = None


class EvidenceRecord(BaseModel):
    internal_id: str
    source_name: str
    source_type: Literal["SCIENTIFIC_LITERATURE", "REGULATORY_SAFETY_UPDATE", "PUBLIC_ADVERSE_EVENT", "RECALL_FSN", "CLINICAL_TRIAL"]
    evidence_class: Literal["OFFICIAL_REGULATORY", "PEER_REVIEWED_SCIENCE", "PASSIVE_SURVEILLANCE", "CLINICAL_TRIAL"]
    evidence_category: str
    source_record_id: Optional[str] = None
    original_url: str
    canonical_url: str
    title: str
    authors: list[str] = Field(default_factory=list)
    publisher: Optional[str] = None
    abstract: Optional[str] = None
    content: Optional[str] = None
    doi: Optional[str] = None
    pmid: Optional[str] = None
    pmcid: Optional[str] = None
    jurisdiction: str = "Global / International"
    publication_date: Optional[str] = None
    retrieved_at: str
    search_query: str
    retrieval_method: str
    full_text_available: bool = False
    extraction_status: Literal["METADATA_ONLY", "ABSTRACT_AVAILABLE", "FULL_TEXT_AVAILABLE", "TEXT_EXTRACTED", "FAILED"]
    duplicate_fingerprint: str
    screening_status: Literal["PENDING", "LIKELY_RELEVANT", "POTENTIALLY_RELEVANT", "NEEDS_HUMAN_REVIEW", "LIKELY_IRRELEVANT", "INCLUDED_IN_PSUR", "EXCLUDED_FROM_PSUR"] = "PENDING"
    signal_status: Literal["NOT_ASSESSED", "POTENTIAL", "UNDER_ASSESSMENT", "ACCEPTED", "NOT_VALIDATED", "MONITOR"] = "NOT_ASSESSED"
    ai_relevance: Optional[str] = None
    ai_rationale: Optional[str] = None
    is_demo: bool = False
    match_class: Optional[Literal["EXACT_PRODUCT", "STRONG_POTENTIAL", "RELATED_PRODUCT", "UNCERTAIN", "IRRELEVANT"]] = None
    matched_identifier: Optional[str] = None
    match_reason: Optional[str] = None
    match_confidence: Optional[float] = None


class SyncSourceStatus(BaseModel):
    source: str
    status: Literal["OPERATIONAL", "SYNCHRONIZING", "TEMPORARILY_UNAVAILABLE", "ERROR", "STALE", "NOT_CONFIGURED"]
    last_successful_retrieval: Optional[str] = None
    latest_source_update: Optional[str] = None
    records_retrieved: int = 0
    new_records: int = 0
    duplicates: int = 0
    message: Optional[str] = None


class MonitoringSyncResponse(BaseModel):
    evidence: list[EvidenceRecord]
    source_status: list[SyncSourceStatus]
    search_query: str
    run_started_at: str
    run_completed_at: str
    product_id: Optional[str] = None
    profile_version: Optional[int] = None
    from_date: Optional[str] = None
    to_date: Optional[str] = None
    source_query_plans: list[dict] = Field(default_factory=list)


class ArticleUrlRequest(BaseModel):
    url: HttpUrl


class ArticleUrlResponse(BaseModel):
    title: str
    authors: list[str] = Field(default_factory=list)
    publication: Optional[str] = None
    publication_date: Optional[str] = None
    doi: Optional[str] = None
    pmid: Optional[str] = None
    text: str
    canonical_url: str
    original_url: str
    extraction_status: Literal["METADATA_ONLY", "ABSTRACT_AVAILABLE", "FULL_TEXT_AVAILABLE", "TEXT_EXTRACTED", "FAILED"]
    error: Optional[str] = None


class SavedEvidenceResponse(BaseModel):
    evidence: list[EvidenceRecord]
    run: Optional[dict] = None


class ManualEvidenceRequest(BaseModel):
    product_id: str = Field(min_length=1)
    title: str = Field(min_length=1, max_length=1000)
    authors: list[str] = Field(default_factory=list)
    publication: Optional[str] = None
    publication_date: Optional[str] = None
    doi: Optional[str] = None
    pmid: Optional[str] = None
    original_url: Optional[str] = None
    abstract: Optional[str] = None
    content: Optional[str] = None


class EvidenceDecisionRequest(BaseModel):
    evidence_id: str = Field(min_length=1)
    inclusion_status: Literal["PENDING_REVIEW", "INCLUDE_IN_PSUR", "EXCLUDE_FROM_PSUR", "CONTEXTUAL_EVIDENCE"]
    reviewer_comment: Optional[str] = None
    psur_interpretation: Optional[str] = None


def _fingerprint(source_name: str, record_id: Optional[str], url: str, title: str) -> str:
    seed = record_id or url or re.sub(r"\W+", " ", title).strip().lower()
    return hashlib.sha256(f"{source_name.lower()}:{seed}".encode("utf-8")).hexdigest()[:32]


def _unique_strings(values: list[str | None]) -> list[str]:
    seen: set[str] = set()
    output: list[str] = []
    for value in values:
        if not value:
            continue
        cleaned = str(value).strip()
        key = cleaned.lower()
        if cleaned and key not in seen:
            seen.add(key)
            output.append(cleaned)
    return output


def _query_term(product: str, synonyms: list[str]) -> str:
    terms = [product, *[s.strip() for s in synonyms if s.strip()]]
    unique = qualified_search_terms(terms) or [product]
    return " OR ".join(f'"{term}"' if " " in term else term for term in unique)


_SAFETY_TITLE_WORDS = ("adverse","safety","toxicity","toxic","overdose","poisoning","side effects","induced","associated","hypersensitivity","pharmacovigilance")


def _literature_query(brands: list[str], ingredients: list[str], field: str) -> str:
    """Articles about the substance, not every article that mentions it.

    Only the newest records are retrieved, so passing mentions would crowd out
    the relevant ones: the substance must be in the title, or in the abstract of
    an article whose title is about safety. A brand counts in a title, or
    beside its substance; alone in an abstract it is often an ordinary word.
    """
    def quoted(terms: list[str]) -> list[str]:
        return ['"' + term.replace('"', "") + '"' for term in terms]
    pubmed = field == "pubmed"
    def title(terms: list[str]) -> str:
        return "(" + " OR ".join(f"{t}[Title]" if pubmed else f"TITLE:{t}" for t in quoted(terms)) + ")"
    def abstract(terms: list[str]) -> str:
        return "(" + " OR ".join(f"{t}[Title/Abstract]" if pubmed else f"TITLE_ABS:{t}" for t in quoted(terms)) + ")"
    parts = [title(ingredients), f"({abstract(ingredients)} AND {title(list(_SAFETY_TITLE_WORDS))})"]
    if brands:
        parts.append(f"({abstract(brands)} AND {abstract(ingredients)})")
    return " OR ".join(parts)


_MARKUP = re.compile(r"</?(?:i|b|u|em|strong|sub|sup|span|p|br|sc|h[1-6]|jats:[a-z-]+)(?:\s[^<>]*)?/?>", re.I)


def _plain_text(value: Optional[str]) -> Optional[str]:
    """Europe PMC returns formatting tags, sometimes escaped, inside titles."""
    if not value:
        return value
    return re.sub(r"\s+", " ", _MARKUP.sub("", html.unescape(html.unescape(value)))).strip()


def _limited(found: object, returned: int) -> Optional[str]:
    """Says so when a source holds more matches than were retrieved."""
    try:
        total = int(str(found))
    except ValueError:
        return None
    if total <= returned:
        return None
    return f"{total} records match; only {returned} were retrieved. Use a shorter date range to see the rest."


async def _pubmed_search(product: str, synonyms: list[str], from_date: Optional[str], to_date: Optional[str], *, query: Optional[str] = None) -> tuple[list[EvidenceRecord], SyncSourceStatus]:
    started = datetime.now(timezone.utc).isoformat()
    term = query or " OR ".join(f'"{term}"[Title/Abstract]' for term in qualified_search_terms([product, *synonyms])) or _query_term(product, synonyms)
    params: dict[str, str] = {
        "db": "pubmed",
        "term": term,
        "retmode": "json",
        "retmax": str(MAX_RESULTS),
        "sort": "publication_date",
        "tool": "SafetyInsightHub",
    }
    if from_date or to_date:
        params["datetype"] = "pdat"
        params["mindate"] = (from_date or "1900-01-01").replace("-", "/")
        params["maxdate"] = (to_date or datetime.now(timezone.utc).date().isoformat()).replace("-", "/")

    headers = {"User-Agent": "SafetyCore/1.0 (global pharmacovigilance monitoring)"}
    try:
        async with httpx.AsyncClient(timeout=SOURCE_HTTP_TIMEOUT, headers=headers) as client:
            search = await client.get("https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi", params=params)
            search.raise_for_status()
            found = search.json().get("esearchresult", {})
            ids = found.get("idlist", [])
            if not ids:
                return [], SyncSourceStatus(source="PubMed", status="OPERATIONAL", last_successful_retrieval=datetime.now(timezone.utc).isoformat(), records_retrieved=0, new_records=0)
            fetch = await client.get(
                "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi",
                params={"db": "pubmed", "id": ",".join(ids), "retmode": "xml", "tool": "SafetyInsightHub"},
            )
            fetch.raise_for_status()

        import xml.etree.ElementTree as ET
        root = ET.fromstring(fetch.text)
        records: list[EvidenceRecord] = []
        retrieved = datetime.now(timezone.utc).isoformat()
        for article in root.findall(".//PubmedArticle"):
            med = article.find("./MedlineCitation")
            art = med.find("./Article") if med is not None else None
            if art is None:
                continue
            pmid = med.findtext("./PMID", "")
            title = "".join(art.find("./ArticleTitle").itertext()).strip() if art.find("./ArticleTitle") is not None else ""
            abstract_parts = ["".join(node.itertext()).strip() for node in art.findall("./Abstract/AbstractText")]
            abstract = "\n".join([part for part in abstract_parts if part]) or None
            authors: list[str] = []
            for author in art.findall("./AuthorList/Author"):
                surname = author.findtext("./LastName", "")
                initials = author.findtext("./Initials", "")
                name = " ".join(part for part in [surname, initials] if part)
                if name:
                    authors.append(name)
            doi = None
            pmcid = None
            for aid in article.findall(".//ArticleId"):
                if aid.get("IdType") == "doi":
                    doi = (aid.text or "").strip() or None
                if aid.get("IdType") == "pmc":
                    pmcid = (aid.text or "").strip() or None
            journal = art.findtext("./Journal/Title")
            date_node = art.find("./Journal/JournalIssue/PubDate")
            publication_date = None
            if date_node is not None:
                year = date_node.findtext("./Year")
                month = date_node.findtext("./Month")
                day = date_node.findtext("./Day")
                publication_date = "-".join([part for part in [year, month, day] if part]) or None
            url = f"https://pubmed.ncbi.nlm.nih.gov/{pmid}/" if pmid else "https://pubmed.ncbi.nlm.nih.gov/"
            records.append(EvidenceRecord(
                internal_id=f"pubmed:{pmid or _fingerprint('PubMed', None, url, title)}",
                source_name="PubMed / NCBI",
                source_type="SCIENTIFIC_LITERATURE",
                evidence_class="PEER_REVIEWED_SCIENCE",
                evidence_category="Scientific Literature",
                source_record_id=pmid or None,
                original_url=url,
                canonical_url=url,
                title=title or "Untitled PubMed record",
                authors=authors,
                publisher=journal,
                abstract=abstract,
                content=abstract,
                doi=doi,
                pmid=pmid or None,
                pmcid=pmcid,
                publication_date=publication_date,
                retrieved_at=retrieved,
                search_query=term,
                retrieval_method="NCBI E-utilities",
                full_text_available=False,
                extraction_status="ABSTRACT_AVAILABLE" if abstract else "METADATA_ONLY",
                duplicate_fingerprint=_fingerprint("PubMed", pmid or None, url, title),
            ))
        return records, SyncSourceStatus(source="PubMed", status="OPERATIONAL", last_successful_retrieval=retrieved, records_retrieved=len(records), new_records=len(records), message=_limited(found.get("count"), len(ids)))
    except httpx.HTTPError as exc:
        logger.warning("PubMed retrieval failed: %s", exc)
        return [], SyncSourceStatus(source="PubMed", status="TEMPORARILY_UNAVAILABLE", last_successful_retrieval=None, records_retrieved=0, message="PubMed could not be reached; no records were retrieved.")
    except Exception as exc:
        logger.exception("PubMed normalization failed")
        return [], SyncSourceStatus(source="PubMed", status="ERROR", records_retrieved=0, message="PubMed returned an unexpected or invalid response.")


async def _europepmc_search(product: str, synonyms: list[str], from_date: Optional[str], to_date: Optional[str],
                            *, timeout: httpx.Timeout = SOURCE_HTTP_TIMEOUT, query: Optional[str] = None) -> tuple[list[EvidenceRecord], SyncSourceStatus]:
    term = query or _query_term(product, synonyms)
    query = term
    if from_date or to_date:
        first = from_date or "2000-01-01"
        last = to_date or datetime.now(timezone.utc).date().isoformat()
        query = f"({term}) AND FIRST_PDATE:[{first} TO {last}]"
    params = {"query": query, "format": "json", "pageSize": str(MAX_RESULTS), "resultType": "core"}
    try:
        async with httpx.AsyncClient(timeout=timeout, headers={"User-Agent": "SafetyCore/1.0 (global pharmacovigilance monitoring)"}) as client:
            response = await client.get("https://www.ebi.ac.uk/europepmc/webservices/rest/search", params=params)
            response.raise_for_status()
            payload = response.json()
        records: list[EvidenceRecord] = []
        retrieved = datetime.now(timezone.utc).isoformat()
        for item in payload.get("resultList", {}).get("result", []):
            pmid = item.get("pmid")
            pmcid = item.get("pmcid")
            title = item.get("title") or "Untitled Europe PMC record"
            doi = item.get("doi")
            abstract = item.get("abstractText") or None
            url = item.get("fullTextUrlList", {}).get("fullTextUrl", [{}])[0].get("url") if item.get("fullTextUrlList") else None
            url = url or (f"https://europepmc.org/article/MED/{pmid}" if pmid else (f"https://europepmc.org/article/PMC/{pmcid}" if pmcid else "https://europepmc.org/"))
            fingerprint = _fingerprint("EuropePMC", pmid or pmcid or None, url, title)
            title = _plain_text(title) or title
            abstract = _plain_text(abstract)
            records.append(EvidenceRecord(
                internal_id=f"europepmc:{pmid or pmcid or fingerprint}",
                source_name="Europe PMC",
                source_type="SCIENTIFIC_LITERATURE",
                evidence_class="PEER_REVIEWED_SCIENCE",
                evidence_category="Scientific Literature",
                source_record_id=pmid or pmcid,
                original_url=url,
                canonical_url=url,
                title=title,
                authors=[str(a) for a in (item.get("authorString") or "").split(",") if a.strip()],
                publisher=item.get("journalTitle"),
                abstract=abstract,
                content=abstract,
                doi=doi,
                pmid=pmid,
                pmcid=pmcid,
                publication_date=item.get("firstPublicationDate"),
                retrieved_at=retrieved,
                search_query=term,
                retrieval_method="Europe PMC REST API",
                full_text_available=bool(item.get("inEPMC") == "Y" and pmcid),
                extraction_status="FULL_TEXT_AVAILABLE" if pmcid else ("ABSTRACT_AVAILABLE" if abstract else "METADATA_ONLY"),
                duplicate_fingerprint=fingerprint,
            ))
        return records, SyncSourceStatus(source="Europe PMC", status="OPERATIONAL", last_successful_retrieval=retrieved, records_retrieved=len(records), new_records=len(records), message=_limited(payload.get("hitCount"), len(records)))
    except httpx.HTTPError:
        return [], SyncSourceStatus(source="Europe PMC", status="TEMPORARILY_UNAVAILABLE", records_retrieved=0, message="Europe PMC could not be reached; no records were retrieved.")
    except Exception:
        logger.exception("Europe PMC normalization failed")
        return [], SyncSourceStatus(source="Europe PMC", status="ERROR", records_retrieved=0, message="Europe PMC returned an unexpected or invalid response.")


def _fda_query(product: str, synonyms: list[str], fields: list[str], date_field: str, from_date: Optional[str], to_date: Optional[str]) -> str:
    terms = qualified_search_terms([product, *synonyms])
    query = " OR ".join(f'{field}:"{term.replace(chr(34), "")}"' for term in terms for field in fields)
    if not query:
        query = f'{fields[0]}:"{product.replace(chr(34), "")}"'
    # openFDA uses only the last term of an OR list that is not in brackets, so
    # every other ingredient of a combination product was silently dropped.
    query = f"({query})"
    if from_date or to_date:
        start = (from_date or "1900-01-01").replace("-", "")
        end = (to_date or datetime.now(timezone.utc).date().isoformat()).replace("-", "")
        query = f"{query} AND {date_field}:[{start} TO {end}]"
    return query


def _fda_date(value: Optional[str]) -> Optional[str]:
    if value and re.fullmatch(r"\d{8}", value):
        try:
            return datetime.strptime(value, "%Y%m%d").date().isoformat()
        except ValueError:
            return None
    return value


def _fda_failure(name: str, exc: httpx.HTTPStatusError) -> SyncSourceStatus:
    # FDA returns a specific NOT_FOUND error for a valid query with no matches.
    # A generic 404 is still a source failure.
    if exc.response.status_code == 404:
        try:
            error = exc.response.json().get("error", {})
            if error.get("code") == "NOT_FOUND" and "no matches" in str(error.get("message", "")).lower():
                return SyncSourceStatus(source=name, status="OPERATIONAL", records_retrieved=0, last_successful_retrieval=datetime.now(timezone.utc).isoformat(), message="The API returned no matches for this specific query.")
        except (ValueError, AttributeError):
            pass
    return SyncSourceStatus(source=name, status="TEMPORARILY_UNAVAILABLE", records_retrieved=0, message=f"{name} returned HTTP {exc.response.status_code}; no records were retrieved.")


async def _openfda_search(product: str, synonyms: list[str], device: bool = False, from_date: Optional[str] = None, to_date: Optional[str] = None) -> tuple[list[EvidenceRecord], SyncSourceStatus]:
    fields = ["device.brand_name", "device.generic_name"] if device else ["patient.drug.medicinalproduct", "patient.drug.openfda.brand_name", "patient.drug.openfda.generic_name"]
    term = _fda_query(product, synonyms, fields, "date_received" if device else "receiptdate", from_date, to_date)
    endpoint = "https://api.fda.gov/device/event.json" if device else "https://api.fda.gov/drug/event.json"
    params = {"search": term, "limit": str(MAX_RESULTS)}
    api_key = __import__("os").getenv("OPENFDA_API_KEY")
    if api_key:
        params["api_key"] = api_key
    try:
        async with httpx.AsyncClient(timeout=SOURCE_HTTP_TIMEOUT, headers={"User-Agent": "SafetyCore/1.0 (public safety monitoring)"}) as client:
            response = await client.get(endpoint, params=params)
            response.raise_for_status()
            payload = response.json()
        records: list[EvidenceRecord] = []
        retrieved = datetime.now(timezone.utc).isoformat()
        for item in payload.get("results", []):
            if device:
                safety_report = item.get("safetyreportid") or item.get("report_number")
                title = " ".join(filter(None, [
                    (item.get("device") or [{}])[0].get("brand_name") if item.get("device") else None,
                    (item.get("device") or [{}])[0].get("generic_name") if item.get("device") else None,
                ])) or "FDA MAUDE device adverse-event record"
                abstract = " ".join(filter(None, [
                    (item.get("device") or [{}])[0].get("device_report_product_code") if item.get("device") else None,
                    item.get("event_description") or item.get("event_type"),
                ])) or None
                url = f"https://open.fda.gov/apis/device/event/" if not safety_report else f"https://open.fda.gov/apis/device/event/{safety_report}"
                source_type = "PUBLIC_ADVERSE_EVENT"
                evidence_class = "PASSIVE_SURVEILLANCE"
                source_name = "FDA MAUDE / OpenFDA"
            else:
                safety_report = item.get("safetyreportid")
                patient = item.get("patient") or {}
                reactions = [r.get("reactionmeddrapt") for r in (patient.get("reaction") or []) if r.get("reactionmeddrapt")]
                # Concomitant medicines are not evidence of a suspected association.
                products = _unique_strings([name for p in (patient.get("drug") or [])
                    if str(p.get("drugcharacterization")) in {"1", "3"}
                    for name in [p.get("medicinalproduct"), *((p.get("openfda") or {}).get("brand_name") or []), *((p.get("openfda") or {}).get("generic_name") or [])]])
                title = f"FDA FAERS suspected adverse-event report: {', '.join(reactions[:3]) or 'event details' }"
                abstract = f"Suspected products: {', '.join(products)}. Reactions: {', '.join(reactions[:5])}. Suspected association only; not proof of causality."
                url = "https://open.fda.gov/apis/drug/event/" if not safety_report else f"https://open.fda.gov/apis/drug/event/{safety_report}"
                source_type = "PUBLIC_ADVERSE_EVENT"
                evidence_class = "PASSIVE_SURVEILLANCE"
                source_name = "FDA FAERS / OpenFDA"
            record_id = str(safety_report or _fingerprint(source_name, None, url, title))
            records.append(EvidenceRecord(
                internal_id=f"openfda:{record_id}",
                source_name=source_name,
                source_type=source_type,
                evidence_class=evidence_class,
                evidence_category="Public Adverse-Event Data",
                source_record_id=record_id,
                original_url=url,
                canonical_url=url,
                title=title,
                abstract=abstract,
                content=abstract,
                jurisdiction="United States",
                publication_date=_fda_date(item.get("date_received") if device else item.get("receiptdate")),
                retrieved_at=retrieved,
                search_query=term,
                retrieval_method="OpenFDA official API",
                full_text_available=False,
                extraction_status="METADATA_ONLY",
                duplicate_fingerprint=_fingerprint(source_name, record_id, url, title),
            ))
        name = "FDA MAUDE" if device else "FDA FAERS"
        return records, SyncSourceStatus(source=name, status="OPERATIONAL", last_successful_retrieval=retrieved, records_retrieved=len(records), new_records=len(records))
    except httpx.HTTPStatusError as exc:
        name = "FDA MAUDE" if device else "FDA FAERS"
        return [], _fda_failure(name, exc)
    except httpx.HTTPError:
        name = "FDA MAUDE" if device else "FDA FAERS"
        return [], SyncSourceStatus(source=name, status="TEMPORARILY_UNAVAILABLE", records_retrieved=0, message=f"{name} could not be reached.")


async def _clinicaltrials_search(product: str, synonyms: list[str]) -> tuple[list[EvidenceRecord], SyncSourceStatus]:
    term = _query_term(product, synonyms)
    params = {"query.intr": term, "pageSize": str(MAX_RESULTS), "format": "json"}
    try:
        async with httpx.AsyncClient(timeout=SOURCE_HTTP_TIMEOUT, headers={"User-Agent": "SafetyCore/1.0 (global safety monitoring)"}) as client:
            response = await client.get("https://clinicaltrials.gov/api/v2/studies", params=params)
            response.raise_for_status()
            payload = response.json()
        records: list[EvidenceRecord] = []
        retrieved = datetime.now(timezone.utc).isoformat()
        for item in payload.get("studies", []):
            protocol = item.get("protocolSection") or {}
            ident = protocol.get("identificationModule") or {}
            status_mod = protocol.get("statusModule") or {}
            design_mod = protocol.get("designModule") or {}
            nct = ident.get("nctId") or (item.get("nctId") if isinstance(item, dict) else None)
            title = ident.get("briefTitle") or "Untitled ClinicalTrials.gov study"
            overall_status = status_mod.get("overallStatus")
            abstract = f"Registry record; overall status: {overall_status or 'Not reported'}; design: {design_mod.get('studyType') or 'Not reported'}"
            url = f"https://clinicaltrials.gov/study/{nct}" if nct else "https://clinicaltrials.gov/"
            record_id = str(nct or _fingerprint("ClinicalTrials.gov", None, url, title))
            records.append(EvidenceRecord(
                internal_id=f"ctgov:{record_id}",
                source_name="ClinicalTrials.gov",
                source_type="CLINICAL_TRIAL",
                evidence_class="CLINICAL_TRIAL",
                evidence_category="Clinical Trials",
                source_record_id=record_id,
                original_url=url,
                canonical_url=url,
                title=title,
                abstract=abstract,
                content=abstract,
                jurisdiction="Global / International",
                publication_date=status_mod.get("studyFirstPostDateStruct", {}).get("date"),
                retrieved_at=retrieved,
                search_query=term,
                retrieval_method="ClinicalTrials.gov API v2",
                full_text_available=False,
                extraction_status="METADATA_ONLY",
                duplicate_fingerprint=_fingerprint("ClinicalTrials.gov", record_id, url, title),
            ))
        return records, SyncSourceStatus(source="ClinicalTrials.gov", status="OPERATIONAL", last_successful_retrieval=retrieved, records_retrieved=len(records), new_records=len(records))
    except httpx.HTTPStatusError as exc:
        return [], SyncSourceStatus(source="ClinicalTrials.gov", status="TEMPORARILY_UNAVAILABLE", records_retrieved=0, message=f"ClinicalTrials.gov returned HTTP {exc.response.status_code}; no records were retrieved.")
    except httpx.HTTPError:
        return [], SyncSourceStatus(source="ClinicalTrials.gov", status="TEMPORARILY_UNAVAILABLE", records_retrieved=0, message="ClinicalTrials.gov could not be reached.")


async def _openfda_recall_search(product: str, synonyms: list[str], from_date: Optional[str] = None, to_date: Optional[str] = None) -> tuple[list[EvidenceRecord], SyncSourceStatus]:
    term = _fda_query(product, synonyms, ["product_description", "openfda.brand_name", "openfda.generic_name"], "report_date", from_date, to_date)
    params = {"search": term, "limit": str(MAX_RESULTS)}
    api_key = __import__("os").getenv("OPENFDA_API_KEY")
    if api_key:
        params["api_key"] = api_key
    try:
        async with httpx.AsyncClient(timeout=SOURCE_HTTP_TIMEOUT, headers={"User-Agent": "SafetyCore/1.0 (public safety monitoring)"}) as client:
            response = await client.get("https://api.fda.gov/drug/enforcement.json", params=params)
            response.raise_for_status()
            payload = response.json()
        records: list[EvidenceRecord] = []
        retrieved = datetime.now(timezone.utc).isoformat()
        for item in payload.get("results", []):
            recall_number = item.get("recall_number")
            title = f"FDA drug recall: {item.get('product_description') or 'Product recall'}"
            abstract = " ".join(filter(None, [item.get("reason_for_recall"), item.get("classification")])) or None
            url = f"https://www.accessdata.fda.gov/scripts/ires/index.cfm" if not recall_number else f"https://www.accessdata.fda.gov/scripts/ires/index.cfm?Product={recall_number}"
            record_id = str(recall_number or _fingerprint("FDA Recall", None, url, title))
            records.append(EvidenceRecord(
                internal_id=f"fda-recall:{record_id}",
                source_name="FDA Drug Enforcement / Recall",
                source_type="RECALL_FSN",
                evidence_class="OFFICIAL_REGULATORY",
                evidence_category="Recalls and Field Safety Notices",
                source_record_id=record_id,
                original_url=url,
                canonical_url=url,
                title=title,
                publisher="United States Food and Drug Administration",
                abstract=abstract,
                content=abstract,
                jurisdiction="United States",
                publication_date=_fda_date(item.get("report_date")),
                retrieved_at=retrieved,
                search_query=term,
                retrieval_method="OpenFDA Enforcement API",
                full_text_available=False,
                extraction_status="METADATA_ONLY",
                duplicate_fingerprint=_fingerprint("FDA Recall", record_id, url, title),
            ))
        return records, SyncSourceStatus(source="FDA Drug Recalls", status="OPERATIONAL", last_successful_retrieval=retrieved, records_retrieved=len(records), new_records=len(records))
    except httpx.HTTPStatusError as exc:
        return [], _fda_failure("FDA Drug Recalls", exc)
    except httpx.HTTPError:
        return [], SyncSourceStatus(source="FDA Drug Recalls", status="TEMPORARILY_UNAVAILABLE", records_retrieved=0, message="FDA recalls could not be reached.")


async def _nafdac_page_search(product: str, synonyms: list[str]) -> tuple[list[EvidenceRecord], SyncSourceStatus]:
    term = _query_term(product, synonyms)
    url = "https://nafdac.gov.ng/our-services/pharmacovigilance-post-market-surveillance/recalls-safety-alerts/"
    try:
        async with httpx.AsyncClient(timeout=SOURCE_HTTP_TIMEOUT, follow_redirects=True, headers={"User-Agent": "SafetyCore/1.0 (Nigeria safety monitoring)"}) as client:
            response = await client.get(url)
            response.raise_for_status()
            html = response.text
        from bs4 import BeautifulSoup
        soup = BeautifulSoup(html, "html.parser")
        records: list[EvidenceRecord] = []
        retrieved = datetime.now(timezone.utc).isoformat()
        for anchor in soup.select("article a[href], main a[href]"):
            title = anchor.get_text(" ", strip=True)
            href = anchor.get("href")
            if not title or not href:
                continue
            combined = f"{title} {anchor.parent.get_text(' ', strip=True) if anchor.parent else ''}".lower()
            if not any(alias.lower() in combined for alias in [product, *synonyms]) and not any(alias.lower() in term.lower() for alias in ["recall", "safety", "alert"]):
                continue
            canonical = urljoin(str(response.url), href)
            record_id = _fingerprint("NAFDAC", canonical, canonical, title)
            records.append(EvidenceRecord(
                internal_id=f"nafdac:{record_id}",
                source_name="NAFDAC",
                source_type="REGULATORY_SAFETY_UPDATE",
                evidence_class="OFFICIAL_REGULATORY",
                evidence_category="Regulatory Safety Updates",
                source_record_id=record_id,
                original_url=canonical,
                canonical_url=canonical,
                title=title,
                publisher="National Agency for Food and Drug Administration and Control",
                jurisdiction="Nigeria",
                retrieved_at=retrieved,
                search_query=term,
                retrieval_method="Official NAFDAC public-page retrieval",
                full_text_available=False,
                extraction_status="METADATA_ONLY",
                duplicate_fingerprint=record_id,
            ))
        records = records[:MAX_RESULTS]
        return records, SyncSourceStatus(source="NAFDAC", status="OPERATIONAL", last_successful_retrieval=retrieved, records_retrieved=len(records), new_records=len(records))
    except httpx.HTTPStatusError as exc:
        return [], SyncSourceStatus(source="NAFDAC", status="TEMPORARILY_UNAVAILABLE", records_retrieved=0, message=f"NAFDAC returned HTTP {exc.response.status_code}; no records were retrieved.")
    except httpx.HTTPError:
        return [], SyncSourceStatus(source="NAFDAC", status="TEMPORARILY_UNAVAILABLE", records_retrieved=0, message="NAFDAC could not be reached.")


async def _ema_search(product: str, synonyms: list[str]) -> tuple[list[EvidenceRecord], SyncSourceStatus]:
    terms = _unique_strings([product, *synonyms])
    url = "https://www.ema.europa.eu/en/news"
    try:
        async with httpx.AsyncClient(timeout=SOURCE_HTTP_TIMEOUT, follow_redirects=True, headers={"User-Agent": "SafetyCore/1.0 (official EMA public safety monitoring)"}) as client:
            response = await client.get(url)
            response.raise_for_status()
        from bs4 import BeautifulSoup
        soup = BeautifulSoup(response.text, "html.parser")
        records: list[EvidenceRecord] = []
        retrieved = datetime.now(timezone.utc).isoformat()
        seen: set[str] = set()
        for anchor in soup.select("a[href]"):
            title = anchor.get_text(" ", strip=True)
            href = anchor.get("href")
            if not title or not href:
                continue
            canonical = urljoin(url, str(href))
            text = f"{title} {anchor.parent.get_text(' ', strip=True) if anchor.parent else ''}".lower()
            if not any(term.lower() in text for term in terms):
                continue
            if canonical in seen:
                continue
            seen.add(canonical)
            record_id = _fingerprint("EMA", canonical, canonical, title)
            records.append(EvidenceRecord(
                internal_id=f"ema:{record_id}",
                source_name="EMA",
                source_type="REGULATORY_SAFETY_UPDATE",
                evidence_class="OFFICIAL_REGULATORY",
                evidence_category="Regulatory Safety Updates",
                source_record_id=record_id,
                original_url=canonical,
                canonical_url=canonical,
                title=title,
                publisher="European Medicines Agency",
                jurisdiction="European Union",
                retrieved_at=retrieved,
                search_query=_query_term(product, synonyms),
                retrieval_method="Official EMA public news page retrieval",
                extraction_status="METADATA_ONLY",
                duplicate_fingerprint=record_id,
            ))
            if len(records) >= MAX_RESULTS:
                break
        return records, SyncSourceStatus(source="EMA", status="OPERATIONAL", last_successful_retrieval=retrieved, records_retrieved=len(records), new_records=len(records))
    except httpx.HTTPStatusError as exc:
        return [], SyncSourceStatus(source="EMA", status="TEMPORARILY_UNAVAILABLE", records_retrieved=0, message=f"EMA returned HTTP {exc.response.status_code}; no records were retrieved.")
    except httpx.HTTPError:
        return [], SyncSourceStatus(source="EMA", status="TEMPORARILY_UNAVAILABLE", records_retrieved=0, message="EMA could not be reached.")


async def _mhra_search(product: str, synonyms: list[str]) -> tuple[list[EvidenceRecord], SyncSourceStatus]:
    terms = _unique_strings([product, *synonyms])
    url = "https://www.gov.uk/drug-device-alerts.atom"
    try:
        async with httpx.AsyncClient(timeout=SOURCE_HTTP_TIMEOUT, follow_redirects=True, headers={"User-Agent": "SafetyCore/1.0 (MHRA public safety monitoring)"}) as client:
            response = await client.get(url)
            response.raise_for_status()
        import xml.etree.ElementTree as ET
        root = ET.fromstring(response.text)
        ns = {"atom": "http://www.w3.org/2005/Atom"}
        records: list[EvidenceRecord] = []
        retrieved = datetime.now(timezone.utc).isoformat()
        for entry in root.findall("atom:entry", ns):
            title = entry.findtext("atom:title", default="", namespaces=ns).strip()
            summary = entry.findtext("atom:summary", default="", namespaces=ns).strip()
            text = f"{title} {summary}".lower()
            if not any(term.lower() in text for term in terms):
                continue
            link_node = entry.find("atom:link", ns)
            canonical = link_node.get("href") if link_node is not None else "https://www.gov.uk/drug-device-alerts"
            updated = entry.findtext("atom:updated", default="", namespaces=ns)
            record_id = entry.findtext("atom:id", default="", namespaces=ns).strip()
            source_type = "RECALL_FSN" if any(word in title.lower() for word in ["recall", "field safety notice", "notification", "defect"]) else "REGULATORY_SAFETY_UPDATE"
            record_id = record_id or _fingerprint("MHRA", None, canonical, title)
            records.append(EvidenceRecord(
                internal_id=f"mhra:{record_id}",
                source_name="MHRA",
                source_type=source_type,
                evidence_class="OFFICIAL_REGULATORY",
                evidence_category="Recalls and Field Safety Notices" if source_type == "RECALL_FSN" else "Regulatory Safety Updates",
                source_record_id=record_id,
                original_url=canonical,
                canonical_url=canonical,
                title=title or "MHRA safety alert",
                publisher="Medicines and Healthcare products Regulatory Agency",
                abstract=summary or None,
                jurisdiction="United Kingdom",
                publication_date=updated[:10] if len(updated) >= 10 else None,
                retrieved_at=retrieved,
                search_query=_query_term(product, synonyms),
                retrieval_method="Official GOV.UK Atom feed",
                extraction_status="METADATA_ONLY",
                duplicate_fingerprint=_fingerprint("MHRA", record_id, canonical, title),
            ))
            if len(records) >= MAX_RESULTS:
                break
        return records, SyncSourceStatus(source="MHRA", status="OPERATIONAL", last_successful_retrieval=retrieved, records_retrieved=len(records), new_records=len(records))
    except httpx.HTTPStatusError as exc:
        return [], SyncSourceStatus(source="MHRA", status="TEMPORARILY_UNAVAILABLE", records_retrieved=0, message=f"MHRA returned HTTP {exc.response.status_code}; no records were retrieved.")
    except httpx.HTTPError:
        return [], SyncSourceStatus(source="MHRA", status="TEMPORARILY_UNAVAILABLE", records_retrieved=0, message="MHRA could not be reached.")


async def _tga_search(product: str, synonyms: list[str]) -> tuple[list[EvidenceRecord], SyncSourceStatus]:
    terms = _unique_strings([product, *synonyms])
    query = " ".join(terms[:3])
    url = "https://www.tga.gov.au/search"
    params = {"search_api_fulltext": query}
    try:
        async with httpx.AsyncClient(timeout=SOURCE_HTTP_TIMEOUT, follow_redirects=True, headers={"User-Agent": "SafetyCore/1.0 (TGA public safety monitoring)"}) as client:
            response = await client.get(url, params=params)
            response.raise_for_status()
        from bs4 import BeautifulSoup
        soup = BeautifulSoup(response.text, "html.parser")
        records: list[EvidenceRecord] = []
        retrieved = datetime.now(timezone.utc).isoformat()
        seen: set[str] = set()
        for anchor in soup.select("a[href]"):
            title = anchor.get_text(" ", strip=True)
            href = anchor.get("href")
            if not title or not href:
                continue
            canonical = urljoin(str(response.url), str(href))
            text = f"{title} {anchor.parent.get_text(' ', strip=True) if anchor.parent else ''}".lower()
            if not any(term.lower() in text for term in terms):
                continue
            if canonical in seen:
                continue
            seen.add(canonical)
            record_id = _fingerprint("TGA", canonical, canonical, title)
            records.append(EvidenceRecord(
                internal_id=f"tga:{record_id}",
                source_name="TGA",
                source_type="REGULATORY_SAFETY_UPDATE",
                evidence_class="OFFICIAL_REGULATORY",
                evidence_category="Regulatory Safety Updates",
                source_record_id=record_id,
                original_url=canonical,
                canonical_url=canonical,
                title=title,
                publisher="Therapeutic Goods Administration",
                jurisdiction="Australia",
                retrieved_at=retrieved,
                search_query=_query_term(product, synonyms),
                retrieval_method="Official TGA public search",
                extraction_status="METADATA_ONLY",
                duplicate_fingerprint=record_id,
            ))
            if len(records) >= MAX_RESULTS:
                break
        return records, SyncSourceStatus(source="TGA", status="OPERATIONAL", last_successful_retrieval=retrieved, records_retrieved=len(records), new_records=len(records))
    except httpx.HTTPStatusError as exc:
        return [], SyncSourceStatus(source="TGA", status="TEMPORARILY_UNAVAILABLE", records_retrieved=0, message=f"TGA returned HTTP {exc.response.status_code}; no records were retrieved.")
    except httpx.HTTPError:
        return [], SyncSourceStatus(source="TGA", status="TEMPORARILY_UNAVAILABLE", records_retrieved=0, message="TGA could not be reached.")


async def _healthcanada_search(product: str, synonyms: list[str]) -> tuple[list[EvidenceRecord], SyncSourceStatus]:
    terms = _unique_strings([product, *synonyms])
    query = " ".join(terms[:3])
    url = "https://recalls-rappels.canada.ca/en/search/site"
    params = {"search_api_fulltext": query}
    try:
        async with httpx.AsyncClient(timeout=SOURCE_HTTP_TIMEOUT, follow_redirects=True, headers={"User-Agent": "SafetyCore/1.0 (Health Canada public safety monitoring)"}) as client:
            response = await client.get(url, params=params)
            response.raise_for_status()
        from bs4 import BeautifulSoup
        soup = BeautifulSoup(response.text, "html.parser")
        records: list[EvidenceRecord] = []
        retrieved = datetime.now(timezone.utc).isoformat()
        seen: set[str] = set()
        for anchor in soup.select("a[href*='/alert-recall/']"):
            title = anchor.get_text(" ", strip=True)
            href = anchor.get("href")
            if not title or not href:
                continue
            canonical = urljoin(str(response.url), str(href))
            text = f"{title} {anchor.parent.get_text(' ', strip=True) if anchor.parent else ''}".lower()
            if not any(term.lower() in text for term in terms):
                continue
            if canonical in seen:
                continue
            seen.add(canonical)
            record_id = _fingerprint("Health Canada", canonical, canonical, title)
            records.append(EvidenceRecord(
                internal_id=f"health-canada:{record_id}",
                source_name="Health Canada",
                source_type="RECALL_FSN",
                evidence_class="OFFICIAL_REGULATORY",
                evidence_category="Recalls and Field Safety Notices",
                source_record_id=record_id,
                original_url=canonical,
                canonical_url=canonical,
                title=title,
                publisher="Health Canada",
                jurisdiction="Canada",
                retrieved_at=retrieved,
                search_query=_query_term(product, synonyms),
                retrieval_method="Official Health Canada recall search",
                extraction_status="METADATA_ONLY",
                duplicate_fingerprint=record_id,
            ))
            if len(records) >= MAX_RESULTS:
                break
        return records, SyncSourceStatus(source="Health Canada", status="OPERATIONAL", last_successful_retrieval=retrieved, records_retrieved=len(records), new_records=len(records))
    except httpx.HTTPStatusError as exc:
        return [], SyncSourceStatus(source="Health Canada", status="TEMPORARILY_UNAVAILABLE", records_retrieved=0, message=f"Health Canada returned HTTP {exc.response.status_code}; no records were retrieved.")
    except httpx.HTTPError:
        return [], SyncSourceStatus(source="Health Canada", status="TEMPORARILY_UNAVAILABLE", records_retrieved=0, message="Health Canada could not be reached.")


def _deduplicate(records: list[EvidenceRecord]) -> tuple[list[EvidenceRecord], int]:
    seen: set[str] = set()
    unique: list[EvidenceRecord] = []
    duplicates = 0
    for record in records:
        keys = {record.duplicate_fingerprint}
        if record.doi:
            keys.add(f"doi:{record.doi.lower()}")
        if record.pmid:
            keys.add(f"pmid:{record.pmid}")
        existing = next((key for key in keys if key in seen), None)
        if existing:
            duplicates += 1
            continue
        seen.update(keys)
        unique.append(record)
    return unique, duplicates


def is_actionable_monitoring_record(record: EvidenceRecord, from_date: Optional[str] = None, to_date: Optional[str] = None) -> bool:
    if record.is_demo or record.match_class in {"IRRELEVANT", "UNCERTAIN"}:
        return False
    # Keep incomplete dates for human review; a known date outside the period
    # must not enter a requested interval. Fully dated approvals are handled
    # separately by the draft.
    value = (_fda_date(record.publication_date) or "").strip()
    match = re.match(r"^(\d{4})(?:-([A-Za-z]{3}|\d{2})(?:-(\d{1,2}))?)?", value)
    if match:
        year, month, day = match.groups()
        if month and month.isalpha():
            month = str(["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].index(month.lower()) + 1).zfill(2) if month.lower() in ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"] else None
        if month and 1 <= int(month) <= 12:
            earliest = f"{year}-{month}-{(day or '1').zfill(2)}"
            latest = f"{year}-{month}-{(day or str(monthrange(int(year), int(month))[1])).zfill(2)}"
        else:
            earliest, latest = f"{year}-01-01", f"{year}-12-31"
        end = to_date or datetime.now(timezone.utc).date().isoformat()
        if (from_date and latest < from_date) or earliest > end:
            return False
    return True


async def _persist_external_evidence(db, organization_id: str, product_id: Optional[str], records: list[EvidenceRecord]) -> dict[str, str]:
    if not records:
        return {}

    fingerprints = list(dict.fromkeys(record.duplicate_fingerprint for record in records))
    existing_rows = []
    for offset in range(0, len(fingerprints), 100):
        existing_rows.extend(await db.query(
            "pv_external_evidence",
            filters={
                "organization_id": organization_id,
                "duplicate_fingerprint": fingerprints[offset : offset + 100],
            },
            select="id,duplicate_fingerprint",
        ))
    persisted_by_fingerprint = {
        row["duplicate_fingerprint"]: row["id"] for row in existing_rows
    }

    def iso_date(value: Optional[str]) -> Optional[str]:
        if not value:
            return None
        if len(value) >= 10:
            candidate = value[:10]
            try:
                datetime.strptime(candidate, "%Y-%m-%d")
                return candidate
            except ValueError:
                return None
        return None

    inserts = []
    for record in records:
        if record.duplicate_fingerprint in persisted_by_fingerprint:
            continue
        evidence_id = f"evidence-{uuid.uuid4().hex[:16]}"
        persisted_by_fingerprint[record.duplicate_fingerprint] = evidence_id
        inserts.append({
            "id": evidence_id,
            "organization_id": organization_id,
            "product_id": product_id,
            "source_name": record.source_name,
            "source_type": record.source_type,
            "evidence_class": record.evidence_class,
            "evidence_category": record.evidence_category,
            "source_record_id": record.source_record_id,
            "original_url": record.original_url,
            "canonical_url": record.canonical_url,
            "title": record.title,
            "authors": record.authors,
            "publisher": record.publisher,
            "abstract": record.abstract,
            "content": record.content,
            "doi": record.doi,
            "pmid": record.pmid,
            "pmcid": record.pmcid,
            "jurisdiction": record.jurisdiction,
            "publication_date": iso_date(record.publication_date),
            "retrieved_at": record.retrieved_at,
            "search_query": record.search_query,
            "retrieval_method": record.retrieval_method,
            "full_text_available": record.full_text_available,
            "extraction_status": record.extraction_status,
            "duplicate_fingerprint": record.duplicate_fingerprint,
            "product_match_evidence": {
                "matchClass": record.match_class,
                "matchedIdentifier": record.matched_identifier,
                "reason": record.match_reason,
                "confidence": record.match_confidence,
            },
            "ai_relevance": record.ai_relevance,
            "ai_rationale": record.ai_rationale,
            "is_demo": record.is_demo,
            "data": record.model_dump(),
        })
    for offset in range(0, len(inserts), 100):
        batch = inserts[offset : offset + 100]
        saved = await db.query(
            "pv_external_evidence",
            method="POST",
            data=batch,
            ignore_conflicts_on="organization_id,duplicate_fingerprint",
            select="id,duplicate_fingerprint",
        )
        created = {row["duplicate_fingerprint"] for row in saved}
        collisions = [row["duplicate_fingerprint"] for row in batch
                      if row["duplicate_fingerprint"] not in created]
        if collisions:
            existing = await db.query(
                "pv_external_evidence",
                filters={"organization_id": organization_id, "duplicate_fingerprint": collisions},
                select="id,duplicate_fingerprint",
            )
            persisted_by_fingerprint.update((row["duplicate_fingerprint"], row["id"]) for row in existing)

    return {
        record.internal_id: persisted_by_fingerprint[record.duplicate_fingerprint]
        for record in records
    }


@router.post("/sync", response_model=MonitoringSyncResponse)
async def sync_monitoring(request: MonitorRequest, user: AuthenticatedUser = Depends(get_current_user)):
    return await run_monitoring(request, user.organization_id)


async def run_monitoring(
    request: MonitorRequest, organization_id: str, *, background: bool = False,
) -> MonitoringSyncResponse:
    evidence: list[EvidenceRecord] = []
    statuses: list[SyncSourceStatus] = []
    started = datetime.now(timezone.utc).isoformat()

    effective_product = request.product
    effective_synonyms = list(request.synonyms)
    profile_snapshot: dict | None = None
    profile_version: int | None = None

    if request.product_id:
        profile_snapshot = await load_product_search_profile(request.product_id, organization_id)
        profile_version = profile_snapshot.get("version")
        catalog = profile_snapshot.get("catalog") or {}
        profile = profile_snapshot.get("profile") or {}
        effective_product = catalog.get("name") or profile.get("registeredName") or request.product
        effective_synonyms = _unique_strings([
            *(profile.get("brandNames") or []),
            *(profile.get("activeIngredients") or []),
            *(profile.get("combinationIngredients") or []),
            *(profile.get("saltForms") or []),
            *(profile.get("synonyms") or []),
            *[row.get("value") for row in (profile_snapshot.get("identifiers") or []) if row.get("verification_status") == "VERIFIED"],
            *effective_synonyms,
        ])

    term = _query_term(effective_product, effective_synonyms)

    selected = {source.lower() for source in request.sources}
    if profile_snapshot:
        if not profile_snapshot.get("catalog"):
            raise HTTPException(status_code=404, detail="Product not found in this organisation.")
        if is_device_profile(profile_snapshot):
            selected.discard("openfda_drug")
            selected.discard("fda_recalls")
        else:
            selected.discard("openfda_device")
    if request.from_date and request.to_date and request.from_date > request.to_date:
        raise HTTPException(status_code=422, detail="Reporting start must not be after its end.")
    source_query_plans: list[dict] = []
    if request.product_id and profile_snapshot:
        for source in sorted(selected):
            source_query_plans.append(build_product_search_query(request.product_id, {
                **profile_snapshot,
                "version": profile_version,
            }, source))

    plan_by_source = {plan["source"]: plan for plan in source_query_plans}
    def source_terms(source: str) -> list[str]:
        plan = plan_by_source.get(source)
        if plan:
            return qualified_search_terms([*plan.get("primaryTerms", []), *plan.get("tier2", [])])
        return effective_synonyms

    # A medicine is searched by its substance. The brand alone returns other
    # companies' products and, when it is an ordinary word, unrelated records.
    ingredients = product_ingredients(profile_snapshot) if profile_snapshot and not is_device_profile(profile_snapshot) else []
    brands = [
        term for term in (product_brands(profile_snapshot) if ingredients else [])
        if term.lower() not in {name.lower() for name in ingredients}
    ]
    def literature_query(field: str) -> Optional[str]:
        return _literature_query(brands, ingredients, field) if ingredients else None
    def substance_terms(source: str) -> tuple[str, list[str]]:
        return (ingredients[0], ingredients[1:]) if ingredients else (effective_product, source_terms(source))

    europe_pmc_timeout = httpx.Timeout(30.0, connect=8.0) if background else SOURCE_HTTP_TIMEOUT
    source_searches = [
        ("pubmed", "PubMed", lambda: _pubmed_search(effective_product, source_terms("pubmed"), request.from_date, request.to_date, query=literature_query("pubmed"))),
        ("europepmc", "Europe PMC", lambda: _europepmc_search(effective_product, source_terms("europepmc"), request.from_date, request.to_date, timeout=europe_pmc_timeout, query=literature_query("europepmc"))),
        ("openfda_drug", "FDA FAERS", lambda: _openfda_search(*substance_terms("openfda_drug"), device=False, from_date=request.from_date, to_date=request.to_date)),
        ("openfda_device", "FDA MAUDE", lambda: _openfda_search(effective_product, source_terms("openfda_device"), device=True, from_date=request.from_date, to_date=request.to_date)),
        ("clinicaltrials", "ClinicalTrials.gov", lambda: _clinicaltrials_search(*substance_terms("clinicaltrials"))),
        ("fda_recalls", "FDA Drug Recalls", lambda: _openfda_recall_search(*substance_terms("fda_recalls"), request.from_date, request.to_date)),
        ("nafdac", "NAFDAC", lambda: _nafdac_page_search(effective_product, source_terms("nafdac"))),
        ("ema", "EMA", lambda: _ema_search(effective_product, source_terms("ema"))),
        ("mhra", "MHRA", lambda: _mhra_search(effective_product, source_terms("mhra"))),
        ("tga", "TGA", lambda: _tga_search(effective_product, source_terms("tga"))),
        ("health_canada", "Health Canada", lambda: _healthcanada_search(effective_product, source_terms("health_canada"))),
    ]
    selected_searches = [
        (
            key,
            name,
            asyncio.create_task(
                asyncio.wait_for(search(), timeout=35.0 if background and key == "europepmc" else SOURCE_SEARCH_TIMEOUT_SECONDS)
            ),
        )
        for key, name, search in source_searches
        if key in selected
    ]
    for key, name, _ in source_searches:
        if key not in selected:
            statuses.append(SyncSourceStatus(source=name, status="NOT_CONFIGURED"))

    source_results = await asyncio.gather(
        *(task for _, _, task in selected_searches),
        return_exceptions=True,
    )
    for (key, name, _), result in zip(selected_searches, source_results):
        if isinstance(result, asyncio.CancelledError):
            raise result
        if isinstance(result, BaseException):
            logger.error(
                "Monitoring source %s failed",
                key,
                exc_info=(type(result), result, result.__traceback__),
            )
            statuses.append(SyncSourceStatus(
                source=name,
                status="TEMPORARILY_UNAVAILABLE" if isinstance(result, TimeoutError) else "ERROR",
                message=(
                    "The source did not respond before the monitoring timeout."
                    if isinstance(result, TimeoutError)
                    else "The source request failed."
                ),
            ))
            continue
        records, status = result
        evidence.extend(records)
        statuses.append(status)

    evidence, duplicate_count = _deduplicate(evidence)

    if request.product_id and profile_snapshot:
        matched_evidence: list[EvidenceRecord] = []
        for record in evidence:
            match = classify_product_match(profile_snapshot, record.model_dump())
            matched_evidence.append(record.model_copy(update={
                "match_class": match["matchClass"],
                "matched_identifier": match.get("matchedIdentifier"),
                "match_reason": match["reason"],
                "match_confidence": match["confidence"],
            }))
        evidence = matched_evidence

    db = get_supabase_client()
    persisted_evidence_ids = await _persist_external_evidence(db, organization_id, request.product_id, evidence)

    for status in statuses:
        status.duplicates = duplicate_count if status.source == "PubMed" else 0
    for status in statuses:
        if status.status == "OPERATIONAL":
            status.new_records = sum(
                1
                for record in evidence
                if status.source.lower() in record.source_name.lower()
                or (
                    status.source == "FDA Drug Recalls"
                    and record.source_name.startswith("FDA Drug Enforcement")
                )
            )

    if request.product_id and profile_snapshot:
        db = get_supabase_client()
        source_name_by_key = {
            "pubmed": "PubMed / NCBI",
            "europepmc": "Europe PMC",
            "openfda_drug": "FDA FAERS / OpenFDA",
            "openfda_device": "FDA MAUDE / OpenFDA",
            "clinicaltrials": "ClinicalTrials.gov",
            "fda_recalls": "FDA Drug Enforcement / Recall",
            "nafdac": "NAFDAC",
            "ema": "EMA",
            "mhra": "MHRA",
            "tga": "TGA",
            "health_canada": "Health Canada",
        }
        status_name_by_key = {"fda_recalls": "FDA Drug Recalls"}
        monitoring_run_rows = []
        evidence_match_rows = []
        for source in sorted(selected):
            plan = build_product_search_query(request.product_id, {
                **profile_snapshot,
                "version": profile_version,
            }, source)
            source_name = source_name_by_key.get(source, source)
            status_name = status_name_by_key.get(source, source_name)
            status_row = next((row for row in statuses if row.source == status_name or row.source.lower() in source_name.lower()), None)
            source_status = status_row.status if status_row else "NOT_CONFIGURED"
            records_returned = status_row.records_retrieved if status_row else 0

            matches = [record for record in evidence if record.source_name == source_name or (source == "openfda_drug" and record.source_name.startswith("FDA FAERS")) or (source == "openfda_device" and record.source_name.startswith("FDA MAUDE")) or (source == "fda_recalls" and record.source_name.startswith("FDA Drug Enforcement"))]
            run_id = f"pmr-{uuid.uuid4().hex[:12]}"
            relevant = sum(1 for record in matches if record.match_class in {"EXACT_PRODUCT", "STRONG_POTENTIAL", "RELATED_PRODUCT"})
            uncertain = sum(1 for record in matches if record.match_class == "UNCERTAIN")
            irrelevant = sum(1 for record in matches if record.match_class == "IRRELEVANT")

            monitoring_run_rows.append({
                "id": run_id,
                "organization_id": organization_id,
                "product_id": request.product_id,
                "profile_version": profile_version or 1,
                "profile_snapshot": profile_snapshot,
                "source_name": source_name,
                "search_terms": plan.get("searchTerms", []),
                "search_fields": ["title", "abstract", "publisher", "record identifier"],
                "exact_search_query": term,
                "reporting_period": {"from": request.from_date, "to": request.to_date},
                "started_at": started,
                "completed_at": datetime.now(timezone.utc).isoformat(),
                "source_status": source_status,
                "records_returned": records_returned,
                "new_records": status_row.new_records if status_row else 0,
                "duplicates": status_row.duplicates if status_row else 0,
                "relevant_matches": relevant,
                "uncertain_matches": uncertain,
                "irrelevant_matches": irrelevant,
                "data": {"queryPlan": plan, "sourceStatus": status_row.model_dump() if status_row else {}},
            })

            for record in matches:
                match = classify_product_match(profile_snapshot, record.model_dump())
                evidence_match_rows.append({
                    "id": f"pem-{uuid.uuid4().hex[:12]}",
                    "organization_id": organization_id,
                    "product_id": request.product_id,
                    "monitoring_run_id": run_id,
                    "evidence_id": persisted_evidence_ids.get(record.internal_id, record.internal_id),
                    "source_name": record.source_name,
                    "original_source_record_id": record.source_record_id,
                    "original_url": record.original_url,
                    "matched_identifier": match.get("matchedIdentifier") or "",
                    "identifier_type": "PRODUCT_PROFILE",
                    "match_class": match["matchClass"],
                    "match_reason": match["reason"],
                    "confidence": match["confidence"],
                    "reviewer_status": "PENDING_REVIEW",
                })
        if monitoring_run_rows:
            await db.query("pv_product_monitoring_runs", method="POST", data=monitoring_run_rows)
        for offset in range(0, len(evidence_match_rows), 100):
            await db.query(
                "pv_product_evidence_matches",
                method="POST",
                data=evidence_match_rows[offset : offset + 100],
            )

    return MonitoringSyncResponse(
        evidence=[record for record in evidence if is_actionable_monitoring_record(record, request.from_date, request.to_date)],
        source_status=statuses,
        search_query=term,
        run_started_at=started,
        run_completed_at=datetime.now(timezone.utc).isoformat(),
        product_id=request.product_id,
        profile_version=profile_version,
        from_date=request.from_date,
        to_date=request.to_date,
        source_query_plans=source_query_plans,
    )


@router.get("/saved", response_model=SavedEvidenceResponse)
async def get_saved_evidence(product_id: str, user: AuthenticatedUser = Depends(get_current_user)):
    db = get_supabase_client()
    rows = await db.query(
        "pv_external_evidence",
        filters={"organization_id": user.organization_id, "product_id": product_id},
        select="*",
    )
    evidence: list[EvidenceRecord] = []
    for row in rows:
        data = row.get("data") or {}
        match = row.get("product_match_evidence") or {}
        evidence.append(EvidenceRecord(
            internal_id=row["id"],
            source_name=row["source_name"],
            source_type=row["source_type"],
            evidence_class=row["evidence_class"],
            evidence_category=row["evidence_category"],
            source_record_id=row.get("source_record_id"),
            original_url=row.get("original_url") or "",
            canonical_url=row.get("canonical_url") or row.get("original_url") or "",
            title=row["title"],
            authors=row.get("authors") or [],
            publisher=row.get("publisher"),
            abstract=row.get("abstract"),
            content=row.get("content"),
            doi=row.get("doi"),
            pmid=row.get("pmid"),
            pmcid=row.get("pmcid"),
            jurisdiction=row.get("jurisdiction") or "Global / International",
            publication_date=row.get("publication_date"),
            retrieved_at=row["retrieved_at"],
            search_query=row.get("search_query") or "",
            retrieval_method=row.get("retrieval_method") or "Persisted monitoring evidence",
            full_text_available=bool(row.get("full_text_available")),
            extraction_status=row.get("extraction_status") or "METADATA_ONLY",
            duplicate_fingerprint=row["duplicate_fingerprint"],
            screening_status=row.get("screening_status") or "PENDING",
            signal_status=row.get("signal_status") or "NOT_ASSESSED",
            ai_relevance=row.get("ai_relevance"),
            ai_rationale=row.get("ai_rationale"),
            is_demo=bool(row.get("is_demo")),
            match_class=match.get("matchClass"),
            matched_identifier=match.get("matchedIdentifier"),
            match_reason=match.get("reason"),
            match_confidence=match.get("confidence"),
        ))

    runs = await db.query(
        "pv_monitoring_runs",
        filters={"organization_id": user.organization_id, "product_id": product_id},
        select="id,status,started_at,completed_at,records_retrieved,exact_search_query",
    )
    runs.sort(key=lambda row: row.get("started_at") or "", reverse=True)
    return SavedEvidenceResponse(evidence=evidence, run=runs[0] if runs else None)


@router.post("/manual", response_model=EvidenceRecord)
async def add_manual_evidence(request: ManualEvidenceRequest, user: AuthenticatedUser = Depends(get_current_user)):
    db = get_supabase_client()
    if request.original_url:
        parsed = urlparse(request.original_url)
        if parsed.scheme != "https":
            raise HTTPException(status_code=422, detail="The original source URL must use HTTPS.")

    seed = request.doi or request.pmid or request.original_url or f"{request.title}:{request.publication_date or ''}"
    fingerprint = hashlib.sha256(f"manual:{seed.strip().lower()}".encode("utf-8")).hexdigest()[:32]
    evidence_id = f"evidence-manual-{uuid.uuid4().hex[:16]}"
    now = datetime.now(timezone.utc).isoformat()
    record = EvidenceRecord(
        internal_id=evidence_id,
        source_name=request.publication or "Manual reviewer submission",
        source_type="SCIENTIFIC_LITERATURE",
        evidence_class="PEER_REVIEWED_SCIENCE",
        evidence_category="Scientifically Reviewed Literature",
        original_url=request.original_url or "",
        canonical_url=request.original_url or "",
        title=request.title,
        authors=request.authors,
        publication_date=request.publication_date,
        abstract=request.abstract,
        content=request.content,
        doi=request.doi,
        pmid=request.pmid,
        publisher=request.publication,
        jurisdiction="Global / International",
        retrieved_at=now,
        search_query=f"Manual evidence for product {request.product_id}",
        retrieval_method="Manually supplied by reviewer",
        full_text_available=bool(request.content),
        extraction_status="TEXT_EXTRACTED" if request.content else "ABSTRACT_AVAILABLE" if request.abstract else "METADATA_ONLY",
        duplicate_fingerprint=fingerprint,
        screening_status="NEEDS_HUMAN_REVIEW",
        is_demo=False,
    )
    await db.query("pv_external_evidence", method="POST", data={
        "id": evidence_id,
        "organization_id": user.organization_id,
        "product_id": request.product_id,
        "source_name": record.source_name,
        "source_type": record.source_type,
        "evidence_class": record.evidence_class,
        "evidence_category": record.evidence_category,
        "original_url": record.original_url or None,
        "canonical_url": record.canonical_url or None,
        "title": record.title,
        "authors": record.authors,
        "publisher": record.publisher,
        "abstract": record.abstract,
        "content": record.content,
        "doi": record.doi,
        "pmid": record.pmid,
        "jurisdiction": record.jurisdiction,
        "publication_date": request.publication_date,
        "retrieved_at": now,
        "search_query": record.search_query,
        "retrieval_method": record.retrieval_method,
        "full_text_available": record.full_text_available,
        "extraction_status": record.extraction_status,
        "duplicate_fingerprint": fingerprint,
        "screening_status": record.screening_status,
        "psur_inclusion_status": "PENDING_REVIEW",
        "signal_status": "NOT_ASSESSED",
        "is_demo": False,
        "data": record.model_dump(),
    })
    return record


@router.post("/decision", response_model=dict)
async def decide_external_evidence(request: EvidenceDecisionRequest, user: AuthenticatedUser = Depends(get_current_user)):
    db = get_supabase_client()
    rows = await db.query(
        "pv_external_evidence",
        filters={"id": request.evidence_id, "organization_id": user.organization_id},
        select="id,data",
    )
    if not rows:
        raise HTTPException(status_code=404, detail="Evidence record not found.")
    data = rows[0].get("data") or {}
    data["reviewerComment"] = request.reviewer_comment
    data["psurInterpretation"] = request.psur_interpretation
    now = datetime.now(timezone.utc).isoformat()
    await db.query(
        "pv_external_evidence",
        method="PATCH",
        filters={"id": request.evidence_id, "organization_id": user.organization_id},
        data={
            "psur_inclusion_status": request.inclusion_status,
            "screening_status": "INCLUDED_IN_PSUR" if request.inclusion_status == "INCLUDE_IN_PSUR" else "EXCLUDED_FROM_PSUR" if request.inclusion_status == "EXCLUDE_FROM_PSUR" else "NEEDS_HUMAN_REVIEW",
            "reviewer": user.email,
            "reviewed_at": now,
            "exclusion_reason": request.reviewer_comment if request.inclusion_status == "EXCLUDE_FROM_PSUR" else None,
            "data": data,
            "updated_at": now,
        },
    )
    return {"id": request.evidence_id, "status": request.inclusion_status, "reviewedAt": now}


@router.post("/article-url", response_model=ArticleUrlResponse)
async def retrieve_article_url(request: ArticleUrlRequest, user: AuthenticatedUser = Depends(get_current_user)):
    from ..public_article_http import fetch_public_html, UnsafeArticleURL
    original = str(request.url)
    try:
        final_url, html = await asyncio.wait_for(fetch_public_html(str(request.url), timeout=HTTP_TIMEOUT), timeout=30)
    except UnsafeArticleURL as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except httpx.HTTPStatusError:
        raise HTTPException(status_code=502, detail="The source page was inaccessible or returned an error.")
    except (httpx.HTTPError, asyncio.TimeoutError):
        raise HTTPException(status_code=502, detail="The source page could not be retrieved.")

    try:
        from bs4 import BeautifulSoup
        soup = BeautifulSoup(html, "html.parser")
        title = (soup.find("meta", attrs={"property": "og:title"}) or {}).get("content") if soup.find("meta", attrs={"property": "og:title"}) else None
        title = title or (soup.title.string.strip() if soup.title and soup.title.string else "Untitled article")
        text_parts = []
        for node in soup.select("article p, main p, .article-body p, .abstract p"):
            text = node.get_text(" ", strip=True)
            if text:
                text_parts.append(text)
        text = "\n\n".join(text_parts)[:60_000]
        doi = None
        doi_meta = soup.find("meta", attrs={"name": "citation_doi"})
        if doi_meta:
            doi = doi_meta.get("content")
        pmid = None
        pmid_meta = soup.find("meta", attrs={"name": "citation_pmid"})
        if pmid_meta:
            pmid = pmid_meta.get("content")
        authors = [node.get("content") for node in soup.find_all("meta", attrs={"name": "citation_author"}) if node.get("content")]
        publication = (soup.find("meta", attrs={"name": "citation_journal_title"}) or {}).get("content") if soup.find("meta", attrs={"name": "citation_journal_title"}) else None
        publication_date = (soup.find("meta", attrs={"name": "citation_publication_date"}) or {}).get("content") if soup.find("meta", attrs={"name": "citation_publication_date"}) else None
        status = "TEXT_EXTRACTED" if text.strip() else "METADATA_ONLY"
        return ArticleUrlResponse(
            title=title,
            authors=authors,
            publication=publication,
            publication_date=publication_date,
            doi=doi,
            pmid=pmid,
            text=text,
            canonical_url=final_url,
            original_url=original,
            extraction_status=status,
            error=None if text.strip() else "No article body could be extracted. The title and available metadata were retained.",
        )
    except Exception:
        logger.exception("Article URL extraction failed")
        raise HTTPException(status_code=422, detail="The page was retrieved but could not be parsed safely.")
