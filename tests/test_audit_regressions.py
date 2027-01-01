"""Regression tests for A-to-Z Backend audit fixes (data safety, auth stores, HLS, dedup, queue)."""

import asyncio
from datetime import datetime, timedelta
from pathlib import Path
import tempfile
import time
import unittest

from fastapi import HTTPException
from fastapi.testclient import TestClient

from backend.app import create_app
from backend.auth import hash_password
from backend.auth_stores import DeviceSessionStore, RefreshTokenStore
from backend.config import Settings
from backend.database import InMemoryMediaRepository, VideoModel
from backend.hls_manager import HLSSession, HLSSessionManager
from backend.redis_queue import TransferJobBroker
from backend.routes.client_sessions_store import clear_all_continue_watching


class _EmptyRedisStub:
    """Simulates a freshly restarted Redis instance that returns None for all keys."""

    def pipeline(self):
        return self

    def get(self, _key):
        return self

    def delete(self, _key):
        return self

    async def execute(self):
        return (None, 0)


class BackendAuditRegressionTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="lumio-audit-")
        self.repo = InMemoryMediaRepository()
        self.cfg = Settings(
            _env_file=None,
            STORAGE_DIR=self.tmp.name,
            DISABLE_AUTH=True,
            RESERVED_DISK_RATIO=0.0,
            MIN_FREE_DISK_BYTES=0,
        )

    def tearDown(self):
        self.tmp.cleanup()

    def test_cancel_drive_download_restores_remote_only_instead_of_deleting(self):
        asyncio.run(
            self.repo.create_video(
                VideoModel(
                    video_id="gd-dl-1",
                    title="Cloud Film.mp4",
                    source="GDRIVE",
                    drive_file_id="drive-file-99",
                    status="DOWNLOADING",
                    owner_username="admin",
                ).model_dump()
            )
        )
        app = create_app(settings=self.cfg, db=self.repo, testing=True)
        with TestClient(app) as client:
            res = client.delete("/api/media/transfers/gd-dl-1")
            self.assertEqual(res.status_code, 200)
            doc = asyncio.run(self.repo.get_by_id("gd-dl-1"))
            self.assertIsNotNone(doc)
            self.assertEqual(doc["status"], "REMOTE_ONLY")
            self.assertIsNone(doc.get("local_path"))

    def test_refresh_token_consume_survives_redis_restart_via_repo(self):
        async def _run():
            store = RefreshTokenStore()
            store.attach_repository(self.repo)
            await store.issue("jti-survive-1", username="alice", ttl_seconds=600)
            # Simulate Redis restart (empty Redis + cold memory cache)
            store._active.clear()
            store.attach_redis(_EmptyRedisStub())
            self.assertTrue(await store.consume("jti-survive-1"))
            # Replay must still fail
            self.assertFalse(await store.consume("jti-survive-1"))

        asyncio.run(_run())

    def test_concurrent_device_session_registrations_preserve_both_users(self):
        async def _run():
            store = DeviceSessionStore()
            store.attach_repository(self.repo)
            await asyncio.gather(
                store.register(
                    session_id="sess-alice-1",
                    username="alice",
                    role="member",
                    device_label="Pixel 9",
                    platform="android",
                    ip="198.51.100.1",
                    refresh_jti="rt-a",
                    ttl_seconds=3600,
                    device_id="dev-alice-1111",
                ),
                store.register(
                    session_id="sess-bob-1",
                    username="bob",
                    role="member",
                    device_label="Chrome",
                    platform="web",
                    ip="198.51.100.2",
                    refresh_jti="rt-b",
                    ttl_seconds=3600,
                    device_id="dev-bob-2222",
                ),
            )
            all_sessions = await store.list_all()
            sids = {s["session_id"] for s in all_sessions}
            self.assertIn("sess-alice-1", sids)
            self.assertIn("sess-bob-1", sids)

        asyncio.run(_run())

    def test_deduplicate_isolates_library_and_vault_copies(self):
        vdir = self.cfg.videos_dir
        vdir.mkdir(parents=True, exist_ok=True)
        f1 = vdir / "lib-copy.mp4"
        f2 = vdir / "vault-copy.mp4"
        f1.write_bytes(b"SAMEBYTES" * 100)
        f2.write_bytes(b"SAMEBYTES" * 100)
        for vid, path, hidden in (("v-lib", str(f1), False), ("v-vault", str(f2), True)):
            asyncio.run(
                self.repo.create_video(
                    VideoModel(
                        video_id=vid,
                        title="Identical Movie 2026",
                        source="LOCAL",
                        local_path=path,
                        file_size_bytes=900,
                        status="LOCAL_READY",
                        owner_username="admin",
                        is_hidden=hidden,
                        content_hash="abc123samehash",
                    ).model_dump()
                )
            )
        app = create_app(settings=self.cfg, db=self.repo, testing=True)
        with TestClient(app) as client:
            res = client.post("/api/media/deduplicate?include_hidden=true")
            self.assertEqual(res.status_code, 200)
            self.assertEqual(res.json()["removed_count"], 0)
            self.assertIsNotNone(asyncio.run(self.repo.get_by_id("v-lib")))
            self.assertIsNotNone(asyncio.run(self.repo.get_by_id("v-vault")))

    def test_hls_seek_after_concurrent_stop_raises_404(self):
        async def _run():
            mgr = HLSSessionManager(hls_ram_dir=Path(self.tmp.name) / "hls")
            sdir = mgr.hls_ram_dir / "sess123456"
            sdir.mkdir(parents=True, exist_ok=True)
            sess = HLSSession(
                session_id="sess123456",
                source_url="/tmp/fake.mp4",
                media_key="vid-1",
                session_dir=sdir,
                quality="720p",
                audio_track=0,
                owner_username="admin",
            )
            mgr.sessions["sess123456"] = sess
            # Simulate stop_session popping while seek awaits lock
            async def _delayed_stop():
                await asyncio.sleep(0.02)
                mgr.sessions.pop("sess123456", None)

            async with sess.lock:
                seek_task = asyncio.create_task(mgr.seek_session("sess123456", 30.0))
                await _delayed_stop()
            with self.assertRaises(HTTPException) as ctx:
                await seek_task
            self.assertEqual(ctx.exception.status_code, 404)

        asyncio.run(_run())

    def test_clear_all_continue_watching_clears_admin_profiles(self):
        async def _run():
            await self.repo.save_setting(
                "client_profile:admin:web-1234",
                {
                    "client_id": "admin:web-1234",
                    "is_admin_profile": True,
                    "continue_watching": [{"item_id": "v1", "position_seconds": 60, "duration_seconds": 300}],
                },
            )
            cleared = await clear_all_continue_watching(self.repo)
            self.assertEqual(cleared, 1)
            prof = await self.repo.get_setting("client_profile:admin:web-1234")
            self.assertEqual(prof["continue_watching"], [])

        asyncio.run(_run())

    def test_prune_finished_transfers_handles_naive_utc_timestamps(self):
        async def _run():
            broker = TransferJobBroker(redis_url="")
            old_iso = (datetime.utcnow() - timedelta(hours=3)).isoformat()
            fresh_iso = datetime.utcnow().isoformat()
            broker.transfers_mirror["old-1"] = {"status": "LOCAL_READY", "updated_at": old_iso}
            broker.transfers_mirror["fresh-1"] = {"status": "LOCAL_READY", "updated_at": fresh_iso}
            pruned = await broker.prune_finished_transfers(max_finished=50, max_age_hours=1.0)
            self.assertEqual(pruned, 1)
            self.assertNotIn("old-1", broker.transfers_mirror)
            self.assertIn("fresh-1", broker.transfers_mirror)

        asyncio.run(_run())

    def test_subtitle_job_rejects_blank_source_id(self):
        app = create_app(settings=self.cfg, db=self.repo, testing=True)
        with TestClient(app) as client:
            res = client.post(
                "/api/subtitles/generate",
                json={"source_type": "drive", "source_id": "   ", "language": "en"},
            )
            self.assertEqual(res.status_code, 400)

    def test_mobile_refresh_succeeds_even_when_okhttp_cookie_jar_sends_access_cookie(self):
        auth_cfg = Settings(
            _env_file=None,
            STORAGE_DIR=self.tmp.name,
            DISABLE_AUTH=False,
            ADMIN_USERNAME="hex",
            ADMIN_PASSWORD="StrongPassword123!",
            JWT_SECRET_KEY="mobile-refresh-csrf-secret-key-at-least-32-chars",
            RESERVED_DISK_RATIO=0.0,
        )
        asyncio.run(
            self.repo.save_user(
                {
                    "username": "hex",
                    "password_hash": hash_password("StrongPassword123!"),
                    "role": "admin",
                    "created_at": "2027-01-01T00:00:00Z",
                }
            )
        )
        app = create_app(settings=auth_cfg, db=self.repo, testing=True)
        with TestClient(app) as client:
            login = client.post(
                "/api/auth/token",
                json={"username": "hex", "password": "StrongPassword123!"},
                headers={"X-Auth-Token-Mode": "mobile", "X-Client-Id": "mob-csrf-test-1"},
            )
            self.assertEqual(login.status_code, 200)
            refresh_tok = login.json()["refresh_token"]
            # Even though TestClient/OkHttp kept access_token cookie from login, mobile JSON refresh must not 403
            ref = client.post(
                "/api/auth/refresh",
                json={"refresh_token": refresh_tok},
                headers={"X-Auth-Token-Mode": "mobile", "X-Client-Id": "mob-csrf-test-1"},
            )
            self.assertEqual(ref.status_code, 200, ref.text)
            self.assertNotEqual(ref.json()["refresh_token"], refresh_tok)


if __name__ == "__main__":
    unittest.main()
