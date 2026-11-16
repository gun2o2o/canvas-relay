"use strict";
const Flow=(()=>{
  const el=id=>document.getElementById(id);
  // Names are UI roles. These six cards map to real LangGraph nodes, not six separate models.
  const tasks=[
    {key:'prepare',name:'Planner',role:'입력 준비',kind:'local',desc:'입력한 이야기와 고정 그림체를 생성 지시문으로 정리해요.',steps:[['prepare.prompt','이야기 + 그림체 지시문 구성']]},
    {key:'piece_art',name:'Art',role:'그림 조각 생성',kind:'image',desc:'이번 이야기만 담은 독립적인 그림 한 장을 만들어요.',steps:[['piece_art.generate','참조 이미지 전달 → 그림 생성 요청']]},
    {key:'piece_save',name:'Keeper',role:'조각 보관 · 분기',kind:'local',desc:'그림을 바구니에 저장하고 필요한 조각 수를 확인해요.',steps:[['piece_save.decode','이미지 읽기 · 저장 형식 변환'],['piece_save.persist','원문과 그림 저장 · 조각 수 확인']]},
    {key:'plan',name:'Composer',role:'전체 구도 설계',kind:'vision',desc:'모든 그림과 문장을 함께 보고 하나의 풍경으로 배치해요.',steps:[['plan.references','전체 조각 모음판 · 원문 목록 구성'],['plan.infer','시각 정보와 원문으로 배치 계획 요청'],['plan.coverage','조각 번호 누락·중복 검사 · 계획 저장']]},
    {key:'final_art',name:'Patcher',role:'하나의 풍경 생성',kind:'image',desc:'배치 계획과 전체 그림을 참조해 한 장으로 다시 그려요.',steps:[['final_art.prompt','그림체 + 전체 구도 지시문 구성'],['final_art.generate','전체 조각을 참조해 최종 그림 생성']]},
    {key:'final_save',name:'Archivist',role:'완성작 저장',kind:'local',desc:'완성 그림을 갤러리에 저장하고 퍼즐 화면으로 전달해요.',steps:[['final_save.decode','완성 이미지 읽기 · 저장 형식 변환'],['final_save.publish','공유 갤러리에 완성작 등록'],['final_save.persist','바구니 완료 처리 · 결과 연결']]}
  ];
  const texts={running:'실행 중',done:'완료',error:'오류',waiting:'대기',unknown:'기록 없음'};
  let current=null,events=[],cards=[],mode='demo',previousActive='',historyMissing=false;
  const labels=new Map(tasks.flatMap(t=>[[t.key,t.role],...t.steps]));
  const make=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;};
  function callType(kind){if(kind==='local')return '서버 처리 · AI 호출 없음';if(mode==='demo')return '시연 모드 · AI 연결 없음';if(mode==='chat')return kind==='vision'?'Codex 작업 요청 · 구도 계획':'Codex 작업 요청 · 이미지 생성';return kind==='vision'?'LangChain → OpenAI · 시각 분석':'OpenAI Images API · 이미지 생성';}
  function build(){const map=el('flowNodes');map.replaceChildren();cards=[];tasks.forEach((t,i)=>{
    const card=make('details','agent-card waiting'),head=make('summary','agent-head'),names=make('span','agent-titles'),name=make('strong','',t.name),role=make('span','',t.role),badge=make('span','agent-badge','대기');
    names.append(name,role);head.append(names,badge);const kind=make('p','agent-call'),body=make('div','agent-body'),desc=make('p','agent-description',t.desc),steps=make('ul','agent-steps');
    const rows=t.steps.map(([key,label])=>{const row=make('li','waiting'),dot=make('span','step-dot','○'),txt=make('span','',label),status=make('small','','대기');row.append(dot,txt,status);steps.append(row);return {key,row,dot,status};});
    body.append(desc,steps);card.append(head,kind,body);map.append(card);let branch=null;
    if(i<tasks.length-1){const wire=make('div','agent-wire',i===2?'':'↓');if(i===2){branch=make('span');wire.classList.add('agent-branch');wire.append(branch);}map.append(wire);}
    cards.push({card,badge,kind,rows,branch});
  });}
  function latest(key){return events.filter(e=>e.node===key).at(-1);}
  function render(){if(!cards.length)build();const stage=tasks.findIndex(t=>t.key===current?.stage),active=['drawing','composing'].includes(current?.status),count=current?.pieces?.length||0,total=(current?.size||3)**2;
    const activeKey=active?current.stage:'';
    tasks.forEach((t,i)=>{
      const c=cards[i],event=latest(t.key);let status=event?.status||(historyMissing?'unknown':'waiting');
      if(!event&&current?.run_id&&i===stage)status=current.status==='error'?'error':active?'running':'done';
      c.card.className='agent-card '+status;c.badge.textContent=texts[status]||status;c.kind.textContent=callType(t.kind);
      if(activeKey&&activeKey!==previousActive)c.card.open=t.key===activeKey;
      for(const row of c.rows){const e=latest(row.key),state=e?.status||(historyMissing?'unknown':'waiting');row.row.className=state;row.dot.textContent={running:'●',done:'✓',error:'!',waiting:'○',unknown:'·'}[state];row.status.textContent=texts[state];
        if(e&&state==='done'){const start=events.find(v=>v.node===row.key&&v.status==='running');if(start)row.status.textContent=(e.at-start.at<.1?'0.1초 미만':(e.at-start.at).toFixed(1)+'초')+' · 완료';}}
      if(c.branch)c.branch.textContent=count<total?`${count} / ${total} 조각 · 부족하면 다음 입력 ↺`:`${count} / ${total} 조각 · 모두 모이면 전체 구도 설계 ↓`;
    });previousActive=activeKey;
    el('flowAgent').textContent=mode==='chat'?'Codex 요청 모드':mode==='openai'?'OpenAI API 모드':'시연 모드';
    el('flowSummary').textContent=`LangGraph · ${current?.size||3}×${current?.size||3} · ${count}/${total} 조각\n6개 작업 노드 · 생성 단계에서만 AI 호출`;
    const sub=events.filter(e=>e.status==='running'&&e.node.includes('.')&&!events.some(v=>v.node===e.node&&v.at>=e.at&&v.status!=='running')).at(-1);
    el('flowStatus').textContent=current?.error||(historyMissing?'이전 작업의 상세 기록은 남아 있지 않아요. 새 요청부터 실시간으로 표시해요.':active?(labels.get(sub?.node)||tasks[stage]?.role||'준비')+' 진행 중':current?.run_id?(count<total?'조각 저장 완료 · 다음 이야기를 기다려요.':'전체 그림 완성 · 퍼즐 화면으로 전달했어요.'):'이야기를 보내면 실행 중인 노드가 반짝여요.');
    const log=el('flowLog');log.replaceChildren();for(const e of [...events].reverse().slice(0,24)){const li=make('li'),time=make('time','',new Date(e.at*1000).toLocaleTimeString('ko-KR',{hour12:false}));li.append(time,document.createTextNode((labels.get(e.node)||({enqueue:'요청 등록',claim:'작업 인수',inspect:'참조 확인',draw:'이미지 생성',deliver:'결과 수신'}[e.node])||e.node)+' · '+(texts[e.status]||e.status)));log.append(li);}
  }
  async function refresh(){if(!current?.run_id||historyMissing)return;const id=current.run_id;try{const r=await fetch('/api/runs/'+id);if(r.ok&&current?.run_id===id){events=(await r.json()).events;render();}else if(r.status===404&&current?.run_id===id){historyMissing=true;render();}}catch{}}
  function toggle(open){el('flowPanel').hidden=!open;el('flowToggle').setAttribute('aria-expanded',String(open));document.body.classList.toggle('flow-open',open);if(open){render();refresh();el('flowClose').focus();}else el('flowToggle').focus();}
  el('flowToggle').onclick=()=>toggle(el('flowPanel').hidden);el('flowClose').onclick=()=>toggle(false);document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!el('flowPanel').hidden)toggle(false);});el('logout').onclick=async()=>{const r=await fetch('/api/logout',{method:'POST'});if(r.ok)location.reload();};
  fetch('/api/status').then(r=>r.json()).then(s=>{mode=s.mode;render();}).catch(()=>{});
  return{update(b){if(current?.run_id!==b.run_id){events=[];previousActive='';historyMissing=false;}current=b;render();},refresh};
})();
