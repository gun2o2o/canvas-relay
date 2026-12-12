"use strict";
window.Journal=(()=>{
  let book=null,data=null,busy=false,fetching=false,selectedEvent=null,lastJob=null,booting=null,traceId=null;
  let basketUI=null,basketBook=null,completedPreview=null;
  let threadBook=null, replyTo=null, followChat=false;
  const turns=new Map();
  const key='story.journal.book.v1',listKey='story.journal.books.v1';
  const make=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;};
  const btn=(text,fn,cls='action')=>{const b=make('button',cls,text);b.type='button';b.onclick=fn;return b;};
  const json=(body)=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const today=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;};
  const note=(s='',bad=false)=>{const e=$('journalMessage');e.textContent=s;e.classList.toggle('bad',bad);};
  function storedBooks(){try{return JSON.parse(localStorage.getItem(listKey))||[];}catch{return [];}}
  function saveBook(b){book=b.id;localStorage.setItem(key,book);const all=storedBooks().filter(x=>x.id!==book);all.unshift({id:book,title:b.title});localStorage.setItem(listKey,JSON.stringify(all));bookSelect();}
  function bookSelect(){let select=$('notebookSelect');if(!select){select=make('select');select.id='notebookSelect';select.setAttribute('aria-label','기록장 선택');$('newNotebook').before(select);select.onchange=async()=>{book=select.value;localStorage.setItem(key,book);selectedEvent=null;$('eventDetail').hidden=true;await refresh();};}select.replaceChildren();for(const b of storedBooks()){const o=make('option','',b.title+' · '+b.id.slice(0,4));o.value=b.id;select.append(o);}select.value=book;}
  async function createBook(){try{const b=await api('/api/journal/books',json({title:'나의 이야기'}));saveBook(b);selectedEvent=null;$('eventDetail').hidden=true;await refresh();}catch(e){note(e.message,true);}}
  async function show(){showLibrary(false);cancelReveal();screen='journal';$('journal').hidden=false;$('studio').hidden=$('gallery').hidden=true;$('galleryNav').removeAttribute('aria-current');$('journalNav').setAttribute('aria-current','page');history.replaceState(null,'','#journal');
    if(!book){book=localStorage.getItem(key);if(!book){if(!booting)booting=createBook();await booting;booting=null;return;}bookSelect();}await refresh();}
  const running=()=>data&&[...data.entries,...data.reflections].some(x=>['routing','drawing','composing'].includes(x.status));
  async function refresh(){if(!book||fetching)return;
    const requestedBook=book;
    fetching=true;
    try{const snapshot=await api('/api/journal/books/'+requestedBook);if(requestedBook===book){data=snapshot;render();}}
    catch(e){if(requestedBook===book)note(e.message,true);}
    finally{fetching=false;if(requestedBook!==book)void refresh();}}
  const calendarJobs=()=>data?.months.flatMap(m=>[m.work,...m.weeks.map(w=>w.work)]).filter(Boolean)||[];
  const activeCalendar=()=>calendarJobs().find(m=>m.status==='composing')||calendarJobs().find(m=>m.status==='queued');
  function trace(item){Flow.update({...item,pieces:[],size:item.size||3});Flow.refresh();}
  function updateComposer(){
    const words=$('diaryWords');
    words.disabled=$('diaryPicture').disabled=busy;
    const hasContent=words.value.trim()||(!replyTo&&$('diaryPicture').files.length);
    $('diarySend').disabled=!data||busy||running()||!hasContent;
  }
  function render(){
    if(!data)return;const locked=busy||running();$('reflectSend').disabled=!!locked;
    $('newNotebook').disabled=!!locked;$('composeNow').disabled=!!locked||!data.scenes?.length;$('eventCount').textContent=data.events.length+'개 묶음';
    const active=[...data.entries,...data.reflections].find(x=>['routing','drawing','composing'].includes(x.status));
    if(active){lastJob=active.id;traceId=active.id;}else if(lastJob){const done=[...data.entries,...data.reflections].find(x=>x.id===lastJob);if(done?.status==='error')note(done.error,true);if(done?.image&&done.workflow==='reflection'&&screen==='journal')completedPreview=done;lastJob=null;}
    renderThread();renderCalendar();
    const month=data.months[cycleNumber-1];
    const selectedWork=calendarView==='month'?month?.work:month?.weeks[weekNumber-1]?.work;
    if(screen==='journal')trace(active||activeCalendar()||selectedWork||[...data.entries,...data.reflections].find(x=>x.id===traceId)||data.entries.find(x=>x.status==='question'||x.status==='review')||data.reflections[0]||data.entries[0]||{workflow:'journal'});
    updateComposer();const wall=$('journalEvents');wall.replaceChildren();
    if(!data.events.length)wall.append(make('p','journal-empty','첫 일기를 쓰면 나만의 이야기 묶음이 생겨요.'));
    for(const e of data.events){const card=btn('',()=>openEvent(e.id),'event-card');const r=data.reflections.find(r=>r.id===e.reflection);if(r?.image){const img=make('img');img.src=r.image;img.alt=e.title;card.append(img);}else card.append(make('span','event-symbol','◌'));card.append(make('strong','',e.title),make('span','',`${e.count}개 기록 · ${e.reflection?'그림으로 돌아봤어요':'이어지는 중'}`),make('small','',`${e.first_day||''} — ${e.last_day||''}`));wall.append(card);}
    renderReflections();syncEventDetail();renderBasket(active);
    if(completedPreview){const ref=completedPreview;completedPreview=null;queueMicrotask(()=>ref.kind==='event'?playEvent(ref):viewReflection(ref));}
  }
  const calendarPanel=make('section','diary-calendar');
  calendarPanel.setAttribute('aria-label','일기 캔버스');
  let latestCanvas='', calendarView='week', cycleNumber=1, weekNumber=1, calendarSignature='';

  function selectCalendar(view,cycle,week,reveal=false){
    calendarView=view;cycleNumber=cycle;weekNumber=week;
    renderCalendar(reveal);
    const m=data.months[cycle-1],work=view==='week'?m.weeks[week-1].work:m.work;
    if(work&&!running()&&!activeCalendar())trace(work);
  }
  function openCalendarPuzzle(title,image,work){
    cancelReveal();
    board={id:'calendar-'+image,size:3,cols:diaryGrid.cols,rows:diaryGrid.rows,pieces:[],painting:image,
      plan:{title},legacy:true,sourceCalendar:true,status:'ready',workflow:work?.workflow||'journal',run_id:work?.run_id,stage:work?.stage};
    revealSeen.add(board.id);playing=false;game=null;resetFile();message();showStudio();startGame();
  }
  const layoutEdits=new Map();
  let editingFinished=null;

  function bindCanvasDrag(node,canvas,item,move,step){
    let drag;
    node.onpointerdown=e=>{
      if(e.button!==0||drag)return;
      drag={id:e.pointerId,x:e.clientX,y:e.clientY,left:item.x,top:item.y};
      node.setPointerCapture(e.pointerId);
    };
    node.onpointermove=e=>{
      if(drag?.id!==e.pointerId)return;
      const rect=canvas.getBoundingClientRect();
      move(drag.left+(e.clientX-drag.x)/rect.width,drag.top+(e.clientY-drag.y)/rect.height);
    };
    node.onlostpointercapture=()=>{drag=null;};
    node.onkeydown=e=>{
      const delta={ArrowLeft:[-step,0],ArrowRight:[step,0],ArrowUp:[0,-step],ArrowDown:[0,step]}[e.key];
      if(delta){e.preventDefault();move(item.x+delta[0],item.y+delta[1]);}
    };
  }

  function editFinished(work){
    editingFinished=work.id;calendarSignature='';renderCalendar();
  }

  const diaryGrid=PuzzleGeometry.layout({});
  const diaryTilePaths=Array.from({length:diaryGrid.count},(_,i)=>
    new Path2D(PuzzleGeometry.path(i,diaryGrid.cols,diaryGrid.rows)));
  const previews=new WeakMap();
  const backgroundSweep=PuzzleGeometry.diagonalTiles(diaryGrid).map(tile=>{
    const {cols,rows,step}=diaryGrid;
    const col=tile%cols,row=Math.floor(tile/cols);
    // Stagger neighbors on the same diagonal without pausing at an existing scene.
    const delay=1900*(col+row+row/rows)/(cols+rows-1);
    return {tile,path:diaryTilePaths[tile],x:(col+.5)*step,y:(row+.5)*step,delay};
  });

  function makeDiaryGuide(){
    const guide=make('canvas');
    guide.width=1200;guide.height=800;
    const ctx=guide.getContext('2d');
    ctx.scale(guide.width/diaryGrid.width,guide.height/diaryGrid.height);
    const seams=new Path2D();
    for(const path of diaryTilePaths)seams.addPath(path);
    ctx.lineWidth=diaryGrid.step*.045;
    ctx.strokeStyle='rgba(109,99,83,.30)';
    ctx.stroke(seams);
    return guide;
  }
  let diaryGuide;

  // Keep hit testing in board coordinates independently of the display canvas scale.
  const maskContext=make('canvas').getContext('2d',{willReadFrequently:true});
  const insideDiaryTile=(tile,x,y)=>maskContext.isPointInPath(diaryTilePaths[tile],x,y);

  function sceneMask(image,box){
    const canvas=maskContext.canvas;
    const scale=1200/diaryGrid.width;
    canvas.width=Math.max(1,Math.ceil(box.width*scale));
    canvas.height=Math.max(1,Math.ceil(box.height*scale));
    maskContext.drawImage(image,0,0,canvas.width,canvas.height);
    return maskContext.getImageData(0,0,canvas.width,canvas.height);
  }

  function sceneMosaic(canvas){
    diaryGuide??=makeDiaryGuide();
    const layer=make('canvas','scene-mosaic');
    layer.setAttribute('aria-hidden','true');
    // An integral number of raster pixels per logical tile, at a 3:2 aspect ratio.
    layer.width=diaryGuide.width;layer.height=diaryGuide.height;
    canvas.append(layer);
    const ctx=layer.getContext('2d');
    const scenes=new Map();
    let occupied=new Map(),frame=0;
    function draw(){
      frame=0;
      occupied=new Map();
      for(const [node,source] of scenes){
        const {item,image}=source;
        if(!image.complete||!image.naturalWidth)continue;
        const patch=PuzzleGeometry.sceneBounds(diaryGrid,item,image.naturalWidth/image.naturalHeight);
        const previous=source.patch;
        const resized=!previous||patch.width!==previous.width||patch.height!==previous.height;
        if(resized)source.mask=sceneMask(image,patch);
        if(resized||patch.x!==previous.x||patch.y!==previous.y){
          source.tiles=PuzzleGeometry.paintedTiles(diaryGrid,patch,source.mask,insideDiaryTile);
          source.outline=new Path2D();
          for(const tile of source.tiles)source.outline.addPath(diaryTilePaths[tile]);
        }
        source.patch=patch;
        node.style.left=item.x*100+'%';node.style.top=item.y*100+'%';
        node.style.width=patch.width/diaryGrid.width*100+'%';
        node.style.height=patch.height/diaryGrid.height*100+'%';
        if(node.tagName==='BUTTON')node.setAttribute('aria-description',source.tiles.length+'개 퍼즐 조각');
        for(const tile of source.tiles){
          if(!occupied.has(tile))occupied.set(tile,[]);
          occupied.get(tile).push(source);
        }
      }
      const scale=layer.width/diaryGrid.width;
      ctx.setTransform(scale,0,0,scale,0,0);
      ctx.clearRect(0,0,diaryGrid.width,diaryGrid.height);
      ctx.drawImage(diaryGuide,0,0,diaryGrid.width,diaryGrid.height);
      ctx.fillStyle='#eee4d0';
      const seams=new Path2D();
      for(const tile of occupied.keys())seams.addPath(diaryTilePaths[tile]);
      ctx.fill(seams);
      for(const {image,patch,outline} of scenes.values()){
        if(!outline)continue;
        ctx.save();ctx.clip(outline);
        ctx.drawImage(image,patch.x,patch.y,patch.width,patch.height);
        ctx.restore();
      }
      ctx.lineWidth=diaryGrid.step*.035;ctx.strokeStyle='rgba(100,80,52,.65)';ctx.stroke(seams);
    }
    function refresh(){if(!frame)frame=requestAnimationFrame(draw);}
    function sceneAt(e){
      const rect=layer.getBoundingClientRect();
      const x=(e.clientX-rect.left)/rect.width,y=(e.clientY-rect.top)/rect.height;
      for(const [tile,sources] of occupied){
        if(!insideDiaryTile(tile,x*diaryGrid.width,y*diaryGrid.height))continue;
        const distance=s=>Math.hypot((s.item.x-x)*diaryGrid.cols,(s.item.y-y)*diaryGrid.rows);
        const painted=sources.findLast(({patch,mask})=>{
          const u=Math.floor((x*diaryGrid.width-patch.x)*mask.width/patch.width);
          const v=Math.floor((y*diaryGrid.height-patch.y)*mask.height/patch.height);
          return u>=0&&u<mask.width&&v>=0&&v<mask.height&&mask.data[4*(v*mask.width+u)+3]>=16;
        });
        return painted||sources.reduce((a,b)=>distance(a)<distance(b)?a:b);
      }
    }
    layer.onpointermove=e=>{
      if(e.pointerType==='mouse'&&!e.buttons)layer.style.cursor=sceneAt(e)?'grab':'';
    };
    layer.onpointerdown=e=>{
      if(e.button!==0)return;
      const node=sceneAt(e)?.node;
      if(node?.onpointerdown){
        node.focus({preventScroll:true});node.onpointerdown(e);e.preventDefault();
      }
    };
    refresh();
    return {
      add(node,item){
        node.classList.add('diary-piece');
        scenes.set(node,{node,item,image:node.firstElementChild});
        node.firstElementChild.addEventListener('load',refresh,{once:true});
        canvas.append(node);refresh();
      },
      remove(node){scenes.delete(node);node.remove();refresh();},
      async reveal(image){
        const sources=Array.from(scenes.values(),s=>s.image);
        await Promise.all([image,...sources].map(img=>img.decode()));
        if(!canvas.isConnected||reducedMotion())return;
        // decode() may finish before load. Freeze the preview before stamping tiles
        // so a late load can't clear the painting or restore the paper fill.
        for(const source of sources)source.removeEventListener('load',refresh);
        if(frame)cancelAnimationFrame(frame);
        draw();
        await fillBackground(canvas,ctx,image,occupied);
      },
      refresh
    };
  }

  function highlightImage(workId,paintingId){
    return '/api/journal/reflections/'+workId+'/themes/'+paintingId+'/image';
  }

  function pieceCanvas(items,onMove,workId){
    const canvas=make('span','cutout-canvas');
    if(onMove){
      canvas.setAttribute('role','group');canvas.setAttribute('aria-label','빈 캔버스에서 그림 배치');
    }else canvas.setAttribute('aria-hidden','true');
    const mosaic=sceneMosaic(canvas);
    if(!onMove)previews.set(canvas,mosaic);
    const scenes=new Map(data.scenes.map(scene=>[scene.id,scene]));
    for(const item of items){
      const scene=item.week
        ?{words:item.week+'주차 · '+item.label,image:highlightImage(workId,item.source_id)}
        :scenes.get(item.source_id);
      if(!scene)continue;
      const node=make(onMove?'button':'span','cutout');
      if(onMove){node.type='button';node.setAttribute('aria-label',scene.words+' 위치');}
      const img=make('img');img.alt='';img.draggable=false;img.src=scene.image;
      node.append(img);mosaic.add(node,item);
      if(onMove)bindCanvasDrag(node,canvas,item,(x,y)=>{
        item.x=Math.min(1-item.width/2,Math.max(item.width/2,x));
        item.y=Math.min(1-item.height/2,Math.max(item.height/2,y));
        mosaic.refresh();onMove();
      },.01);
    }
    return canvas;
  }

  function waitingCanvas(work){
    const canvas=pieceCanvas(work.items,null,work.id);
    canvas.dataset.composing=work.id;
    return canvas;
  }

  async function fillBackground(canvas,base,image,occupied){
    const {width,height,step}=diaryGrid;
    const layer=make('canvas','scene-mosaic');
    layer.width=base.canvas.width;layer.height=base.canvas.height;
    canvas.append(layer);
    const moving=layer.getContext('2d');
    moving.setTransform(base.getTransform());
    const paint=base.createPattern(image,'no-repeat');
    paint.setTransform(new DOMMatrix().scale(width/image.naturalWidth,height/image.naturalHeight));
    for(const ctx of [base,moving]){
      ctx.fillStyle=paint;
      ctx.strokeStyle='rgba(255,250,238,.66)';
      ctx.lineWidth=step*.035;
    }
    const settle=180;
    let fixed=0,start;
    while(fixed<backgroundSweep.length){
      const now=await new Promise(requestAnimationFrame);
      if(!canvas.isConnected||reducedMotion())return;
      start??=now;
      const elapsed=now-start;
      // Stamp each settled piece once. Only the moving edge needs repainting.
      moving.clearRect(0,0,width,height);
      while(fixed<backgroundSweep.length && elapsed>=backgroundSweep[fixed].delay+settle){
        const {path}=backgroundSweep[fixed++];
        base.fill(path);base.stroke(path);
      }
      for(let i=fixed;i<backgroundSweep.length && elapsed>=backgroundSweep[i].delay;i++){
        const {tile,path,x,y,delay}=backgroundSweep[i];
        const remaining=(1-(elapsed-delay)/settle)**2;
        moving.save();
        moving.globalAlpha=1-remaining;
        // The final image contains the same subjects. Blend their paper margins in place.
        if(!occupied.has(tile)){
          const scale=1-.38*remaining;
          moving.translate(x*(1-scale)-step*.2*remaining,y*(1-scale)-step*.35*remaining);
          moving.scale(scale,scale);
        }
        moving.fill(path);moving.stroke(path);
        moving.restore();
      }
    }
  }

  async function finishedPicture(button,src,title,work,previous){
    const image=cardArt(src,title);image.loading='eager';button.append(image);
    if(previous?.dataset.composing!==work.id||reducedMotion())return;
    const preview=previews.has(previous)?previous:waitingCanvas(work);
    preview.classList.add('merging-pieces');button.append(preview);
    try{
      await previews.get(preview).reveal(image);
      if(preview.isConnected&&!reducedMotion()){
        await preview.animate([{opacity:1},{opacity:0}],{duration:450,easing:'ease-out'}).finished;
      }
    }catch(error){
      if(error.name!=='AbortError')console.warn('퍼즐 미리보기를 건너뜁니다.',error);
    }finally{preview.remove();}
  }

  function renderLayout(work,allowGenerate=true){
    let edit=layoutEdits.get(work.id);
    if(!edit||edit.revision!==work.layout_revision){
      edit={revision:work.layout_revision,items:work.items.map(p=>({...p})),dirty:false};
      layoutEdits.set(work.id,edit);
    }
    const hint=make('p','layout-hint','그림을 끌거나 방향키를 누르면 조각 묶음이 함께 움직여.');
    const actions=make('div','cutout-actions');
    const save=btn('배치 저장',()=>submit(false),'calendar-link');
    const finish=btn('이 배치로 배경 만들기',()=>submit(true),'action');
    save.disabled=!edit.dirty;
    const canvas=pieceCanvas(edit.items,()=>{edit.dirty=true;save.disabled=false;},work.id);
    async function submit(generate){
      if(busy)return;
      save.disabled=finish.disabled=true;
      await action(async()=>{
        const positions=edit.items.map(({source_id,x,y})=>({source_id,x,y}));
        await api('/api/journal/reflections/'+work.id+'/layout',json({revision:edit.revision,positions,generate}));
        layoutEdits.delete(work.id);editingFinished=null;calendarSignature='';
        if(generate)canvas.dataset.composing=work.id;
        else note('배치를 저장했어.');
      });
      save.disabled=!edit.dirty;finish.disabled=false;
    }
    if(work.status==='ready')actions.append(btn('취소',()=>{
      editingFinished=null;layoutEdits.delete(work.id);calendarSignature='';renderCalendar();
    },'calendar-link'));
    actions.append(save);
    if(allowGenerate)actions.append(finish);
    calendarPanel.append(canvas,hint,actions);
    if(work.error)calendarPanel.append(make('p','bad',work.error));
  }

  function renderCalendar(reveal=false){
    const months=data?.months||[],last=months.at(-1);
    if(!last){calendarPanel.remove();latestCanvas=calendarSignature='';return;}
    const archive=!$('journalLibrary').hidden;
    const latestKey=book+'-'+last.cycle+'-'+last.count+'-'+Boolean(last.work);
    const previous=calendarPanel.querySelector('[data-composing]');
    let showMonthAfterWeek=false;
    if(latestCanvas!==latestKey){
      latestCanvas=latestKey;cycleNumber=last.cycle;
      weekNumber=last.weeks.filter(w=>w.count).at(-1).week;
      // Week four finishes in the same snapshot that starts the monthly painting.
      const fourth=last.weeks[3]?.work;
      showMonthAfterWeek=!archive&&last.work&&fourth?.status==='ready'&&previous?.dataset.composing===fourth.id;
      calendarView=archive||(last.work&&!showMonthAfterWeek)?'month':'week';
    }
    const latestEntry=data.entries.find(e=>e.canvas_turn===(last.cycle-1)*28+last.count);
    const mount=archive?$('libraryCanvasMount'):(turns.get(latestEntry?.id)?.row||$('chatCanvasMount'));
    if(calendarPanel.parentNode!==mount)mount.append(calendarPanel);
    const month=months[cycleNumber-1],week=month.weeks[weekNumber-1];
    const monthly=calendarView==='month',selected=monthly?month.work:week.work;
    const signature=[latestKey,calendarView,cycleNumber,weekNumber,selected?.status,selected?.stage,selected?.run_id,
      selected?.layout_revision,...(monthly?month.weeks.map(w=>w.work?.status):[])].join('/');
    if(signature===calendarSignature)return;
    calendarSignature=signature;
    const title=monthly?(month.title||cycleNumber+'번째 달의 그림'):weekNumber+'주차 그림';
    const head=make('header'),heading=make('div');
    const sub=monthly?cycleNumber+'번째 달 · 주간 그림 '+month.weeks.filter(w=>w.complete).length+' / 4':
      cycleNumber+'번째 달 · 일기 '+week.count+' / 7';
    heading.append(make('small','',sub),make('h2','',title));
    head.append(heading);
    if(monthly&&months.length>1){
      const picker=make('select');picker.setAttribute('aria-label','달 선택');
      for(const m of months){const opt=make('option','',m.cycle+'번째 달');opt.value=m.cycle;picker.append(opt);}
      picker.value=cycleNumber;picker.onchange=()=>selectCalendar('month',Number(picker.value),1);head.append(picker);
    }else if(!monthly)head.append(btn('한 달 보기',()=>selectCalendar('month',cycleNumber,weekNumber),'calendar-link'));
    calendarPanel.replaceChildren(head);
    if(monthly){
      const work=month.work;
      if(work?.items.length&&(['layout','error'].includes(work.status)||(work.status==='ready'&&editingFinished===work.id))){
        renderLayout(work);
      }else if(month.image){
        const art=btn('',()=>showDetail(month.title,month.image),'calendar-painting month-painting');
        art.setAttribute('aria-label','한 달 그림 크게 보기');
        finishedPicture(art,month.image,month.title,work,reveal?waitingCanvas(work):previous);
        const marker=make('span','month-area');marker.hidden=true;art.append(marker);
        calendarPanel.append(art);

        const themes=make('div','month-themes');
        const scenes=new Map(data.scenes.map(s=>[s.id,s]));
        const entries=new Map(data.entries.map(e=>[e.id,e]));
        for(const theme of month.themes){
          const highlights=theme.highlights;
          const count=highlights?'대표 그림 '+highlights.length+'장':theme.segments.length+'장면';
          const group=make('details'),summary=make('summary','',theme.title+' · '+count);
          group.append(summary);
          for(const part of highlights||[theme]){
            if(part.painting_id){
              const label=part.week+'주차 · '+theme.title;
              const src=highlightImage(work.id,part.painting_id);
              const preview=btn('',()=>showDetail(label,src),'month-highlight');
              preview.append(cardArt(src,''),make('span','',label));group.append(preview);
            }
            const list=make('ul');
            for(const id of part.segments){
              const scene=scenes.get(id);
              if(!scene)continue;
              const entry=entries.get(scene.entry),weekNo=Math.floor((entry.canvas_turn-1)%28/7)+1;
              const item=make('li');item.append(btn(weekNo+'주차 · '+scene.words,()=>showDetail(scene.title,scene.image,entry.words),'calendar-link'));list.append(item);
            }
            group.append(list);
          }
          themes.append(group);
          group.ontoggle=()=>{
            if(!group.open){if(!themes.querySelector('details[open]'))marker.hidden=true;return;}
            for(const other of themes.children)if(other!==group)other.open=false;
            const [left,top,right,bottom]=theme.region;
            Object.assign(marker.style,{left:left*100+'%',top:top*100+'%',width:(right-left)*100+'%',height:(bottom-top)*100+'%'});
            marker.hidden=false;
          };
        }
        const actions=make('footer');actions.append(btn('배치 다시 편집',()=>editFinished(work),'calendar-link'),make('span','',month.themes.length+'개 주제'),
          btn('퍼즐 맞추기',()=>openCalendarPuzzle(month.title,month.image,work),'action'));
        calendarPanel.append(actions,themes);
      }else if(work){
        const status=make('p','month-status');
        status.setAttribute('role','status');
        status.textContent=work.status==='composing'?(work.stage==='month_highlights'?'한 주에 한두 장씩 대표 그림을 그리고 있어…':work.items.length?'주제별 장면이 담길 풍경을 그리고 있어…':'네 주의 이야기에서 이어지는 주제를 찾고 있어…'):
          work.status==='error'?(work.error||'한 달 그림을 다시 만들 수 있어.'):'네 주의 일기가 모였어.';
        if(work.status==='composing'&&work.items.length)calendarPanel.append(waitingCanvas(work));
        else if(['queued','composing'].includes(work.status))status.dataset.composing=work.id;
        calendarPanel.append(status);
        if(work.status==='error'){
          calendarPanel.append(btn('한 달 그림 다시 만들기',
            ()=>action(()=>api('/api/journal/reflections/'+work.id+'/retry',{method:'POST'})),'action'));
        }
      }
      const grid=make('div','calendar-weeks');
      for(const w of month.weeks){
        const tile=btn('',()=>selectCalendar('week',cycleNumber,w.week),'calendar-week');
        tile.disabled=!w.image;
        if(w.image)tile.append(w.work.status==='ready'?cardArt(w.image,w.week+'주차 풍경'):pieceCanvas(w.work.items));
        tile.append(make('span','week-label',w.week+'주차 · '+(w.complete?'완성':w.work?.status==='error'?'다시 시도':w.count===7?'그리는 중':w.count?w.count+' / 7':'아직 비어 있어요')));
        grid.append(tile);
      }
      if(month.image){
        const archiveWeeks=make('details','month-archive');
        archiveWeeks.append(make('summary','','주간 그림 4장 보기'),grid);calendarPanel.append(archiveWeeks);
      }else calendarPanel.append(grid);
    }else{
      const work=week.work;
      if(!work)return;
      if(['queued','composing'].includes(work.status)){
        const progress=make('p','month-status','그림 자리에 맞춰 배경을 그리고 있어…');
        progress.setAttribute('role','status');calendarPanel.append(waitingCanvas(work),progress);
      }else if(work.status!=='ready'||editingFinished===work.id){
        renderLayout(work,week.count===7||work.painted);
      }else{
        const painting=btn('',()=>showDetail(title,week.image),'calendar-painting');
        painting.setAttribute('aria-label',title+' 크게 보기');
        const finished=finishedPicture(painting,week.image,title,work,previous);
        if(showMonthAfterWeek)finished.then(()=>{
          if(calendarPanel.contains(painting)&&screen==='journal')selectCalendar('month',month.cycle,week.week,true);
        });
        const actions=make('footer');actions.append(btn('배치 다시 편집',()=>editFinished(work),'calendar-link'));
        if(week.complete)actions.append(btn('퍼즐 맞추기',()=>openCalendarPuzzle(title,week.image,work),'action'));
        calendarPanel.append(painting,actions);
      }
    }
  }

  function reviewControls(entry){
    const card=make('section','review-card');
    if(entry.status==='question'){
      card.append(make('p','followup-question',entry.proposal.question),
        btn('답하기',()=>{setReply(entry);$('diaryWords').focus();},'text-action'));
    }else card.append(make('p','','이렇게 모아도 괜찮을까?'));
    const rows=[];entry.proposal.segments.forEach((p,i)=>{
      const part=make('details','review-segment');part.append(make('summary','',p.title+' · 그림 내용 확인'));
      const select=make('select');select.setAttribute('aria-label',`이야기 ${i+1} 묶음`);const n=make('option','','새 이야기 묶음');n.value='';select.append(n);for(const e of data.events){const o=make('option','',e.title);o.value=e.id;select.append(o);}select.value=p.event_id;
      const title=make('input');title.value=p.title;title.maxLength=60;title.setAttribute('aria-label',`이야기 ${i+1} 이름`);title.disabled=!!select.value;select.onchange=()=>{title.disabled=!!select.value;if(select.value)title.value=data.events.find(e=>e.id===select.value).title;};
      const scene=make('textarea');scene.value=p.scene;scene.rows=3;scene.maxLength=1500;scene.setAttribute('aria-label',`이야기 ${i+1} 그림 내용`);part.append(select,title,scene);card.append(part);rows.push({select,title,scene,quote:p.quote,original:p});
    });
    const save=btn(entry.status==='question'?'질문은 건너뛰고, 확인한 내용으로 저장':'확인했어요 · 그림으로 저장',async()=>{await action(async()=>{await api('/api/journal/entries/'+entry.id+'/confirm',json({revision:entry.revision,skip_question:entry.status==='question',segments:rows.map(r=>({event_id:r.select.value,title:r.title.value,scene:r.scene.value,quote:r.quote,canvas_zone:r.scene.value===r.original.scene?r.original.canvas_zone:undefined}))}));});},'primary');card.append(save,make('p','journal-hint','새 묶음으로 바꾸거나 내용을 고칠 수 있어요. 말하지 않은 마음이나 결말은 추가하지 않아요.'));return card;
  }
  async function action(fn){if(busy)return;busy=true;note();render();try{await fn();}catch(e){note(e.message,true);}finally{busy=false;await refresh();}}
  async function submit(e){e.preventDefault();const file=$('diaryPicture').files[0],words=$('diaryWords').value.trim();if(busy||running())return;
    if(replyTo){
      const entry=data.entries.find(e=>e.id===replyTo&&e.status==='question');
      if(!entry||!words)return note('답장을 적어 줘.');
      await action(async()=>{
        await api('/api/journal/entries/'+entry.id+'/answer',json({revision:entry.revision,answer:words}));
        $('diaryWords').value='';setReply(null);followChat=true;
      });
      return;
    }
    if(!words&&!file)return note('일기나 그림을 넣어 주세요.');if(file&&(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>5*1024*1024))return note('5MB 이하 JPG, PNG, WEBP를 골라 주세요.',true);
    await action(async()=>{const form=new FormData();form.set('words',words);form.set('auto_group','true');form.set('day',$('diaryDay').value);form.set('request_id',uid());if(file)form.set('picture',file);const e=await api('/api/journal/books/'+book+'/entries',{method:'POST',body:form});lastJob=e.id;followChat=true;$('diaryWords').value='';clearFile();});}
  function clearFile(){$('diaryPicture').value='';$('diaryFileName').textContent='';$('diaryRemove').hidden=true;updateComposer();}
  function setReply(entry){
    replyTo=entry?.id||null;
    $('answerContext').hidden=!entry;
    $('answerPrompt').textContent=entry?.proposal.question||'';
    $('diaryWords').maxLength=entry?1500:4000;
    $('diaryWords').placeholder=entry?'답장을 써 줘…':'이야기를 들려줘…';
    $('diaryPicture').closest('label').hidden=$('diaryDay').hidden=!!entry;
    updateComposer();
  }

  function diaryTurn(entry,scenes){
    const article=make('article','chat-turn');
    article.setAttribute('aria-label',entry.day+' 일기');
    const user=make('div','chat-user');
    if(entry.picture)user.append(cardArt(entry.picture,'내가 보낸 그림'));
    if(entry.words)user.append(make('p','',entry.words));
    article.append(make('time','chat-date',entry.day.replaceAll('-','. ')),user);
    for(const exchange of entry.answers){
      article.append(make('p','chat-reply',exchange.question),make('p','chat-user',exchange.answer));
    }
    const gallery=make('details','chat-original');
    if(entry.canvas_turn){
      article.append(make('p','chat-reply','네 이야기를 이번 주 그림에 담았어.'));
      gallery.append(make('summary','','이 일기의 그림 보기'));article.append(gallery);
    }
    for(const scene of scenes){
      const figure=make('figure','chat-scene');
      const image=cardArt(scene.image,scene.words);
      figure.append(image,make('figcaption','',scene.title));
      (entry.canvas_turn?gallery:article).append(figure);
    }
    if(entry.status==='question'||entry.status==='review')article.append(reviewControls(entry));
    else if(entry.status==='error')article.append(make('p','bad',entry.error),
      btn('다시 시도',()=>action(()=>api('/api/journal/entries/'+entry.id+'/retry',{method:'POST'})),'text-action'));
    else if(entry.status==='routing'||entry.status==='drawing'){
      const status=make('p','chat-working',entry.status==='routing'?'이야기를 읽고 있어…':'그림을 그리고 있어…');
      status.setAttribute('role','status');article.append(status);
    }
    return article;
  }

  function reflectionTurn(ref){
    const article=make('article','chat-turn');
    if(ref.status==='ready'){
      const open=()=>ref.kind==='event'?playEvent(ref):viewReflection(ref);
      const picture=btn('',open,'chat-painting');
      picture.append(cardArt(ref.image,ref.plan.title));
      article.append(make('p','chat-reply','이야기를 한 그림에 모았어.'),picture,btn('퍼즐 열기',open,'text-action'));
    }else if(ref.status==='error'){
      article.append(make('p','bad',ref.error),btn('다시 시도',()=>action(()=>api('/api/journal/reflections/'+ref.id+'/retry',{method:'POST'})),'text-action'));
    }else article.append(make('p','chat-working','이야기를 한 그림으로 모으고 있어…'));
    return article;
  }

  function renderThread(){
    const scroll=$('chatScroll'),wall=$('chatThread'),changedBook=threadBook!==book;
    const atEnd=scroll.scrollHeight-scroll.scrollTop-scroll.clientHeight<75;
    if(changedBook){
      turns.clear();wall.replaceChildren();setReply(null);
      if(threadBook){$('diaryWords').value='';clearFile();}
      threadBook=book;
    }
    const byEntry=new Map();
    for(const scene of data.scenes){
      if(!byEntry.has(scene.entry))byEntry.set(scene.entry,[]);
      byEntry.get(scene.entry).push(scene);
    }
    const timeline=[...data.entries].reverse().concat([...data.reflections].reverse())
      .sort((a,b)=>a.created.localeCompare(b.created));
    $('chatWelcome').hidden=timeline.length>0;
    let changed=changedBook;
    timeline.forEach((item,i)=>{
      const scenes=byEntry.get(item.id)||[];
      const signature=JSON.stringify([item.status,item.canvas_turn,item.revision,item.answers,item.error,scenes.map(s=>s.id)]);
      const old=turns.get(item.id);
      if(old?.signature===signature)return;
      const row=item.workflow==='reflection'?reflectionTurn(item):diaryTurn(item,scenes);
      if(old)old.row.replaceWith(row);else wall.insertBefore(row,wall.children[i]||null);
      turns.set(item.id,{signature,row});changed=true;
      if(item.status==='question'&&!replyTo&&!$('diaryWords').value&&!$('diaryPicture').files.length&&item===data.entries[0])setReply(item);
    });
    if(replyTo&&!data.entries.some(e=>e.id===replyTo&&e.status==='question'))setReply(null);
    if(followChat||(changed&&(atEnd||changedBook)))requestAnimationFrame(()=>{scroll.scrollTop=scroll.scrollHeight;});
    followChat=false;
  }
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
    showLibrary(true);
    const d={id,sourceReflection,source:sourceReflection?.sources.find(s=>s.event===id),signature:eventSignature(data.events.find(e=>e.id===id)),rows:new Map()};
    selectedEvent=d;
    try{
      const event=await api('/api/journal/events/'+id);if(selectedEvent!==d)return;
      if(d.source)event.records=event.records.filter(r=>d.source.segments.includes(r.id));d.event=event;
      $('journalHistory').open=true;const box=$('eventDetail');box.hidden=false;box.replaceChildren();
      const top=make('div','journal-section-title');top.append(make('h2','',event.title),btn('닫기',()=>{box.hidden=true;selectedEvent=null;}));
      box.append(top,make('p','journal-hint',sourceReflection?'이 그림을 만들 당시의 기록이에요. 이후에 쓴 일기는 여기에 섞이지 않아요.':'날짜가 떨어져 있어도 같은 이야기로 이어져요. 한 개의 기록으로도 그림을 만들고, 나중에 다시 이어 쓸 수 있어요.'));
      const controls=make('div','event-actions');
      d.play=btn(sourceReflection?'이때의 그림과 퍼즐 보기':'그림과 퍼즐 보기',()=>{if(d.ready)playEvent(d.ready,d.event);});controls.append(d.play);
      if(sourceReflection)controls.append(btn('이 묶음의 모든 기록 보기',()=>openEvent(id)));
      d.finish=btn('지금까지의 이야기로 그림 만들기',()=>openReflectionLayout({event_id:id,first_day:d.event.records[0].day,last_day:d.event.records.at(-1).day}));
      if(!sourceReflection)controls.append(d.finish,btn('이 이야기 이어 쓰기',()=>{showLibrary(false);setReply(null);$('diaryWords').placeholder=`${event.title}에서 새롭게 있었던 일을 들려주세요. 이어진 일이 없어도 괜찮아요.`;$('diaryForm').scrollIntoView({block:'center'});$('diaryWords').focus();}));
      d.records=make('div');box.append(controls,d.records);updateEventRecords(d);syncEventDetail();box.scrollIntoView({block:'start'});
    }catch(e){if(selectedEvent===d){selectedEvent=null;$('eventDetail').hidden=true;note(e.message,true);}}
  }
  function renderBasket(active){
    const panel=$('journalBasketPanel'),select=$('basketEvent');
    const scenes=data.scenes||[];
    panel.hidden=!(scenes.length||active);if(panel.hidden)return;
    if(!basketUI){
      const stage=$('basketStage').cloneNode(true),stack=stage.querySelector('#stack'),button=stage.querySelector('#basket'),magic=stage.querySelector('#magic'),caption=stage.querySelector('#basketCaption');
      stage.removeAttribute('id');stage.querySelectorAll('[id]').forEach(e=>e.removeAttribute('id'));stage.hidden=false;
      stack.replaceChildren();button.disabled=false;button.setAttribute('aria-label','이야기 조각 바구니 열기');
      basketUI={stage,stack,button,magic,caption,pieces:[]};$('journalBasketMount').append(stage);
      button.onclick=()=>openPieces(basketUI.pieces);select.onchange=()=>renderBasket([...data.entries,...data.reflections].find(x=>['routing','drawing','composing'].includes(x.status)));
    }
    if(basketBook!==book){basketBook=book;select.value='';delete basketUI.stack.dataset.signature;}
    const choice=select.value,options=[{id:'',title:'모든 이야기'},...data.events];
    if(select.dataset.options!==JSON.stringify(options.map(e=>[e.id,e.title]))){select.replaceChildren();for(const e of options){const o=make('option','',e.title);o.value=e.id;select.append(o);}select.dataset.options=JSON.stringify(options.map(e=>[e.id,e.title]));select.value=options.some(e=>e.id===choice)?choice:'';}
    const casting=active?.status==='composing',sources=casting?new Set(active.sources.flatMap(s=>s.segments)):null;
    basketUI.pieces=(data.scenes||[]).filter(p=>sources?sources.has(p.id):!select.value||p.event===select.value);
    select.disabled=!!casting;
    renderFragmentStack(basketUI.stack,basketUI.pieces);
    const count=PuzzleGeometry.fragments(basketUI.pieces).length;
    basketUI.magic.hidden=!casting;basketUI.stage.classList.toggle('casting',!!casting);basketUI.button.disabled=!count;
    basketUI.caption.textContent=casting?'마법을 부리는 중':active?.status==='drawing'?`장면을 그리고 있어요 · ${count}조각 모임`:`${basketUI.pieces.length}개 소재 · ${count}조각`;
  }
  async function createReflection(fields){const r=await api('/api/journal/books/'+book+'/reflections',json({...fields,...PuzzleGeometry.paintingSize,request_id:uid()}));lastJob=r.id;note('이야기들을 한 장으로 돌아보고 있어요.');return r;}
  async function playEvent(ref,event){
    try{
      const original=event||await api('/api/journal/events/'+ref.event),source=ref.sources.find(s=>s.event===ref.event);
      const chosen={...original,records:original.records.filter(r=>source.segments.includes(r.id))};cancelReveal();
      board={id:'journal-'+ref.id,size:ref.size,...PuzzleGeometry.paintingSize,pieces:chosen.records.filter(r=>r.image).map(r=>({id:r.id,words:r.scene,title:chosen.title,day:r.day,image:r.image,fragment_layout:r.fragment_layout})),painting:ref.image,plan:ref.plan,legacy:true,sourceEvent:true,status:'ready',workflow:'reflection',kind:'event',run_id:ref.run_id};
      playing=false;game=null;resetFile();message();showStudio();
    }catch(e){note(e.message,true);}
  }
  function viewReflection(ref){
    cancelReveal();const ids=new Set(ref.sources.flatMap(s=>s.segments));
    board={id:'journal-'+ref.id,size:ref.size,...PuzzleGeometry.paintingSize,pieces:(data.scenes||[]).filter(p=>ids.has(p.id)),painting:ref.image,plan:ref.plan,legacy:true,sourcePeriod:true,status:'ready',workflow:'reflection',kind:'period',placements:ref.placements,run_id:ref.run_id,landmarks:ref.plan.landmarks,reflection:ref};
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
        const actions=make('div','reflection-actions');actions.append(btn(`그림 열기 · ${diaryGrid.count.toLocaleString('ko-KR')}조각`,open,'primary'));
        const more=make('details','quiet-details');more.append(make('summary','','이야기 · 공유'),make('p','journal-hint',`${r.first_day} — ${r.last_day}`));
        r.sources.forEach(source=>more.append(btn(source.title,()=>openEvent(source.event,r))));
        more.append(btn('그림만 갤러리에 공유',()=>action(async()=>{await api('/api/journal/reflections/'+r.id+'/share',{method:'POST'});note('그림을 갤러리에 공유했어요.');})));
        actions.append(more);section.append(actions);
      }
      (i===0?wall:older).append(section);
    });if(data.reflections.length>1)wall.append(older);
  }
  function openReflectionLayout(fields){
    if(busy||running())return;
    if(fields.first_day>fields.last_day){note('시작 날짜는 끝 날짜보다 앞이어야 해요.',true);return;}
    const finished=new Set(data.entries.filter(entry=>entry.status==='done').map(entry=>entry.id));
    const scenes=data.scenes.filter(s=>finished.has(s.entry)&&(!fields.event_id||s.event===fields.event_id)
      && s.day>=fields.first_day && s.day<=fields.last_day);
    if(!scenes.length){note('이 기간에 배치할 이야기 그림이 없어요.',true);return;}
    const dialog=$('reflectionLayout'),canvas=$('reflectionCanvas'),materials=$('reflectionMaterials');
    const finish=$('finishReflectionLayout'),auto=$('autoReflection'),error=$('reflectionLayoutError');
    const placements=new Map();
    canvas.replaceChildren();materials.replaceChildren();error.textContent='';
    const mosaic=sceneMosaic(canvas);
    finish.disabled=true;auto.disabled=false;

    for(const scene of scenes){
      const label=scene.words||scene.title;
      const piece=btn('',toggle,'reflection-material');
      const thumb=make('img');thumb.src=scene.image;thumb.alt='';
      piece.append(thumb,make('span','',label));
      piece.setAttribute('aria-pressed','false');
      materials.append(piece);

      function toggle(){
        const previous=placements.get(scene.id);
        if(previous){
          mosaic.remove(previous.node);placements.delete(scene.id);
        }else{
          if(placements.size>=30){error.textContent='한 그림에 소재를 최대 30개까지 놓을 수 있어요.';return;}
          const node=make('button','reflection-placement');node.type='button';
          const img=make('img');img.src=scene.image;img.alt='';
          node.append(img);node.setAttribute('aria-label',label+' 위치');
          const item={source_id:scene.id,node,x:.5,y:.5,width:.2,height:.28};
          placements.set(scene.id,item);mosaic.add(node,item);
          const i=placements.size-1;
          move(.2+(i%4)*.2,.2+(Math.floor(i/4)%4)*.2);

          function move(x,y){
            const snap=(n,min,max)=>Math.max(min,Math.min(max,Math.round(n*20)/20));
            item.x=snap(x,.1,.9);item.y=snap(y,.14,.86);
            mosaic.refresh();
          }

          bindCanvasDrag(node,canvas,item,move,.05);
        }
        piece.setAttribute('aria-pressed',String(!previous));
        finish.disabled=!placements.size;
        error.textContent='';
      }
    }
    function submitLayout(placementsToSave){
      if(busy||running())return;
      const chosen=placementsToSave?{placements:placementsToSave}:{};
      return action(async()=>{
        finish.disabled=auto.disabled=true;error.textContent='';
        try{await createReflection({...fields,...chosen});dialog.close();}
        catch(e){error.textContent=e.message;}
        finally{finish.disabled=!placements.size;auto.disabled=false;}
      });
    }
    finish.onclick=()=>submitLayout([...placements.values()].map(({source_id,x,y})=>({source_id,x,y})));
    auto.onclick=()=>submitLayout();
    dialog.showModal();
  }

  $('closeReflectionLayout').onclick=()=>$('reflectionLayout').close();
  function compose(event){
    const scenes=(data.scenes||[]).filter(s=>!event||s.event===event);if(!scenes.length)return;
    const days=scenes.map(s=>s.day).sort();
    openReflectionLayout({...(event?{event_id:event}:{}),first_day:days[0],last_day:days.at(-1)});
  }
  $('composeNow').onclick=()=>compose($('basketEvent').value);
  function showLibrary(open){
    $('journalLibrary').hidden=!open;$('chatPane').hidden=open;
    $('journalTitle').textContent=open?'이야기 보관함':'이야기 대화';
    $('toggleLibrary').textContent=open?'대화로 돌아가기':'보관함';
    $('toggleLibrary').setAttribute('aria-expanded',String(open));
    if(data?.id===book){
      if(open)calendarView='month';
      renderCalendar();
    }
  }
  $('toggleLibrary').onclick=()=>showLibrary($('journalLibrary').hidden);
  $('cancelAnswer').onclick=()=>{setReply(null);$('diaryWords').focus();};
  $('diaryWords').oninput=updateComposer;
  $('diaryWords').onkeydown=e=>{
    if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229){
      e.preventDefault();if(!$('diarySend').disabled)$('diaryForm').requestSubmit();
    }
  };
  $('openHistory').onclick=()=>{$('journalHistory').open=!$('journalHistory').open;if($('journalHistory').open)$('journalHistory').scrollIntoView({block:'start',behavior:'smooth'});};
  $('journalNav').onclick=show;$('newNotebook').onclick=()=>action(createBook);$('diaryForm').onsubmit=submit;$('diaryPicture').onchange=()=>{$('diaryFileName').textContent=$('diaryPicture').files[0]?.name||'';$('diaryRemove').hidden=!$('diaryPicture').files.length;updateComposer();};$('diaryRemove').onclick=clearFile;
    function setPeriod(){const now=new Date(),month=$('reflectPeriod').value==='quarter'?Math.floor(now.getMonth()/3)*3:now.getMonth();if($('reflectPeriod').value==='custom')return;$('reflectFrom').value=`${now.getFullYear()}-${String(month+1).padStart(2,'0')}-01`;$('reflectTo').value=today();}
  $('diaryDay').value=today();setPeriod();$('reflectPeriod').onchange=setPeriod;
  for(const id of ['reflectFrom','reflectTo'])$(id).onchange=()=>{$('reflectPeriod').value='custom';};
  $('reflectionForm').onsubmit=e=>{e.preventDefault();openReflectionLayout({first_day:$('reflectFrom').value,last_day:$('reflectTo').value});};
  setInterval(()=>{if(screen==='journal'&&(running()||activeCalendar())&&!document.hidden)refresh();},1500);
  if(location.hash!=='#gallery')show();
  return{show,showSource};
})();
