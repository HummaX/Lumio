"""WireGuard configuration status, upload, and Gluetun reload endpoints."""

import asyncio
import base64
from datetime import datetime, timezone
import hashlib
import hmac
import json
import logging
import os
from pathlib import Path
from typing import Any, Dict

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile
import httpx

try:
    from backend.auth import require_admin
    from backend.config import settings as global_settings
    from backend.database import get_repository
except ImportError:
    from auth import require_admin
    from config import settings as global_settings
    from database import get_repository

from .helpers import _dep, _get_settings
from .vpn_geo import _load_wg_meta, infer_vpn_name
from .vpn_status import _get_vpn_tracker
from .wireguard_parser import _extract_wg_fields, parse_and_sanitize_wireguard_conf

router = APIRouter()
logger = logging.getLogger("driveconnector.vpn")
WIREGUARD_BACKUP_SETTING_KEY = "wireguard_config_backup"


def _derive_wg_key_bytes(app_settings: Any = None) -> bytes:
    secret = str(
        getattr(app_settings, "JWT_SECRET_KEY", "")
        or getattr(global_settings, "JWT_SECRET_KEY", "")
        or "lumio-wg-fallback-key"
    ).encode("utf-8")
    return hashlib.sha256(b"lumio-wireguard-backup-v1:" + secret).digest()


def _encrypt_wg_payload(raw: bytes, app_settings: Any = None) -> str:
    key = _derive_wg_key_bytes(app_settings)
    try:
        from cryptography.fernet import Fernet  # type: ignore

        return "fernet:" + Fernet(base64.urlsafe_b64encode(key)).encrypt(raw).decode("ascii")
    except Exception:
        nonce = os.urandom(16)
        out = bytearray(len(raw))
        pos = 0
        counter = 0
        while pos < len(raw):
            block = hashlib.sha256(key + nonce + counter.to_bytes(4, "big")).digest()
            take = min(len(block), len(raw) - pos)
            for i in range(take):
                out[pos + i] = raw[pos + i] ^ block[i]
            pos += take
            counter += 1
        tag = hmac.new(key, nonce + bytes(out), hashlib.sha256).digest()
        return "s256:" + base64.b64encode(nonce + tag + bytes(out)).decode("ascii")


def _decrypt_wg_payload(token: str, app_settings: Any = None) -> bytes:
    key = _derive_wg_key_bytes(app_settings)
    if token.startswith("fernet:"):
        from cryptography.fernet import Fernet  # type: ignore

        return Fernet(base64.urlsafe_b64encode(key)).decrypt(token[7:].encode("ascii"))
    if token.startswith("s256:"):
        blob = base64.b64decode(token[5:].encode("ascii"))
        if len(blob) < 48:
            raise ValueError("Truncated WireGuard backup payload")
        nonce, tag, ct = blob[:16], blob[16:48], blob[48:]
        expected = hmac.new(key, nonce + ct, hashlib.sha256).digest()
        if not hmac.compare_digest(tag, expected):
            raise ValueError("WireGuard backup MAC verification failed")
        out = bytearray(len(ct))
        pos = 0
        counter = 0
        while pos < len(ct):
            block = hashlib.sha256(key + nonce + counter.to_bytes(4, "big")).digest()
            take = min(len(block), len(ct) - pos)
            for i in range(take):
                out[pos + i] = ct[pos + i] ^ block[i]
            pos += take
            counter += 1
        return bytes(out)
    raise ValueError("Unsupported WireGuard backup format")


def _write_wg_files_atomic(wg_dir: Path, conf_text: str, meta_payload: Dict[str, Any]) -> None:
    wg_dir.mkdir(parents=True, exist_ok=True)
    wg_path = wg_dir / "wg0.conf"
    tmp_path = wg_dir / "wg0.conf.tmp"
    meta_path = wg_dir / "wg0.meta.json"
    meta_tmp_path = wg_dir / "wg0.meta.json.tmp"
    flags = os.O_WRONLY | os.O_CREAT | os.O_TRUNC
    fd = os.open(str(tmp_path), flags, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        fh.write(conf_text)
    if os.name == "posix":
        os.chmod(tmp_path, 0o600)
    tmp_path.replace(wg_path)
    mfd = os.open(str(meta_tmp_path), flags, 0o600)
    with os.fdopen(mfd, "w", encoding="utf-8") as mfh:
        mfh.write(json.dumps(meta_payload, indent=2))
    if os.name == "posix":
        os.chmod(meta_tmp_path, 0o600)
    meta_tmp_path.replace(meta_path)


async def restore_wireguard_config_from_db(repo: Any, app_settings: Any = None) -> bool:
    """Two-way sync between disk wg0.conf and encrypted MongoDB backup (`wireguard_config_backup`).

    - If wg0.conf already exists on disk but MongoDB has no backup yet, encrypt & save it to MongoDB.
    - If wg0.conf is missing on disk and MongoDB has a backup, decrypt & restore it to disk (returns True).
    """
    cfg = app_settings or global_settings
    wg_dir = cfg.wireguard_dir
    wg_path = wg_dir / "wg0.conf"
    if repo is None or not hasattr(repo, "get_setting"):
        return False

    doc = None
    try:
        doc = await repo.get_setting(WIREGUARD_BACKUP_SETTING_KEY)
    except Exception as exc:
        logger.warning("WireGuard DB read skipped: %s", exc)
        return False

    enc = str((doc or {}).get("encrypted_conf") or "").strip() if isinstance(doc, dict) else ""

    if wg_path.is_file() and wg_path.stat().st_size > 0:
        if not enc and hasattr(repo, "save_setting"):
            try:
                conf_text = await asyncio.to_thread(wg_path.read_text, encoding="utf-8")
                if "[Interface]" in conf_text and "[Peer]" in conf_text:
                    meta_payload = await asyncio.to_thread(_load_wg_meta, wg_dir)
                    enc_conf = _encrypt_wg_payload(conf_text.encode("utf-8"), cfg)
                    await repo.save_setting(
                        WIREGUARD_BACKUP_SETTING_KEY,
                        {
                            "encrypted_conf": enc_conf,
                            "meta": meta_payload,
                            "updated_at": datetime.now(timezone.utc).isoformat(),
                        },
                    )
                    logger.info("Backed up existing disk WireGuard wg0.conf to MongoDB")
            except Exception as exc:
                logger.warning("Existing WireGuard DB backup skipped: %s", exc)
        return False

    if not enc:
        return False
    try:
        conf_text = _decrypt_wg_payload(enc, cfg).decode("utf-8")
        if "[Interface]" not in conf_text or "[Peer]" not in conf_text:
            return False
        meta_payload = dict(doc.get("meta") or {}) if isinstance(doc.get("meta"), dict) else {}
        await asyncio.to_thread(_write_wg_files_atomic, wg_dir, conf_text, meta_payload)
        logger.info("Restored WireGuard wg0.conf from MongoDB backup (%s)", meta_payload.get("vpn_name") or "WireGuard")
        return True
    except Exception as exc:
        logger.warning("WireGuard DB restore skipped: %s", exc)
        return False


async def _reload_gluetun_vpn(control_url: str, api_key: str = "") -> bool:
    base_url = (control_url or "").strip().rstrip("/")
    if not base_url:
        return False
    headers: Dict[str, str] = {"Content-Type": "application/json", "Accept": "application/json"}
    if api_key:
        headers["X-API-Key"] = api_key
    httpx_mod = _dep("httpx", httpx)
    try:
        async with httpx_mod.AsyncClient(timeout=4.0, follow_redirects=True) as client:
            await client.put(f"{base_url}/v1/vpn/status", headers=headers, json={"status": "stopped"})
            resp = await client.put(f"{base_url}/v1/vpn/status", headers=headers, json={"status": "running"})
            return resp.status_code == 200
    except Exception:
        return False


@router.get("/api/vpn/wireguard")
async def get_wireguard_config_status(
    request: Request,
    _user: Dict[str, Any] = Depends(require_admin),
) -> Dict[str, Any]:
    """Return non-secret WireGuard wg0.conf configuration summary."""
    app_settings = _get_settings(request)
    wg_dir = app_settings.wireguard_dir
    wg_path = wg_dir / "wg0.conf"
    if not wg_path.is_file():
        return {
            "configured": False,
            "vpn_name": None,
            "source_filename": None,
            "endpoint": None,
            "original_endpoint": None,
            "address": None,
            "updated_at": None,
        }
    try:
        raw = await asyncio.to_thread(wg_path.read_text, encoding="utf-8")
        meta = await asyncio.to_thread(_load_wg_meta, wg_dir)
        iface, peer = _extract_wg_fields(raw)
        mtime = datetime.fromtimestamp(wg_path.stat().st_mtime, tz=timezone.utc).isoformat()
        original_endpoint = meta.get("original_endpoint") or peer.get("Endpoint")
        vpn_name = infer_vpn_name(
            filename=meta.get("source_filename") or meta.get("vpn_name"),
            endpoint=original_endpoint or peer.get("Endpoint"),
            fallback=meta.get("vpn_name") or "WireGuard",
        )
        return {
            "configured": bool(iface.get("PrivateKey") and peer.get("PublicKey")),
            "vpn_name": vpn_name,
            "source_filename": meta.get("source_filename"),
            "endpoint": peer.get("Endpoint"),
            "original_endpoint": original_endpoint,
            "address": iface.get("Address"),
            "updated_at": meta.get("updated_at") or mtime,
        }
    except Exception:
        return {
            "configured": False,
            "vpn_name": None,
            "source_filename": None,
            "endpoint": None,
            "original_endpoint": None,
            "address": None,
            "updated_at": None,
        }


@router.post("/api/vpn/wireguard")
async def upload_wireguard_config(
    request: Request,
    file: UploadFile = File(...),
    _user: Dict[str, Any] = Depends(require_admin),
) -> Dict[str, Any]:
    """Upload, sanitize, resolve hostname endpoints, save wg0.conf for Gluetun, and reload VPN."""
    raw_bytes = await file.read(65 * 1024)
    if len(raw_bytes) > 64 * 1024:
        raise HTTPException(status_code=413, detail="WireGuard config file exceeds 64 KB limit.")
    try:
        raw_text = raw_bytes.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise HTTPException(status_code=400, detail="WireGuard config must be valid UTF-8 text.") from exc

    source_filename = Path(file.filename or "wg0.conf").name or "wg0.conf"
    parsed = await asyncio.to_thread(parse_and_sanitize_wireguard_conf, raw_text, True, source_filename)
    vpn_name = infer_vpn_name(
        filename=source_filename,
        endpoint=parsed["original_endpoint"],
        fallback="WireGuard",
    )
    updated_at = datetime.now(timezone.utc).isoformat()

    app_settings = _get_settings(request)
    wg_dir = app_settings.wireguard_dir
    wg_path = wg_dir / "wg0.conf"
    tmp_path = wg_dir / "wg0.conf.tmp"
    meta_path = wg_dir / "wg0.meta.json"
    meta_tmp_path = wg_dir / "wg0.meta.json.tmp"
    meta_payload = {
        "vpn_name": vpn_name,
        "source_filename": source_filename,
        "original_endpoint": parsed["original_endpoint"],
        "resolved_endpoint": parsed["endpoint"],
        "endpoint_resolved": bool(parsed["endpoint_resolved"]),
        "address": parsed["address"],
        "updated_at": updated_at,
    }

    await asyncio.to_thread(_write_wg_files_atomic, wg_dir, parsed["sanitized_conf"], meta_payload)

    # Persist encrypted wg0.conf in MongoDB so future servers restore WireGuard automatically
    try:
        repo = getattr(request.app.state, "repository", None) or get_repository()
        if repo is not None and hasattr(repo, "save_setting"):
            enc_conf = _encrypt_wg_payload(parsed["sanitized_conf"].encode("utf-8"), app_settings)
            await repo.save_setting(
                WIREGUARD_BACKUP_SETTING_KEY,
                {
                    "encrypted_conf": enc_conf,
                    "meta": meta_payload,
                    "updated_at": updated_at,
                },
            )
    except Exception as exc:
        logger.warning("WireGuard DB backup skipped: %s", exc)

    tracker = _get_vpn_tracker(request)
    async with tracker._lock:
        tracker._reset_uptime()
        tracker._last_checked_mono = 0.0
        tracker._last_payload = None

    control_url = getattr(app_settings, "GLUETUN_CONTROL_URL", "http://127.0.0.1:8001")
    api_key = getattr(app_settings, "GLUETUN_API_KEY", "") or ""
    reloaded = await _reload_gluetun_vpn(control_url, api_key=api_key)

    return {
        "saved": True,
        "reloaded": reloaded,
        "filename": "wg0.conf",
        "source_filename": source_filename,
        "vpn_name": vpn_name,
        "endpoint": parsed["endpoint"],
        "original_endpoint": parsed["original_endpoint"],
        "endpoint_resolved": bool(parsed["endpoint_resolved"]),
        "address": parsed["address"],
        "message": (
            f"{vpn_name} config saved and Gluetun reload requested."
            if reloaded
            else f"{vpn_name} config saved to wg0.conf (start/restart Gluetun to apply)."
        ),
    }
