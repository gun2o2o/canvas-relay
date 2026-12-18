// Plan in world coordinates once, then sample by distance, not frame count.
// B and C use the same terrain, actor sizes and paths.
const gait = {
  walk: [1.14, 2.08],
  run: [1.92, 2.55],
  explore: [0.92, 1.72],
  trot: [1.68, 2.23],
  sniff: [1.08, 1.9],
  swim: [0.91, 1.98],
  float: [0.62, 1.54],
  fly: [2.85, 3.81],
  glide: [2.27, 4.01],
};
export const verbs = {
  walk: '걷기',
  run: '달리기',
  explore: '둘러보기',
  trot: '뛰어다니기',
  sniff: '냄새 맡기',
  swim: '헤엄치기',
  float: '물에 떠다니기',
  fly: '날갯짓',
  glide: '활공',
};
export function motionSummary({ director, cached, actors }) {
  const names = { person: '사람', animal: '동물', bird: '새', duck: '오리' };
  const counts = new Map();
  for (const { kind, action } of actors) {
    const label = names[kind] + ' ' + verbs[action];
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  const actions = [...counts].map(([k, n]) => (n > 1 ? k + ' × ' + n : k)).join(' · ');
  return { director, cached, actions };
}
const tau = 2 * Math.PI;
function ellipse(home, heading, radius, turn) {
  const sin = Math.sin(heading),
    cos = Math.cos(heading);
  const result = [];
  let length = 0;
  for (let n = 0; n <= 48; n++) {
    const angle = (tau * n) / 48;
    const f = radius * Math.sin(angle),
      side = turn * radius * (1 - Math.cos(angle));
    const x = home.x + sin * f + cos * side,
      z = home.z + cos * f - sin * side;
    const yaw = heading + Math.atan2(turn * Math.sin(angle), Math.cos(angle));
    if (n) length += Math.hypot(x - result[n - 1].x, z - result[n - 1].z);
    result.push({ x, z, yaw, length });
  }
  return result;
}

function footprint(body) {
  return body.size * (body.b.model === 'person' ? 0.235 : body.b.kind === 'animal' ? 0.42 : 0.34);
}

function safe(path, body, land, obstacles) {
  const r = footprint(body);
  for (const { x, z } of path) {
    for (const [dx, dz] of [
      [0, 0],
      [r, 0],
      [-r, 0],
      [0, -r],
      [0, r],
    ]) {
      const cell = land.cell(x + dx, z + dz);
      if (!cell || cell.wet !== body.swim || cell.top !== body.home.y) return false;
    }
    for (const other of obstacles) {
      if ((x - other.x) ** 2 + (z - other.z) ** 2 < other.gap2) return false;
    }
  }
  return true;
}

export function planMotion(bodies, land) {
  const obstacles = [...land.trunks];
  for (const body of bodies)
    if (!body.air) {
      obstacles.push({
        ...body.home,
        radius: body.b.kind === 'structure' ? body.size * 0.59 : footprint(body),
        body,
      });
    }
  for (const body of bodies) {
    const { b, home, angle, phase } = body;
    if (b.gesture) continue;
    const action =
      b.action ||
      { person: 'walk', animal: 'trot', bird: 'fly', duck: 'swim' }[b.model] ||
      (b.kind === 'animal' ? 'trot' : null);
    if (!gait[action]) continue;
    const [speed, radius] = gait[action];
    body.action = action;
    body.speed = speed;
    if (body.air) {
      // Bank over the open center of the island, starting at the source position.
      const toward = Math.atan2(-home.x, -home.z);
      const r = Math.min(radius, Math.min(land.width, land.length) * 0.32);
      body.route = ellipse(home, toward - Math.PI / 2, r, 0.72);
      continue;
    }
    // Reserve space around unplanned actors without blocking neighbours that
    // already stand closer together in the source image.
    const limits = obstacles
      .filter((o) => o.body !== body)
      .map(({ x, z, radius, body: other }) => {
        const gap = radius + footprint(body);
        const pending =
          other && !other.action && ['person', 'animal', 'bird'].includes(other.b.kind);
        const slack = pending && Math.hypot(x - home.x, z - home.z) > gap + 0.39 ? 0.39 : 0;
        return { x, z, gap2: (gap + slack) ** 2 };
      });
    // Try wide curves first. Rotate and shorten a loop near shores or trees.
    outer: for (const scale of [1, 0.78, 0.56, 0.38, 0.24]) {
      for (let step = 0; step < 16; step++) {
        const heading = angle + ((step % 2 ? 1 : -1) * Math.ceil(step / 2) * tau) / 16;
        for (const side of [1, -1, 2, -2]) {
          // In a narrow opening, launch from the short end instead.
          const narrow = Math.abs(side) === 2;
          const route = ellipse(
            home,
            heading,
            radius * scale * (narrow ? 0.36 : 1),
            narrow ? side * 0.98 : side * (0.59 + 0.13 * Math.sin(phase))
          );
          if (!safe(route, body, land, limits)) continue;
          body.route = route;
          body.speed = Math.min(
            speed * (1 + 0.12 * Math.sin(phase * 3)),
            route.at(-1).length / 4.5
          );
          // Reserve the swept area so that two walkers never cross paths.
          for (const point of route) obstacles.push({ ...point, body, radius: footprint(body) });
          break outer;
        }
      }
    }
  }
}

export function pose(body, time) {
  const { route, home, angle, action, size, phase, air, swim } = body;
  const t = time + phase;
  if (!route)
    return {
      x: home.x,
      y: home.y,
      z: home.z,
      yaw: angle + 0.4 * Math.sin(t * 1.52),
      cycle: t * 0.37,
      stride: 0,
    };
  const slow = action === 'explore' || action === 'sniff';
  const period = route.at(-1).length;
  const travel = time * body.speed;
  const distance = slow ? travel + 0.43 * Math.sin(travel * 2) : travel;
  const s = distance % period;
  const i = Math.max(
    1,
    route.findIndex((p) => p.length >= s)
  );
  const p = route[i - 1],
    q = route[i];
  const f = (s - p.length) / (q.length - p.length);
  const yaw = p.yaw + Math.atan2(Math.sin(q.yaw - p.yaw), Math.cos(q.yaw - p.yaw)) * f;
  let y = home.y;
  if (air) y += 0.41 * Math.sin(t * 1.68) + 0.56 * (1 - Math.cos(t * 0.95));
  if (swim) y += 0.056 * Math.sin(t * 2.8) - 0.046;
  const cycle = air
    ? t * (action === 'glide' ? 0.66 : 1.27)
    : (distance * tau) / (size * 0.71) + phase;
  return {
    x: p.x + (q.x - p.x) * f,
    y,
    z: p.z + (q.z - p.z) * f,
    yaw,
    cycle,
    stride: slow ? 0.57 + 0.43 * Math.cos(travel * 2) : action === 'run' ? 1.28 : 1,
  };
}
