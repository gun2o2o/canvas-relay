// Interpretation for types B and C. Coordinates here are still image pixels.
// Instance IDs, rather than filenames or diary text, carry the object identity.
export const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
export function blend(a, b, t) {
  const ch = (s) => Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t);
  return ch(16) * 65536 + ch(8) * 256 + ch(0);
}
export const shade = (c, f) => blend(c, f > 0 ? 0xffffff : 0, Math.abs(f));
export function random(seed) {
  let state = seed >>> 0;
  return () => (state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296;
}
export function mean(colors, fallback) {
  if (!colors.length) return fallback;
  let r = 0,
    g = 0,
    b = 0;
  for (const c of colors) {
    r += c >> 16;
    g += (c >> 8) & 255;
    b += c & 255;
  }
  return (
    Math.round(r / colors.length) * 65536 +
    Math.round(g / colors.length) * 256 +
    Math.round(b / colors.length)
  );
}
export const green = (c) =>
  ((c >> 8) & 255) > (c & 255) * 1.12 && ((c >> 8) & 255) > (c >> 16) * 0.84;
export const vivid = (c) =>
  Math.max(c >> 16, (c >> 8) & 255, c & 255) - Math.min(c >> 16, (c >> 8) & 255, c & 255) > 60;
const terrain = new Set(['surface', 'water', 'sky', 'ground', 'tree', 'mountain']);
const kinds = {
  1: 'person',
  2: 'bike',
  3: 'car',
  4: 'bike',
  5: 'plane',
  6: 'bus',
  7: 'train',
  8: 'truck',
  9: 'boat',
  16: 'bird',
  17: 'cat',
  18: 'dog',
  19: 'horse',
  20: 'sheep',
  21: 'cow',
  22: 'elephant',
  23: 'bear',
  24: 'zebra',
  25: 'giraffe',
  34: 'disc',
  37: 'ball',
  38: 'kite',
  41: 'board',
  64: 'plant',
};

function components(indices, width) {
  const unused = new Set(indices),
    groups = [];
  for (const start of unused) {
    const group = [start];
    unused.delete(start);
    for (let k = 0; k < group.length; k++) {
      const i = group[k],
        x = i % width;
      for (let v = -1; v <= 1; v++)
        for (let u = -1; u <= 1; u++) {
          if (x + u < 0 || x + u >= width) continue;
          const j = i + v * width + u;
          if (unused.delete(j)) group.push(j);
        }
    }
    groups.push(group);
  }
  return groups.sort((a, b) => b.length - a.length);
}

export function interpret({
  width: w,
  height: h,
  bytes,
  instances = bytes,
  labels,
  categories = [],
  actors = [],
  fine,
}) {
  const pixels = [],
    groups = labels.map(() => []),
    extras = new Map(),
    samples = {};
  let visible = 0,
    seed = 37;
  for (let i = 0; i < w * h; i++) {
    const k = i * 6,
      id = instances[k + 5],
      kind = labels[id],
      color = (bytes[k] << 16) | (bytes[k + 1] << 8) | bytes[k + 2];
    const solid = bytes[k + 3] >= 88;
    pixels.push({ id, kind, color, solid, depth: bytes[k + 4] / 255 });
    if (!solid) continue;
    visible++;
    seed = Math.imul(seed ^ color, 16777619);
    groups[id].push(i);
    (samples[kind] ??= []).push(color);
    const part = bytes[k + 5];
    if (part !== id) {
      if (!extras.has(part)) extras.set(part, []);
      extras.get(part).push(i);
    }
  }
  if (!visible) throw Error('그림에 보이는 부분이 없어요.');
  const isolated = visible < w * h * 0.86;
  const at = (x, y) =>
    pixels[clamp(Math.floor(y * h), 0, h - 1) * w + clamp(Math.floor(x * w), 0, w - 1)];
  const coverage = (kind) => (samples[kind]?.length || 0) / visible;
  const horizonRows = [];
  for (let x = 0; x < w; x++) {
    for (let y = Math.floor(h * 0.76); y >= 0; y--) {
      if (pixels[y * w + x].kind !== 'sky') continue;
      horizonRows.push((y + 1) / h);
      break;
    }
  }
  horizonRows.sort((a, b) => a - b);
  const horizon = isolated
    ? 0
    : clamp((horizonRows[Math.floor(horizonRows.length * 0.67)] ?? 0.17) + 0.065, 0.16, 0.7);
  const bodies = [],
    used = new Set();
  function subject(id, indices, kind) {
    let left = w,
      top = h,
      right = 0,
      bottom = 0,
      depth = 0;
    for (const i of indices) {
      const x = i % w,
        y = Math.floor(i / w);
      left = Math.min(x, left);
      top = Math.min(y, top);
      right = Math.max(x, right);
      bottom = Math.max(y, bottom);
      depth += pixels[i].depth;
    }
    const width = right - left + 1,
      height = bottom - top + 1;
    const points = indices.map((i) => ({
      x: ((i % w) - left + 0.5) / width,
      y: (Math.floor(i / w) - top + 0.5) / height,
      color: pixels[i].color,
      depth: pixels[i].depth,
    }));
    const colors = points.map((p) => p.color),
      color = mean(colors);
    const swatch = (start, end, fallback, select = () => true) =>
      mean(
        points.filter((p) => p.y >= start && p.y <= end && select(p.color)).map((p) => p.color),
        fallback
      );
    let model = kinds[categories[id]] || kind;
    const x = (left + right + 1) / 2 / w,
      y = (top + bottom + 1) / 2 / h;
    const decision = actors.find((item) => item.id === id);
    if (
      model === 'bird' &&
      (decision ? decision.kind === 'duck' : y >= horizon && coverage('water') > 0.05)
    )
      model = 'duck';
    if (model === 'flying') model = vivid(color) ? 'kite' : 'bird';
    if (model === 'structure' && (width > w * 0.8 || height < h * 0.07)) return;
    if (kind === 'flower' && indices.length > visible * 0.05 && !isolated) return;
    // Each group gets its own dense palette from inside the original mask.
    const detail = [];
    if (fine)
      for (const i of indices) {
        const px = i % w,
          py = Math.floor(i / w);
        for (let j = 0; j < 3; j++)
          for (let k = 0; k < 3; k++) {
            const o = 4 * ((py * 3 + j) * w * 3 + px * 3 + k);
            if (fine[o + 3] < 88) continue;
            detail.push({
              x: (px - left + (k + 0.5) / 3) / width,
              y: (py - top + (j + 0.5) / 3) / height,
              color: (fine[o] << 16) | (fine[o + 1] << 8) | fine[o + 2],
              depth: pixels[i].depth,
            });
          }
      }
    bodies.push({
      id,
      kind,
      model,
      x,
      y,
      action: decision?.action,
      detail,
      foot: (bottom + 1) / h,
      width: width / w,
      height: height / h,
      cols: width,
      rows: height,
      ratio: width / height,
      depth: depth / indices.length,
      color,
      points,
      swatch,
    });
    for (const i of indices) used.add(i);
  }
  for (const [id, indices] of groups.entries()) {
    const kind = labels[id];
    if (terrain.has(kind) || indices.length < 4) continue;
    // Separate two birds or two flowers that share a semantic mask, without
    // duplicating disconnected limbs of an individual person.
    if (['bird', 'flower', 'flying', 'cloud'].includes(kind)) {
      for (const piece of components(indices, w)) {
        if (piece.length >= Math.max(4, indices.length * 0.065)) subject(id, piece, kind);
      }
    } else subject(id, indices, kind);
  }
  for (const [id, indices] of extras) {
    if (indices.length < 4 || indices.some((i) => used.has(i))) continue;
    subject(id, indices, labels[id] || 'object');
  }
  if (isolated && !bodies.length) {
    const parts = components(
      pixels.flatMap((p, i) => (p.solid ? [i] : [])),
      w
    );
    for (const indices of parts)
      if (indices.length >= Math.min(4, visible)) subject(0, indices, 'object');
  }
  const source = (x, y) => {
    if (!fine) return at(x, y).color;
    const o =
      (clamp(Math.floor(y * h * 3), 0, h * 3 - 1) * w * 3 +
        clamp(Math.floor(x * w * 3), 0, w * 3 - 1)) *
      4;
    return (fine[o] << 16) | (fine[o + 1] << 8) | fine[o + 2];
  };
  return { w, h, seed, isolated, horizon, bodies, at, source, coverage, samples };
}
