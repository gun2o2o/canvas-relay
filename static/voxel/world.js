import { makeDiorama } from './diorama.js';
import { renderer } from './renderer.js';
import { makeScene, SOURCE_PITCH } from './scene.js';
export { readPainting } from './painting.js';
export { motionSummary } from './motion.js';

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const initial = { yaw: 0.305, pitch: 0.65, zoom: 1 };
const modes = {
  A: { make: makeScene, camera: initial },
  B: { make: makeDiorama, camera: { yaw: 0.56, pitch: 0.545, zoom: 1 } },
  C: { make: (plan) => makeDiorama(plan, true), camera: { yaw: 0.56, pitch: 0.545, zoom: 1 } },
};
export function createWorld(canvas, onOrbit) {
  let plan = null,
    type = 'C',
    orbit = false;
  const versions = new Map();
  let gpu = renderer(canvas),
    scene,
    raf = 0,
    paused = false,
    disposed = false,
    time = 0,
    previous = 0;
  const camera = { ...initial, weather: 'sun' },
    touches = new Map();
  const listeners = new AbortController();
  function on(target, type, fn, options = {}) {
    target.addEventListener(type, fn, { ...options, signal: listeners.signal });
  }
  function frame(now) {
    raf = 0;
    if (!scene || !gpu || disposed || document.hidden) return;
    if (!paused || orbit) {
      if (previous && now - previous < 30) {
        invalidate();
        return;
      }
      const delta = previous ? Math.min(0.1, (now - previous) / 1000) : 0;
      if (!paused) time += delta;
      if (orbit) camera.yaw += delta * 0.42;
      previous = now;
      invalidate();
    }
    gpu.draw(camera, ...scene.animate(time, camera.weather));
  }
  function invalidate() {
    if (!raf && !disposed) raf = requestAnimationFrame(frame);
  }
  function resize() {
    const dpr = Math.min(2, devicePixelRatio || 1);
    const w = Math.round(canvas.clientWidth * dpr),
      h = Math.round(canvas.clientHeight * dpr);
    if (w && h && (w !== canvas.width || h !== canvas.height)) {
      canvas.width = w;
      canvas.height = h;
      invalidate();
    }
  }
  const size = new ResizeObserver(resize);
  size.observe(canvas);
  resize();
  function rotate(dx, dy) {
    spin(false);
    camera.yaw -= dx;
    camera.pitch = clamp(camera.pitch + dy, 0.21, 1.19);
    invalidate();
  }
  function zoom(factor) {
    camera.zoom = clamp(camera.zoom * factor, 0.58, 2.55);
    invalidate();
  }
  function spin(value) {
    if (orbit === value) return;
    orbit = value;
    onOrbit?.(value);
    previous = 0;
    invalidate();
  }
  function reset() {
    spin(false);
    Object.assign(camera, modes[type].camera);
    invalidate();
  }
  function switchType(next, keepView = true) {
    if (!plan) return [];
    const mode = modes[next];
    if (!versions.has(next)) versions.set(next, mode.make(plan));
    type = next;
    scene = versions.get(type);
    const rgb = [0, 1, 2].map((k) =>
      Math.round(
        32 + (scene.sky === undefined ? plan.bytes[k] : (scene.sky >> (16 - 8 * k)) & 255) * 0.24
      )
    );
    canvas.parentElement.style.setProperty('--world-sky', 'rgb(' + rgb.join(',') + ')');
    gpu?.set(scene);
    if (!keepView) Object.assign(camera, mode.camera);
    previous = 0;
    invalidate();
    return scene.motions;
  }
  function gap() {
    const [a, b] = touches.values();
    return Math.hypot(a.x - b.x, a.y - b.y);
  }
  on(canvas, 'pointerdown', (e) => {
    if (e.button !== 0 || touches.size >= 2) return;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    canvas.setPointerCapture(e.pointerId);
  });
  on(canvas, 'pointermove', (e) => {
    const old = touches.get(e.pointerId);
    if (!old) return;
    const distance = touches.size === 2 ? gap() : 0;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (distance > 0) zoom(gap() / distance);
    else rotate((e.clientX - old.x) * 0.009, (e.clientY - old.y) * 0.006);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'])
    on(canvas, type, (e) => touches.delete(e.pointerId));
  on(
    canvas,
    'wheel',
    (e) => {
      e.preventDefault();
      zoom(Math.exp(-clamp(e.deltaY, -120, 120) * 0.0019));
    },
    { passive: false }
  );
  on(canvas, 'keydown', (e) => {
    const keys = {
      ArrowLeft: () => rotate(-0.13, 0),
      ArrowRight: () => rotate(0.13, 0),
      ArrowUp: () => rotate(0, 0.08),
      ArrowDown: () => rotate(0, -0.08),
      Home: reset,
      '+': () => zoom(1.15),
      '=': () => zoom(1.15),
      '-': () => zoom(1 / 1.15),
    };
    if (keys[e.key]) {
      e.preventDefault();
      keys[e.key]();
    }
  });
  on(document, 'visibilitychange', () => {
    previous = 0;
    invalidate();
  });
  on(canvas, 'webglcontextlost', (e) => {
    e.preventDefault();
    gpu = null;
  });
  on(canvas, 'webglcontextrestored', () => {
    gpu = renderer(canvas);
    if (scene) gpu.set(scene);
    previous = 0;
    invalidate();
  });
  return {
    load(next, style, prepared) {
      plan = next;
      versions.clear();
      time = 0;
      if (prepared) versions.set(style, prepared);
      return switchType(style, false);
    },
    switchType,
    spin,
    align() {
      spin(false);
      Object.assign(camera, { yaw: 0, pitch: SOURCE_PITCH, zoom: 1 });
      invalidate();
    },
    pause(value) {
      paused = value;
      previous = 0;
      invalidate();
    },
    weather(value) {
      camera.weather = value;
      invalidate();
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      listeners.abort();
      size.disconnect();
      gpu?.dispose();
      scene = null;
      plan = null;
      versions.clear();
    },
    reset,
    zoom,
  };
}
