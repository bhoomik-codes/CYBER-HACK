# CCTV visibility screening

## Installation and use

To enable automatic CCTV screening, install the optional MediaPipe package in the same Python environment as the backend and provision the official task asset. Check that the current environment and platform are supported by the MediaPipe wheel you select. Restart the backend before uploading.

```powershell
.\.venv\Scripts\python.exe -m pip install 'mediapipe>=0.10.32,<0.11'
Invoke-WebRequest 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task' -OutFile models\face_landmarker.task
Get-FileHash models\face_landmarker.task -Algorithm SHA256
```

Set `DRISHTI_FACE_LANDMARKER` to an absolute path to use an approved local asset. Record the downloaded hash in your deployment manifest and compare it with the hash the scan reports. Package installation and model downloads are deployment steps. The inference worker runs locally.

## Architecture and API

The existing authenticated upload route saves original footage and computes both original and playback-file SHA-256 values. After the upload commits, a single bounded CPU worker samples up to 24 frame indices across the playback file. The worker records requested and decoder-reported frame indices. A timestamp is included when the decoder supplies a usable playback position. Frames are read, and the clip files are unchanged.

`GET /api/clips/{clip_id}/visibility` uses the existing session middleware. It returns queued, running, complete, unavailable, or not scheduled, with progress where available. Completed results include package version, task SHA-256, both recorded evidence hashes and elapsed processing time. Results are held in a bounded per-process cache and are lost on restart or eviction. Uploads without the model or with a full queue remain unscheduled. Logs record failures but omit imagery.

Open **Advanced Tools → CCTV visibility**. The advanced workspace opens the review automatically when its most recent clip reports a possible covering cue. The sample timeline can seek source playback when a timestamp is present.

A low-detail saturated lower-face crop can produce a covering cue. The threshold is heuristic, with shadows, compression, and facial hair as confounds. Landmarks alone cannot attest visibility. Untested regions are marked unknown. The adapter suppresses pose for sparse, blurry, very dark, bright, ambiguous, or cue-flagged samples. Remaining angles are computed from the rotation component of MediaPipe's face-to-camera transformation. The system does not establish that the angles are calibrated. It publishes no operational mesh, landmarks, facial dimensions, or confidence score.

## Validation and benchmarks

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -p test_face_visibility.py
.\.venv\Scripts\python.exe scripts/benchmark_face_visibility.py path\to\consented-or-synthetic-video.mp4
npm.cmd run build
```

The video integration test creates a synthetic clip and checks OpenCV sampling, progress, cue propagation and file integrity using a test adapter. Its reported runtime covers decoding and the test adapter only. The benchmark entry point measures actual model initialization, scan latency and output availability when dependencies and weights are installed.

For an accuracy study, label regions independently, include low-resolution and multi-face frames, and report false positives and missed cues. Measure yaw, pitch and roll against known rendered transforms or a calibrated reference. Evaluate reconstruction separately against known meshes. These accuracy experiments remain pending.
