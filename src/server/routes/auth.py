"""
Authentication routes
"""
from fastapi import APIRouter, HTTPException, status, Depends
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from pydantic import BaseModel
from typing import Literal, Optional
import httpx
import os
import re
import secrets
import string
import logging

from ..db import get_supabase_client
from ..roles import JOINABLE_ROLES, normalize_role

logger = logging.getLogger(__name__)

SUPABASE_URL = os.getenv("SUPABASE_URL", "").rstrip("/")
SUPABASE_SERVICE_ROLE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "") or os.getenv("SERVICE_ROLE_KEY", "")

router = APIRouter()
security = HTTPBearer()

class SignUpRequest(BaseModel):
    email: str
    password: str
    name: str
    mode: Literal["CREATE_ORG", "JOIN_ORG"] = "CREATE_ORG"
    organization_name: Optional[str] = None
    org_code: Optional[str] = None
    # JOIN_ORG only: which role the invite code grants.
    #
    # Never trust a role value outside this pair. CREATE_ORG always mints
    # PV_MANAGER, and the three NAFDAC assessor roles are not reachable
    # through signup at all — they are provisioned by an administrator who
    # hands over initial credentials. See JOINABLE_ROLES in ..roles.
    role: Optional[Literal["PV_COORDINATOR", "FIELD_ASSOCIATE"]] = None

class SignInRequest(BaseModel):
    email: str
    password: str

class UserProfile(BaseModel):
    user_id: str
    email: str
    organization_id: Optional[str] = None
    role: str
    created_at: Optional[str] = None

class AuthResponse(BaseModel):
    access_token: str
    refresh_token: Optional[str]
    token_type: str = "bearer"
    user: dict
    profile: UserProfile
    organization: Optional[dict] = None


def _slugify(value: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", value.strip().lower()).strip("-")
    return slug or "org"


def _random_suffix(length: int = 4) -> str:
    """Low-entropy suffix for the public slug only — not a secret, just
    enough to avoid two companies with similar names colliding."""
    alphabet = string.ascii_lowercase + string.digits
    return "".join(secrets.choice(alphabet) for _ in range(length))


def _generate_invite_code() -> str:
    """The invite code is a real credential — it gates joining an
    organization as PV_COORDINATOR — so it needs cryptographic entropy,
    not a short human-guessable string derived from public fields like the
    org name. 18 random bytes = 144 bits, URL-safe for copy/paste."""
    return secrets.token_urlsafe(18)


async def _create_organization_with_unique_codes(db, name: str) -> dict:
    """Creates an organization with a globally-unique public slug and a
    private invite code, retrying on the rare random collision instead of
    trusting a single guess against the unique DB indexes."""
    for _ in range(5):
        slug = f"{_slugify(name)}-{_random_suffix()}"
        invite_code = _generate_invite_code()
        existing = await db.query(
            "organizations",
            filters={"slug": slug},
            select="id",
        )
        if existing:
            continue
        created = await db.query(
            "organizations",
            method="POST",
            data={"name": name, "slug": slug, "invite_code": invite_code},
        )
        return created[0]
    raise HTTPException(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        detail="Could not allocate a unique organization link — try again",
    )


async def _load_profile_async(user_id: str, email: str) -> tuple[UserProfile, Optional[dict]]:
    profile = await get_supabase_client().get_user_profile(user_id)
    if not profile:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="User profile not found")

    organization = profile.get("organizations")
    if isinstance(organization, list):
        organization = organization[0] if organization else None
    if organization:
        # This service-role lookup bypasses the DB's column-level grants
        # that keep invite_code out of anon/authenticated SELECTs — every
        # sign-in must strip it back out here, or it re-leaks to every
        # user regardless of role. The one deliberate exception is the
        # CREATE_ORG branch of sign_up below, which shows it once at
        # creation time; everywhere else (including this shared helper,
        # used by both /signin and /me) it's manager-gated via the
        # get_organization_invite_code() RPC instead.
        organization = {k: v for k, v in organization.items() if k != "invite_code"}
    return (
        UserProfile(
            user_id=user_id,
            email=email,
            organization_id=profile.get("organization_id"),
            role=normalize_role(profile.get("role", "")),
            created_at=profile.get("created_at"),
        ),
        organization,
    )

# What the person sees when Supabase refuses the account itself. Anything not
# listed gets the generic message; Supabase's own text is never passed through.
_SIGNUP_ERRORS = {
    "weak_password": "Choose a stronger password.",
    "email_address_invalid": "Enter a valid email address.",
    "validation_failed": "Check the email address and password, then try again.",
    "signup_disabled": "New accounts are not being accepted right now.",
    "over_email_send_rate_limit": "Too many sign-up emails were sent recently. Try again later.",
    "over_request_rate_limit": "Too many attempts. Try again in a few minutes.",
}


# Kept in step with passwordProblem in src/lib/password-rules.ts.
_COMMON_PASSWORDS = {
    "password", "passw0rd", "password1", "password12", "password123", "qwertyui",
    "qwertyuiop", "qwerty123", "abcd1234", "abc12345", "admin123", "welcome1",
    "welcome123", "letmein1", "iloveyou", "changeme",
}


def _password_problem(password: str) -> Optional[str]:
    if len(password) < 8:
        return "Use a password of at least 8 characters."
    if password.isdigit():
        return "Use letters as well as numbers in the password."
    if len(set(password)) == 1 or password.lower() in _COMMON_PASSWORDS:
        return "That password is too easy to guess. Choose another."
    return None


def _confirmation_required(email: str) -> dict:
    """Same answer whether the account is new or the address was already
    registered, so sign-up cannot be used to find out who has an account."""
    return {"confirmation_required": True, "email": email}


async def _undo_signup(db, user_id: str, organization_id: Optional[str]) -> None:
    """Remove what a failed sign-up created, so the person can try again.
    Never touches an account that has a profile."""
    try:
        if await db.query("profiles", filters={"id": user_id}, select="id"):
            return
        if organization_id:
            await db.query("organizations", method="DELETE", filters={"id": organization_id})
        async with httpx.AsyncClient(timeout=15) as client:
            response = await client.delete(
                f"{SUPABASE_URL}/auth/v1/admin/users/{user_id}",
                headers={"apikey": SUPABASE_SERVICE_ROLE_KEY,
                         "Authorization": f"Bearer {SUPABASE_SERVICE_ROLE_KEY}"},
            )
        if response.status_code >= 400:
            logger.error("Sign up cleanup: account removal returned %s", response.status_code)
    except Exception as e:
        logger.error("Sign up cleanup failed: %s", type(e).__name__)


@router.post("/signup")
async def sign_up(request: SignUpRequest):
    """Create a new organization or redeem an email-bound, one-use invitation.

    The account is created first and the organization second: an account
    Supabase refuses must not leave an ownerless organization behind."""
    db = get_supabase_client()
    email = request.email.strip()
    joining = request.mode == "JOIN_ORG"
    org_code = (request.org_code or "").strip()
    user_id: Optional[str] = None
    created_organization_id: Optional[str] = None
    if problem := _password_problem(request.password):
        raise HTTPException(status_code=400, detail=problem)

    try:
        invite = None
        if joining:
            if not org_code:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="An organization code is required to join an existing organization",
                )
            invite = await db.query(
                "rpc/check_organization_invite", method="POST",
                data={"p_token": org_code, "p_email": email},
            )
            if not invite:
                raise HTTPException(status_code=400, detail="Invalid, expired, or already used invitation")

        async with httpx.AsyncClient(timeout=30) as client:
            auth_response = await client.post(
                f"{SUPABASE_URL}/auth/v1/signup",
                headers={
                    "apikey": SUPABASE_SERVICE_ROLE_KEY,
                    "Content-Type": "application/json"
                },
                json={
                    "email": email,
                    "password": request.password,
                    "data": {"name": request.name},
                }
            )

        if auth_response.status_code >= 400:
            try:
                code = auth_response.json().get("error_code")
            except ValueError:
                code = None
            logger.warning("Sign up refused: status=%s code=%s", auth_response.status_code, code)
            if code in ("user_already_exists", "email_exists"):
                return _confirmation_required(email)
            raise HTTPException(
                status_code=429 if auth_response.status_code == 429 else 400,
                detail=_SIGNUP_ERRORS.get(code, "The account could not be created. Please try again."),
            )

        # With email confirmation on, Supabase returns the user itself and no
        # session. With it off, it returns a session holding the user.
        auth_data = auth_response.json()
        auth_user = auth_data.get("user") or auth_data
        access_token = auth_data.get("access_token")
        # An address that is already registered comes back as a made-up user
        # with no identities. Nothing was created and nothing should be.
        if not auth_user.get("id") or auth_user.get("identities") == []:
            return _confirmation_required(email)
        user_id = auth_user["id"]

        # Signing up again before confirming returns the same account, which
        # is already set up. Supabase has re-sent the link.
        if await db.query("profiles", filters={"id": user_id}, select="id"):
            return _confirmation_required(email)

        if joining:
            redeemed = await db.query(
                "rpc/redeem_organization_invite", method="POST",
                data={"p_token": org_code, "p_email": email,
                      "p_user_id": user_id, "p_name": request.name},
            )
            role = redeemed["role"]
            organization = (await db.query(
                "organizations", filters={"id": redeemed["organization_id"]}, select="id,name,slug"))[0]
        else:
            organization = await _create_organization_with_unique_codes(
                db, (request.organization_name or "").strip() or f"{email}'s Organization"
            )
            created_organization_id = organization["id"]
            role = "PV_MANAGER"
            await db.query(
                "profiles", method="POST",
                data={"id": user_id, "organization_id": organization["id"],
                      "full_name": request.name, "email": email, "role": role},
            )

        if not access_token:
            return _confirmation_required(email)

        return AuthResponse(
            access_token=access_token,
            refresh_token=auth_data.get("refresh_token"),
            user={"id": user_id, "email": email, "user_metadata": {"name": request.name}},
            profile=UserProfile(
                user_id=user_id, email=email, organization_id=organization["id"], role=role,
            ),
            # The invite code is a credential and is never returned here.
            organization={k: v for k, v in organization.items() if k != "invite_code"},
        )

    except Exception as e:
        if user_id:
            await _undo_signup(db, user_id, created_organization_id)
        if isinstance(e, HTTPException):
            raise
        logger.error("Sign up failed: %s", type(e).__name__)
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Sign up could not be completed. Please try again.",
        ) from e

_SIGN_IN_UNAVAILABLE = "Sign-in is temporarily unavailable. Your password was not rejected. Try again in a moment."


@router.post("/signin")
async def sign_in(request: SignInRequest):
    """
    Sign in with email/password
    Returns JWT token and user profile
    """
    logger.info("AUTH: signin endpoint reached")
    try:
        async with httpx.AsyncClient(timeout=20) as client:
            logger.info("AUTH: Supabase authentication attempted")
            response = await client.post(
                f"{SUPABASE_URL}/auth/v1/token?grant_type=password",
                headers={
                    "apikey": SUPABASE_SERVICE_ROLE_KEY,
                    "Content-Type": "application/json"
                },
                json={
                    "email": request.email,
                    "password": request.password
                }
            )
        
        if response.status_code >= 500:
            logger.error("AUTH: Supabase unavailable, status=%s", response.status_code)
            raise HTTPException(status_code=503, detail=_SIGN_IN_UNAVAILABLE)
        if response.status_code >= 400:
            error_payload = response.json()
            logger.warning(
                "AUTH: Supabase authentication failed with status=%s code=%s error=%s",
                response.status_code,
                error_payload.get("error_code"),
                error_payload.get("error"),
            )
            if response.status_code == 429:
                raise HTTPException(
                    status_code=429, detail="Too many attempts. Try again in a few minutes.")
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Confirm your email address first, using the link we sent you."
                if error_payload.get("error_code") == "email_not_confirmed"
                else "Incorrect email or password.",
            )
        
        data = response.json()
        logger.info("AUTH: Supabase authentication succeeded")
        user_data = data.get("user", {})
        user_id = user_data.get("id")
        email = user_data.get("email")
        
        profile, organization = await _load_profile_async(user_id, email)
        
        return AuthResponse(
            access_token=data.get("access_token"),
            refresh_token=data.get("refresh_token"),
            user={
                "id": user_id,
                "email": email,
                "user_metadata": {
                    "name": email.split("@")[0]
                }
            },
            profile=profile,
            organization=organization,
        )
    
    except HTTPException:
        raise
    except Exception as e:
        # A dropped connection or a fault on our side says nothing about the
        # password, so it must not read as a wrong one.
        logger.error("Sign in error: %s", type(e).__name__)
        raise HTTPException(status_code=503, detail=_SIGN_IN_UNAVAILABLE)

@router.get("/me")
async def get_current_user(credentials: HTTPAuthorizationCredentials = Depends(security)):
    """
    Get current user profile using Bearer token
    """
    try:
        token = credentials.credentials
        
        async with httpx.AsyncClient() as client:
            # Verify token with Supabase
            response = await client.get(
                f"{SUPABASE_URL}/auth/v1/user",
                headers={
                    "Authorization": f"Bearer {token}",
                    "apikey": SUPABASE_SERVICE_ROLE_KEY
                }
            )
        
        if response.status_code >= 400:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid token"
            )
        
        user_data = response.json()
        user_id = user_data.get("id")
        email = user_data.get("email")
        
        profile, _ = await _load_profile_async(user_id, email)
        
        return profile
    
    except HTTPException:
        raise
    except Exception as e:
        # The token was already accepted above (or never reached), so this
        # is a transient server/database failure — not a reason to sign the
        # user out. 503 lets the app retry; 401 made it log people out on
        # any network blip while loading their profile.
        logger.error(f"Get current user error: {type(e).__name__}: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Your profile could not be loaded right now. Please try again."
        )

@router.post("/signout")
async def sign_out(credentials: HTTPAuthorizationCredentials = Depends(security)):
    """Revoke this Supabase refresh session and clear cached identity."""
    from ..dependencies import forget_cached_identity
    token = credentials.credentials
    forget_cached_identity(token)
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            response = await client.post(
                f"{SUPABASE_URL}/auth/v1/logout",
                params={"scope": "local"},
                headers={"apikey": SUPABASE_SERVICE_ROLE_KEY,
                         "Authorization": f"Bearer {token}"},
            )
        if response.status_code not in (200, 204, 401, 403):
            raise HTTPException(status_code=503, detail="Session revocation could not be verified")
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=503, detail="Session revocation could not be verified") from exc
    return {"message": "Signed out successfully"}
