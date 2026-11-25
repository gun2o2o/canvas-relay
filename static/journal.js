"use strict";
window.Journal=(()=>{
  let book=null,data=null,busy=false,fetching=false,selectedEntry=null,reviewSignature='',selectedEvent=null,lastJob=null,booting=null,traceId=null;
  let basketUI=null,basketBook=null,completedPreview=null;
  const key='story.journal.book.v1',listKey='story.journal.books.v1';
  const make=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;};
  const btn=(text,fn,cls='action')=>{const b=make('button',cls,text);b.type='button';b.onclick=fn;return b;};
  const json=(body)=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const today=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;};
  const note=(s='',bad=false)=>{const e=$('journalMessage');e.textContent=s;e.classList.toggle('bad',bad);};
  function storedBooks(){try{return JSON.parse(localStorage.getItem(listKey))||[];}catch{return [];}}
  function saveBook(b){book=b.id;localStorage.setItem(key,book);const all=storedBooks().filter(x=>x.id!==book);all.unshift({id:book,title:b.title});localStorage.setItem(listKey,JSON.stringify(all));bookSelect();}
  function bookSelect(){let select=$('notebookSelect');if(!select){select=make('select');select.id='notebookSelect';select.setAttribute('aria-label','기록장 선택');$('newNotebook').before(select);select.onchange=async()=>{book=select.value;localStorage.setItem(key,book);selectedEntry=selectedEvent=null;reviewSignature='';$('eventDetail').hidden=true;await refresh();};}select.replaceChildren();for(const b of storedBooks()){const o=make('option','',b.title+' · '+b.id.slice(0,4));o.value=b.id;select.append(o);}select.value=book;}
  async function createBook(){try{const b=await api('/api/journal/books',json({title:'나의 이야기'}));saveBook(b);selectedEntry=selectedEvent=null;reviewSignature='';$('eventDetail').hidden=true;await refresh();}catch(e){note(e.message,true);}}
  async function show(){cancelReveal();$('new').hidden=true;screen='journal';$('journal').hidden=false;$('studio').hidden=$('gallery').hidden=true;$('studioNav').removeAttribute('aria-current');$('galleryNav').removeAttribute('aria-current');$('journalNav').setAttribute('aria-current','page');history.replaceState(null,'','#journal');
    if(!book){book=localStorage.getItem(key);if(!book){if(!booting)booting=createBook();await booting;booting=null;return;}bookSelect();}await refresh();}
  const running=()=>data&&[...data.entries,...data.reflections].some(x=>['routing','drawing','composing'].includes(x.status));
  async function refresh(){if(!book||fetching)return;fetching=true;try{data=await api('/api/journal/books/'+book);render();}catch(e){note(e.message,true);}finally{fetching=false;}}
  function trace(item){Flow.update({...item,pieces:[],size:item.size||3});Flow.refresh();}
  function render(){
    $('journalTitle').textContent='오늘의 이야기';const locked=busy||running();$('diarySend').disabled=$('reflectSend').disabled=!!locked;
    $('newNotebook').disabled=!!locked;$('composeNow').disabled=!!locked||!data.scenes?.length||data.events.some(e=>e.illustrated!==e.count);$('eventCount').textContent=data.events.length+'개 묶음';
    const active=[...data.entries,...data.reflections].find(x=>['routing','drawing','composing'].includes(x.status));
    if(active){lastJob=active.id;traceId=active.id;}else if(lastJob){const done=[...data.entries,...data.reflections].find(x=>x.id===lastJob);if(done?.status==='error')note(done.error,true);else note(done?.status==='question'?'질문에 답하거나 건너뛸 수 있어요.':done?.status==='review'?'아래에서 이야기 묶음과 내용을 확인해 주세요.':'저장했어요. 아래에서 결과를 확인해 주세요.');if(done?.image&&done.workflow==='reflection'&&screen==='journal')completedPreview=done;lastJob=null;}
    if(screen==='journal')trace(active||[...data.entries,...data.reflections].find(x=>x.id===traceId)||data.entries.find(x=>x.status==='question'||x.status==='review')||data.reflections[0]||data.entries[0]||{workflow:'journal'});
    const jobs=$('journalJobs');jobs.replaceChildren();if(active){jobs.append(make('p','journal-progress',active.status==='routing'?'지난 이야기를 살펴보고 연결을 찾고 있어요…':active.status==='drawing'?'확인한 이야기를 그림으로 담고 있어요…':'이야기들을 모아 회고 그림을 그리고 있어요…'));}
    renderReview();const wall=$('journalEvents');wall.replaceChildren();
    if(!data.events.length)wall.append(make('p','journal-empty','첫 일기를 쓰면 나만의 이야기 묶음이 생겨요.'));
    for(const e of data.events){const card=btn('',()=>openEvent(e.id),'event-card');const r=data.reflections.find(r=>r.id===e.reflection);if(r?.image){const img=make('img');img.src=r.image;img.alt=e.title;card.append(img);}else card.append(make('span','event-symbol','◌'));card.append(make('strong','',e.title),make('span','',`${e.count}개 기록 · ${e.reflection?'그림으로 돌아봤어요':'이어지는 중'}`),make('small','',`${e.first_day||''} — ${e.last_day||''}`));wall.append(card);}
    renderReflections();renderEntries();syncEventDetail();renderBasket(active);
    if(completedPreview){const ref=completedPreview;completedPreview=null;queueMicrotask(()=>ref.kind==='event'?playEvent(ref):viewReflection(ref));}
  }
  function renderReview(){const wall=$('journalReview');let entry=data.entries.find(e=>e.id===selectedEntry);if(!entry||!['question','review'].includes(entry.status))entry=data.entries.find(e=>['question','review'].includes(e.status));
    if(!entry){wall.replaceChildren();reviewSignature='';return;}
    selectedEntry=entry.id;const signature=entry.id+':'+entry.revision+':'+entry.status;if(reviewSignature===signature)return;reviewSignature=signature;wall.replaceChildren();
    const card=make('section','review-card');card.append(make('p','eyebrow','그림을 만들기 전, 함께 확인해요'),make('h2','',entry.status==='question'?'조금 더 들려줄래요?':'이렇게 모아도 괜찮을까요?'));
    card.append(make('p','',entry.proposal.reason));const original=make('details'),sum=make('summary','','내가 쓴 일기');original.append(sum,make('p','diary-original',entry.words||'그림으로 남긴 일기'));card.append(original);
    if(entry.proposal.question){card.append(make('p','followup-question',entry.proposal.question));const answer=make('textarea');answer.id='journalAnswer';answer.rows=2;answer.maxLength=1500;answer.setAttribute('aria-label','추가 질문 답변');answer.placeholder='지금 말하고 싶은 만큼만 적어 주세요';card.append(answer,btn('답하고 다시 연결하기',async()=>{if(!answer.value.trim())return note('짧게 답하거나 아래에서 질문을 건너뛸 수 있어요.');await action(async()=>{await api('/api/journal/entries/'+entry.id+'/answer',json({revision:entry.revision,answer:answer.value.trim()}));});}));}
    const rows=[];entry.proposal.segments.forEach((p,i)=>{
      const part=make('details','review-segment');part.append(make('summary','',p.title+' · 수정'),make('p','',p.scene));card.append(make('p','proposed-scene',p.scene));
      const select=make('select');select.setAttribute('aria-label',`이야기 ${i+1} 묶음`);const n=make('option','','새 이야기 묶음');n.value='';select.append(n);for(const e of data.events){const o=make('option','',e.title);o.value=e.id;select.append(o);}select.value=p.event_id;
      const title=make('input');title.value=p.title;title.maxLength=60;title.setAttribute('aria-label',`이야기 ${i+1} 이름`);title.disabled=!!select.value;select.onchange=()=>{title.disabled=!!select.value;if(select.value)title.value=data.events.find(e=>e.id===select.value).title;};
      const scene=make('textarea');scene.value=p.scene;scene.rows=3;scene.maxLength=1500;scene.setAttribute('aria-label',`이야기 ${i+1} 그림 내용`);part.append(select,title,scene);card.append(part);rows.push({select,title,scene,quote:p.quote});
    });
    const save=btn(entry.status==='question'?'질문은 건너뛰고, 확인한 내용으로 저장':'확인했어요 · 그림으로 저장',async()=>{await action(async()=>{await api('/api/journal/entries/'+entry.id+'/confirm',json({revision:entry.revision,skip_question:entry.status==='question',segments:rows.map(r=>({event_id:r.select.value,title:r.title.value,scene:r.scene.value,quote:r.quote}))}));});},'primary');card.append(save,make('p','journal-hint','새 묶음으로 바꾸거나 내용을 고칠 수 있어요. 말하지 않은 마음이나 결말은 추가하지 않아요.'));wall.append(card);
  }
  async function action(fn){if(busy)return;busy=true;note();render();try{await fn();}catch(e){note(e.message,true);}finally{busy=false;await refresh();}}
  async function submit(e){e.preventDefault();const file=$('diaryPicture').files[0],words=$('diaryWords').value.trim();if(!words&&!file)return note('일기나 그림을 넣어 주세요.');if(file&&(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>5*1024*1024))return note('5MB 이하 JPG, PNG, WEBP를 골라 주세요.',true);
    await action(async()=>{const form=new FormData();form.set('words',words);form.set('auto_group','true');form.set('day',$('diaryDay').value);form.set('request_id',uid());if(file)form.set('picture',file);const e=await api('/api/journal/books/'+book+'/entries',{method:'POST',body:form});selectedEntry=e.id;$('diaryWords').value='';clearFile();});}
  function clearFile(){$('diaryPicture').value='';$('diaryFileName').textContent='';$('diaryRemove').hidden=true;}
  function renderEntries(){const wall=$('journalEntries');wall.replaceChildren();for(const e of data.entries){const item=make('details','diary-entry'),summary=make('summary','',`${e.day} · ${{routing:'연결 찾는 중',question:'추가 질문',review:'확인 기다리는 중',drawing:'그림 그리는 중',done:'저장 완료',error:'다시 시도'}[e.status]}`);item.append(summary,make('p','diary-original',e.words||'그림으로 남긴 일기'));if(e.picture){const img=make('img','entry-picture');img.src=e.picture;img.alt='첨부한 일기 그림';item.append(img);}for(const a of e.answers)item.append(make('p','',a.question),make('p','diary-original',a.answer));if(['question','review'].includes(e.status))item.append(btn('확인 이어하기',()=>{selectedEntry=e.id;reviewSignature='';renderReview();$('journalReview').scrollIntoView({block:'start'});}));if(e.status==='error'){item.append(make('p','bad',e.error),btn('같은 기록으로 다시 시도',()=>action(()=>api('/api/journal/entries/'+e.id+'/retry',{method:'POST'}))));}wall.append(item);}}
  const eventSignature=e=>JSON.stringify([e?.count,e?.illustrated,e?.first_day,e?.last_day]);
  function updateEventRecords(detail){
    // Keep existing rows and disclosure elements so polling does not close the original diary.
    detail.event.records.forEach((r,i)=>{
      let row=detail.rows.get(r.id);
      if(!row){
        row=make('article','event-record');const content=make('div');
        content.append(make('time','',r.day),make('p','',r.scene));
        const original=make('details'),sum=make('summary','','원래 일기 보기');
        original.append(sum,make('p','diary-original',r.words||'그림 일기'));
        for(const a of r.answers)original.append(make('p','',a.question),make('p','diary-original',a.answer));
        content.append(original);row.append(content);detail.rows.set(r.id,row);
      }
      if(r.image&&!row.querySelector('img')){const img=make('img');img.src=r.image;img.alt=r.scene;row.prepend(img);}
      if(detail.records.children[i]!==row)detail.records.insertBefore(row,detail.records.children[i]||null);
    });
  }
  function syncEventDetail(){
    const d=selectedEvent;if(!d?.event)return;
    const current=data.events.find(e=>e.id===d.id);
    d.ready=d.sourceReflection?{...d.sourceReflection,id:d.sourceReflection.id+'-'+d.id,event:d.id,image:'/api/journal/reflections/'+d.sourceReflection.id+'/events/'+d.id+'/image',sources:[d.source],plan:{title:d.source.title,assembly_groups:d.sourceReflection.event_layouts?.[d.id]?.groups}}:data.reflections.find(r=>r.id===current?.reflection);
    d.play.hidden=!d.ready;
    d.finish.textContent=d.ready?'다시 그림으로 돌아보기':'지금까지의 이야기로 그림 만들기';
    const stale=!d.sourceReflection&&d.signature!==eventSignature(current);
    d.finish.disabled=!!(busy||running()||d.loading||stale||!current?.count||current.illustrated!==current.count||d.event.records.some(r=>!r.image));
    if(stale&&!d.loading)refreshEventDetail(d,eventSignature(current));
  }
  async function refreshEventDetail(d,signature){
    d.loading=true;
    try{
      const event=await api('/api/journal/events/'+d.id);
      if(selectedEvent!==d)return; // A late response must not reopen a closed or different event.
      d.event=event;d.signature=signature;updateEventRecords(d);
    }catch(e){if(selectedEvent===d)note(e.message,true);return;}
    finally{d.loading=false;}
    if(selectedEvent===d)syncEventDetail();
  }
  async function openEvent(id,sourceReflection=null){
    const d={id,sourceReflection,source:sourceReflection?.sources.find(s=>s.event===id),signature:eventSignature(data.events.find(e=>e.id===id)),rows:new Map()};
    selectedEvent=d;
    try{
      const event=await api('/api/journal/events/'+id);if(selectedEvent!==d)return;
      if(d.source)event.records=event.records.filter(r=>d.source.segments.includes(r.id));d.event=event;
      $('journalHistory').open=true;const box=$('eventDetail');box.hidden=false;box.replaceChildren();
      const top=make('div','journal-section-title');top.append(make('h2','',event.title),btn('닫기',()=>{box.hidden=true;selectedEvent=null;}));
      box.append(top,make('p','journal-hint',sourceReflection?'이 그림을 만들 당시의 기록이에요. 이후에 쓴 일기는 여기에 섞이지 않아요.':'날짜가 떨어져 있어도 같은 이야기로 이어져요. 한 개의 기록으로도 그림을 만들고, 나중에 다시 이어 쓸 수 있어요.'));
      const controls=make('div','event-actions');const layout=()=>({cols:24,rows:16});
      d.play=btn(sourceReflection?'이때의 그림과 퍼즐 보기':'그림과 퍼즐 보기',()=>{if(d.ready)playEvent({...d.ready,...layout()},d.event);});controls.append(d.play);
      if(sourceReflection)controls.append(btn('이 묶음의 모든 기록 보기',()=>openEvent(id)));
      d.finish=btn('지금까지의 이야기로 그림 만들기',()=>action(()=>createReflection({event_id:id,...layout(),first_day:d.event.records[0].day,last_day:d.event.records.at(-1).day})));
      if(!sourceReflection)controls.append(d.finish,btn('이 이야기 이어 쓰기',()=>{$('diaryWords').placeholder=`${event.title}에서 새롭게 있었던 일을 들려주세요. 이어진 일이 없어도 괜찮아요.`;$('diaryForm').scrollIntoView({block:'center'});$('diaryWords').focus();}));
      d.records=make('div');box.append(controls,d.records);updateEventRecords(d);syncEventDetail();box.scrollIntoView({block:'start'});
    }catch(e){if(selectedEvent===d){selectedEvent=null;$('eventDetail').hidden=true;note(e.message,true);}}
  }
  let sceneBook=null, knownScenes=new Set(), arrivals=[], presenting=false;
  let arrivalController=new AbortController(), lastFilter='';
  function cancelArrivals(){
    arrivalController.abort();
    arrivalController=new AbortController();
    arrivals=[];presenting=false;
  }
  async function presentArrivals(){
    if(presenting||!arrivals.length)return;
    presenting=true;
    const signal=arrivalController.signal;
    while(arrivals.length&&!signal.aborted){
      const scene=arrivals[0];
      try {await showSceneArrival(basketUI.stage.querySelector('.basket-scene'),scene,signal);}
      catch(error){console.warn('Scene preview unavailable',error);}
      if(signal.aborted)return;
      arrivals.shift();
      drawSettledPieces();
    }
    presenting=false;
  }
  function drawSettledPieces(){
    const pending=new Set(arrivals.map(scene=>scene.id));
    renderFragmentStack(basketUI.stack,basketUI.pieces.filter(scene=>!pending.has(scene.id)));
  }
  function renderBasket(active){
    const panel=$('journalBasketPanel'),select=$('basketEvent');
    const scenes=data.scenes||[],sameBook=sceneBook===book;
    const fresh=sameBook?scenes.filter(scene=>!knownScenes.has(scene.id)):[];
    knownScenes=new Set(scenes.map(scene=>scene.id));sceneBook=book;
    if(!sameBook)cancelArrivals();
    panel.hidden=!(scenes.length||active);if(panel.hidden)return;
    if(!basketUI){
      const stage=$('basketStage').cloneNode(true),stack=stage.querySelector('#stack'),button=stage.querySelector('#basket'),magic=stage.querySelector('#magic'),caption=stage.querySelector('#basketCaption');
      stage.removeAttribute('id');stage.querySelectorAll('[id]').forEach(e=>e.removeAttribute('id'));stage.hidden=false;
      stack.replaceChildren();button.disabled=false;button.setAttribute('aria-label','이야기 조각 바구니 열기');
      basketUI={stage,stack,button,magic,caption,pieces:[]};$('journalBasketMount').append(stage);
      button.onclick=()=>openPieces(basketUI.pieces);select.onchange=()=>renderBasket([...data.entries,...data.reflections].find(x=>['routing','drawing','composing'].includes(x.status)));
    }
    if(basketBook!==book){basketBook=book;select.value='';basketUI.stack._seen=null;delete basketUI.stack.dataset.signature;}
    const choice=select.value,options=[{id:'',title:'모든 이야기'},...data.events];
    if(select.dataset.options!==JSON.stringify(options.map(e=>[e.id,e.title]))){select.replaceChildren();for(const e of options){const o=make('option','',e.title);o.value=e.id;select.append(o);}select.dataset.options=JSON.stringify(options.map(e=>[e.id,e.title]));select.value=options.some(e=>e.id===choice)?choice:'';}
    const casting=active?.status==='composing',sources=casting?new Set(active.sources.flatMap(s=>s.segments)):null;
    basketUI.pieces=(data.scenes||[]).filter(p=>sources?sources.has(p.id):!select.value||p.event===select.value);
    select.disabled=!!casting;
    if(casting||lastFilter!==select.value||screen!=='journal')cancelArrivals();
    lastFilter=select.value;
    if(!casting&&screen==='journal')arrivals.push(...fresh.filter(scene=>!select.value||scene.event===select.value));
    drawSettledPieces();
    void presentArrivals();
    const count=PuzzleGeometry.fragments(basketUI.pieces).length;
    basketUI.magic.hidden=!casting;basketUI.stage.classList.toggle('casting',!!casting);basketUI.button.disabled=!count;
    basketUI.caption.textContent=casting?'마법을 부리는 중':active?.status==='drawing'?`장면을 그리고 있어요 · ${count}조각 모임`:`${basketUI.pieces.length}개 소재 · ${count}조각${basketUI.pieces.length<8?' · 8개 이상 모아보세요':''}`;
  }
  async function createReflection(fields){const r=await api('/api/journal/books/'+book+'/reflections',json({...fields,cols:24,rows:16,request_id:uid()}));lastJob=r.id;note('이야기들을 한 장으로 돌아보고 있어요.');return r;}
  async function playEvent(ref,event){
    try{
      const original=event||await api('/api/journal/events/'+ref.event),source=ref.sources.find(s=>s.event===ref.event);
      const chosen={...original,records:original.records.filter(r=>source.segments.includes(r.id))};cancelReveal();
      board={id:'journal-'+ref.id,size:ref.size,cols:24,rows:16,pieces:chosen.records.filter(r=>r.image).map(r=>({id:r.id,words:r.scene,title:chosen.title,day:r.day,image:r.image,fragment_layout:r.fragment_layout})),painting:ref.image,plan:ref.plan,legacy:true,sourceEvent:true,status:'ready',workflow:'reflection',kind:'event',run_id:ref.run_id};
      playing=false;game=null;resetFile();message();showStudio();
    }catch(e){note(e.message,true);}
  }
  function viewReflection(ref){
    cancelReveal();const ids=new Set(ref.sources.flatMap(s=>s.segments));
    board={id:'journal-'+ref.id,size:ref.size,cols:24,rows:16,pieces:(data.scenes||[]).filter(p=>ids.has(p.id)),painting:ref.image,plan:ref.plan,legacy:true,sourcePeriod:true,status:'ready',workflow:'reflection',kind:'period',run_id:ref.run_id,landmarks:ref.plan.landmarks,reflection:ref};
    playing=false;game=null;resetFile();message();showStudio();
  }
  async function showSource(ref,event){await show();await openEvent(event,ref);}
  function renderReflections(){
    const wall=$('journalReflections'),wasOpen=wall.querySelector('details.previous-paintings')?.open;wall.replaceChildren();
    const older=make('details','previous-paintings quiet-details');older.open=!!wasOpen;older.append(make('summary','','이전 그림'));
    data.reflections.forEach((r,i)=>{
      const section=make('article','reflection-card');section.append(make('h3','',r.plan?.title||'이야기 그림'));
      if(r.status==='error')section.append(make('p','bad',r.error),btn('다시 시도',()=>action(()=>api('/api/journal/reflections/'+r.id+'/retry',{method:'POST'}))));
      else if(r.status!=='ready')section.append(make('p','journal-progress','그림을 만드는 중…'));
      else{
        const open=()=>r.kind==='event'?playEvent(r):viewReflection(r),art=btn('',open,'painting-preview'),img=make('img');img.src=r.image;img.alt=r.plan.title;art.setAttribute('aria-label',r.plan.title+' 크게 보기');art.append(img);section.append(art);
        const actions=make('div','reflection-actions');actions.append(btn('그림 열기 · 384조각',open,'primary'));
        const more=make('details','quiet-details');more.append(make('summary','','이야기 · 공유'),make('p','journal-hint',`${r.first_day} — ${r.last_day}`));
        r.sources.forEach(source=>more.append(btn(source.title,()=>openEvent(source.event,r))));
        more.append(btn('그림만 갤러리에 공유',()=>action(async()=>{await api('/api/journal/reflections/'+r.id+'/share',{method:'POST'});note('그림을 갤러리에 공유했어요.');})));
        actions.append(more);section.append(actions);
      }
      (i===0?wall:older).append(section);
    });if(data.reflections.length>1)wall.append(older);
  }
  $('composeNow').onclick=()=>action(async()=>{
    const event=$('basketEvent').value,scenes=(data.scenes||[]).filter(s=>!event||s.event===event);if(!scenes.length)return;
    const days=scenes.map(s=>s.day).sort();await createReflection({...(event?{event_id:event}:{}),first_day:days[0],last_day:days.at(-1)});
  });
  $('openHistory').onclick=()=>{$('journalHistory').open=!$('journalHistory').open;if($('journalHistory').open)$('journalHistory').scrollIntoView({block:'start',behavior:'smooth'});};
  $('journalNav').onclick=show;$('newNotebook').onclick=()=>action(createBook);$('diaryForm').onsubmit=submit;$('diaryPicture').onchange=()=>{$('diaryFileName').textContent=$('diaryPicture').files[0]?.name||'';$('diaryRemove').hidden=!$('diaryPicture').files.length;};$('diaryRemove').onclick=clearFile;
    function setPeriod(){const now=new Date(),month=$('reflectPeriod').value==='quarter'?Math.floor(now.getMonth()/3)*3:now.getMonth();if($('reflectPeriod').value==='custom')return;$('reflectFrom').value=`${now.getFullYear()}-${String(month+1).padStart(2,'0')}-01`;$('reflectTo').value=today();}
  $('diaryDay').value=today();setPeriod();$('reflectPeriod').onchange=setPeriod;
  for(const id of ['reflectFrom','reflectTo'])$(id).onchange=()=>{$('reflectPeriod').value='custom';};
  $('reflectionForm').onsubmit=e=>{e.preventDefault();action(()=>createReflection({first_day:$('reflectFrom').value,last_day:$('reflectTo').value}));};
  setInterval(()=>{if(screen==='journal'&&running()&&!document.hidden)refresh();},1500);
  if(location.hash!=='#gallery')show();
  return{show,showSource};
})();
