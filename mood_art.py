"""Shared layout and transparent foreground for gallery paintings and voxel previews."""

from io import BytesIO
from math import ceil, sqrt

from PIL import Image, ImageOps

REGIONS = {
    "sky": (0.05, 0.01, 0.95, 0.22),
    "land": (0.05, 0.35, 0.95, 0.82),
    "water": (0.06, 0.84, 0.68, 0.99),
}


def cells(n, region, size):
    left, top, right, bottom = region
    width, height = size
    span_x, span_y = (right - left) * width, (bottom - top) * height
    cols = min(n, max(1, round(sqrt(n * span_x / span_y))))
    rows = ceil(n / cols)
    dy = span_y / rows
    short_row, extra = divmod(n, rows)
    for row in range(rows):
        used = short_row + (row < extra)
        dx = span_x / used
        # A little depth across the meadow keeps feet at different heights.
        # Insets keep each silhouette entirely inside its own area.
        for col in range(used):
            depth = (0, 0.09, -0.07, 0.04, -0.04)[(col + row * 2) % 5]
            x = left * width + (col + 0.5 + depth / 2) * dx
            baseline = top * height + (row + 0.84 + depth) * dy
            scale = 0.90 + 0.10 * (row + 1) / rows + depth / 2
            yield (
                x,
                baseline,
                (
                    max(1, round(min(width * 0.235, dx * 0.85) * scale)),
                    max(1, round(min(height * 0.22, dy * 0.74) * scale)),
                ),
            )


def normalized_items(ids, region, size):
    w, h = size
    for key, (x, base, (bw, bh)) in zip(ids, cells(len(ids), region, size)):
        yield {
            "source_id": key,
            "x": x / w,
            "y": (base - bh / 2) / h,
            "width": bw / w,
            "height": bh / h,
        }


def foreground(c, items, size):
    """The same centered contain geometry as the draggable cutouts in the browser."""
    layer = Image.new("RGBA", size)
    for box in items:
        key = box["source_id"]
        raw = c.execute("SELECT image FROM diary_segments WHERE id=?", (key,)).fetchone()[0]
        with Image.open(BytesIO(raw)) as image:
            art = ImageOps.contain(
                image.convert("RGBA"),
                (max(1, round(box["width"] * size[0])), max(1, round(box["height"] * size[1]))),
                method=Image.Resampling.LANCZOS,
            )
        xy = (round(box["x"] * size[0] - art.width / 2), round(box["y"] * size[1] - art.height / 2))
        layer.alpha_composite(art, xy)
    return layer
