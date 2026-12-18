"""Read a single painting with local vision models. No prompts or sample scenery."""

import asyncio
import base64
import json
import logging
from collections import OrderedDict
from functools import lru_cache
from hashlib import sha256
from io import BytesIO
from threading import Lock
from typing import TypedDict

import numpy as np
from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.responses import StreamingResponse
from langgraph.graph import END, START, StateGraph
from PIL import Image, ImageOps, UnidentifiedImageError

from voxel_models import ROOT
from voxel_motion import direct, validate_motion, world_builder

router = APIRouter()
MAX_BYTES = 12 * 1024 * 1024
GRID = 136
# Limit peak inference memory and coalesce duplicate requests. Only compact maps are cached.
_lock = Lock()
_cache = OrderedDict()


class VisionState(TypedDict, total=False):
    raw: bytes
    rgb: Image.Image
    rgba: np.ndarray
    depth: np.ndarray
    regions: np.ndarray
    labels: list[str]
    categories: list[int]
    extra_regions: np.ndarray
    cast: list[dict]
    choices: dict
    director: str
    actors: list[dict]
    result: dict


def decode(state):
    try:
        with Image.open(BytesIO(state["raw"]), formats=("PNG", "JPEG", "WEBP")) as image:
            if image.width * image.height > 16_000_000:
                raise HTTPException(413, "그림의 해상도가 너무 커요.")
            rgba = ImageOps.exif_transpose(image).convert("RGBA")
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError) as exc:
        raise HTTPException(422, "읽을 수 없는 그림이에요.") from exc
    if not rgba.getchannel("A").getbbox():
        raise HTTPException(422, "그림에 보이는 부분이 없어요.")
    # Use neutral padding only for the neural networks. The grid preserves true alpha.
    rgb = Image.new("RGB", rgba.size, (215, 215, 215))
    rgb.paste(rgba, mask=rgba.getchannel("A"))
    scale = GRID / max(rgba.size)
    size = tuple(max(1, round(n * scale)) for n in rgba.size)
    return {"rgb": rgb, "rgba": np.asarray(rgba.resize(size, Image.Resampling.LANCZOS))}


@lru_cache(maxsize=3)
def session(name):
    import onnxruntime as ort

    options = ort.SessionOptions()
    options.log_severity_level = 3  # dynamic DETR mask dimensions vary with the input
    options.intra_op_num_threads = 3
    options.inter_op_num_threads = 1
    options.enable_cpu_mem_arena = False
    return ort.InferenceSession(
        str(ROOT / (name + ".onnx")), options, providers=["CPUExecutionProvider"]
    )


def tensor(image, multiple, short, limit):
    scale = min(short / min(image.size), limit / max(image.size))
    size = tuple(max(multiple * 4, round(n * scale / multiple) * multiple) for n in image.size)
    pixels = np.asarray(image.resize(size, Image.Resampling.BICUBIC), dtype=np.float32) / 255
    pixels -= np.array([0.485, 0.456, 0.406], dtype=np.float32)
    pixels /= np.array([0.229, 0.224, 0.225], dtype=np.float32)
    return np.ascontiguousarray(pixels.transpose(2, 0, 1)[None])


def estimate_depth(state):
    data = tensor(state["rgb"], 14, 392, 574)
    depth = session("depth").run(["predicted_depth"], {"pixel_values": data})[0][0]
    h, w = state["rgba"].shape[:2]
    depth = np.asarray(Image.fromarray(depth).resize((w, h), Image.Resampling.BILINEAR))
    lo, hi = np.percentile(depth, [1, 99.6])
    grid = np.clip((depth - lo) / max(hi - lo, 1e-6), 0, 1)
    return {"depth": np.rint(grid * 255).astype("uint8")}


# COCO panoptic category IDs, grouped by the physical motion they allow.
GROUPS = {
    "sky": (157, 187),
    "cloud": (106, 120),
    "water": (148, 155, 178),
    "ground": (
        111,
        114,
        115,
        116,
        117,
        118,
        124,
        125,
        126,
        136,
        140,
        145,
        147,
        149,
        154,
        159,
        191,
        193,
        194,
    ),
    "tree": (94, 97, 129, 169, 184),
    "flower": (64, 119, 142),
    "person": (1,),
    "boat": (9,),
    "bird": (16,),
    "animal": tuple(range(17, 26)),
    "vehicle": (2, 3, 4, 6, 7, 8, 41),
    "flying": (5, 34, 38),
    "ball": (37,),
    "structure": (95, 96, 113, 128, 151, 158, 185, 197),
    "mountain": (127, 135, 192),
}
CATEGORY = {category: kind for kind, ids in GROUPS.items() for category in ids}


def classify(logits, boxes, masks, size):
    """Assign each pixel to one instance, keeping distinct birds, people, etc. separate."""
    w, h = size
    exp = np.exp(logits - logits.max(axis=1, keepdims=True))
    probs = exp / exp.sum(axis=1, keepdims=True)
    classes = probs.argmax(axis=1)
    winners = np.zeros((h, w), dtype=np.uint8)
    confidence = np.full((h, w), -np.inf, dtype=np.float32)
    labels = ["surface"]
    categories = [0]
    yy, xx = np.ogrid[:h, :w]
    for i, cls in enumerate(classes):
        score = probs[i, cls]
        if cls == probs.shape[1] - 1 or score < 0.47:
            continue
        cx, cy, bw, bh = boxes[i]
        # Restrict each mask to its predicted extent. Broad sky masks can otherwise
        # swallow small objects or cover a whole lake in painterly images.
        inside = (abs((xx + 0.5) / w - cx) <= bw * 0.52 + 0.009) & (
            abs((yy + 0.5) / h - cy) <= bh * 0.52 + 0.009
        )
        mask = np.asarray(Image.fromarray(masks[i]).resize((w, h), Image.Resampling.BILINEAR))
        kind = CATEGORY.get(int(cls), "object" if cls < 92 else "surface")
        rank = mask + 2 * np.log(score)
        match = inside & (mask > -2.25) & (rank > confidence)
        if not np.any(match):
            continue
        confidence[match] = rank[match]
        winners[match] = len(labels)
        labels.append(kind)
        categories.append(int(cls))
    return winners, labels, categories


def refine_sky(regions, labels, depth, alpha):
    """Recover small, detached silhouettes against distant sky from inverse depth."""
    if "sky" not in labels or (alpha < 88).mean() > 0.14:
        return
    h, w = depth.shape
    near = depth > 12
    sky = np.isin(regions, [i for i, label in enumerate(labels) if label == "sky"])
    # Ignore large land masses, anything connected to the edge, and silhouettes
    # without sky surrounding them. Keep an instance's original semantic label.
    for row, col in zip(*np.nonzero(near[: h // 2])):
        if not near[row, col]:
            continue
        stack = [(row, col)]
        near[row, col] = False
        component = []
        while stack:
            y, x = stack.pop()
            component.append((y, x))
            for yy, xx in ((y, x - 1), (y, x + 1), (y - 1, x), (y + 1, x)):
                if 0 <= yy < h and 0 <= xx < w and near[yy, xx]:
                    near[yy, xx] = False
                    stack.append((yy, xx))
        if not 6 <= len(component) <= h * w * 0.04:
            continue
        ys, xs = np.array(component).T
        if ys.min() < 2 or ys.max() >= h * 0.55 or xs.min() < 2 or xs.max() >= w - 2:
            continue
        area = sky[ys.min() - 2 : ys.max() + 3, xs.min() - 2 : xs.max() + 3]
        if area.mean() < 0.5:
            continue
        counts = np.bincount(regions[ys, xs], minlength=len(labels))
        found = [
            i for i, kind in enumerate(labels) if kind in ("bird", "flying", "cloud") and counts[i]
        ]
        if found:
            index = max(found, key=lambda i: counts[i])
        elif counts[0] + sky[ys, xs].sum() >= 0.9 * len(component) and len(labels) < 255:
            index = len(labels)
            labels.append("flying")
        else:
            continue
        regions[ys, xs] = index


def detect(state, resolution):
    pixels = tensor(state["rgb"], 32, resolution, 896)
    model = session("segment")
    # This ONNX export has a fixed 64x64 attention input. The image itself is
    # dynamic, unpadded and entirely valid, including non-square paintings.
    mask_shape = model.get_inputs()[1].shape[-2:]
    valid = np.ones((1, *mask_shape), dtype=np.int64)
    logits, boxes, masks = model.run(
        ["logits", "pred_boxes", "pred_masks"], {"pixel_values": pixels, "pixel_mask": valid}
    )
    h, w = state["rgba"].shape[:2]
    return classify(logits[0], boxes[0], masks[0], (w, h))


def segment(state):
    regions, labels, categories = detect(state, 640)
    refine_sky(regions, labels, state["depth"], state["rgba"][:, :, 3])
    # Depth-only silhouettes have no COCO prediction. Preserve the existing
    # motion labels for A, and expose the finer classes for B's solid models.
    categories.extend([0] * (len(labels) - len(categories)))
    result = {"regions": regions, "labels": labels, "categories": categories}
    # A cutout has known foreground. If too much of it went unrecognized,
    # look once at another scale, without changing A's original region map.
    visible = state["rgba"][:, :, 3] >= 88
    missing = visible & np.isin(regions, [i for i, k in enumerate(labels) if k == "surface"])
    if visible.mean() < 0.86 and missing.sum() > max(12, visible.sum() * 0.18):
        alternate, kinds, ids = detect(state, 512)
        extra = np.zeros_like(regions)
        for i, kind in enumerate(kinds):
            if kind not in {"person", "animal", "boat", "bird", "vehicle", "ball", "flying"}:
                continue
            mask = visible & (alternate == i)
            unseen = missing & mask
            if unseen.sum() < max(6, mask.sum() * 0.78):
                continue
            extra[unseen] = len(labels)
            labels.append(kind)
            categories.append(ids[i])
        if extra.any():
            result["extra_regions"] = extra
    return result


def motion_director(state):
    return direct(state, session)


def pack_grid(state):
    h, w = state["depth"].shape
    # Six bytes per cell: source RGBA, relative inverse depth, semantic instance.
    cells = np.dstack((state["rgba"], state["depth"], state["regions"]))
    result = {
        "width": w,
        "height": h,
        "labels": state["labels"],
        "director": state.get("director", "idle"),
        "actors": state.get("actors", []),
        "categories": state.get("categories", []),
        "cells": base64.b64encode(cells.tobytes()).decode("ascii"),
    }
    if "extra_regions" in state:
        result["extra"] = base64.b64encode(state["extra_regions"].tobytes()).decode("ascii")
    return {"result": result}


def build_graph():
    graph = StateGraph(VisionState)
    graph.add_sequence([decode, estimate_depth, segment, world_builder])
    graph.add_sequence([motion_director, validate_motion, pack_grid])
    graph.add_conditional_edges(
        "world_builder", lambda s: bool(s["cast"]), {True: "motion_director", False: "pack_grid"}
    )
    graph.add_edge(START, "decode")
    graph.add_edge("pack_grid", END)
    return graph.compile()


GRAPH = build_graph()


def analyze_bytes(raw, notify=None):
    key = sha256(raw).digest()
    with _lock:
        if key in _cache:
            _cache.move_to_end(key)
            if notify:
                notify({"stage": "cache"})
            return _cache[key]
        try:
            result = None
            for update in GRAPH.stream({"raw": raw}, stream_mode="updates"):
                if "world_builder" in update and notify:
                    notify({"stage": "motion" if update["world_builder"]["cast"] else "idle"})
                if "pack_grid" in update:
                    result = update["pack_grid"]["result"]
            if result is None:
                raise ValueError("No voxel grid")
        except HTTPException:
            raise
        except Exception as exc:
            logging.getLogger(__name__).exception("Local voxel analysis failed")
            raise HTTPException(
                503, "그림을 분석하지 못했어요. 잠시 후 다시 시도해 주세요."
            ) from exc
        _cache[key] = result
        if len(_cache) > 16:
            _cache.popitem(last=False)
        return result


async def live_report(raw):
    # Keep CPU inference off the event loop and never hold the model lock
    # while waiting for a browser to read a progress event.
    loop = asyncio.get_running_loop()
    queue = asyncio.Queue()

    def run():
        def report(event):
            loop.call_soon_threadsafe(queue.put_nowait, event)

        try:
            report({"result": analyze_bytes(raw, report)})
        except HTTPException as error:
            report({"error": error.detail})

    task = asyncio.create_task(asyncio.to_thread(run))
    try:
        while True:
            event = await queue.get()
            yield json.dumps(event, ensure_ascii=False) + "\n"
            if "stage" not in event:
                break
    finally:
        await task


@router.post("/api/voxel/analyze")
def analyze(picture: UploadFile = File(...), live: bool = False):
    raw = picture.file.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise HTTPException(413, "12MB 이하의 그림을 골라 주세요.")
    if live:
        return StreamingResponse(live_report(raw), media_type="application/x-ndjson")
    return analyze_bytes(raw)
