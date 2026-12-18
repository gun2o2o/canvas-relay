// The server and review camera use a 32 by 24 board. Convert only at the GPU boundary.
const tau = 2 * Math.PI;
const verbs = {
  rest: '쉬기',
  walk: '걷기',
  run: '달리기',
  jump: '점프',
  dance: '춤추기',
  wave: '손 흔들기',
  kick: '차기',
  cry: '울기',
  fly: '날기',
  swim: '수영',
  float: '떠다니기',
  glide: '이동',
  sniff: '냄새 맡기',
  pour: '물 주기',
  watch: '바라보기',
  launch: '배 띄우기',
  sway: '흔들림',
};

export function agentScene({ tiles, sky, bodies }) {
  const fixed = [],
    water = [],
    moving = [],
    rain = new Float32Array(196 * 12),
    none = new Float32Array();
  function cube(out, x, y, z, w, h, d, c, yaw = 0) {
    out.push(
      (x - 16) * 0.45,
      y * 0.45,
      (z - 12) * 0.45,
      w * 0.45,
      h * 0.45,
      d * 0.45,
      Math.cos(yaw),
      Math.sin(yaw),
      (c >> 16) / 255,
      ((c >> 8) & 255) / 255,
      (c & 255) / 255,
      0.06
    );
  }
  const ground = new Map(),
    byId = new Map(bodies.map((b) => [b.id, b]));
  for (const [x, z, top, color, kind] of tiles) {
    ground.set(Math.floor(z) * 32 + Math.floor(x), top);
    cube(fixed, x, -1.13, z, 1, 0.94, 1, 0x98623f);
    cube(fixed, x, top / 2 - 0.33, z, 1, top + 0.66, 1, color);
    if (kind === 'w' && (x * 3 + z * 7) % 5 === 0) water.push([x, z, top]);
  }
  // Limit each planned trajectory to its own continuous ground or water surface.
  const actors = bodies.map((b) => {
    const { dx, dz, target, action } = b.move;
    let limit = 0;
    for (let i = 1; i <= 60; i++) {
      const x = b.x + (dx * i) / 60,
        z = b.z + (dz * i) / 60;
      if (x < 0.55 || x > 31.45 || z < 0.55 || z > 23.45) break;
      if (!b.lift && ground.get(Math.floor(z) * 32 + Math.floor(x)) !== b.y) break;
      limit = i / 60;
    }
    const other = byId.get(target);
    const aim = other && ['watch', 'pour', 'launch', 'kick', 'wave'].includes(action);
    return {
      ...b,
      limit,
      yaw: aim ? Math.atan2(other.x - b.x, other.z - b.z) : (b.yaw * Math.PI) / 180,
    };
  });
  function actor(b, t) {
    const { action, dx, dz, period, delay } = b.move;
    const phase = (Math.max(0, t - delay) * tau) / period,
      beat = Math.sin(phase);
    const travel =
      action === 'still' || action === 'rest' ? 0 : (1 - Math.cos(phase)) * 0.5 * b.limit;
    const x = b.x + dx * travel,
      z = b.z + dz * travel,
      s = b.height / 10;
    let y = b.y,
      yaw = b.yaw;
    const gait = action === 'walk' || action === 'run';
    if (gait && travel) yaw = Math.atan2(dx, dz) + (beat < 0 ? Math.PI : 0);
    if (gait) y += Math.abs(Math.sin(phase * 4)) * s * 0.28;
    if (action === 'jump' || action === 'dance')
      y += Math.abs(beat) * s * (action === 'jump' ? 4 : 1);
    if (action === 'dance' || action === 'sway') yaw += beat * 0.42;
    if (action === 'fly') y += beat * 0.36;
    if (action === 'swim' || action === 'float') y += 0.055 * Math.sin(t * 3);
    const cos = Math.cos(yaw),
      sin = Math.sin(yaw);
    for (const [u, v, w, width, h, d, color, joint] of b.blocks) {
      let a = u,
        l = v,
        k = w;
      const side = joint.endsWith('L') ? -1 : 1;
      if (gait && /^(arm|leg)/.test(joint))
        k += side * Math.sin(phase * 4) * (joint.startsWith('leg') ? 1 : -1);
      if (action === 'kick' && joint === 'legR') k += Math.max(0, beat) * 3;
      if ((action === 'wave' || action === 'dance') && joint.startsWith('arm')) {
        l += 1 + beat;
        a += side * beat * 0.6;
      }
      if (action === 'fly' && joint.startsWith('wing')) l += Math.sin(t * 10) * 1.6;
      if (action === 'rest' && joint === 'body') l += Math.sin(t * 1.8) * 0.11;
      if ((action === 'cry' || action === 'sniff') && joint === 'head') l -= Math.abs(beat) * 0.62;
      if (
        (action === 'pour' || action === 'launch') &&
        (joint === 'tool' || joint.startsWith('arm'))
      ) {
        l -= Math.max(0, beat);
        k += Math.max(0, beat);
      }
      if (joint === 'tail' && action !== 'still') a += Math.sin(t * 2) * 0.55;
      cube(
        moving,
        x + s * (a * cos + k * sin),
        y + l * s,
        z + s * (k * cos - a * sin),
        width * s,
        h * s,
        d * s,
        color,
        yaw
      );
    }
    if (action === 'pour' && beat > 0 && byId.get(b.move.target)?.move.action !== 'pour')
      for (let n = 0; n < 4; n++) {
        const f = (t * 1.6 + n / 4) % 1;
        cube(
          moving,
          x + sin * b.height * (0.38 + 0.15 * f),
          y + b.height * 0.48 * (1 - f),
          z + cos * b.height * (0.38 + 0.15 * f),
          0.09,
          0.16,
          0.09,
          0x82defa
        );
      }
  }
  function animate(time, weather) {
    moving.length = 0;
    for (const [x, z, y] of water)
      cube(moving, x, y + 0.02, z, 0.5 + 0.24 * Math.sin(time * 2 + x + z), 0.03, 0.11, 0xbde9fa);
    for (const b of actors) actor(b, time);
    if (weather === 'rain')
      for (let i = 0; i < 196; i++) {
        rain.set(
          [
            ((i * 7.57) % 16) - 8,
            11 - ((i * 3.247 + time * 9) % 11),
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
          i * 12
        );
      }
    return [new Float32Array(moving), weather === 'rain' ? rain : none];
  }
  const motions = [...new Set(actors.map((a) => verbs[a.move.action]).filter(Boolean))];
  return {
    solid: true,
    sky,
    fixed: new Float32Array(fixed),
    rest: animate(0, 'sun')[0],
    animate,
    motions,
  };
}

export async function loadIsland(url, signal, report) {
  let last = '';
  while (true) {
    const res = await fetch(url, { signal });
    if (!res.ok) throw Error('월드를 불러오지 못했어요. 다시 접속해 주세요.');
    const { state, scene } = await res.json();
    if (state === 'error' || state === 'offline') return null;
    if (last !== state) report(state);
    if (state === 'ready') return agentScene(scene);
    last = state;
    await new Promise((resolve) => setTimeout(resolve, 1400));
    signal.throwIfAborted();
  }
}
