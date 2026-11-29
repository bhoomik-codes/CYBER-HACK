"""Benchmark the real adapter on synthetic or explicitly consented footage."""
import argparse
import json
from pathlib import Path
import sys
from time import perf_counter

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from backend.face_visibility import FaceLandmarker, scan_clip


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video", type=Path)
    parser.add_argument("--model", type=Path, default=Path("models/face_landmarker.task"))
    args = parser.parse_args()
    started = perf_counter()
    adapter = FaceLandmarker(args.model)
    initialization = perf_counter() - started
    started = perf_counter()
    try:
        frames = scan_clip(args.video, adapter)
    finally:
        adapter.close()
    print(json.dumps({
        "model": adapter.info, "initializationSeconds": initialization,
        "scanSeconds": perf_counter() - started, "sampled": len(frames),
        "poseAvailable": sum("pose" in frame for frame in frames),
        "coverCues": sum(frame.get("possibleCover", False) for frame in frames),
    }, indent=2))


if __name__ == "__main__":
    main()
