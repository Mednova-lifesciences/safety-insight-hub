import asyncio
import copy
import sys
from pathlib import Path

import pytest


sys.path.insert(0, str(Path(__file__).parent / "src"))

from server.dependencies import AuthenticatedUser
from server.routes import compatibility


class CompatibilityClient:
    def __init__(self):
        self.queries = []
        self.rows = {
            "pv_linelist_jobs": {
                "org-A": [{"data": {"id": "job-A"}}],
                "org-B": [{"data": {"id": "job-B"}}],
            },
            "pv_psur_documents": {
                "org-A": [{"data": {"id": "psur-A"}}],
                "org-B": [{"data": {"id": "psur-B"}}],
            },
            "pv_notifications": {
                "org-A": [{"data": {"id": "notification-A"}}],
                "org-B": [{"data": {"id": "notification-B"}}],
            },
        }

    async def query(self, table, method="GET", filters=None, data=None, select=None):
        self.queries.append(
            {"table": table, "method": method, "filters": copy.deepcopy(filters), "select": select}
        )
        organization_id = (filters or {}).get("organization_id")
        return copy.deepcopy(self.rows.get(table, {}).get(organization_id, []))


@pytest.mark.parametrize(
    ("endpoint_name", "table", "org_a_id", "org_b_id"),
    [
        ("list_linelist_jobs", "pv_linelist_jobs", "job-A", "job-B"),
        ("list_psur_documents", "pv_psur_documents", "psur-A", "psur-B"),
        ("list_notifications", "pv_notifications", "notification-A", "notification-B"),
    ],
)
def test_compatibility_endpoints_only_return_authenticated_organisation(
    monkeypatch, endpoint_name, table, org_a_id, org_b_id
):
    client = CompatibilityClient()
    monkeypatch.setattr(compatibility, "get_supabase_client", lambda: client)
    endpoint = getattr(compatibility, endpoint_name)

    for org_id, expected_id in (("org-A", org_a_id), ("org-B", org_b_id)):
        user = AuthenticatedUser("user", "user@example.com", org_id, "PV_COORDINATOR")
        result = asyncio.run(endpoint(user=user))
        assert result == [{"id": expected_id}]
        assert client.queries[-1]["table"] == table
        assert client.queries[-1]["filters"] == {"organization_id": org_id}


def test_compatibility_endpoints_preserve_empty_list_response(monkeypatch):
    client = CompatibilityClient()
    client.rows["pv_notifications"] = {}
    monkeypatch.setattr(compatibility, "get_supabase_client", lambda: client)
    user = AuthenticatedUser("user", "user@example.com", "org-empty", "PV_COORDINATOR")

    assert asyncio.run(compatibility.list_notifications(user=user)) == []
    assert client.queries[-1]["filters"] == {"organization_id": "org-empty"}
