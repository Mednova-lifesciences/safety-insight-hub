"""Sign-up (server/routes/auth.py) with Supabase stood in for. No network."""

import asyncio
import sys
from pathlib import Path

import pytest
from fastapi import HTTPException

sys.path.insert(0, str(Path(__file__).parent / "src"))

from server.routes import auth  # noqa: E402


class _Response:
    def __init__(self, status_code, body):
        self.status_code = status_code
        self._body = body

    def json(self):
        return self._body


class _World:
    """In-memory Supabase: accounts, organizations and profiles."""

    def __init__(self, answer, status_code=200, profiles=(), fail_on=None):
        self.answer, self.status_code, self.fail_on = answer, status_code, fail_on
        self.profiles = {p: {"id": p} for p in profiles}
        self.organizations, self.deleted_users, self.redeemed = {}, [], []

    async def query(self, table, method="GET", filters=None, data=None, select=None):
        if table == self.fail_on and method == "POST":
            raise Exception("Supabase error: 500")
        if table == "rpc/check_organization_invite":
            return {"organization_id": "org-9", "role": "PV_COORDINATOR"} if data["p_token"] == "good" else None
        if table == "rpc/redeem_organization_invite":
            self.redeemed.append(data["p_user_id"])
            return {"organization_id": "org-9", "role": "PV_COORDINATOR"}
        if table == "profiles":
            if method == "POST":
                self.profiles[data["id"]] = data
                return [data]
            return [p for p in self.profiles.values() if p["id"] == filters["id"]]
        if table == "organizations":
            if method == "POST":
                row = {"id": f"org-{len(self.organizations) + 1}", **data}
                self.organizations[row["id"]] = row
                return [row]
            if method == "DELETE":
                self.organizations.pop(filters["id"], None)
                return []
            return [{"id": "org-9", "name": "Existing", "slug": "existing"}] if "id" in filters else []
        raise AssertionError(table)


def _run(monkeypatch, world, **fields):
    class _Client:
        def __init__(self, **_):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_):
            return False

        async def post(self, *_, **__):
            return _Response(world.status_code, world.answer)

        async def delete(self, url, **__):
            world.deleted_users.append(url.rsplit("/", 1)[1])
            return _Response(200, {})

    monkeypatch.setattr(auth, "get_supabase_client", lambda: world)
    monkeypatch.setattr(auth.httpx, "AsyncClient", _Client)
    request = auth.SignUpRequest(**{
        "email": "new@example.com", "password": "a-long-password", "name": "New Person",
        "organization_name": "New Co", **fields})
    return asyncio.run(auth.sign_up(request))


UNCONFIRMED = {"id": "u-1", "email": "new@example.com", "identities": [{"id": "i-1"}]}
CONFIRM = {"confirmation_required": True, "email": "new@example.com"}


def test_new_company_with_email_confirmation_on(monkeypatch):
    world = _World(UNCONFIRMED)
    assert _run(monkeypatch, world) == CONFIRM
    assert [o["name"] for o in world.organizations.values()] == ["New Co"]
    assert world.profiles["u-1"]["role"] == "PV_MANAGER"
    assert world.deleted_users == []


def test_new_company_with_email_confirmation_off(monkeypatch):
    world = _World({"access_token": "t", "refresh_token": "r", "user": UNCONFIRMED})
    result = _run(monkeypatch, world)
    assert result.access_token == "t" and result.profile.role == "PV_MANAGER"
    assert "invite_code" not in result.organization


def test_refused_account_leaves_no_company(monkeypatch):
    world = _World({"error_code": "weak_password"}, status_code=422)
    with pytest.raises(HTTPException) as error:
        _run(monkeypatch, world)
    assert error.value.detail == "Choose a stronger password."
    assert world.organizations == {} and world.profiles == {}


def test_registered_address_looks_the_same_and_creates_nothing(monkeypatch):
    world = _World({"id": "made-up", "identities": []})
    assert _run(monkeypatch, world) == CONFIRM
    assert world.organizations == {} and world.profiles == {} and world.deleted_users == []


def test_signing_up_twice_before_confirming_keeps_the_first_company(monkeypatch):
    world = _World(UNCONFIRMED, profiles=["u-1"])
    assert _run(monkeypatch, world) == CONFIRM
    assert world.organizations == {} and world.deleted_users == []


@pytest.mark.parametrize("table", ["organizations", "profiles"])
def test_failure_after_the_account_is_undone(monkeypatch, table):
    world = _World(UNCONFIRMED, fail_on=table)
    with pytest.raises(HTTPException):
        _run(monkeypatch, world)
    assert world.organizations == {} and world.deleted_users == ["u-1"]


def test_joining_with_an_invitation(monkeypatch):
    world = _World(UNCONFIRMED)
    assert _run(monkeypatch, world, mode="JOIN_ORG", org_code=" good ") == CONFIRM
    assert world.redeemed == ["u-1"] and world.organizations == {}


def test_bad_invitation_creates_no_account(monkeypatch):
    world = _World(UNCONFIRMED)
    with pytest.raises(HTTPException) as error:
        _run(monkeypatch, world, mode="JOIN_ORG", org_code="bad")
    assert "invitation" in error.value.detail and world.redeemed == []


@pytest.mark.parametrize("password", ["123456", "12345678", "aaaaaaaa", "Password123"])
def test_weak_password_is_refused_before_anything_is_created(monkeypatch, password):
    world = _World({"id": "u1", "identities": [{}]})
    with pytest.raises(HTTPException) as error:
        _run(monkeypatch, world, password=password)
    assert error.value.status_code == 400
    assert not world.organizations and not world.profiles


def _sign_in(monkeypatch, reply):
    class _Client:
        def __init__(self, **_):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_):
            return False

        async def post(self, *_, **__):
            if isinstance(reply, Exception):
                raise reply
            return reply

    monkeypatch.setattr(auth.httpx, "AsyncClient", _Client)
    with pytest.raises(HTTPException) as error:
        asyncio.run(auth.sign_in(auth.SignInRequest(email="a@example.com", password="x")))
    return error.value


def test_wrong_password_and_lost_connection_read_differently(monkeypatch):
    wrong = _sign_in(monkeypatch, _Response(400, {"error_code": "invalid_credentials"}))
    assert (wrong.status_code, wrong.detail) == (401, "Incorrect email or password.")
    for reply in (auth.httpx.ConnectTimeout("x"), _Response(502, {})):
        lost = _sign_in(monkeypatch, reply)
        assert lost.status_code == 503
        assert "not rejected" in lost.detail
    assert _sign_in(monkeypatch, _Response(429, {})).status_code == 429
    unconfirmed = _sign_in(monkeypatch, _Response(400, {"error_code": "email_not_confirmed"}))
    assert "Confirm your email" in unconfirmed.detail
