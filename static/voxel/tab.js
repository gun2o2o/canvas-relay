'use strict';
// Build CPU scenes in advance. Only a visible tab owns a WebGL renderer.
const VoxelTab = (() => {
  let view = null,
    ticket = 0,
    selected = null,
    sources = [],
    paused = false,
    weather = 'sun';
  const type = 'B';
  function updateType(motions = []) {
    $('worldStage').dataset.type = type;
    const guide = '입체 모형';
    $('worldMotions').textContent = [guide, ...motions].join(' · ');
    $('worldAlign').title = '정면 보기';
    $('worldAlign').setAttribute('aria-label', $('worldAlign').title);
  }
  function orbitBadge(value) {
    $('worldOrbit').setAttribute('aria-pressed', String(value));
    $('worldOrbit').title = value ? '회전 멈추기' : '자동 회전';
  }
  function hide() {
    if (screen !== 'voxel') return;
    ++ticket;
    view?.dispose();
    view = null;
    orbitBadge(false);
    Flow.update(board);
    $('voxel').hidden = true;
    $('worldPicker').close();
    $('voxelNav').removeAttribute('aria-current');
    expand(false);
  }
  function expand(value) {
    $('worldStage').classList.toggle('expanded', value);
    const label = value ? '작게 보기' : '크게 보기';
    $('worldFull').title = label;
    $('worldFull').setAttribute('aria-label', label);
    $('worldFull')
      .querySelector('path')
      .setAttribute(
        'd',
        value ? 'M3 9h6V3m6 0v6h6M3 15h6v6m6 0v-6h6' : 'M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6'
      );
  }
  function setWeather(mode) {
    weather = mode;
    $('worldStage').dataset.weather = mode;
    document
      .querySelectorAll('#weather button')
      .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.weather === mode)));
    view?.weather(mode);
  }
  function pause(value) {
    paused = value;
    const btn = $('worldPlay'),
      label = paused ? '움직임 재생' : '일시 정지';
    btn.setAttribute('aria-label', label);
    btn.title = label;
    btn.querySelector('path').setAttribute('d', paused ? 'M7 5v14l12-7Z' : 'M8 5v14m8-14v14');
    view?.pause(paused);
  }
  // A finished painting supersedes its temporary local cutout preview.
  const jobs = new Map();
  function prepare(source) {
    const { mood, members } = source;
    const key = source.worldUrl || JSON.stringify(members.map((p) => [p.id, p.src, p.cues]));
    const old = jobs.get(mood);
    if (old?.key === key) return old;
    old?.controller.abort();
    const job = { key, controller: new AbortController() };
    jobs.set(mood, job);
    const signal = job.controller.signal;
    function report(...args) {
      job.last = args;
      job.notify?.(...args);
    }
    job.promise = (async () => {
      if (source.worldUrl) {
        const { loadIsland } = await import('./agent.js');
        const scene = await loadIsland(source.worldUrl, signal, report);
        if (scene) return { plan: { sky: scene.sky }, scene, agent: true };
        job.fallback = true;
      }
      const { readPainting } = await import('./painting.js');
      const { makeDiorama } = await import('./diorama.js');
      const parts = [];
      for (const part of members) {
        signal.throwIfAborted();
        const plan = await readPainting(part, signal, report);
        parts.push({ plan, cues: part.cues || [] });
        if (members.length > 1) report('voxel_build', plan, parts.length);
      }
      signal.throwIfAborted();
      if (!parts.length) {
        const bytes = new Uint8Array(24 * 16 * 6);
        for (let n = 0; n < bytes.length; n += 6) bytes.set([135, 175, 92, 255, 120, 0], n);
        parts.push({
          plan: { width: 24, height: 16, bytes, labels: ['ground'], actors: [] },
          cues: [],
        });
      }
      const plan = { ...parts[0].plan, parts, mood };
      const scene = makeDiorama(plan);
      report('voxel_build', parts.at(-1).plan);
      return { plan, scene };
    })();
    job.promise.catch(() => {
      if (jobs.get(mood) === job) jobs.delete(mood);
    });
    return job;
  }
  async function select(source) {
    const t = ++ticket;
    $('retryIsland').hidden = true;
    $('worldPicker').close();
    let stage = null,
      report = null,
      agent = !!source.worldUrl;
    const events = [];
    function progress(next, error) {
      if (t !== ticket) return;
      const at = Date.now() / 1000;
      if (stage) events.push({ node: stage, status: error ? 'error' : 'done', at });
      if (next) events.push({ node: next, status: 'running', at });
      Flow.update({
        workflow: 'voxel',
        agent,
        stage: next || stage,
        events,
        error,
        report,
        status: error ? 'error' : next ? 'drawing' : 'ready',
      });
      stage = next;
    }
    progress('voxel_source');
    $('worldMessage').textContent = '그림을 불러오고 있어요…';
    try {
      const { createWorld, motionSummary } = await import('./world.js');
      if (t !== ticket) return;
      const reportProgress = (step, result) => {
        if (t !== ticket) return;
        if (result) report = motionSummary(result);
        progress(step);
        $('worldMessage').textContent = {
          voxel_vision: '그림 속 물체와 지형을 찾고 있어요…',
          voxel_motion: '사람과 동물에게 어울리는 움직임을 고르고 있어요…',
          voxel_build: '그림에 맞춰 블록을 쌓고 있어요…',
        }[step];
      };
      const list = source.members;
      let plan, scene;
      if (source.members) {
        const job = prepare(source);
        const notify = (step, result, count) => {
          if (t !== ticket) return;
          if (job.fallback) agent = false;
          if (agent) {
            progress(step);
            $('worldMessage').textContent = {
              vision: '완성 그림과 일기를 살펴보고 있어요…',
              design: '지형과 입체 모형, 움직임을 설계하고 있어요…',
              review: '원본 그림과 만든 월드를 비교하고 있어요…',
              revise: '물체의 위치와 크기를 조정하고 있어요…',
              ready: '저장한 월드를 열고 있어요…',
            }[step];
            return;
          }
          reportProgress(step, result);
          if (t === ticket && count)
            $('worldMessage').textContent = '그림을 모으고 있어요… ' + count + ' / ' + list.length;
        };
        job.notify = notify;
        if (job.last) notify(...job.last);
        try {
          ({ plan, scene } = await job.promise);
        } finally {
          if (job.notify === notify) job.notify = null;
        }
      }
      if (t !== ticket) return;
      if (source.members) EmotionGallery.move(source.mood);
      if (!view) view = createWorld($('worldCanvas'), orbitBadge);
      updateType(view.load(plan, type, scene));
      if (source.members) {
        const badge = agent
          ? '에이전트 월드'
          : source.worldUrl
            ? '에이전트 연결 실패 · 로컬 미리보기'
            : '배경 완성 전 · 로컬 미리보기';
        $('worldMotions').textContent = [badge, ...(scene?.motions || [])].join(' · ');
      }
      if (!reducedMotion())
        $('worldCanvas').animate(
          [
            { opacity: 0, transform: 'scale(.78)' },
            { opacity: 1, transform: 'scale(1)' },
          ],
          { duration: 600, easing: 'ease-out' }
        );
      setWeather(weather);
      pause(paused);
      if (!agent && source.worldUrl) {
        $('retryIsland').hidden = false;
        $('retryIsland').onclick = async () => {
          $('retryIsland').disabled = true;
          try {
            await api(source.worldUrl.split('/mood-canvas/')[0] + '/mood-canvas', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                mood: moods[source.mood],
                ids: list.map((p) => p.id),
                retry_world: true,
              }),
            });
            if (t !== ticket) return;
            jobs.delete(source.mood);
            await select(source);
          } catch (e) {
            if (t === ticket) $('worldMessage').textContent = e.message;
          } finally {
            $('retryIsland').disabled = false;
          }
        };
      }
      selected = source;
      $('voxelTitle').textContent = source.members ? source.name : '복셀 월드';
      $('worldOriginal').disabled = !list.length;
      $('worldThumb').src = source.src;
      $('worldName').textContent = source.name;
      $('worldKind').textContent = source.kind;
      $('worldMessage').textContent = list.length ? '' : '아직 이 감정의 그림이 없어요.';
      progress(null);
    } catch (e) {
      if (t !== ticket) return;
      console.warn('복셀 월드', e);
      $('worldMessage').textContent =
        e.message === 'WebGL2'
          ? '3D 화면을 열 수 없어요. 브라우저의 하드웨어 가속을 확인해 주세요.'
          : e.message;
      progress(null, $('worldMessage').textContent);
    }
  }
  async function library() {
    await EmotionGallery.open();
    return [['감정 월드', EmotionGallery.worlds()]];
  }
  function renderPicker() {
    const root = $('worldChoices');
    root.replaceChildren();
    for (const [name, items, fallback] of sources) {
      const heading = document.createElement('h3');
      heading.textContent = name;
      root.append(heading);
      if (!items.length) {
        const p = document.createElement('p');
        p.textContent = fallback;
        root.append(p);
        continue;
      }
      const grid = document.createElement('div');
      grid.className = 'world-options';
      for (const s of items) {
        const b = document.createElement('button'),
          label = document.createElement('span'),
          img = cardArt(s.src, '');
        if (s.cutout) img.className = 'cutout-preview';
        label.textContent = s.name;
        b.title = s.name;
        b.setAttribute('aria-pressed', String(selected?.mood === s.mood));
        b.append(img, label);
        b.onclick = () => select(s);
        grid.append(b);
      }
      root.append(grid);
    }
  }
  async function show(target) {
    if (screen === 'voxel') return;
    const t = ++ticket;
    cancelReveal();
    screen = 'voxel';
    for (const id of ['journal', 'gallery', 'studio']) $(id).hidden = true;
    for (const id of ['journalNav', 'galleryNav']) $(id).removeAttribute('aria-current');
    $('voxelTitle').textContent = target?.members ? target.name : '복셀 월드';
    $('voxel').hidden = false;
    $('voxelNav').setAttribute('aria-current', 'page');
    history.replaceState(null, '', '#voxel');
    $('worldMessage').textContent = '그림을 찾고 있어요…';
    selected = null;
    $('worldThumb').removeAttribute('src');
    $('worldName').textContent = $('worldKind').textContent = '';
    $('worldOriginal').disabled = true;
    $('pickWorld').disabled = true;
    if (!reducedMotion())
      $('voxel').animate(
        [
          { opacity: 0, transform: 'translateY(20px)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 450 }
      );
    if (target?.members) {
      sources = [['감정 월드', EmotionGallery.worlds()]];
      $('pickWorld').disabled = false;
      return select(target);
    }
    sources = await library();
    if (t !== ticket) return;
    $('pickWorld').disabled = false;
    const source = sources[0][1][EmotionGallery.current()];
    await select(source);
  }
  document.addEventListener('DOMContentLoaded', () => {
    paused = reducedMotion();
    updateType();
    $('worldOrbit').onclick = () =>
      view?.spin($('worldOrbit').getAttribute('aria-pressed') !== 'true');
    $('voxelNav').onclick = show;
    $('pickWorld').onclick = async () => {
      renderPicker();
      $('worldPicker').showModal();
      const t = ticket;
      const groups = await library();
      if (t !== ticket || !$('worldPicker').open) return;
      if (JSON.stringify(groups) !== JSON.stringify(sources)) {
        sources = groups;
        renderPicker();
      }
    };
    $('closeWorld').onclick = () => $('worldPicker').close();
    $('worldOriginal').onclick = () => {
      if (selected) showDetail(selected.name, selected.src);
    };
    $('worldPlay').onclick = () => pause(!paused);
    $('worldOut').onclick = () => view?.zoom(0.84);
    $('worldIn').onclick = () => view?.zoom(1 / 0.84);
    $('worldAlign').onclick = () => view?.align();
    $('worldReset').onclick = () => view?.reset();
    $('worldFull').onclick = () => expand(!$('worldStage').classList.contains('expanded'));
    document
      .querySelectorAll('#weather button')
      .forEach((b) => (b.onclick = () => setWeather(b.dataset.weather)));
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && screen === 'voxel' && !document.querySelector('dialog[open]'))
        expand(false);
    });
    if (location.hash === '#voxel') show();
  });
  return { hide, show, prepare };
})();
