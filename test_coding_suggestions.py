"""The legacy coding endpoint must never create an accept-ready demo code."""

import sys
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException, Request

sys.path.insert(0, str(Path(__file__).parent / "src"))

from server.dependencies import AuthenticatedUser  # noqa: E402
from server.routes import coding  # noqa: E402


class _AuditClient:
    async def create_audit_event(self, *args):
        return None


class CodingSuggestionTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.user = AuthenticatedUser("u-1", "test@example.com", "org-1", "PV_COORDINATOR")
        self.http_request = Request({"type": "http", "headers": [(b"authorization", b"Bearer test")]})
        self.writes = []

    async def _request(self, request, method, path, **kwargs):
        if method == "GET":
            return [{"id": "case-1"}]
        self.writes.append((method, path, kwargs))
        return []

    async def test_real_meddra_reaction_is_persisted_with_real_version(self):
        with patch.object(coding, "_coding_request", side_effect=self._request), patch.object(
            coding, "get_supabase_client", return_value=_AuditClient()
        ):
            result = await coding.suggest_coding(
                "case-1",
                coding.CodingRequest(caseId="case-1", sourceText="Pyrexia", kind="REACTION"),
                self.http_request,
                self.user,
            )
        self.assertEqual(len(result), 1)
        self.assertEqual(result[0]["dictionary"], "MedDRA")
        self.assertEqual(result[0]["dictionaryVersion"], "29.1")
        self.assertEqual(result[0]["matchType"], "EXACT")
        self.assertEqual(result[0]["code"], coding._load_meddra()[1]["pyrexia"].code)
        self.assertEqual(len(self.writes), 1)

    async def test_unverified_whodrug_is_refused_before_any_database_write(self):
        with patch.object(coding, "_coding_request", side_effect=self._request):
            with self.assertRaises(HTTPException) as result:
                await coding.suggest_coding(
                    "case-1",
                    coding.CodingRequest(caseId="case-1", sourceText="Paracetamol", kind="DRUG"),
                    self.http_request,
                    self.user,
                )
        self.assertEqual(result.exception.status_code, 503)
        self.assertEqual(self.writes, [])
