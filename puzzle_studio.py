"""Shared diary image generation and SQLite connection helpers."""

import base64
import sqlite3
from contextlib import closing, contextmanager

from openai import OpenAI

import bridge
import gallery_store
from canvas_art import STYLE, Painting
from workflow import CHAT, IMAGE_MODEL, LIVE, api_errors

STYLE_PROMPT = (
    "Match the fixed style sample: tactile opaque paint, irregular bristle and palette-knife marks, "
    "broken pale aqua, lemon gold, lilac, peach and deep blue-green colors. "
    "No lettering, frames, grid, panels, photographic rendering or vector outlines. "
)


@contextmanager
def db():
    with closing(sqlite3.connect(gallery_store.DB, timeout=10)) as con:
        con.row_factory = sqlite3.Row
        with con:
            yield con


def data_url(raw):
    return "data:image/png;base64," + base64.b64encode(raw).decode()


def generate(
    prompt,
    picture=None,
    sheet=None,
    phase="piece",
    *,
    landscape=False,
    transparent=False,
    layout_reference=False,
):
    output_size = "1536x1024" if landscape else "1024x1024"
    shape = "horizontal 3:2 landscape" if landscape else "square"
    surface = (
        "transparent RGBA subject group with no surrounding background"
        if transparent
        else "opaque painting"
    )
    prompt += f" Output a {shape} {surface}. No frame painted inside the image."
    if CHAT:
        payload = {
            "prompt": prompt,
            "workflow": "puzzle",
            "phase": phase,
            "overlay": False,
            "focused_edit": False,
            "output_size": output_size,
            "transparent_background": transparent,
            "reference_order": ["style", "contact_sheet" if sheet else "optional_subject"],
            "instruction": f"Return a {shape} {surface}. canvas is a reference sheet, NEVER an edit target. Follow transparent_background; do not use target or edit masks.",
        }
        if layout_reference:
            payload.update(
                reference_order=["style", "approved_layout"],
                instruction="Canvas shows the exact approved cutouts on transparency. Paint only matching background scenery.",
            )
        art = bridge.ask("paint", payload, Painting, picture, sheet)
        return base64.b64decode(art.image.split(",", 1)[1], validate=True), art.title[:60]
    if not LIVE:
        raise bridge.BridgeError(
            "그림 생성 연결이 필요해요. 채팅 도우미를 재개하거나 OpenAI API를 연결해 주세요."
        )
    sources = [("style.png", STYLE.read_bytes(), "image/png")]
    if sheet:
        sources.append(
            ("approved-layout.png" if layout_reference else "all-pieces.png", sheet, "image/png")
        )
    if picture:
        sources.append(("subject.jpg", base64.b64decode(picture.split(",", 1)[1]), "image/jpeg"))
    with api_errors(), OpenAI(timeout=300, max_retries=0) as client:
        result = client.images.edit(
            model=IMAGE_MODEL,
            image=sources,
            prompt=prompt,
            size=output_size,
            quality="medium",
            output_format="png",
            n=1,
            background="transparent" if transparent else "opaque",
        )
    return base64.b64decode(result.data[0].b64_json, validate=True), ""
