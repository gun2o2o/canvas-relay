"use strict";
const Flow = (() => {
  const el = id => document.getElementById(id);
  const statusText = {running:"실행 중",done:"완료",error:"실패",waiting:"대기",skipped:"이번 경로 밖"};
  let graph, events=[], runId="", timer, lastError="", finished=false;
  const timeText = value => new Date(value*1000).toLocaleTimeString("ko-KR",{hour12:false});
  let editing=false, localEvents=[], shapes=new Map();
  const labelFor=key=>{
    if(key==="blend" && runId)return editing?"칸 합성":"밑그림 배치";
    return graph.labels[key]||key;
  };
  const tasks = [
    {name:"Planner", label:"입력 준비", steps:["validate","locate","prompt","refs"]},
    {name:"Art", label:"그림 생성", steps:["enqueue","claim","inspect","draw","deliver","unavailable"]},
    {name:"Patcher", label:"그림 합성", steps:["check","blend","encode"]},
    {name:"Archivist", label:"작품 저장", steps:["publish","local"]}
  ];
  const svgNS="http://www.w3.org/2000/svg";
  function shape(tag, attrs, label){
    const node=document.createElementNS(svgNS,tag);
    for(const [key,value] of Object.entries(attrs))node.setAttribute(key,value);
    if(label!==undefined)node.textContent=label;
    return node;
  }
  function buildMap(){
    const map=el("flowNodes");
    const visibleTasks=tasks.filter(task=>task.steps.some(step=>graph.steps.includes(step)));
    el("flowAgent").textContent=graph.nodes[graph.provider].name;
    map.replaceChildren();
    shapes.clear();
    const width=320, nodeWidth=156, nodeHeight=48, gap=20, padding=8;
    const height=padding*2+visibleTasks.length*nodeHeight+Math.max(0,visibleTasks.length-1)*gap;
    map.setAttribute("viewBox",`0 0 ${width} ${height}`);
    visibleTasks.forEach((task,i)=>{
      const x=width/2, top=padding+i*(nodeHeight+gap);
      if(i>0){
        map.append(shape("path",{class:"wire",d:`M${x} ${top-gap}v${gap-3}m-4 -4 4 4 4 -4`}));
      }
      const node=shape("g",{class:"role waiting",transform:`translate(${x},${top})`,role:"img"});
      const tip=shape("title",{});
      node.append(tip,shape("rect",{x:-nodeWidth/2,y:0,width:nodeWidth,height:nodeHeight,rx:4}),
        shape("text",{class:"agent-name","text-anchor":"middle",y:20},task.name),
        shape("text",{class:"agent-role","text-anchor":"middle",y:37},task.label));
      map.append(node);shapes.set(task,{node,tip});
    });
  }
  function render(){
    if(!graph)return;
    if(!shapes.size)buildMap();
    const history=[...events,...localEvents].filter(e=>graph.steps.includes(e.node));
    const states=new Map(history.map(e=>[e.node,e.status]));
    for(const [task,{node,tip}] of shapes){
      const required=task.steps.filter(step=>graph.steps.includes(step));
      const reached=required.some(step=>states.has(step));
      let state="waiting";
      if(required.some(step=>states.get(step)==="error"))state="error";
      else if(states.get(required.at(-1))==="done")state="done";
      else if(reached)state=finished?"unknown":"running";
      const hint=task.name+" · "+task.label+" · "+(statusText[state]||"상태 확인 중단");
      if(node.getAttribute("class")!=="role "+state)node.setAttribute("class","role "+state);
      node.setAttribute("aria-label",hint);tip.textContent=hint;
    }
    const log=el("flowLog");log.replaceChildren();
    for(const e of history){
      const item=document.createElement("li"),stamp=document.createElement("time");
      stamp.textContent=timeText(e.at);item.append(stamp,document.createTextNode(labelFor(e.node)+" · "+statusText[e.status]));log.append(item);
    }
    const running=Array.from(states.keys()).find(k=>states.get(k)==="running");
    el("flowStatus").textContent=lastError||(finished?"실행 완료":running?labelFor(running)+" 진행 중":runId?"요청 전송 중":"입력을 보내면 실행 기록이 나타나요.");
  }
  async function refresh(id){
    if(!id||id!==runId)return;
    try{
      const r=await fetch("/api/runs/"+id);
      if(r.status===401){location.reload();return;}
      if(r.ok){const data=await r.json();if(id===runId && data.events.length>events.length){events=data.events;render();}}
    }catch{}
  }
  async function load(){
    if(!graph){
      const r=await fetch("/api/flow");if(!r.ok)throw Error();
      graph=await r.json();
    }
    render();
  }
  function toggle(open){
    el("flowPanel").hidden=!open;el("flowToggle").setAttribute("aria-expanded",String(open));
    if(open){load().catch(()=>{el("flowStatus").closest("details").open=true;el("flowStatus").textContent="실행 구조를 불러오지 못했어요.";});el("flowClose").focus();}
    else el("flowToggle").focus();
  }
  el("flowToggle").onclick=()=>toggle(el("flowPanel").hidden);
  el("flowClose").onclick=()=>toggle(false);
  document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!el("flowPanel").hidden)toggle(false);});
  el("logout").onclick=async()=>{const r=await fetch("/api/logout",{method:"POST"});if(r.ok)location.reload();};
  return {
    start(hasCanvas){
      clearInterval(timer);runId=Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,"0")).join("");
      events=[];localEvents=[];editing=hasCanvas;finished=false;lastError="";
      load().catch(()=>{});const id=runId;timer=setInterval(()=>refresh(id),700);render();return id;
    },
    async saving(){
      clearInterval(timer);await refresh(runId);
      localEvents.push({node:"local",status:"running",at:Date.now()/1000});render();
    },
    async finish(error=""){
      clearInterval(timer);
      if(localEvents.length)localEvents.push({node:"local",status:error?"error":"done",at:Date.now()/1000});
      else if(runId)await refresh(runId);
      finished=true;lastError=error;render();
    }
  };
})();
