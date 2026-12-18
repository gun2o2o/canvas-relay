"""Fetch only fixed, hash-checked ONNX weights at build time. No network at inference."""

import time
from hashlib import sha256
from pathlib import Path
from urllib.request import urlopen

ROOT = Path(__file__).parent / "voxel_models"
CLIP = ("Xenova/clip-vit-base-patch32", "6b7c523703ae26e39be4b03774966f8571c7f523")
MODELS = {
    "depth.onnx": (
        "onnx-community/depth-anything-v2-small",
        "4472b7362082ad9968fee890ca0f1e5aca36b93d",
        "onnx/model_quantized.onnx",
        "fcf51f1b230362b28690bb9d1809bf0431f29cad20534e3f589bd7285547f20d",
    ),
    "segment.onnx": (
        "Xenova/detr-resnet-50-panoptic",
        "ea24b2d4e0bfae31f0a1299ba3fb892a2df064de",
        "onnx/model.onnx",
        "f41a80cd659d1ae2e4981f2423955d983d28657d747e965ddc980b7768042de1",
    ),
    "motion.onnx": (
        *CLIP,
        "onnx/model_quantized.onnx",
        "0898a3facfdb27f0a041e57649b4989cfd094e4a0040d6ae75ed69917dfc7328",
    ),
    "vocab.json": (
        *CLIP,
        "vocab.json",
        "5047b556ce86ccaf6aa22b3ffccfc52d391ea4accdab9c2f2407da5b742d4363",
    ),
}


def fetch():
    ROOT.mkdir(exist_ok=True)
    for name, (repo, version, filename, digest) in MODELS.items():
        target = ROOT / name
        if target.exists() and sha256(target.read_bytes()).hexdigest() == digest:
            continue
        url = f"https://huggingface.co/{repo}/resolve/{version}/{filename}"
        print(f"Fetching {repo} at {version}", flush=True)
        for attempt in range(3):
            try:
                with urlopen(url, timeout=120) as stream:
                    data = stream.read(180_000_000)
                if sha256(data).hexdigest() != digest:
                    raise ValueError(f"Checksum mismatch for {name}")
                tmp = target.with_suffix(".part")
                tmp.write_bytes(data)
                tmp.replace(target)
                break
            except OSError:
                if attempt == 2:
                    raise
                time.sleep(2**attempt)


if __name__ == "__main__":
    fetch()
