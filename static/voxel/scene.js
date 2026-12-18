// Inverse orthographic projection. One grid step on the image is one voxel
// across. Along each sight line, the depth map places the block in 3D.
export const SOURCE_PITCH = 0.59;
const S = Math.sin(SOURCE_PITCH),
  C = Math.cos(SOURCE_PITCH);
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
const names = {
  person: '사람',
  animal: '동물',
  bird: '새',
  flying: '하늘 속 물체',
  boat: '배',
  ball: '공',
  vehicle: '탈것',
  cloud: '구름',
  flower: '꽃과 식물',
  object: '소재',
  water: '물결',
  tree: '나뭇잎',
};

function separate(plan) {
  const { width: w, height: h, bytes, labels } = plan;
  const groups = labels.map((kind, id) => ({
    kind,
    id,
    pixels: [],
    left: w,
    right: -1,
    top: h,
    bottom: -1,
  }));
  const holes = new Uint8Array(w * h);
  let visible = 0;
  for (let i = 0; i < w * h; i++) {
    if (bytes[i * 6 + 3] < 88) continue;
    visible++;
    const g = groups[bytes[i * 6 + 5]],
      x = i % w,
      y = Math.floor(i / w);
    if (!names[g.kind] || g.kind === 'tree' || g.kind === 'water') continue;
    g.left = Math.min(g.left, x);
    g.right = Math.max(g.right, x);
    g.top = Math.min(g.top, y);
    g.bottom = Math.max(g.bottom, y);
    g.pixels.push(i);
  }
  if (!visible) throw Error('그림에 보이는 부분이 없어요.');
  const actors = groups.filter(
    (g) =>
      g.pixels.length >= 4 &&
      !(g.kind === 'flower' && (g.right - g.left > w * 0.4 || g.pixels.length > w * h * 0.055))
  );
  if (!actors.length && visible < w * h * 0.86) {
    // A transparent diary subject still has a reliable silhouette even if
    // the category is unfamiliar to the detector.
    const g = { kind: 'object', pixels: [], left: w, right: -1, top: h, bottom: -1 };
    for (let i = 0; i < w * h; i++)
      if (bytes[i * 6 + 3] >= 88) {
        const x = i % w,
          y = Math.floor(i / w);
        g.pixels.push(i);
        g.left = Math.min(g.left, x);
        g.right = Math.max(g.right, x);
        g.top = Math.min(g.top, y);
        g.bottom = Math.max(g.bottom, y);
      }
    actors.push(g);
  }
  for (const g of actors) for (const i of g.pixels) holes[i] = 1;
  return { actors, holes, cutout: visible < w * h * 0.86 };
}

// Fill just the pixels hidden behind each moving subject. Prefer horizontal
// neighbors to continue shorelines, using vertical neighbors near the sides.
function background({ width: w, height: h, bytes }, holes, cutout) {
  const base = bytes.slice();
  for (let i = 0; i < w * h; i++) {
    if (!holes[i]) continue;
    if (cutout) {
      base[6 * i + 3] = 0;
      continue;
    }
    const x = i % w,
      y = Math.floor(i / w),
      near = [];
    for (const [step, limit] of [
      [-1, x],
      [1, w - x - 1],
      [-w, y],
      [w, h - y - 1],
    ]) {
      for (let d = 1; d <= limit; d++) {
        const j = i + step * d;
        if (holes[j] || bytes[j * 6 + 3] < 88) continue;
        const k = d < limit && !holes[j + step] ? j + step : j;
        near.push({ index: k * 6, weight: (Math.abs(step) === 1 ? 3 : 1) / d });
        break;
      }
    }
    if (!near.length) {
      base[i * 6 + 3] = 0;
      continue;
    }
    near.sort((a, b) => b.weight - a.weight);
    const total = near.reduce((a, p) => a + p.weight, 0);
    for (const c of [0, 1, 2, 4]) {
      base[i * 6 + c] = Math.round(
        near.reduce((a, p) => a + bytes[p.index + c] * p.weight, 0) / total
      );
    }
    base[i * 6 + 5] = bytes[near[0].index + 5];
  }
  return base;
}

function landscape(plan, base) {
  const { width: w, height: h, labels } = plan;
  const median = [];
  for (let y = 0; y < h; y++) {
    const row = [];
    for (let i = y * w; i < (y + 1) * w; i++) row.push(base[i * 6 + 4] / 255);
    median.push(row.sort((a, b) => a - b)[Math.floor(w * 0.3)]);
  }
  // A distant ridge stays upright. Nearer rows run toward the viewer,
  // except where the network sees a foreground surface rising off the floor.
  const horizon = median.findIndex((depth) => depth > 0.047);
  const steps = Math.round(
    clamp(
      h - (horizon < 0 ? h * 0.55 : horizon),
      h * 0.26,
      Math.min(h * 0.79, Math.max(w, h) * 0.65)
    )
  );
  const span = steps / S;
  const relief = new Float32Array(w * h);
  const projection = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const y = Math.floor(i / w),
      kind = labels[base[i * 6 + 5]],
      depth = base[i * 6 + 4] / 255;
    const floor = Math.max(0, steps - h + y);
    const raised = kind === 'tree' || kind === 'mountain' || kind === 'structure';
    const near = Math.max(0, depth - median[y]);
    const target = Math.max(depth ** 0.86 * steps, floor + near * steps * 0.5);
    const weight =
      kind === 'water' || kind === 'sky' ? 0 : kind === 'ground' ? 0.32 : raised ? 1 : 0.76;
    // Limit parallax in the far distance. In particular, hanging branches
    // and clouds must not raise the whole column of scenery beneath them.
    const cap =
      steps * 0.11 * clamp((y / h - 0.27) * 4, 0, 1) * clamp(1 - floor / (steps * 0.18), 0, 1);
    projection[i] = floor + Math.min(cap, Math.max(0, target - floor) * weight);
  }
  const row = new Float32Array(w);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let sum = 0,
        count = 0;
      for (let j = Math.max(0, x - 2); j <= Math.min(w - 1, x + 2); j++) {
        const weight = 3 - Math.abs(j - x);
        sum += weight * projection[y * w + j];
        count += weight;
      }
      row[x] = Math.max(y ? relief[i - w] : 0, Math.round(sum / count));
    }
    // One-step slopes bound lateral discontinuities at depth edges.
    for (let x = 1; x < w; x++) row[x] = Math.min(row[x], row[x - 1] + 1);
    for (let x = w - 2; x >= 0; x--) row[x] = Math.min(row[x], row[x + 1] + 1);
    relief.set(row, y * w);
  }
  for (let x = 0; x < w; x++) {
    let front = steps;
    for (let y = h - 1; y >= 0; y--) {
      const i = y * w + x;
      front = clamp(relief[i], front - 1, front);
      relief[i] = front / S;
    }
  }
  return { span, relief };
}

// Thickness from distance to the silhouette. The front retains the colors
// and projection of the painting. Interior voxels round out the side view.
function thickness({ width: w, height: h, bytes }) {
  const dist = new Uint8Array(w * h);
  const same = (i, j) => bytes[j * 6 + 3] >= 88 && bytes[i * 6 + 5] === bytes[j * 6 + 5];
  for (let i = 0; i < w * h; i++)
    dist[i] =
      1 + Math.min(i % w && same(i, i - 1) ? dist[i - 1] : 0, same(i, i - w) ? dist[i - w] : 0);
  for (let i = w * h - 1; i >= 0; i--)
    dist[i] = Math.min(
      dist[i],
      1 +
        Math.min((i + 1) % w && same(i, i + 1) ? dist[i + 1] : 0, same(i, i + w) ? dist[i + w] : 0)
    );
  return dist;
}

export function makeScene(plan) {
  const { width: w, height: h, labels, bytes } = plan;
  const { actors, holes, cutout } = separate(plan);
  const base = background(plan, holes, cutout);
  const { span, relief } = landscape(plan, base);
  const unit = 18 / Math.max(w, h),
    dist = thickness(plan);
  const fixed = [],
    moving = [],
    parts = [],
    water = [],
    leaves = [],
    motions = new Set();
  const middle = cutout ? 0 : span / 2;
  function block(out, data, i, y, z, dy, dz, light = 0.3) {
    const offset = out.length,
      at = i * 6;
    out.push(
      ((i % w) - (w - 1) / 2) * unit,
      y * unit,
      (z - middle) * unit,
      unit,
      dy * unit,
      dz * unit,
      1,
      0,
      data[at] / 255,
      data[at + 1] / 255,
      data[at + 2] / 255,
      light
    );
    return offset;
  }
  // For a complete painting, front and rear edges of each step project
  // exactly to the two row boundaries at SOURCE_PITCH.
  for (let i = 0; i < w * h; i++) {
    if (base[i * 6 + 3] < 88) continue;
    const row = Math.floor(i / w),
      up = h - row - 1,
      kind = labels[base[i * 6 + 5]];
    let front = row === h - 1 ? span : relief[i + w],
      rear = relief[i];
    const top = (up + 1 - (span - rear) * S) / C;
    const bottom = (up - (span - front) * S) / C;
    const wet = kind === 'water' && !cutout;
    const leaf = (kind === 'tree' || kind === 'flower') && row < h * 0.82;
    let y = top,
      z = front,
      dy = Math.max(0.94, top - bottom),
      dz = Math.max(1, front - rear);
    if (cutout) {
      z = (base[i * 6 + 4] / 255 - 0.5) * Math.min(w, h) * 0.32;
      dy = 1 / C;
      dz = 1 + Math.min(9, dist[i] * 0.66);
      y = (up + 1 + z * S) / C;
    } else if (front - rear > 0.1) {
      // Solid supporting columns stop the hillside opening up when rotated.
      // Recess the support slightly so a vertical stack of painted faces
      // directly below this tread is never hidden by a coplanar column.
      z -= 0.035;
      dy = top + 3.6;
    } else {
      dz = 1 / S + 0.04;
      dy += 0.04;
    }

    const offset = block(
      wet || leaf ? moving : fixed,
      base,
      i,
      y - dy / 2,
      z - dz / 2,
      dy,
      dz,
      kind === 'sky' ? 0.7 : 0.27
    );
    if (wet) water.push({ offset, x: i % w, row });
    if (leaf) leaves.push({ offset, x: i % w, row });
  }
  if (water.length) motions.add(names.water);
  if (leaves.length) motions.add(names.tree);

  for (const g of actors) {
    const { kind, bottom, left, right, top, pixels } = g;
    const cx = Math.round((left + right) / 2),
      foot = bottom * w + cx;
    const air = kind === 'cloud' || kind === 'flying' || (kind === 'bird' && bottom < h * 0.55);
    const afloat = kind === 'boat' || (kind === 'bird' && !air && water.length > 0);
    const start = moving.length;
    const depth = pixels.reduce((n, i) => n + bytes[i * 6 + 4] / 255, 0) / pixels.length;
    const anchor = cutout
      ? (depth - 0.5) * Math.min(w, h) * 0.32 + 2
      : Math.max(
          relief[foot] + 1.4,
          Math.min(relief[foot] + span * 0.08, depth * span),
          air ? span * 0.14 : 0
        );
    for (const i of pixels) {
      const thick = Math.min(15, dist[i] * 1.44);
      const z = anchor + Math.round((bytes[i * 6 + 4] / 255 - depth) * 4) + thick * 0.48;
      const y = (h - Math.floor(i / w) - 0.68 - ((cutout ? 0 : span) - z) * S) / C;
      block(moving, bytes, i, y, z - (thick + 1) / 2, 1.12 / C, 1 + thick, 0.36);
    }
    parts.push({
      kind,
      start,
      end: moving.length,
      air,
      afloat,
      cx,
      top,
      bottom,
      pixels,
      travel: Math.min(w * 0.062, (right - left + 1) * 0.38, left + 0.5, w - right - 0.5),
    });
    motions.add(names[kind]);
  }

  const rest = new Float32Array(moving),
    live = rest.slice();
  const rain = new Float32Array(210 * 12),
    empty = new Float32Array();
  function animate(t, weather) {
    for (const { offset: o, x, row } of water) {
      const wave =
        Math.sin(x * 0.33 + row * 0.7 - t * 2.8) + 0.65 * Math.sin(x * 0.14 - row * 1.65 + t * 1.5);
      live[o + 1] = rest[o + 1] + unit * 0.15 * wave;
      const sparkle = Math.max(0, wave - 1.23) * 0.25;
      for (let c = 8; c <= 10; c++) live[o + c] = rest[o + c] + sparkle;
    }
    for (const { offset: o, x, row } of leaves) {
      live[o + 1] = rest[o + 1] + unit * 0.14 * Math.sin(x * 0.27 + t * 2 + row * 0.21);
    }
    for (const g of parts) {
      const { kind, start, end, air, afloat, travel, top, bottom, pixels, cx } = g;
      const phase = cx * 0.24,
        cycle = t * (air ? 0.82 : 0.61) + phase;
      const drift = Math.sin(cycle),
        bounce = Math.sin(t * 2.7 + phase);
      const walking = ['person', 'animal', 'vehicle'].includes(kind);
      const range = travel * (cutout ? 0.24 : 1);
      const dx = range * drift * (air || afloat ? 1 : walking ? 0.56 : 0);
      const dz = range * Math.cos(cycle) * (air ? 0.48 : afloat ? 0.31 : walking ? 0.2 : 0);
      const turn = air || afloat || walking ? Math.sin(cycle) * (cutout ? 0.045 : 0.16) : 0;
      const cos = Math.cos(turn),
        sin = Math.sin(turn);
      const pivotX = unit * (cx - (w - 1) * 0.5),
        pivotZ = rest[start + 2];
      const lift = air
        ? 1.5 * Math.sin(t * 1.67 + phase)
        : afloat
          ? 0.46 * bounce
          : kind === 'ball'
            ? Math.abs(Math.sin(t * 2.6)) * 2.4
            : walking
              ? 0.34 * Math.abs(Math.sin(t * 5 + phase))
              : 0;
      for (let o = start; o < end; o += 12) {
        const i = pixels[(o - start) / 12],
          height = (bottom - Math.floor(i / w)) / Math.max(1, bottom - top);
        const sway = kind === 'flower' || kind === 'object' ? height * bounce * 0.86 : 0;
        const flap =
          kind === 'bird' && air ? Math.abs((i % w) - cx) * 0.2 * Math.sin(t * 5 + phase) : 0;
        const step =
          walking && kind !== 'vehicle' && height < 0.24
            ? (i % w < cx ? 1 : -1) * (0.24 - height) * Math.sin(t * 5 + phase) * 2
            : 0;
        const x = rest[o] - pivotX,
          z = rest[o + 2] - pivotZ;
        live[o] = pivotX + cos * x + sin * z + unit * (dx + sway + step);
        live[o + 2] = pivotZ + cos * z - sin * x + unit * dz;
        live[o + 6] = cos;
        live[o + 7] = sin;
        live[o + 1] = rest[o + 1] + unit * (lift + flap);
      }
    }
    if (weather === 'rain') {
      for (let i = 0; i < rain.length / 12; i++) {
        const y = (i * 3.771 + t * 13) % 22;
        rain.set(
          [
            ((i * 7.572) % 18) - 9,
            19 - y,
            ((i * 3.741) % 18) - 9,
            0.023,
            0.25,
            0.023,
            1,
            0,
            0.65,
            0.79,
            0.96,
            0.85,
          ],
          i * 12
        );
      }
    }
    return [live, weather === 'rain' ? rain : empty];
  }
  return { fixed: new Float32Array(fixed), rest, animate, motions: [...motions] };
}
