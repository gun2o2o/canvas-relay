'use strict';
const Flow = (() => {
  const el = (id) => document.getElementById(id);
  const journalTasks = [
    {
      key: 'remember',
      name: 'Memory',
      role: '지난 이야기 불러오기',
      kind: 'local',
      desc: '이 기록장의 이야기 묶음과 최근 기록을 읽어요.',
      steps: [['remember', '기존 묶음 · 날짜 · 지난 장면 조회']],
    },
    {
      key: 'route',
      name: 'Router',
      role: '이야기 연결 제안',
      kind: 'vision',
      desc: '날짜가 아닌 사건·인물·활동의 관련성으로 묶음을 제안해요.',
      steps: [['route', '일기 분석 · 기존 연결 또는 새 묶음 제안']],
    },
    {
      key: 'question',
      name: 'Listener',
      role: '부족한 맥락 질문',
      kind: 'local',
      desc: '답변하면 Memory → Router로 다시 연결해요. 질문을 건너뛸 수도 있어요.',
      steps: [['question', '질문 저장 · 사용자 답변 기다리기']],
    },
    {
      key: 'review',
      name: 'Reviewer',
      role: '이야기 묶음 정리',
      kind: 'local',
      desc: '일기에서 확인한 내용으로 AI가 제안한 묶음을 저장하고 소재를 그려요.',
      steps: [['review', '묶음과 장면 저장']],
    },
    {
      key: 'journal_art',
      name: 'Art',
      role: '투명 소재 그리기',
      kind: 'image',
      desc: '확인한 내용만 같은 그림체의 투명 소재로 그려요. 크기와 비율에 따라 수십 개 조각으로 나눠요.',
      steps: [
        ['journal_art', '확인한 장면 생성 · 다음 장면 반복'],
        ['journal_art.store', '투명 소재 저장 · 크기에 따라 수십 조각 분할'],
      ],
    },
    {
      key: 'journal_save',
      name: 'Keeper',
      role: '일기 저장',
      kind: 'local',
      desc: '모든 장면이 완성됐는지 확인하고 일기를 저장해요.',
      steps: [['journal_save', '장면 확인 · 저장']],
    },
  ];
  const reflectionTasks = [
    {
      key: 'reflect_gather',
      name: 'Memory',
      role: '기간 기록 모으기',
      kind: 'local',
      desc: '선택 기간의 확인된 기록만 읽어요. 미완성 이야기 묶음도 포함해요.',
      steps: [['reflect_gather', '기간 · 원문 · 출처 조각 확인']],
    },
    {
      key: 'reflect_events',
      name: 'Arranger',
      role: '소재별 위치 설계',
      kind: 'vision',
      desc: '소재가 여러 개면 AI가 위치와 크기를 정해요. 서버가 원본 소재를 그대로 배치하고 보관해요.',
      steps: [
        ['reflect_events.layout', '소재 위치 · 크기 계획 (하나면 자동 배치)'],
        ['reflect_events.compose', '투명 소재 원본 합성 · 결과 보관'],
      ],
    },
    {
      key: 'reflect_plan',
      name: 'Composer',
      role: '전체 회고 배치',
      kind: 'vision',
      desc: '모든 이야기 묶음의 상징과 클릭 위치를 계획하고 누락을 검사해요. 사건 하나만 마무리할 때는 서버에서 처리해요.',
      steps: [['reflect_plan', '구도 · 안내 위치 계획 · 묶음 누락 검사']],
    },
    {
      key: 'reflect_art',
      name: 'Patcher',
      role: '배경 생성 · 소재 합성',
      kind: 'image',
      desc: 'AI로 같은 그림체의 배경을 만들고 원본 소재들을 해당 위치에 합성해요. 소재 영역부터 1,536조각으로 조립해요.',
      steps: [
        ['reflect_art.background', '배경 이미지 생성 요청'],
        ['reflect_art.compose', '원본 합성 · 1,536조각 영역 배정'],
      ],
    },
    {
      key: 'reflect_save',
      name: 'Archivist',
      role: '회고와 출처 저장',
      kind: 'local',
      desc: '그림의 번호를 누르면 해당 이야기와 원문으로 돌아갈 수 있어요.',
      steps: [['reflect_save', '완성 그림 · 출처 연결 저장']],
    },
  ];
  const agentTasks = [
    ['voxel_source', 'Canvas', '완성 그림과 일기 불러오기', 'browser'],
    ['vision', 'Vision', '물체와 관계 파악', 'vision'],
    ['design', 'Terrain · Modeling · Motion', '지형 · 모형 · 동작 병렬 설계', 'vision'],
    ['review', 'Reviewer', '입체 장면과 원본 비교', 'vision'],
    ['revise', 'Builder', '필요한 위치와 크기 수정', 'local'],
    ['ready', 'World', '저장된 월드 표시', 'browser'],
  ].map(([key, name, role, kind]) => ({ key, name, role, kind, desc: role, steps: [] }));
  const voxelTasks = [
    {
      key: 'voxel_source',
      name: 'Source',
      role: '원본 그림 읽기',
      kind: 'browser',
      desc: '선택한 그림 파일을 불러와요.',
      steps: [['voxel_source', '원본 그림 가져오기']],
    },
    {
      key: 'voxel_vision',
      name: 'World Builder',
      role: '물체와 지형 배치',
      kind: 'onnx',
      desc: 'Depth Anything V2와 DETR로 물체의 경계와 깊이를 읽고 땅, 물, 하늘과 생물의 위치를 정해요.',
      steps: [['voxel_vision', '지형 · 위치 · 생물 목록']],
    },
    {
      key: 'voxel_motion',
      name: 'Motion Director',
      role: '생물별 동작 판단',
      kind: 'clip',
      desc: '각 생물이 그려진 부분을 원본에서 다시 보고, 걷기·활공·헤엄치기 등 어울리는 동작을 골라요. B와 C에서 사용해요.',
      steps: [['voxel_motion', '동작 선택 · 종류별 검증']],
    },
    {
      key: 'voxel_build',
      name: 'Voxel',
      role: '복셀 조립과 이동 경로',
      kind: 'browser',
      desc: 'A는 원본 구도를 살려요. B와 C는 물가와 장애물을 확인해 경로를 잡고, 이동 속도에 맞춰 관절을 움직여요.',
      steps: [['voxel_build', '입체 모형 · 움직임 연결']],
    },
  ];
  let tasks = journalTasks;
  const texts = {
    running: '실행 중',
    done: '완료',
    error: '오류',
    waiting: '대기',
    unknown: '기록 없음',
  };
  let current = null,
    events = [],
    cards = [],
    mode = 'demo',
    previousActive = '',
    historyMissing = false;
  const manualReflectionTasks = [
    reflectionTasks[0],
    {
      key: 'reflect_manual',
      name: 'Arranger',
      role: '확정한 배치 불러오기',
      kind: 'local',
      desc: '캔버스에서 확정한 소재와 위치를 그대로 사용해요.',
      steps: [['reflect_manual', '확정 소재와 좌표 읽기']],
    },
    ...reflectionTasks.slice(3),
  ];
  const labels = new Map(
    [
      ...agentTasks,
      ...voxelTasks,
      ...journalTasks,
      ...reflectionTasks,
      ...manualReflectionTasks,
    ].flatMap((t) => [[t.key, t.role], ...t.steps])
  );
  const make = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  function callType(kind) {
    if (kind === 'clip') return 'LangChain · CLIP';
    if (kind === 'browser') return '브라우저 처리';
    if (kind === 'onnx') return 'LangGraph · 로컬 AI';
    if (kind === 'local') return '서버 처리 · AI 호출 없음';
    if (mode === 'demo') return '시연 모드 · AI 연결 없음';
    if (kind === 'text')
      return mode === 'chat' ? 'Codex 작업 요청 · 주제 분류' : 'LangChain → OpenAI · 주제 분류';
    if (mode === 'chat')
      return kind === 'vision' ? 'Codex 작업 요청 · 구도 계획' : 'Codex 작업 요청 · 이미지 생성';
    return kind === 'vision' ? 'LangChain → OpenAI · 시각 분석' : 'OpenAI Images API · 이미지 생성';
  }
  function build() {
    const map = el('flowNodes');
    map.replaceChildren();
    cards = [];
    tasks.forEach((t, i) => {
      const card = make('details', 'agent-card waiting'),
        head = make('summary', 'agent-head'),
        names = make('span', 'agent-titles'),
        name = make('strong', '', t.name),
        role = make('span', '', t.role),
        badge = make('span', 'agent-badge', '대기');
      names.append(name, role);
      head.append(names, badge);
      const kind = make('p', 'agent-call'),
        body = make('div', 'agent-body'),
        desc = make('p', 'agent-description', t.desc),
        steps = make('ul', 'agent-steps');
      const rows = t.steps.map(([key, label]) => {
        const row = make('li', 'waiting'),
          dot = make('span', 'step-dot', '○'),
          txt = make('span', '', label),
          status = make('small', '', '대기');
        row.append(dot, txt, status);
        steps.append(row);
        return { key, row, dot, status };
      });
      body.append(desc, steps);
      card.append(head, kind, body);
      map.append(card);
      let branch = null;
      const fork = i === 2 && tasks !== voxelTasks && tasks !== agentTasks;
      if (i < tasks.length - 1) {
        const wire = make('div', 'agent-wire', fork ? '' : '↓');
        if (fork) {
          branch = make('span');
          wire.classList.add('agent-branch');
          wire.append(branch);
        }
        map.append(wire);
      }
      cards.push({ card, badge, kind, rows, branch });
    });
  }
  function latest(key) {
    return events.filter((e) => e.node === key).at(-1);
  }
  function render() {
    if (!cards.length) build();
    const stage = tasks.findIndex((t) => t.key === current?.stage),
      active = ['routing', 'drawing', 'composing'].includes(current?.status);
    const activeKey = active ? current.stage : '';
    tasks.forEach((t, i) => {
      const c = cards[i],
        event = latest(t.key);
      let status = event?.status || (historyMissing ? 'unknown' : 'waiting');
      if (!event && current?.run_id && i === stage)
        status = current.status === 'error' ? 'error' : active ? 'running' : 'done';
      c.card.className = 'agent-card ' + status;
      c.badge.textContent = texts[status] || status;
      c.kind.textContent = callType(
        current?.kind === 'event' && t.key === 'reflect_plan' ? 'local' : t.kind
      );
      if (activeKey && activeKey !== previousActive) c.card.open = t.key === activeKey;
      for (const row of c.rows) {
        const e = latest(row.key),
          state = e?.status || (historyMissing ? 'unknown' : 'waiting');
        row.row.className = state;
        row.dot.textContent = { running: '●', done: '✓', error: '!', waiting: '○', unknown: '·' }[
          state
        ];
        row.status.textContent = texts[state];
        if (e && state === 'done') {
          const start = events.find((v) => v.node === row.key && v.status === 'running');
          if (start)
            row.status.textContent =
              (e.at - start.at < 0.1 ? '0.1초 미만' : (e.at - start.at).toFixed(1) + '초') +
              ' · 완료';
        }
      }
      if (c.branch)
        c.branch.textContent =
          current?.workflow === 'journal'
            ? '답변 → 다시 연결 ↺ · 묶음 정리 → 그림 생성 ↓'
            : current?.workflow === 'reflection'
              ? current.placements
                ? '배경과 원본 합성 → 저장 ↓'
                : '각 묶음 그림 → 자유로운 한 장의 회고 ↓'
              : '답변 → 다시 연결 ↺ · 묶음 정리 → 그림 생성 ↓';
    });
    previousActive = activeKey;
    el('flowAgent').textContent =
      mode === 'chat' ? 'Codex 요청 모드' : mode === 'openai' ? 'OpenAI API 모드' : '시연 모드';
    el('flowSummary').textContent =
      current?.workflow === 'journal'
        ? 'LangGraph · 사건을 잇는 일기\n기억 → 분류 → 질문/확인 → 장면 생성'
        : current?.workflow === 'reflection'
          ? current.placements
            ? 'LangGraph · 직접 배치한 이야기 그림\n소재 확인 → 확정 배치 → 배경·합성 → 저장'
            : 'LangGraph · 사건별 그림에서 기간 회고로\n기간 수집 → 사건별 그림 → 전체 배치 → 통합'
          : 'LangGraph · 사건을 잇는 일기';
    const sub = events
      .filter(
        (e) =>
          e.status === 'running' &&
          e.node.includes('.') &&
          !events.some((v) => v.node === e.node && v.at >= e.at && v.status !== 'running')
      )
      .at(-1);
    el('flowStatus').textContent =
      current?.error ||
      (historyMissing
        ? '이전 작업의 상세 기록은 남아 있지 않아요. 새 요청부터 실시간으로 표시해요.'
        : active
          ? (labels.get(sub?.node) || tasks[stage]?.role || '준비') + ' 진행 중'
          : current?.workflow === 'journal'
            ? current.status === 'question'
              ? '답변하거나 질문을 건너뛰어 주세요.'
              : current.status === 'review'
                ? '제안된 묶음과 내용을 확인해 주세요.'
                : current.status === 'done'
                  ? '이야기를 저장했어요. 원하는 날 다시 이어갈 수 있어요.'
                  : '일기를 보내면 실행 흐름이 나타나요.'
            : current?.workflow === 'reflection'
              ? '회고 그림을 저장했어요.'
              : '이야기를 보내면 실행 중인 노드가 반짝여요.');
    if (current?.workflow === 'voxel' && current.agent) {
      el('flowSummary').textContent = 'LangGraph · 그림 분석 → 병렬 설계 → 조립 → 검토 → 저장';
      el('flowStatus').textContent =
        current.error || (active ? tasks[stage]?.role : '저장된 에이전트 월드를 열었어요.');
      if (!active && !current.error) {
        if (!latest('revise')) cards[4].badge.textContent = '저장본';
      }
      if (!active && !current.error)
        cards.slice(0, 4).forEach((c) => {
          c.card.className = 'agent-card done';
          c.badge.textContent = '완료';
        });
    } else if (current?.workflow === 'voxel') {
      el('flowAgent').textContent = '로컬 AI · ONNX';
      el('flowSummary').textContent = 'LangGraph · 월드 구성 → 동작 판단 → 복셀 조립';
      const report = current.report;
      if (report) {
        const mark = (key, text) => {
          const c = cards[tasks.findIndex((t) => t.key === key)];
          c.card.className = 'agent-card done';
          c.badge.textContent = text;
          for (const r of c.rows) {
            r.row.className = 'done';
            r.status.textContent = text;
            r.dot.textContent = '·';
          }
        };
        if (report.cached) mark('voxel_vision', '재사용');
        if (report.director === 'idle') mark('voxel_motion', '대상 없음');
        else if (report.director === 'default') mark('voxel_motion', '기본 동작');
        else if (report.cached) mark('voxel_motion', '재사용');
      }
      el('flowStatus').textContent =
        current.error ||
        (active
          ? (tasks[stage]?.role || '준비') + ' 진행 중'
          : report?.actions
            ? 'B · C 동작 계획\n' + report.actions
            : '그림을 복셀 월드로 변환했어요.');
    }
    const log = el('flowLog');
    log.replaceChildren();
    for (const e of [...events].reverse().slice(0, 24)) {
      const li = make('li'),
        time = make(
          'time',
          '',
          new Date(e.at * 1000).toLocaleTimeString('ko-KR', { hour12: false })
        );
      li.append(
        time,
        document.createTextNode(
          (labels.get(e.node) ||
            {
              enqueue: '요청 등록',
              claim: '작업 인수',
              inspect: '참조 확인',
              draw: '이미지 생성',
              deliver: '결과 수신',
            }[e.node] ||
            e.node) +
            ' · ' +
            (texts[e.status] || e.status)
        )
      );
      log.append(li);
    }
  }
  async function refresh() {
    if (!current?.run_id || historyMissing) return;
    const id = current.run_id;
    try {
      const r = await fetch('/api/runs/' + id);
      if (r.ok && current?.run_id === id) {
        events = (await r.json()).events;
        render();
      } else if (r.status === 404 && current?.run_id === id) {
        historyMissing = true;
        render();
      }
    } catch {}
  }
  function toggle(open) {
    el('flowPanel').hidden = !open;
    el('flowToggle').setAttribute('aria-expanded', String(open));
    document.body.classList.toggle('flow-open', open);
    if (open) {
      render();
      refresh();
      el('flowClose').focus();
    } else el('flowToggle').focus();
  }
  el('flowToggle').onclick = () => toggle(el('flowPanel').hidden);
  el('flowClose').onclick = () => toggle(false);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !el('flowPanel').hidden) toggle(false);
  });
  el('logout').onclick = async () => {
    const r = await fetch('/api/logout', { method: 'POST' });
    if (r.ok) location.reload();
  };
  fetch('/api/status')
    .then((r) => r.json())
    .then((s) => {
      mode = s.mode;
      render();
    })
    .catch(() => {});
  return {
    update(b) {
      const next =
        b.workflow === 'voxel'
          ? b.agent
            ? agentTasks
            : voxelTasks
          : b.workflow === 'journal'
            ? journalTasks
            : b.workflow === 'reflection'
              ? b.placements
                ? manualReflectionTasks
                : reflectionTasks
              : journalTasks;
      if (tasks !== next) {
        tasks = next;
        cards = [];
        previousActive = '';
      }
      if (tasks === voxelTasks || current?.workflow === 'voxel' || current?.run_id !== b.run_id) {
        events = [];
        previousActive = '';
        historyMissing = false;
      }
      if (b.workflow === 'voxel') events = b.events;
      current = b;
      render();
    },
    refresh,
  };
})();
