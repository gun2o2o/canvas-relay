"use strict";
const Flow=(()=>{
  const el=id=>document.getElementById(id);
  // Names are UI roles. These six cards map to real LangGraph nodes, not six separate models.
  const puzzleTasks=[
    {key:'prepare',name:'Planner',role:'입력 준비',kind:'local',desc:'입력한 이야기와 고정 그림체를 생성 지시문으로 정리해요.',steps:[['prepare.prompt','이야기 + 그림체 지시문 구성']]},
    {key:'piece_art',name:'Art',role:'그림 조각 생성',kind:'image',desc:'이번 이야기만 담은 독립적인 그림 한 장을 만들어요.',steps:[['piece_art.generate','참조 이미지 전달 → 그림 생성 요청']]},
    {key:'piece_save',name:'Keeper',role:'조각 보관 · 분기',kind:'local',desc:'그림을 바구니에 저장하고 필요한 조각 수를 확인해요.',steps:[['piece_save.decode','이미지 읽기 · 저장 형식 변환'],['piece_save.persist','원문과 그림 저장 · 조각 수 확인']]},
    {key:'plan',name:'Composer',role:'전체 구도 설계',kind:'vision',desc:'모든 그림과 문장을 함께 보고 하나의 풍경으로 배치해요.',steps:[['plan.references','전체 조각 모음판 · 원문 목록 구성'],['plan.infer','시각 정보와 원문으로 배치 계획 요청'],['plan.coverage','조각 번호 누락·중복 검사 · 계획 저장']]},
    {key:'final_art',name:'Patcher',role:'하나의 풍경 생성',kind:'image',desc:'배치 계획과 전체 그림을 참조해 한 장으로 다시 그려요.',steps:[['final_art.prompt','그림체 + 전체 구도 지시문 구성'],['final_art.generate','전체 조각을 참조해 최종 그림 생성']]},
    {key:'final_save',name:'Archivist',role:'완성작 저장',kind:'local',desc:'완성된 그림을 갤러리에 저장해요.',steps:[['final_save.decode','완성 이미지 읽기 · 저장 형식 변환'],['final_save.publish','공유 갤러리에 완성작 등록'],['final_save.persist','바구니 완료 처리 · 결과 연결']]}
  ];
  const journalTasks=[
    {key:'remember',name:'Memory',role:'지난 이야기 불러오기',kind:'local',desc:'이 기록장의 이야기 묶음과 최근 기록을 읽어요.',steps:[['remember','기존 묶음 · 날짜 · 지난 장면 조회']]},
    {key:'route',name:'Router',role:'이야기 연결 제안',kind:'vision',desc:'날짜가 아닌 사건·인물·활동의 관련성으로 묶음을 제안해요.',steps:[['route','일기 분석 · 기존 연결 또는 새 묶음 제안']]},
    {key:'question',name:'Listener',role:'부족한 맥락 질문',kind:'local',desc:'답변하면 Memory → Router로 다시 연결해요. 질문을 건너뛸 수도 있어요.',steps:[['question','질문 저장 · 사용자 답변 기다리기']]},
    {key:'review',name:'Reviewer',role:'이야기 묶음 정리',kind:'local',desc:'일기에서 확인한 내용으로 AI가 제안한 묶음을 저장하고 소재를 그려요.',steps:[['review','묶음과 장면 저장']]},
    {key:'journal_art',name:'Art',role:'투명 소재 그리기',kind:'image',desc:'확인한 내용만 같은 그림체의 투명 소재로 그려요. 크기와 비율에 따라 수십 개 조각으로 나눠요.',steps:[['journal_art','확인한 장면 생성 · 다음 장면 반복'],['journal_art.store','투명 소재 저장 · 크기에 따라 수십 조각 분할']]},
    {key:'journal_save',name:'Keeper',role:'일기 저장 · 캔버스 배치',kind:'local',desc:'빈 주간 캔버스에 장면을 놓아요. 일곱 번째 일기를 저장하면 주간 배경을 그리기 시작해요.',steps:[['journal_save','일기 저장 · 주간 배치 · 완성 확인']]}
  ];
  const reflectionTasks=[
    {key:'reflect_gather',name:'Memory',role:'기간 기록 모으기',kind:'local',desc:'선택 기간의 확인된 기록만 읽어요. 미완성 이야기 묶음도 포함해요.',steps:[['reflect_gather','기간 · 원문 · 출처 조각 확인']]},
    {key:'reflect_events',name:'Arranger',role:'소재별 위치 설계',kind:'vision',desc:'소재가 여러 개면 AI가 위치와 크기를 정해요. 서버가 원본 소재를 그대로 배치하고 보관해요.',steps:[['reflect_events.layout','소재 위치 · 크기 계획 (하나면 자동 배치)'],['reflect_events.compose','투명 소재 원본 합성 · 결과 보관']]},
    {key:'reflect_plan',name:'Composer',role:'전체 회고 배치',kind:'vision',desc:'모든 이야기 묶음의 상징과 클릭 위치를 계획하고 누락을 검사해요. 사건 하나만 마무리할 때는 서버에서 처리해요.',steps:[['reflect_plan','구도 · 안내 위치 계획 · 묶음 누락 검사']]},
    {key:'reflect_art',name:'Patcher',role:'배경 생성 · 소재 합성',kind:'image',desc:'AI로 같은 그림체의 배경을 만들고 원본 소재들을 해당 위치에 합성해요. 소재 영역부터 1,536조각으로 조립해요.',steps:[['reflect_art.background','배경 이미지 생성 요청'],['reflect_art.compose','원본 합성 · 1,536조각 영역 배정']]},
    {key:'reflect_save',name:'Archivist',role:'회고와 출처 저장',kind:'local',desc:'그림의 번호를 누르면 해당 이야기와 원문으로 돌아갈 수 있어요.',steps:[['reflect_save','완성 그림 · 출처 연결 저장']]}
  ];
  const monthTasks=[
    {key:'reflect_gather',name:'Memory',role:'네 주의 장면 모으기',kind:'local',desc:'이 달에 완성한 일기 28편에서 원본 장면을 가져와요.',steps:[['reflect_gather','이 달에 저장한 장면 확인']]},
    {key:'month_themes',name:'Composer',role:'큰 주제 찾기',kind:'text',desc:'네 주에 걸쳐 이어지는 주제를 찾고 주마다 한두 장의 대표 그림을 골라요.',steps:[['month_themes','주제 묶음 확인 · 배치 계획 저장']]},
    {key:'month_highlights',name:'Art',role:'주간 대표 그림 그리기',kind:'image',desc:'같은 주에 있었던 관련 일기 그림을 참고해 주제마다 한 장면을 새로 그려요.',steps:[['month_highlights.paint','대표 그림 생성 · 저장']]},
    {key:'month_layout',name:'Arranger',role:'빈 캔버스에 배치',kind:'local',desc:'주제별로 장면을 놓고 그 위치를 배경 그리기 단계에 전달해요.',steps:[['month_layout','초안 배치 저장']]},
    {key:'month_art',name:'Patcher',role:'주제별 월간 풍경 그리기',kind:'image',desc:'주별 대표 그림의 배치에 맞춰 배경을 그리고 한 풍경으로 합쳐요.',steps:[['month_art.background','월간 배경 그리기'],['month_art.compose','주제별 소재 합성']]},
    {key:'reflect_save',name:'Archivist',role:'월간 그림 저장',kind:'local',desc:'한 달 그림과 주제별 일기를 함께 보관해요.',steps:[['reflect_save','한 달 그림 저장']]}
  ];
  const weekTasks=[
    {key:'reflect_gather',name:'Memory',role:'확정한 주간 배치 읽기',kind:'local',desc:'그림의 위치를 불러와요.',steps:[['reflect_gather','주간 배치 확인']]},
    {key:'week_art',name:'Patcher',role:'주간 배경 그리기',kind:'image',desc:'빈 캔버스에 놓인 장면에 맞춰 배경을 그려요.',steps:[['week_art.background','배경 그리기'],['week_art.compose','원본 장면 합성']]},
    {key:'reflect_save',name:'Archivist',role:'주간 그림 저장',kind:'local',desc:'확정한 위치에 장면을 합친 주간 그림을 보관해요.',steps:[['reflect_save','주간 그림 저장']]}
  ];
  const voxelTasks=[
    {key:'voxel_source',name:'Source',role:'원본 그림 읽기',kind:'browser',desc:'선택한 그림 파일을 불러와요.',steps:[['voxel_source','원본 그림 가져오기']]},
    {key:'voxel_vision',name:'World Builder',role:'물체와 지형 배치',kind:'onnx',desc:'Depth Anything V2와 DETR로 물체의 경계와 깊이를 읽고 땅, 물, 하늘과 생물의 위치를 정해요.',steps:[['voxel_vision','지형 · 위치 · 생물 목록']]},
    {key:'voxel_motion',name:'Motion Director',role:'생물별 동작 판단',kind:'clip',desc:'각 생물이 그려진 부분을 원본에서 다시 보고, 걷기·활공·헤엄치기 등 어울리는 동작을 골라요. B와 C에서 사용해요.',steps:[['voxel_motion','동작 선택 · 종류별 검증']]},
    {key:'voxel_build',name:'Voxel',role:'복셀 조립과 이동 경로',kind:'browser',desc:'A는 원본 구도를 살려요. B와 C는 물가와 장애물을 확인해 경로를 잡고, 이동 속도에 맞춰 관절을 움직여요.',steps:[['voxel_build','입체 모형 · 움직임 연결']]}
  ];
  let tasks=puzzleTasks;
  const texts={running:'실행 중',done:'완료',error:'오류',waiting:'대기',unknown:'기록 없음'};
  let current=null,events=[],cards=[],mode='demo',previousActive='',historyMissing=false;
  const manualReflectionTasks=[
    reflectionTasks[0],
    {key:'reflect_manual',name:'Arranger',role:'확정한 배치 불러오기',kind:'local',desc:'캔버스에서 확정한 소재와 위치를 그대로 사용해요.',steps:[['reflect_manual','확정 소재와 좌표 읽기']]},
    ...reflectionTasks.slice(3)
  ];
  const labels=new Map([...voxelTasks,...weekTasks,...monthTasks,...puzzleTasks,...journalTasks,...reflectionTasks,...manualReflectionTasks].flatMap(t=>[[t.key,t.role],...t.steps]));
  const make=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;};
  function callType(kind){
    if(kind==='clip')return 'LangChain · CLIP';
    if(kind==='browser')return '브라우저 처리';
    if(kind==='onnx')return 'LangGraph · 로컬 AI';
    if(kind==='local')return '서버 처리 · AI 호출 없음';if(mode==='demo')return '시연 모드 · AI 연결 없음';if(kind==='text')return mode==='chat'?'Codex 작업 요청 · 주제 분류':'LangChain → OpenAI · 주제 분류';if(mode==='chat')return kind==='vision'?'Codex 작업 요청 · 구도 계획':'Codex 작업 요청 · 이미지 생성';return kind==='vision'?'LangChain → OpenAI · 시각 분석':'OpenAI Images API · 이미지 생성';}
  function build(){const map=el('flowNodes');map.replaceChildren();cards=[];tasks.forEach((t,i)=>{
    const card=make('details','agent-card waiting'),head=make('summary','agent-head'),names=make('span','agent-titles'),name=make('strong','',t.name),role=make('span','',t.role),badge=make('span','agent-badge','대기');
    names.append(name,role);head.append(names,badge);const kind=make('p','agent-call'),body=make('div','agent-body'),desc=make('p','agent-description',t.desc),steps=make('ul','agent-steps');
    const rows=t.steps.map(([key,label])=>{const row=make('li','waiting'),dot=make('span','step-dot','○'),txt=make('span','',label),status=make('small','','대기');row.append(dot,txt,status);steps.append(row);return {key,row,dot,status};});
    body.append(desc,steps);card.append(head,kind,body);map.append(card);let branch=null;
    const fork=i===2&&tasks!==voxelTasks;
    if(i<tasks.length-1){const wire=make('div','agent-wire',fork?'':'↓');if(fork){branch=make('span');wire.classList.add('agent-branch');wire.append(branch);}map.append(wire);}
    cards.push({card,badge,kind,rows,branch});
  });}
  function latest(key){return events.filter(e=>e.node===key).at(-1);}
  function render(){if(!cards.length)build();const stage=tasks.findIndex(t=>t.key===current?.stage),active=['routing','drawing','composing'].includes(current?.status),count=current?.pieces?.length||0,total=(current?.size||3)**2;
    const activeKey=active?current.stage:'';
    tasks.forEach((t,i)=>{
      const c=cards[i],event=latest(t.key);let status=event?.status||(historyMissing?'unknown':'waiting');
      if(!event&&current?.run_id&&i===stage)status=current.status==='error'?'error':active?'running':'done';
      c.card.className='agent-card '+status;c.badge.textContent=texts[status]||status;c.kind.textContent=callType(current?.kind==='event'&&t.key==='reflect_plan'?'local':t.kind);
      if(activeKey&&activeKey!==previousActive)c.card.open=t.key===activeKey;
      for(const row of c.rows){const e=latest(row.key),state=e?.status||(historyMissing?'unknown':'waiting');row.row.className=state;row.dot.textContent={running:'●',done:'✓',error:'!',waiting:'○',unknown:'·'}[state];row.status.textContent=texts[state];
        if(e&&state==='done'){const start=events.find(v=>v.node===row.key&&v.status==='running');if(start)row.status.textContent=(e.at-start.at<.1?'0.1초 미만':(e.at-start.at).toFixed(1)+'초')+' · 완료';}}
      if(c.branch)c.branch.textContent=current?.workflow==='month'?'주별 대표 그림 → 월간 배치 ↓':current?.workflow==='journal'?'답변 → 다시 연결 ↺ · 묶음 정리 → 그림 생성 ↓':current?.workflow==='reflection'?(current.placements?'배경과 원본 합성 → 저장 ↓':'각 묶음 그림 → 자유로운 한 장의 회고 ↓'):count<total?`${count} / ${total} 조각 · 부족하면 다음 입력 ↺`:`${count} / ${total} 조각 · 모두 모이면 전체 구도 설계 ↓`;
    });previousActive=activeKey;
    el('flowAgent').textContent=mode==='chat'?'Codex 요청 모드':mode==='openai'?'OpenAI API 모드':'시연 모드';
    el('flowSummary').textContent=current?.workflow==='week'?'LangGraph · 확정한 배치로 주간 그림 그리기':current?.workflow==='month'?'LangGraph · 주제별 한 달 그림':current?.workflow==='journal'?'LangGraph · 사건을 잇는 일기\n기억 → 분류 → 질문/확인 → 장면 생성':current?.workflow==='reflection'?(current.placements?'LangGraph · 직접 배치한 이야기 그림\n소재 확인 → 확정 배치 → 배경·합성 → 저장':'LangGraph · 사건별 그림에서 기간 회고로\n기간 수집 → 사건별 그림 → 전체 배치 → 통합'):`LangGraph · ${current?.size||3}×${current?.size||3} · ${count}/${total} 조각\n6개 작업 노드 · 생성 단계에서만 AI 호출`;
    const sub=events.filter(e=>e.status==='running'&&e.node.includes('.')&&!events.some(v=>v.node===e.node&&v.at>=e.at&&v.status!=='running')).at(-1);
    el('flowStatus').textContent=current?.error||(historyMissing?'이전 작업의 상세 기록은 남아 있지 않아요. 새 요청부터 실시간으로 표시해요.':active?(labels.get(sub?.node)||tasks[stage]?.role||'준비')+' 진행 중':current?.workflow==='journal'?(current.status==='question'?'답변하거나 질문을 건너뛰어 주세요.':current.status==='review'?'제안된 묶음과 내용을 확인해 주세요.':current.status==='done'?'이야기를 저장했어요. 원하는 날 다시 이어갈 수 있어요.':'일기를 보내면 실행 흐름이 나타나요.'):current?.status==='layout'?'그림을 옮긴 뒤 배경 만들기를 눌러 주세요.':current?.workflow==='week'?'주간 그림을 저장했어요.':current?.workflow==='month'?(current.status==='ready'?'한 달 그림을 저장했어요.':'한 달의 주제를 모을 준비가 됐어요.'):current?.workflow==='reflection'?'회고 그림을 저장했어요.':current?.run_id?(count<total?'조각 저장 완료 · 다음 이야기를 기다려요.':'그림을 완성해 갤러리에 저장했어요.'):'이야기를 보내면 실행 중인 노드가 반짝여요.');
    if(current?.workflow==='voxel'){
      el('flowAgent').textContent='로컬 AI · ONNX';
      el('flowSummary').textContent='LangGraph · 월드 구성 → 동작 판단 → 복셀 조립';
      const report=current.report;
      if(report){
        const mark=(key,text)=>{
          const c=cards[tasks.findIndex(t=>t.key===key)];
          c.card.className='agent-card done';c.badge.textContent=text;
          for(const r of c.rows){r.row.className='done';r.status.textContent=text;r.dot.textContent='·';}
        };
        if(report.cached)mark('voxel_vision','재사용');
        if(report.director==='idle')mark('voxel_motion','대상 없음');
        else if(report.director==='default')mark('voxel_motion','기본 동작');
        else if(report.cached)mark('voxel_motion','재사용');
      }
      el('flowStatus').textContent=current.error||(active?(tasks[stage]?.role||'준비')+' 진행 중':
        report?.actions?'B · C 동작 계획\n'+report.actions:'그림을 복셀 월드로 변환했어요.');
    }
    const log=el('flowLog');log.replaceChildren();for(const e of [...events].reverse().slice(0,24)){const li=make('li'),time=make('time','',new Date(e.at*1000).toLocaleTimeString('ko-KR',{hour12:false}));li.append(time,document.createTextNode((labels.get(e.node)||({enqueue:'요청 등록',claim:'작업 인수',inspect:'참조 확인',draw:'이미지 생성',deliver:'결과 수신'}[e.node])||e.node)+' · '+(texts[e.status]||e.status)));log.append(li);}
  }
  async function refresh(){if(!current?.run_id||historyMissing)return;const id=current.run_id;try{const r=await fetch('/api/runs/'+id);if(r.ok&&current?.run_id===id){events=(await r.json()).events;render();}else if(r.status===404&&current?.run_id===id){historyMissing=true;render();}}catch{}}
  function toggle(open){el('flowPanel').hidden=!open;el('flowToggle').setAttribute('aria-expanded',String(open));document.body.classList.toggle('flow-open',open);if(open){render();refresh();el('flowClose').focus();}else el('flowToggle').focus();}
  el('flowToggle').onclick=()=>toggle(el('flowPanel').hidden);el('flowClose').onclick=()=>toggle(false);document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!el('flowPanel').hidden)toggle(false);});el('logout').onclick=async()=>{const r=await fetch('/api/logout',{method:'POST'});if(r.ok)location.reload();};
  fetch('/api/status').then(r=>r.json()).then(s=>{mode=s.mode;render();}).catch(()=>{});
  return{update(b){const next=b.workflow==='voxel'?voxelTasks:b.workflow==='week'?weekTasks:b.workflow==='month'?monthTasks:b.workflow==='journal'?journalTasks:b.workflow==='reflection'?(b.placements?manualReflectionTasks:reflectionTasks):puzzleTasks;if(tasks!==next){tasks=next;cards=[];previousActive='';}if(tasks===voxelTasks||current?.workflow==='voxel'||current?.run_id!==b.run_id){events=[];previousActive='';historyMissing=false;}if(b.workflow==='voxel')events=b.events;current=b;render();},refresh};
})();
