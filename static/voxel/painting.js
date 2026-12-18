// Only the selected image is sent to the same-origin vision graph. Names and
// journal text never enter the reconstruction or the animation rules.
async function picture(src, signal) {
  const url = new URL(src, location.href);
  if (url.origin !== location.origin && !/^data:image\/(png|webp|jpeg);base64,/i.test(src))
    throw Error('다른 사이트의 그림은 열 수 없어요.');
  const response = await fetch(url, { signal });
  if (!response.ok) throw Error('그림을 불러오지 못했어요. 다른 그림을 골라 주세요.');
  return response.blob();
}

export function unpack({
  width,
  height,
  labels,
  cells,
  categories = [],
  extra,
  actors = [],
  director = 'idle',
}) {
  const bytes = Uint8Array.from(atob(cells), (c) => c.charCodeAt(0));
  if (bytes.length !== 6 * width * height) throw Error('그림 분석 결과가 올바르지 않아요.');
  // A uses the original compositing groups. Keep individual detections for
  // B as a single diary group can contain multiple people.
  const instances = bytes.slice();
  if (extra)
    Uint8Array.from(atob(extra), (c) => c.charCodeAt(0)).forEach((id, i) => {
      if (id) instances[i * 6 + 5] = id;
    });
  return { width, height, labels: [...labels], bytes, categories, instances, actors, director };
}

// The journal stores the real alpha masks used to composite a week or month.
// Recover small subjects that a whole-image segmentation can miss. Use only
// their outlines: the visible color always comes from the finished painting.
async function overlayMasks(plan, parts, signal) {
  const { width, height, labels, bytes } = plan;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  for (const part of parts) {
    const { src, x, y, width: w, height: h } = part;
    if (!src || !(w > 0 && h > 0)) continue;
    let image;
    try {
      image = await createImageBitmap(await picture(src, signal));
    } catch (e) {
      if (signal.aborted) throw e;
      continue;
    }
    const scale = Math.min((width * w) / image.width, (height * h) / image.height);
    const pw = scale * image.width,
      ph = scale * image.height;
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(image, x * width - pw / 2, y * height - ph / 2, pw, ph);
    image.close();
    const mask = ctx.getImageData(0, 0, width, height).data;
    const pixels = [],
      votes = new Map();
    for (let i = 0; i < width * height; i++) {
      if (mask[i * 4 + 3] < 100) continue;
      pixels.push(i);
      const kind = labels[bytes[i * 6 + 5]];
      votes.set(kind, (votes.get(kind) || 0) + 1);
    }
    if (pixels.length < 4 || labels.length >= 256) continue;
    const subject = ['person', 'bird', 'boat', 'animal', 'vehicle', 'ball', 'flying', 'flower']
      .filter((k) => votes.get(k) >= pixels.length * 0.18)
      .sort((a, b) => votes.get(b) - votes.get(a))[0];
    const id = labels.push(subject || 'object') - 1;
    for (const i of pixels) bytes[i * 6 + 5] = id;
  }
}

// Receive transitions from the running LangGraph, including cache hits and
// the no-actors branch. Only the terminal record contains the actual grid.
async function analyze(body, signal, progress) {
  const response = await fetch('/api/voxel/analyze?live=true', { method: 'POST', body, signal });
  if (response.status === 401) location.reload();
  if (!response.ok) throw Error((await response.json()).detail || '그림을 분석하지 못했어요.');
  const reader = response.body.getReader(),
    decoder = new TextDecoder();
  let buffer = '',
    cached = false;
  while (true) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      if (!line) continue;
      const event = JSON.parse(line);
      if (event.error) throw Error(event.error);
      if (event.stage === 'cache') cached = true;
      if (event.stage === 'motion') progress('voxel_motion');
      if (event.result) return { ...unpack(event.result), cached };
    }
    if (done) throw Error('분석이 중단됐어요. 다시 시도해 주세요.');
  }
}

// Re-sample the actual painting, not the already downsized 136-cell map.
// Keep colors local to the browser and reuse them when switching modes.
async function finePalette(blob, plan) {
  const image = await createImageBitmap(blob);
  const target = document.createElement('canvas');
  target.width = plan.width * 3;
  target.height = plan.height * 3;
  const ctx = target.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, target.width, target.height);
  image.close();
  return ctx.getImageData(0, 0, target.width, target.height).data;
}

export async function readPainting(source, signal, progress) {
  const blob = await picture(source.src, signal);
  const body = new FormData();
  body.append('picture', blob, 'painting');
  progress('voxel_vision');
  const plan = await analyze(body, signal, progress);
  progress('voxel_build', plan);
  await overlayMasks(plan, source.parts || [], signal);
  if (!source.cues) plan.fine = await finePalette(blob, plan);
  return plan;
}
