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
let revealing=null,revealEpoch=0,revealAnimations=[],stackSignature='';
// Six stable silhouettes: the stored pictures remain intact; only their display is clipped.
function loosePath(seed=0){
  const patterns=[[1,-1,1,-1],[1,1,-1,1],[1,1,-1,-1],[1,-1,-1,-1],[1,1,1,1],[-1,-1,-1,-1]];
  let x=40,y=40,d='M40 40';const length=120;
  [[120,0],[0,120],[-120,0],[0,-120]].forEach(([dx,dy],side)=>{
    const sign=patterns[seed%patterns.length][side],nx=dy/length,ny=-dx/length;
    const point=(u,v)=>`${(x+dx*u+nx*length*v*sign).toFixed(2)} ${(y+dy*u+ny*length*v*sign).toFixed(2)}`;
    d+=` L${point(.35,0)} C${point(.41,0)} ${point(.42,.035)} ${point(.39,.09)} C${point(.22,.30)} ${point(.78,.30)} ${point(.61,.09)} C${point(.58,.035)} ${point(.59,0)} ${point(.65,0)} L${point(1,0)}`;
    x+=dx;y+=dy;
  });return d+' Z';
}
function looseSVG(piece,seed){
  const ns='http://www.w3.org/2000/svg',id='loose'+uid();
  const el=(name,attrs)=>{const e=document.createElementNS(ns,name);for(const [k,v]of Object.entries(attrs))e.setAttribute(k,v);return e;};
  const svg=el('svg',{viewBox:'0 0 200 200',class:'loose-art','aria-hidden':'true'}),defs=el('defs',{}),clip=el('clipPath',{id});
  clip.append(el('path',{d:loosePath(seed),fill:'black'}));defs.append(clip);svg.append(defs);
  svg.append(el('image',{href:piece.image,x:12,y:12,width:176,height:176,preserveAspectRatio:'xMidYMid slice','clip-path':`url(#${id})`}));
  svg.append(el('path',{d:loosePath(seed),fill:'none',stroke:'#fffaf0','stroke-width':2,'stroke-linejoin':'round'}));return svg;
}
function syncBasket(animate){
  const signature=board.id+':'+board.pieces.map(p=>p.image).join('|');
  if(stackSignature===signature)return;stackSignature=signature;
  const stack=$('stack');stack.replaceChildren();
  // All centers stay within the inner floor, even at nine pieces.
  const spots=[[-36,14,-18],[39,25,19],[4,-29,-8],[-54,-28,26],[53,-25,-23],[-4,42,8],[-67,7,-11],[65,7,12],[0,3,-5]];
  board.pieces.forEach((p,i)=>{if(!p.image)return;const holder=document.createElement('span');holder.className='stack-piece';
    const [x,y,turn]=spots[i%spots.length];holder.style.left=(50+x/450*100)+'%';holder.style.top=(52+y/450*100)+'%';holder.style.setProperty('--turn',turn+'deg');holder.style.setProperty('--layer',i);
    holder.append(looseSVG(p,i));if(animate&&i===board.pieces.length-1&&!reducedMotion())holder.classList.add('falling');stack.append(holder);
  });
}
function cancelReveal(){revealEpoch++;for(const a of revealAnimations)a.cancel();revealAnimations=[];revealing=null;$('revealStage').hidden=true;}
async function beginReveal(force=false){
  if(!board.painting||revealing)return;
  const key=board.id||board.painting;if(!force&&revealSeen.has(key))return;
  if(reducedMotion()){revealSeen.add(key);return;}
  const epoch=++revealEpoch;revealing=key;playing=false;
  $('finished').hidden=true;$('basketStage').hidden=true;$('revealStage').hidden=false;
  $('revealCaption').textContent='조각들이 하나의 그림이 되고 있어요';
  const canvas=$('revealCanvas');canvas.className='reveal-canvas';canvas.replaceChildren();
  const image=new Image();image.className='reveal-whole';image.alt='완성된 하나의 풍경';image.src=board.painting;
  try{
    await image.decode();if(epoch!==revealEpoch)return;
    for(let i=0;i<board.size**2;i++){
      const svg=puzzleSVG(i,true);svg.setAttribute('viewBox','0 0 900 900');svg.classList.add('reveal-piece');svg.dataset.order=i+1;
      svg.style.transformOrigin=`${(i%board.size+.5)/board.size*100}% ${(Math.floor(i/board.size)+.5)/board.size*100}%`;
      const outline=svg.lastElementChild;outline.setAttribute('stroke','#fffaf2');outline.setAttribute('stroke-width','2.7');
      canvas.append(svg);revealAnimations.push(svg.animate([{opacity:0,transform:'translateY(-48px) rotate(-7deg) scale(1.08)'},{opacity:1,transform:'translateY(0) rotate(0) scale(1)'}],{duration:640,delay:i*460,easing:'cubic-bezier(.22,.8,.28,1)',fill:'both'}));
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
  const count=board.pieces.length;
  $("count").textContent=board.sourceEvent?`${count}개의 기록`:`${count} / ${board.size**2}`;
  $("boardName").textContent=board.plan?.title||"이야기 바구니";
  $("basketStage").hidden=!!board.painting;$("finished").hidden=!board.painting||!!revealing;$("revealStage").hidden=!revealing;
  $("basketHint").textContent=board.painting?"모든 이야기가 한 장에 모였어요. 퍼즐로 다시 만나 보세요.":"이야기 하나가 그림 조각 하나로. 모두 모으면 한 장의 풍경이 돼요.";
  $("basketCaption").textContent=board.status==="composing"?"마법을 부리는 중":board.status==="drawing"?"새 이야기 조각을 그리는 중…":count?"바구니를 눌러 조각들을 펼쳐보세요":"첫 이야기를 들려주세요";
  $("basket").disabled=count===0;$("basketStage").classList.toggle('busy',working());
  const casting=board.status==='composing';
  $("magic").hidden=!casting;$("basketStage").classList.toggle('casting',casting);
  syncBasket(animate);
  if(board.painting){$("finalArt").src=board.painting;$("finalArt").hidden=playing;$("puzzleGame").hidden=!playing;$("play").hidden=playing;$("peek").hidden=$("shuffle").hidden=!playing;$("showPieces").hidden=!!board.legacy&&!board.sourceEvent;
    $("placements").replaceChildren();for(const p of board.plan?.placements||[]){const li=document.createElement('li');li.textContent=`${p.motif} — ${p.placement}`;$("placements").append(li);}$("compositionDetails").hidden=!board.plan;
  }
  if(board.status==='error')message(board.error,true);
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
function spread(){const wall=$("spread");wall.replaceChildren();for(const [i,p] of shuffled(board.pieces).entries()){const b=document.createElement('button');b.className='loose-piece';b.style.setProperty('--turn',`${(i%3-1)*6}deg`);b.append(looseSVG(p,(p.ordinal||board.pieces.indexOf(p)+1)-1));b.setAttribute('aria-label',p.words||p.title);const text=document.createElement('span');text.textContent=p.words||p.title;b.append(text);b.onclick=()=>showDetail(p.title,p.image,p.words);wall.append(b);}}
function openPieces(){spread();$("pieceDialog").showModal();$("basket").setAttribute('aria-expanded','true');}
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
    for(const w of works.filter(w=>!shared.has(w.id)))entry(w.title,`/api/gallery/${w.id}/image`,w.filled===w.size**2?'이전 완성작 · 퍼즐':'이전 캔버스',()=>{if(w.filled<w.size**2){showDetail(w.title,`/api/gallery/${w.id}/image`,'이전 방식으로 만든 캔버스입니다. 새 바구니에서 조각을 모아보세요.');return;}cancelReveal();board={id:w.id,size:w.size,pieces:Array.from({length:w.size**2},()=>({})),painting:`/api/gallery/${w.id}/image`,plan:{title:w.title},legacy:true,status:'ready'};playing=false;showStudio();});
    $("galleryCount").textContent=wall.childElementCount+'개';$("galleryStatus").textContent='';await localLegacy();
  }catch(e){$("galleryStatus").textContent=e.message;}finally{loadingGallery=false;}
}
// Older local paintings remain readable; the new workflow never rewrites them.
async function localLegacy(){
  try{const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('storycanvas-gallery',1);r.onupgradeneeded=()=>r.result.createObjectStore('boards',{keyPath:'id',autoIncrement:true});r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});const items=await new Promise((resolve,reject)=>{const r=db.transaction('boards').objectStore('boards').getAll();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});db.close();const wall=$("collection");wall.replaceChildren();for(const b of items.filter(b=>!b.sharedId&&b.tiles.length)){const btn=document.createElement('button');btn.className='gallery-card';btn.append(cardArt(b.painting||b.tiles[0].image,'이전 캔버스'));btn.append(document.createTextNode(`이전 캔버스 ${b.id}`));btn.onclick=()=>showDetail('이전 캔버스',b.painting||b.tiles[0].image);wall.append(btn);}$("mineTitle").hidden=!wall.childElementCount;}catch{}}
// Matching tabs share the same global path, so the final assembled image has no gaps.
function piecePath(index,n){const step=900/n,x=index%n*step,y=Math.floor(index/n)*step,tab=step*.18;let d=`M${x} ${y}`;
  const side=(dx,dy,bump)=>{const sx=x0,sy=y0;const at=t=>[sx+dx*t,sy+dy*t];const a=at(.35),b=at(.65);const nx=dy/step*tab*bump,ny=-dx/step*tab*bump;d+=` L${a} C${a[0]+nx} ${a[1]+ny} ${b[0]+nx} ${b[1]+ny} ${b} L${sx+dx} ${sy+dy}`;x0+=dx;y0+=dy;};
  let x0=x,y0=y;side(step,0,index>=n?1:0);side(0,step,index%n<n-1?1:0);side(-step,0,index<n*(n-1)?-1:0);side(0,-step,index%n>0?-1:0);return d+' Z';}
function puzzleSVG(index,placed=false){
  const ns='http://www.w3.org/2000/svg',n=board.size,step=900/n,pad=step*.2,x=index%n*step,y=Math.floor(index/n)*step,id='clip'+uid();
  const svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox',`${x-pad} ${y-pad} ${step+2*pad} ${step+2*pad}`);svg.setAttribute('aria-hidden','true');
  const defs=document.createElementNS(ns,'defs'),clip=document.createElementNS(ns,'clipPath'),path=document.createElementNS(ns,'path');clip.id=id;path.setAttribute('d',piecePath(index,n));path.setAttribute('fill','black');clip.append(path);defs.append(clip);svg.append(defs);
  const img=document.createElementNS(ns,'image');img.setAttribute('href',board.painting);img.setAttribute('width','900');img.setAttribute('height','900');img.setAttribute('clip-path',`url(#${id})`);svg.append(img);
  const outline=path.cloneNode();outline.setAttribute('fill','none');outline.setAttribute('stroke',placed?'#ffffff55':'#ffffff');outline.setAttribute('stroke-width',placed?'1':'3');svg.append(outline);return svg;
}
function gameKey(){return 'story.puzzle.play.'+board.id;}
function saveGame(){try{localStorage.setItem(gameKey(),JSON.stringify(game));}catch{}}
function startGame(reset=false){const count=board.size**2;let stored;try{stored=JSON.parse(localStorage.getItem(gameKey()));}catch{}const valid=stored&&Array.isArray(stored.placed)&&stored.placed.every(i=>Number.isInteger(i)&&i>=0&&i<count)&&new Set(stored.placed).size===stored.placed.length&&Array.isArray(stored.order)&&stored.order.length===count&&new Set(stored.order).size===count&&stored.order.every(i=>Number.isInteger(i)&&i>=0&&i<count);
  game=!reset&&valid?stored:{placed:[],order:shuffled(Array.from({length:count},(_,i)=>i))};selected=null;playing=true;saveGame();draw();renderPuzzle();}
function place(slot){if(selected===null){$("puzzleStatus").textContent='아래에서 조각을 먼저 골라 주세요.';return;}if(selected!==slot){$("puzzleStatus").textContent='여기는 아닌 것 같아요. 다른 자리를 골라보세요.';const b=$("puzzleBoard").children[slot];b.classList.remove('wrong');void b.offsetWidth;b.classList.add('wrong');return;}game.placed.push(slot);selected=null;saveGame();renderPuzzle();$("puzzleTray").querySelector('button')?.focus();}
function renderPuzzle(){const n=board.size,grid=$("puzzleBoard"),tray=$("puzzleTray");grid.replaceChildren();tray.replaceChildren();grid.style.setProperty('--size',n);tray.style.setProperty('--size',n);
  for(let i=0;i<n*n;i++){const b=document.createElement('button');b.className='puzzle-slot';b.setAttribute('aria-label',`${Math.floor(i/n)+1}행 ${i%n+1}열${game.placed.includes(i)?' · 맞춘 조각':''}`);if(game.placed.includes(i)){b.classList.add('placed');b.append(puzzleSVG(i,true));b.disabled=true;}else{b.textContent='·';b.onclick=()=>place(i);b.ondragover=e=>e.preventDefault();b.ondrop=e=>{e.preventDefault();if(selected!==null)place(i);};}grid.append(b);}
  for(const i of game.order.filter(i=>!game.placed.includes(i))){const b=document.createElement('button');b.className='play-piece';b.setAttribute('aria-label',`퍼즐 조각 ${i+1}`);b.setAttribute('aria-pressed',String(selected===i));b.draggable=true;b.append(puzzleSVG(i));b.onclick=()=>{selected=i;renderPuzzle();const active=tray.querySelector('[aria-pressed=true]');active?.focus();};b.ondragstart=e=>{selected=i;e.dataTransfer.setData('text/plain',String(i));e.dataTransfer.effectAllowed='move';};tray.append(b);}
  const done=game.placed.length===n*n;grid.classList.toggle('solved',done);if(done){const whole=new Image();whole.src=board.painting;whole.alt='완성된 하나의 풍경';whole.className='solved-whole';grid.append(whole);}$("puzzleStatus").textContent=done?'완성! 모든 이야기가 하나로 이어졌어요.':`${game.placed.length} / ${n*n} · ${selected===null?'조각을 끌어 놓거나, 조각을 누른 뒤 자리를 눌러보세요.':'이 조각이 들어갈 자리를 눌러주세요.'}`;
}
function resize(){const t=$("words");t.style.height='auto';t.style.height=Math.min(t.scrollHeight,110)+'px';}
function bind(){
  $("form").onsubmit=submit;$("retry").onclick=retry;$("words").oninput=()=>{resize();controls();};$("words").onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229){e.preventDefault();if(!$("send").disabled)$("form").requestSubmit();}};
  $("attach").onclick=()=>$("file").click();$("file").onchange=()=>accept($("file").files);$("remove").onclick=()=>{resetFile();controls();};$("words").onpaste=e=>{if(e.clipboardData.files.length){e.preventDefault();accept(e.clipboardData.files);}};
  $("form").ondragover=e=>e.preventDefault();$("form").ondrop=e=>{e.preventDefault();accept(e.dataTransfer.files);};$("basket").onclick=$("showPieces").onclick=openPieces;$("closePieces").onclick=()=>$("pieceDialog").close();$("pieceDialog").onclose=()=>$("basket").setAttribute('aria-expanded','false');$("dismiss").onclick=()=>$("detail").close();
  $("brand").onclick=$("studioNav").onclick=showStudio;$("galleryNav").onclick=gallery;$("new").onclick=()=>newBasket();for(const b of document.querySelectorAll('[data-size]'))b.onclick=()=>{if(+b.dataset.size!==board.size){if(board.sourceEvent){cancelReveal();board.size=+b.dataset.size;playing=false;game=null;draw();}else newBasket(+b.dataset.size);}};
  $("skipReveal").onclick=()=>{revealSeen.add(board.id||board.painting);cancelReveal();draw();};
  $("replayReveal").onclick=()=>{if(reducedMotion()){message('동작 줄이기 설정에 따라 완성 그림을 바로 표시해요.');return;}beginReveal(true);};
  $("play").onclick=()=>startGame();$("shuffle").onclick=()=>startGame(true);$("peek").onclick=()=>showDetail(board.plan?.title||'완성 그림',board.painting);
  $("export").onclick=async()=>{try{const r=await fetch(board.painting);if(!r.ok)throw Error();const image=await createImageBitmap(await r.blob()),canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;canvas.getContext('2d').drawImage(image,0,0);image.close();const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='이야기-퍼즐.png';a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);}catch{message('그림을 저장하지 못했어요.',true);}};
  setInterval(()=>{if(screen==='studio')refresh();},1200);setInterval(()=>{if(screen==='gallery'&&!document.hidden)gallery();},10000);
}
async function init(){bind();try{const id=localStorage.getItem(activeKey);if(id)board=await api('/api/baskets/'+encodeURIComponent(id));}catch{}draw();if(location.hash==='#gallery')gallery();else if(window.Journal)Journal.show();}
init();
