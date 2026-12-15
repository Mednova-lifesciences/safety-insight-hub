import pytest

from src.server.routes.monitoring import (
    EvidenceRecord,
    _deduplicate,
    _safe_public_url,
)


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
    safe, message = _safe_public_url(url)
    assert safe is False
    assert message
