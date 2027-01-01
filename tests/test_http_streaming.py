"""Exercise the production local HTTP streaming helper directly."""
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from fastapi import FastAPI, Request
from starlette.testclient import TestClient

from backend.routes.media_routes.streaming import _stream_local_file


class HttpStreamingTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="dc-http-fixture-")
        self.path = Path(self.tmp.name) / "synthetic.mp4"
        self.data = bytes(range(50))
        self.path.write_bytes(self.data)
        app = FastAPI()

        @app.api_route("/media", methods=["GET", "HEAD"])
        async def media(request: Request):
            return _stream_local_file(
                "vid-synth",
                {"video_id": "vid-synth", "title": "Synthetic"},
                self.path,
                request.method,
                request.headers.get("range"),
                False,
            )

        patcher = patch("backend.routes.media_routes.streaming.STREAM_BURST_CHUNK_SIZE_BYTES", 16)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.client = TestClient(app)

    def tearDown(self):
        self.client.close()
        self.tmp.cleanup()

    def test_full_generator_private_response(self):
        result = self.client.get("/media")
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.content, self.data)
        self.assertEqual(result.headers["content-length"], "50")
        self.assertEqual(result.headers["cache-control"], "private, max-age=3600")

    def test_exact_and_open_ranges_execute_generator(self):
        for header, expected, content_range in (
            ("bytes=3-8", self.data[3:9], "bytes 3-8/50"),
            ("bytes=4-", self.data[4:20], "bytes 4-19/50"),
            ("bytes=45-999", self.data[45:], "bytes 45-49/50"),
        ):
            with self.subTest(header=header):
                result = self.client.get("/media", headers={"Range": header})
                self.assertEqual(result.status_code, 206)
                self.assertEqual(result.content, expected)
                self.assertEqual(result.headers["content-range"], content_range)
                self.assertEqual(int(result.headers["content-length"]), len(expected))

    def test_capped_suffix_still_reaches_eof(self):
        result = self.client.get("/media", headers={"Range": "bytes=-30"})
        self.assertEqual(result.content, self.data[-16:])
        self.assertEqual(result.headers["content-range"], "bytes 34-49/50")

    def test_head_ignores_range_and_never_reads_file(self):
        result = self.client.head("/media", headers={"Range": "bytes=3-8"})
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.content, b"")
        self.assertEqual(result.headers["content-length"], "50")
        self.assertNotIn("content-range", result.headers)

    def test_rejected_ranges_always_advertise_resource_size(self):
        for header in ("bytes=50-", "bytes=-0", "bytes=9-2", "bytes=1-2,4-5", "bytes=1-2junk"):
            with self.subTest(header=header):
                result = self.client.get("/media", headers={"Range": header})
                self.assertEqual(result.status_code, 416)
                self.assertEqual(result.headers["content-range"], "bytes */50")

    def test_empty_full_response_and_range(self):
        self.path.write_bytes(b"")
        self.assertEqual(self.client.get("/media").content, b"")
        result = self.client.get("/media", headers={"Range": "bytes=0-"})
        self.assertEqual(result.status_code, 416)
        self.assertEqual(result.headers["content-range"], "bytes */0")


if __name__ == "__main__":
    unittest.main()
