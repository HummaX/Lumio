"""Redis/MongoDB-backed auth state stores: rate limiter, rotating refresh tokens, device sessions, and web login codes."""

import asyncio
from collections import defaultdict
from datetime import datetime
import json
import re
import secrets
import time
from typing import Any, Dict, List, Optional

from fastapi import Request

try:
    from config import settings
except ImportError:
    from backend.config import settings


class LoginRateLimiter:
    """Sliding-window IP/route rate limiter with optional Redis backing."""

    def __init__(self, max_attempts: int = 10, window_seconds: int = 300):
        self.max_attempts = max_attempts
        self.window_seconds = window_seconds
        self._attempts: Dict[str, List[float]] = defaultdict(list)
        self._redis: Any = None

    def attach_redis(self, redis_client: Any) -> None:
        self._redis = redis_client

    def _prune_stale(self, now: float) -> None:
        if len(self._attempts) <= 2048:
            return
        window_start = now - self.window_seconds
        dead = [k for k, v in self._attempts.items() if not v or v[-1] <= window_start]
        for k in dead:
            self._attempts.pop(k, None)
        while len(self._attempts) > 4096:
            self._attempts.pop(next(iter(self._attempts)), None)

    def is_allowed(self, client_ip: str) -> bool:
        now = time.time()
        window_start = now - self.window_seconds
        recent = [t for t in self._attempts.get(client_ip, []) if t > window_start]
        if recent:
            self._attempts[client_ip] = recent
        else:
            self._attempts.pop(client_ip, None)
        return len(recent) < self.max_attempts

    def record_attempt(self, client_ip: str) -> None:
        now = time.time()
        self._prune_stale(now)
        self._attempts[client_ip].append(now)

    def reset(self, client_ip: str) -> None:
        if client_ip in self._attempts:
            del self._attempts[client_ip]

    async def is_allowed_async(self, client_ip: str, bucket: str = "login") -> bool:
        if self._redis is not None:
            key = f"dc:rl:{bucket}:{client_ip}"
            try:
                count_raw = await self._redis.get(key)
                if count_raw is not None and int(count_raw) >= self.max_attempts:
                    return False
                return True
            except Exception:
                pass
        return self.is_allowed(f"{bucket}:{client_ip}" if bucket != "login" else client_ip)

    async def record_attempt_async(self, client_ip: str, bucket: str = "login") -> None:
        self.record_attempt(f"{bucket}:{client_ip}" if bucket != "login" else client_ip)
        if self._redis is not None:
            key = f"dc:rl:{bucket}:{client_ip}"
            try:
                cnt = await self._redis.incr(key)
                if cnt == 1 or (await self._redis.ttl(key)) < 0:
                    await self._redis.expire(key, self.window_seconds)
            except Exception:
                pass

    async def reset_async(self, client_ip: str, bucket: str = "login") -> None:
        self.reset(f"{bucket}:{client_ip}" if bucket != "login" else client_ip)
        if self._redis is not None:
            key = f"dc:rl:{bucket}:{client_ip}"
            try:
                await self._redis.delete(key)
            except Exception:
                pass


rate_limiter = LoginRateLimiter()


class RefreshTokenStore:
    """Tracks active refresh token JTIs in Redis & DB repository (with in-memory fallback)."""

    def __init__(self) -> None:
        self._redis: Any = None
        self._repo: Any = None
        self._active: Dict[str, float] = {}
        self._lock: Optional[asyncio.Lock] = None

    def _get_lock(self) -> asyncio.Lock:
        if self._lock is None:
            self._lock = asyncio.Lock()
        return self._lock

    def attach_redis(self, redis_client: Any) -> None:
        self._redis = redis_client

    def attach_repository(self, repo: Any) -> None:
        self._repo = repo

    async def _load_repo_tokens(self) -> Dict[str, float]:
        if self._repo is None:
            return {}
        try:
            doc = await self._repo.get_setting("refresh_tokens_store") or {}
            raw = doc.get("tokens")
            if not isinstance(raw, dict):
                return {}
            now = time.time()
            return {
                str(k): float(v)
                for k, v in raw.items()
                if k and v is not None and float(v) >= now
            }
        except Exception:
            return {}

    async def _save_repo_tokens(self, tokens: Dict[str, float]) -> None:
        if self._repo is None:
            return
        try:
            now = time.time()
            cleaned = {
                k: v for k, v in tokens.items() if float(v) >= now
            }
            if len(cleaned) > 5000:
                sorted_items = sorted(cleaned.items(), key=lambda kv: kv[1], reverse=True)[:5000]
                cleaned = dict(sorted_items)
            await self._repo.save_setting("refresh_tokens_store", {"tokens": cleaned})
        except Exception:
            pass

    async def issue(self, jti: str, username: str, ttl_seconds: int) -> None:
        async with self._get_lock():
            ttl = max(60, ttl_seconds)
            exp_ts = time.time() + ttl
            self._active[jti] = exp_ts
            if self._redis is not None:
                try:
                    await self._redis.set(f"dc:refresh:{jti}", username, ex=ttl)
                except Exception:
                    pass
            rt_col = getattr(self._repo, "refresh_tokens_col", None) if self._repo is not None else None
            if rt_col is not None:
                try:
                    await rt_col.replace_one(
                        {"jti": jti},
                        {
                            "jti": jti,
                            "username": username,
                            "exp_ts": exp_ts,
                            "expires_at": datetime.utcfromtimestamp(exp_ts),
                        },
                        upsert=True,
                    )
                    return
                except Exception:
                    pass
            if self._repo is not None:
                tokens = await self._load_repo_tokens()
                tokens[jti] = exp_ts
                await self._save_repo_tokens(tokens)

    async def consume(self, jti: str) -> bool:
        """Atomically consume a refresh token JTI; returns False if missing, expired, or already rotated."""
        if not jti:
            return False
        async with self._get_lock():
            rt_col = getattr(self._repo, "refresh_tokens_col", None) if self._repo is not None else None
            if self._redis is not None:
                key = f"dc:refresh:{jti}"
                try:
                    pipe = self._redis.pipeline()
                    pipe.get(key)
                    pipe.delete(key)
                    val, _ = await pipe.execute()
                    if val:
                        self._active.pop(jti, None)
                        if rt_col is not None:
                            try:
                                await rt_col.delete_one({"jti": jti})
                            except Exception:
                                pass
                        elif self._repo is not None:
                            tokens = await self._load_repo_tokens()
                            if jti in tokens:
                                tokens.pop(jti, None)
                                await self._save_repo_tokens(tokens)
                        return True
                    # Redis miss (e.g. Redis restart/flush): fall through to MongoDB/memory fallback
                except Exception:
                    pass
            exp_ts = self._active.pop(jti, None)
            if rt_col is not None:
                try:
                    deleted = await rt_col.find_one_and_delete({"jti": jti})
                    if deleted and exp_ts is None:
                        exp_ts = float(deleted.get("exp_ts") or 0)
                    return bool(exp_ts and float(exp_ts) >= time.time())
                except Exception:
                    pass
            if self._repo is not None:
                tokens = await self._load_repo_tokens()
                repo_exp = tokens.pop(jti, None)
                if repo_exp is not None:
                    await self._save_repo_tokens(tokens)
                    if exp_ts is None:
                        exp_ts = repo_exp
            return bool(exp_ts and float(exp_ts) >= time.time())

    async def revoke(self, jti: str) -> None:
        async with self._get_lock():
            self._active.pop(jti, None)
            if self._redis is not None and jti:
                try:
                    await self._redis.delete(f"dc:refresh:{jti}")
                except Exception:
                    pass
            rt_col = getattr(self._repo, "refresh_tokens_col", None) if self._repo is not None else None
            if rt_col is not None and jti:
                try:
                    await rt_col.delete_one({"jti": jti})
                    return
                except Exception:
                    pass
            if self._repo is not None and jti:
                tokens = await self._load_repo_tokens()
                if jti in tokens:
                    tokens.pop(jti, None)
                    await self._save_repo_tokens(tokens)


refresh_token_store = RefreshTokenStore()


def detect_device_info(request: Request) -> tuple[str, str]:
    """Infer human-readable device name and platform ('android' | 'ios' | 'web') from request."""
    explicit = str(request.headers.get("x-device-name") or "").strip()[:80]
    ua = str(request.headers.get("user-agent") or "")
    low = ua.lower()
    if explicit:
        platform = "android" if "android" in explicit.lower() else ("ios" if "ios" in explicit.lower() else "web")
        return explicit, platform
    if "android" in low:
        return "Android · Browser", "android"
    if "iphone" in low or "ipad" in low or "ios" in low:
        return "iPhone/iPad · Safari", "ios"
    browser = "Browser"
    if "edg/" in low:
        browser = "Edge"
    elif "firefox" in low:
        browser = "Firefox"
    elif "chrome" in low or "crios" in low:
        browser = "Chrome"
    elif "safari" in low:
        browser = "Safari"
    os_name = "Windows" if "windows" in low else ("macOS" if "macintosh" in low or "mac os" in low else ("Linux" if "linux" in low else "Web"))
    return f"{browser} · {os_name}", "web"


_DEVICE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{8,64}$")


def extract_device_id(request: Request) -> str:
    """Return a persistent per-device ID from X-Client-Id header or dc_device_id cookie."""
    raw = str(request.headers.get("x-client-id") or request.cookies.get("dc_device_id") or "").strip()
    if _DEVICE_ID_RE.match(raw):
        return raw
    return ""


def _merge_ip_history(existing: Any, *extra_ips: str) -> List[str]:
    """Merge unique valid client IPs preserving recency order (up to 10)."""
    merged: List[str] = []
    sources = list(existing) if isinstance(existing, list) else []
    sources.extend(extra_ips)
    for raw in sources:
        ip_val = str(raw or "").strip()
        if not ip_val or ip_val == "unknown":
            continue
        if ip_val in merged:
            merged.remove(ip_val)
        merged.append(ip_val)
    return merged[-10:]


class DeviceSessionStore:
    """Tracks per-device authenticated sessions in Redis & DB repository (with memory fallback)."""

    def __init__(self) -> None:
        self._redis: Any = None
        self._repo: Any = None
        self._sessions: Dict[str, Dict[str, Any]] = {}
        self._revoked: Dict[str, float] = {}
        self._revoked_synced_at: float = 0.0
        self._lock: Optional[asyncio.Lock] = None
        self._lock_loop: Optional[asyncio.AbstractEventLoop] = None

    def _get_lock(self) -> asyncio.Lock:
        loop = asyncio.get_running_loop()
        if self._lock is None or self._lock_loop is not loop:
            self._lock = asyncio.Lock()
            self._lock_loop = loop
        return self._lock

    def attach_redis(self, redis_client: Any) -> None:
        self._redis = redis_client

    def attach_repository(self, repo: Any) -> None:
        self._repo = repo
        self._revoked_synced_at = 0.0

    async def _load_repo_state(self) -> tuple[Dict[str, Dict[str, Any]], Dict[str, float]]:
        if self._repo is None:
            return {}, {}
        ds_col = getattr(self._repo, "device_sessions_col", None)
        if ds_col is not None:
            try:
                now = time.time()
                docs = await ds_col.find({}, {"_id": 0, "expires_at": 0}).to_list(length=1200)
                sessions: Dict[str, Dict[str, Any]] = {}
                revoked: Dict[str, float] = {}
                for item in docs:
                    sid = str(item.get("session_id") or "")
                    exp = float(item.get("exp_ts") or 0)
                    if not sid or exp < now:
                        continue
                    if item.get("revoked"):
                        revoked[sid] = exp
                    else:
                        sessions[sid] = dict(item)
                return sessions, revoked
            except Exception:
                pass
        try:
            doc = await self._repo.get_setting("device_sessions_store") or {}
            now = time.time()
            raw_sess = doc.get("sessions")
            raw_rev = doc.get("revoked")
            sessions = {}
            if isinstance(raw_sess, dict):
                for sid, item in raw_sess.items():
                    if isinstance(item, dict) and float(item.get("exp_ts") or 0) >= now:
                        sessions[str(sid)] = dict(item)
            revoked = {}
            if isinstance(raw_rev, dict):
                for sid, exp in raw_rev.items():
                    if exp is not None and float(exp) >= now:
                        revoked[str(sid)] = float(exp)
            return sessions, revoked
        except Exception:
            return {}, {}

    async def _save_repo_state(
        self, sessions: Dict[str, Dict[str, Any]], revoked: Dict[str, float]
    ) -> None:
        if self._repo is None:
            return
        ds_col = getattr(self._repo, "device_sessions_col", None)
        if ds_col is not None:
            try:
                now = time.time()
                active_ids: List[str] = []
                for sid, doc in sessions.items():
                    exp = float(doc.get("exp_ts") or 0)
                    if exp < now or sid in revoked:
                        continue
                    active_ids.append(sid)
                    payload = dict(doc)
                    payload["session_id"] = sid
                    payload["revoked"] = False
                    payload["expires_at"] = datetime.utcfromtimestamp(exp)
                    await ds_col.replace_one({"session_id": sid}, payload, upsert=True)
                for sid, exp in revoked.items():
                    if float(exp) < now:
                        continue
                    active_ids.append(sid)
                    await ds_col.replace_one(
                        {"session_id": sid},
                        {
                            "session_id": sid,
                            "revoked": True,
                            "exp_ts": float(exp),
                            "expires_at": datetime.utcfromtimestamp(float(exp)),
                        },
                        upsert=True,
                    )
                if active_ids:
                    await ds_col.delete_many({"session_id": {"$nin": active_ids}})
                else:
                    await ds_col.delete_many({})
                return
            except Exception:
                pass
        try:
            now = time.time()
            clean_sess = {
                sid: doc
                for sid, doc in sessions.items()
                if float(doc.get("exp_ts") or 0) >= now and sid not in revoked
            }
            if len(clean_sess) > 1000:
                ordered = sorted(
                    clean_sess.items(),
                    key=lambda kv: str(kv[1].get("last_seen") or ""),
                    reverse=True,
                )[:1000]
                clean_sess = dict(ordered)
            clean_rev = {sid: float(exp) for sid, exp in revoked.items() if float(exp) >= now}
            await self._repo.save_setting(
                "device_sessions_store",
                {"sessions": clean_sess, "revoked": clean_rev},
            )
        except Exception:
            pass

    async def _load_all_active_docs(self) -> Dict[str, Dict[str, Any]]:
        now = time.time()
        items: Dict[str, Dict[str, Any]] = {}
        revoked_ids: set[str] = {sid for sid, exp in self._revoked.items() if exp >= now}
        if self._repo is not None:
            sessions, revoked = await self._load_repo_state()
            for rsid, rexp in revoked.items():
                if rexp >= now:
                    revoked_ids.add(rsid)
            for sid, doc in sessions.items():
                if sid not in revoked_ids and float(doc.get("exp_ts") or 0) >= now:
                    items[sid] = dict(doc)
        for sid, doc in list(self._sessions.items()):
            if float(doc.get("exp_ts") or 0) >= now and sid not in revoked_ids:
                items[sid] = dict(doc)
            elif float(doc.get("exp_ts") or 0) < now:
                self._sessions.pop(sid, None)
        if self._redis is not None:
            try:
                sids = await self._redis.smembers("dc:sess_ids")
                for raw_sid in sids or []:
                    sid = raw_sid.decode("utf-8") if isinstance(raw_sid, bytes) else str(raw_sid)
                    if sid in revoked_ids:
                        continue
                    raw = await self._redis.get(f"dc:sess:{sid}")
                    if not raw:
                        await self._redis.srem("dc:sess_ids", sid)
                        continue
                    if isinstance(raw, bytes):
                        raw = raw.decode("utf-8")
                    doc = json.loads(raw)
                    if float(doc.get("exp_ts") or 0) >= now:
                        items[sid] = doc
            except Exception:
                pass
        return items

    @staticmethod
    def _matches_device(
        doc: Dict[str, Any],
        *,
        device_id: str = "",
        platform: str = "",
        device_label: str = "",
    ) -> bool:
        clean_plat = str(platform or "").strip().lower()
        clean_lbl = str(device_label or "").strip().lower()
        doc_plat = str(doc.get("platform") or "").strip().lower()
        doc_lbl = str(doc.get("device_label") or "").strip().lower()
        clean_did = str(device_id or "").strip()

        # Admin sessions deliberately omit device/IP telemetry, so never supersede another admin session by generic label
        if clean_plat == "admin" or doc_plat == "admin":
            return False

        same_platform = not clean_plat or not doc_plat or doc_plat == clean_plat
        same_label = not clean_lbl or not doc_lbl or doc_lbl == clean_lbl

        if clean_did and str(doc.get("device_id") or "").strip() == clean_did:
            return same_platform and same_label
        if clean_plat and clean_lbl and doc_plat == clean_plat and doc_lbl == clean_lbl:
            return True
        return False

    async def find_matching_session(
        self,
        username: str,
        *,
        device_id: str = "",
        platform: str = "",
        device_label: str = "",
    ) -> Optional[Dict[str, Any]]:
        """Find the most recent active session belonging to the same physical browser/app device."""
        clean_user = str(username or "").strip().lower()
        if not clean_user:
            return None
        items = await self._load_all_active_docs()
        matches = [
            doc
            for doc in items.values()
            if str(doc.get("username") or "").strip().lower() == clean_user
            and self._matches_device(doc, device_id=device_id, platform=platform, device_label=device_label)
        ]
        if not matches:
            return None
        matches.sort(key=lambda d: str(d.get("last_seen") or ""), reverse=True)
        return matches[0]

    async def register(
        self,
        *,
        session_id: str,
        username: str,
        role: str,
        device_label: str,
        platform: str,
        ip: str,
        refresh_jti: str,
        ttl_seconds: int,
        device_id: str = "",
        increment_login: bool = True,
    ) -> Dict[str, Any]:
        now_iso = datetime.utcnow().isoformat()
        exp_ts = time.time() + max(60, int(ttl_seconds))
        clean_user = str(username or "").strip().lower()
        clean_label = (device_label or "")[:80] or "Device"
        clean_platform = platform or "web"
        clean_did = str(device_id or "").strip()[:64]

        # Never store device/IP/login records for admin accounts
        if str(role or "").strip().lower() == "admin" or clean_platform.strip().lower() == "admin":
            self._sessions.pop(session_id, None)
            self._revoked.pop(session_id, None)
            return {
                "session_id": session_id,
                "username": username,
                "role": "admin",
                "device_label": "",
                "platform": "admin",
                "ip": "",
                "ip_history": [],
                "login_count": 0,
                "created_at": None,
                "last_seen": None,
                "exp_ts": exp_ts,
            }

        async with self._get_lock():
            existing_all = await self._load_all_active_docs()
            matched_docs: List[Dict[str, Any]] = []
            for sid, prev in existing_all.items():
                if str(prev.get("username") or "").strip().lower() != clean_user:
                    continue
                if sid == session_id or self._matches_device(
                    prev,
                    device_id=clean_did,
                    platform=clean_platform,
                    device_label=clean_label,
                ):
                    matched_docs.append(prev)

            created_candidates = [str(d.get("created_at") or "") for d in matched_docs if d.get("created_at")]
            earliest_created = min(created_candidates) if created_candidates else now_iso

            prior_ips: List[str] = []
            prior_logins = 0
            superseded_sids: List[str] = []
            for prev in matched_docs:
                prior_logins += max(1, int(prev.get("login_count") or 1))
                if isinstance(prev.get("ip_history"), list):
                    prior_ips.extend(str(x) for x in prev["ip_history"])
                if prev.get("ip"):
                    prior_ips.append(str(prev["ip"]))
                if not clean_did and prev.get("device_id"):
                    clean_did = str(prev["device_id"])[:64]
                prev_sid = str(prev.get("session_id") or "")
                if prev_sid and prev_sid != session_id:
                    superseded_sids.append(prev_sid)
                    if prev.get("refresh_jti"):
                        await refresh_token_store.revoke(str(prev["refresh_jti"]))
                elif prev_sid == session_id and increment_login and prev.get("refresh_jti") and prev.get("refresh_jti") != refresh_jti:
                    await refresh_token_store.revoke(str(prev["refresh_jti"]))

            login_count = prior_logins + (1 if (increment_login or prior_logins == 0) else 0)
            ip_history = _merge_ip_history(prior_ips, ip)

            doc: Dict[str, Any] = {
                "session_id": session_id,
                "device_id": clean_did,
                "username": username,
                "role": role,
                "device_label": clean_label,
                "platform": clean_platform,
                "ip": ip or "unknown",
                "ip_history": ip_history,
                "login_count": max(1, login_count),
                "refresh_jti": refresh_jti,
                "created_at": earliest_created,
                "last_seen": now_iso,
                "exp_ts": exp_ts,
            }

            for old_sid in superseded_sids:
                self._sessions.pop(old_sid, None)
            self._sessions[session_id] = doc
            self._revoked.pop(session_id, None)

            if self._redis is not None:
                try:
                    for old_sid in superseded_sids:
                        await self._redis.delete(f"dc:sess:{old_sid}")
                        await self._redis.srem("dc:sess_ids", old_sid)
                    await self._redis.set(f"dc:sess:{session_id}", json.dumps(doc), ex=max(60, int(ttl_seconds)))
                    await self._redis.sadd("dc:sess_ids", session_id)
                    await self._redis.delete(f"dc:sess_revoked:{session_id}")
                except Exception:
                    pass
            if self._repo is not None:
                ds_col = getattr(self._repo, "device_sessions_col", None)
                if ds_col is not None:
                    try:
                        payload = dict(doc)
                        payload["session_id"] = session_id
                        payload["revoked"] = False
                        payload["expires_at"] = datetime.utcfromtimestamp(exp_ts)
                        await ds_col.replace_one({"session_id": session_id}, payload, upsert=True)
                        if superseded_sids:
                            await ds_col.delete_many({"session_id": {"$in": superseded_sids}})
                    except Exception:
                        sessions, revoked = await self._load_repo_state()
                        for old_sid in superseded_sids:
                            sessions.pop(old_sid, None)
                        sessions[session_id] = doc
                        revoked.pop(session_id, None)
                        await self._save_repo_state(sessions, revoked)
                else:
                    sessions, revoked = await self._load_repo_state()
                    for old_sid in superseded_sids:
                        sessions.pop(old_sid, None)
                    sessions[session_id] = doc
                    revoked.pop(session_id, None)
                    await self._save_repo_state(sessions, revoked)
            return doc

    async def get(self, session_id: str) -> Optional[Dict[str, Any]]:
        if not session_id:
            return None
        if self._redis is not None:
            try:
                raw = await self._redis.get(f"dc:sess:{session_id}")
                if raw:
                    if isinstance(raw, bytes):
                        raw = raw.decode("utf-8")
                    return json.loads(raw)
            except Exception:
                pass
        doc = self._sessions.get(session_id)
        if doc and float(doc.get("exp_ts") or 0) >= time.time():
            return doc
        if doc:
            self._sessions.pop(session_id, None)
        if self._repo is not None:
            sessions, revoked = await self._load_repo_state()
            if session_id not in revoked:
                repo_doc = sessions.get(session_id)
                if repo_doc and float(repo_doc.get("exp_ts") or 0) >= time.time():
                    self._sessions[session_id] = repo_doc
                    return repo_doc
        return None

    async def list_all(self) -> List[Dict[str, Any]]:
        items = await self._load_all_active_docs()
        out = [
            {
                "session_id": d["session_id"],
                "username": d["username"],
                "role": d.get("role", "user"),
                "device_label": d.get("device_label", "Device"),
                "platform": d.get("platform", "web"),
                "ip": d.get("ip", "unknown"),
                "ip_history": list(
                    d.get("ip_history")
                    or ([d["ip"]] if d.get("ip") and d.get("ip") != "unknown" else [])
                ),
                "login_count": max(1, int(d.get("login_count") or 1)),
                "created_at": d.get("created_at"),
                "last_seen": d.get("last_seen"),
            }
            for d in items.values()
            if str(d.get("role") or "").strip().lower() != "admin"
            and str(d.get("platform") or "").strip().lower() != "admin"
        ]
        out.sort(key=lambda x: str(x.get("last_seen") or ""), reverse=True)
        return out

    async def purge_admin_sessions(self, admin_usernames: Optional[set[str]] = None) -> int:
        """Delete any persisted admin device/IP session entries from memory, Redis, and MongoDB."""
        admin_set = {str(u).strip().lower() for u in (admin_usernames or set()) if str(u).strip()}

        def _is_admin_doc(doc: Dict[str, Any]) -> bool:
            if not isinstance(doc, dict):
                return False
            if str(doc.get("role") or "").strip().lower() == "admin":
                return True
            if str(doc.get("platform") or "").strip().lower() == "admin":
                return True
            if admin_set and str(doc.get("username") or "").strip().lower() in admin_set:
                return True
            return False

        removed_sids: set[str] = set()
        for sid, doc in list(self._sessions.items()):
            if _is_admin_doc(doc):
                self._sessions.pop(sid, None)
                removed_sids.add(sid)

        if self._redis is not None:
            try:
                sids = await self._redis.smembers("dc:sess_ids")
                for raw_sid in sids or []:
                    sid = raw_sid.decode("utf-8") if isinstance(raw_sid, bytes) else str(raw_sid)
                    raw = await self._redis.get(f"dc:sess:{sid}")
                    if not raw:
                        continue
                    if isinstance(raw, bytes):
                        raw = raw.decode("utf-8")
                    doc = json.loads(raw)
                    if _is_admin_doc(doc):
                        await self._redis.delete(f"dc:sess:{sid}")
                        await self._redis.srem("dc:sess_ids", sid)
                        removed_sids.add(sid)
            except Exception:
                pass

        if self._repo is not None:
            try:
                sessions, revoked = await self._load_repo_state()
                dirty = False
                for sid in list(sessions.keys()):
                    if _is_admin_doc(sessions[sid]):
                        sessions.pop(sid, None)
                        removed_sids.add(sid)
                        dirty = True
                if dirty:
                    await self._save_repo_state(sessions, revoked)
            except Exception:
                pass

        return len(removed_sids)

    async def list_for_user(self, username: str) -> List[Dict[str, Any]]:
        all_items = await self.list_all()
        clean = str(username or "").strip().lower()
        return [d for d in all_items if str(d.get("username") or "").lower() == clean]

    async def consolidate_duplicates(self) -> int:
        """Collapse duplicate session entries for the same user+device into single accumulated rows."""
        items = await self._load_all_active_docs()
        docs = list(items.values())
        if len(docs) <= 1:
            return 0

        parent = list(range(len(docs)))

        def _find(i: int) -> int:
            while parent[i] != i:
                parent[i] = parent[parent[i]]
                i = parent[i]
            return i

        def _union(a: int, b: int) -> None:
            ra, rb = _find(a), _find(b)
            if ra != rb:
                parent[rb] = ra

        by_dev_id: Dict[tuple[str, str], int] = {}
        by_label: Dict[tuple[str, str, str], int] = {}
        for idx, doc in enumerate(docs):
            user_k = str(doc.get("username") or "").strip().lower()
            dev_id = str(doc.get("device_id") or "").strip()
            plat_k = str(doc.get("platform") or "").strip().lower()
            lbl_k = str(doc.get("device_label") or "").strip().lower()
            if plat_k == "admin":
                continue
            if dev_id:
                dk = (user_k, dev_id)
                if dk in by_dev_id:
                    _union(by_dev_id[dk], idx)
                else:
                    by_dev_id[dk] = idx
            if lbl_k:
                lk = (user_k, plat_k, lbl_k)
                if lk in by_label:
                    _union(by_label[lk], idx)
                else:
                    by_label[lk] = idx

        groups: Dict[int, List[Dict[str, Any]]] = defaultdict(list)
        for idx, doc in enumerate(docs):
            groups[_find(idx)].append(doc)

        removed_sids: List[str] = []
        updated_keepers: List[Dict[str, Any]] = []
        for grp in groups.values():
            if len(grp) <= 1:
                continue
            grp.sort(key=lambda d: str(d.get("last_seen") or ""), reverse=True)
            keeper = dict(grp[0])
            created_list = [str(d.get("created_at") or "") for d in grp if d.get("created_at")]
            if created_list:
                keeper["created_at"] = min(created_list)
            keeper["login_count"] = sum(max(1, int(d.get("login_count") or 1)) for d in grp)
            ips: List[str] = []
            for d in reversed(grp):
                if isinstance(d.get("ip_history"), list):
                    ips.extend(str(x) for x in d["ip_history"])
                if d.get("ip"):
                    ips.append(str(d["ip"]))
            keeper["ip_history"] = _merge_ip_history(ips)
            if not keeper.get("device_id"):
                keeper["device_id"] = next((str(d["device_id"]) for d in grp if d.get("device_id")), "")
            keeper_sid = str(keeper["session_id"])
            self._sessions[keeper_sid] = keeper
            updated_keepers.append(keeper)

            for dup in grp[1:]:
                dup_sid = str(dup.get("session_id") or "")
                if not dup_sid or dup_sid == keeper_sid:
                    continue
                removed_sids.append(dup_sid)
                self._sessions.pop(dup_sid, None)
                if dup.get("refresh_jti"):
                    await refresh_token_store.revoke(str(dup["refresh_jti"]))

        if not removed_sids:
            return 0

        now = time.time()
        if self._redis is not None:
            try:
                for dup_sid in removed_sids:
                    await self._redis.delete(f"dc:sess:{dup_sid}")
                    await self._redis.srem("dc:sess_ids", dup_sid)
                for keeper in updated_keepers:
                    rem_ttl = max(60, int(float(keeper.get("exp_ts") or now) - now))
                    await self._redis.set(f"dc:sess:{keeper['session_id']}", json.dumps(keeper), ex=rem_ttl)
            except Exception:
                pass
        if self._repo is not None:
            sessions, revoked = await self._load_repo_state()
            for dup_sid in removed_sids:
                sessions.pop(dup_sid, None)
            for keeper in updated_keepers:
                sessions[str(keeper["session_id"])] = keeper
            await self._save_repo_state(sessions, revoked)

        return len(removed_sids)

    async def revoke_others(self, username: str, keep_session_id: str) -> int:
        clean = str(username or "").strip().lower()
        if not clean:
            return 0
        items = await self.list_for_user(clean)
        count = 0
        for item in items:
            sid = str(item.get("session_id") or "")
            if sid and sid != keep_session_id and await self.revoke(sid):
                count += 1
        return count

    async def revoke(self, session_id: str) -> bool:
        if not session_id:
            return False
        async with self._get_lock():
            doc = await self.get(session_id)
            existed = doc is not None or session_id in self._sessions
            if doc and doc.get("refresh_jti"):
                await refresh_token_store.revoke(str(doc["refresh_jti"]))
            self._sessions.pop(session_id, None)
            ttl = max(3600, settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60)
            rev_exp = time.time() + ttl
            self._revoked[session_id] = rev_exp
            if self._redis is not None:
                try:
                    await self._redis.delete(f"dc:sess:{session_id}")
                    await self._redis.srem("dc:sess_ids", session_id)
                    await self._redis.set(f"dc:sess_revoked:{session_id}", "1", ex=ttl)
                except Exception:
                    pass
            if self._repo is not None:
                ds_col = getattr(self._repo, "device_sessions_col", None)
                if ds_col is not None:
                    try:
                        existing = await ds_col.find_one({"session_id": session_id, "revoked": {"$ne": True}})
                        if existing is not None:
                            existed = True
                        await ds_col.replace_one(
                            {"session_id": session_id},
                            {
                                "session_id": session_id,
                                "revoked": True,
                                "exp_ts": rev_exp,
                                "expires_at": datetime.utcfromtimestamp(rev_exp),
                            },
                            upsert=True,
                        )
                    except Exception:
                        sessions, revoked = await self._load_repo_state()
                        if session_id in sessions:
                            existed = True
                            sessions.pop(session_id, None)
                        revoked[session_id] = rev_exp
                        await self._save_repo_state(sessions, revoked)
                else:
                    sessions, revoked = await self._load_repo_state()
                    if session_id in sessions:
                        existed = True
                        sessions.pop(session_id, None)
                    revoked[session_id] = rev_exp
                    await self._save_repo_state(sessions, revoked)
            self._revoked_synced_at = time.time()
            return existed

    async def revoke_all_for_user(self, username: str) -> int:
        clean = str(username or "").strip().lower()
        if not clean:
            return 0
        items = await self.list_for_user(clean)
        count = 0
        for item in items:
            sid = str(item.get("session_id") or "")
            if sid and await self.revoke(sid):
                count += 1
        return count

    async def is_revoked(self, session_id: str) -> bool:
        if not session_id:
            return False
        now = time.time()
        exp = self._revoked.get(session_id)
        if exp is not None:
            if exp >= now:
                return True
            self._revoked.pop(session_id, None)
        if self._redis is not None:
            try:
                flag = await self._redis.get(f"dc:sess_revoked:{session_id}")
                if flag is not None:
                    self._revoked[session_id] = now + max(3600, settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60)
                    return True
            except Exception:
                pass
        if self._repo is not None and (now - self._revoked_synced_at) >= 15.0:
            _, revoked = await self._load_repo_state()
            self._revoked_synced_at = now
            for rsid, r_exp in revoked.items():
                if r_exp >= now:
                    self._revoked[rsid] = r_exp
            repo_exp = revoked.get(session_id)
            if repo_exp is not None and repo_exp >= now:
                return True
        return False


device_session_store = DeviceSessionStore()


class WebLoginCodeStore:
    """Short-lived single-use 6-digit login code store (Redis-backed with in-memory fallback)."""

    def __init__(self) -> None:
        self._redis: Any = None
        self._codes: Dict[str, tuple[Dict[str, Any], float]] = {}

    def attach_redis(self, redis_client: Any) -> None:
        self._redis = redis_client

    async def generate(self, payload: Dict[str, Any], ttl_seconds: int = 180) -> tuple[str, int]:
        ttl = max(60, int(ttl_seconds))
        now = time.time()
        # Evict expired in-memory codes cleanly
        expired = [k for k, (_, exp_ts) in self._codes.items() if exp_ts < now]
        for k in expired:
            self._codes.pop(k, None)

        code = ""
        for _ in range(16):
            candidate = f"{secrets.randbelow(1_000_000):06d}"
            if self._redis is not None:
                try:
                    exists = await self._redis.get(f"dc:webcode:{candidate}")
                    if exists is None:
                        code = candidate
                        break
                except Exception:
                    pass
            elif candidate not in self._codes:
                code = candidate
                break
        if not code:
            code = f"{secrets.randbelow(1_000_000):06d}"

        entry = dict(payload)
        self._codes[code] = (entry, now + ttl)
        if self._redis is not None:
            try:
                await self._redis.set(f"dc:webcode:{code}", json.dumps(entry), ex=ttl)
            except Exception:
                pass
        return code, ttl

    async def consume(self, code: str) -> Optional[Dict[str, Any]]:
        clean = "".join(ch for ch in str(code or "") if ch.isdigit())
        if len(clean) != 6:
            return None
        if self._redis is not None:
            key = f"dc:webcode:{clean}"
            try:
                pipe = self._redis.pipeline()
                pipe.get(key)
                pipe.delete(key)
                raw, _ = await pipe.execute()
                self._codes.pop(clean, None)
                if raw:
                    if isinstance(raw, bytes):
                        raw = raw.decode("utf-8")
                    loaded = json.loads(raw)
                    return loaded if isinstance(loaded, dict) else None
                return None
            except Exception:
                pass
        rec = self._codes.pop(clean, None)
        if not rec:
            return None
        entry, exp_ts = rec
        if exp_ts < time.time():
            return None
        return dict(entry)


web_code_store = WebLoginCodeStore()
