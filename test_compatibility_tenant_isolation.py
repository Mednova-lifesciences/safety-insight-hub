import asyncio
import copy
import sys
from pathlib import Path

import pytest
from fastapi import HTTPException


sys.path.insert(0, str(Path(__file__).parent / "src"))

from server.dependencies import AuthenticatedUser
from server.routes import compatibility


class CompatibilityClient:
    def __init__(self):
        self.queries = []
        self.rows = {
            "pv_linelist_jobs": {
                "org-A": [{"data": {"id": "ll-A", "kind": "JOB"}}],
                "org-B": [{"data": {"id": "ll-B", "kind": "JOB"}}],
            },
            "pv_psur_documents": {
                "org-A": [{"data": {"id": "psur-A", "kind": "DOCUMENT"}}],
                "org-B": [{"data": {"id": "psur-B", "kind": "DOCUMENT"}}],
            },
            "pv_notifications": {
                "org-A": [{"data": {"id": "nt-A"}}],
                "org-B": [{"data": {"id": "nt-B"}}],
            },
        }

    async def query(self, table, method="GET", filters=None, data=None, select=None):
        self.queries.append(
            {
                "table": table,
                "method": method,
                "filters": copy.deepcopy(filters),
                "data": copy.deepcopy(data),
                "select": select,
            }
        )
        if method == "GET":
            organization_id = (filters or {}).get("organization_id")
            return copy.deepcopy(self.rows.get(table, {}).get(organization_id, []))
        return [copy.deepcopy(data)] if data is not None else []


def run(coro):
    return asyncio.run(coro)


@pytest.mark.parametrize(
    ("org_id", "endpoint_name", "table", "expected_id"),
    [
        ("org-A", "list_linelist_jobs", "pv_linelist_jobs", "ll-A"),
        ("org-B", "list_linelist_jobs", "pv_linelist_jobs", "ll-B"),
        ("org-A", "list_psur_documents", "pv_psur_documents", "psur-A"),
        ("org-B", "list_psur_documents", "pv_psur_documents", "psur-B"),
        ("org-A", "list_notifications", "pv_notifications", "nt-A"),
        ("org-B", "list_notifications", "pv_notifications", "nt-B"),
    ],
)
def test_compatibility_endpoints_are_organisation_scoped(
    monkeypatch,
    org_id,
    endpoint_name,
    table,
    expected_id,
):
    client = CompatibilityClient()
    monkeypatch.setattr(compatibility, "get_supabase_client", lambda: client)
    user = AuthenticatedUser("u-1", "user@example.com", org_id, "PV_COORDINATOR")

    endpoint = getattr(compatibility, endpoint_name)
    result = run(endpoint(user=user))

    assert result[0]["id"] == expected_id
    matching = [q for q in client.queries if q["table"] == table]
    assert matching
    assert matching[0]["filters"] == {"organization_id": org_id}


def test_request_information_patch_requires_conversation_and_org(monkeypatch):
    client = CompatibilityClient()
    monkeypatch.setattr(compatibility, "get_supabase_client", lambda: client)
    monkeypatch.setattr(
        compatibility,
        "_record_pv_audit_event",
        lambda *args, **kwargs: asyncio.sleep(0),
    )

    stored = {
        "pv_intake_conversations": {
            "org-A": [{"id": "conv-A", "data": {"status": "NEW", "messages": []}}],
            "org-B": [{"id": "conv-B", "data": {"status": "NEW", "messages": []}}],
        }
    }

    async def query(table, method="GET", filters=None, data=None, select=None):
        client.queries.append(
            {"table": table, "method": method, "filters": copy.deepcopy(filters), "data": copy.deepcopy(data)}
        )
        if method == "GET":
            organization_id = (filters or {}).get("organization_id")
            conversation_id = (filters or {}).get("id")
            rows = stored.get(table, {}).get(organization_id, [])
            return [row for row in rows if row["id"] == conversation_id]
        return [copy.deepcopy(data)]

    client.query = query

    user_a = AuthenticatedUser("u-A", "a@example.com", "org-A", "PV_COORDINATOR")
    body = compatibility.RequestInformationBody(fields=["patient"], message="Please respond")

    result = run(
        compatibility.request_intake_information(
            conversation_id="conv-A",
            body=body,
            user=user_a,
        )
    )
    assert result["status"] == "IN_REVIEW"

    patch_queries = [
        q
        for q in client.queries
        if q["table"] == "pv_intake_conversations" and q["method"] == "PATCH"
    ]
    assert patch_queries[-1]["filters"] == {"id": "conv-A", "organization_id": "org-A"}

    try:
        run(
            compatibility.request_intake_information(
                conversation_id="conv-B",
                body=body,
                user=user_a,
            )
        )
        assert False, "foreign conversation must be refused"
    except HTTPException as exc:
        assert exc.status_code == 404


def test_case_conversion_uses_only_authenticated_organisation(monkeypatch):
    client = CompatibilityClient()
    calls = []

    async def query(table, method="GET", filters=None, data=None, select=None):
        calls.append(
            {
                "table": table,
                "method": method,
                "filters": copy.deepcopy(filters),
                "data": copy.deepcopy(data),
            }
        )
        if table == "pv_cases" and method == "POST":
            return [copy.deepcopy(data)]
        if table == "pv_intake_conversations" and method == "PATCH":
            return [copy.deepcopy(data)]
        return []

    client.query = query
    monkeypatch.setattr(compatibility, "get_supabase_client", lambda: client)
    monkeypatch.setattr(compatibility.random, "randint", lambda start, end: 912345)
    monkeypatch.setattr(
        compatibility,
        "_record_pv_audit_event",
        lambda *args, **kwargs: asyncio.sleep(0),
    )
    monkeypatch.setattr(
        compatibility,
        "_push_pv_notification",
        lambda *args, **kwargs: asyncio.sleep(0),
    )

    conversation = {
        "id": "conv-A",
        "organization_id": "org-A",
        "data": {
            "status": "READY_FOR_REVIEW",
            "linkedCaseId": None,
            "criteria": {"reporter": True, "patient": True, "product": True, "event": True},
            "extracted": [
                {"field": "Patient", "value": "Patient A"},
                {"field": "Suspect product", "value": "Elbe medicine"},
                {"field": "Adverse event", "value": "Rash"},
            ],
            "reporterName": "Reporter A",
            "reporterNumberMasked": "+234...",
            "consent": "GRANTED",
            "lastMessage": "Rash after dose",
        },
    }

    async def get_row(conversation_id, organization_id):
        if organization_id == "org-A" and conversation_id == "conv-A":
            return copy.deepcopy(conversation)
        return None

    async def get_or_raise(conversation_id, organization_id):
        row = await get_row(conversation_id, organization_id)
        if not row:
            raise HTTPException(status_code=404, detail="Conversation not found")
        return row

    monkeypatch.setattr(compatibility, "_get_conversation_row", get_or_raise)

    user = AuthenticatedUser("u-A", "a@example.com", "org-A", "PV_COORDINATOR")
    result = run(
        compatibility.convert_intake_conversation(
            conversation_id="conv-A",
            user=user,
        )
    )

    assert result["caseId"].startswith("MN-")

    case_posts = [
        c
        for c in calls
        if c["table"] == "pv_cases" and c["method"] == "POST"
    ]
    assert case_posts
    assert case_posts[0]["data"]["organization_id"] == "org-A"

    assert not any(
        c["table"] == "pv_cases" and c["method"] == "GET"
        for c in calls
    )

    conversation_patches = [
        c
        for c in calls
        if c["table"] == "pv_intake_conversations" and c["method"] == "PATCH"
    ]
    assert conversation_patches
    assert conversation_patches[0]["filters"] == {
        "id": "conv-A",
        "organization_id": "org-A",
    }
