import { interpret, clamp, shade } from './objects.js';
import { modelFor } from './models.js';
import { terrain } from './terrain.js';
import { fineModel } from './fine.js';
import { planMotion, pose, verbs } from './motion.js';

const names = {
  person: '사람',
  animal: '동물',
  bird: '새',
  duck: '오리',
  kite: '연',
  boat: '배',
  flying: '하늘 속 물체',
  ball: '공',
  vehicle: '탈것',
  cloud: '구름',
  flower: '꽃',
  object: '소재',
  structure: '건물',
};

function placeBodies(map, land, fine) {
  const { width, length } = land;
  // Put the largest objects down first, so clusters can spread out without
  // losing the left-to-right arrangement of the source.
  const order = [...map.bodies].sort((a, b) => b.height * b.width - a.height * a.width);
  return order.map((b) => {
    const { kind, model } = b;
    const air = ['bird', 'kite', 'plane', 'cloud'].includes(model) || kind === 'flying';
    const aquatic =
      b.action === 'swim' ||
      model === 'duck' ||
      model === 'boat' ||
      (b.kind === 'flower' && map.coverage('water') > 0.33);
    const swim = aquatic && land.water.length > 0;
    const walk = kind === 'person' || kind === 'animal' || kind === 'vehicle';
    const size =
      (model === 'person'
        ? clamp(b.height * 11, 1.5, 3.42)
        : model === 'ball'
          ? clamp(b.width * width, 0.57, 1.76)
          : model === 'bird'
            ? clamp(b.width * width * 0.58, 0.82, 1.93)
            : model === 'duck'
              ? clamp(b.width * width * 0.87, 1.75, 3.45)
              : model === 'boat'
                ? clamp(b.width * width * 1.4, 1.8, 3.24)
                : kind === 'animal'
                  ? clamp(b.height * 11, 1.69, 3.24)
                  : model === 'structure'
                    ? clamp(b.height * 12.5, 2.55, 5.65)
                    : kind === 'flower'
                      ? clamp(b.width * width * 0.56, 0.96, 2.21)
                      : clamp(Math.max(b.height * 11, b.width * width), 1.35, 3.91)) *
      (map.scale || 1);
    const x = (b.x - 0.5) * width * (map.isolated ? 0.84 : 0.94);
    const v = (b.foot - map.horizon) / (1 - map.horizon);
    const z =
      length *
      (map.isolated
        ? clamp((b.foot - 0.75) * 0.53, -0.34, 0.24)
        : clamp(v * 0.74 + b.depth * 0.16 - 0.405, -0.37, 0.405));
    const radius = size * (model === 'person' ? 0.345 : kind === 'flower' ? 0.25 : 0.585);
    const cell = air ? null : land.place(x, z, radius, swim);
    const home = air
      ? {
          x: x * 0.9,
          y: clamp((1 - b.y) * 6.87, 3.68, 6.4),
          z: clamp((b.y - 0.4) * length, -3.46, 1),
        }
      : { x: cell.x, y: cell.top, z: cell.z };
    const heading =
      kind === 'animal'
        ? 1
        : kind === 'vehicle'
          ? 0.87
          : model === 'duck'
            ? -1.09
            : model === 'person'
              ? 0.32
              : 0;
    const angle = heading * (x > 0 && model !== 'duck' ? -1 : 1);
    return {
      b,
      draw: fine ? fineModel(b) : modelFor(b),
      home,
      size,
      angle,
      air,
      swim,
      walk,
      phase: b.x * 10 + b.y * 4,
    };
  });
}

export function makeDiorama(plan, fine = false) {
  const map = plan.parts ? emotionMap(plan) : interpret(plan),
    land = terrain(map, fine),
    bodies = placeBodies(map, land, fine);
  land.decorate();
  planMotion(bodies, land);
  const motions = new Set();
  for (const { b, action, route } of bodies) {
    const name = names[b.model] || names[b.kind] || '소재';
    if (b.gesture) motions.add(name + ' ' + gestures[b.gesture]);
    else if (action) motions.add(name + ' ' + (route ? verbs[action] : '둘러보기'));
    else if (b.kind !== 'structure') motions.add(name);
  }
  if (land.water.length) motions.add('물결');
  if (land.plants.length) motions.add('나뭇잎');

  // All primitives are real, closed cuboids. Compute joint positions in
  // model space before applying a single rigid transform per actor.
  let buffer = new Float32Array(12 * 1024),
    index = 0;
  function emit(x, y, z, w, h, d, c, glow = 0.04, cos = 1, sin = 0) {
    if (index + 12 > buffer.length) {
      const next = new Float32Array(buffer.length * 2);
      next.set(buffer);
      buffer = next;
    }
    buffer[index++] = x;
    buffer[index++] = y;
    buffer[index++] = z;
    buffer[index++] = w;
    buffer[index++] = h;
    buffer[index++] = d;
    buffer[index++] = cos;
    buffer[index++] = sin;
    buffer[index++] = (c >> 16) / 255;
    buffer[index++] = ((c >> 8) & 255) / 255;
    buffer[index++] = (c & 255) / 255;
    buffer[index++] = glow;
  }
  function actor(body, time) {
    const { b, draw, home, size, angle, air, swim, walk, phase } = body;
    const t = time + phase;
    let { x, y, z } = home,
      yaw = angle,
      cycle = t,
      stride = 1;
    if (body.action) {
      ({ x, y, z, yaw, cycle, stride } = pose(body, time));
    } else if (b.gesture) {
      // Stationary gestures are evaluated below without ambient drift.
    } else if (air) {
      const drift = 0.63;
      x += drift * Math.sin(t * 0.76);
      z += Math.cos(t * 0.76) * drift * 0.64;
      y += 0.24 * Math.sin(t * 1.97);
      yaw = 0.33 * Math.sin(t * 1.33);
    } else if (swim || walk) {
      const radius = swim
        ? b.kind === 'flower'
          ? 0.127
          : 0.69
        : b.kind === 'person'
          ? 0.26
          : 0.49;
      const travel = radius * Math.sin(t * 0.79);
      const dx = travel * (swim ? 1 : Math.sin(angle)),
        dz = travel * (swim ? 0.31 : Math.cos(angle));
      // Ease to a stop at the boundary of a pond or a raised bank.
      let factor = 1;
      for (const f of [-1.21, 1.21]) {
        const offset = f * radius;
        const edge = land.cell(
          home.x + offset * (swim ? 1 : Math.sin(angle)),
          home.z + offset * (swim ? 0.31 : Math.cos(angle))
        );
        if (!edge || edge.wet !== swim || edge.top !== home.y) factor = 0.23;
      }
      x += dx * factor;
      z += dz * factor;
      yaw += Math.sin(t * 1.21) * 0.19;
      if (swim) {
        y += 0.038 * Math.sin(t * 2.85) - 0.043;
        if (b.kind === 'flower') {
          emit(x, y + 0.066, z, 0.76, 0.076, 0.58, 0x498a5a);
          emit(x + 0.1, y + 0.061, z - 0.104, 0.59, 0.084, 0.573, 0x549b5d);
        }
      }
    } else if (b.kind === 'ball') {
      y += 0.53 * Math.abs(Math.sin(t * 2.39));
      yaw += time * 1.62;
    } else if (b.kind !== 'structure') yaw += Math.sin(t * 1.64) * 0.17;
    if (b.gesture) {
      cycle = t * 5;
      stride = 0;
      if (b.gesture === 'jump') {
        const f = (t % 1.4) / 1.4;
        y += size * 2.1 * f * (1 - f);
      } else if (b.gesture === 'dance') {
        yaw += Math.sin(t * 4) * 0.72;
        stride = 1;
        y += size * 0.06 * Math.abs(Math.sin(t * 5));
      } else if (b.gesture === 'cry') {
        y -= size * 0.03 * Math.abs(Math.sin(t * 6));
        for (const side of [-1, 1])
          emit(
            x + size * (side * 0.1 * Math.cos(yaw) + 0.25 * Math.sin(yaw)),
            y + size * (0.74 - 0.24 * ((t * 1.7) % 1)),
            z + size * (0.25 * Math.cos(yaw) - side * 0.1 * Math.sin(yaw)),
            0.055,
            0.09,
            0.055,
            0x70caff
          );
      } else if (b.gesture === 'rest') {
        cycle = 0;
        yaw = angle;
      } else if (b.gesture === 'kick' && b.kind === 'ball') {
        y += 0.58 * Math.abs(Math.sin(cycle));
      }
    }
    const cos = Math.cos(yaw),
      sin = Math.sin(yaw);
    draw(
      (a, b, c, w, h, d, color, light) => {
        emit(
          x + size * (a * cos + c * sin),
          y + b * size,
          z + size * (c * cos - a * sin),
          w * size,
          h * size,
          d * size,
          color,
          light ?? (body.action ? 0.27 : 0.04),
          cos,
          sin
        );
      },
      cycle,
      stride
    );
  }
  const rain = new Float32Array(196 * 12),
    none = new Float32Array();
  function animate(t, weather) {
    index = 0;
    for (const p of land.plants) {
      const sway = Math.sin(p.phase + t * 1.43) * 0.049;
      emit(p.x + sway, p.y, p.z, p.w, p.h, p.d, p.color);
    }
    for (const p of land.water) {
      const wave =
        Math.sin(p.x * 2.4 + p.z * 1.84 + t * 2.46) + Math.sin(p.z * 4.48 - p.x * 1.43 + t * 1.67);
      const height = 0.116 + 0.019 * wave;
      emit(
        p.x,
        -0.27 + height / 2,
        p.z,
        p.tile,
        height,
        p.tile,
        shade(p.color, wave * 0.038),
        0.14
      );
      if (wave > 1.6)
        emit(
          p.x,
          -0.267 + height,
          p.z,
          p.tile * 0.76,
          0.013,
          p.tile * 0.15,
          p.sparkle ? 0xffdd87 : 0xbef1ec,
          0.32
        );
    }
    for (const body of bodies) actor(body, t);
    if (weather === 'rain') {
      for (let i = 0; i < rain.length; i += 12) {
        rain.set(
          [
            ((i * 7.57) % 16) - 8,
            11 - ((i * 3.247 + t * 9) % 11),
            ((i * 3.71) % 14) - 7,
            0.026,
            0.308,
            0.026,
            1,
            0,
            0.64,
            0.81,
            0.97,
            0.79,
          ],
          i
        );
      }
    }
    return [buffer.subarray(0, index), weather === 'rain' ? rain : none];
  }
  return {
    solid: true,
    fixed: new Float32Array(land.fixed),
    rest: animate(0, 'sun')[0].slice(),
    animate,
    motions: [...motions],
    sky: land.sky,
  };
}

const gestures = {
  jump: '점프',
  wave: '손 흔들기',
  dance: '춤추기',
  kick: '공 차기',
  rest: '쉬기',
  cry: '울기',
};
const allowed = {
  person: ['walk', 'run', 'swim', 'jump', 'wave', 'dance', 'kick', 'rest', 'cry'],
  animal: ['walk', 'trot', 'sniff', 'swim', 'jump', 'rest', 'run'],
  bird: ['fly', 'glide', 'rest'],
  duck: ['swim', 'float', 'rest'],
  boat: ['float', 'rest'],
  ball: ['kick', 'rest'],
  vehicle: ['run', 'rest'],
};
export function directBody(b, cues, ordinal = 0) {
  const actor = allowed[b.model] ? b.model : b.kind;
  const choices = cues.filter(
    (c) =>
      (c.actor === actor || (actor === 'ball' && c.action === 'kick')) &&
      allowed[actor]?.includes(c.action)
  );
  if (!choices.length) return;
  const { action } = choices[ordinal % choices.length];
  if (gestures[action]) {
    b.gesture = action;
    b.action = null;
  } else b.action = actor === 'animal' && action === 'run' ? 'trot' : action;
}

// Share one terrain and route planner. Keep the palette and geometry of each source.
export function emotionMap({ parts, mood }) {
  const maps = parts.map(({ plan }) => interpret(plan));
  const base = maps.find((m) => !m.isolated) || maps[0],
    bodies = [];
  const cols = Math.ceil(Math.sqrt(parts.length)),
    rows = Math.ceil(parts.length / cols);
  maps.forEach((map, i) => {
    const counts = new Map();
    for (const b of map.bodies) {
      const k = b.kind;
      directBody(b, parts[i].cues, counts.get(k) || 0);
      counts.set(k, (counts.get(k) || 0) + 1);
      b.x =
        ((i % cols) + 0.18 + 0.64 * b.x) /
        Math.min(cols, parts.length - Math.floor(i / cols) * cols);
      b.foot =
        base.horizon + ((1 - base.horizon) * (Math.floor(i / cols) + 0.18 + 0.64 * b.foot)) / rows;
      bodies.push(b);
    }
  });
  const pond = bodies.some((b) => b.model === 'duck' || b.model === 'boat' || b.action === 'swim');
  return {
    ...base,
    isolated: false,
    bodies,
    pond,
    mood,
    scale: Math.min(1, Math.sqrt(8 / Math.max(1, bodies.length))),
  };
}
