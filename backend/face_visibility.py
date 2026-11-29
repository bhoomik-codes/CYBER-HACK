"""Bounded, local facial visibility screening for uploaded footage."""

from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from importlib.metadata import version
import logging
import os
from pathlib import Path
from threading import RLock
from time import perf_counter

from backend.store import ROOT

import cv2
import numpy as np

REGIONS = ("Forehead", "Eyes", "Nose", "Cheeks", "Mouth", "Chin", "Jawline")
MAX_SAMPLES = 24
MAX_JOBS = 32
logger = logging.getLogger(__name__)


class FaceLandmarker:
    """Use landmarks internally for cropping and pose; never export them for CCTV."""

    def __init__(self, path):
        import mediapipe as mp

        self.mp = mp
        data = path.read_bytes()
        self.info = {
            "name": "MediaPipe Face Landmarker", "version": version("mediapipe"),
            "weightsSha256": sha256(data).hexdigest(),
        }
        self.task = mp.tasks.vision.FaceLandmarker.create_from_options(
            mp.tasks.vision.FaceLandmarkerOptions(
                base_options=mp.tasks.BaseOptions(model_asset_buffer=data),
                num_faces=2, output_facial_transformation_matrixes=True,
            )
        )

    def close(self):
        self.task.close()

    def observe(self, frame):
        rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        result = self.task.detect(self.mp.Image(image_format=self.mp.ImageFormat.SRGB, data=rgb))
        if len(result.face_landmarks) != 1:
            return {"status": "multiple faces" if result.face_landmarks else "face unavailable"}
        height, width = frame.shape[:2]
        points = np.asarray([(p.x * width, p.y * height) for p in result.face_landmarks[0]])
        if not np.isfinite(points).all():
            return {"status": "face unavailable"}
        left, top = np.maximum(points.min(axis=0).astype(int), 0)
        right, bottom = np.minimum(np.ceil(points.max(axis=0)).astype(int), (width, height))
        crop = frame[top:bottom, left:right]
        if not crop.size or min(crop.shape[:2]) < 48:
            return {"status": "insufficient quality"}
        gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
        sharpness = float(cv2.Laplacian(gray, cv2.CV_64F).var())
        brightness = float(gray.mean())
        response = {"status": "single face", "sharpness": sharpness, "brightness": brightness}
        if sharpness < 20 or not 25 <= brightness <= 230:
            return {**response, "status": "insufficient quality"}
        upper, lower = np.array_split(gray, 2)
        upper_detail = cv2.Laplacian(upper, cv2.CV_64F).var()
        lower_detail = cv2.Laplacian(lower, cv2.CV_64F).var()
        saturation = cv2.cvtColor(crop[len(upper):], cv2.COLOR_BGR2HSV)[:, :, 1].mean()
        response["possibleCover"] = bool(
            upper_detail > 90 and lower_detail < upper_detail * .18 and lower.std() < 16 and saturation > 24
        )
        if len(result.facial_transformation_matrixes) == 1 and not response["possibleCover"]:
            matrix = np.asarray(result.facial_transformation_matrixes[0])[:3, :3]
            if np.isfinite(matrix).all() and np.linalg.det(matrix) > 0:
                u, _, vt = np.linalg.svd(matrix)
                angles = cv2.RQDecomp3x3(u @ vt)[0]
                response["pose"] = dict(zip(("pitch", "yaw", "roll"), map(float, angles)))
        return response


def scan_clip(path, adapter, progress=lambda count: None):
    capture = cv2.VideoCapture(str(path))
    try:
        total = capture.get(cv2.CAP_PROP_FRAME_COUNT)
        if not capture.isOpened() or not np.isfinite(total) or total < 1:
            raise ValueError("Video frame count unavailable.")
        indices = np.linspace(0, int(total) - 1, min(int(total), MAX_SAMPLES), dtype=int)
        frames = []
        last_ms = -1
        for index in indices:
            sought = capture.set(cv2.CAP_PROP_POS_FRAMES, int(index))
            ok, frame = capture.read() if sought else (False, None)
            ms = capture.get(cv2.CAP_PROP_POS_MSEC) if ok else -1
            decoded = capture.get(cv2.CAP_PROP_POS_FRAMES) - 1 if ok else -1
            # Some decoders return zero or repeated PTS after seeking.
            valid_ms = ok and np.isfinite(ms) and ms > last_ms and (index == 0 or ms > 0)
            if valid_ms:
                last_ms = ms
            observation = adapter.observe(frame) if ok else {"status": "frame unavailable"}
            regions = dict.fromkeys(REGIONS, "unknown")
            if observation["status"] == "insufficient quality":
                regions = dict.fromkeys(REGIONS, "insufficient quality")
            if observation.get("possibleCover"):
                regions.update(Mouth="review possible covering", Chin="review possible covering")
            frames.append({
                "requestedFrame": int(index), "decodedFrame": int(decoded) if np.isfinite(decoded) and decoded >= 0 else None,
                "seconds": ms / 1000 if valid_ms else None, "visibility": regions, **observation,
            })
            progress(len(frames))
        return frames
    finally:
        capture.release()


class VisibilityJobs:
    def __init__(self):
        self.jobs = {}
        self.futures = {}
        self.lock = RLock()
        self.executor = None

    def start(self):
        with self.lock:
            if self.executor is None:
                self.executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="face-visibility")

    def shutdown(self):
        with self.lock:
            executor, self.executor = self.executor, None
        if executor is not None:
            executor.shutdown(wait=False, cancel_futures=True)

    def _finished(self, clip_id, future):
        with self.lock:
            if self.futures.get(clip_id) is future:
                del self.futures[clip_id]
                if future.cancelled():
                    self.jobs.pop(clip_id, None)

    def get(self, clip_id):
        with self.lock:
            return dict(self.jobs.get(clip_id, {"state": "not scheduled"}))

    def remove(self, clip_id):
        with self.lock:
            self.jobs.pop(clip_id, None)
            future = self.futures.get(clip_id)
            if future is not None:
                future.cancel()

    def queue(self, clip):
        clip_id = clip["id"]
        path = Path(os.environ.get("DRISHTI_FACE_LANDMARKER", ROOT / "models" / "face_landmarker.task"))
        with self.lock:
            if self.executor is None or clip_id in self.jobs or clip_id in self.futures or len(self.futures) >= MAX_JOBS:
                return
            if not path.is_file():
                return
            if len(self.jobs) >= MAX_JOBS:
                finished = next((key for key, job in self.jobs.items() if job["state"] in {"complete", "unavailable"}), None)
                if finished is None:
                    return
                del self.jobs[finished]
            job = {"state": "queued", "sampled": 0}
            self.jobs[clip_id] = job
            future = self.executor.submit(self.run, clip, path, job)
            self.futures[clip_id] = future
            future.add_done_callback(lambda done: self._finished(clip_id, done))

    def run(self, clip, path, job):
        def update(**values):
            with self.lock:
                job.update(values)

        start = perf_counter()
        update(state="running")
        try:
            adapter = FaceLandmarker(path)
            try:
                frames = scan_clip(clip["path"], adapter, lambda count: update(sampled=count))
            finally:
                adapter.close()
            update(state="complete", frames=frames, model=adapter.info, sourceSha256=clip["sha256"],
                   analyzedSha256=clip["analysis_sha256"], elapsedSeconds=perf_counter() - start,
                   possibleCover=any(frame.get("possibleCover") for frame in frames))
        except Exception:
            logger.exception("Visibility scan failed for clip %s", clip["id"])
            update(state="unavailable", reason="Decoder or Face Landmarker unavailable.")
        logger.info("Visibility scan %s: %s frames=%s", clip["id"], job["state"], job["sampled"])


visibility_jobs = VisibilityJobs()
