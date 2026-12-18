"""Local motion director. CLIP scores short action descriptions per world object."""

import json
import logging
from functools import lru_cache

import numpy as np
from langchain_core.runnables import RunnableLambda
from PIL import Image

from voxel_models import ROOT

# Restrict CLIP to visually observable movement. No text from diaries, diagnoses,
# names or private attributes is used for motion selection.
ACTIONS = {
    "walk": "a drawing of a person walking",
    "run": "a drawing of a person running",
    "explore": "a drawing of a person looking around",
    "trot": "an animal running fast",
    "sniff": "an animal looking at the ground",
    "fly": "a bird flying with wings open",
    "glide": "a bird high in the sky over trees",
    "swim": "a duck swimming in water",
    "float": "a duck floating on the lake",
}
MODES = {
    "person": ("walk", "run", "explore"),
    "animal": ("trot", "sniff"),
    "bird": ("fly", "glide"),
    "duck": ("swim", "float"),
}


def world_builder(state):
    """Publish an instance layout from depth + panoptic masks to the director."""
    regions = state["regions"]
    if "extra_regions" in state:
        regions = np.where(state["extra_regions"], state["extra_regions"], regions)
    h, w = regions.shape
    valid = state["rgba"][:, :, 3] >= 88
    wet = np.isin(regions, [i for i, k in enumerate(state["labels"]) if k == "water"]) & valid
    cast = []
    for index, kind in enumerate(state["labels"]):
        if kind not in MODES:
            continue
        rows, cols = np.nonzero((regions == index) & valid)
        if len(rows) < 4:
            continue
        x0, x1, y0, y1 = int(cols.min()), int(cols.max()) + 1, int(rows.min()), int(rows.max()) + 1
        # Use the immediate area at the feet, not just the presence of a lake.
        water = wet[max(0, y1 - 2) : min(h, y1 + max(3, h // 12)), max(0, x0 - 2) : x1 + 2]
        if kind == "bird" and water.size and water.mean() > 0.31 and wet.mean() > 0.012:
            kind = "duck"
        cast.append(
            {
                "id": index,
                "kind": kind,
                "box": [x0 / w, y0 / h, x1 / w, y1 / h],
                "depth": round(float(state["depth"][rows, cols].mean()) / 255, 4),
            }
        )
    return {"cast": cast}


@lru_cache(maxsize=1)
def prompt_inputs():
    # Deliberately closed vocabulary: all words here are single CLIP tokens.
    # A new multi-token word raises rather than silently producing the wrong ID.
    vocab = json.loads((ROOT / "vocab.json").read_text(encoding="utf8"))
    rows = [
        [
            vocab["<|startoftext|>"],
            *[vocab[w + "</w>"] for w in phrase.split()],
            vocab["<|endoftext|>"],
        ]
        for phrase in ACTIONS.values()
    ]
    tokens = np.zeros((len(rows), max(map(len, rows))), dtype=np.int64)
    attention = np.zeros_like(tokens)
    for i, row in enumerate(rows):
        tokens[i, : len(row)] = row
        attention[i, : len(row)] = 1
    return {"input_ids": tokens, "attention_mask": attention}


def crop_actors(batch):
    image, actors = batch["image"], batch["actors"]
    w, h = image.size
    crops = []
    for actor in actors:
        left, top, right, bottom = actor["box"]
        x, y = (right + left) * w / 2, (top + bottom) * h / 2
        side = max((right - left) * w, (bottom - top) * h) * 1.32
        x0, y0 = max(0, round(x - side / 2)), max(0, round(y - side / 2))
        x1, y1 = min(w, round(x + side / 2)), min(h, round(y + side / 2))
        crop = image.crop((x0, y0, max(x0 + 1, x1), max(y0 + 1, y1)))
        crops.append(np.asarray(crop.resize((224, 224), Image.Resampling.BICUBIC)))
    pixels = np.stack(crops).astype(np.float32) / 255
    pixels -= np.array([0.48145466, 0.4578275, 0.40821073], dtype=np.float32)
    pixels /= np.array([0.26862954, 0.26130258, 0.27577711], dtype=np.float32)
    return {**batch, "pixels": np.ascontiguousarray(pixels.transpose(0, 3, 1, 2))}


def infer_actions(batch):
    scores = batch["model"].run(
        ["logits_per_image"], {"pixel_values": batch["pixels"], **prompt_inputs()}
    )[0]
    return batch["actors"], scores


def choose_actions(scored):
    actors, scores = scored
    keys = list(ACTIONS)
    result = {}
    for actor, row in zip(actors, scores, strict=True):
        actions = MODES[actor["kind"]]
        scores_by_action = {a: float(row[keys.index(a)]) for a in actions}
        action = max(scores_by_action, key=scores_by_action.get)
        # Running is easy to over-predict in outdoor paintings. Prefer walking
        # unless running is clearly ahead (one CLIP logit, not a probability).
        if action == "run" and scores_by_action["run"] - scores_by_action["walk"] < 1:
            action = "walk"
        result[actor["id"]] = action
    return result


DIRECTOR = (
    RunnableLambda(crop_actors) | RunnableLambda(infer_actions) | RunnableLambda(choose_actions)
)


def direct(state, load_model):
    choices = {}
    try:
        model = load_model("motion")
        for i in range(0, len(state["cast"]), 6):
            choices.update(
                DIRECTOR.invoke(
                    {"actors": state["cast"][i : i + 6], "image": state["rgb"], "model": model}
                )
            )
        return {"choices": choices, "director": "clip"}
    except Exception:
        logging.getLogger(__name__).exception("Motion analysis failed, using terrain-safe defaults")
        return {"choices": {}, "director": "default"}


def validate_motion(state):
    """Only actions supported by each model and its footing leave this graph."""
    actors = []
    for item in state["cast"]:
        allowed = MODES[item["kind"]]
        choice = state["choices"].get(item["id"])
        actors.append({**item, "action": choice if choice in allowed else allowed[0]})
    return {"actors": actors}
