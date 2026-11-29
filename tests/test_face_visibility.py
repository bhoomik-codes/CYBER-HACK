import asyncio
import hashlib
import json
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import patch

import cv2
import numpy as np

from backend.face_visibility import MAX_SAMPLES, scan_clip


class VideoScreeningTests(unittest.TestCase):
    def test_samples_and_preserves_synthetic_video(self):
        class Adapter:
            def observe(self, frame):
                return {"status": "single face", "possibleCover": bool(frame.mean() < 100)}

        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "fixture.avi"
            writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"MJPG"), 10, (96, 96))
            self.assertTrue(writer.isOpened())
            try:
                for index in range(48):
                    writer.write(np.full((96, 96, 3), 60 if index < 24 else 160, np.uint8))
            finally:
                writer.release()
            digest = hashlib.sha256(path.read_bytes()).hexdigest()
            counts = []
            started = time.perf_counter()
            samples = scan_clip(path, Adapter(), counts.append)
            print(f"Decoded and screened {len(samples)} synthetic samples in {time.perf_counter() - started:.3f} s (fixture adapter).")
            self.assertEqual(counts, list(range(1, MAX_SAMPLES + 1)))
            self.assertEqual((samples[0]["requestedFrame"], samples[-1]["requestedFrame"]), (0, 47))
            self.assertEqual(samples[0]["visibility"]["Mouth"], "review possible covering")
            self.assertEqual(samples[-1]["visibility"]["Mouth"], "unknown")
            self.assertNotIn("vertices", samples[0])
            self.assertEqual(hashlib.sha256(path.read_bytes()).hexdigest(), digest)


class VisibilityApiTests(unittest.IsolatedAsyncioTestCase):
    async def test_endpoint_inherits_auth_and_exposes_job_state(self):
        from backend.main import app

        async def get_visibility():
            path = "/api/clips/sample/visibility"
            messages = []

            async def receive():
                await asyncio.Future()

            async def send(message):
                messages.append(message)

            await app({
                "type": "http", "asgi": {"version": "3.0", "spec_version": "2.4"},
                "http_version": "1.1", "method": "GET", "scheme": "http",
                "path": path, "root_path": "", "query_string": b"", "headers": [],
            }, receive, send)
            body = b"".join(message.get("body", b"") for message in messages)
            return messages[0]["status"], json.loads(body)

        status, _ = await get_visibility()
        self.assertEqual(status, 401)
        session = {"user": {"id": "test-user"}}
        with patch("backend.main.auth.session_for", return_value=session), patch(
            "backend.main._clip_or_404"
        ) as clip:
            status, body = await get_visibility()
        clip.assert_called_once_with("sample")
        self.assertEqual(status, 200)
        self.assertEqual(body, {"state": "not scheduled"})
