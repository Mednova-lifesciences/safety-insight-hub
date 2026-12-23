from __future__ import annotations

from typing import Iterable
import re

from .db import get_supabase_client


async def load_product_search_profile(product_id: str, organization_id: str) -> dict:
    db = get_supabase_client()
    products = await db.query(
        "pv_products",
        filters={"id": product_id, "organization_id": organization_id},
        select="id,data",
    )
    if not products:
        return {"productId": product_id, "profile": None, "identifiers": [], "version": None}

    product_data = products[0].get("data") or {}
    profiles = await db.query(
        "pv_product_search_profiles",
        filters={"product_id": product_id, "organization_id": organization_id, "status": "ACTIVE"},
        select="profile,version",
    )
    profile = profiles[0].get("profile") if profiles else None
    version = profiles[0].get("version") if profiles else None

    identifiers = await db.query(
        "pv_product_identifiers",
        filters={"product_id": product_id, "organization_id": organization_id, "active": True},
        select="identifier_type,value,jurisdiction,source,verification_status",
    )

    return {
        "productId": product_id,
        "catalog": product_data,
        "profile": profile,
        "identifiers": identifiers,
        "version": version,
    }


def _unique(values: Iterable[str | None]) -> list[str]:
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


def is_device_profile(search_profile: dict) -> bool:
    profile = search_profile.get("profile") or {}
    catalog = search_profile.get("catalog") or {}
    product_type = str(profile.get("productType") or catalog.get("productType") or catalog.get("category") or "").lower()
    return "device" in product_type or bool(
        profile.get("deviceName") or profile.get("deviceFamily") or profile.get("deviceCategory")
        or profile.get("modelNumbers") or profile.get("udidi") or profile.get("udiDi")
    )


def qualified_search_terms(values: Iterable[str | None]) -> list[str]:
    # Bare short brand acronyms match unrelated scientific/device vocabulary.
    return [term for term in _unique(values) if len(re.sub(r"[^a-zA-Z0-9]", "", term)) >= 4]


def _identity_hit(term: str, text: str) -> bool:
    return bool(re.search(r"(?<!\w)" + re.escape(term.lower()) + r"(?!\w)", text))


def classify_product_match(search_profile: dict, evidence: dict) -> dict:
    profile = search_profile.get("profile") or {}
    catalog = search_profile.get("catalog") or {}
    text = " ".join(str(evidence.get(field) or "") for field in ("title", "abstract", "content")).lower()
    device = is_device_profile(search_profile)
    brands = qualified_search_terms([catalog.get("name"), profile.get("registeredName"), * (profile.get("brandNames") or [])])
    ingredients = qualified_search_terms([
        profile.get("inn"), profile.get("genericName"),
        *(profile.get("activeIngredients") or []),
        *(profile.get("combinationIngredients") or []),
        *(profile.get("saltForms") or []),
        *(profile.get("synonyms") or []),
        *re.split(r"[;,]+", str(catalog.get("activeIngredient") or "")),
    ])
    models = qualified_search_terms([*(profile.get("modelNumbers") or []), *(profile.get("catalogueNumbers") or [])])
    verified = qualified_search_terms([
        row.get("value") for row in search_profile.get("identifiers") or []
        if row.get("verification_status") == "VERIFIED"
        and row.get("identifier_type") not in {"MANUFACTURER", "MAH"}
    ])
    def result(kind: str, confidence: float, reason: str, identifier: str | None = None) -> dict:
        return {"matchClass": kind, "confidence": confidence, "reason": reason, "matchedIdentifier": identifier}
    if not device and "maude" in str(evidence.get("source_name") or "").lower():
        return result("IRRELEVANT", 0.0, "Device reports are not applicable to this medicinal product.")
    for term in [*brands, *models, *verified]:
        if _identity_hit(term, text):
            return result("EXACT_PRODUCT", 0.95, f"Verified product identity matched: {term}.", term)
    ingredients = qualified_search_terms([*ingredients, *[
        re.sub(r"\s+(?:hydrochloride|hydrobromide)$", "", term, flags=re.I)
        for term in ingredients if re.search(r"\s+(?:hydrochloride|hydrobromide)$", term, re.I)
    ]])
    hits = [term for term in ingredients if _identity_hit(term, text)]
    if hits:
        # A chemical name alone is not evidence about human medicines. Preserve
        # potentially relevant pharmacological/toxicological literature for review.
        scientific = evidence.get("source_type") == "SCIENTIFIC_LITERATURE"
        clinical = re.search(r"\b(patient|patients|clinical|trial|human|humans|drug|medication|medicine|pharmacolog\w*|toxicit\w*|toxicolog\w*|overdose|poison\w*|adverse|treatment|therap\w*|dose|dosing|safety|efficacy|oral|antihistamine|cough|exposure)\b", text)
        industrial = re.search(r"\b(surfactant|surfactants|cataly\w*|polymer\w*|soil|wastewater|demulsif\w*|nanofiber\w*|hydrogel\w*|fabrication|electrolyte|concrete|fertiliz\w*|industrial|quantum|corrosion|mineral|dust|hydrogen evolution)\b", text)
        title = str(evidence.get("title") or "").lower()
        modified_compound = re.search(r"\b(?:quaternary|didecyl|dimethyl|trimethyl|triethanol|quaterniz\w*|benzalkonium)[^.;]{0,90}\bammonium chloride\b|\bammonium chloride\b[^.;]{0,60}\b(?:anionite|ion exchange resin)\b", title)
        safety_topic = re.search(r"\b(overdose|toxic\w*|poison\w*|antihistamin\w*|adverse|misuse|drug safety|drug utilization|drug utilisation|pharmacovigilance)\b", title)
        if scientific and modified_compound and all("ammonium chloride" in hit.lower() for hit in hits):
            return result("IRRELEVANT", 0.15, "Different chemical compound, not the medicinal ingredient.", hits[0])
        if scientific and not any(_identity_hit(term, title) for term in hits) and not safety_topic:
            return result("UNCERTAIN", 0.5, "Ingredient mentioned outside the title; substantive relevance requires manual review.", hits[0])
        if scientific and industrial and not re.search(r"\b(patient|patients|clinical trial|human subjects|drug safety|adverse reaction|poisoning|occupational exposure|toxicity in humans)\b", text):
            return result("IRRELEVANT", 0.15, "Chemical name only in a non-medicinal technical context.", hits[0])
        if scientific and not clinical:
            return result("UNCERTAIN", 0.5, "Ingredient found without a clear clinical or toxicological context.", hits[0])
        if scientific and re.search(r"\b(veterinary|equine|horse|horses|colt|foal|feline|bovine|cattle)\b", title):
            return result("UNCERTAIN", 0.4, "Veterinary report; relevance to this human medicinal product has not been established.", hits[0])
        route = str(profile.get("route") or catalog.get("route") or "").lower()
        oral_product = "oral" in route or (not route and re.search(r"\bsyrup\b", str(catalog.get("name") or "").lower()))
        if scientific and oral_product and re.search(r"\b(topical|percutaneous|dermal|transdermal|ophthalmic|skin accumulation)\b", title):
            return result("RELATED_PRODUCT", 0.6, "Ingredient matched in a different administration route; contextual evidence, not direct evidence for this oral product.", hits[0])
        if scientific and re.search(r"\b(rats|mice|murine|beagle|porcine|slice cultures|in[ -]vitro)\b", title):
            return result("RELATED_PRODUCT", 0.6, "Nonclinical ingredient evidence; assess applicability before drawing conclusions about human product risk.", hits[0])
        return result("STRONG_POTENTIAL", 0.82, f"Active substance matched: {', '.join(hits)}. Requires clinical review.", hits[0])
    manufacturer = str(profile.get("manufacturer") or catalog.get("holder") or "").strip()
    if manufacturer and _identity_hit(manufacturer, text):
        return result("UNCERTAIN", 0.55, "Manufacturer only; product identity not established.", manufacturer)
    family = str(profile.get("deviceFamily") or "").strip()
    if device and family and _identity_hit(family, text):
        return result("RELATED_PRODUCT", 0.65, "Device-family context matched.", family)
    return result("IRRELEVANT", 0.2, "No product or active-substance identity established.")


def build_product_search_query(product_id: str, search_profile: dict, source: str) -> dict:
    catalog = search_profile.get("catalog") or {}
    profile = search_profile.get("profile") or {}
    identifiers = search_profile.get("identifiers") or []

    verified = [
        row for row in identifiers
        if str(row.get("verification_status", "SUGGESTED")).upper() == "VERIFIED"
    ]
    suggested = [
        row for row in identifiers
        if str(row.get("verification_status", "SUGGESTED")).upper() == "SUGGESTED"
    ]

    registered_name = profile.get("registeredName") or catalog.get("name") or ""
    brand_names = profile.get("brandNames") or []
    inn = profile.get("inn") or ""
    generic_name = profile.get("genericName") or ""
    active = profile.get("activeIngredients") or re.split(r"[;,]+", str(catalog.get("activeIngredient") or ""))
    active = _unique([*active, *[
        re.sub(r"\s+(?:hydrochloride|hydrobromide)$", "", term, flags=re.I)
        for term in active if re.search(r"\s+(?:hydrochloride|hydrobromide)$", term, re.I)
    ]])
    salts = profile.get("saltForms") or []
    combinations = profile.get("combinationIngredients") or []
    synonyms = profile.get("synonyms") or []
    manufacturer = profile.get("manufacturer") or profile.get("marketingAuthorizationHolder") or catalog.get("holder") or ""

    exact = _unique([
        registered_name,
        catalog.get("name"),
        *brand_names,
        inn,
        generic_name,
        *active,
        *combinations,
    ])
    related = _unique([*exact, *salts, *synonyms, manufacturer])

    for row in verified:
        exact.append(row["value"])
    exact = _unique(exact)

    source_lower = source.lower()
    if source_lower in {"pubmed", "europepmc", "clinicaltrials", "clinicaltrials.gov"}:
        tier1 = exact
        tier2 = _unique([*salts, *combinations, *synonyms])
        tier3 = _unique([manufacturer])
        primary = tier1
    elif source_lower in {"openfda_device", "fda_maude", "device"}:
        device_names = _unique([
            profile.get("deviceName") or "",
            *brand_names,
            profile.get("deviceFamily") or "",
        ])
        model_numbers = profile.get("modelNumbers") or []
        catalogue_numbers = profile.get("catalogueNumbers") or []
        udis = profile.get("udidi") or profile.get("udiDi") or []
        identifiers_by_type = {
            str(row.get("identifier_type", "")).upper(): str(row.get("value", ""))
            for row in verified
        }
        model_numbers = _unique([*model_numbers, identifiers_by_type.get("MODEL_NUMBER", ""), identifiers_by_type.get("CATALOGUE_NUMBER", ""), identifiers_by_type.get("UDI-DI", "")])
        tier1 = _unique([*device_names, *model_numbers, *udis, *catalogue_numbers])
        tier2 = _unique([manufacturer, profile.get("deviceFamily") or ""])
        tier3 = _unique([profile.get("deviceCategory") or ""])
        primary = tier1
    else:
        tier1 = exact
        tier2 = related
        tier3 = _unique([manufacturer, profile.get("deviceFamily") or ""])
        primary = tier1

    all_suggested = _unique([row.get("value") for row in suggested])

    return {
        "productId": product_id,
        "profileVersion": search_profile.get("version"),
        "source": source,
        "tier1": tier1,
        "tier2": tier2,
        "tier3": tier3,
        "suggestedOnly": all_suggested,
        "verifiedIdentities": exact,
        "primaryTerms": primary,
        "searchTerms": _unique([*tier1, *tier2, *tier3]),
    }
