"use strict";
// Load the 3D view only while this tab is visible. Diary writes remain in Journal.
const VoxelTab=(()=>{
  let view=null, analysis=null, ticket=0, selected=null, sources=[], paused=false, weather='sun';
  const choice=new URLSearchParams(location.search).get('voxel');
  let type=['A','B','C'].includes(choice)?choice:'C';
  function updateType(motions=[]){
    $('worldStage').dataset.type=type;
    for(const b of document.querySelectorAll('#worldTypes button[data-type]')){
      b.setAttribute('aria-pressed',String(type===b.dataset.type));
    }
    const guide={A:'원본 구도',B:'입체 모형',C:'정밀 복셀'}[type];
    $('worldMotions').textContent=[guide,...motions].join(' · ');
    $('worldAlign').title=type==='A'?'원본 구도로 보기':'정면 보기';
    $('worldAlign').setAttribute('aria-label',$('worldAlign').title);
  }
  function orbitBadge(value){
    $('worldOrbit').setAttribute('aria-pressed',String(value));
    $('worldOrbit').title=value?'회전 멈추기':'자동 회전';
  }
  const examples=[
    {kind:'예시 그림',name:'노을 지는 호숫가',src:'/examples/sunset-lake.webp'},
    {kind:'예시 그림',name:'풀밭 산책',src:'/assets/week-landscape.webp'}
  ];
  function hide(){
    if(screen!=='voxel')return;
    ++ticket;
    analysis?.abort();
    view?.dispose();view=null;orbitBadge(false);
    Flow.update(board);
    $('voxel').hidden=true;
    $('worldPicker').close();
    $('voxelNav').removeAttribute('aria-current');
    expand(false);
  }
  function expand(value){
    $('worldStage').classList.toggle('expanded',value);
    const label=value?'작게 보기':'크게 보기';
    $('worldFull').title=label;$('worldFull').setAttribute('aria-label',label);
    $('worldFull').querySelector('path').setAttribute('d',value?'M3 9h6V3m6 0v6h6M3 15h6v6m6 0v-6h6':'M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6');
  }
  function setWeather(mode){
    weather=mode;
    $('worldStage').dataset.weather=mode;
    document.querySelectorAll('#weather button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.weather===mode)));
    view?.weather(mode);
  }
  function pause(value){
    paused=value;
    const btn=$('worldPlay'),label=paused?'움직임 재생':'일시 정지';
    btn.setAttribute('aria-label',label);btn.title=label;
    btn.querySelector('path').setAttribute('d',paused?'M7 5v14l12-7Z':'M8 5v14m8-14v14');
    view?.pause(paused);
  }
  async function select(source){
    const t=++ticket;
    $('worldPicker').close();
    analysis?.abort();
    analysis=new AbortController();
    let stage=null,report=null;
    const events=[];
    function progress(next,error){
      if(t!==ticket)return;
      const at=Date.now()/1000;
      if(stage)events.push({node:stage,status:error?'error':'done',at});
      if(next)events.push({node:next,status:'running',at});
      Flow.update({workflow:'voxel',stage:next||stage,events,error,report,
        status:error?'error':next?'drawing':'ready'});
      stage=next;
    }
    progress('voxel_source');
    $('worldMessage').textContent='그림을 불러오고 있어요…';
    try{
      const {readPainting,createWorld,motionSummary}=await import('./world.js');
      if(t!==ticket)return;
      const plan=await readPainting(source,analysis.signal,(step,result)=>{
        if(t!==ticket)return;
        if(result)report=motionSummary(result);
        progress(step);
        $('worldMessage').textContent={
          voxel_vision:'그림 속 물체와 지형을 찾고 있어요…',
          voxel_motion:'사람과 동물에게 어울리는 움직임을 고르고 있어요…',
          voxel_build:'그림에 맞춰 블록을 쌓고 있어요…'
        }[step];
      });
      if(t!==ticket)return;
      if(!view)view=createWorld($('worldCanvas'),orbitBadge);
      updateType(view.load(plan,type));
      setWeather(weather);pause(paused);
      selected=source;
      $('worldOriginal').disabled=false;
      $('worldThumb').src=source.src;
      $('worldName').textContent=source.name;
      $('worldKind').textContent=source.kind;
      $('worldMessage').textContent='';
      progress(null);
    }catch(e){
      if(t!==ticket)return;
      console.warn('복셀 월드',e);
      $('worldMessage').textContent=e.message==='WebGL2'?'3D 화면을 열 수 없어요. 브라우저의 하드웨어 가속을 확인해 주세요.':e.message;
      progress(null,$('worldMessage').textContent);
    }
  }
  function personal(data){
    if(!data)return [];
    const byId=new Map(data.scenes.map(s=>[s.id,s]));
    const options=[];
    function parts(work){
      return (work?.items||[]).map(i=>{
        const ref=i.week?{image:'/api/journal/reflections/'+work.id+'/themes/'+i.source_id+'/image'}:byId.get(i.source_id);
        if(ref)return {src:ref.image,x:i.x,y:i.y,width:i.width,height:i.height};
      }).filter(Boolean);
    }
    for(const m of [...data.months].reverse()){
      if(m.image)options.push({kind:'한 달 그림',name:m.title||m.cycle+'번째 달',src:m.image,parts:parts(m.work)});
      for(const w of [...m.weeks].reverse())if((w.complete||w.work?.painted)&&w.image){
        options.push({kind:w.complete?'한 주 그림':'주간 그림',name:m.cycle+'번째 달 · '+w.week+'주차',src:w.image,parts:parts(w.work)});
      }
    }
    for(const r of data.reflections)if(r.image&&r.status==='ready'){
      const layers=(r.plan?.assembly_groups||[]).map(g=>({
        src:byId.get(g.id)?.image,...g.bounds
      })).filter(g=>g.src);
      options.push({kind:'회고 그림',name:r.plan?.title||'나의 회고',src:r.image,parts:layers});
    }
    for(const s of [...data.scenes].reverse())if(s.image)options.push({
      kind:'일기 장면',name:s.day+' · '+s.title,src:s.image,cutout:true
    });
    return options;
  }
  async function library(){
    const book=localStorage.getItem('story.journal.book.v1');
    const [mine,gallery,baskets]=await Promise.allSettled([
      book?api('/api/journal/books/'+encodeURIComponent(book)+'?resume=false'):null,api('/api/gallery'),api('/api/baskets')
    ]);
    const shared=(gallery.value||[]).filter(w=>w.filled===w.size**2).map(w=>({
      kind:'공유 갤러리',name:w.title||'공유 그림',src:'/api/gallery/'+w.id+'/image'
    }));
    for(const item of baskets.value||[]){
      if(item.status!=='ready'||!item.painting||shared.some(w=>w.src==='/api/gallery/'+item.shared_id+'/image'))continue;
      shared.push({kind:'완성 그림',src:item.painting,name:item.plan?.title||'완성 그림'});
    }
    const groups=[
      ['내 기록장',personal(mine.value),mine.status==='rejected'?'기록장을 불러올 수 없어요.':'일기를 쓰고 장면이 완성되면 여기에 나타나요.'],
      ['공유 갤러리',shared,gallery.status==='rejected'?'갤러리를 불러올 수 없어요.':'아직 공유된 그림이 없어요.'],
      ['예시 그림',examples]
    ];
    return groups;
  }
  function renderPicker(){
    const root=$('worldChoices');root.replaceChildren();
    for(const [name,items,fallback] of sources){
      const heading=document.createElement('h3');heading.textContent=name;root.append(heading);
      if(!items.length){const p=document.createElement('p');p.textContent=fallback;root.append(p);continue;}
      const grid=document.createElement('div');grid.className='world-options';
      for(const s of items){
        const b=document.createElement('button'),label=document.createElement('span'),img=cardArt(s.src,'');
        if(s.cutout)img.className='cutout-preview';
        label.textContent=s.name;b.title=s.name;
        b.setAttribute('aria-pressed',String(selected?.src===s.src));
        b.append(img,label);b.onclick=()=>select(s);grid.append(b);
      }
      root.append(grid);
    }
  }
  async function show(){
    if(screen==='voxel')return;
    const fromStudio=screen==='studio'&&!$('studio').hidden&&board.painting&&!location.hash;
    const carried=fromStudio?{kind:'완성 그림',name:board.plan?.title||'완성 그림',src:board.painting}:null;
    const t=++ticket;cancelReveal();screen='voxel';
    for(const id of ['journal','gallery','studio'])$(id).hidden=true;
    for(const id of ['journalNav','galleryNav'])$(id).removeAttribute('aria-current');
    $('voxel').hidden=false;$('voxelNav').setAttribute('aria-current','page');
    history.replaceState(null,'','#voxel');
    $('worldMessage').textContent='그림을 찾고 있어요…';
    $('worldOriginal').disabled=true;
    $('pickWorld').disabled=true;
    sources=await library();
    if(t!==ticket)return;
    $('pickWorld').disabled=false;
    const all=sources.flatMap(g=>g[1]);
    const first=carried?.src||selected?.src;
    const source=all.find(x=>x.src===first)||carried||sources[0][1][0]||sources[1][1][0]||examples[0];
    await select(source);
  }
  document.addEventListener('DOMContentLoaded',()=>{
    paused=reducedMotion();updateType();
    document.querySelectorAll('#worldTypes [data-type]').forEach(b=>b.onclick=()=>{
      if(type===b.dataset.type)return;
      type=b.dataset.type;
      updateType(view?.switchType(type));
      const url=new URL(location.href);
      url.searchParams.set('voxel',type);
      history.replaceState(null,'',url);
    });
    $('worldOrbit').onclick=()=>view?.spin($('worldOrbit').getAttribute('aria-pressed')!=='true');
    $('voxelNav').onclick=show;
    $('pickWorld').onclick=async()=>{
      renderPicker();$('worldPicker').showModal();
      const t=ticket;
      const groups=await library();
      if(t!==ticket||!$('worldPicker').open)return;
      if(JSON.stringify(groups)!==JSON.stringify(sources)){sources=groups;renderPicker();}
    };
    $('closeWorld').onclick=()=>$('worldPicker').close();
    $('worldOriginal').onclick=()=>{if(selected)showDetail(selected.name,selected.src);};
    $('worldPlay').onclick=()=>pause(!paused);
    $('worldOut').onclick=()=>view?.zoom(.84);
    $('worldIn').onclick=()=>view?.zoom(1/.84);
    $('worldAlign').onclick=()=>view?.align();
    $('worldReset').onclick=()=>view?.reset();
    $('worldFull').onclick=()=>expand(!$('worldStage').classList.contains('expanded'));
    document.querySelectorAll('#weather button').forEach(b=>b.onclick=()=>setWeather(b.dataset.weather));
    document.addEventListener('keydown',e=>{
      if(e.key==='Escape'&&screen==='voxel'&&!document.querySelector('dialog[open]'))expand(false);
    });
    if(location.hash==='#voxel')show();
  });
  return {hide};
})();
