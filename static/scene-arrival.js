/* Show a completed diary scene, then drop its own clipped pixels into the basket. */
async function showSceneArrival(stage, scene, signal) {
  const image = new Image();
  image.src = scene.image;
  await image.decode();
  if (signal.aborted) return;
  const basket = stage.querySelector('.basket');
  const canvas = document.createElement('canvas');
  canvas.className = 'scene-arrival';
  canvas.setAttribute('aria-label', scene.words || scene.title);
  const width = stage.clientWidth, height = stage.clientHeight;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const ctx = canvas.getContext('2d');
  ctx.scale(ratio, ratio);
  const scale = Math.min(225 / image.naturalWidth, 145 / image.naturalHeight, width * .8 / image.naturalWidth);
  const w = image.naturalWidth * scale, h = image.naturalHeight * scale;
  const x = (width - w) / 2, y = 7 + (145 - h) / 2;
  const destY = basket.offsetTop + basket.clientHeight * .48;
  const fragments = PuzzleGeometry.fragments([scene]).map(f => {
    const cols = f.fragmentCols, rows = f.fragmentRows;
    const cx = x + (f.fragment % cols + .5) * w / cols;
    const cy = y + (Math.floor(f.fragment / cols) + .5) * h / rows;
    const angle = f.fragment * 2.39996;
    const path = new Path2D(PuzzleGeometry.path(f.fragment, cols, rows));
    return {path, cx, cy, dx: width / 2 + Math.cos(angle) * 53 - cx,
      dy: destY + Math.sin(angle) * 19 - cy, angle,
      delay: (1 - (cy - y) / h) * 175 + (f.fragment * 37 % 75)};
  });
  stage.append(canvas);
  try {
    await new Promise(resolve => {
      let start, frame;
      const stop = () => {cancelAnimationFrame(frame); resolve();};
      signal.addEventListener('abort', stop, {once:true});
      function paint(time) {
        start ??= time;
        const elapsed = time - start;
        ctx.clearRect(0, 0, width, height);
        if (elapsed < 1000) {
          canvas.dataset.phase = 'whole';
          ctx.drawImage(image, x, y, w, h);
        } else if (!reducedMotion() && elapsed < 2000) {
          canvas.dataset.phase = 'fall';
          for (const f of fragments) {
            const t = Math.min(1, Math.max(0, (elapsed - 1000 - f.delay) / 735));
            const shrink = 1 - .44 * t;
            ctx.save();
            ctx.translate(f.cx + f.dx * t + Math.sin(f.angle) * Math.sin(t * Math.PI) * 24, f.cy + f.dy * t * t);
            ctx.rotate(Math.sin(f.angle) * 2.3 * t);
            ctx.scale(shrink, shrink);
            ctx.translate(x - f.cx, y - f.cy);
            ctx.scale(w / 900, h / (900 * image.naturalHeight / image.naturalWidth));
            ctx.clip(f.path);
            ctx.drawImage(image, 0, 0, 900, 900 * image.naturalHeight / image.naturalWidth);
            ctx.restore();
          }
        } else {
          signal.removeEventListener('abort', stop);
          resolve(); return;
        }
        frame = requestAnimationFrame(paint);
      }
      frame = requestAnimationFrame(paint);
    });
  } finally { canvas.remove(); }
}
