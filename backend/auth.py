"""Authentication, Argon2id/bcrypt password hashing, refresh rotation, Redis rate limiting, and signed media URLs."""

import asyncio
from collections import defaultdict
from datetime import datetime, timedelta
import hashlib
import hmac
import ipaddress
import json
import logging
import os
from pathlib import Path
import re
import secrets
import time
from typing import Any, Dict, List, Optional
import uuid

import bcrypt
from fastapi import Depends, HTTPException, Query, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

logger = logging.getLogger("driveconnector.auth")


def _is_trusted_proxy_peer(peer_host: str) -> bool:
    if not peer_host:
        return False
    try:
        ip_obj = ipaddress.ip_address(peer_host)
        return bool(ip_obj.is_private or ip_obj.is_loopback or ip_obj.is_link_local)
    except ValueError:
        return peer_host in ("localhost", "testclient")


def extract_client_ip(request: Request) -> str:
    """Resolve client IP safely — only trust proxy headers when peer is a local/private reverse proxy."""
    peer_host = str(request.client.host).strip() if (request.client and request.client.host) else ""
    if _is_trusted_proxy_peer(peer_host):
        app_state = getattr(getattr(request, "app", None), "state", None)
        cur_settings = getattr(app_state, "settings", settings) if app_state else settings
        if getattr(cur_settings, "TRUST_CF_CONNECTING_IP", False):
            cf_ip = (request.headers.get("CF-Connecting-IP") or "").strip()
            if cf_ip:
                return cf_ip
        real_ip = (request.headers.get("X-Real-IP") or "").strip()
        if real_ip:
            return real_ip
        fwd = (request.headers.get("X-Forwarded-For") or "").strip()
        if fwd:
            # Rightmost non-private IP in X-Forwarded-For cannot be spoofed by client prefixing
            candidates = [part.strip() for part in fwd.split(",") if part.strip()]
            for cand in reversed(candidates):
                try:
                    ip_obj = ipaddress.ip_address(cand)
                    if not (ip_obj.is_private or ip_obj.is_loopback or ip_obj.is_link_local):
                        return cand
                except ValueError:
                    continue
            if candidates:
                return candidates[-1]
    return peer_host or "unknown"
import jwt
from pydantic import BaseModel

try:
    from argon2 import PasswordHasher, Type as Argon2Type
    from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

    _ARGON2_HASHER: Optional[PasswordHasher] = PasswordHasher(
        time_cost=2,
        memory_cost=65536,
        parallelism=2,
        hash_len=32,
        salt_len=16,
        type=Argon2Type.ID,
    )
except ImportError:  # pragma: no cover
    _ARGON2_HASHER = None
    InvalidHashError = ValueError  # type: ignore[assignment,misc]
    VerificationError = ValueError  # type: ignore[assignment,misc]
    VerifyMismatchError = ValueError  # type: ignore[assignment,misc]

try:
    from config import settings
except ImportError:
    from backend.config import settings

try:
    from database import get_db
except ImportError:
    from backend.database import get_db

try:
    from backend.permissions import resolve_user_permissions, user_has_permission
except ImportError:
    from permissions import resolve_user_permissions, user_has_permission

security = HTTPBearer(auto_error=False)


class UserLogin(BaseModel):
    username: str
    password: str


class UserResponse(BaseModel):
    username: str
    role: str
    created_at: datetime


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int


try:
    from backend.auth_stores import (
        DeviceSessionStore,
        LoginRateLimiter,
        RefreshTokenStore,
        WebLoginCodeStore,
        _merge_ip_history,
        detect_device_info,
        device_session_store,
        extract_device_id,
        rate_limiter,
        refresh_token_store,
        web_code_store,
    )
except ImportError:
    from auth_stores import (  # type: ignore
        DeviceSessionStore,
        LoginRateLimiter,
        RefreshTokenStore,
        WebLoginCodeStore,
        _merge_ip_history,
        detect_device_info,
        device_session_store,
        extract_device_id,
        rate_limiter,
        refresh_token_store,
        web_code_store,
    )


def hash_password(password: str) -> str:
    """Hash plain password using Argon2id (falling back to bcrypt if argon2-cffi is unavailable)."""
    if _ARGON2_HASHER is not None:
        return _ARGON2_HASHER.hash(password)
    salt = bcrypt.gensalt(rounds=12)
    return bcrypt.hashpw(password.encode("utf-8"), salt).decode("utf-8")


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verify Argon2id or legacy bcrypt password hashes safely."""
    if not hashed_password or not isinstance(hashed_password, str):
        return False
    if hashed_password.startswith("$argon2"):
        if _ARGON2_HASHER is None:
            return False
        try:
            return bool(_ARGON2_HASHER.verify(hashed_password, plain_password))
        except (VerifyMismatchError, VerificationError, InvalidHashError, ValueError, TypeError):
            return False
    try:
        return bcrypt.checkpw(plain_password.encode("utf-8"), hashed_password.encode("utf-8"))
    except (ValueError, TypeError, AttributeError):
        return False


def password_needs_rehash(hashed_password: str) -> bool:
    """Return True when a stored hash uses legacy bcrypt or outdated Argon2 parameters."""
    if not hashed_password or _ARGON2_HASHER is None:
        return False
    if not hashed_password.startswith("$argon2id$"):
        return True
    try:
        return bool(_ARGON2_HASHER.check_needs_rehash(hashed_password))
    except Exception:
        return False


def create_access_token(data: Dict[str, Any], expires_delta: Optional[timedelta] = None) -> str:
    """Create a signed JWT access token."""
    to_encode = data.copy()
    expire = datetime.utcnow() + (
        expires_delta or timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    )
    to_encode.update({"exp": expire, "iat": datetime.utcnow(), "typ": "access"})
    return jwt.encode(to_encode, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)


def create_refresh_token(
    username: str,
    role: str,
    expires_days: Optional[int] = None,
    session_id: Optional[str] = None,
) -> tuple[str, str, int]:
    """Create a rotating JWT refresh token and return (token_str, jti, ttl_seconds)."""
    days = int(expires_days or getattr(settings, "REFRESH_TOKEN_EXPIRE_DAYS", 30))
    ttl_seconds = max(300, days * 86400)
    jti = uuid.uuid4().hex
    now = datetime.utcnow()
    payload: Dict[str, Any] = {
        "sub": username,
        "role": role,
        "typ": "refresh",
        "jti": jti,
        "iat": now,
        "exp": now + timedelta(seconds=ttl_seconds),
    }
    if session_id:
        payload["sid"] = session_id
    token = jwt.encode(payload, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)
    return token, jti, ttl_seconds


def decode_refresh_token(token: str) -> Dict[str, Any]:
    """Decode and validate a refresh JWT."""
    try:
        payload = jwt.decode(token, settings.JWT_SECRET_KEY, algorithms=[settings.JWT_ALGORITHM])
    except jwt.PyJWTError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired refresh token",
        ) from exc
    if payload.get("typ") != "refresh" or not payload.get("sub") or not payload.get("jti"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid refresh token",
        )
    return payload


def decode_access_token(token: str, secret_key: Optional[str] = None) -> Dict[str, Any]:
    """Decode and validate a signed JWT token."""
    key = secret_key or settings.JWT_SECRET_KEY
    try:
        payload = jwt.decode(token, key, algorithms=[settings.JWT_ALGORITHM])
    except jwt.PyJWTError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token",
            headers={"WWW-Authenticate": "Bearer"},
        )
    if payload.get("typ") == "refresh":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh token cannot be used as an access token",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return payload


def _media_sig_digest(video_id: str, username: str, exp: str, scope: str = "media") -> str:
    msg = f"{video_id}:{username}:{scope}:{exp}".encode("utf-8")
    return hmac.new(settings.JWT_SECRET_KEY.encode("utf-8"), msg, hashlib.sha256).hexdigest()


def create_signed_media_params(
    video_id: str,
    username: str,
    scope: str = "media",
    ttl_seconds: Optional[int] = None,
) -> Dict[str, str]:
    """Generate short-lived HMAC signature parameters scoped to one media item and user."""
    ttl = max(30, int(ttl_seconds or getattr(settings, "SIGNED_MEDIA_URL_TTL_SECONDS", 900)))
    exp = str(int(time.time()) + ttl)
    sig = _media_sig_digest(video_id, username, exp, scope=scope)
    return {"u": username, "exp": exp, "sig": sig}


def verify_signed_media_params(
    video_id: str,
    username: Optional[str],
    exp: Optional[str],
    sig: Optional[str],
    scope: str = "media",
) -> bool:
    """Verify a short-lived HMAC media signature strictly for the target video_id & user."""
    if not video_id or not username or not exp or not sig:
        return False
    try:
        exp_ts = int(exp)
    except (TypeError, ValueError):
        return False
    if exp_ts < int(time.time()):
        return False
    expected = _media_sig_digest(video_id, username, str(exp_ts), scope=scope)
    return hmac.compare_digest(expected, str(sig))


def compute_internal_streamer_secret(jwt_secret: Optional[str] = None) -> str:
    """Derive shared HMAC key used between Nginx/Go streaming sidecar and FastAPI."""
    key = (jwt_secret or settings.JWT_SECRET_KEY).encode("utf-8")
    return hmac.new(key, b"driveconnector:go-streamer:v1", hashlib.sha256).hexdigest()


def generate_csrf_token() -> str:
    """Generate an opaque random CSRF token for double-submit cookie validation."""
    return secrets.token_urlsafe(24)


async def get_user_by_username(username: str) -> Optional[Dict[str, Any]]:
    """Look up an existing user; a database failure must never authenticate anyone."""
    try:
        col = get_db()["users"]
        return await col.find_one({"username": username})
    except HTTPException:
        raise
    except Exception as exc:
        if "Database not initialized" in str(exc):
            try:
                from backend.database import get_repository

                repo = get_repository()
                return await repo.get_user_by_username(username)
            except Exception:
                pass
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Authentication is temporarily unavailable",
        ) from exc


async def init_admin_user(repo: Optional[Any] = None):
    """Seed an administrator only for an empty, explicitly configured installation."""
    active_repo = repo
    if active_repo is None:
        try:
            col = get_db()["users"]
        except Exception:
            try:
                from backend.database import get_repository
                active_repo = get_repository()
            except Exception:
                return
        else:
            admin = await col.find_one({"username": settings.ADMIN_USERNAME})
            if admin or await col.find_one({}):
                return
            explicit_fields = getattr(settings, "model_fields_set", set())
            password_is_configured = (
                "ADMIN_DEFAULT_PASSWORD" in os.environ or "ADMIN_DEFAULT_PASSWORD" in explicit_fields
            )
            if not password_is_configured or not settings.ADMIN_DEFAULT_PASSWORD:
                raise RuntimeError(
                    "An initial administrator password must be configured privately for a new database."
                )
            hashed = await asyncio.to_thread(hash_password, settings.ADMIN_DEFAULT_PASSWORD)
            await col.insert_one(
                {
                    "username": settings.ADMIN_USERNAME,
                    "password_hash": hashed,
                    "role": "admin",
                    "created_at": datetime.utcnow(),
                }
            )
            return

    if active_repo is None:
        return
    if await active_repo.get_user_by_username(settings.ADMIN_USERNAME):
        return
    existing_users = await active_repo.list_users()
    if existing_users:
        return
    explicit_fields = getattr(settings, "model_fields_set", set())
    password_is_configured = (
        "ADMIN_DEFAULT_PASSWORD" in os.environ or "ADMIN_DEFAULT_PASSWORD" in explicit_fields
    )
    if not password_is_configured or not settings.ADMIN_DEFAULT_PASSWORD:
        raise RuntimeError(
            "An initial administrator password must be configured privately for a new database."
        )
    hashed = await asyncio.to_thread(hash_password, settings.ADMIN_DEFAULT_PASSWORD)
    await active_repo.save_user(
        {
            "username": settings.ADMIN_USERNAME,
            "password_hash": hashed,
            "role": "admin",
            "created_at": datetime.utcnow().isoformat(),
        }
    )


async def _lookup_user_for_request(request: Request, username: str) -> Optional[Dict[str, Any]]:
    """Resolve user from request.app.state.repository when available, else DB/global repo."""
    app_state = getattr(getattr(request, "app", None), "state", None)
    repo = getattr(app_state, "repository", None) if app_state else None
    if repo is not None:
        user = await repo.get_user_by_username(username)
        if user:
            return user
    return await get_user_by_username(username)


async def get_current_user(
    request: Request,
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security),
) -> Dict[str, Any]:
    """Enforce authentication via Bearer header or httponly cookie (or bypass if DISABLE_AUTH)."""
    app_settings = getattr(getattr(request, "app", None), "state", None)
    current_settings = getattr(app_settings, "settings", settings) if app_settings else settings

    has_auth_hdr = bool((request.headers.get("authorization") or "").strip())
    if credentials:
        raw_token = credentials.credentials
    elif has_auth_hdr:
        # Never fall back to cookie when an Authorization header was supplied (prevents CSRF bypass)
        raw_token = None
    else:
        raw_token = request.cookies.get("access_token")
    if getattr(current_settings, "DISABLE_AUTH", False) and not raw_token:
        return {"username": current_settings.ADMIN_USERNAME, "role": "admin"}
    if not raw_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
            headers={"WWW-Authenticate": "Bearer"},
        )
    payload = decode_access_token(raw_token)
    sid = str(payload.get("sid") or "")
    if sid and await device_session_store.is_revoked(sid):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="This device session has been signed out",
            headers={"WWW-Authenticate": "Bearer"},
        )
    username = payload.get("sub")
    if not username:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token subject"
        )

    user = await _lookup_user_for_request(request, username)
    if not user:
        if getattr(current_settings, "DISABLE_AUTH", False):
            return {"username": username, "role": "admin"}
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="User no longer exists"
        )
    if user.get("disabled"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is disabled",
        )
    return user


async def get_current_user_strict(
    request: Request,
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security),
) -> Dict[str, Any]:
    """Enforce real Bearer JWT or cookie auth regardless of DISABLE_AUTH (used for mobile/code auth)."""
    has_auth_hdr = bool((request.headers.get("authorization") or "").strip())
    if credentials:
        raw_token = credentials.credentials
    elif has_auth_hdr:
        # Never fall back to cookie when an Authorization header was supplied (prevents CSRF bypass)
        raw_token = None
    else:
        raw_token = request.cookies.get("access_token")
    if not raw_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
            headers={"WWW-Authenticate": "Bearer"},
        )
    payload = decode_access_token(raw_token)
    sid = str(payload.get("sid") or "")
    if sid and await device_session_store.is_revoked(sid):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="This device session has been signed out",
            headers={"WWW-Authenticate": "Bearer"},
        )
    username = payload.get("sub")
    if not username:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token subject"
        )
    user = await _lookup_user_for_request(request, username)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="User no longer exists"
        )
    if user.get("disabled"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is disabled",
        )
    return user


async def require_admin(
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Ensure the authenticated user has the admin role."""
    if current_user.get("role") != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator access required",
        )
    return current_user


async def get_current_user_flexible(
    request: Request,
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security),
    token: Optional[str] = Query(None),
    sig: Optional[str] = Query(None),
    exp: Optional[str] = Query(None),
    u: Optional[str] = Query(None),
) -> Dict[str, Any]:
    """Flexible auth for video streams & media assets (supports short-lived HMAC signed URLs)."""
    app_settings = getattr(getattr(request, "app", None), "state", None)
    current_settings = getattr(app_settings, "settings", settings) if app_settings else settings

    # 1. Check short-lived HMAC signed media URL first (never leaks session JWT in URLs).
    # If the signed URL expired (e.g. cached poster/thumbnail tab left open), fall through to
    # Bearer / HttpOnly access_token cookie auth when present instead of immediately returning 401.
    has_fallback_token = bool(credentials or token or request.cookies.get("access_token"))

    video_id_param = (
        request.path_params.get("video_id")
        or request.path_params.get("file_id")
        or request.path_params.get("track_id")
    )
    if sig and exp and u and video_id_param:
        if verify_signed_media_params(str(video_id_param), u, exp, sig, scope="media"):
            user = await _lookup_user_for_request(request, u)
            if user:
                if user.get("disabled"):
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail="Account is disabled",
                    )
                return user
            if getattr(current_settings, "DISABLE_AUTH", False):
                return {"username": u, "role": "admin"}
        if not has_fallback_token:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid or expired signed media URL",
            )

    session_id_param = request.path_params.get("session_id")
    if sig and exp and u and session_id_param:
        if verify_signed_media_params(str(session_id_param), u, exp, sig, scope="hls"):
            user = await _lookup_user_for_request(request, u)
            if user:
                if user.get("disabled"):
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail="Account is disabled",
                    )
                return user
            if getattr(current_settings, "DISABLE_AUTH", False):
                return {"username": u, "role": "admin"}
        if not has_fallback_token:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid or expired signed HLS URL",
            )

    raw_token = None
    if credentials:
        raw_token = credentials.credentials
    elif token:
        raw_token = token
    elif "access_token" in request.cookies:
        raw_token = request.cookies["access_token"]

    if not raw_token:
        if getattr(current_settings, "DISABLE_AUTH", False):
            return {"username": current_settings.ADMIN_USERNAME, "role": "admin"}
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required to stream or access media",
            headers={"WWW-Authenticate": "Bearer"},
        )

    payload = decode_access_token(raw_token)
    sid = str(payload.get("sid") or "")
    if sid and await device_session_store.is_revoked(sid):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="This device session has been signed out",
            headers={"WWW-Authenticate": "Bearer"},
        )
    username = payload.get("sub")
    if not username:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token subject"
        )

    user = await _lookup_user_for_request(request, username)
    if not user:
        if getattr(current_settings, "DISABLE_AUTH", False):
            return {"username": username, "role": "admin"}
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")
    if user.get("disabled"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is disabled",
        )
    return user


async def sync_jwt_secret_with_db(repo: Any, app_settings: Optional[Any] = None) -> str:
    """Persist JWT_SECRET_KEY in MongoDB so redeployments share sessions & encrypted tokens automatically.

    - If MongoDB already has a valid (>= 32 char) `jwt_secret_config`, adopt it in-process
      and sync it to `<STORAGE_DIR>/config/.jwt_secret` (mode 0600) so `go-streamer` uses
      the exact same signing key without manual .env copying.
    - Otherwise, store the current active JWT_SECRET_KEY into MongoDB so future servers reuse it.
    """
    cfg = app_settings or settings
    active_key = str(getattr(cfg, "JWT_SECRET_KEY", "") or settings.JWT_SECRET_KEY or "").strip()

    if repo is not None and hasattr(repo, "get_setting") and hasattr(repo, "save_setting"):
        try:
            doc = await repo.get_setting("jwt_secret_config")
            db_key = str((doc or {}).get("jwt_secret_key") or "").strip() if isinstance(doc, dict) else ""
            if len(db_key) >= 32:
                active_key = db_key
            elif len(active_key) >= 32:
                await repo.save_setting(
                    "jwt_secret_config",
                    {
                        "jwt_secret_key": active_key,
                        "updated_at": datetime.utcnow().isoformat(),
                    },
                )
        except Exception as exc:
            logger.warning("JWT secret DB sync notice: %s", exc)

    if len(active_key) >= 32:
        try:
            settings.JWT_SECRET_KEY = active_key
        except Exception:
            pass
        if cfg is not settings:
            try:
                cfg.JWT_SECRET_KEY = active_key
            except Exception:
                pass
        os.environ["JWT_SECRET_KEY"] = active_key

        # Mirror active key to shared storage config dir (0600) so go-streamer stays in sync
        try:
            storage_dir = getattr(cfg, "storage_dir", None) or settings.storage_dir
            cfg_dir = Path(storage_dir) / "config"
            cfg_dir.mkdir(parents=True, exist_ok=True)
            key_path = cfg_dir / ".jwt_secret"
            tmp_path = cfg_dir / ".jwt_secret.tmp"
            fd = os.open(str(tmp_path), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            try:
                with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as fh:
                    fh.write(active_key)
            except Exception:
                try:
                    tmp_path.unlink(missing_ok=True)
                except OSError:
                    pass
                raise
            os.chmod(tmp_path, 0o600)
            os.replace(tmp_path, key_path)
            os.chmod(key_path, 0o600)
        except Exception as exc:
            logger.debug("JWT secret shared-file mirror notice: %s", exc)

    return active_key


def _normalize_site_domain(raw: Optional[str]) -> str:
    val = str(raw or "").strip()
    if val.lower().startswith("https://"):
        val = val[8:]
    elif val.lower().startswith("http://"):
        val = val[7:]
    val = val.strip().strip("/")
    if not val or val == ":80" or " " in val:
        return ""
    return val


async def sync_site_domain_with_db(repo: Any, env_domain: Optional[str] = None) -> str:
    """Persist configured site DOMAIN in MongoDB so fresh VPS deployments auto-enable Caddy HTTPS.

    - If DOMAIN / SITE_DOMAIN is configured in env, save it to MongoDB (`site_domain_config`).
    - Otherwise, if MongoDB already has a saved domain, adopt it into `os.environ['DOMAIN']` and return it.
    """
    configured = _normalize_site_domain(
        env_domain if env_domain is not None else (os.getenv("DOMAIN") or os.getenv("SITE_DOMAIN") or "")
    )
    if repo is None or not (hasattr(repo, "get_setting") and hasattr(repo, "save_setting")):
        return configured

    try:
        doc = await repo.get_setting("site_domain_config")
        db_domain = _normalize_site_domain((doc or {}).get("domain") if isinstance(doc, dict) else "")
        if configured:
            if configured != db_domain:
                await repo.save_setting(
                    "site_domain_config",
                    {
                        "domain": configured,
                        "updated_at": datetime.utcnow().isoformat(),
                    },
                )
            return configured
        if db_domain:
            os.environ["DOMAIN"] = db_domain
            return db_domain
    except Exception as exc:
        logger.warning("Site domain DB sync notice: %s", exc)
    return configured
