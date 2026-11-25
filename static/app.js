"use strict";
const $=id=>document.getElementById(id);
const uid=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,"0")).join("");
let board={size:3,pieces:[],status:"collecting"}, file=null, preview="", submitting=false, screen="studio", polling=false, playing=false, game=null, selected=null;
const activeKey="story.puzzle.active.v2";
const working=()=>submitting||["drawing","composing"].includes(board.status);
const full=()=>board.pieces.length===board.size**2;
function message(text="",error=false){$("feedback").textContent=text;$("feedback").classList.toggle("bad",error);}
async function api(url,options){const r=await fetch(url,options);if(r.status===401){location.reload();throw Error("다시 접속해 주세요.");}if(!r.ok){const e=await r.json().catch(()=>({}));throw Error(typeof e.detail==="string"?e.detail:"연결을 확인하고 다시 시도해 주세요.");}return r.json();}
function remember(){try{localStorage.setItem(activeKey,board.id||"");}catch{}}
function resetFile(){if(preview)URL.revokeObjectURL(preview);file=null;preview="";$("file").value="";$("attachment").hidden=true;}
function controls(){
  const locked=working()||full()||board.legacy;
  $("words").disabled=$("attach").disabled=$("remove").disabled=!!locked;
  $("send").disabled=!!locked||(!file&&!$("words").value.trim());
  $("words").placeholder=full()?"모든 이야기가 모였어요":"어떤 이야기를 담을까요? 글이나 그림을 넣어 주세요";
  $("export").disabled=!board.painting;
  $("retry").hidden=board.status!=="error";$("retry").disabled=submitting;
  $("new").disabled=submitting;
  for(const b of document.querySelectorAll('[data-size]')){b.disabled=submitting;b.setAttribute('aria-pressed',String(+b.dataset.size===board.size));}
}
function cardArt(src,title){const img=new Image();img.src=src;img.alt=title;img.loading="lazy";return img;}
const reducedMotion=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
const revealSeen=new Set();
let revealing=null,revealEpoch=0,revealAnimations=[];
function fragmentArt(piece){return puzzleSVG(piece.fragment,false,{cols:piece.fragmentCols,rows:piece.fragmentRows,painting:piece.image,transparent:true});}
function renderFragmentStack(stack,pieces,animate=false){
  const fragments=PuzzleGeometry.fragments(pieces),signature=fragments.map(p=>p.fragmentKey).join('|');
  if(stack.dataset.signature===signature)return fragments.length;
  const previous=stack._seen||new Set();stack.dataset.signature=signature;stack.replaceChildren();let arriving=0;
  // The basket shows the uppermost pieces; every fragment remains available in the collection dialog.
  for(const [i,p] of fragments.slice(-72).entries()){
    const holder=document.createElement('span');holder.className='stack-piece fragment-stack';
    const angle=i*2.39996,radius=28+Math.sqrt((i*17)%67)*9;
    holder.style.left=(50+Math.cos(angle)*radius/450*100)+'%';holder.style.top=(52+Math.sin(angle)*radius*.65/450*100)+'%';
    holder.style.setProperty('--turn',((i*31)%60-30)+'deg');holder.style.setProperty('--layer',i);holder.append(fragmentArt(p));
    if(animate&&!previous.has(p.fragmentKey)&&!reducedMotion()){holder.classList.add('falling');holder.style.animationDelay=Math.min(arriving++*75,1800)+'ms';}
    stack.append(holder);
  }
  stack._seen=new Set(fragments.map(p=>p.fragmentKey));return fragments.length;
}
function syncBasket(animate){renderFragmentStack($('stack'),board.pieces,animate);}
function cancelReveal(){revealEpoch++;for(const a of revealAnimations)a.cancel();revealAnimations=[];revealing=null;$('revealStage').hidden=true;}
async function beginReveal(force=false){
  if(!board.painting||revealing)return;
  const key=board.id||board.painting;if(!force&&revealSeen.has(key))return;
  if(reducedMotion()){revealSeen.add(key);return;}
  const epoch=++revealEpoch;revealing=key;playing=false;const g=PuzzleGeometry.layout(board);
  $('finished').hidden=true;$('basketStage').hidden=true;$('revealStage').hidden=false;
  $('revealCaption').textContent='조각들이 하나의 그림이 되고 있어요';
  const canvas=$('revealCanvas');canvas.className='reveal-canvas';canvas.style.aspectRatio=`${g.cols} / ${g.rows}`;canvas.replaceChildren();
  const image=new Image();image.className='reveal-whole';image.alt='완성된 하나의 풍경';image.src=board.painting;
  try{
    await image.decode();if(epoch!==revealEpoch)return;
    for(const group of PuzzleGeometry.assemblyGroups(board)){
      if(epoch!==revealEpoch)return;
      $('revealCaption').textContent=`${group.label.slice(0,24)} · 조각을 맞추는 중`;
      canvas.dataset.activeGroup=group.id;const batch=[];
      for(const [order,i] of group.tiles.entries()){
        const svg=puzzleSVG(i,true);svg.setAttribute('viewBox',`0 0 ${g.width} ${g.height}`);svg.classList.add('reveal-piece');svg.dataset.order=i+1;svg.dataset.group=group.id;
        svg.style.transformOrigin=`${(i%g.cols+.5)/g.cols*100}% ${(Math.floor(i/g.cols)+.5)/g.rows*100}%`;
        const outline=svg.lastElementChild;outline.setAttribute('stroke','#fffaf2');outline.setAttribute('stroke-width',String(Math.min(2,g.step/38)));canvas.append(svg);
        const animation=svg.animate([{opacity:0,transform:'translateY(32px) rotate(-8deg) scale(.92)'},{opacity:1,transform:'translateY(0) rotate(0) scale(1)'}],{duration:420,delay:order*45,easing:'cubic-bezier(.22,.8,.28,1)',fill:'both'});
        batch.push(animation);revealAnimations.push(animation);
      }
      await Promise.all(batch.map(a=>a.finished));
    }
    canvas.append(image);
    await Promise.all(revealAnimations.map(a=>a.finished));if(epoch!==revealEpoch)return;
    $('revealCaption').textContent='이야기가 하나로 이어졌어요';canvas.classList.add('merged');
    const fade=image.animate([{opacity:0},{opacity:1}],{duration:1100,delay:500,fill:'both'});revealAnimations.push(fade);await fade.finished;
    if(epoch!==revealEpoch)return;
    revealSeen.add(key);revealing=null;revealAnimations=[];draw();
  }catch(error){if(epoch!==revealEpoch)return;revealSeen.add(key);revealing=null;revealAnimations=[];draw();if(error.name!=='AbortError')message('완성 그림을 다시 불러오려면 새로고침해 주세요.',true);}
}

function draw(animate=false){
  if(board.painting){board.cols=24;board.rows=16;}
  const count=board.pieces.length,g=PuzzleGeometry.layout(board);
  $('finalFrame').style.aspectRatio=`${g.cols} / ${g.rows}`;
  $("count").textContent=board.sourcePeriod?`${board.landmarks.length}개 이야기 · ${count}개 장면`:board.sourceEvent?`${count}개 장면 · ${g.count}조각 퍼즐`:board.legacy?`${g.count}조각 퍼즐`:`${count} / ${board.size**2}`;
  $("boardName").textContent=board.plan?.title||"이야기 바구니";
  $("basketStage").hidden=!!board.painting;$("finished").hidden=!board.painting||!!revealing;$("revealStage").hidden=!revealing;
  $("basketHint").textContent=board.sourcePeriod?"그림의 번호를 눌러 당시 이야기와 사건 퍼즐을 다시 만나보세요.":board.painting?"모든 이야기가 한 장에 모였어요. 퍼즐로 다시 만나 보세요.":"소재별 조각을 모으고 있어요.";
  $("basketCaption").textContent=board.status==="composing"?"마법을 부리는 중":board.status==="drawing"?"새 이야기 조각을 그리는 중…":count?"바구니를 눌러 조각들을 펼쳐보세요":"첫 이야기를 들려주세요";
  $("basket").disabled=count===0;$("basketStage").classList.toggle('busy',working());
  const casting=board.status==='composing';
  $("magic").hidden=!casting;$("basketStage").classList.toggle('casting',casting);
  syncBasket(animate);
  if(board.painting){$("finalArt").src=board.painting;$("finalArt").hidden=false;$("finalFrame").hidden=playing;$("puzzleGame").hidden=!playing;$("play").hidden=playing;$("peek").hidden=$("shuffle").hidden=!playing;$("showPieces").hidden=!!board.legacy&&!board.sourceEvent&&!board.sourcePeriod;
    $("placements").replaceChildren();for(const p of board.plan?.placements||[]){const li=document.createElement('li');li.textContent=`${p.motif} — ${p.placement}`;$("placements").append(li);}$("compositionDetails").hidden=!board.plan?.placements?.length;
  }
  if(board.status==='error')message(board.error,true);
  $('form').hidden=!!board.legacy;
  document.querySelector('.presets').hidden=!!board.legacy;
  $('returnJournal').hidden=!(board.sourceEvent||board.sourcePeriod);
  const chooseLayout=false;
  $('puzzleLayoutLabel').hidden=!chooseLayout;
  if(chooseLayout)$('puzzleLayout').value=`${g.cols}x${g.rows}`;
  $('finalMarkers').replaceChildren();
  for(const [i,p] of (board.landmarks||[]).entries()){
    const marker=document.createElement('button');marker.className='landmark';marker.textContent=i+1;marker.style.left=p.x*100+'%';marker.style.top=p.y*100+'%';
    marker.setAttribute('aria-label',`${p.motif} 원래 이야기 보기`);marker.onclick=()=>Journal.showSource(board.reflection,p.event_id);$('finalMarkers').append(marker);
  }
  Flow.update(board);controls();
  if(board.painting&&!playing&&screen==='studio'&&!revealing&&!revealSeen.has(board.id||board.painting))beginReveal();
}
async function refresh(){
  if(polling||!board.id||board.legacy)return;polling=true;const key=board.id;
  try{const next=await api('/api/baskets/'+key);if(board.id!==key)return;const changed=next.updated!==board.updated||next.status!==board.status;const added=next.pieces.length>board.pieces.length;board=next;if(changed){draw(added);if(added&&$("pieceDialog").open)spread();}await Flow.refresh();}
  catch(e){message(e.message,true);}finally{polling=false;}
}
async function newBasket(size=board.size){
  try{const next=await api('/api/baskets',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({size})});cancelReveal();board=next;remember();playing=false;game=null;resetFile();$("words").value='';message();showStudio();}catch(e){message(e.message,true);}
}
async function submit(e){
  e.preventDefault();if(working()||full())return;submitting=true;controls();
  try{if(!board.id)board=await api('/api/baskets',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({size:board.size})});remember();
    const body=new FormData();body.set('words',$("words").value.trim());if(file)body.set('picture',file);body.set('expected',board.pieces.length);body.set('request_id',uid());
    board=await api(`/api/baskets/${board.id}/pieces`,{method:'POST',body});resetFile();$("words").value='';resize();message();draw();
  }catch(e){message(e.message,true);await refresh();}finally{submitting=false;controls();}
}
async function retry(){if(working())return;submitting=true;controls();try{const body=new FormData();body.set('expected',board.pieces.length);body.set('request_id',uid());board=await api(`/api/baskets/${board.id}/retry`,{method:'POST',body});message();draw();}catch(e){message(e.message,true);}finally{submitting=false;controls();}}
function accept(files){if(!files.length||working()||full())return;const f=files[0];if(files.length!==1||!['image/png','image/jpeg','image/webp'].includes(f.type)||f.size>5*1024*1024)return message('5MB 이하의 JPG, PNG, WEBP 이미지 한 장을 선택해 주세요.',true);resetFile();file=f;preview=URL.createObjectURL(f);$("preview").src=preview;$("filename").textContent=f.name;$("attachment").hidden=false;controls();}
function shuffled(items){const a=[...items];for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;}
function spread(pieces=board.pieces){
  const wall=$('spread');wall.replaceChildren();const fragments=shuffled(PuzzleGeometry.fragments(pieces));let shown=0;
  const more=document.createElement('button');more.className='action spread-more';
  const append=()=>{more.remove();for(const [i,p] of fragments.slice(shown,shown+72).entries()){
    const b=document.createElement('button');b.className='loose-piece';b.style.setProperty('--turn',`${(i%3-1)*6}deg`);b.append(fragmentArt(p));
    b.setAttribute('aria-label',`${p.title||p.words} · 조각 ${p.fragment+1}`);
    const text=document.createElement('span');text.textContent=p.day||p.title||'이야기 조각';b.append(text);b.onclick=()=>showDetail(p.title||'원래 장면',p.image,p.words);wall.append(b);
  }shown+=72;if(shown<fragments.length){more.textContent=`조각 더 보기 · ${fragments.length-shown}개 남음`;wall.append(more);}};
  more.onclick=append;append();
}
function openPieces(pieces){spread(Array.isArray(pieces)?pieces:board.pieces);$('pieceDialog').showModal();$('basket').setAttribute('aria-expanded','true');}
function showDetail(title,image,words=''){ $("detailTitle").textContent=title;$("detailArt").src=image;$("detailArt").alt=title;$("detailWords").textContent=words;$("detail").showModal();}
function showStudio(){$('new').hidden=false;if($('journal'))$('journal').hidden=true;$('journalNav')?.removeAttribute('aria-current');screen='studio';$("studio").hidden=false;$("gallery").hidden=true;$("studioNav").setAttribute('aria-current','page');$("galleryNav").removeAttribute('aria-current');history.replaceState(null,'',location.pathname);draw();}
async function openBasket(id){try{const next=await api('/api/baskets/'+id);cancelReveal();board=next;remember();playing=false;game=null;resetFile();message();showStudio();}catch(e){$("galleryStatus").textContent=e.message;}}
let loadingGallery=false;
async function gallery(){
  $('new').hidden=false;
  if($('journal'))$('journal').hidden=true;$('journalNav')?.removeAttribute('aria-current');
  cancelReveal();screen='gallery';$("studio").hidden=true;$("gallery").hidden=false;$("studioNav").removeAttribute('aria-current');$("galleryNav").setAttribute('aria-current','page');history.replaceState(null,'','#gallery');
  if(loadingGallery)return;loadingGallery=true;
  try{const [baskets,works]=await Promise.all([api('/api/baskets'),api('/api/gallery')]);const shared=new Set(baskets.map(b=>b.shared_id));const wall=$("sharedCollection");wall.replaceChildren();
    function entry(title,src,tag,click){const b=document.createElement('button');b.className='gallery-card';if(src){const img=cardArt(src,title);img.className='sample-art';b.append(img);}else{const empty=document.createElement('div');empty.className='empty-basket-thumb';empty.textContent='이야기 바구니';b.append(empty);}const meta=document.createElement('span'),t=document.createElement('strong'),small=document.createElement('small');meta.className='card-meta';t.textContent=title;small.textContent=tag;meta.append(t,small);b.append(meta);b.onclick=click;wall.append(b);}
    for(const b of baskets)entry(b.plan?.title||b.pieces[0]?.title||'이야기 바구니',b.painting||b.pieces.at(-1)?.image,`${b.pieces.length}/${b.size**2} · ${b.status==='ready'?'퍼즐':b.status==='error'?'다시 시도':'바구니'}`,()=>openBasket(b.id));
    for(const w of works.filter(w=>!shared.has(w.id)))entry(w.title,`/api/gallery/${w.id}/image`,w.filled===w.size**2?(w.cols!==w.rows?`공유 그림 · ${w.cols*w.rows}조각`:'이전 완성작 · 퍼즐'):'이전 캔버스',()=>{if(w.filled<w.size**2){showDetail(w.title,`/api/gallery/${w.id}/image`,'이전 방식으로 만든 캔버스입니다. 새 바구니에서 조각을 모아보세요.');return;}cancelReveal();board={id:w.id,size:w.size,cols:24,rows:16,pieces:Array.from({length:w.size**2},()=>({})),painting:`/api/gallery/${w.id}/image`,plan:{title:w.title},legacy:true,status:'ready'};playing=false;showStudio();});
    $("galleryCount").textContent=wall.childElementCount+'개';$("galleryStatus").textContent='';await localLegacy();
  }catch(e){$("galleryStatus").textContent=e.message;}finally{loadingGallery=false;}
}
// Older local paintings remain readable; the new workflow never rewrites them.
async function localLegacy(){
  try{const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('storycanvas-gallery',1);r.onupgradeneeded=()=>r.result.createObjectStore('boards',{keyPath:'id',autoIncrement:true});r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});const items=await new Promise((resolve,reject)=>{const r=db.transaction('boards').objectStore('boards').getAll();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});db.close();const wall=$("collection");wall.replaceChildren();for(const b of items.filter(b=>!b.sharedId&&b.tiles.length)){const btn=document.createElement('button');btn.className='gallery-card';btn.append(cardArt(b.painting||b.tiles[0].image,'이전 캔버스'));btn.append(document.createTextNode(`이전 캔버스 ${b.id}`));btn.onclick=()=>showDetail('이전 캔버스',b.painting||b.tiles[0].image);wall.append(btn);}$("mineTitle").hidden=!wall.childElementCount;}catch{}}
// Each adjacent pair uses the same path, for square and landscape boards alike.
function piecePath(index,n,rows=n){return PuzzleGeometry.path(index,n,rows);}
function puzzleSVG(index,placed=false,source=board){
  const ns='http://www.w3.org/2000/svg',g=PuzzleGeometry.layout(source),step=g.step,pad=step*.2,x=index%g.cols*step,y=Math.floor(index/g.cols)*step,id='clip'+uid();
  const svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox',`${x-pad} ${y-pad} ${step+2*pad} ${step+2*pad}`);svg.setAttribute('aria-hidden','true');
  const defs=document.createElementNS(ns,'defs'),clip=document.createElementNS(ns,'clipPath'),path=document.createElementNS(ns,'path');clip.id=id;path.setAttribute('d',piecePath(index,g.cols,g.rows));path.setAttribute('fill','black');clip.append(path);defs.append(clip);svg.append(defs);
  const paper=document.createElementNS(ns,'rect');paper.setAttribute('width',g.width);paper.setAttribute('height',g.height);paper.setAttribute('fill','#fffdf6');paper.setAttribute('clip-path',`url(#${id})`);if(!source.transparent)svg.append(paper);
  const img=document.createElementNS(ns,'image');img.setAttribute('href',source.painting);img.setAttribute('width',g.width);img.setAttribute('height',g.height);img.setAttribute('preserveAspectRatio','xMidYMid meet');img.setAttribute('clip-path',`url(#${id})`);svg.append(img);
  const outline=path.cloneNode();outline.setAttribute('fill','none');outline.setAttribute('stroke',source.transparent?'none':placed?'#ffffff55':'#ffffff');outline.setAttribute('stroke-width',placed?'1':'3');svg.append(outline);return svg;
}
function gameKey(){return PuzzleGeometry.gameKey(board);}
function saveGame(){try{localStorage.setItem(gameKey(),JSON.stringify(game));}catch{}}
function startGame(reset=false){const g=PuzzleGeometry.layout(board),count=g.count;let stored;try{stored=JSON.parse(localStorage.getItem(gameKey())||(g.cols===g.rows?localStorage.getItem('story.puzzle.play.'+board.id):null));}catch{}const valid=stored&&Array.isArray(stored.placed)&&stored.placed.every(i=>Number.isInteger(i)&&i>=0&&i<count)&&new Set(stored.placed).size===stored.placed.length&&Array.isArray(stored.order)&&stored.order.length===count&&new Set(stored.order).size===count&&stored.order.every(i=>Number.isInteger(i)&&i>=0&&i<count);
  game=!reset&&valid?stored:{placed:[],order:shuffled(Array.from({length:count},(_,i)=>i))};selected=null;playing=true;saveGame();draw();renderPuzzle();}
function place(slot){if(selected===null){$("puzzleStatus").textContent='아래에서 조각을 먼저 골라 주세요.';return;}if(selected!==slot){$("puzzleStatus").textContent='여기는 아닌 것 같아요. 다른 자리를 골라보세요.';const b=$("puzzleBoard").children[slot];b.classList.remove('wrong');void b.offsetWidth;b.classList.add('wrong');return;}game.placed.push(slot);selected=null;saveGame();renderPuzzle();$("puzzleTray").querySelector('button')?.focus();}
function renderPuzzle(){const g=PuzzleGeometry.layout(board),n=g.cols,grid=$("puzzleBoard"),tray=$("puzzleTray");grid.replaceChildren();tray.replaceChildren();grid.style.setProperty('--size',n);grid.style.setProperty('--rows',g.rows);grid.style.setProperty('--min-board',`${n*24}px`);grid.style.aspectRatio=`${n} / ${g.rows}`;tray.style.setProperty('--size',Math.min(n,4));
  for(let i=0;i<g.count;i++){const b=document.createElement('button');b.className='puzzle-slot';b.setAttribute('aria-label',`${Math.floor(i/n)+1}행 ${i%n+1}열${game.placed.includes(i)?' · 맞춘 조각':''}`);if(game.placed.includes(i)){b.classList.add('placed');b.append(puzzleSVG(i,true));b.disabled=true;}else{b.textContent='·';b.onclick=()=>place(i);b.ondragover=e=>e.preventDefault();b.ondrop=e=>{e.preventDefault();if(selected!==null)place(i);};}grid.append(b);}
  for(const i of game.order.filter(i=>!game.placed.includes(i))){const b=document.createElement('button');b.className='play-piece';b.setAttribute('aria-label',`퍼즐 조각 ${i+1}`);b.setAttribute('aria-pressed',String(selected===i));b.draggable=true;b.append(puzzleSVG(i));b.onclick=()=>{selected=i;renderPuzzle();const active=tray.querySelector('[aria-pressed=true]');active?.focus();};b.ondragstart=e=>{selected=i;e.dataTransfer.setData('text/plain',String(i));e.dataTransfer.effectAllowed='move';};tray.append(b);}
  const done=game.placed.length===g.count;grid.classList.toggle('solved',done);if(done){const whole=new Image();whole.src=board.painting;whole.alt='완성된 하나의 풍경';whole.className='solved-whole';grid.append(whole);}$("puzzleStatus").textContent=done?'완성! 모든 이야기가 하나로 이어졌어요.':`${game.placed.length} / ${g.count} · ${selected===null?'조각을 끌어 놓거나, 조각을 누른 뒤 자리를 눌러보세요.':'이 조각이 들어갈 자리를 눌러주세요.'}`;
}
function resize(){const t=$("words");t.style.height='auto';t.style.height=Math.min(t.scrollHeight,110)+'px';}
function bind(){
  $("form").onsubmit=submit;$("retry").onclick=retry;$("words").oninput=()=>{resize();controls();};$("words").onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229){e.preventDefault();if(!$("send").disabled)$("form").requestSubmit();}};
  $("attach").onclick=()=>$("file").click();$("file").onchange=()=>accept($("file").files);$("remove").onclick=()=>{resetFile();controls();};$("words").onpaste=e=>{if(e.clipboardData.files.length){e.preventDefault();accept(e.clipboardData.files);}};
  $("form").ondragover=e=>e.preventDefault();$("form").ondrop=e=>{e.preventDefault();accept(e.dataTransfer.files);};$("basket").onclick=$("showPieces").onclick=openPieces;$("closePieces").onclick=()=>$("pieceDialog").close();$("pieceDialog").onclose=()=>$("basket").setAttribute('aria-expanded','false');$("dismiss").onclick=()=>$("detail").close();
  $("brand").onclick=()=>Journal.show();$("studioNav").onclick=showStudio;$("galleryNav").onclick=gallery;$("new").onclick=()=>newBasket();for(const b of document.querySelectorAll('[data-size]'))b.onclick=()=>{if(+b.dataset.size!==board.size){if(board.sourceEvent){cancelReveal();board.size=+b.dataset.size;playing=false;game=null;draw();}else newBasket(+b.dataset.size);}};
  $("skipReveal").onclick=()=>{revealSeen.add(board.id||board.painting);cancelReveal();draw();};
  $("replayReveal").onclick=()=>{if(reducedMotion()){message('동작 줄이기 설정에 따라 완성 그림을 바로 표시해요.');return;}beginReveal(true);};
  for(const [cols,rows] of PuzzleGeometry.presets){const o=document.createElement('option');o.value=`${cols}x${rows}`;o.textContent=`${cols}×${rows} · ${cols*rows}조각`;$('puzzleLayout').append(o);}
  $('puzzleLayout').onchange=()=>{const [cols,rows]=$('puzzleLayout').value.split('x').map(Number);cancelReveal();board.cols=cols;board.rows=rows;game=null;selected=null;if(playing)startGame();else draw();};
  $('returnJournal').onclick=()=>Journal.show();
  $("play").onclick=()=>startGame();$("shuffle").onclick=()=>startGame(true);$("peek").onclick=()=>showDetail(board.plan?.title||'완성 그림',board.painting);
  $("export").onclick=async()=>{try{const r=await fetch(board.painting);if(!r.ok)throw Error();const image=await createImageBitmap(await r.blob()),canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;canvas.getContext('2d').drawImage(image,0,0);image.close();const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='이야기-퍼즐.png';a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);}catch{message('그림을 저장하지 못했어요.',true);}};
  setInterval(()=>{if(screen==='studio')refresh();},1200);setInterval(()=>{if(screen==='gallery'&&!document.hidden)gallery();},10000);
}
async function init(){bind();try{const id=localStorage.getItem(activeKey);if(id)board=await api('/api/baskets/'+encodeURIComponent(id));}catch{}draw();if(location.hash==='#gallery')gallery();else if(window.Journal)Journal.show();}
init();
