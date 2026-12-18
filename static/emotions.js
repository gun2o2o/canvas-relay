'use strict';
const moods = ['희', '로', '애', '락'],
  namesOfMood = ['기쁨', '화남', '슬픔', '즐거움'];
// Historical entries and shared paintings have no model annotations.
function sentenceCues(text) {
  return text
    .split(/[.!?。\n]+/)
    .filter((s) => s.trim())
    .map((sentence) => {
      const mood = /화가?\s*났|화나|분노|짜증|싸웠|다퉜|속상해서 소리/.test(sentence)
        ? '로'
        : /슬[프펐퍼]|눈물|울었|울고|그립|보고 싶|외로|속상|아팠|잃어/.test(sentence)
          ? '애'
          : /기[쁘뻐뻤]|행복|고마|선물|축하|칭찬|뿌듯/.test(sentence)
            ? '희'
            : /재밌|재미|즐거|신나|신났|놀이|놀았|뛰|축구|달리|자전거|수영|여행/.test(sentence)
              ? '락'
              : '희';
      const tags =
        sentence.match(
          /종이배|축구|놀이터|학교|바다|호수|친구|가족|강아지|고양이|오리|자전거|공원|꽃|하늘|산책|운동장|엄마|아빠|할머니|할아버지|소풍|생일|선물/g
        ) ||
        sentence.match(/[가-힣a-zA-Z]{2,}/g) ||
        [];
      const rules = [
        ['rest', /쉬었|앉아|잠들|자고|가만히|멈췄/],
        ['wave', /손을?\s*흔|손인사/],
        ['dance', /춤/],
        ['kick', /축구|공을?\s*차|공을?\s*찼/],
        ['jump', /점프|폴짝|깡충|뛰어올/],
        ['cry', /울었|울고|눈물/],
        ['sniff', /냄새/],
        ['swim', /헤엄|수영/],
        ['fly', /날아|날갯짓/],
        ['float', /떠다|띄웠/],
        ['run', /달리|달렸|뛰어|뛰었|뛰고/],
        ['walk', /걷|걸었|걸어|산책/],
      ];
      const action = rules.find(([, re]) => re.test(sentence))?.[0] || 'none';
      const actor = /오리/.test(sentence)
        ? 'duck'
        : /강아지|고양이|토끼|개가/.test(sentence)
          ? 'animal'
          : /새가|새는|갈매기/.test(sentence)
            ? 'bird'
            : /종이배|배가/.test(sentence)
              ? 'boat'
              : 'person';
      return { sentence, mood, tags: [...new Set(tags)].slice(0, 3), actor, action };
    });
}
const EmotionGallery = (() => {
  const currentBook = () => localStorage.getItem('story.journal.book.v1');
  let index = 0,
    groups = [[], [], [], []],
    request = 0,
    signature = '',
    book = '';
  const node = (tag, cls, text = '') => {
    const e = document.createElement(tag);
    e.className = cls;
    e.textContent = text;
    return e;
  };
  const buttons = [],
    rooms = [];
  let mosaics = [],
    message = '',
    serial = 0;
  // Asset counts include the full scenery and all transparent foregrounds.
  const loading = new Map();
  let queued = null,
    introPending = true;
  function showLoad() {
    const i = queued ?? index,
      progress = loading.get(i);
    const status = $('galleryStatus');
    status.classList.toggle('loadingMood', !!progress);
    if (!progress) {
      status.textContent = message;
      return;
    }
    const { done, total } = progress;
    const bar = node('progress', '');
    bar.setAttribute('aria-label', moods[i] + ' 그림 로딩');
    if (total) {
      bar.max = total;
      bar.value = done;
    }
    status.replaceChildren(
      node(
        'span',
        '',
        moods[i] + ' · 그림을 불러오는 중' + (total ? '  ' + done + ' / ' + total : '')
      ),
      bar
    );
  }
  function loaded(i) {
    loading.delete(i);
    if (queued === i && screen === 'gallery') move(i);
    else showLoad();
  }
  function visit(i) {
    if (i !== index && loading.has(i)) {
      queued = i;
      showLoad();
      return;
    }
    move(i);
  }
  function controls() {
    const { state, arrangement, updating } = mosaics[index] || {};
    const planning = arrangement === 'planning',
      retryLayout = arrangement === 'error';
    $('toWorld').disabled = !!groups[index].length && !state;
    const paint = $('paintMood');
    paint.hidden = !groups[index].length || (state === 'ready' && !planning && !retryLayout);
    paint.disabled = !state || planning || state === 'drawing';
    paint.textContent =
      updating && planning
        ? '새 그림 배치 중…'
        : updating && state === 'drawing'
          ? '새 풍경 그리는 중…'
          : planning
            ? 'AI가 그림을 배치하는 중…'
            : retryLayout
              ? 'AI 배치 다시 시도'
              : state === 'drawing'
                ? '배경 그리는 중…'
                : state === 'error'
                  ? '배경 다시 그리기'
                  : '한 풍경으로 합치기';
    showLoad();
    $('toggleMoodBar').textContent = $('gallery').classList.contains('showBanner')
      ? '×'
      : moods[index] + '  ☰';
  }
  const key = (item) => 'story.mood.v1.' + item.id;
  function move(next) {
    if (next < 0 || next > 3) return;
    queued = null;
    if (next !== 0) {
      introPending = false;
      rooms[0].querySelector('.intro')?.classList.remove('intro');
    }
    index = next;
    $('moodPlane').style.transform =
      'translate(' + -(index % 2) * 50 + '%,' + -Math.floor(index / 2) * 50 + '%)';
    buttons.forEach((b, i) => {
      b.setAttribute('aria-pressed', String(i === index));
      rooms[i].inert = i !== index;
    });
    $('directions').replaceChildren();
    for (const [to, side, arrow] of [
      [index ^ 1, index % 2 ? 'left' : 'right', index % 2 ? '←' : '→'],
      [index ^ 2, index > 1 ? 'up' : 'down', index > 1 ? '↑' : '↓'],
    ]) {
      const b = node('button', 'pan ' + side, arrow + ' ' + moods[to]);
      b.setAttribute('aria-label', namesOfMood[to] + '으로 이동');
      b.onclick = () => visit(to);
      $('directions').append(b);
    }
    controls();
    $('toWorld').title = namesOfMood[index] + ' 월드';
  }
  function detail(item) {
    $('artPicture').src = item.src;
    $('artTitle').textContent = item.title;
    $('artQuote').textContent = item.quote || '';
    $('artQuote').hidden = !item.quote;
    $('artTags').textContent = [...new Set((item.cues || []).flatMap((c) => c.tags))]
      .slice(0, 6)
      .map((t) => '#' + t)
      .join('  ');
    $('artMood').hidden = !item.cutout;
    $('artMood').value = moods[index];
    $('artMood').onchange = async () => {
      const to = moods.indexOf($('artMood').value);
      localStorage.setItem(key(item), moods[to]);
      $('artZoom').close();
      await open();
      move(to);
    };
    $('artZoom').showModal();
  }
  // Both faces of a shared edge use exactly the same control points.
  function puzzleGuide(cols, rows) {
    let seed = 71,
      seams = '';
    const tabs = new Map(),
      waves = new Map();
    function edge(x, y, vertical, reverse = false) {
      const key = [x, y, vertical].join(',');
      const p = (u, v = 0) => (vertical ? [x + v, y + u] : [x + u, y + v]);
      const boundary = vertical ? x === 0 || x === cols * 40 : y === 0 || y === rows * 40;
      if (boundary) return 'L' + p(reverse ? 0 : 40);
      if (!tabs.has(key)) {
        seed = (seed * 16807) % 2147483647;
        tabs.set(key, seed % 2 ? 8 : -8);
      }
      const h = tabs.get(key),
        a = reverse ? 25 : 15,
        b = 40 - a;
      const path =
        'L' +
        p(a) +
        'C' +
        p(20) +
        ' ' +
        p(a, h) +
        ' ' +
        p(20, h) +
        'S' +
        p(20) +
        ' ' +
        p(b) +
        'L' +
        p(reverse ? 0 : 40);
      if (!reverse) seams += 'M' + p(0) + path;
      return path;
    }
    for (let row = 0; row < rows; row++)
      for (let col = 0; col < cols; col++) {
        const x = 40 * col,
          y = 40 * row;
        const path =
          'M' +
          [x, y] +
          edge(x, y, false) +
          edge(x + 40, y, true) +
          edge(x, y + 40, false, true) +
          edge(x, y, true, true) +
          'Z';
        const wave = (row + col) * 4 + ((row * 3 + col * 2) % 4);
        waves.set(wave, (waves.get(wave) || '') + path);
      }
    return { seams, waves, viewBox: '0 0 ' + cols * 40 + ' ' + rows * 40 };
  }
  const guide = puzzleGuide(24, 16);
  function puzzleLayer(i) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', guide.viewBox);
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('puzzlePaper');
    function path(d, stroke, width) {
      const line = document.createElementNS(svg.namespaceURI, 'path');
      line.setAttribute('d', d);
      line.setAttribute('stroke', stroke);
      line.setAttribute('stroke-width', width);
      svg.append(line);
      return line;
    }
    path(guide.seams, '#392917', 1.2).setAttribute('opacity', '.38');
    const highlight = path(guide.seams, 'white', 1.05);
    highlight.setAttribute('transform', 'translate(.7 .85)');
    highlight.setAttribute('opacity', '.85');
    if (i !== 0 || !introPending || reducedMotion()) return svg;
    // One continuous grain across the tray, independent of the reveal order.
    const wood = 'maple-' + i;
    const defs = document.createElementNS(svg.namespaceURI, 'defs');
    defs.innerHTML = `
      <linearGradient id="${wood}-light" x2="18%" y2="100%">
        <stop stop-color="#e6c28b"/><stop offset=".38" stop-color="#f7e4bc"/>
        <stop offset=".72" stop-color="#f1d7a7"/><stop offset="1" stop-color="#e8c691"/>
      </linearGradient>
      <pattern id="${wood}" width="960" height="640" patternUnits="userSpaceOnUse">
        <rect width="960" height="640" fill="url(#${wood}-light)"/>
      </pattern>`;
    const pattern = defs.querySelector('pattern');
    for (let n = 0; n < 150; n++) {
      const y = n * 4.4 + Math.sin(n * 3) * 2;
      const grain = document.createElementNS(svg.namespaceURI, 'path');
      grain.setAttribute('d', `M0 ${y} q180 ${12 * Math.sin(n * 0.15)} 420 -2 T960 ${y - 5}`);
      grain.setAttribute('stroke', n % 3 ? '#a2682c' : '#fff9d7');
      grain.setAttribute('stroke-opacity', n % 3 ? '.065' : '.28');
      grain.setAttribute('stroke-width', n % 4 ? '.55' : '1.4');
      pattern.append(grain);
    }
    svg.prepend(defs);
    for (const [wave, d] of guide.waves) {
      const cover = path(d, '#b18856', 0.85);
      cover.setAttribute('fill', 'url(#' + wood + ')');
      cover.classList.add('pieceCover');
      cover.style.animationDelay = wave * 14 + 80 + 'ms';
    }
    return svg;
  }
  async function revealBoard(room, board, grid, i, prior) {
    board.classList.add('loading');
    board.inert = true;
    room.setAttribute('aria-busy', 'true');
    try {
      const images = Array.from(board.querySelectorAll('img'));
      const progress = { done: 0, total: images.length };
      loading.set(i, progress);
      showLoad();
      await Promise.all(
        images.map(async (img) => {
          await img.decode();
          if (loading.get(i) !== progress) return;
          progress.done++;
          if ((queued ?? index) === i) showLoad();
        })
      );
      if (board.parentElement !== room) return;
      board.querySelector('.wholeScenery')?.classList.add('visible');
      grid.classList.add('complete');
      if (i === 0 && introPending) {
        introPending = false;
        if (index === 0 && screen === 'gallery') grid.classList.add('intro');
      }
      if (prior) {
        prior.remove();
        board.style.position = '';
        board.style.inset = '';
        frameRoom(room);
      }
      board.classList.remove('loading');
      board.inert = false;
      if (grid.classList.contains('intro')) {
        const animations = grid.getAnimations({ subtree: true });
        Promise.allSettled(animations.map((a) => a.finished)).then(() => {
          grid.classList.remove('intro');
          grid.querySelectorAll('.pieceCover,defs').forEach((el) => el.remove());
        });
      }
    } catch {
      if (board.parentElement !== room) return;
      const retry = node('button', 'retryPicture', '그림 다시 불러오기');
      retry.onclick = () => display(i);
      room.append(retry);
    } finally {
      if (board.parentElement === room) {
        room.removeAttribute('aria-busy');
        loaded(i);
      }
    }
  }
  // Center the crop unless a subject needs more room. On narrow screens
  // prefer whole subjects over fragments and leave the remaining scene pannable.
  function cropOrigin(spans, visible) {
    if (visible >= 1) return 0;
    const center = (1 - visible) / 2,
      margin = 0.055 * visible;
    const clamp = (x) => Math.max(0, Math.min(1 - visible, x));
    const starts = [center, 0, 1 - visible];
    for (const [lo, hi] of spans) starts.push(clamp(lo - margin), clamp(hi + margin - visible));
    let best = center,
      score = -Infinity;
    for (const start of starts) {
      let value = -Math.abs(start - center) * 0.2;
      for (const [lo, hi] of spans) {
        const overlap = Math.min(hi, start + visible) - Math.max(lo, start);
        if (overlap > 0) value += overlap / (hi - lo);
        if (lo >= start && hi <= start + visible) value += 2;
        if (lo >= start + margin - 1e-6 && hi <= start + visible - margin + 1e-6) value += 0.5;
      }
      if (value > score) {
        best = start;
        score = value;
      }
    }
    return best;
  }
  function frameRoom(room) {
    const board = room.querySelector('.moodBoard');
    if (!board || !room.clientWidth || !room.clientHeight) return;
    const boxes = mosaics[rooms.indexOf(room)]?.boxes || [];
    const offset = (axis, size, viewport, extent) => {
      if (viewport >= extent || !boxes.length) return 0;
      const spans = boxes.map((b) => [b[axis] - b[size] / 2, b[axis] + b[size] / 2]);
      return Math.round(extent * cropOrigin(spans, viewport / extent));
    };
    room.scrollLeft = offset('x', 'width', room.clientWidth, board.offsetWidth);
    room.scrollTop = offset('y', 'height', room.clientHeight, board.offsetHeight);
  }
  function display(i, swap = false) {
    const room = rooms[i],
      snapshot = mosaics[i];
    const prior = swap && room.querySelector('.moodBoard:not(.loading)');
    if (!prior) room.replaceChildren();
    const board = node('div', 'moodBoard');
    if (prior) Object.assign(board.style, { position: 'absolute', inset: '0 auto auto 0' });
    room.append(board);
    const grid = puzzleLayer(i);
    if (snapshot?.background) {
      const bg = node('img', 'wholeScenery');
      bg.alt = '';
      bg.fetchPriority = i === index ? 'high' : 'low';
      bg.src = snapshot.background;
      board.append(bg);
    }
    if (!groups[i].length) {
      const empty = node('div', 'moodEmpty'),
        links = node('div', '');
      const write = node('button', '', '일기 쓰기');
      write.onclick = () => Journal.show();
      links.append(node('p', '', namesOfMood[i] + '에 모인 일기 그림이 아직 없어요.'), write);
      empty.append(links);
      room.append(empty);
    }
    const sources = new Map(groups[i].map((s) => [s.id, s]));
    for (const box of snapshot?.boxes || []) {
      const item = sources.get(box.source_id);
      const b = node('button', 'moodSubject');
      Object.assign(b.style, {
        left: box.x * 100 + '%',
        top: box.y * 100 + '%',
        width: box.width * 100 + '%',
        height: box.height * 100 + '%',
      });
      const img = cardArt(item.src, item.title);
      img.loading = 'eager';
      img.fetchPriority = i === index ? 'high' : 'low';
      b.append(img);
      b.onclick = () => detail(item);
      board.append(b);
    }
    if (groups[i].length) {
      board.append(grid);
      revealBoard(room, board, grid, i, prior);
    } else {
      room.removeAttribute('aria-busy');
      loaded(i);
    }
    if (!prior) frameRoom(room);
    controls();
  }
  async function layout(i, paint = false) {
    const version = serial,
      ids = groups[i].map((x) => x.id);
    if (!ids.length) {
      display(i);
      return;
    }
    try {
      const retry_layout = paint && mosaics[i]?.arrangement === 'error';
      if (paint) {
        message = '';
        if (retry_layout) mosaics[i].arrangement = 'planning';
        else mosaics[i].state = 'drawing';
        controls();
      }
      const result = await api('/api/journal/books/' + encodeURIComponent(book) + '/mood-canvas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mood: moods[i], ids, paint: paint && !retry_layout, retry_layout }),
      });
      if (version !== serial) return;
      const previous = mosaics[i];
      mosaics[i] = result;
      if (
        previous?.id !== result.id ||
        previous.background !== result.background ||
        (!result.updating && previous.arrangement !== result.arrangement)
      ) {
        display(i, previous?.updating && result.state === 'ready');
      } else controls();
      if (result.state === 'ready' && result.arrangement !== 'planning')
        VoxelTab.prepare(worlds()[i]);
      if (result.state === 'drawing' || result.arrangement === 'planning')
        setTimeout(() => {
          if (version === serial) layout(i);
        }, 2200);
    } catch (e) {
      if (version !== serial) return;
      mosaics[i] = {
        ...mosaics[i],
        state: 'error',
        arrangement: mosaics[i]?.arrangement === 'planning' ? 'error' : mosaics[i]?.arrangement,
      };
      message = e.message;
      loaded(i);
      controls();
    }
  }
  function draw() {
    serial++;
    mosaics = [];
    message = '';
    loading.clear();
    rooms.forEach((room, i) => {
      room.replaceChildren();
      if (groups[i].length) loading.set(i, {});
    });
    move(index);
    // Start every room now, including the three outside the camera viewport.
    return Promise.all(rooms.map((_, i) => layout(i)));
  }
  async function collect() {
    const current = currentBook();
    const mine = current ? await api('/api/journal/books/' + encodeURIComponent(current)) : null;
    return { next: groupScenes(mine), current };
  }
  function groupScenes(mine) {
    const items = [];
    const entries = new Map((mine?.entries || []).map((e) => [e.id, e]));
    const offsets = new Map();
    for (const s of [...(mine?.scenes || [])]) {
      const entry = entries.get(s.entry),
        n = offsets.get(s.entry) || 0;
      offsets.set(s.entry, n + 1);
      if (entry?.status === 'drawing') continue;
      const seg = entry?.proposal?.segments?.[s.ordinal ?? n];
      // Only show verbatim diary text. Scene descriptions may be AI-generated.
      const original = s.quote ?? seg?.quote ?? '';
      const quote = original || entry?.words || s.words;
      const cues = seg?.cues?.length && seg.scene === s.words ? [...seg.cues] : [];
      for (const c of sentenceCues(quote))
        if (!cues.some((x) => x.sentence.includes(c.sentence.trim()))) cues.push(c);
      items.push({
        id: s.id,
        title: s.title,
        src: s.image,
        cutout: true,
        quote: original.trim(),
        cues,
      });
    }
    items.reverse();
    const next = moods.map(() => []);
    for (const item of items) {
      if (!item.cues?.length) item.cues = sentenceCues(item.title);
      const override = localStorage.getItem(key(item));
      const matches = new Set(override ? [override] : item.cues.map((c) => c.mood));
      if (!matches.size) matches.add('희');
      for (const m of matches)
        if (moods.includes(m))
          next[moods.indexOf(m)].push({
            ...item,
            cues: override ? item.cues : item.cues.filter((c) => c.mood === m),
          });
    }
    // Keep the most frequent subject together within an emotion.
    for (const group of next) {
      const counts = new Map(),
        topics = new Map();
      for (const item of group) {
        const tags = [...new Set(item.cues.flatMap((c) => c.tags))];
        topics.set(item, tags);
        for (const tag of tags) counts.set(tag, (counts.get(tag) || 0) + 1);
      }
      const buckets = new Map();
      for (const item of group) {
        const tag = topics.get(item).sort((a, b) => counts.get(b) - counts.get(a))[0];
        if (!buckets.has(tag)) buckets.set(tag, []);
        buckets.get(tag).push(item);
      }
      group.splice(0, group.length, ...Array.from(buckets.values()).flat());
    }
    return next;
  }
  // Use the same client-side overrides, sentence cues and ordering as the gallery.
  let lastRefresh = '';
  function refreshFinished(mine) {
    if (!mine?.id || !mine.scenes.length || mine.entries.some((e) => e.status === 'drawing'))
      return;
    const groups = groupScenes(mine);
    const revision = JSON.stringify([mine.id, groups.map((g) => g.map((s) => s.id))]);
    if (lastRefresh === revision) return;
    lastRefresh = revision;
    groups.forEach((group, i) => {
      if (group.length < 2) return;
      api('/api/journal/books/' + encodeURIComponent(mine.id) + '/mood-canvas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mood: moods[i], ids: group.map((s) => s.id), refresh_only: true }),
      }).catch(() => {
        if (lastRefresh === revision) lastRefresh = '';
      });
    });
  }
  async function open(reset = false) {
    const id = ++request;
    if (reset) {
      $('gallery').classList.remove('showBanner');
      $('toggleMoodBar').setAttribute('aria-expanded', 'false');
      $('toggleMoodBar').setAttribute('aria-label', '상단 메뉴 열기');
      move(0);
    }
    if (book !== currentBook()) {
      serial++;
      groups = moods.map(() => []);
      signature = '';
      mosaics = [];
      rooms.forEach((room) => room.replaceChildren());
      loading.clear();
      introPending = true;
    }
    if (!signature) {
      loading.set(0, {});
      showLoad();
    }
    try {
      const { next, current } = await collect();
      if (id !== request) return;
      const sig = JSON.stringify(
        next.map((g) => g.map((i) => [i.id, i.title, i.src?.length, i.quote, i.cues]))
      );
      book = current;
      groups = next;
      if (sig !== signature) {
        signature = sig;
        await draw();
      }
      controls();
    } catch (e) {
      if (id === request) {
        message = e.message;
        if (!signature) loading.clear();
        showLoad();
      }
    }
  }
  function worlds() {
    return groups
      .map((g, i) => {
        const visible = mosaics[i]?.updating
          ? new Set(mosaics[i].boxes.map((b) => b.source_id))
          : null;
        const members = g.filter((x) => x.src && (!visible || visible.has(x.id)));

        const worldUrl = mosaics[i]?.background ? mosaics[i].background + '/world' : null;
        return {
          worldUrl,
          kind: '감정 월드',
          name: namesOfMood[i] + '의 섬',
          src: members[0]?.src || '/gallery-mark.svg',
          members,
          mood: i,
        };
      })
      .filter(Boolean);
  }
  document.addEventListener('DOMContentLoaded', () => {
    const framing = new ResizeObserver((entries) => entries.forEach((e) => frameRoom(e.target)));
    moods.forEach((m, i) => {
      const b = node('button', 'moodChoice', m);
      b.append(node('span', '', namesOfMood[i]));
      b.onclick = () => visit(i);
      buttons.push(b);
      $('moodNav').append(b);
      const room = node('section', 'moodRoom');
      room.setAttribute('aria-label', namesOfMood[i]);
      rooms.push(room);
      $('moodPlane').append(room);
      framing.observe(room);
      $('artMood').add(new Option(m + ' · ' + namesOfMood[i], m));
    });
    $('toggleMoodBar').onclick = () => {
      const shown = $('gallery').classList.toggle('showBanner');
      $('toggleMoodBar').setAttribute('aria-expanded', String(shown));
      $('toggleMoodBar').setAttribute('aria-label', shown ? '상단 메뉴 숨기기' : '상단 메뉴 열기');
      controls();
    };
    $('paintMood').onclick = () => layout(index, true);
    $('artClose').onclick = () => $('artZoom').close();
    $('toWorld').onclick = () => {
      const go = () => VoxelTab.show(worlds()[index]);
      if (document.startViewTransition && !reducedMotion())
        document.startViewTransition(() => {
          go();
        });
      else go();
    };
    $('backMood').onclick = () => gallery(false);
    document.addEventListener('keydown', (e) => {
      if (
        screen !== 'gallery' ||
        document.querySelector('dialog[open]') ||
        e.target.closest('select,input,textarea')
      )
        return;
      if (e.key === 'Escape' && $('gallery').classList.contains('showBanner'))
        $('toggleMoodBar').click();
      const step = {
        ArrowLeft: index % 2 ? -1 : 0,
        ArrowRight: index % 2 ? 0 : 1,
        ArrowUp: index > 1 ? -2 : 0,
        ArrowDown: index > 1 ? 0 : 2,
      }[e.key];
      if (step) {
        e.preventDefault();
        visit(index + step);
      }
    });
    move(0);
  });
  return { open, worlds, move, refreshFinished, current: () => index };
})();
