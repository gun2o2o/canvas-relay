'use strict';
const $ = (id) => document.getElementById(id);
const uid = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (v) =>
    v.toString(16).padStart(2, '0')
  ).join('');
let board = { workflow: 'journal', pieces: [] },
  screen = 'journal';
// Only the active notebook supplies content. Retired demo links cannot switch it.
const recoverMoodBook = new URLSearchParams(location.search).get('demo') === 'moods';
if (location.search || location.pathname === '/index.html')
  history.replaceState(null, '', '/' + location.hash);
function message(text = '', error = false) {
  $('feedback').textContent = text;
  $('feedback').classList.toggle('bad', error);
}
async function api(url, options) {
  const r = await fetch(url, options);
  if (r.status === 401) {
    location.reload();
    throw Error('다시 접속해 주세요.');
  }
  if (!r.ok) {
    const e = await r.json().catch(() => ({}));
    throw Error(typeof e.detail === 'string' ? e.detail : '연결을 확인하고 다시 시도해 주세요.');
  }
  return r.json();
}
function cardArt(src, title) {
  const img = new Image();
  img.src = src;
  img.alt = title;
  img.loading = 'lazy';
  return img;
}
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const revealSeen = new Set();
let revealing = null,
  revealEpoch = 0,
  revealAnimations = [];
function fragmentArt(piece) {
  return puzzleSVG(piece.fragment, {
    cols: piece.fragmentCols,
    rows: piece.fragmentRows,
    painting: piece.image,
    transparent: true,
  });
}
function renderFragmentStack(stack, pieces) {
  const fragments = PuzzleGeometry.fragments(pieces),
    signature = fragments.map((p) => p.fragmentKey).join('|');
  if (stack.dataset.signature === signature) return fragments.length;
  stack.dataset.signature = signature;
  stack.replaceChildren();
  // The basket shows the uppermost pieces; every fragment remains available in the collection dialog.
  for (const [i, p] of fragments.slice(-72).entries()) {
    const holder = document.createElement('span');
    holder.className = 'stack-piece fragment-stack';
    const angle = i * 2.39996,
      radius = 28 + Math.sqrt((i * 17) % 67) * 9;
    holder.style.left = 50 + ((Math.cos(angle) * radius) / 450) * 100 + '%';
    holder.style.top = 52 + ((Math.sin(angle) * radius * 0.65) / 450) * 100 + '%';
    holder.style.setProperty('--turn', ((i * 31) % 60) - 30 + 'deg');
    holder.style.setProperty('--layer', i);
    holder.append(fragmentArt(p));
    stack.append(holder);
  }
  return fragments.length;
}
function cancelReveal() {
  revealEpoch++;
  for (const a of revealAnimations) a.cancel();
  revealAnimations = [];
  revealing = null;
  $('revealStage').hidden = true;
}
async function beginReveal(force = false) {
  if (!board.painting || revealing) return;
  const key = board.id || board.painting;
  if (!force && revealSeen.has(key)) return;
  if (reducedMotion()) {
    revealSeen.add(key);
    return;
  }
  const epoch = ++revealEpoch;
  revealing = key;
  const g = PuzzleGeometry.layout(board);
  $('finished').hidden = true;
  $('revealStage').hidden = false;
  $('revealCaption').textContent = '조각들이 하나의 그림이 되고 있어요';
  const canvas = $('revealCanvas');
  canvas.className = 'reveal-canvas';
  canvas.style.aspectRatio = `${g.cols} / ${g.rows}`;
  canvas.replaceChildren();
  const image = new Image();
  image.className = 'reveal-whole';
  image.alt = '완성된 하나의 풍경';
  image.src = board.painting;
  try {
    await image.decode();
    if (epoch !== revealEpoch) return;
    for (const group of PuzzleGeometry.assemblyGroups(board)) {
      if (epoch !== revealEpoch) return;
      $('revealCaption').textContent = `${group.label.slice(0, 24)} · 조각을 맞추는 중`;
      canvas.dataset.activeGroup = group.id;
      const batch = [];
      const stagger =
        group.id === 'background'
          ? Math.min(45, 1900 / group.tiles.length)
          : 45 * Math.min(1, 384 / g.count);
      for (const [order, i] of group.tiles.entries()) {
        const svg = puzzleSVG(i);
        svg.classList.add('reveal-piece');
        svg.dataset.order = i + 1;
        svg.dataset.group = group.id;
        Object.assign(svg.style, {
          left: (((i % g.cols) - 0.2) * 100) / g.cols + '%',
          top: ((Math.floor(i / g.cols) - 0.2) * 100) / g.rows + '%',
          width: 140 / g.cols + '%',
          height: 140 / g.rows + '%',
        });
        canvas.append(svg);
        const animation = svg.animate(
          [
            { opacity: 0, transform: 'translateY(32px) rotate(-8deg) scale(.92)' },
            { opacity: 1, transform: 'translateY(0) rotate(0) scale(1)' },
          ],
          {
            duration: 420,
            delay: order * stagger,
            easing: 'cubic-bezier(.22,.8,.28,1)',
            fill: 'both',
          }
        );
        batch.push(animation);
        revealAnimations.push(animation);
      }
      await Promise.all(batch.map((a) => a.finished));
    }
    canvas.append(image);
    await Promise.all(revealAnimations.map((a) => a.finished));
    if (epoch !== revealEpoch) return;
    $('revealCaption').textContent = '이야기가 하나로 이어졌어요';
    canvas.classList.add('merged');
    const fade = image.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: 1100,
      delay: 500,
      fill: 'both',
    });
    revealAnimations.push(fade);
    await fade.finished;
    if (epoch !== revealEpoch) return;
    revealSeen.add(key);
    revealing = null;
    revealAnimations = [];
    draw();
  } catch (error) {
    if (epoch !== revealEpoch) return;
    revealSeen.add(key);
    revealing = null;
    revealAnimations = [];
    draw();
    if (error.name !== 'AbortError')
      message('완성 그림을 다시 불러오려면 새로고침해 주세요.', true);
  }
}

function draw() {
  if (board.painting) Object.assign(board, PuzzleGeometry.paintingSize);
  const count = board.pieces.length,
    g = PuzzleGeometry.layout(board);
  $('finalFrame').style.aspectRatio = `${g.cols} / ${g.rows}`;
  $('count').textContent = board.sourcePeriod
    ? `${board.landmarks.length}개 이야기 · ${count}개 장면`
    : `${count}개 장면`;
  $('boardName').textContent = board.plan?.title || '회고 그림';
  $('finished').hidden = !!revealing;
  $('revealStage').hidden = !revealing;
  if (board.painting) {
    $('finalArt').src = board.painting;
    $('finalArt').hidden = false;
    $('showPieces').hidden = !count;
    $('placements').replaceChildren();
    for (const p of board.plan?.placements || []) {
      const li = document.createElement('li');
      li.textContent = `${p.motif} — ${p.placement}`;
      $('placements').append(li);
    }
    $('compositionDetails').hidden = !board.plan?.placements?.length;
  }
  $('returnJournal').hidden = !(board.sourceEvent || board.sourcePeriod);
  $('finalMarkers').replaceChildren();
  for (const [i, p] of (board.landmarks || []).entries()) {
    const marker = document.createElement('button');
    marker.className = 'landmark';
    marker.textContent = i + 1;
    marker.style.left = p.x * 100 + '%';
    marker.style.top = p.y * 100 + '%';
    marker.setAttribute('aria-label', `${p.motif} 원래 이야기 보기`);
    marker.onclick = () => Journal.showSource(board.reflection, p.event_id);
    $('finalMarkers').append(marker);
  }
  if (screen !== 'voxel') Flow.update(board);
  if (
    board.painting &&
    screen === 'studio' &&
    !revealing &&
    !revealSeen.has(board.id || board.painting)
  )
    beginReveal();
}
function shuffled(items) {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function spread(pieces = board.pieces) {
  const wall = $('spread');
  wall.replaceChildren();
  const fragments = shuffled(PuzzleGeometry.fragments(pieces));
  let shown = 0;
  const more = document.createElement('button');
  more.className = 'action spread-more';
  const append = () => {
    more.remove();
    for (const [i, p] of fragments.slice(shown, shown + 72).entries()) {
      const b = document.createElement('button');
      b.className = 'loose-piece';
      b.style.setProperty('--turn', `${((i % 3) - 1) * 6}deg`);
      b.append(fragmentArt(p));
      b.setAttribute('aria-label', `${p.title || p.words} · 조각 ${p.fragment + 1}`);
      const text = document.createElement('span');
      text.textContent = p.day || p.title || '이야기 조각';
      b.append(text);
      b.onclick = () => showDetail(p.title || '원래 장면', p.image, p.words);
      wall.append(b);
    }
    shown += 72;
    if (shown < fragments.length) {
      more.textContent = `조각 더 보기 · ${fragments.length - shown}개 남음`;
      wall.append(more);
    }
  };
  more.onclick = append;
  append();
}
function openPieces(pieces) {
  spread(Array.isArray(pieces) ? pieces : board.pieces);
  $('pieceDialog').showModal();
  $('basket').setAttribute('aria-expanded', 'true');
}
async function savePainting(src) {
  try {
    const response = await fetch(src);
    if (!response.ok) throw Error();
    const image = await createImageBitmap(await response.blob()),
      canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    canvas.getContext('2d').drawImage(image, 0, 0);
    image.close();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    const url = URL.createObjectURL(blob),
      a = document.createElement('a');
    a.href = url;
    a.download = '이야기-그림.png';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  } catch {
    if ($('detail').open) $('detailWords').textContent = '그림을 저장하지 못했어요.';
    else message('그림을 저장하지 못했어요.', true);
  }
}
function showDetail(title, image, words = '', canSave = false) {
  $('saveDetail').hidden = !canSave;
  $('detailTitle').textContent = title;
  $('detailArt').src = image;
  $('detailArt').alt = title;
  $('detailWords').textContent = words;
  $('detail').showModal();
}
function showStudio() {
  VoxelTab.hide();
  if ($('journal')) $('journal').hidden = true;
  $('journalNav')?.removeAttribute('aria-current');
  screen = 'studio';
  $('studio').hidden = false;
  $('gallery').hidden = true;
  $('galleryNav').removeAttribute('aria-current');
  history.replaceState(null, '', location.pathname);
  draw();
}
async function gallery(event) {
  const returning = screen === 'voxel';
  if (event !== false && !$('flowPanel').hidden) $('flowClose').click();
  VoxelTab.hide();
  $('journal').hidden = true;
  $('journalNav').removeAttribute('aria-current');
  cancelReveal();
  screen = 'gallery';
  $('studio').hidden = true;
  $('gallery').hidden = false;
  $('galleryNav').setAttribute('aria-current', 'page');
  history.replaceState(null, '', '#gallery');
  await EmotionGallery.open(!returning && event !== false);
}
// Each adjacent pair uses the same path, for square and landscape boards alike.
function puzzleSVG(index, source = board) {
  const ns = 'http://www.w3.org/2000/svg',
    g = PuzzleGeometry.layout(source),
    step = g.step,
    pad = step * 0.2,
    x = (index % g.cols) * step,
    y = Math.floor(index / g.cols) * step,
    id = 'clip' + uid();
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `${x - pad} ${y - pad} ${step + 2 * pad} ${step + 2 * pad}`);
  svg.setAttribute('aria-hidden', 'true');
  const defs = document.createElementNS(ns, 'defs'),
    clip = document.createElementNS(ns, 'clipPath'),
    path = document.createElementNS(ns, 'path');
  clip.id = id;
  path.setAttribute('d', PuzzleGeometry.path(index, g.cols, g.rows));
  path.setAttribute('fill', 'black');
  clip.append(path);
  defs.append(clip);
  svg.append(defs);
  const paper = document.createElementNS(ns, 'rect');
  paper.setAttribute('width', g.width);
  paper.setAttribute('height', g.height);
  paper.setAttribute('fill', '#fffdf6');
  paper.setAttribute('clip-path', `url(#${id})`);
  if (!source.transparent) svg.append(paper);
  const img = document.createElementNS(ns, 'image');
  img.setAttribute('href', source.painting);
  img.setAttribute('width', g.width);
  img.setAttribute('height', g.height);
  img.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  img.setAttribute('clip-path', `url(#${id})`);
  svg.append(img);

  if (!source.transparent) {
    const outline = path.cloneNode();
    outline.setAttribute('fill', 'none');
    outline.setAttribute('stroke', '#fffaf2');
    outline.setAttribute('stroke-width', String(Math.min(2, step / 38)));
    svg.append(outline);
  }
  return svg;
}
function bind() {
  $('showPieces').onclick = openPieces;
  $('closePieces').onclick = () => $('pieceDialog').close();
  $('pieceDialog').onclose = () => $('basket').setAttribute('aria-expanded', 'false');
  $('dismiss').onclick = () => $('detail').close();
  $('brand').onclick = () => Journal.show();
  $('galleryNav').onclick = gallery;
  $('skipReveal').onclick = () => {
    revealSeen.add(board.id || board.painting);
    cancelReveal();
    draw();
  };
  $('replayReveal').onclick = () => {
    if (reducedMotion()) {
      message('동작 줄이기 설정에 따라 완성 그림을 바로 표시해요.');
      return;
    }
    beginReveal(true);
  };
  $('returnJournal').onclick = () => Journal.show();
  $('export').onclick = () => savePainting(board.painting);
  $('saveDetail').onclick = () => savePainting($('detailArt').src);
  setInterval(() => {
    if (screen === 'gallery' && !document.hidden) gallery(false);
  }, 10000);
}
document.addEventListener('DOMContentLoaded', () => {
  bind();
  if (location.hash === '#gallery') gallery();
  window.addEventListener('hashchange', () => {
    if (location.hash === '#gallery') gallery();
    else if (location.hash === '#voxel') VoxelTab.show();
    else Journal.show();
  });
});
