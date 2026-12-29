import asyncio
from unittest.mock import patch

import httpx
import pytest

from src.server.routes import monitoring
from src.server.routes.monitoring import (
    EvidenceRecord,
    _deduplicate,
    _ema_search,
    _healthcanada_search,
    _mhra_search,
    _tga_search,
)
from src.server.public_article_http import UnsafeArticleURL, resolve_public_destination


def evidence(internal_id: str, doi: str | None = None, pmid: str | None = None) -> EvidenceRecord:
    return EvidenceRecord(
        internal_id=internal_id,
        source_name="PubMed / NCBI",
        source_type="SCIENTIFIC_LITERATURE",
        evidence_class="PEER_REVIEWED_SCIENCE",
        evidence_category="Scientific Literature",
        source_record_id=pmid,
        original_url="https://pubmed.ncbi.nlm.nih.gov/123/",
        canonical_url="https://pubmed.ncbi.nlm.nih.gov/123/",
        title="Dolutegravir safety study",
        doi=doi,
        pmid=pmid,
        retrieved_at="2026-12-15T00:00:00Z",
        search_query="dolutegravir",
        retrieval_method="test",
        extraction_status="ABSTRACT_AVAILABLE",
        duplicate_fingerprint=internal_id,
    )


def test_deduplicate_prefers_one_record_and_reports_duplicates():
    records = [evidence("one", doi="10.1000/test", pmid="123"), evidence("two", doi="10.1000/test", pmid="123")]
    unique, duplicates = _deduplicate(records)
    assert len(unique) == 1
    assert duplicates == 1


@pytest.mark.parametrize(
    "url",
    [
        "http://127.0.0.1/admin",
        "http://10.0.0.1/article",
        "http://169.254.169.254/latest/meta-data",
        "file:///etc/passwd",
    ],
)
def test_ssrf_guard_rejects_local_or_unsupported_urls(url: str):
    with pytest.raises(UnsafeArticleURL):
        resolve_public_destination(url)


class FakeAsyncClient:
    def __init__(self, response: httpx.Response):
        self.response = response

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_args):
        return None

    async def get(self, *_args, **_kwargs):
        return self.response


@pytest.mark.parametrize(
    ("adapter", "url", "body", "expected_source"),
    [
        (
            _ema_search,
            "https://www.ema.europa.eu/en/news",
            '<html><a href="/en/news/dolutegravir-safety-update">Dolutegravir safety update</a></html>',
            "EMA",
        ),
        (
            _mhra_search,
            "https://www.gov.uk/drug-device-alerts.atom",
            '<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>tag:gov.uk,2026:alert</id><title>Dolutegravir safety alert</title><summary>Updated safety information for dolutegravir.</summary><link href="https://www.gov.uk/alert"/><updated>2026-12-15T00:00:00Z</updated></entry></feed>',
            "MHRA",
        ),
        (
            _tga_search,
            "https://www.tga.gov.au/search",
            '<html><a href="/news/dolutegravir">Dolutegravir safety update</a></html>',
            "TGA",
        ),
        (
            _healthcanada_search,
            "https://recalls-rappels.canada.ca/en/search/site",
            '<html><a href="/en/alert-recall/dolutegravir">Dolutegravir recall notice</a></html>',
            "Health Canada",
        ),
    ],
)
def test_international_adapters_parse_matching_public_records(adapter, url, body, expected_source):
    response = httpx.Response(200, text=body, request=httpx.Request("GET", url))
    fake_client = FakeAsyncClient(response)
    with patch.object(monitoring.httpx, "AsyncClient", return_value=fake_client):
        records, status = asyncio.run(adapter("dolutegravir", ["dolutegravir", "lamivudine"]))

    assert status.source == expected_source
    assert status.status == "OPERATIONAL"
    assert len(records) == 1
    assert "dolutegravir" in records[0].title.lower()


def test_actionable_monitoring_filters_irrelevant_uncertain_and_out_of_interval():
    from src.server.routes.monitoring import is_actionable_monitoring_record
    record = evidence("ngc", pmid="123").model_copy(update={"match_class": "STRONG_POTENTIAL", "publication_date": "2020-Dec"})
    assert is_actionable_monitoring_record(record, "2019-01-31", "2024-01-30")
    assert not is_actionable_monitoring_record(record.model_copy(update={"match_class": "IRRELEVANT"}))
    assert not is_actionable_monitoring_record(record.model_copy(update={"match_class": "UNCERTAIN"}))
    assert not is_actionable_monitoring_record(record.model_copy(update={"publication_date": "2024-Feb"}), "2019-01-31", "2024-01-30")
    assert not is_actionable_monitoring_record(record.model_copy(update={"publication_date": "2018"}), "2019-01-31", "2024-01-30")

def test_fda_field_search_and_dates_and_errors():
    from src.server.routes.monitoring import _fda_query, _fda_date, _fda_failure
    query = _fda_query("NGC", ["Diphenhydramine", "Ammonium chloride"], ["patient.drug.medicinalproduct"], "receiptdate", "2019-01-31", "2024-01-30")
    assert 'patient.drug.medicinalproduct:"Diphenhydramine"' in query
    assert 'receiptdate:[20190131 TO 20240130]' in query
    assert '"NGC"' not in query
    assert _fda_date("20200131") == "2020-01-31"
    assert _fda_date("20200231") is None
    req = httpx.Request("GET", "https://api.fda.gov/drug/event.json")
    no_matches = httpx.Response(404, json={"error":{"code":"NOT_FOUND","message":"No matches found!"}}, request=req)
    failure = httpx.Response(404, json={"error":{"code":"NOT_FOUND","message":"Missing endpoint"}}, request=req)
    assert _fda_failure("FDA", httpx.HTTPStatusError("404", request=req, response=no_matches)).status == "OPERATIONAL"
    assert _fda_failure("FDA", httpx.HTTPStatusError("404", request=req, response=failure)).status == "TEMPORARILY_UNAVAILABLE"


def test_literature_query_targets_the_substance_not_passing_mentions():
    from src.server.routes.monitoring import _literature_query
    query = _literature_query(["Relief"], ["Ibuprofen"], "pubmed")
    assert '"Ibuprofen"[Title]' in query
    assert '("Relief"[Title/Abstract]) AND ("Ibuprofen"[Title/Abstract])' in query


def test_source_markup_and_truncation_are_plain():
    from src.server.routes.monitoring import _limited, _plain_text
    assert _plain_text("Metformin in &lt;i&gt;nde1&lt;/i&gt; <span class=\"word\">fish</span>, p &lt; 0.05") == "Metformin in nde1 fish, p < 0.05"
    assert _limited("3412", 25).startswith("3412 records match; only 25")
    assert _limited("25", 25) is None


def test_fda_query_brackets_every_term_without_a_date_range():
    from src.server.routes.monitoring import _fda_query
    query = _fda_query("Diphenhydramine", ["Sodium citrate"], ["product_description"], "report_date", None, None)
    assert query == '(product_description:"Diphenhydramine" OR product_description:"Sodium citrate")'
