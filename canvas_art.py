"""Image format and provider settings used by journal and voxel generation."""

import io
from pathlib import Path

from pydantic import BaseModel

from workflow import CHAT, LIVE

STYLE = Path(__file__).parent / "assets" / "landscape-style.png"


class Painting(BaseModel):
    title: str
    image: str  # encoded raster from the trusted generator only


def encode(img, fmt="PNG"):
    buf = io.BytesIO()
    img.save(buf, format=fmt, **({"lossless": True, "method": 2} if fmt == "WEBP" else {}))
    return buf.getvalue()


def provider(_state=None):
    return "chat_worker" if CHAT else ("openai_image" if LIVE else "unavailable")
