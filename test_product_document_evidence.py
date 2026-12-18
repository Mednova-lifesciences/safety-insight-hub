import asyncio
import pytest
from fastapi import HTTPException
from src.server.ai.product_document_evidence import unpack_fields, field_evidence
from src.server.routes import ai_product_documents as route


def test_wrapped_response_becomes_individual_fields_without_losing_sources():
    raw = {"product_name": {"value": "NGC", "source": "Page 1"}}
    assert unpack_fields({"extracted_fields": raw, "conflicts": []}) == raw
    assert unpack_fields(raw) == raw


def test_pdf_page_reference_and_verbatim_excerpt():
    text = "--- page 1 ---\nNGC EXPECTORANT\n--- page 2 ---\n60ML"
    result = field_evidence({"value": "60ML", "source": "Page 2, pack size"}, text)
    assert result["page_number"] == 2
    assert result["original_text"] == "60ML"
    assert result["normalized_value"] == "60ML"


def test_out_of_range_page_is_not_fabricated():
    result = field_evidence({"value": "NGC", "source": "Page 9"}, "--- page 1 ---\nNGC")
    assert result["page_number"] is None


def test_excerpt_must_exist_on_the_cited_page():
    result = field_evidence({"value": "NGC", "source": "Page 2"}, "--- page 1 ---\nNGC\n--- page 2 ---\nOTHER")
    assert result["original_text"] is None


def test_docx_uses_paragraph_reference_without_inventing_page_numbers():
    result = field_evidence("NGC EXPECTORANT", "Title\\n\\nNGC EXPECTORANT")
    assert result["page_number"] is None
    assert result["section_reference"] == "Paragraph 2"
    assert result["original_text"] == "NGC EXPECTORANT"


def test_structured_adverse_reaction_preserves_literal_source():
    value = [{"reaction": "dry mouth", "source_text": "Common: dry mouth"}]
    result = field_evidence(value, "Common: dry mouth")
    assert result["normalized_value"] == value
    assert result["original_text"] == "Common: dry mouth"


def test_reconciliation_rejects_missing_secret(monkeypatch):
    monkeypatch.setenv("PRODUCT_DOCUMENT_WORKER_SECRET", "test-worker-secret")
    request = route.ReconcileEvidenceRequest(organization_id="org", product_id="product", document_version_id="v")
    with pytest.raises(HTTPException) as error:
        asyncio.run(route.reconcile_evidence(request, None))
    assert error.value.status_code == 401


def test_reconciliation_is_repeatable_and_does_not_regenerate_or_approve(monkeypatch):
    monkeypatch.setenv("PRODUCT_DOCUMENT_WORKER_SECRET", "test-worker-secret")
    stored = {}; updates = []
    extraction = {"id": "e", "review_status": "UNREVIEWED", "extraction_status": "COMPLETED",
        "extracted_fields": {"extracted_fields": {"name": {"value": "NGC", "source": "Page 1"}}},
        "extracted_text": "--- page 1 ---\nNGC"}
    class Response:
        def __init__(self, data): self.data = data
        def json(self): return self.data
    async def version(_): return {"id": "v", "document_id": "d", "organization_id": "org"}
    async def document(_): return {"id": "d", "organization_id": "org", "product_id": "product"}
    async def rest(method, path, **kwargs):
        if method == "GET":
            return Response([extraction] if path.endswith("extractions") else [{"id": "c", "content": "--- page 1 ---\nNGC"}])
        if method == "POST":
            assert kwargs["prefer"] == "resolution=ignore-duplicates"
            row = kwargs["json_body"]; stored.setdefault(row["field_key"], row)
        else:
            updates.append((path, kwargs["json_body"]))
            if path.endswith("extractions"): extraction.update(kwargs["json_body"])
        return Response([])
    monkeypatch.setattr(route, "_get_document_version", version)
    monkeypatch.setattr(route, "_get_document", document)
    monkeypatch.setattr(route, "_rest", rest)
    request = route.ReconcileEvidenceRequest(organization_id="org", product_id="product", document_version_id="v")
    first = asyncio.run(route.reconcile_evidence(request, "test-worker-secret"))
    second = asyncio.run(route.reconcile_evidence(request, "test-worker-secret"))
    assert first == second
    assert len(stored) == 1
    assert stored["name"]["validation_status"] == "PENDING"
    assert extraction["extracted_fields"]["name"]["value"] == "NGC"
    assert all("embedding" not in body for _, body in updates)
    assert any(body == {"page_start": 1, "page_end": 1} for _, body in updates)


def test_reconciliation_rejects_wrong_organization_before_writes(monkeypatch):
    monkeypatch.setenv("PRODUCT_DOCUMENT_WORKER_SECRET", "test-worker-secret")
    async def version(_): return {"id": "v", "document_id": "d", "organization_id": "other"}
    async def document(_): return {"id": "d", "organization_id": "other", "product_id": "product"}
    monkeypatch.setattr(route, "_get_document_version", version)
    monkeypatch.setattr(route, "_get_document", document)
    request = route.ReconcileEvidenceRequest(organization_id="org", product_id="product", document_version_id="v")
    with pytest.raises(HTTPException) as error:
        asyncio.run(route.reconcile_evidence(request, "test-worker-secret"))
    assert error.value.status_code == 403


def test_reconciliation_does_not_change_reviewed_extractions(monkeypatch):
    monkeypatch.setenv("PRODUCT_DOCUMENT_WORKER_SECRET", "test-worker-secret")
    async def version(_): return {"id": "v", "document_id": "d", "organization_id": "org"}
    async def document(_): return {"id": "d", "organization_id": "org", "product_id": "product"}
    class Response:
        def json(self): return [{"review_status": "APPROVED"}]
    async def rest(method, path, **kwargs):
        assert method == "GET", "Reviewed extraction must not be written"
        return Response()
    monkeypatch.setattr(route, "_get_document_version", version)
    monkeypatch.setattr(route, "_get_document", document)
    monkeypatch.setattr(route, "_rest", rest)
    request = route.ReconcileEvidenceRequest(organization_id="org", product_id="product", document_version_id="v")
    with pytest.raises(HTTPException) as error:
        asyncio.run(route.reconcile_evidence(request, "test-worker-secret"))
    assert error.value.status_code == 409
