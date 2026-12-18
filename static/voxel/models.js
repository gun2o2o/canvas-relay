// Solid local-space models. Feet, keels and stems meet y=0, local +Z faces
// forward. Each model is parameterized by its own source colors and proportions.
import { blend, shade, clamp, mean, green, vivid } from './objects.js';

const dark = 0x28202b,
  cream = 0xffedcf,
  white = 0xfff6df;

const cloth = (c) => vivid(c) && !green(c);

function person(b) {
  const hair = shade(b.swatch(0, 0.21, 0x513227), -0.52);
  const skin = blend(
    b.swatch(0.17, 0.38, 0xe8b285, (c) => c >> 16 > (c & 255) * 1.28),
    0xffbd87,
    0.64
  );
  const fabric = b.swatch(0.35, 0.7, b.swatch(0.32, 0.7, b.color), cloth);
  const shirt = fabric >> 16 > (fabric & 255) * 1.64 ? blend(fabric, 0xffbb32, 0.46) : fabric;
  const pants = shade(b.swatch(0.7, 0.92, 0x506184), -0.38);
  const long = b.ratio < 0.55,
    shoe = shade(pants, -0.46);
  return (box, t, amount = 1) => {
    const step = Math.sin(t) * amount,
      bob = 0.014 * Math.abs(step);
    const part = (x, y, z, w, h, d, c) => box(x, y + bob, z, w, h, d, c);
    part(0, 0.467, 0, 0.316, 0.34, 0.23, shirt);
    part(0, 0.339, 0, 0.32, 0.064, 0.235, shade(shirt, -0.2));
    part(0, 0.61, 0, 0.16, 0.09, 0.19, skin);
    part(0, 0.79, 0.018, 0.432, 0.35, 0.405, skin);
    part(0, 0.96, -0.01, 0.48, 0.124, 0.46, hair);
    part(0, 1.026, -0.014, 0.352, 0.04, 0.34, shade(hair, 0.08));
    part(0, 0.809, -0.16, 0.466, long ? 0.36 : 0.24, 0.161, hair);
    part(-0.08, 0.902, 0.221, 0.251, 0.094, 0.052, hair);
    part(0.148, 0.879, 0.216, 0.098, 0.143, 0.06, hair);
    part(-0.06, 0.875, 0.231, 0.067, 0.053, 0.034, shade(hair, 0.09));
    if (long) part(0, 0.741, -0.257, 0.197, 0.194, 0.088, hair);
    else part(0.075, 1.057, -0.019, 0.129, 0.05, 0.097, hair);
    part(0, 0.683, 0.224, 0.064, 0.016, 0.014, 0xb75a40);
    part(0, 0.567, 0.119, 0.097, 0.054, 0.015, cream);
    for (const s of [-1, 1]) {
      part(s * 0.214, 0.873, -0.018, 0.052, 0.14, 0.35, hair);
      part(s * 0.227, 0.757, 0.014, 0.057, 0.082, 0.082, skin);
      part(s * 0.093, 0.771, 0.226, 0.045, 0.066, 0.026, dark);
      part(s * 0.139, 0.712, 0.224, 0.056, 0.028, 0.019, 0xf28b6a);
      if ((b.gesture === 'wave' && s === 1) || b.gesture === 'dance' || b.gesture === 'jump') {
        const swing = 0.105 * Math.sin(t);
        part(s * 0.228, 0.585, 0, 0.102, 0.17, 0.14, shirt);
        part(s * (0.31 + swing * 0.45), 0.69, 0, 0.093, 0.13, 0.1, skin);
        part(s * (0.34 + swing), 0.78, 0, 0.096, 0.105, 0.11, skin);
      } else {
        part(s * 0.203, 0.517, -step * s * 0.039, 0.101, 0.17, 0.161, shade(shirt, -0.07));
        part(s * 0.203, 0.398, -step * s * 0.083, 0.086, 0.109, 0.117, skin);
      }
      const kick = b.gesture === 'kick' && s === 1 ? Math.max(0, Math.sin(t)) : 0;
      part(s * 0.086, 0.269, s * step * 0.026, 0.144, 0.146, 0.187, pants);
      const up = Math.max(0, Math.cos(t) * s) * amount * 0.048 + kick * 0.1;
      box(s * 0.086, 0.151 + up, s * step * 0.064 + kick * 0.085, 0.115, 0.154, 0.14, skin);
      box(s * 0.086, 0.059 + up, 0.025 + s * step * 0.083 + kick * 0.18, 0.136, 0.106, 0.206, shoe);
      box(s * 0.086, 0.014 + up, 0.025 + s * step * 0.083 + kick * 0.18, 0.14, 0.028, 0.212, cream);
    }
  };
}

function animal(b) {
  const cat = b.model === 'cat',
    big = b.model === 'elephant',
    tall = b.model === 'horse' || b.model === 'giraffe';
  const fur = b.swatch(0.08, 0.83, b.color, (c) => !green(c)),
    patch = shade(fur, -0.23);
  const muzzle = blend(fur, cream, 0.53),
    ear = shade(fur, -0.28);
  const neck = tall ? (b.model === 'giraffe' ? 0.64 : 0.23) : 0;
  const markings = ['cow', 'giraffe', 'zebra'].includes(b.model);
  return (box, t, amount = 1) => {
    const stride = Math.sin(t) * amount,
      bob = Math.abs(stride) * 0.025;
    const body = (x, y, z, w, h, d, c) => box(x, y + bob, z, w, h, d, c);
    const dip = b.action === 'sniff' ? 0.08 * (Math.cos(t * 0.52) - 1) : 0.027 * Math.sin(t * 2);
    const head = (x, y, z, w, h, d, c) => body(x, y + neck + dip, z, w, h, d, c);
    body(0, 0.399, -0.053, 0.49, 0.379, 0.78, fur);
    body(0, 0.552, -0.045, 0.37, 0.14, 0.65, shade(fur, 0.09));
    body(0, 0.395, 0.317, 0.274, 0.28, 0.102, muzzle);
    if (tall) body(0, 0.612 + neck * 0.5, 0.25, 0.264, neck + 0.39, 0.245, fur);
    head(0, 0.707, 0.337, 0.53, 0.425, 0.483, fur);
    head(0, 0.919, 0.337, 0.409, 0.058, 0.376, shade(fur, 0.09));
    head(0, 0.632, 0.603, 0.291, 0.18, 0.165, muzzle);
    head(0, 0.694, 0.688, 0.132, 0.081, 0.047, dark);
    if (big) {
      for (let i = 0; i < 5; i++)
        head(0.054 * Math.sin(t + i * 0.3), 0.58 - i * 0.082, 0.688, 0.128, 0.091, 0.126, fur);
    } else if (!cat && !tall) head(0, 0.53, 0.659, 0.098, 0.081, 0.06, 0xf68181);
    for (const s of [-1, 1]) {
      head(s * 0.128, 0.773, 0.58, 0.062, 0.081, 0.028, dark);
      head(s * 0.128 - 0.009, 0.791, 0.597, 0.021, 0.02, 0.009, white);
      if (cat || tall) {
        head(s * 0.183, 0.964, 0.305, 0.126, 0.152, 0.14, ear);
        head(s * 0.206, 1.057, 0.305, 0.069, 0.08, 0.13, ear);
        head(s * 0.183, 0.98, 0.38, 0.06, 0.083, 0.021, 0xe49787);
      } else {
        head(
          s * (big ? 0.32 : 0.26),
          0.79,
          0.315,
          big ? 0.25 : 0.132,
          big ? 0.44 : 0.269,
          0.268,
          ear
        );
        head(s * 0.272, 0.686, 0.344, 0.124, 0.12, 0.187, patch);
      }
      for (const leg of [-1, 1]) {
        const step = stride * s * leg,
          lift = Math.max(0, Math.cos(t) * s * leg) * amount * 0.067;
        box(s * 0.152, 0.184 + lift, leg * 0.253 - 0.058 + 0.04 * step, 0.139, 0.262, 0.162, patch);
        box(
          s * 0.152,
          0.062 + lift,
          leg * 0.253 - 0.028 + 0.062 * step,
          0.153,
          0.127,
          0.196,
          muzzle
        );
      }
      if (markings)
        for (let n = 0; n < 3; n++)
          body(
            s * 0.246,
            0.4 + 0.044 * (n % 2),
            -0.29 + n * 0.21,
            0.018,
            0.197,
            0.094,
            shade(patch, -0.51)
          );
    }
    for (let j = 0; j < 5; j++)
      body(
        Math.sin(t * 1.5 - j * 0.27) * 0.043 * j,
        0.468 + j * 0.053,
        -0.443 - j * 0.045,
        0.102,
        0.124,
        0.108,
        j === 4 ? muzzle : fur
      );
  };
}

function bird(b) {
  const duck = b.model === 'duck',
    back = duck ? blend(b.color, 0x735040, 0.48) : blend(b.color, white, 0.65);
  const plumage = duck ? b.swatch(0, 0.39, back, green) : shade(back, 0.25);
  const wing = shade(back, -0.17);
  return (box, t) => {
    box(0, 0.211, 0, 0.435, 0.269, 0.59, back);
    box(0, 0.128, 0.045, 0.339, 0.159, 0.521, cream);
    box(0, 0.266, -0.326, 0.28, 0.108, 0.212, wing);
    box(0, 0.319, -0.418, 0.206, 0.082, 0.113, shade(wing, -0.32));
    box(0, 0.337, 0.19, 0.21, 0.195, 0.188, white);
    box(0, 0.447, 0.249, 0.262, 0.245, 0.259, plumage);
    box(0, 0.565, 0.24, 0.207, 0.053, 0.203, shade(plumage, 0.13));
    box(0, 0.399, 0.413, 0.185, 0.075, 0.123, 0xffab2c);
    for (const s of [-1, 1]) {
      box(s * 0.127, 0.479, 0.308, 0.027, 0.047, 0.043, 0x291e22);
      if (duck) {
        box(s * 0.204, 0.244, -0.062, 0.091, 0.167, 0.423, wing);
        box(s * 0.212, 0.3, -0.062, 0.079, 0.063, 0.292, cream);
        box(s * 0.239, 0.249, -0.169, 0.041, 0.064, 0.168, 0x395c80);
        box(s * 0.106, 0.04, -0.042 + s * Math.sin(t * 5) * 0.07, 0.086, 0.079, 0.14, 0xe79625);
      } else {
        for (let i = 0; i < 6; i++) {
          const rise = Math.sin(t * 5.3 - i * 0.23) * 0.071;
          box(
            s * (0.245 + i * 0.119),
            0.264 + (i + 1) * rise,
            0.003 - i * 0.031,
            0.151,
            0.141,
            0.387 - i * 0.041,
            i >= 4 ? wing : white
          );
        }
      }
    }
  };
}

function boat(b) {
  const body = b.swatch(0.12, 0.92, b.color, vivid),
    paper = shade(body, 0.34),
    inside = shade(body, -0.24);
  return (box) => {
    // Folded paper hull. Both faces and the inside of the bow are modeled.
    for (let n = 0; n < 6; n++) {
      const distance = 0.099 + n * 0.025;
      for (const s of [-1, 1]) {
        box(
          0,
          n * 0.052 + 0.026,
          s * distance,
          0.61 + 0.081 * n,
          0.06,
          0.058,
          s > 0 ? body : shade(body, -0.08)
        );
        box(s * (0.277 + n * 0.041), n * 0.052 + 0.026, 0, 0.074, 0.062, distance * 2, inside);
      }
    }
    box(0, 0.039, 0, 0.61, 0.078, 0.216, body);
    for (let i = 0; i < 7; i++)
      box(0, 0.147 + i * 0.068, 0, 0.54 - i * 0.069, 0.071, 0.234 - i * 0.026, paper);
    for (const s of [-1, 1])
      for (let i = 0; i < 3; i++)
        box(
          s * (0.402 + i * 0.043),
          0.322 + i * 0.043,
          0,
          0.195 - i * 0.061,
          0.054,
          0.428 - i * 0.126,
          body
        );
  };
}

function craft(b) {
  const c = b.color;
  return (box, t) => {
    if (b.model === 'plane') {
      box(0, 0.25, 0, 0.22, 0.23, 1, shade(c, 0.25));
      box(0, 0.26, 0.041, 1.1, 0.07, 0.226, c);
      box(0, 0.39, -0.39, 0.08, 0.24, 0.18, c);
      box(0, 0.23, -0.4, 0.51, 0.05, 0.12, c);
      box(0, 0.31, 0.41, 0.21, 0.09, 0.21, 0x3a5267);
      return;
    }
    for (let i = -4; i <= 4; i++) {
      const span = (5 - Math.abs(i)) * 0.086;
      for (const s of [-1, 1])
        box(
          (s * span) / 2,
          0.57 + i * 0.115,
          0.05 - Math.abs(i) * 0.027,
          span,
          0.119,
          0.087,
          s * Math.sign(i) > 0 ? shade(c, 0.28) : c
        );
    }
    box(0, 0.57, -0.049, 0.041, 1.058, 0.045, 0x7b4d33);
    box(0, 0.57, -0.043, 0.839, 0.046, 0.04, 0x7b4d33);
    for (let n = 0; n < 11; n++) {
      const x = 0.17 * Math.sin(t * 3 - n * 0.38) * (n / 11);
      box(
        x,
        0.026 - n * 0.064,
        -n * 0.046,
        n % 4 === 1 ? 0.175 : 0.075,
        0.081,
        0.073,
        n % 4 === 1 ? 0xffca46 : c
      );
    }
  };
}

function vehicle(b) {
  const c = b.swatch(0.22, 0.84, b.color, vivid),
    long = ['train', 'bus', 'truck'].includes(b.model);
  return (box) => {
    if (b.model === 'bike') {
      for (const s of [-1, 1])
        for (let n = 0; n < 12; n++) {
          const a = (Math.PI * n) / 6;
          box(
            0,
            0.17 + 0.141 * Math.cos(a),
            s * 0.34 + 0.141 * Math.sin(a),
            0.065,
            0.083,
            0.083,
            dark
          );
        }
      box(0, 0.272, 0, 0.082, 0.126, 0.69, c);
      box(0, 0.385, -0.135, 0.138, 0.148, 0.129, dark);
      box(0, 0.424, 0.31, 0.082, 0.48, 0.072, c);
      box(0, 0.654, 0.31, 0.4, 0.056, 0.08, dark);
      return;
    }
    box(0, 0.263, 0, 0.576, 0.249, 1.04, c);
    box(0, 0.468, -0.046, 0.49, long ? 0.363 : 0.216, long ? 0.94 : 0.61, 0x385777);
    box(0, long ? 0.657 : 0.582, -0.046, 0.523, 0.067, long ? 0.95 : 0.647, shade(c, 0.13));
    for (const s of [-1, 1]) {
      box(s * 0.181, 0.29, 0.529, 0.131, 0.078, 0.037, 0xffde85, 0.65);
      box(s * 0.19, 0.27, -0.53, 0.097, 0.069, 0.037, 0xff4936);
      box(s * 0.245, 0.45, 0, 0.042, 0.213, 0.043, c);
      for (const v of [-1, 1]) {
        box(s * 0.288, 0.122, v * 0.313, 0.105, 0.242, 0.242, dark);
        box(s * 0.338, 0.122, v * 0.313, 0.016, 0.123, 0.123, 0xaab5c7);
      }
    }
  };
}

function building(b) {
  const c = b.color,
    roof = shade(b.swatch(0, 0.31, shade(c, -0.3)), -0.2);
  const width = clamp(b.ratio, 0.6, 1.45),
    depth = width * 0.77;
  return (box) => {
    box(0, 0.047, 0, width + 0.048, 0.094, depth + 0.048, shade(c, -0.35));
    box(0, 0.39, 0, width, 0.678, depth, c);
    for (let i = 0; i < 6; i++) {
      box(
        0,
        0.733 + i * 0.062,
        0,
        width + 0.111 - i * width * 0.158,
        0.072,
        depth + 0.126,
        i % 2 ? shade(roof, 0.08) : roof
      );
    }
    for (const s of [-1, 1]) {
      for (const v of [-1, 1]) {
        box(s * width * 0.49, 0.405, v * depth * 0.49, 0.06, 0.673, 0.064, shade(c, -0.38));
        box(
          s * width * 0.503,
          0.439,
          v * depth * 0.21,
          0.036,
          0.213,
          depth * 0.228,
          shade(c, -0.48)
        );
        box(
          s * (width * 0.5 + 0.023),
          0.439,
          v * depth * 0.21,
          0.025,
          0.159,
          depth * 0.174,
          0xffdb82,
          0.65
        );
        box(
          v * width * 0.27,
          0.436,
          s * depth * 0.502,
          width * 0.203,
          0.207,
          0.042,
          shade(c, -0.46)
        );
        box(
          v * width * 0.27,
          0.436,
          s * (depth * 0.5 + 0.023),
          width * 0.156,
          0.153,
          0.024,
          0xffcd79,
          0.66
        );
      }
    }
    box(0, 0.251, depth * 0.51, width * 0.205, 0.408, 0.076, 0x694434);
    box(0.049, 0.242, depth * 0.51 + 0.046, 0.033, 0.038, 0.027, 0xffc955);
  };
}

export function blossom(box, color) {
  box(0, 0.185, 0, 0.073, 0.37, 0.073, 0x458347);
  box(-0.082, 0.161, 0, 0.153, 0.087, 0.086, 0x73ab4b);
  box(0.086, 0.236, 0, 0.15, 0.073, 0.099, 0x65a34b);
  box(0, 0.408, 0, 0.176, 0.158, 0.176, 0xffc441);
  for (const s of [-1, 1]) {
    box(s * 0.141, 0.397, 0, 0.142, 0.097, 0.177, color);
    box(0, 0.396, s * 0.141, 0.177, 0.098, 0.142, shade(color, 0.09));
  }
}

function round(b) {
  const color = b.swatch(0, 1, b.color, vivid);
  return (box) => {
    for (let y = -3; y <= 3; y++)
      for (let x = -3; x <= 3; x++) {
        const z = Math.floor(Math.sqrt(12.2 - x * x - y * y));
        if (!Number.isFinite(z)) continue;
        const c = y > 0 && x === -1 ? shade(color, 0.2) : color;
        box(x / 7, 0.5 + y / 7, 0, 1 / 7, 1 / 7, (2 * z + 1) / 7, c);
      }
  };
}

// Unknown categories keep their measured silhouette and palette. Fit a solid
// elliptical cross section to each horizontal run. Depth shifts its spine.
// The visible and hidden halves narrow at the edges, including the back.
function volume(b, fine = false) {
  const dense = fine && b.detail.length;
  const factor = Math.min(dense ? 3 : 1, (fine ? 56 : 22) / Math.max(b.cols, b.rows));
  const w = Math.max(1, Math.round(b.cols * factor)),
    h = Math.max(1, Math.round(b.rows * factor));
  const rows = Array.from({ length: h }, () => Array.from({ length: w }, () => []));
  for (const p of dense ? b.detail : b.points)
    rows[Math.floor(p.y * h)][Math.floor(p.x * w)].push(p);
  const cells = [],
    unit = 1 / Math.max(w, h);
  for (const [y, row] of rows.entries()) {
    let x = 0;
    while (x < w) {
      if (!row[x].length) {
        x++;
        continue;
      }
      const left = x;
      while (x < w && row[x].length) x++;
      const span = x - left;
      for (let j = left; j < x; j++) {
        const points = row[j],
          depth = points.reduce((a, p) => a + p.depth, 0) / points.length;
        const delta = (2 * (j - left + 0.5)) / span - 1;
        const radius = Math.max(
          1,
          Math.round(Math.sqrt(1 - delta * delta) * Math.min(fine ? 18 : 7, span * 0.43))
        );
        const c = mean(points.map((p) => p.color));
        cells.push([
          (j + 0.5 - w / 2) * unit,
          (h - y - 0.5) * unit,
          (depth - b.depth) * 0.14,
          unit,
          unit,
          (2 * radius - 1) * unit,
          c,
        ]);
      }
    }
  }
  return (box) => {
    for (const cell of cells) box(...cell);
  };
}

export function modelFor(b, fine = false) {
  switch (b.model) {
    case 'person':
      return person(b);
    case 'duck':
    case 'bird':
      return bird(b);
    case 'boat':
      return boat(b);
    case 'ball':
      return round(b);
    case 'plane':
    case 'kite':
      return craft(b);
    case 'structure':
      return building(b);
    case 'flower':
    case 'plant':
      return (box) =>
        blossom(
          box,
          b.swatch(0, 0.73, b.color, (c) => !green(c))
        );
    case 'cloud':
      return (box) => {
        box(0, 0.16, 0, 0.98, 0.305, 0.414, shade(b.color, 0.43));
        box(-0.102, 0.31, 0.012, 0.46, 0.237, 0.284, shade(b.color, 0.6));
        box(0.101, 0.162, 0.138, 0.533, 0.176, 0.305, shade(b.color, 0.5));
      };
    default:
      if (b.kind === 'animal') return animal(b);
      if (b.kind === 'vehicle' && b.model !== 'board') return vehicle(b);
      return volume(b, fine);
  }
}
