import asyncio
from unittest.mock import AsyncMock, Mock
from uuid import uuid4

import pytest
from fastapi import BackgroundTasks, HTTPException

from src.server.ai.pdf_text import split_into_chunks
from src.server.routes import ai_product_documents as documents
from src.server.routes.monitoring import MonitoringSyncResponse, SyncSourceStatus


def test_chunking_preserves_negation_and_page_markers():
    text = (
        "--- page 1 ---\n"
        "Patient reported adverse reaction.\n\n"
        "--- page 2 ---\n"
        "Patient did not report adverse reaction.\n"
    )
    chunks = split_into_chunks(text, target_chars=100)

    assert any("did not report adverse reaction" in chunk for chunk in chunks)
    assert any("Patient reported adverse reaction" in chunk for chunk in chunks)


def test_scheduled_worker_rejects_an_invalid_or_used_ticket(monkeypatch):
    rest = AsyncMock(return_value=Mock(json=Mock(return_value=None)))
    monkeypatch.setattr(documents, "_rest", rest)
    tasks = BackgroundTasks()
    with pytest.raises(HTTPException) as error:
        asyncio.run(documents.process_scheduled_work(documents.ScheduledWorkRequest(ticket=uuid4()), tasks))
    assert error.value.status_code == 401
    assert not tasks.tasks


def test_scheduled_literature_records_source_failure_for_retry(monkeypatch):
    monitoring = AsyncMock(return_value=MonitoringSyncResponse(
        evidence=[], source_status=[
            SyncSourceStatus(source="PubMed", status="OPERATIONAL"),
            SyncSourceStatus(source="Europe PMC", status="TEMPORARILY_UNAVAILABLE"),
        ],
        search_query="test product", run_started_at="2026-12-24T08:00:00Z",
        run_completed_at="2026-12-24T08:00:01Z",
    ))
    rest = AsyncMock()
    monkeypatch.setattr(documents, "run_monitoring", monitoring)
    monkeypatch.setattr(documents, "_rest", rest)
    asyncio.run(documents._process_scheduled_literature({
        "week_start": "2026-12-21", "product_name": "test product", "product_id": "p1",
        "organization_id": "sygen", "lease_id": "test-lease",
    }))
    request, organization_id = monitoring.await_args.args
    assert organization_id == "sygen"
    assert monitoring.await_args.kwargs == {"background": True}
    assert (request.from_date, request.to_date) == ("2026-12-07", "2026-12-20")
    payload = rest.await_args.kwargs["json_body"]
    assert payload["p_success"] is False
    assert payload["p_result"]["scheduled"] is True
