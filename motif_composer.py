"""Alpha-preserving source pieces and deterministic composition of their pixels."""

import io
import math

from PIL import Image, ImageOps

SIZE = (1536, 1024)
GRID = (48, 32)
TARGET_MOTIFS = 8
SUBJECT_AREA_BUDGET = 0.40


def decode(raw):
    with Image.open(io.BytesIO(raw), formats=["PNG", "WEBP", "JPEG"]) as image:
        if image.width * image.height > 16_000_000:
            raise ValueError("Invalid painting dimensions")
        return ImageOps.exif_transpose(image).convert("RGBA")


def fragment_image(raw):
    image = decode(raw)
    # Generated alpha often contains almost-invisible noise over the entire canvas.
    # Only visible paint should determine the crop and the collected fragment cells.
    bounds = image.getchannel("A").point(lambda a: 255 if a >= 16 else 0).getbbox()
    if not bounds:
        raise ValueError("Empty transparent subject")
    image = image.crop(bounds)
    coverage = sum(image.getchannel("A").histogram()[16:]) / (image.width * image.height)
    target = min(100, max(30, math.ceil(32 / max(0.25, coverage))))
    cols = max(3, min(12, round(math.sqrt(target * image.width / image.height))))
    rows = max(3, min(12, math.ceil(target / cols)))
    # Square cells, with transparent padding instead of stretching/cropping the subject.
    step = max(48, min(160, math.ceil(max(image.width / cols, image.height / rows))))
    canvas = Image.new("RGBA", (cols * step, rows * step))
    thumb = ImageOps.contain(image, canvas.size, method=Image.Resampling.LANCZOS)
    canvas.alpha_composite(
        thumb, ((canvas.width - thumb.width) // 2, (canvas.height - thumb.height) // 2)
    )
    alpha = canvas.getchannel("A").point(lambda a: 255 if a >= 16 else 0)
    indices = []
    for i in range(cols * rows):
        x, y = i % cols * step, i // cols * step
        # Include tab margins so thin strokes crossing a cell edge are not dropped.
        margin = math.ceil(step * 0.2)
        if alpha.crop(
            (
                max(0, x - margin),
                max(0, y - margin),
                min(canvas.width, x + step + margin),
                min(canvas.height, y + step + margin),
            )
        ).getbbox():
            indices.append(i)
    return canvas, {"cols": cols, "rows": rows, "indices": indices, "count": len(indices)}


def place(image, box, size=SIZE):
    width = max(1, round(box["width"] * size[0]))
    height = max(1, round(box["height"] * size[1]))
    thumb = ImageOps.contain(image, (width, height), method=Image.Resampling.LANCZOS)
    x = max(0, min(size[0] - thumb.width, round(box["x"] * size[0] - thumb.width / 2)))
    y = max(0, min(size[1] - thumb.height, round(box["y"] * size[1] - thumb.height / 2)))
    layer = Image.new("RGBA", size)
    layer.alpha_composite(thumb, (x, y))
    return layer, {
        "x": (x + thumb.width / 2) / size[0],
        "y": (y + thumb.height / 2) / size[1],
        "width": thumb.width / size[0],
        "height": thumb.height / size[1],
    }


def spacious_items(items):
    """Reserve scenery; each source uses at most 5% at eight or fewer sources.

    More sources share the 40% budget. Scale uniformly, never enlarge a source.
    This is independent of event grouping and puzzle density.
    """
    limit = SUBJECT_AREA_BUDGET / max(TARGET_MOTIFS, len(items))
    result = []
    for key, label, image, box in items:
        box = dict(box)
        factor = min(1, math.sqrt(limit / max(1e-9, box["width"] * box["height"])))
        box["width"] *= factor
        box["height"] *= factor
        box["x"] = max(box["width"] / 2, min(1 - box["width"] / 2, box["x"]))
        box["y"] = max(box["height"] / 2, min(1 - box["height"] / 2, box["y"]))
        result.append((key, label, image, box))
    return result


def compose(items, background=None):
    """items: (id, label, RGBA image, normalized center/size). Never redraw a source."""
    result = (
        Image.new("RGBA", SIZE)
        if background is None
        else ImageOps.fit(background.convert("RGBA"), SIZE)
    )
    groups = []
    scores = []
    for key, label, image, box in items:
        layer, bounds = place(image, box)
        result.alpha_composite(layer)
        scores.append(list(layer.getchannel("A").resize(GRID, Image.Resampling.BOX).getdata()))
        groups.append(
            {
                "id": key,
                "label": label,
                "bounds": bounds,
                "grid_cols": GRID[0],
                "grid_rows": GRID[1],
                "tiles": [],
            }
        )
    background_tiles = []
    for tile in range(GRID[0] * GRID[1]):
        owner = max(range(len(scores)), key=lambda i: scores[i][tile], default=None)
        if owner is None or scores[owner][tile] < 2:
            background_tiles.append(tile)
        else:
            groups[owner]["tiles"].append(tile)
    groups.append(
        {
            "id": "background",
            "label": "배경",
            "grid_cols": GRID[0],
            "grid_rows": GRID[1],
            "tiles": background_tiles,
        }
    )
    return result, groups
