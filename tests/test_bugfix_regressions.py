"""Targeted regression tests for full-stack audit bug fixes."""

import asyncio
from pathlib import Path
import tempfile
import unittest
from unittest.mock import AsyncMock, patch

from fastapi import HTTPException
from fastapi.testclient import TestClient

from backend.app import create_app
from backend.auth import DeviceSessionStore, hash_password
from backend.config import Settings
from backend.database import InMemoryMediaRepository
import backend.drive_catalog as drive_catalog
from backend.subtitle_queue import subtitle_queue_manager


class BugfixRegressionTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="lumio-bugfix-")
        self.root = Path(self.tmp.name)
        self.storage = self.root / "storage"
        self.storage.mkdir(parents=True, exist_ok=True)
        self.repo = InMemoryMediaRepository()
        self.settings = Settings(
            _env_file=None,
            STORAGE_DIR=str(self.storage),
            HLS_RAM_DIR=str(self.root / "hls"),
            SPRITES_DIR=str(self.root / "sprites"),
            JWT_SECRET_KEY="bugfix-regression-test-secret-key-at-least-32-chars",
            DISABLE_AUTH=False,
            RESERVED_DISK_RATIO=0.0,
            MIN_FREE_DISK_BYTES=0,
        )

    def tearDown(self):
        self.tmp.cleanup()

    def test_drive_catalog_get_and_save_config_no_nameerror(self):
        drive_catalog._USER_DRIVE_CONFIGS.pop("alice", None)

        async def _run():
            with patch.object(drive_catalog, "get_drive_config_from_db", new=AsyncMock(return_value=None)), patch.object(
                drive_catalog, "save_drive_config_to_db", new=AsyncMock(return_value=None)
            ):
                cfg = await drive_catalog.get_drive_config(username="alice")
                self.assertEqual(cfg["auth_type"], "none")
                saved = await drive_catalog.save_drive_config(
                    {"auth_type": "api_key", "api_key": "AIzaSyTestKey123456"}, username="alice"
                )
                self.assertEqual(saved["auth_type"], "api_key")
                again = await drive_catalog.get_drive_config(username="alice")
                self.assertEqual(again["api_key"], "AIzaSyTestKey123456")

        asyncio.run(_run())

    def test_settings_has_sufficient_ssd_reserve(self):
        cfg = Settings(
            _env_file=None,
            STORAGE_DIR=str(self.storage),
            RESERVED_DISK_RATIO=0.0,
            MIN_FREE_DISK_BYTES=1024,
        )
        self.assertTrue(cfg.has_sufficient_ssd_reserve(incoming_bytes=0))
        self.assertFalse(cfg.has_sufficient_ssd_reserve(incoming_bytes=10**18))
        # Nonexistent path safely returns True
        self.assertTrue(cfg.has_sufficient_ssd_reserve(target_path=self.root / "does-not-exist"))

    def test_vault_info_returns_403_for_non_vault_user_and_200_for_vault_user(self):
        asyncio.run(
            self.repo.save_user(
                {
                    "username": "viewer_no_vault",
                    "password_hash": hash_password("pass1234"),
                    "role": "viewer",
                    "permissions": {"library": True, "vault": False},
                }
            )
        )
        asyncio.run(
            self.repo.save_user(
                {
                    "username": "admin",
                    "password_hash": hash_password("adminpass123"),
                    "role": "admin",
                }
            )
        )
        app = create_app(settings=self.settings, db=self.repo, testing=True)
        with TestClient(app) as client:
            tok_viewer = client.post(
                "/api/auth/token", json={"username": "viewer_no_vault", "password": "pass1234"}
            ).json()["access_token"]
            res_forbidden = client.get(
                "/api/media/vault-info", headers={"Authorization": f"Bearer {tok_viewer}"}
            )
            self.assertEqual(res_forbidden.status_code, 403)

            tok_admin = client.post(
                "/api/auth/token", json={"username": "admin", "password": "adminpass123"}
            ).json()["access_token"]
            res_ok = client.get(
                "/api/media/vault-info", headers={"Authorization": f"Bearer {tok_admin}"}
            )
            self.assertEqual(res_ok.status_code, 200)
            self.assertIn("vault_path", res_ok.json())

    def test_consolidate_duplicates_preserves_distinct_admin_sessions(self):
        async def _run():
            store = DeviceSessionStore()
            await store.register(
                session_id="adm-sess-1",
                username="admin",
                role="admin",
                device_label="Admin Session",
                platform="admin",
                ip="unknown",
                refresh_jti="jti-adm-1",
                ttl_seconds=3600,
            )
            await store.register(
                session_id="adm-sess-2",
                username="admin",
                role="admin",
                device_label="Admin Session",
                platform="admin",
                ip="unknown",
                refresh_jti="jti-adm-2",
                ttl_seconds=3600,
            )
            # Also add duplicate non-admin sessions to verify normal consolidation still works
            store._sessions["usr-sess-1"] = {
                "session_id": "usr-sess-1",
                "device_id": "dev-1",
                "username": "alice",
                "role": "user",
                "device_label": "Chrome · Windows",
                "platform": "web",
                "ip": "1.2.3.4",
                "ip_history": ["1.2.3.4"],
                "login_count": 1,
                "refresh_jti": "jti-u1",
                "created_at": "2026-01-01T00:00:00",
                "last_seen": "2026-01-01T00:00:00",
                "exp_ts": 9999999999.0,
            }
            store._sessions["usr-sess-2"] = {
                "session_id": "usr-sess-2",
                "device_id": "dev-1",
                "username": "alice",
                "role": "user",
                "device_label": "Chrome · Windows",
                "platform": "web",
                "ip": "1.2.3.5",
                "ip_history": ["1.2.3.5"],
                "login_count": 1,
                "refresh_jti": "jti-u2",
                "created_at": "2026-01-01T01:00:00",
                "last_seen": "2026-01-01T01:00:00",
                "exp_ts": 9999999999.0,
            }

            removed = await store.consolidate_duplicates()
            self.assertEqual(removed, 1)
            # Admin sessions are never persisted in device_session_store
            admin_sessions = await store.list_for_user("admin")
            self.assertEqual(len(admin_sessions), 0)
            alice_sessions = await store.list_for_user("alice")
            self.assertEqual(len(alice_sessions), 1)
            self.assertEqual(alice_sessions[0]["login_count"], 2)

        asyncio.run(_run())

    def test_admin_zero_ip_device_and_telemetry_logs(self):
        """Admin users must never leave IP logs, device session logs, or playback telemetry, and legacy records must be purged."""
        from backend.analytics import playback_analytics
        from backend.auth import device_session_store

        asyncio.run(
            self.repo.save_user(
                {
                    "username": "admin",
                    "password_hash": hash_password("adminpass123"),
                    "role": "admin",
                }
            )
        )
        asyncio.run(
            self.repo.save_user(
                {
                    "username": "alice",
                    "password_hash": hash_password("alicepass123"),
                    "role": "user",
                }
            )
        )
        # Seed legacy historical admin IP/device/telemetry records to prove automatic purge
        asyncio.run(
            self.repo.save_setting(
                "client_sessions_index",
                {"client_ids": ["admin:legacy-cid-1234", "alice:user-cid-5678"]},
            )
        )
        asyncio.run(
            self.repo.save_setting(
                "client_profile:admin:legacy-cid-1234",
                {
                    "client_id": "admin:legacy-cid-1234",
                    "browser_name": "Chrome",
                    "os_name": "Windows",
                    "current_ip": "203.0.113.99",
                    "ip_history": [{"ip": "203.0.113.99", "seen_count": 5}],
                    "ip_change_log": [{"ip": "203.0.113.99"}],
                    "continue_watching": [],
                },
            )
        )
        asyncio.run(
            self.repo.save_setting(
                "client_profile:alice:user-cid-5678",
                {
                    "client_id": "alice:user-cid-5678",
                    "browser_name": "Safari",
                    "os_name": "iOS",
                    "current_ip": "198.51.100.4",
                    "ip_history": [{"ip": "198.51.100.4", "seen_count": 1}],
                    "ip_change_log": [],
                    "continue_watching": [],
                },
            )
        )
        device_session_store._sessions["legacy-adm-sid"] = {
            "session_id": "legacy-adm-sid",
            "username": "admin",
            "role": "admin",
            "device_label": "Chrome · Windows",
            "platform": "web",
            "ip": "203.0.113.99",
            "ip_history": ["203.0.113.99"],
            "login_count": 3,
            "exp_ts": 9999999999.0,
        }
        playback_analytics.record_event(
            username="admin", video_id="vid-adm-1", startup_ms=500, rebuffer_count=2, platform="android"
        )

        app = create_app(settings=self.settings, db=self.repo, testing=True)
        with TestClient(app) as client:
            # 1. Admin login must not store device session or dc_device_id cookie
            login_res = client.post(
                "/api/auth/token",
                json={"username": "admin", "password": "adminpass123"},
                headers={"User-Agent": "Mozilla/5.0 Chrome/120 Windows", "X-Forwarded-For": "203.0.113.55"},
            )
            self.assertEqual(login_res.status_code, 200)
            tok_admin = login_res.json()["access_token"]
            hdr_admin = {"Authorization": f"Bearer {tok_admin}", "X-Client-Id": "adm-browser-9999"}

            # 2. Admin /api/client/session must NOT log IP or appear in /api/client/sessions
            reg_res = client.post("/api/client/session", headers={**hdr_admin, "X-Forwarded-For": "203.0.113.55"})
            self.assertEqual(reg_res.status_code, 200)
            self.assertEqual(reg_res.json().get("ip_history"), [])

            sess_res = client.get("/api/client/sessions", headers=hdr_admin)
            self.assertEqual(sess_res.status_code, 200)
            returned_cids = [s["client_id"] for s in sess_res.json()["sessions"]]
            self.assertNotIn("admin:adm-browser-9999", returned_cids)
            self.assertNotIn("admin:legacy-cid-1234", returned_cids)
            self.assertIn("alice:user-cid-5678", returned_cids)

            # 3. Admin device sessions list must be empty and legacy admin session purged
            dev_res = client.get("/api/auth/admin/sessions", headers=hdr_admin)
            self.assertEqual(dev_res.status_code, 200)
            self.assertEqual(
                [s for s in dev_res.json()["sessions"] if str(s.get("username", "")).lower() == "admin"],
                [],
            )
            self.assertNotIn("legacy-adm-sid", device_session_store._sessions)

            # 4. Admin playback telemetry must be skipped and historical admin telemetry purged
            tel_res = client.post(
                "/api/media/telemetry/playback",
                json={"video_id": "vid-adm-2", "startup_ms": 420, "rebuffer_count": 1, "platform": "android"},
                headers=hdr_admin,
            )
            self.assertEqual(tel_res.status_code, 200)
            self.assertFalse(tel_res.json()["recorded"])

            ana_res = client.get("/api/media/admin/analytics", headers=hdr_admin)
            self.assertEqual(ana_res.status_code, 200)
            self.assertEqual(
                [e for e in ana_res.json()["recent_events"] if str(e.get("username", "")).lower() == "admin"],
                [],
            )

    def test_list_subtitles_surfaces_uploading_active_job(self):
        cfg = Settings(
            _env_file=None,
            STORAGE_DIR=str(self.storage),
            DISABLE_AUTH=True,
            RESERVED_DISK_RATIO=0.0,
            MIN_FREE_DISK_BYTES=0,
        )
        app = create_app(settings=cfg, db=self.repo, testing=True)
        fake_job_id = "sub-uploading-test-1"
        subtitle_queue_manager._jobs[fake_job_id] = {
            "job_id": fake_job_id,
            "owner_username": "admin",
            "source_type": "local",
            "source_id": "vid-upload-state-1",
            "status": "UPLOADING",
            "stage": "Uploading FLAC...",
            "percentage": 18.0,
            "created_ts": 100.0,
        }
        try:
            with TestClient(app) as client:
                res = client.get("/api/subtitles/local/vid-upload-state-1")
                self.assertEqual(res.status_code, 200)
                body = res.json()
                self.assertIsNotNone(body["active_job"])
                self.assertEqual(body["active_job"]["job_id"], fake_job_id)
                self.assertEqual(body["active_job"]["status"], "UPLOADING")
        finally:
            subtitle_queue_manager._jobs.pop(fake_job_id, None)

    def test_upload_preserves_507_and_cleans_part_file(self):
        cfg = Settings(
            _env_file=None,
            STORAGE_DIR=str(self.storage),
            DISABLE_AUTH=True,
            RESERVED_DISK_RATIO=0.0,
            MIN_FREE_DISK_BYTES=0,
        )
        app = create_app(settings=cfg, db=self.repo, testing=True)
        call_count = {"n": 0}

        def _fail_on_second_call(_settings, incoming_bytes=0):
            call_count["n"] += 1
            if call_count["n"] >= 2:
                raise HTTPException(status_code=507, detail="SSD reserve tripped mid-upload")

        with TestClient(app) as client, patch(
            "backend.routes.media._ensure_ssd_reserve_available",
            side_effect=_fail_on_second_call,
        ):
            # >16 MB payload triggers mid-stream reserve check
            big_payload = b"\x00" * (16 * 1024 * 1024 + 64)
            res = client.post(
                "/api/media/upload",
                files={"file": ("big_test.mp4", big_payload, "video/mp4")},
            )
            self.assertEqual(res.status_code, 507)
            part_files = list((self.storage / "videos").glob("*.part"))
            self.assertEqual(part_files, [])

    def test_import_drive_file_initializes_broker_when_missing(self):
        cfg = Settings(
            _env_file=None,
            STORAGE_DIR=str(self.storage),
            DISABLE_AUTH=True,
            RESERVED_DISK_RATIO=0.0,
            MIN_FREE_DISK_BYTES=0,
        )
        app = create_app(settings=cfg, db=self.repo, testing=True)

        class _FakeProvider:
            pass

        with TestClient(app) as client:
            app.state.transfer_broker = None
            with patch(
                "backend.routes.sync_routes.files._get_cached_account_provider",
                new=AsyncMock(return_value=_FakeProvider()),
            ), patch(
                "backend.routes.sync_routes.files.get_drive_item_details",
                new=AsyncMock(return_value={"id": "gd123", "name": "clip.mp4", "size": 1024, "is_folder": False}),
            ), patch(
                "backend.routes.sync_routes.files.run_download_drive_job",
                new=AsyncMock(return_value=None),
            ):
                res = client.post("/api/sync/accounts/primary/files/gd123/import-to-server", json={})
                self.assertEqual(res.status_code, 200, res.text)
                self.assertEqual(res.json()["status"], "queued")

    def test_upload_video_to_secondary_drive_account_when_primary_is_api_key(self):
        cfg = Settings(
            _env_file=None,
            STORAGE_DIR=str(self.storage),
            DISABLE_AUTH=True,
            RESERVED_DISK_RATIO=0.0,
            MIN_FREE_DISK_BYTES=0,
        )
        sample = self.storage / "videos" / "vid-sec-up.mp4"
        sample.parent.mkdir(parents=True, exist_ok=True)
        sample.write_bytes(b"FAKEVIDEO" * 16)
        asyncio.run(
            self.repo.create_video(
                {
                    "video_id": "vid-sec-up",
                    "title": "Secondary Upload Test",
                    "source": "LOCAL",
                    "local_path": str(sample),
                    "file_size_bytes": sample.stat().st_size,
                    "status": "LOCAL_READY",
                    "owner_username": "admin",
                }
            )
        )
        app = create_app(settings=cfg, db=self.repo, testing=True)

        class _FakeSecondaryProvider:
            async def upload_file(self, *args, **kwargs):
                return {"id": "gd-up-1", "name": "Secondary Upload Test.mp4"}

            async def close(self):
                return None

        with TestClient(app) as client, patch.object(
            drive_catalog,
            "get_drive_config",
            new=AsyncMock(return_value={"auth_type": "api_key", "api_key": "AIzaPrimaryKey"}),
        ), patch(
            "backend.drive_accounts.get_drive_account",
            new=AsyncMock(return_value={"account_id": "acct_sec", "auth_type": "oauth"}),
        ), patch(
            "backend.drive_accounts.build_provider_for_account",
            return_value=_FakeSecondaryProvider(),
        ), patch(
            "backend.routes.media_routes.uploads.run_upload_drive_job",
            new=AsyncMock(return_value=None),
        ):
            # Primary should still be blocked (400 api_key read-only)
            res_primary = client.post("/api/media/vid-sec-up/upload-drive", json={})
            self.assertEqual(res_primary.status_code, 400)

            # Secondary OAuth account must succeed (200 uploading)
            res_sec = client.post(
                "/api/media/vid-sec-up/upload-drive",
                json={"account_id": "acct_sec"},
            )
            self.assertEqual(res_sec.status_code, 200, res_sec.text)
            self.assertEqual(res_sec.json()["status"], "uploading")

    def test_internal_stream_resolve_drive_returns_direct_upstream_not_fallback(self):
        import hashlib
        import hmac
        from backend.providers.base import RemoteFileMetadata
        from backend.providers.gdrive import GoogleDriveProvider

        app = create_app(settings=self.settings, db=self.repo, testing=True)
        asyncio.run(
            self.repo.save_user(
                {
                    "username": "alice",
                    "password_hash": hash_password("alicepass123"),
                    "role": "user",
                    "permissions": {"drive": True},
                }
            )
        )
        internal_secret = hmac.new(
            self.settings.JWT_SECRET_KEY.encode("utf-8"),
            b"driveconnector:go-streamer:v1",
            hashlib.sha256,
        ).hexdigest()

        fake_provider = GoogleDriveProvider(api_key="", drive_service=None)
        fake_provider._access_token = "ya29.direct-token-123"
        fake_provider._token_expiry = 9999999999.0

        with TestClient(app) as client, patch(
            "backend.routes.sync_routes.files._get_cached_account_provider",
            new=AsyncMock(return_value=fake_provider),
        ), patch.object(
            fake_provider,
            "get_metadata",
            new=AsyncMock(
                return_value=RemoteFileMetadata(
                    id="gdFileDirect123",
                    name="Movie.mp4",
                    size=50_000_000,
                    mime_type="video/mp4",
                )
            ),
        ):
            res = client.get(
                "/internal/stream-resolve?kind=drive&id=gdFileDirect123&asset=primary&username=alice&auth_mode=signed",
                headers={"X-Internal-Auth": internal_secret},
            )
            self.assertEqual(res.status_code, 200, res.text)
            body = res.json()
            self.assertTrue(body["allowed"])
            self.assertFalse(body["fallback_proxy"])
            self.assertEqual(body["upstream_bearer"], "ya29.direct-token-123")
            self.assertIn("gdFileDirect123?alt=media", body["upstream_url"])
            self.assertEqual(body["mime_type"], "video/mp4")

    def test_cloud_stream_download_resumes_full_range_beyond_24mb_burst(self):
        from backend.providers.base import RemoteFileMetadata

        cfg = Settings(
            _env_file=None,
            STORAGE_DIR=str(self.storage),
            DISABLE_AUTH=True,
            RESERVED_DISK_RATIO=0.0,
            MIN_FREE_DISK_BYTES=0,
        )
        total_size = 50 * 1024 * 1024  # 50 MB (> 24 MB CLOUD_STREAM_BURST_BYTES)
        asyncio.run(
            self.repo.create_video(
                {
                    "video_id": "cloud-big-dl",
                    "title": "Big Cloud Video",
                    "source": "GDRIVE",
                    "drive_file_id": "gd-big-50mb",
                    "file_size_bytes": total_size,
                    "status": "REMOTE_ONLY",
                    "owner_username": "admin",
                }
            )
        )
        app = create_app(settings=cfg, db=self.repo, testing=True)
        requested_ranges = []

        class _BigCloudProvider:
            async def get_metadata(self, file_id: str):
                return RemoteFileMetadata(id=file_id, name="big.mp4", size=total_size, mime_type="video/mp4")

            async def read_range(self, file_id: str, start: int, end: int, chunk_size: int = 512 * 1024):
                requested_ranges.append((start, end))
                # Yield a small representative slice (header verification is what matters)
                yield b"\x00" * 16

        app.state.storage_provider = _BigCloudProvider()
        with TestClient(app) as client:
            # Verify Content-Range for download=1 resumes all the way to EOF (not capped at 24 MB)
            with client.stream(
                "GET",
                "/api/media/cloud-big-dl/stream?download=1",
                headers={"Range": "bytes=1048576-"},
            ) as resp:
                self.assertEqual(resp.status_code, 206)
                self.assertEqual(
                    resp.headers.get("content-range"),
                    f"bytes 1048576-{total_size - 1}/{total_size}",
                )

    def test_sync_trigger_rejects_concurrent_sync_when_global_or_user_syncing(self):
        cfg = Settings(
            _env_file=None,
            STORAGE_DIR=str(self.storage),
            DISABLE_AUTH=True,
            RESERVED_DISK_RATIO=0.0,
            MIN_FREE_DISK_BYTES=0,
        )
        app = create_app(settings=cfg, db=self.repo, testing=True)
        svc = drive_catalog.DriveCatalogService(repository=self.repo)
        svc._is_syncing = True
        app.state.drive_sync_service = svc

        with TestClient(app) as client:
            res_trig = client.post("/api/sync/trigger", json={})
            self.assertEqual(res_trig.status_code, 409)
            self.assertTrue(svc.is_syncing)

    def test_subtitle_owner_scoping_cancel_guard_vault_migration_and_delete_cleanup(self):
        from backend.subtitle_queue import (
            get_subtitled_source_ids,
            list_tracks_for_source,
            upsert_subtitle_track,
        )

        cfg = Settings(
            _env_file=None,
            STORAGE_DIR=str(self.storage),
            DISABLE_AUTH=True,
            RESERVED_DISK_RATIO=0.0,
            MIN_FREE_DISK_BYTES=0,
        )
        sub_dir = self.storage / "subtitles" / "local"
        sub_dir.mkdir(parents=True, exist_ok=True)
        vtt_file = sub_dir / "tr_owner_1.vtt"
        srt_file = sub_dir / "tr_owner_1.srt"
        vtt_file.write_text("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello\n", encoding="utf-8")
        srt_file.write_text("1\n00:00:01,000 --> 00:00:02,000\nHello\n", encoding="utf-8")

        asyncio.run(
            self.repo.create_video(
                {
                    "video_id": "vid-sub-lifecycle",
                    "title": "Sub Lifecycle",
                    "source": "LOCAL",
                    "status": "LOCAL_READY",
                    "owner_username": "admin",
                    "is_hidden": False,
                }
            )
        )
        asyncio.run(
            upsert_subtitle_track(
                self.repo,
                {
                    "track_id": "tr_owner_1",
                    "owner_username": "alice",
                    "source_type": "local",
                    "source_id": "vid-sub-lifecycle",
                    "language": "en",
                    "task": "transcribe",
                    "vtt_path": str(vtt_file),
                    "srt_path": str(srt_file),
                    "created_at": "2026-01-01T00:00:00Z",
                },
            )
        )

        # 1. Owner scoping: bob must NOT see alice's CC badge (matches list_tracks_for_source)
        bob_ids = asyncio.run(
            get_subtitled_source_ids(self.repo, source_types=["local"], owner_username="bob", is_admin=False)
        )
        alice_ids = asyncio.run(
            get_subtitled_source_ids(self.repo, source_types=["local"], owner_username="alice", is_admin=False)
        )
        self.assertNotIn("vid-sub-lifecycle", bob_ids)
        self.assertIn("vid-sub-lifecycle", alice_ids)

        # 2. cancel_job must not overwrite a completed LOCAL_READY job
        jid = "sub-done-guard-1"
        subtitle_queue_manager._jobs[jid] = {
            "job_id": jid,
            "owner_username": "admin",
            "source_type": "local",
            "source_id": "vid-sub-lifecycle",
            "status": "LOCAL_READY",
            "stage": "Done",
            "percentage": 100.0,
            "created_ts": 100.0,
        }
        app = create_app(settings=cfg, db=self.repo, testing=True)
        try:
            res_job = subtitle_queue_manager.cancel_job(app, jid, "admin", is_admin=True)
            self.assertEqual(res_job["status"], "LOCAL_READY")
        finally:
            subtitle_queue_manager._jobs.pop(jid, None)

        # 3. Moving video to Vault migrates track source_type from local -> vault; deleting removes files
        with TestClient(app) as client:
            r_hide = client.post("/api/media/vid-sub-lifecycle/flags", json={"is_hidden": True})
            self.assertEqual(r_hide.status_code, 200)
            vault_tracks = asyncio.run(
                list_tracks_for_source(self.repo, source_type="vault", source_id="vid-sub-lifecycle", is_admin=True)
            )
            self.assertEqual(len(vault_tracks), 1)
            local_tracks = asyncio.run(
                list_tracks_for_source(self.repo, source_type="local", source_id="vid-sub-lifecycle", is_admin=True)
            )
            self.assertEqual(len(local_tracks), 0)

            r_del = client.delete("/api/media/vid-sub-lifecycle")
            self.assertEqual(r_del.status_code, 200)
            after_del = asyncio.run(
                list_tracks_for_source(self.repo, source_type="vault", source_id="vid-sub-lifecycle", is_admin=True)
            )
            self.assertEqual(len(after_del), 0)
            self.assertFalse(vtt_file.exists())
            self.assertFalse(srt_file.exists())

    def test_cancel_first_job_during_t4_colab_new_tears_down_immediately_without_warm_idle(self):
        import time
        import backend.subtitle_queue as sq
        from backend.subtitle_queue import SubtitleQueueManager

        cfg = Settings(
            _env_file=None,
            STORAGE_DIR=str(self.storage),
            DISABLE_AUTH=True,
            RESERVED_DISK_RATIO=0.0,
            MIN_FREE_DISK_BYTES=0,
        )
        app = create_app(settings=cfg, db=self.repo, testing=True)
        mgr = SubtitleQueueManager()

        colab_cmds = []
        fake_cand = {
            "account_id": "ai_test_1",
            "email": "test@example.com",
            "env": {},
            "config_path": self.root / "colab.json",
            "ineligible_gpus": [],
        }

        async def _fake_get_active_colab_env(_repo):
            return {"gpu_preference": "T4", "candidates": [fake_cand]}

        async def _fake_extract_audio(_app, _job, cancel_ev, parallel_slots=1):
            # Stay pending until cancelled
            await cancel_ev.wait()
            raise asyncio.CancelledError("cancelled")

        async def _run():
            job_id_holder = {}

            async def _fake_run_colab_cmd(args, env=None, config_path=None, timeout=60.0):
                colab_cmds.append(list(args))
                if args and args[0] == "new":
                    # Simulate user cancelling first_job while `colab new --gpu T4` is in flight
                    mgr.cancel_job(app, job_id_holder["id"], "admin", is_admin=True)
                    return 0, "session started", ""
                if args and args[0] == "stop":
                    return 0, "stopped", ""
                return 0, "", ""

            with patch.object(sq, "_WARM_IDLE_SECONDS", 30.0), patch.object(
                sq, "get_active_colab_env", new=_fake_get_active_colab_env
            ), patch.object(
                sq, "run_colab_cmd", new=_fake_run_colab_cmd
            ), patch.object(
                mgr, "_extract_audio_for_job", new=_fake_extract_audio
            ):
                job = await mgr.enqueue_job(
                    app=app,
                    repo=self.repo,
                    username="admin",
                    source_type="local",
                    source_id="vid-cancel-provision",
                    local_path=str(self.root / "dummy.mp4"),
                    title="Cancel During Provision",
                )
                job_id_holder["id"] = job["job_id"]
                t0 = time.monotonic()
                assert mgr._worker_task is not None
                await asyncio.wait_for(mgr._worker_task, timeout=3.0)
                elapsed = time.monotonic() - t0
                # Must tear down immediately (<3s), never waiting 30s in _WARM_IDLE_SECONDS
                self.assertLess(elapsed, 3.0)
                self.assertTrue(any(cmd[0] == "new" and "--gpu" in cmd for cmd in colab_cmds))
                self.assertTrue(any(cmd[0] == "stop" for cmd in colab_cmds))
                self.assertEqual(mgr.get_job(job["job_id"])["status"], "CANCELLED")
                self.assertEqual(mgr.active_account_ids(), set())

        asyncio.run(_run())

    def test_openapi_schema_emits_zero_duplicate_operation_id_warnings(self):
        import warnings

        cfg = Settings(
            _env_file=None,
            STORAGE_DIR=str(self.storage),
            DISABLE_AUTH=True,
            RESERVED_DISK_RATIO=0.0,
            MIN_FREE_DISK_BYTES=0,
        )
        app = create_app(settings=cfg, db=self.repo, testing=True)
        with warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter("always")
            schema = app.openapi()

        dup_warnings = [
            str(w.message) for w in caught if "Duplicate Operation ID" in str(w.message)
        ]
        self.assertEqual(dup_warnings, [])
        self.assertIn("/api/health", schema["paths"])
        self.assertIn("get", schema["paths"]["/api/health"])
        self.assertIn("head", schema["paths"]["/api/health"])
        with TestClient(app) as client:
            self.assertEqual(client.head("/api/health").status_code, 200)
            self.assertEqual(client.get("/api/health").status_code, 200)

    def test_internal_stream_resolve_drive_upgrades_octet_stream_and_encodes_unicode_filename(self):
        import hashlib
        import hmac
        from backend.providers.base import RemoteFileMetadata
        from backend.providers.gdrive import GoogleDriveProvider

        app = create_app(settings=self.settings, db=self.repo, testing=True)
        asyncio.run(
            self.repo.save_user(
                {
                    "username": "alice",
                    "password_hash": hash_password("alicepass123"),
                    "role": "user",
                    "permissions": {"drive": True},
                }
            )
        )
        internal_secret = hmac.new(
            self.settings.JWT_SECRET_KEY.encode("utf-8"),
            b"driveconnector:go-streamer:v1",
            hashlib.sha256,
        ).hexdigest()

        fake_provider = GoogleDriveProvider(api_key="", drive_service=None)
        fake_provider._access_token = "ya29.direct-token-unicode"
        fake_provider._token_expiry = 9999999999.0

        with TestClient(app) as client, patch(
            "backend.routes.sync_routes.files._get_cached_account_provider",
            new=AsyncMock(return_value=fake_provider),
        ), patch.object(
            fake_provider,
            "get_metadata",
            new=AsyncMock(
                return_value=RemoteFileMetadata(
                    id="gdFileUnicode1",
                    name="映画テスト.mkv",
                    size=1024,
                    mime_type="application/octet-stream",
                )
            ),
        ):
            res = client.get(
                "/internal/stream-resolve?kind=drive&id=gdFileUnicode1&asset=primary&username=alice&auth_mode=signed",
                headers={"X-Internal-Auth": internal_secret},
            )
            self.assertEqual(res.status_code, 200)
            body = res.json()
            self.assertTrue(body["allowed"])
            self.assertEqual(body["mime_type"], "video/x-matroska")
            self.assertIn("filename*=UTF-8''", body["content_disposition"])

        # Zero-byte Drive item returns 404 instead of streaming empty content
        with TestClient(app) as client, patch(
            "backend.routes.sync_routes.files._get_cached_account_provider",
            new=AsyncMock(return_value=fake_provider),
        ), patch.object(
            fake_provider,
            "get_metadata",
            new=AsyncMock(
                return_value=RemoteFileMetadata(
                    id="gdFileZero1",
                    name="empty.mp4",
                    size=0,
                    mime_type="video/mp4",
                )
            ),
        ):
            res_zero = client.get(
                "/internal/stream-resolve?kind=drive&id=gdFileZero1&asset=primary&username=alice&auth_mode=signed",
                headers={"X-Internal-Auth": internal_secret},
            )
            self.assertEqual(res_zero.status_code, 200)
            body_zero = res_zero.json()
            self.assertFalse(body_zero["allowed"])
            self.assertEqual(body_zero["status_code"], 404)

        # Filename with '/' must percent-encode '/' in RFC 5987 filename*
        with TestClient(app) as client, patch(
            "backend.routes.sync_routes.files._get_cached_account_provider",
            new=AsyncMock(return_value=fake_provider),
        ), patch.object(
            fake_provider,
            "get_metadata",
            new=AsyncMock(
                return_value=RemoteFileMetadata(
                    id="gdFileSlash1",
                    name="Season 1/Ep 01.mp4",
                    size=2048,
                    mime_type="video/mp4",
                )
            ),
        ):
            res_slash = client.get(
                "/internal/stream-resolve?kind=drive&id=gdFileSlash1&asset=primary&username=alice&auth_mode=signed",
                headers={"X-Internal-Auth": internal_secret},
            )
            self.assertEqual(res_slash.status_code, 200)
            self.assertIn("filename*=UTF-8''Season%201%2FEp%2001.mp4", res_slash.json()["content_disposition"])

        # FileNotFoundError & KeyError must return 404 directly (not fallback_proxy: True / HTTP 400)
        with TestClient(app) as client, patch(
            "backend.routes.sync_routes.files._get_cached_account_provider",
            new=AsyncMock(return_value=fake_provider),
        ), patch.object(
            fake_provider,
            "get_metadata",
            new=AsyncMock(side_effect=FileNotFoundError("Google Drive file not found: gdMissing1")),
        ):
            res_404 = client.get(
                "/internal/stream-resolve?kind=drive&id=gdMissing1&asset=primary&username=alice&auth_mode=signed",
                headers={"X-Internal-Auth": internal_secret},
            )
            self.assertEqual(res_404.status_code, 200)
            body_404 = res_404.json()
            self.assertFalse(body_404["allowed"])
            self.assertEqual(body_404["status_code"], 404)

            tok_alice = client.post(
                "/api/auth/token", json={"username": "alice", "password": "alicepass123"}
            ).json()["access_token"]
            res_direct_404 = client.get(
                "/api/sync/accounts/primary/files/gdMissing1/stream",
                headers={"Authorization": f"Bearer {tok_alice}"},
            )
            self.assertEqual(res_direct_404.status_code, 404)

        with TestClient(app) as client, patch(
            "backend.routes.sync_routes.files._get_cached_account_provider",
            new=AsyncMock(side_effect=KeyError("Google Drive account 'acct_missing' not found.")),
        ):
            res_acct_404 = client.get(
                "/internal/stream-resolve?kind=drive&id=gdAny1&asset=acct_missing&username=alice&auth_mode=signed",
                headers={"X-Internal-Auth": internal_secret},
            )
            self.assertEqual(res_acct_404.status_code, 200)
            body_acct_404 = res_acct_404.json()
            self.assertFalse(body_acct_404["allowed"])
            self.assertEqual(body_acct_404["status_code"], 404)

    def test_subtitle_queue_precancelled_cleanup_and_second_job_failure_tears_down_without_warm_idle(self):
        import time
        import backend.subtitle_queue as sq
        from backend.subtitle_queue import SubtitleQueueManager

        cfg = Settings(
            _env_file=None,
            STORAGE_DIR=str(self.storage),
            DISABLE_AUTH=True,
            RESERVED_DISK_RATIO=0.0,
            MIN_FREE_DISK_BYTES=0,
        )
        app = create_app(settings=cfg, db=self.repo, testing=True)

        fake_cand = {
            "account_id": "ai_test_2",
            "email": "test2@example.com",
            "env": {},
            "config_path": self.root / "colab2.json",
            "ineligible_gpus": [],
        }

        async def _fake_get_active_colab_env(_repo):
            return {"gpu_preference": "T4", "candidates": [fake_cand]}

        # 1. Pre-cancelled job dropped in _run_batch_loop must clean up _cancel_events, _extract_tasks, and FLAC file
        async def _run_precancel():
            mgr = SubtitleQueueManager()
            leaked_flac = self.root / "pre_cancel_audio.flac"
            leaked_flac.write_bytes(b"FLACDATA")
            job_id = "sub-precancel-1"
            job = {
                "job_id": job_id,
                "owner_username": "admin",
                "source_type": "local",
                "source_id": "vid-precancel",
                "status": "CANCELLED",
                "stage": "Cancelled",
                "title": "PreCancel",
                "created_ts": 1.0,
            }
            ev = asyncio.Event()
            ev.set()
            mgr._jobs[job_id] = job
            mgr._cancel_events[job_id] = ev
            mgr._queue.append(job)

            async def _already_done():
                return leaked_flac, 10.0

            mgr._extract_tasks[job_id] = asyncio.create_task(_already_done())
            await asyncio.sleep(0)
            await mgr._run_batch_loop(app, self.repo)
            self.assertNotIn(job_id, mgr._cancel_events)
            self.assertNotIn(job_id, mgr._extract_tasks)
            self.assertFalse(leaked_flac.exists())

        asyncio.run(_run_precancel())

        # 2. Job 1 succeeds (setting should_keep_warm=True), Job 2 fails -> must tear down immediately (<3s), not wait 30s
        async def _run_second_fail():
            mgr = SubtitleQueueManager()
            colab_cmds = []
            extract_calls = {"n": 0}

            async def _fake_extract_audio(_app, job, _cancel_ev, parallel_slots=1):
                extract_calls["n"] += 1
                p = self.root / f"{job['job_id']}.flac"
                p.write_bytes(b"FLAC")
                if job["source_id"] == "vid-fail-2":
                    raise RuntimeError("Simulated extraction crash on job 2")
                return p, 12.0

            async def _fake_run_colab_cmd(args, env=None, config_path=None, timeout=60.0):
                colab_cmds.append(list(args))
                if args and args[0] == "download":
                    target_path = Path(args[-1])
                    if target_path.suffix == ".srt":
                        target_path.write_text("1\n00:00:01,000 --> 00:00:02,000\nHi\n", encoding="utf-8")
                    elif target_path.suffix == ".vtt":
                        target_path.write_text("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHi\n", encoding="utf-8")
                    elif target_path.name.endswith(".meta.json"):
                        target_path.write_text('{"gpu_tier":"T4","engine":"Whisper","language":"en","cue_count":1}', encoding="utf-8")
                return 0, "ok", ""

            async def _fake_exec_streaming(**_kwargs):
                return None

            with patch.object(sq, "_WARM_IDLE_SECONDS", 30.0), patch.object(
                sq, "get_active_colab_env", new=_fake_get_active_colab_env
            ), patch.object(
                sq, "run_colab_cmd", new=_fake_run_colab_cmd
            ), patch.object(
                mgr, "_extract_audio_for_job", new=_fake_extract_audio
            ), patch.object(
                mgr, "_run_remote_exec_streaming", new=_fake_exec_streaming
            ):
                j1 = await mgr.enqueue_job(
                    app=app,
                    repo=self.repo,
                    username="admin",
                    source_type="local",
                    source_id="vid-ok-1",
                    local_path=str(self.root / "ok1.mp4"),
                    title="Job 1 OK",
                )
                j2 = await mgr.enqueue_job(
                    app=app,
                    repo=self.repo,
                    username="admin",
                    source_type="local",
                    source_id="vid-fail-2",
                    local_path=str(self.root / "fail2.mp4"),
                    title="Job 2 Fail",
                )
                t0 = time.monotonic()
                assert mgr._worker_task is not None
                await asyncio.wait_for(mgr._worker_task, timeout=3.0)
                elapsed = time.monotonic() - t0
                self.assertLess(elapsed, 3.0)
                self.assertEqual(mgr.get_job(j1["job_id"])["status"], "LOCAL_READY")
                self.assertEqual(mgr.get_job(j2["job_id"])["status"], "FAILED")
                self.assertEqual(sum(1 for c in colab_cmds if c and c[0] == "new"), 1)
                self.assertEqual(sum(1 for c in colab_cmds if c and c[0] == "stop"), 1)

        asyncio.run(_run_second_fail())

        # 3. Two queued jobs: first_job cancelled mid-`colab new` on T4 -> second_job reuses VM, completes, then tears down
        async def _run_cancel_first_reuse_second():
            mgr = SubtitleQueueManager()
            colab_cmds = []
            j1_id = {}
            both_queued = asyncio.Event()

            async def _fake_extract_audio(_app, job, cancel_ev, parallel_slots=1):
                if job["source_id"] == "vid-c1":
                    await cancel_ev.wait()
                    raise asyncio.CancelledError("cancelled")
                p = self.root / f"{job['job_id']}.flac"
                p.write_bytes(b"FLAC2")
                return p, 8.0

            async def _fake_run_colab_cmd(args, env=None, config_path=None, timeout=60.0):
                colab_cmds.append(list(args))
                if args and args[0] == "new":
                    await both_queued.wait()
                    mgr.cancel_job(app, j1_id["id"], "admin", is_admin=True)
                    return 0, "started", ""
                if args and args[0] == "download":
                    target_path = Path(args[-1])
                    if target_path.suffix == ".srt":
                        target_path.write_text("1\n00:00:01,000 --> 00:00:02,000\nTwo\n", encoding="utf-8")
                    elif target_path.suffix == ".vtt":
                        target_path.write_text("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nTwo\n", encoding="utf-8")
                    elif target_path.name.endswith(".meta.json"):
                        target_path.write_text('{"gpu_tier":"T4","engine":"Whisper","language":"en","cue_count":1}', encoding="utf-8")
                return 0, "ok", ""

            async def _fake_exec_streaming(**_kwargs):
                return None

            with patch.object(sq, "_WARM_IDLE_SECONDS", 0.05), patch.object(
                sq, "get_active_colab_env", new=_fake_get_active_colab_env
            ), patch.object(
                sq, "run_colab_cmd", new=_fake_run_colab_cmd
            ), patch.object(
                mgr, "_extract_audio_for_job", new=_fake_extract_audio
            ), patch.object(
                mgr, "_run_remote_exec_streaming", new=_fake_exec_streaming
            ):
                j1 = await mgr.enqueue_job(
                    app=app,
                    repo=self.repo,
                    username="admin",
                    source_type="local",
                    source_id="vid-c1",
                    local_path=str(self.root / "c1.mp4"),
                    title="First Cancelled",
                )
                j1_id["id"] = j1["job_id"]
                j2 = await mgr.enqueue_job(
                    app=app,
                    repo=self.repo,
                    username="admin",
                    source_type="local",
                    source_id="vid-c2",
                    local_path=str(self.root / "c2.mp4"),
                    title="Second Reuses VM",
                )
                both_queued.set()
                assert mgr._worker_task is not None
                await asyncio.wait_for(mgr._worker_task, timeout=3.0)
                self.assertEqual(mgr.get_job(j1["job_id"])["status"], "CANCELLED")
                self.assertEqual(mgr.get_job(j2["job_id"])["status"], "LOCAL_READY")
                # Strictly 1 `colab new` (VM reused by j2) and 1 `colab stop`
                self.assertEqual(sum(1 for c in colab_cmds if c and c[0] == "new"), 1)
                self.assertEqual(sum(1 for c in colab_cmds if c and c[0] == "stop"), 1)

        asyncio.run(_run_cancel_first_reuse_second())

    def test_admin_analytics_counts_direct_and_go_streamer_active_streams_and_bandwidth(self) -> None:
        """Mobile/Web direct streams and go-streamer bandwidth must surface in /api/media/admin/analytics."""
        from backend.analytics import playback_analytics
        import backend.routes.media_routes.analytics as analytics_route

        cfg = Settings(
            _env_file=None,
            STORAGE_DIR=str(self.storage),
            DISABLE_AUTH=True,
            RESERVED_DISK_RATIO=0.0,
            MIN_FREE_DISK_BYTES=0,
        )
        app = create_app(settings=cfg, db=self.repo, testing=True)
        client = TestClient(app)

        # Simulate a mobile direct stream burst (2 MB) via FastAPI + 1 active stream (6.5 MB/s) in go-streamer
        playback_analytics._recent_streams.clear()
        playback_analytics._stream_byte_samples.clear()
        playback_analytics.record_stream_activity("local:mobile-vid-1", 2 * 1024 * 1024)

        async def _fake_go_stats():
            return 1, 6.5

        with patch.object(analytics_route, "_fetch_go_streamer_live_stats", new=_fake_go_stats):
            resp = client.get("/api/media/admin/analytics?days=7")
            self.assertEqual(resp.status_code, 200)
            body = resp.json()
            self.assertGreaterEqual(body["active_hls_streams"], 2)
            self.assertGreater(body["bandwidth_mbs"], 6.5)

        playback_analytics._recent_streams.clear()
        playback_analytics._stream_byte_samples.clear()

    def test_whisper_high_recall_segment_assembly_and_postfilter(self) -> None:
        """Mixed word-aligned/text-only segments must never drop cues, and 2-4x natural repeats must survive."""
        from types import SimpleNamespace
        from backend.colab_scripts import lumio_transcribe as lt

        seg_with_words = SimpleNamespace(
            start=1.0,
            end=2.4,
            text="Hey come closer.",
            words=[
                SimpleNamespace(word="Hey", start=1.0, end=1.3),
                SimpleNamespace(word="come", start=1.4, end=1.8),
                SimpleNamespace(word="closer.", start=1.8, end=2.4),
            ],
        )
        seg_without_words = SimpleNamespace(
            start=3.0,
            end=4.8,
            text="Right there, don't stop.",
            words=None,
        )
        seg_with_words_2 = SimpleNamespace(
            start=5.5,
            end=6.5,
            text="Yes yes yes!",
            words=[
                SimpleNamespace(word="Yes", start=5.5, end=5.8),
                SimpleNamespace(word="yes", start=5.8, end=6.1),
                SimpleNamespace(word="yes!", start=6.1, end=6.5),
            ],
        )

        assembled = lt.build_cues_from_segments([seg_with_words, seg_without_words, seg_with_words_2])
        texts = [c["text"] for c in assembled]
        self.assertEqual(len(texts), 3)
        self.assertIn("Right there, don't stop.", texts)

        # Natural 3x-4x repeated cues & breath/whisper SDH tags survive; 5th+ identical cue & phantoms are filtered
        sample_cues = [
            {"start": 0.5, "end": 1.0, "text": "(breathes softly)"},
            {"start": 1.0, "end": 1.8, "text": "Yes, yes, yes!"},
            {"start": 2.0, "end": 2.5, "text": "Oh god"},
            {"start": 3.0, "end": 3.5, "text": "Oh god"},
            {"start": 4.0, "end": 4.5, "text": "Oh god"},
            {"start": 5.0, "end": 5.5, "text": "Oh god"},
            {"start": 6.0, "end": 6.5, "text": "Oh god"},  # 5th consecutive -> dropped
            {"start": 7.0, "end": 8.0, "text": "Thank you for watching."},  # phantom -> dropped
            {"start": 8.1, "end": 8.5, "text": "[BLANK_AUDIO]"},  # blank marker -> dropped
            {"start": 8.6, "end": 8.9, "text": "(sighs) (whispers) (breathes)"},  # exact prompt echo -> dropped
            {"start": 9.0, "end": 11.0, "text": "yeah yeah yeah yeah yeah yeah"},  # 6x stutter -> collapsed
        ]
        cleaned = lt.clean_hallucinated_cues(sample_cues)
        cleaned_texts = [c["text"] for c in cleaned]
        self.assertIn("(breathes softly)", cleaned_texts)
        self.assertIn("Yes, yes, yes!", cleaned_texts)
        self.assertEqual(cleaned_texts.count("Oh god"), 4)
        self.assertNotIn("Thank you for watching.", cleaned_texts)
        self.assertNotIn("[BLANK_AUDIO]", cleaned_texts)
        self.assertNotIn("(sighs) (whispers) (breathes)", cleaned_texts)
        self.assertEqual(cleaned_texts[-1], "yeah, yeah")

    def test_whisper_high_recall_sequential_kwargs_and_dynaudnorm_filter(self) -> None:
        """Verify VAD-free full-audio Whisper SDH breath/whisper settings, silence guard, and FFmpeg dynaudnorm."""
        import sys
        from types import SimpleNamespace
        from backend.colab_scripts import lumio_transcribe as lt
        from backend import subtitle_worker

        captured_kwargs: dict = {}

        class _FakeModel:
            def transcribe(
                self,
                audio,
                language=None,
                task="transcribe",
                beam_size=5,
                best_of=5,
                patience=1.0,
                temperature=0.0,
                vad_filter=False,
                vad_parameters=None,
                suppress_tokens=None,
                word_timestamps=False,
                condition_on_previous_text=True,
                no_speech_threshold=0.6,
                compression_ratio_threshold=2.4,
                log_prob_threshold=-1.0,
                repetition_penalty=1.0,
                no_repeat_ngram_size=0,
                initial_prompt=None,
                hallucination_silence_threshold=None,
            ):
                captured_kwargs.update(
                    {
                        "language": language,
                        "beam_size": beam_size,
                        "vad_filter": vad_filter,
                        "suppress_tokens": suppress_tokens,
                        "no_speech_threshold": no_speech_threshold,
                        "compression_ratio_threshold": compression_ratio_threshold,
                        "log_prob_threshold": log_prob_threshold,
                        "no_repeat_ngram_size": no_repeat_ngram_size,
                        "initial_prompt": initial_prompt,
                        "hallucination_silence_threshold": hallucination_silence_threshold,
                    }
                )
                return [SimpleNamespace(start=0.5, end=2.0, text="(sighs) Whispered line.", words=None)], SimpleNamespace(
                    duration=10.0
                )

        fake_fw = SimpleNamespace()
        with patch.dict(sys.modules, {"faster_whisper": fake_fw}), patch.object(
            lt, "_decode_audio_to_16k_float32", return_value=("fake.flac", 10.0)
        ), patch.object(lt, "_load_whisper_model", return_value=(_FakeModel(), "float16")):
            cues, lang, ct = lt.run_whisper_large_v3(Path("fake.flac"), {"gpu_tier": "T4", "batch_size": 16})

        self.assertEqual(lang, "en")
        self.assertEqual(ct, "float16")
        self.assertEqual(len(cues), 1)
        self.assertFalse(captured_kwargs["vad_filter"])
        self.assertEqual(captured_kwargs["suppress_tokens"], [])
        self.assertGreaterEqual(captured_kwargs["no_speech_threshold"], 0.80)
        self.assertLessEqual(captured_kwargs["log_prob_threshold"], -1.8)
        self.assertEqual(captured_kwargs["no_repeat_ngram_size"], 0)
        self.assertIn("(breathes)", str(captured_kwargs["initial_prompt"]))
        self.assertIsNone(captured_kwargs["hallucination_silence_threshold"])

        # Verify subtitle_worker uses high-gain dynamic leveling (m=20, highpass=f=45) for quiet breaths & whispers
        captured_cmd: list[str] = []

        async def _fake_run_ffmpeg(cmd, out_path, **_kw):
            captured_cmd.extend(cmd)
            out_path.write_bytes(b"fLaC0000")

        async def _run_extract():
            with patch("backend.subtitle_worker.shutil.which", return_value="/usr/bin/ffmpeg"), patch.object(
                subtitle_worker, "_probe_local_duration", new=AsyncMock(return_value=12.0)
            ), patch.object(subtitle_worker, "_run_ffmpeg_with_progress", side_effect=_fake_run_ffmpeg):
                out_p, _ = await subtitle_worker.extract_lossless_speech_flac(str(self.root / "in.mp4"), "test-dyna")
                out_p.unlink(missing_ok=True)

        asyncio.run(_run_extract())
        af_idx = captured_cmd.index("-af")
        self.assertIn("dynaudnorm=f=120:g=13:p=0.92:m=20:s=8", captured_cmd[af_idx + 1])
        self.assertIn("highpass=f=45", captured_cmd[af_idx + 1])

    def test_vpn_and_health_rbac_hides_vpn_and_host_telemetry_from_non_admins(self):
        from backend.auth import hash_password, rate_limiter

        cfg = Settings(
            _env_file=None,
            STORAGE_DIR=str(self.storage),
            DISABLE_AUTH=False,
            REQUIRE_VPN_FOR_DISCOVER=True,
            RESERVED_DISK_RATIO=0.0,
            MIN_FREE_DISK_BYTES=0,
        )
        asyncio.run(
            self.repo.save_user(
                {
                    "username": "admin",
                    "password_hash": hash_password("AdminPass123!"),
                    "role": "admin",
                    "created_at": "2026-12-27T00:00:00Z",
                }
            )
        )
        asyncio.run(
            self.repo.save_user(
                {
                    "username": "viewer1",
                    "password_hash": hash_password("ViewerPass123!"),
                    "role": "viewer",
                    "created_at": "2026-12-27T00:00:00Z",
                }
            )
        )
        rate_limiter.reset("testclient")
        rate_limiter.reset("127.0.0.1")

        app = create_app(settings=cfg, db=self.repo, testing=True)
        with TestClient(app) as client:
            admin_tok = client.post(
                "/api/auth/token",
                json={"username": "admin", "password": "AdminPass123!"},
            ).json()["access_token"]
            viewer_tok = client.post(
                "/api/auth/token",
                json={"username": "viewer1", "password": "ViewerPass123!"},
            ).json()["access_token"]
            admin_h = {"Authorization": f"Bearer {admin_tok}"}
            viewer_h = {"Authorization": f"Bearer {viewer_tok}"}

            # Non-admin cannot access /api/vpn/status
            self.assertEqual(client.get("/api/vpn/status", headers=viewer_h).status_code, 403)
            # Admin can access /api/vpn/status
            self.assertEqual(client.get("/api/vpn/status", headers=admin_h).status_code, 200)

            # Non-admin /api/health omits host/storage/colab/queue telemetry
            v_health = client.get("/api/health", headers=viewer_h).json()
            self.assertEqual(v_health["status"], "healthy")
            self.assertNotIn("storage", v_health)
            self.assertNotIn("system", v_health)
            self.assertNotIn("colab_ai", v_health)
            self.assertNotIn("queue", v_health)

            # Admin /api/health returns full telemetry
            a_health = client.get("/api/health", headers=admin_h).json()
            self.assertIn("storage", a_health)
            self.assertIn("system", a_health)
            self.assertIn("queue", a_health)
            self.assertIn("build", a_health)

    def test_cross_user_shared_cache_quota_zero_cost_vault_isolation_and_refcount_delete(self):
        from backend.auth import hash_password, rate_limiter

        cfg = Settings(
            _env_file=None,
            STORAGE_DIR=str(self.storage),
            DISABLE_AUTH=False,
            RESERVED_DISK_RATIO=0.0,
            MIN_FREE_DISK_BYTES=0,
        )
        for uname in ("alice", "bob"):
            asyncio.run(
                self.repo.save_user(
                    {
                        "username": uname,
                        "password_hash": hash_password("UserPass123!"),
                        "role": "editor",
                        "created_at": "2026-12-27T00:00:00Z",
                    }
                )
            )
        rate_limiter.reset("testclient")
        rate_limiter.reset("127.0.0.1")

        videos_dir = self.storage / "videos"
        videos_dir.mkdir(parents=True, exist_ok=True)
        shared_file = videos_dir / "shared_movie.mp4"
        shared_bytes = b"SHARED_MOVIE_DATA" * 4096
        shared_file.write_bytes(shared_bytes)

        vault_file = videos_dir / "alice_vault.mp4"
        vault_file.write_bytes(b"SECRET_VAULT_DATA" * 1024)

        asyncio.run(
            self.repo.create_video(
                {
                    "video_id": "alice-pub-1",
                    "title": "Shared Cinema",
                    "source": "URL",
                    "url": "https://cdn.example.com/shared-cinema.mp4",
                    "local_path": str(shared_file),
                    "file_size_bytes": len(shared_bytes),
                    "status": "LOCAL_READY",
                    "owner_username": "alice",
                    "is_hidden": False,
                    "is_cached_copy": False,
                }
            )
        )
        asyncio.run(
            self.repo.create_video(
                {
                    "video_id": "alice-vault-1",
                    "title": "Private Vault Film",
                    "source": "URL",
                    "url": "https://cdn.example.com/vault-only.mp4",
                    "local_path": str(vault_file),
                    "file_size_bytes": vault_file.stat().st_size,
                    "status": "LOCAL_READY",
                    "owner_username": "alice",
                    "is_hidden": True,
                    "is_cached_copy": False,
                }
            )
        )

        app = create_app(settings=cfg, db=self.repo, testing=True)
        with TestClient(app) as client:
            alice_tok = client.post(
                "/api/auth/token",
                json={"username": "alice", "password": "UserPass123!"},
            ).json()["access_token"]
            bob_tok = client.post(
                "/api/auth/token",
                json={"username": "bob", "password": "UserPass123!"},
            ).json()["access_token"]
            alice_h = {"Authorization": f"Bearer {alice_tok}"}
            bob_h = {"Authorization": f"Bearer {bob_tok}"}

            # 1. Bob ingests the same public URL -> instant shared cache hit with 0 quota cost
            with patch("backend.routes.media.validate_external_url", return_value="https://cdn.example.com/shared-cinema.mp4"):
                res_bob = client.post(
                    "/api/media/ingest-url",
                    json={"url": "https://cdn.example.com/shared-cinema.mp4", "title": "Shared Cinema"},
                    headers=bob_h,
                )
            self.assertEqual(res_bob.status_code, 200, res_bob.text)
            body_bob = res_bob.json()
            self.assertTrue(body_bob.get("cached"))
            bob_vid = body_bob["video"]
            self.assertTrue(bob_vid["is_cached_copy"])
            self.assertEqual(bob_vid["cached_from_video_id"], "alice-pub-1")
            self.assertEqual(bob_vid["local_path"], str(shared_file))

            # 2. Quota accounting: Alice pays full bytes; Bob pays 0 bytes (counted as shared cache)
            q_alice = client.get("/api/media/my-quota", headers=alice_h).json()
            self.assertEqual(q_alice["total_bytes"], len(shared_bytes) + vault_file.stat().st_size)
            self.assertEqual(q_alice["cached_count"], 0)
            self.assertEqual(q_alice["cached_bytes"], 0)

            q_bob = client.get("/api/media/my-quota", headers=bob_h).json()
            self.assertEqual(q_bob["total_bytes"], 0)
            self.assertEqual(q_bob["video_count"], 0)
            self.assertEqual(q_bob["cached_count"], 1)
            self.assertEqual(q_bob["cached_bytes"], len(shared_bytes))

            # 3. Vault isolation: Bob ingesting Alice's hidden vault URL MUST NOT reuse Alice's vault file
            with patch("backend.routes.media.validate_external_url", return_value="https://cdn.example.com/vault-only.mp4"), \
                 patch("backend.routes.media.run_download_url_job", new=AsyncMock(return_value=None)):
                res_vault = client.post(
                    "/api/media/ingest-url",
                    json={"url": "https://cdn.example.com/vault-only.mp4", "title": "Not Shared"},
                    headers=bob_h,
                )
            self.assertEqual(res_vault.status_code, 200, res_vault.text)
            self.assertFalse(res_vault.json().get("cached", False))
            self.assertFalse(res_vault.json()["video"].get("is_cached_copy", False))

            # 4. Reference-counted safe delete: deleting Alice's copy keeps file alive for Bob
            del_a = client.delete("/api/media/alice-pub-1", headers=alice_h)
            self.assertEqual(del_a.status_code, 200)
            self.assertTrue(shared_file.exists(), "Shared file must NOT be unlinked while Bob still references it")

            # Deleting Bob's copy (last remaining reference) unlinks the shared file on disk
            del_b = client.delete(f"/api/media/{bob_vid['video_id']}", headers=bob_h)
            self.assertEqual(del_b.status_code, 200)
            self.assertFalse(shared_file.exists(), "Shared file should be unlinked once all references are deleted")

    def test_random_user_avatars_shuffle_and_removed_legacy_routes(self):
        from backend.auth import hash_password, rate_limiter
        from backend.routes.auth_routes.helpers import AVATAR_PRESETS

        cfg = Settings(
            _env_file=None,
            STORAGE_DIR=str(self.storage),
            DISABLE_AUTH=False,
            RESERVED_DISK_RATIO=0.0,
            MIN_FREE_DISK_BYTES=0,
        )
        asyncio.run(
            self.repo.save_user(
                {
                    "username": "admin",
                    "password_hash": hash_password("AdminPass123!"),
                    "role": "admin",
                    "created_at": "2026-12-27T00:00:00Z",
                }
            )
        )
        rate_limiter.reset("testclient")
        rate_limiter.reset("127.0.0.1")

        app = create_app(settings=cfg, db=self.repo, testing=True)
        with TestClient(app) as client:
            admin_tok = client.post(
                "/api/auth/token",
                json={"username": "admin", "password": "AdminPass123!"},
            ).json()["access_token"]
            admin_h = {"Authorization": f"Bearer {admin_tok}"}

            # Admin creates new user -> receives random avatar from AVATAR_PRESETS
            created = client.post(
                "/api/auth/admin/users",
                json={"username": "charlie", "password": "CharliePass123!", "role": "viewer"},
                headers=admin_h,
            )
            self.assertEqual(created.status_code, 200, created.text)
            c_body = created.json()
            c_avatar = (c_body.get("user") or c_body)["avatar"]
            self.assertIn(c_avatar, AVATAR_PRESETS)

            # User /me returns avatar & PATCH /api/auth/me/avatar shuffles it cleanly
            c_tok = client.post(
                "/api/auth/token",
                json={"username": "charlie", "password": "CharliePass123!"},
            ).json()["access_token"]
            c_h = {"Authorization": f"Bearer {c_tok}"}

            me = client.get("/api/auth/me", headers=c_h).json()
            self.assertEqual(me["avatar"], c_avatar)

            shuf = client.patch("/api/auth/me/avatar", json={}, headers=c_h)
            self.assertEqual(shuf.status_code, 200, shuf.text)
            new_avatar = shuf.json()["avatar"]
            self.assertIn(new_avatar, AVATAR_PRESETS)
            self.assertNotEqual(new_avatar, c_avatar)
            self.assertEqual(client.get("/api/auth/me", headers=c_h).json()["avatar"], new_avatar)

            # Invalid preset rejected with 400
            bad = client.patch("/api/auth/me/avatar", json={"avatar": "not-a-real-avatar"}, headers=c_h)
            self.assertEqual(bad.status_code, 400)

            # Removed legacy routes return 404/405
            self.assertEqual(client.get("/api/media/privacy-prefs", headers=admin_h).status_code, 404)
            self.assertEqual(client.get("/api/media/folders", headers=admin_h).status_code, 404)
            self.assertEqual(client.get("/api/sync/status", headers=admin_h).status_code, 404)
            self.assertEqual(client.post("/api/sync/test", json={}, headers=admin_h).status_code, 404)
            self.assertEqual(client.post("/api/media/adblock/refresh", headers=admin_h).status_code, 404)

    def test_sync_jwt_secret_with_db_persists_and_adopts_key_across_redeployments(self):
        import os as _os
        from backend.auth import sync_jwt_secret_with_db
        from backend.config import settings as global_settings

        orig_global = global_settings.JWT_SECRET_KEY
        orig_env = _os.environ.get("JWT_SECRET_KEY")
        try:
            key_server_1 = "first-server-jwt-secret-key-at-least-32-chars"
            key_server_2 = "brand-new-vps-generated-jwt-secret-key-32-chars"
            cfg1 = Settings(_env_file=None, STORAGE_DIR=str(self.storage), JWT_SECRET_KEY=key_server_1)

            # 1. First boot persists JWT key into DB and mirrors to <storage>/config/.jwt_secret
            adopted1 = asyncio.run(sync_jwt_secret_with_db(self.repo, cfg1))
            self.assertEqual(adopted1, key_server_1)
            stored_doc = asyncio.run(self.repo.get_setting("jwt_secret_config"))
            self.assertEqual(stored_doc["jwt_secret_key"], key_server_1)
            key_file = self.storage / "config" / ".jwt_secret"
            self.assertTrue(key_file.is_file())
            self.assertEqual(key_file.read_text(encoding="utf-8").strip(), key_server_1)

            # 2. Second boot on a new VPS with a different .env key adopts the DB key instead of overwriting
            storage2 = self.root / "storage_vps2"
            storage2.mkdir(parents=True, exist_ok=True)
            cfg2 = Settings(_env_file=None, STORAGE_DIR=str(storage2), JWT_SECRET_KEY=key_server_2)
            adopted2 = asyncio.run(sync_jwt_secret_with_db(self.repo, cfg2))
            self.assertEqual(adopted2, key_server_1)
            self.assertEqual(cfg2.JWT_SECRET_KEY, key_server_1)
            self.assertEqual(global_settings.JWT_SECRET_KEY, key_server_1)
            self.assertEqual((storage2 / "config" / ".jwt_secret").read_text(encoding="utf-8").strip(), key_server_1)
        finally:
            global_settings.JWT_SECRET_KEY = orig_global
            if orig_env is None:
                _os.environ.pop("JWT_SECRET_KEY", None)
            else:
                _os.environ["JWT_SECRET_KEY"] = orig_env

    def test_sync_site_domain_with_db_persists_and_restores_domain(self):
        import os as _os
        from backend.auth import sync_site_domain_with_db

        orig_domain = _os.environ.get("DOMAIN")
        try:
            # 1. Server with DOMAIN configured normalizes & saves it in DB
            saved = asyncio.run(sync_site_domain_with_db(self.repo, env_domain="https://app.example.com/"))
            self.assertEqual(saved, "app.example.com")
            stored_doc = asyncio.run(self.repo.get_setting("site_domain_config"))
            self.assertEqual(stored_doc["domain"], "app.example.com")

            # 2. Fresh server with empty DOMAIN automatically restores it from DB
            _os.environ.pop("DOMAIN", None)
            restored = asyncio.run(sync_site_domain_with_db(self.repo, env_domain=""))
            self.assertEqual(restored, "app.example.com")
            self.assertEqual(_os.environ.get("DOMAIN"), "app.example.com")
        finally:
            if orig_domain is None:
                _os.environ.pop("DOMAIN", None)
            else:
                _os.environ["DOMAIN"] = orig_domain

    def test_stale_continue_watching_pruned_on_read_and_reconcile_for_admin_and_users(self):
        cfg = Settings(
            _env_file=None,
            STORAGE_DIR=str(self.storage),
            DISABLE_AUTH=True,
            RESERVED_DISK_RATIO=0.0,
            MIN_FREE_DISK_BYTES=0,
        )
        videos_dir = self.storage / "videos"
        videos_dir.mkdir(parents=True, exist_ok=True)
        real_file = videos_dir / "still-here.mp4"
        real_file.write_bytes(b"VALID_VIDEO")

        asyncio.run(
            self.repo.create_video(
                {
                    "video_id": "still-here",
                    "title": "Present Movie",
                    "source": "LOCAL",
                    "status": "LOCAL_READY",
                    "local_path": str(real_file),
                    "owner_username": "admin",
                }
            )
        )
        # Seed an unindexed admin browser profile containing both a missing old-server video and a real video
        asyncio.run(
            self.repo.save_setting(
                "client_profile:admin-browser-9999",
                {
                    "client_id": "admin-browser-9999",
                    "is_admin_profile": True,
                    "continue_watching": [
                        {
                            "item_id": "old-server-deleted-vid",
                            "title": "Old Server Movie",
                            "source_type": "library",
                            "position_seconds": 320.0,
                            "duration_seconds": 1800.0,
                            "watched": False,
                            "updated_at": "2026-12-27T10:00:00Z",
                        },
                        {
                            "item_id": "still-here",
                            "title": "Present Movie",
                            "source_type": "library",
                            "position_seconds": 120.0,
                            "duration_seconds": 1200.0,
                            "watched": False,
                            "updated_at": "2026-12-27T11:00:00Z",
                        },
                    ],
                },
            )
        )

        app = create_app(settings=cfg, db=self.repo, testing=True)
        with TestClient(app) as client:
            cw = client.get(
                "/api/client/continue-watching",
                headers={"X-Client-Id": "admin-browser-9999"},
            ).json()
            self.assertEqual([i["item_id"] for i in cw["items"]], ["still-here"])

            # Verify stale entry was persisted out of the profile
            saved_prof = asyncio.run(self.repo.get_setting("client_profile:admin-browser-9999"))
            self.assertEqual([i["item_id"] for i in saved_prof["continue_watching"]], ["still-here"])

    def test_vault_drive_videos_auto_restore_to_new_server_on_server_change(self):
        from backend.routes.media_routes.catalog_maintenance import (
            SERVER_INSTANCE_SETTING_KEY,
            VAULT_RESTORE_SETTING_KEY,
            restore_vault_drive_videos_on_server_change,
        )
        from backend.redis_queue import TransferJobBroker
        from tests.fixtures import MockStorageProvider

        cfg = Settings(
            _env_file=None,
            STORAGE_DIR=str(self.storage),
            DISABLE_AUTH=True,
            RESERVED_DISK_RATIO=0.0,
            MIN_FREE_DISK_BYTES=0,
        )
        asyncio.run(
            self.repo.save_setting(
                SERVER_INSTANCE_SETTING_KEY,
                {"instance_id": "old-vps-1111", "registered_at": "2026-12-01T00:00:00Z"},
            )
        )
        # 1. Vault video previously backed up to Google Drive (missing on new server SSD)
        asyncio.run(
            self.repo.create_video(
                {
                    "video_id": "vault-drive-1",
                    "title": "Private Vault Backup.mp4",
                    "source": "GDRIVE",
                    "drive_file_id": "gdrive-vault-file-1",
                    "status": "REMOTE_ONLY",
                    "local_path": None,
                    "is_hidden": True,
                    "owner_username": "admin",
                    "file_size_bytes": 128,
                }
            )
        )
        # 2. Normal (non-Vault) Drive video must NOT be auto-downloaded by Vault restore
        asyncio.run(
            self.repo.create_video(
                {
                    "video_id": "public-drive-1",
                    "title": "Public Cloud Film.mp4",
                    "source": "GDRIVE",
                    "drive_file_id": "gdrive-pub-file-1",
                    "status": "REMOTE_ONLY",
                    "local_path": None,
                    "is_hidden": False,
                    "owner_username": "admin",
                    "file_size_bytes": 128,
                }
            )
        )

        mock_provider = MockStorageProvider({"gdrive-vault-file-1": b"VAULT_RESTORED_BYTES" * 8})

        async def _run():
            transfers: dict = {}
            broker = TransferJobBroker(redis_url="", transfers_mirror=transfers)
            with patch("backend.routes.media._extract_and_save_metadata", new=AsyncMock(return_value={})):
                res = await restore_vault_drive_videos_on_server_change(
                    self.repo,
                    cfg,
                    broker=broker,
                    transfers=transfers,
                    server_changed=True,
                    instance_id="new-vps-2222",
                    previous_instance_id="old-vps-1111",
                    drive_provider_override=mock_provider,
                )
                self.assertEqual(res["queued"], 1)
                self.assertFalse(res["pending"])
                self.assertIn("vault-drive-1", transfers)
                self.assertTrue(transfers["vault-drive-1"]["is_hidden"])
                self.assertNotIn("public-drive-1", transfers)
                # Let bounded restore task complete
                await asyncio.sleep(0.25)

            v_vault = await self.repo.get_by_id("vault-drive-1")
            self.assertEqual(v_vault["status"], "LOCAL_READY")
            self.assertTrue(Path(v_vault["local_path"]).is_file())
            self.assertEqual(Path(v_vault["local_path"]).read_bytes(), b"VAULT_RESTORED_BYTES" * 8)

            v_pub = await self.repo.get_by_id("public-drive-1")
            self.assertEqual(v_pub["status"], "REMOTE_ONLY")

            state = await self.repo.get_setting(VAULT_RESTORE_SETTING_KEY)
            self.assertEqual(state["pending_instance_id"], "")
            fp = await self.repo.get_setting(SERVER_INSTANCE_SETTING_KEY)
            self.assertEqual(fp["instance_id"], "new-vps-2222")

        asyncio.run(_run())

    def test_vault_drive_upload_folders_into_vault_and_subtitlevault(self):
        from backend.redis_queue import TransferJobBroker
        from backend.subtitle_queue import upsert_subtitle_track
        from backend.transfer_jobs import run_upload_drive_job

        videos_dir = self.storage / "videos"
        videos_dir.mkdir(parents=True, exist_ok=True)
        vid_file = videos_dir / "vault-clip-1.mp4"
        vid_file.write_bytes(b"VAULT_VIDEO_PAYLOAD")

        sub_dir = self.storage / "subtitles" / "vault"
        sub_dir.mkdir(parents=True, exist_ok=True)
        vtt_file = sub_dir / "tr_vault_1.vtt"
        vtt_file.write_text("WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nSecret line\n", encoding="utf-8")

        asyncio.run(
            self.repo.create_video(
                {
                    "video_id": "vault-clip-1",
                    "title": "Secret Clip.mp4",
                    "source": "LOCAL",
                    "status": "LOCAL_READY",
                    "local_path": str(vid_file),
                    "is_hidden": True,
                    "owner_username": "admin",
                }
            )
        )
        asyncio.run(
            upsert_subtitle_track(
                self.repo,
                {
                    "track_id": "tr_vault_1",
                    "source_type": "vault",
                    "source_id": "vault-clip-1",
                    "owner_username": "admin",
                    "title": "Secret Clip.mp4",
                    "language": "en",
                    "task": "transcribe",
                    "label": "English",
                    "vtt_path": str(vtt_file),
                    "srt_path": "",
                    "created_at": "2026-12-27T00:00:00Z",
                },
            )
        )

        created_folders: list[str] = []
        uploaded_calls: list[tuple[str, str]] = []

        class _FakeDriveProvider:
            async def find_or_create_folder(self, name: str, parent_id=None) -> str:
                created_folders.append(name)
                return f"folder-id-{name}"

            async def upload_file(self, src_path, filename=None, folder_id=None, **kwargs):
                uploaded_calls.append((str(filename), str(folder_id)))
                return {"id": f"file-id-{len(uploaded_calls)}"}

        cfg = Settings(_env_file=None, STORAGE_DIR=str(self.storage), DISABLE_AUTH=True)
        broker = TransferJobBroker(redis_url="", transfers_mirror={})
        payload = {
            "video_id": "vault-clip-1",
            "transfer_id": "gdrive-up-vault-clip-1",
            "owner_username": "admin",
            "is_hidden": True,
            "local_path": str(vid_file),
            "file_size_bytes": vid_file.stat().st_size,
            "upload_name": "Secret Clip.mp4",
            "folder_id": None,
            "auto_folder_name": "Vault",
            "delete_local": False,
            "title": "Secret Clip.mp4",
        }
        asyncio.run(run_upload_drive_job(self.repo, cfg, broker, payload, provider_override=_FakeDriveProvider()))

        self.assertEqual(created_folders, ["Vault", "SubtitleVault"])
        self.assertEqual(uploaded_calls[0], ("Secret Clip.mp4", "folder-id-Vault"))
        self.assertEqual(uploaded_calls[1], ("Secret Clip.en.vtt", "folder-id-SubtitleVault"))

    def test_subtitles_persist_in_db_and_rehydrate_onto_new_server_disk(self):
        from backend.subtitle_queue import get_subtitled_source_ids, upsert_subtitle_track

        cfg = Settings(_env_file=None, STORAGE_DIR=str(self.storage), DISABLE_AUTH=True)
        sub_dir = self.storage / "subtitles" / "vault"
        sub_dir.mkdir(parents=True, exist_ok=True)
        vtt_file = sub_dir / "tr_persist_1.vtt"
        vtt_text = "WEBVTT\n\n00:00:02.000 --> 00:00:05.000\nSurvives server migration\n"
        vtt_file.write_text(vtt_text, encoding="utf-8")

        asyncio.run(
            upsert_subtitle_track(
                self.repo,
                {
                    "track_id": "tr_persist_1",
                    "source_type": "vault",
                    "source_id": "vid-survive-1",
                    "owner_username": "admin",
                    "title": "Survive.mp4",
                    "language": "en",
                    "task": "transcribe",
                    "label": "English",
                    "vtt_path": str(vtt_file),
                    "srt_path": "",
                    "created_at": "2026-12-27T00:00:00Z",
                },
            )
        )

        # Simulate moving to a new server where local disk subtitle file is gone
        vtt_file.unlink()
        self.assertFalse(vtt_file.exists())

        # Still counted as subtitled via MongoDB vtt_content
        sids = asyncio.run(get_subtitled_source_ids(self.repo, source_types=["vault"], is_admin=True))
        self.assertIn("vid-survive-1", sids)

        app = create_app(settings=cfg, db=self.repo, testing=True)
        with TestClient(app) as client:
            listed = client.get("/api/subtitles/vault/vid-survive-1").json()
            self.assertEqual(len(listed["tracks"]), 1)
            self.assertNotIn("vtt_content", listed["tracks"][0])
            self.assertTrue(vtt_file.is_file(), "VTT file should be auto-rehydrated onto disk")

            vtt_resp = client.get(listed["tracks"][0]["vtt_url"])
            self.assertEqual(vtt_resp.status_code, 200)
            self.assertIn("Survives server migration", vtt_resp.text)

    def test_wireguard_config_encrypted_in_db_and_restored_on_new_server(self):
        from backend.routes.discover_routes.wireguard import (
            WIREGUARD_BACKUP_SETTING_KEY,
            restore_wireguard_config_from_db,
        )

        wg_dir_1 = self.root / "wg_vps1"
        wg_dir_2 = self.root / "wg_vps2"
        secret_key = "wireguard-test-jwt-secret-key-at-least-32-chars"
        cfg1 = Settings(
            _env_file=None,
            STORAGE_DIR=str(self.storage),
            GLUETUN_WIREGUARD_DIR=str(wg_dir_1),
            JWT_SECRET_KEY=secret_key,
            DISABLE_AUTH=True,
        )
        cfg2 = Settings(
            _env_file=None,
            STORAGE_DIR=str(self.root / "storage_vps2"),
            GLUETUN_WIREGUARD_DIR=str(wg_dir_2),
            JWT_SECRET_KEY=secret_key,
            DISABLE_AUTH=True,
        )
        sample_wg = (
            "[Interface]\n"
            "PrivateKey = AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=\n"
            "Address = 10.64.0.2/32\n"
            "[Peer]\n"
            "PublicKey = BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=\n"
            "Endpoint = 198.51.100.20:51820\n"
            "AllowedIPs = 0.0.0.0/0\n"
        )
        app = create_app(settings=cfg1, db=self.repo, testing=True)
        with TestClient(app) as client:
            with patch("backend.routes.discover_routes.wireguard._reload_gluetun_vpn", new=AsyncMock(return_value=True)):
                up = client.post(
                    "/api/vpn/wireguard",
                    files={"file": ("proton-nl.conf", sample_wg.encode("utf-8"), "text/plain")},
                )
            self.assertEqual(up.status_code, 200, up.text)

        backup_doc = asyncio.run(self.repo.get_setting(WIREGUARD_BACKUP_SETTING_KEY))
        self.assertIsNotNone(backup_doc)
        self.assertNotIn("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=", str(backup_doc["encrypted_conf"]))

        # Restore onto brand-new VPS wireguard directory
        restored = asyncio.run(restore_wireguard_config_from_db(self.repo, cfg2))
        self.assertTrue(restored)
        restored_conf = (wg_dir_2 / "wg0.conf").read_text(encoding="utf-8")
        self.assertIn("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=", restored_conf)
        self.assertIn("198.51.100.20:51820", restored_conf)

        # Existing disk wg0.conf on a server whose DB doesn't have a backup yet auto-syncs into DB
        repo_fresh = InMemoryMediaRepository()
        backed = asyncio.run(restore_wireguard_config_from_db(repo_fresh, cfg2))
        self.assertFalse(backed)
        synced_doc = asyncio.run(repo_fresh.get_setting(WIREGUARD_BACKUP_SETTING_KEY))
        self.assertIsNotNone(synced_doc)
        self.assertTrue(str(synced_doc.get("encrypted_conf") or "").startswith(("fernet:", "s256:")))

    def test_subtitle_generate_with_undecryptable_colab_profile_returns_400_not_500(self):
        from backend.colab_ai_accounts import _PROFILE_SETTING_PREFIX, _STATE_SETTING_KEY

        cfg = Settings(_env_file=None, STORAGE_DIR=str(self.storage), DISABLE_AUTH=True)
        videos_dir = self.storage / "videos"
        videos_dir.mkdir(parents=True, exist_ok=True)
        vid_file = videos_dir / "vid-sub-err.mp4"
        vid_file.write_bytes(b"FAKE_MP4")
        asyncio.run(
            self.repo.create_video(
                {
                    "video_id": "vid-sub-err",
                    "title": "Sample.mp4",
                    "source": "LOCAL",
                    "status": "LOCAL_READY",
                    "local_path": str(vid_file),
                    "owner_username": "admin",
                }
            )
        )
        # Seed a Colab AI account whose encrypted blob was created with an old/different JWT key
        asyncio.run(
            self.repo.save_setting(
                _STATE_SETTING_KEY,
                {
                    "active_account_id": "ai_stale_key",
                    "accounts": [
                        {
                            "account_id": "ai_stale_key",
                            "email": "stale@example.com",
                        }
                    ],
                },
            )
        )
        asyncio.run(
            self.repo.save_setting(
                f"{_PROFILE_SETTING_PREFIX}ai_stale_key",
                {"blob": "fernet:gAAAAAB_invalid_token_from_old_server_key"},
            )
        )
        app = create_app(settings=cfg, db=self.repo, testing=True)
        with patch("backend.colab_ai_accounts.get_colab_profiles_root", return_value=self.storage / "colab_profiles"):
            with TestClient(app) as client:
                res = client.post(
                    "/api/subtitles/generate",
                    json={"source_type": "local", "source_id": "vid-sub-err", "title": "Sample.mp4"},
                )
                self.assertEqual(res.status_code, 400, res.text)
                self.assertIn("reconnect", res.json()["detail"].lower())

    def test_subtitle_force_regenerate_and_track_replacement(self):
        from backend.subtitle_queue import list_tracks_for_source, upsert_subtitle_track

        cfg = Settings(_env_file=None, STORAGE_DIR=str(self.storage), DISABLE_AUTH=True)
        videos_dir = self.storage / "videos"
        videos_dir.mkdir(parents=True, exist_ok=True)
        vid_file = videos_dir / "vid-regen-1.mp4"
        vid_file.write_bytes(b"FAKE_MP4")
        asyncio.run(
            self.repo.create_video(
                {
                    "video_id": "vid-regen-1",
                    "title": "RegenClip.mp4",
                    "source": "LOCAL",
                    "status": "LOCAL_READY",
                    "is_hidden": True,
                    "local_path": str(vid_file),
                    "owner_username": "admin",
                }
            )
        )
        sub_dir = self.storage / "subtitles" / "vault"
        sub_dir.mkdir(parents=True, exist_ok=True)
        old_vtt = sub_dir / "tr_old.vtt"
        old_vtt.write_text("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nOld line\n", encoding="utf-8")
        asyncio.run(
            upsert_subtitle_track(
                self.repo,
                {
                    "track_id": "tr_old",
                    "owner_username": "admin",
                    "source_type": "vault",
                    "source_id": "vid-regen-1",
                    "language": "en",
                    "task": "transcribe",
                    "label": "English",
                    "vtt_path": str(old_vtt),
                    "srt_path": str(sub_dir / "tr_old.srt"),
                    "cue_count": 1,
                },
            )
        )

        app = create_app(settings=cfg, db=self.repo, testing=True)
        fake_job = {"job_id": "sub-regen-99", "status": "QUEUED", "stage": "Queued", "percentage": 0.0}
        with patch(
            "backend.routes.subtitles.subtitle_queue_manager.enqueue_job",
            new=AsyncMock(return_value=fake_job),
        ) as mock_enqueue, patch(
            "backend.routes.subtitles.subtitle_queue_manager.list_jobs_for_source",
            return_value=[],
        ):
            with TestClient(app) as client:
                # Without force, returns already_exists
                r1 = client.post(
                    "/api/subtitles/generate",
                    json={"source_type": "vault", "source_id": "vid-regen-1", "force": False},
                )
                self.assertEqual(r1.status_code, 200)
                self.assertTrue(r1.json()["already_exists"])
                mock_enqueue.assert_not_awaited()

                # With force=True, queues regeneration even though subtitles already exist
                r2 = client.post(
                    "/api/subtitles/generate",
                    json={"source_type": "vault", "source_id": "vid-regen-1", "force": True},
                )
                self.assertEqual(r2.status_code, 200)
                self.assertFalse(r2.json()["already_exists"])
                self.assertEqual(r2.json()["job"]["job_id"], "sub-regen-99")
                mock_enqueue.assert_awaited_once()

        # Upserting regenerated track cleanly replaces old track even if detected language differs
        new_vtt = sub_dir / "tr_new.vtt"
        new_vtt.write_text("WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nFresh regenerated line\n", encoding="utf-8")
        asyncio.run(
            upsert_subtitle_track(
                self.repo,
                {
                    "track_id": "tr_new",
                    "owner_username": "admin",
                    "source_type": "vault",
                    "source_id": "vid-regen-1",
                    "language": "ja",
                    "task": "transcribe",
                    "label": "Japanese",
                    "vtt_path": str(new_vtt),
                    "srt_path": str(sub_dir / "tr_new.srt"),
                    "cue_count": 1,
                },
            )
        )
        tracks_after = asyncio.run(list_tracks_for_source(self.repo, source_type="vault", source_id="vid-regen-1", is_admin=True))
        self.assertEqual([t["track_id"] for t in tracks_after], ["tr_new"])
        self.assertFalse(old_vtt.exists())

    def test_drive_delete_detaches_local_video_and_upload_verifies_live(self):
        from backend.routes.sync_routes.files import _detach_deleted_drive_files_from_catalog

        cfg = Settings(_env_file=None, STORAGE_DIR=str(self.storage), DISABLE_AUTH=True)
        videos_dir = self.storage / "videos"
        videos_dir.mkdir(parents=True, exist_ok=True)
        vid_file = videos_dir / "vid-drive-live.mp4"
        vid_file.write_bytes(b"FAKE_MP4_DATA")

        asyncio.run(
            self.repo.create_video(
                {
                    "video_id": "vid-drive-live",
                    "title": "DriveLiveClip.mp4",
                    "source": "GDRIVE",
                    "drive_file_id": "gd_deleted_999",
                    "drive_account_id": "primary",
                    "status": "LOCAL_READY",
                    "is_hidden": True,
                    "local_path": str(vid_file),
                    "owner_username": "admin",
                }
            )
        )

        # 1) Deleting from Drive inside Lumio immediately resets local video back to source='LOCAL'
        detached = asyncio.run(_detach_deleted_drive_files_from_catalog(self.repo, "admin", ["gd_deleted_999"]))
        self.assertEqual(detached, 1)
        after_detach = asyncio.run(self.repo.get_by_id("vid-drive-live"))
        self.assertEqual(after_detach["source"], "LOCAL")
        self.assertIsNone(after_detach.get("drive_file_id"))

        # 2) If deleted externally on Google Drive (stale drive_file_id in DB), upload-drive verifies LIVE:
        #    when Drive says alive=False, clears stale link and starts uploading; when alive=True, returns already_on_drive.
        asyncio.run(
            self.repo.update_video(
                "vid-drive-live",
                {"source": "GDRIVE", "drive_file_id": "gd_external_gone"},
            )
        )

        class _FakeProvider:
            async def upload_file(self, *args, **kwargs):
                return {"id": "gd_fresh_123"}

        app = create_app(settings=cfg, db=self.repo, testing=True)
        with patch(
            "backend.routes.media_routes.uploads._get_cloud_provider",
            new=AsyncMock(return_value=_FakeProvider()),
        ), patch(
            "backend.routes.media_routes.uploads.run_upload_drive_job",
            new=AsyncMock(return_value=None),
        ), patch(
            "backend.drive_manager.check_drive_file_alive",
            new=AsyncMock(return_value=True),
        ):
            with TestClient(app) as client:
                r_alive = client.post("/api/media/vid-drive-live/upload-drive", json={})
                self.assertEqual(r_alive.status_code, 200, r_alive.text)
                self.assertTrue(r_alive.json().get("already_on_drive"))

        with patch(
            "backend.routes.media_routes.uploads._get_cloud_provider",
            new=AsyncMock(return_value=_FakeProvider()),
        ), patch(
            "backend.routes.media_routes.uploads.run_upload_drive_job",
            new=AsyncMock(return_value=None),
        ), patch(
            "backend.drive_manager.check_drive_file_alive",
            new=AsyncMock(return_value=False),
        ):
            with TestClient(app) as client:
                r_gone = client.post("/api/media/vid-drive-live/upload-drive", json={})
                self.assertEqual(r_gone.status_code, 200, r_gone.text)
                self.assertEqual(r_gone.json().get("status"), "uploading")
                self.assertFalse(bool(r_gone.json().get("already_on_drive")))
                doc_now = asyncio.run(self.repo.get_by_id("vid-drive-live"))
                self.assertEqual(doc_now["source"], "LOCAL")
                self.assertIsNone(doc_now.get("drive_file_id"))

    def test_drive_stream_cache_invalidate_and_subtitle_backup_does_not_overwrite_regenerated(self):
        from backend.drive_stream_cache import DriveStreamAccelerator
        from backend.subtitle_queue import backup_vault_subtitle_to_drive, list_tracks_for_source, upsert_subtitle_track

        accel = DriveStreamAccelerator()
        fake_prov = object()
        pkey = accel._provider_key(fake_prov)
        accel._meta_cache[(pkey, "gd_del_1")] = (9999999999.0, {"name": "Old.mp4"})
        accel._store_block(pkey, "gd_del_1", 0, b"12345")
        accel.invalidate_file("gd_del_1")
        self.assertEqual(len(accel._meta_cache), 0)
        self.assertEqual(len(accel._blocks), 0)
        self.assertEqual(accel._cache_bytes, 0)

        # Ensure finishing a Vault subtitle backup updates drive_vtt_file_id in-place without wiping regenerated track
        sub_dir = self.storage / "subtitles" / "vault"
        sub_dir.mkdir(parents=True, exist_ok=True)
        vtt_old = sub_dir / "tr_old_b.vtt"
        vtt_new = sub_dir / "tr_new_b.vtt"
        vtt_old.write_text("WEBVTT\n\n00:00:00.500 --> 00:00:01.000\nOld\n", encoding="utf-8")
        vtt_new.write_text("WEBVTT\n\n00:00:00.500 --> 00:00:01.000\nNew\n", encoding="utf-8")
        old_doc = {
            "track_id": "tr_old_b",
            "owner_username": "admin",
            "source_type": "vault",
            "source_id": "vid-race-1",
            "language": "en",
            "task": "transcribe",
            "label": "English",
            "vtt_path": str(vtt_old),
            "srt_path": str(sub_dir / "tr_old_b.srt"),
            "cue_count": 1,
        }
        new_doc = {
            "track_id": "tr_new_b",
            "owner_username": "admin",
            "source_type": "vault",
            "source_id": "vid-race-1",
            "language": "en",
            "task": "transcribe",
            "label": "English",
            "vtt_path": str(vtt_new),
            "srt_path": str(sub_dir / "tr_new_b.srt"),
            "cue_count": 1,
        }
        asyncio.run(upsert_subtitle_track(self.repo, new_doc))

        class _SubDriveProv:
            async def find_or_create_folder(self, name):
                return "fld_sub_vault"

            async def upload_file(self, *args, **kwargs):
                return {"id": "gd_vtt_old_99"}

            async def close(self):
                pass

        with patch("backend.transfer_jobs.build_cloud_provider", new=AsyncMock(return_value=_SubDriveProv())):
            asyncio.run(backup_vault_subtitle_to_drive(self.repo, old_doc))

        # Regenerated track `tr_new_b` MUST still be intact and untouched!
        tracks = asyncio.run(list_tracks_for_source(self.repo, source_type="vault", source_id="vid-race-1", is_admin=True))
        self.assertEqual([t["track_id"] for t in tracks], ["tr_new_b"])
        self.assertTrue(vtt_new.exists())

    def test_admin_reset_playback_analytics_clears_history_and_blocks_non_admin(self):
        from backend.analytics import playback_analytics
        from backend.auth import hash_password, rate_limiter

        playback_analytics.clear()
        cfg = Settings(
            _env_file=None,
            STORAGE_DIR=str(self.storage),
            DISABLE_AUTH=False,
            RESERVED_DISK_RATIO=0.0,
            MIN_FREE_DISK_BYTES=0,
        )
        asyncio.run(
            self.repo.save_user(
                {
                    "username": "admin",
                    "password_hash": hash_password("AdminPass123!"),
                    "role": "admin",
                    "created_at": "2026-12-28T00:00:00Z",
                }
            )
        )
        asyncio.run(
            self.repo.save_user(
                {
                    "username": "viewer1",
                    "password_hash": hash_password("ViewerPass123!"),
                    "role": "viewer",
                    "created_at": "2026-12-28T00:00:00Z",
                }
            )
        )
        rate_limiter.reset("testclient")
        rate_limiter.reset("127.0.0.1")

        app = create_app(settings=cfg, db=self.repo, testing=True)
        with TestClient(app) as client:
            admin_tok = client.post(
                "/api/auth/token",
                json={"username": "admin", "password": "AdminPass123!"},
            ).json()["access_token"]
            viewer_tok = client.post(
                "/api/auth/token",
                json={"username": "viewer1", "password": "ViewerPass123!"},
            ).json()["access_token"]
            admin_h = {"Authorization": f"Bearer {admin_tok}"}
            viewer_h = {"Authorization": f"Bearer {viewer_tok}"}

            # Viewer logs a playback event
            rec = client.post(
                "/api/media/telemetry/playback",
                json={"video_id": "v1", "startup_ms": 950, "rebuffer_count": 2, "platform": "android"},
                headers=viewer_h,
            )
            self.assertEqual(rec.status_code, 200)
            before = client.get("/api/media/admin/analytics?days=7", headers=admin_h).json()
            self.assertGreaterEqual(before["total_plays"], 1)
            self.assertGreaterEqual(before["total_rebuffers"], 2)

            # Non-admin cannot reset analytics
            self.assertEqual(client.delete("/api/media/admin/analytics", headers=viewer_h).status_code, 403)

            # Admin resets analytics -> counts drop cleanly to 0
            cleared = client.delete("/api/media/admin/analytics", headers=admin_h)
            self.assertEqual(cleared.status_code, 200)
            self.assertTrue(cleared.json()["cleared"])
            self.assertGreaterEqual(cleared.json()["deleted_count"], 1)

            after = client.get("/api/media/admin/analytics?days=7", headers=admin_h).json()
            self.assertEqual(after["total_plays"], 0)
            self.assertEqual(after["total_rebuffers"], 0)
            self.assertEqual(after["total_errors"], 0)

    def test_storage_auto_evict_guard_only_evicts_non_vault_drive_backed_copies(self):
        from collections import namedtuple
        from backend.routes.health_storage import (
            evict_oldest_drive_backed_local_files,
            get_storage_evict_status,
            save_storage_evict_policy,
        )

        videos_dir = self.storage / "videos"
        videos_dir.mkdir(parents=True, exist_ok=True)
        cfg = Settings(_env_file=None, STORAGE_DIR=str(self.storage), DISABLE_AUTH=True)

        drive_pub_file = videos_dir / "drive_pub.mp4"
        drive_pub_file.write_bytes(b"DRIVE_PUBLIC_BYTES" * 2048)

        vault_drive_file = videos_dir / "vault_secret.mp4"
        vault_drive_file.write_bytes(b"VAULT_SECRET_BYTES" * 1024)

        local_only_file = videos_dir / "local_unbacked.mp4"
        local_only_file.write_bytes(b"LOCAL_ONLY_BYTES" * 1024)

        asyncio.run(
            self.repo.create_video(
                {
                    "video_id": "v-drive-pub",
                    "title": "Public Drive Movie",
                    "source": "GDRIVE",
                    "drive_file_id": "gd_pub_1",
                    "local_path": str(drive_pub_file),
                    "file_size_bytes": drive_pub_file.stat().st_size,
                    "status": "LOCAL_READY",
                    "is_hidden": False,
                    "created_at": "2026-12-01T00:00:00Z",
                }
            )
        )
        asyncio.run(
            self.repo.create_video(
                {
                    "video_id": "v-vault-drive",
                    "title": "Vault Drive Video",
                    "source": "GDRIVE",
                    "drive_file_id": "gd_vault_1",
                    "local_path": str(vault_drive_file),
                    "file_size_bytes": vault_drive_file.stat().st_size,
                    "status": "LOCAL_READY",
                    "is_hidden": True,
                    "created_at": "2026-11-01T00:00:00Z",
                }
            )
        )
        asyncio.run(
            self.repo.create_video(
                {
                    "video_id": "v-local-unbacked",
                    "title": "Local Unbacked Video",
                    "source": "UPLOAD",
                    "drive_file_id": None,
                    "local_path": str(local_only_file),
                    "file_size_bytes": local_only_file.stat().st_size,
                    "status": "LOCAL_READY",
                    "is_hidden": False,
                    "created_at": "2026-10-01T00:00:00Z",
                }
            )
        )

        # Disabled by default -> automatic run does nothing even at 90% disk usage
        Usage = namedtuple("usage", ["total", "used", "free"])
        high_usage = Usage(total=100 * 1024 * 1024, used=90 * 1024 * 1024, free=10 * 1024 * 1024)
        with patch("backend.routes.health_storage.shutil.disk_usage", return_value=high_usage):
            status_before = asyncio.run(get_storage_evict_status(self.repo, cfg))
            self.assertFalse(status_before["enabled"])
            self.assertEqual(status_before["eligible_count"], 1)

            res_disabled = asyncio.run(evict_oldest_drive_backed_local_files(self.repo, cfg, force=False))
            self.assertFalse(res_disabled["triggered"])
            self.assertTrue(drive_pub_file.exists())

            # Enable guard -> evicts ONLY non-Vault Drive-backed copy; Vault & unbacked stay intact!
            asyncio.run(save_storage_evict_policy(self.repo, enabled=True, threshold_pct=85))
            res_enabled = asyncio.run(evict_oldest_drive_backed_local_files(self.repo, cfg, force=False))
            self.assertTrue(res_enabled["triggered"])
            self.assertEqual(res_enabled["evicted_count"], 1)
            self.assertEqual(res_enabled["evicted_video_ids"], ["v-drive-pub"])
            self.assertFalse(drive_pub_file.exists())
            self.assertTrue(vault_drive_file.exists(), "Vault items must NEVER be auto-evicted")
            self.assertTrue(local_only_file.exists(), "Unbacked local files must NEVER be auto-evicted")

        evicted_doc = asyncio.run(self.repo.get_by_id("v-drive-pub"))
        self.assertEqual(evicted_doc["status"], "REMOTE_ONLY")
        self.assertIsNone(evicted_doc["local_path"])

    def test_projected_video_queries_quota_cache_and_auth_stores_split(self):
        import backend.auth as auth_mod
        import backend.auth_stores as stores_mod
        from backend.routes.health_storage import invalidate_storage_cache
        from backend.routes.media_routes.cache_helpers import compute_user_storage_quotas

        # 1. auth.py cleanly re-exports stores from auth_stores.py and removed dead validate_ws_token
        self.assertIs(auth_mod.rate_limiter, stores_mod.rate_limiter)
        self.assertIs(auth_mod.refresh_token_store, stores_mod.refresh_token_store)
        self.assertIs(auth_mod.device_session_store, stores_mod.device_session_store)
        self.assertIs(auth_mod.web_code_store, stores_mod.web_code_store)
        self.assertFalse(hasattr(auth_mod, "validate_ws_token"))

        # 2. list_videos_projected returns ONLY requested fields (omits heavy synopsis/tracks)
        videos_dir = self.storage / "videos"
        videos_dir.mkdir(parents=True, exist_ok=True)
        f1 = videos_dir / "proj1.mp4"
        f1.write_bytes(b"1234567890" * 100)
        asyncio.run(
            self.repo.create_video(
                {
                    "video_id": "v-proj-1",
                    "title": "Projected Film",
                    "owner_username": "alice",
                    "local_path": str(f1),
                    "file_size_bytes": 1000,
                    "status": "LOCAL_READY",
                    "overview": "Very long plot summary that should not be projected.",
                    "audio_tracks": [{"index": 0, "language": "en"}],
                }
            )
        )
        projected = asyncio.run(self.repo.list_videos_projected(("video_id", "owner_username", "status")))
        self.assertEqual(len(projected), 1)
        self.assertEqual(set(projected[0].keys()), {"video_id", "owner_username", "status"})
        self.assertNotIn("overview", projected[0])

        # 3. Quota cache returns cached value and clears cleanly on invalidate_storage_cache()
        cfg = Settings(_env_file=None, STORAGE_DIR=str(self.storage), DISABLE_AUTH=True)
        invalidate_storage_cache()
        q1 = asyncio.run(compute_user_storage_quotas(self.repo, cfg, username="alice"))
        self.assertEqual(q1[0]["total_bytes"], 1000)

        asyncio.run(self.repo.update_video("v-proj-1", {"file_size_bytes": 2500}))
        invalidate_storage_cache()
        q2 = asyncio.run(compute_user_storage_quotas(self.repo, cfg, username="alice"))
        self.assertEqual(q2[0]["total_bytes"], 2500)

    def test_mobile_refresh_token_rotation_web_cookie_isolation_and_device_revocation(self):
        from backend.auth import hash_password, rate_limiter

        cfg = Settings(
            _env_file=None,
            STORAGE_DIR=str(self.storage),
            DISABLE_AUTH=False,
            RESERVED_DISK_RATIO=0.0,
            MIN_FREE_DISK_BYTES=0,
        )
        asyncio.run(
            self.repo.save_user(
                {
                    "username": "mobileuser",
                    "password_hash": hash_password("MobilePass123!"),
                    "role": "member",
                    "created_at": "2026-12-28T00:00:00Z",
                }
            )
        )
        rate_limiter.reset("testclient")
        rate_limiter.reset("127.0.0.1")

        app = create_app(settings=cfg, db=self.repo, testing=True)
        with TestClient(app) as client:
            # 1. Web login (no X-Auth-Token-Mode: mobile) MUST NOT expose refresh_token in JSON
            web_login = client.post(
                "/api/auth/token",
                json={"username": "mobileuser", "password": "MobilePass123!"},
            )
            self.assertEqual(web_login.status_code, 200)
            self.assertNotIn("refresh_token", web_login.json())

            # 2. Mobile login (with X-Auth-Token-Mode: mobile) returns rotating refresh_token in JSON
            client.cookies.clear()
            mob_headers = {"X-Auth-Token-Mode": "mobile", "X-Client-Id": "mob-device-123456"}
            mob_login = client.post(
                "/api/auth/token",
                json={"username": "mobileuser", "password": "MobilePass123!"},
                headers=mob_headers,
            )
            self.assertEqual(mob_login.status_code, 200)
            mob_body = mob_login.json()
            rt1 = mob_body.get("refresh_token")
            self.assertTrue(isinstance(rt1, str) and len(rt1) > 20)

            # 3. Mobile refresh via JSON body (with zero cookies) rotates tokens cleanly
            client.cookies.clear()
            ref1 = client.post(
                "/api/auth/refresh",
                json={"refresh_token": rt1},
                headers=mob_headers,
            )
            self.assertEqual(ref1.status_code, 200, ref1.text)
            rt2 = ref1.json().get("refresh_token")
            at2 = ref1.json().get("access_token")
            self.assertTrue(rt2 and rt2 != rt1)
            self.assertTrue(at2)

            # 4. Replaying already-used refresh token rt1 fails with 401
            client.cookies.clear()
            replay = client.post(
                "/api/auth/refresh",
                json={"refresh_token": rt1},
                headers=mob_headers,
            )
            self.assertEqual(replay.status_code, 401)

            # 5. Logout with JSON refresh_token revokes session; subsequent refresh fails with 401
            client.cookies.clear()
            lo = client.post(
                "/api/auth/logout",
                json={"refresh_token": rt2},
                headers={"Authorization": f"Bearer {at2}", **mob_headers},
            )
            self.assertEqual(lo.status_code, 200)
            client.cookies.clear()
            after_lo = client.post(
                "/api/auth/refresh",
                json={"refresh_token": rt2},
                headers=mob_headers,
            )
            self.assertEqual(after_lo.status_code, 401)

    def test_roadmap_crud_comments_votes_rbac_and_spa_routes(self):
        from backend.auth import hash_password, rate_limiter

        cfg = Settings(
            _env_file=None,
            STORAGE_DIR=str(self.storage),
            DISABLE_AUTH=False,
            RESERVED_DISK_RATIO=0.0,
            MIN_FREE_DISK_BYTES=0,
        )
        for uname, role, pw in (
            ("admin", "admin", "AdminPass123!"),
            ("alice", "member", "AlicePass123!"),
            ("bob", "member", "BobPass123!"),
        ):
            asyncio.run(
                self.repo.save_user(
                    {
                        "username": uname,
                        "password_hash": hash_password(pw),
                        "role": role,
                        "created_at": "2026-12-29T00:00:00Z",
                    }
                )
            )
        rate_limiter.reset("testclient")
        rate_limiter.reset("127.0.0.1")

        app = create_app(settings=cfg, db=self.repo, testing=True)
        with TestClient(app) as client:
            # 1. /docs, /api-docs, /roadmap return 200 SPA without raw Swagger UI
            for p in ("/docs", "/api-docs", "/roadmap"):
                resp = client.get(p)
                self.assertEqual(resp.status_code, 200)
                self.assertNotIn("swagger-ui", resp.text.lower())

            admin_tok = client.post("/api/auth/token", json={"username": "admin", "password": "AdminPass123!"}).json()["access_token"]
            alice_tok = client.post("/api/auth/token", json={"username": "alice", "password": "AlicePass123!"}).json()["access_token"]
            bob_tok = client.post("/api/auth/token", json={"username": "bob", "password": "BobPass123!"}).json()["access_token"]
            admin_h = {"Authorization": f"Bearer {admin_tok}"}
            alice_h = {"Authorization": f"Bearer {alice_tok}"}
            bob_h = {"Authorization": f"Bearer {bob_tok}"}

            # 2. Non-admin cannot create or modify roadmap items (403)
            self.assertEqual(
                client.post(
                    "/api/roadmap/items",
                    json={"title": "Unauthorized Feature", "quarter": "Q2", "month": 4},
                    headers=alice_h,
                ).status_code,
                403,
            )
            self.assertEqual(
                client.patch("/api/roadmap/items/rm-q1-m1-02", json={"status": "shipped"}, headers=alice_h).status_code,
                403,
            )

            # 3. Admin creates custom item and updates a seeded item's status
            created = client.post(
                "/api/roadmap/items",
                json={
                    "title": "Custom Dolby Vision Tone Mapper",
                    "quarter": "Q2",
                    "month": 5,
                    "track": "Streaming & Playback",
                    "type": "upgrade",
                    "priority": "P0",
                    "status": "in_progress",
                    "summary": "Custom planned item",
                    "deliverables": ["Filter pipeline", "UI toggle"],
                },
                headers=admin_h,
            )
            self.assertEqual(created.status_code, 200, created.text)
            custom_id = created.json()["item"]["id"]

            ov = client.patch("/api/roadmap/items/rm-q1-m1-02", json={"status": "in_progress"}, headers=admin_h)
            self.assertEqual(ov.status_code, 200)

            # 4. Alice posts a tagged comment & upvotes; Bob cannot delete Alice's comment (403); Alice can
            c_res = client.post(
                f"/api/roadmap/items/{custom_id}/comments",
                json={"body": "Really excited for this!", "tag": "idea"},
                headers=alice_h,
            )
            self.assertEqual(c_res.status_code, 200, c_res.text)
            cid = c_res.json()["comment"]["comment_id"]

            v1 = client.post(f"/api/roadmap/items/{custom_id}/vote", headers=alice_h).json()
            self.assertEqual(v1["count"], 1)
            self.assertTrue(v1["voted"])

            state = client.get("/api/roadmap/state", headers=bob_h).json()
            self.assertEqual(len(state["custom_items"]), 1)
            self.assertEqual(state["overrides"]["rm-q1-m1-02"]["status"], "in_progress")
            self.assertEqual(state["votes"][custom_id]["count"], 1)
            self.assertFalse(state["votes"][custom_id]["voted"])
            self.assertEqual(state["total_comments"], 1)

            self.assertEqual(client.delete(f"/api/roadmap/comments/{cid}", headers=bob_h).status_code, 403)
            self.assertEqual(client.delete(f"/api/roadmap/comments/{cid}", headers=alice_h).status_code, 200)

            # 5. Admin deletes custom item cleanly
            self.assertEqual(client.delete(f"/api/roadmap/items/{custom_id}", headers=admin_h).status_code, 200)

    def test_drive_to_server_rejects_non_video_dedups_inflight_and_preserves_vault_isolation(self):
        """Drive import-to-server must reject non-media docs, block duplicate inflight downloads, and isolate Vault vs Library."""
        cfg = Settings(
            _env_file=None,
            STORAGE_DIR=str(self.storage),
            DISABLE_AUTH=True,
            RESERVED_DISK_RATIO=0.0,
            MIN_FREE_DISK_BYTES=0,
        )
        app = create_app(settings=cfg, db=self.repo, testing=True)
        enqueued_jobs = []

        class _CaptureBroker:
            use_redis = False

            def __init__(self, mirror):
                self._mirror = mirror

            async def get_transfer(self, tid):
                return self._mirror.get(tid)

            async def set_transfer(self, tid, data):
                self._mirror[tid] = dict(data)

            async def enqueue_job(self, job_type, payload, local_runner=None, force_local=False):
                enqueued_jobs.append((job_type, dict(payload)))

        async def _fake_provider(_req, _user, _acct):
            return object()

        async def _fake_details(_prov, fid):
            if fid == "doc-file":
                return {"id": fid, "name": "Notes", "mime_type": "application/vnd.google-apps.document", "is_folder": False, "is_workspace_doc": True, "size": 0}
            if fid == "pdf-file":
                return {"id": fid, "name": "Manual.pdf", "mime_type": "application/pdf", "is_folder": False, "is_workspace_doc": False, "size": 1024}
            return {"id": fid, "name": "Movie.mkv", "mime_type": "video/x-matroska", "is_folder": False, "is_workspace_doc": False, "size": 4096}

        with TestClient(app) as client:
            app.state.transfers = {}
            app.state.transfer_broker = _CaptureBroker(app.state.transfers)
            with patch("backend.routes.sync_routes.files._get_cached_account_provider", side_effect=_fake_provider), \
                 patch("backend.routes.sync_routes.files.get_drive_item_details", side_effect=_fake_details):
                # 1. Google Doc & PDF rejected with 400
                self.assertEqual(client.post("/api/sync/accounts/primary/files/doc-file/import-to-server", json={}).status_code, 400)
                self.assertEqual(client.post("/api/sync/accounts/primary/files/pdf-file/import-to-server", json={}).status_code, 400)

                # 2. First video import queues with source=GDRIVE and is_hidden=False in job payload
                r1 = client.post("/api/sync/accounts/primary/files/vid-file-1/import-to-server", json={"is_hidden": False})
                self.assertEqual(r1.status_code, 200, r1.text)
                self.assertEqual(len(enqueued_jobs), 1)
                self.assertFalse(enqueued_jobs[0][1]["is_hidden"])
                self.assertEqual(r1.json()["video"]["source"], "GDRIVE")

                # 3. Second identical import while DOWNLOADING returns already_downloading and does NOT enqueue a duplicate job
                r2 = client.post("/api/sync/accounts/primary/files/vid-file-1/import-to-server", json={"is_hidden": False})
                self.assertEqual(r2.status_code, 200, r2.text)
                self.assertEqual(r2.json()["status"], "already_downloading")
                self.assertEqual(len(enqueued_jobs), 1)

                # 4. Importing same Drive file into Vault creates a separate record with is_hidden=True without mutating Library entry
                r3 = client.post("/api/sync/accounts/primary/files/vid-file-1/import-to-server", json={"is_hidden": True})
                self.assertEqual(r3.status_code, 200, r3.text)
                self.assertEqual(len(enqueued_jobs), 2)
                self.assertTrue(enqueued_jobs[1][1]["is_hidden"])
                self.assertNotEqual(r1.json()["video"]["video_id"], r3.json()["video"]["video_id"])

    def test_server_to_drive_clears_stale_secondary_account_and_dedups_folder_and_upload_probe(self):
        """Uploading to primary must clear stale secondary drive_account_id; concurrent folder creation must not duplicate; chunk 401/503 probes offset."""
        from backend.providers.gdrive import GoogleDriveProvider, _FOLDER_CREATE_CACHE, _FOLDER_CREATE_LOCKS
        from backend.transfer_jobs import run_upload_drive_job
        import httpx

        # 1. Uploading to primary after secondary clears drive_account_id -> 'primary'
        cfg = Settings(_env_file=None, STORAGE_DIR=str(self.storage), DISABLE_AUTH=True)
        local_f = cfg.videos_dir / "v-sec-to-prim.mp4"
        local_f.write_bytes(b"DATA" * 64)
        asyncio.run(
            self.repo.create_video(
                {
                    "video_id": "v-sec-to-prim",
                    "title": "Switch Account Clip",
                    "source": "GDRIVE",
                    "drive_file_id": "old-sec-fid",
                    "drive_account_id": "acct_secondary_99",
                    "drive_account_email": "secondary@example.com",
                    "local_path": str(local_f),
                    "file_size_bytes": local_f.stat().st_size,
                    "status": "LOCAL_READY",
                    "owner_username": "admin",
                }
            )
        )

        class _MockPrimaryProvider:
            async def upload_file(self, src_path, filename=None, folder_id=None, progress_cb=None, status_cb=None, cancel_check=None):
                return {"id": "new-primary-fid", "name": filename}

        class _MemBroker:
            def __init__(self):
                self.t = {}

            async def get_transfer(self, tid):
                return self.t.get(tid)

            def schedule_publish(self, tid, data):
                self.t[tid] = dict(data)

        broker = _MemBroker()
        broker.t["gdrive-up-v-sec-to-prim"] = {"video_id": "gdrive-up-v-sec-to-prim", "status": "DOWNLOADING"}
        asyncio.run(
            run_upload_drive_job(
                self.repo,
                cfg,
                broker,
                {
                    "video_id": "v-sec-to-prim",
                    "transfer_id": "gdrive-up-v-sec-to-prim",
                    "owner_username": "admin",
                    "account_id": "",
                    "local_path": str(local_f),
                    "file_size_bytes": local_f.stat().st_size,
                    "upload_name": "Switch Account Clip.mp4",
                    "title": "Switch Account Clip",
                },
                provider_override=_MockPrimaryProvider(),
            )
        )
        updated = asyncio.run(self.repo.get_by_id("v-sec-to-prim"))
        self.assertEqual(updated["drive_file_id"], "new-primary-fid")
        self.assertEqual(updated["drive_account_id"], "primary")

        # 2. Concurrent find_or_create_folder creates only ONE folder on Google Drive
        _FOLDER_CREATE_CACHE.clear()
        _FOLDER_CREATE_LOCKS.clear()
        folder_posts = []

        def _folder_handler(req: httpx.Request) -> httpx.Response:
            if req.method == "GET":
                return httpx.Response(200, json={"files": []})
            folder_posts.append(req.url)
            return httpx.Response(200, json={"id": "fld-vault-unique", "name": "Vault"})

        async def _run_concurrent_folders():
            p1 = GoogleDriveProvider(httpx_client=httpx.AsyncClient(transport=httpx.MockTransport(_folder_handler)))
            p2 = GoogleDriveProvider(httpx_client=httpx.AsyncClient(transport=httpx.MockTransport(_folder_handler)))
            p1._access_token = p2._access_token = "tok"
            p1._token_expiry = p2._token_expiry = 9999999999.0
            p1.api_key = p2.api_key = "same-acct-key"
            ids = await asyncio.gather(p1.find_or_create_folder("Vault"), p2.find_or_create_folder("Vault"))
            await p1.close()
            await p2.close()
            return ids

        fids = asyncio.run(_run_concurrent_folders())
        self.assertEqual(fids, ["fld-vault-unique", "fld-vault-unique"])
        self.assertEqual(len(folder_posts), 1)

        # 3. upload_file recovers from mid-chunk 503 via resumable offset probe (bytes */total)
        probe_seen = []
        put_calls = {"n": 0}

        def _upload_handler(req: httpx.Request) -> httpx.Response:
            if req.method == "POST":
                return httpx.Response(200, headers={"Location": "https://upload.example/session-1"})
            cr = req.headers.get("Content-Range", "")
            if cr.startswith("bytes */"):
                probe_seen.append(cr)
                return httpx.Response(308, headers={"Range": f"bytes=0-{local_f.stat().st_size - 1}"})
            put_calls["n"] += 1
            if put_calls["n"] == 1:
                return httpx.Response(503, text="backendError")
            return httpx.Response(200, json={"id": "up-ok-1"})

        async def _run_resumable_probe():
            prov = GoogleDriveProvider(httpx_client=httpx.AsyncClient(transport=httpx.MockTransport(_upload_handler)))
            prov._access_token = "tok"
            prov._token_expiry = 9999999999.0
            res = await prov.upload_file(local_f, filename="probe.mp4", retry_base_delay=0.01)
            await prov.close()
            return res

        asyncio.run(_run_resumable_probe())
        self.assertTrue(len(probe_seen) >= 1)

    def test_torrent_dedup_prioritizes_clean_title_matches_active_imdb_and_cleans_orphan_qbit(self):
        """Torrent dedup must catch messy filenames, active IMDb/infohash transfers, ghost qBit orphans, and cache promotion on delete."""
        from backend.routes.discover_routes.downloads_direct import _find_existing_or_duplicate
        from backend.routes.discover_routes.schemas import DiscoverDownloadRequest
        from backend.routes.discover_routes.torrent_state import _sync_torrent_transfers_state
        from backend.routes.media_routes.cache_helpers import safe_unlink_local_path_if_unreferenced

        cfg = Settings(_env_file=None, STORAGE_DIR=str(self.storage), DISABLE_AUTH=True)
        # Existing library item has clean title "The Odyssey" and IMDb tt999111
        shared_file = cfg.videos_dir / "the-odyssey.mkv"
        shared_file.write_bytes(b"MKV" * 100)
        asyncio.run(
            self.repo.create_video(
                {
                    "video_id": "discover-aaaa1111bbbb2222-0",
                    "title": "The Odyssey",
                    "imdb_id": "tt999111",
                    "source": "DISCOVER_VPN",
                    "url": "magnet:?xt=urn:btih:aaaa1111bbbb2222cccc3333dddd4444eeee5555",
                    "local_path": str(shared_file),
                    "file_size_bytes": 300,
                    "status": "LOCAL_READY",
                    "owner_username": "alice",
                }
            )
        )
        # Cached clone for bob pointing at the same file
        asyncio.run(
            self.repo.create_video(
                {
                    "video_id": "discover-bob-aaaa1111-0",
                    "title": "The Odyssey",
                    "imdb_id": "tt999111",
                    "source": "DISCOVER_VPN",
                    "local_path": str(shared_file),
                    "file_size_bytes": 300,
                    "status": "LOCAL_READY",
                    "owner_username": "bob",
                    "is_cached_copy": True,
                    "cached_from_video_id": "discover-aaaa1111bbbb2222-0",
                }
            )
        )

        # 1. Messy release filename ("00001.mkv") must NOT override clean title ("The Odyssey (IMAX UHD)")
        req_messy = DiscoverDownloadRequest(
            infohash="ffff1111bbbb2222cccc3333dddd4444eeee5555",
            file_idx=0,
            title="The Odyssey (2026) IMAX UHD REMASTERED",
            filename="00001.mkv",
        )
        dup1 = asyncio.run(
            _find_existing_or_duplicate(
                repo=self.repo,
                app_settings=cfg,
                transfers={},
                user={"username": "alice", "role": "admin"},
                owner_name="alice",
                video_id="discover-ffff1111bbbb2222-0",
                existing=None,
                payload=req_messy,
                title=req_messy.title,
            )
        )
        self.assertIsNotNone(dup1)
        self.assertTrue(dup1.get("duplicate"))

        # 2. Active transfer dedup matches by IMDb ID even with completely different torrent title
        active_tr = {
            "discover-1234567890abcdef-0": {
                "video_id": "discover-1234567890abcdef-0",
                "owner_username": "alice",
                "title": "Different Foreign Title",
                "imdb_id": "tt555444",
                "infohash": "1234567890abcdef1234567890abcdef12345678",
                "file_idx": 0,
                "status": "DOWNLOADING",
            }
        }
        req_active_imdb = DiscoverDownloadRequest(
            infohash="9999567890abcdef1234567890abcdef12345678",
            file_idx=0,
            title="English Release Name",
            imdb_id="tt555444",
        )
        dup2 = asyncio.run(
            _find_existing_or_duplicate(
                repo=self.repo,
                app_settings=cfg,
                transfers=active_tr,
                user={"username": "alice", "role": "admin"},
                owner_name="alice",
                video_id="discover-9999567890abcdef-0",
                existing=None,
                payload=req_active_imdb,
                title=req_active_imdb.title,
            )
        )
        self.assertIsNotNone(dup2)
        self.assertTrue(dup2.get("duplicate"))
        self.assertTrue(dup2.get("already_queued"))

        # 3. _sync_torrent_transfers_state cleans finished orphan torrent in qBittorrent instead of minting ghost duplicate
        deleted_hashes = []

        async def _fake_get_torrents(_url, category=None):
            return [
                {
                    "hash": "aaaa1111bbbb2222cccc3333dddd4444eeee5555",
                    "name": "The.Odyssey.2026.mkv",
                    "progress": 1.0,
                    "size": 300,
                    "completed": 300,
                    "state": "uploading",
                    "tags": "",
                }
            ]

        async def _fake_del_torrent(_url, ih, delete_files=False):
            deleted_hashes.append((ih, delete_files))
            return True

        transfers_state = {}
        with patch("backend.routes.discover_routes.torrent_state.effective_torrent_client_url", return_value="http://qbit:8080"), \
             patch("backend.routes.discover.get_torrents", side_effect=_fake_get_torrents), \
             patch("backend.routes.discover.delete_torrent", side_effect=_fake_del_torrent):
            rec = asyncio.run(_sync_torrent_transfers_state(cfg, self.repo, transfers_state, {}))
        self.assertEqual(rec, 0)
        self.assertEqual(transfers_state, {})
        self.assertEqual(deleted_hashes, [("aaaa1111bbbb2222cccc3333dddd4444eeee5555", False)])

        # 4. Deleting alice's original promotes bob's sole remaining cached clone from is_cached_copy=True -> False
        asyncio.run(self.repo.delete_video("discover-aaaa1111bbbb2222-0"))
        unlinked = asyncio.run(
            safe_unlink_local_path_if_unreferenced(
                self.repo,
                cfg,
                deleted_video_id="discover-aaaa1111bbbb2222-0",
                local_path=str(shared_file),
            )
        )
        self.assertFalse(unlinked)
        self.assertTrue(shared_file.is_file())
        bob_doc = asyncio.run(self.repo.get_by_id("discover-bob-aaaa1111-0"))
        self.assertFalse(bob_doc.get("is_cached_copy"))


if __name__ == "__main__":
    unittest.main()
