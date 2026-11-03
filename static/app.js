"use strict";
const $ = id => document.getElementById(id);
const activeKey = "storycanvas.active.v1";
const pngName = n => `캔버스 ${String(n).padStart(2,"0")}`;
let db, board, boards = [], picture = null, preview = "", busy = false, screen = "studio";

function message(text = "", error = false) {
  $("feedback").textContent = text;
  $("feedback").classList.toggle("bad", error);
}
function openDB() {
  return new Promise((resolve,reject) => {
    const request = indexedDB.open("storycanvas-gallery",1);
    request.onupgradeneeded = () => request.result.createObjectStore("boards",{keyPath:"id",autoIncrement:true});
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
function listBoards() {
  return new Promise((resolve,reject) => {
    const read = db.transaction("boards").objectStore("boards").getAll();
    read.onsuccess = () => resolve(read.result.sort((a,b)=>b.updated-a.updated));
    read.onerror = () => reject(read.error);
  });
}
function remember(id) {
  try { if(id) localStorage.setItem(activeKey,String(id)); else localStorage.removeItem(activeKey); } catch {}
}
function blank(size=2) { return {size, tiles:[], revision:0, newKey:Array.from(crypto.getRandomValues(new Uint8Array(16)), v=>v.toString(16).padStart(2,"0")).join("")}; }
function numberOf(b) { return b.id ?? Math.max(0,...boards.map(item=>item.id))+1; }

// Compare revisions inside the write transaction so two tabs cannot overwrite a tile.
function persist(next, activate=true) {
  return new Promise((resolve,reject) => {
    const tx = db.transaction("boards","readwrite"), store = tx.objectStore("boards");
    let conflict = false, saved;
    const write = () => {
      const copy = {...next, revision:next.revision+1, updated:Date.now()};
      const req = store.put(copy);
      req.onsuccess = () => { saved = {...copy,id:req.result}; };
    };
    if (next.id) {
      const read = store.get(next.id);
      read.onsuccess = () => {
        if (read.result?.revision !== next.revision) { conflict=true; tx.abort(); }
        else write();
      };
    } else write();
    tx.oncomplete = () => {
      boards = [saved,...boards.filter(item=>item.id!==saved.id)];
      if(activate || board.id===saved.id)board=saved;
      if(activate)remember(saved.id);
      resolve(saved);
    };
    tx.onabort = () => {reject(Error(conflict?"다른 탭에서 캔버스가 바뀌었어요. 갤러리에서 다시 열어 주세요.":"저장 공간에 기록하지 못했어요. 브라우저의 저장 공간을 확인해 주세요."));};
  });
}
function clearFile() {
  if(preview) URL.revokeObjectURL(preview);
  preview="";picture=null;$("file").value="";$("preview").removeAttribute("src");$("attachment").hidden=true;
}
function acceptFile(files) {
  if(!files.length || busy || isFull()) return;
  const f=files[0];
  if(files.length!==1 || !["image/jpeg","image/png","image/webp"].includes(f.type)) return message("JPG, PNG, WEBP 이미지 한 장을 선택해 주세요.",true);
  if(f.size>5*1024*1024) return message("이미지는 5MB까지 넣을 수 있어요.",true);
  clearFile();picture=f;preview=URL.createObjectURL(f);$("preview").src=preview;
  $("filename").textContent=f.name;$("attachment").hidden=false;message();controls();
}
function legacy(b=board) { return b.tiles.length>0 && !b.painting; }
function isFull() { return board.tiles.length >= board.size ** 2; }
function controls() {
  const full = isFull();
  $("send").disabled=busy||full||(!picture&&!$("words").value.trim());
  $("attach").disabled=$("words").disabled=busy||full;
  $("words").placeholder=full?"완성했어요. 새 캔버스에서 이어 가세요.":"어떤 풍경을 그릴까요? 글이나 그림을 넣어 주세요";
  $("new").disabled=$("galleryNav").disabled=$("studioNav").disabled=$("brand").disabled=busy;
  $("remove").disabled=busy;
  $("export").disabled=busy||!board.tiles.length;
  $("shareOld").hidden=!isFull()||!!board.sharedId;
  $("shareOld").disabled=busy;
  for(const btn of document.querySelectorAll("[data-size]")) {
    const n=Number(btn.dataset.size);
    btn.disabled=busy;
    btn.title=board.tiles.length && n!==board.size ? "이 크기로 새 캔버스 열기" : "";
    btn.setAttribute("aria-pressed",String(n===board.size));
  }
}
function backdrop(node, b) {
  node.classList.toggle("continuous", !!b.painting);
  node.style.backgroundImage=b.painting ? `url("${b.painting}")` : "";
}
function drawBoard() {
  const grid=$("board"), next=board.tiles.length;
  grid.replaceChildren();backdrop(grid,board);grid.style.setProperty("--size",board.size);
  $("boardName").textContent=pngName(numberOf(board));
  $("count").textContent=`${next} / ${board.size**2}`;
  for(let i=0;i<board.size**2;i++) {
    const cell=document.createElement("div");cell.className="cell";cell.setAttribute("role","listitem");
    if(i<next) {
      const tile=board.tiles[i], btn=document.createElement("button"), img=new Image();
      btn.className="tile-fill";btn.title=tile.title;btn.setAttribute("aria-label",`${i+1}번 장면 · ${tile.title}`);
      if(!board.painting){img.src=tile.image;img.alt=tile.title;btn.append(img);}btn.onclick=()=>showTile(tile);cell.append(btn);
    } else {
      const first=i===next;
      cell.classList.add("empty");if(first)cell.classList.add("next");
      const label=busy?"그리는 중…":(i===0?"첫 장면":"다음 장면");
      cell.innerHTML=`<span class="coord">${String(i+1).padStart(2,"0")}</span><span class="cross">${first?`<svg aria-hidden="true"><use href="#add"/></svg>${label}`:"·"}</span>`;
    }
    grid.append(cell);
  }
  controls();
}
async function showTile(tile) {
  $("detailTitle").textContent=tile.title;
  try { $("detailArt").src=board.painting ? (await renderPainting(board)).toDataURL("image/jpeg",.9) : tile.image; }
  catch { message("풍경을 열지 못했어요.",true);return; }
  $("detailArt").alt=board.painting ? "지금까지 이어 그린 풍경" : tile.title;
  $("detailWords").textContent=tile.text;$("detail").showModal();
}
function setScreen(value) {
  screen=value;$("studio").hidden=value!=="studio";$("gallery").hidden=value!=="gallery";
  for(const [id,name] of [["studioNav","studio"],["galleryNav","gallery"]]){
    if(value===name)$(id).setAttribute("aria-current","page");else $(id).removeAttribute("aria-current");
  }
  const hash = value === "gallery" ? "#gallery" : "";
  if(location.hash !== hash) history.replaceState(null,"",location.pathname+location.search+hash);
  window.scrollTo(0,0);
}
function resetInput() {clearFile();$("words").value="";resizeInput();message();}
function studio() {setScreen("studio");drawBoard();}
let galleryVersion="", loadingWorks=false;
function thumbnail(painting, size, filled) {
  const mini=document.createElement("div");
  mini.className="mini";mini.style.setProperty("--size",size);
  backdrop(mini,{painting});
  for(let i=0;i<size**2;i++)mini.append(document.createElement(i<filled?"span":"i"));
  return mini;
}
async function openShared(work) {
  if(busy)return;
  busy=true;controls();$("galleryStatus").textContent="";
  try{
    const r=await fetch("/api/gallery/"+encodeURIComponent(work.id)+"/canvas");
    if(r.status===401){location.reload();return;}
    if(!r.ok)throw Error("작품을 열지 못했어요. 다시 선택해 주세요.");
    const {size,titles,painting}=await r.json();
    if(db)boards=await listBoards();
    const local=boards.find(item=>item.sharedId===work.id);
    const tiles=titles.map((title,i)=>({title,text:local?.tiles[i]?.title===title?local.tiles[i].text:""}));
    resetInput();
    board={...local,size,painting,tiles,sharedId:work.id,revision:local?.revision??0};
    remember(board.id);studio();
    if(!isFull())message(`${tiles.length+1}번째 칸부터 이어 그려요.`);
  }catch(err){$("galleryStatus").textContent=err.message;}
  finally{busy=false;drawBoard();if(screen==="studio"&&!isFull())$("words").focus();}
}

async function refreshWorks() {
  if(loadingWorks || screen!=="gallery" || document.hidden)return;
  loadingWorks=true;
  const wall=$("sharedCollection");
  if(!galleryVersion)wall.textContent="작품을 불러오는 중…";
  try {
    const r=await fetch("/api/gallery",{cache:"no-store"});
    if(r.status===401){location.reload();return;}
    if(!r.ok)throw Error();
    const works=await r.json();
    const version=works.map(work=>work.id+"."+work.filled).join(",");
    if(version===galleryVersion && wall.childElementCount)return;
    galleryVersion=version;
    wall.replaceChildren();$("galleryCount").textContent=works.length+"개";
    for(const work of works){
      const btn=document.createElement("button"),meta=document.createElement("span");
      btn.className="gallery-card";
      const partial=work.filled<work.size**2;
      const imageUrl="/api/gallery/"+encodeURIComponent(work.id)+"/image?v="+work.filled;
      meta.className="card-meta";
      const title=document.createElement("strong"),tag=document.createElement("small");
      title.textContent=work.title;
      tag.textContent=partial?`${work.filled}/${work.size**2}칸 · 이어 그리기`:(work.example?"예시":"완성")+" · "+work.size+"×"+work.size;
      meta.append(title,tag);
      wall.append(btn);
      if(partial){
        btn.append(thumbnail(imageUrl,work.size,work.filled),meta);
        btn.onclick=()=>openShared(work);continue;
      }
      const img=new Image();img.className="sample-art";img.alt=work.title;img.loading="lazy";img.src=imageUrl;
      btn.append(img,meta);
      btn.onclick=()=>{$("detailTitle").textContent=work.title;$("detailArt").src=img.src;$("detailArt").alt=work.title;
        $("detailWords").textContent=work.example?"빨간 연과 흰 새, 연꽃과 청둥오리가 함께 있는 노을 풍경이에요.":"조원들과 함께 보는 완성작이에요.";$("detail").showModal();};
    }
  } catch {if(!galleryVersion)wall.textContent="공유 작품에 연결하지 못했어요. 잠시 후 다시 불러와요.";}
  finally{loadingWorks=false;}
}
// Older browsers saved separate tiles. Keep their visible cells when adopting a continuous canvas.
async function existingPainting(item) {
  if(item.painting)return item.painting;
  const c=document.createElement("canvas");c.width=c.height=960;
  const g=c.getContext("2d"),step=960/item.size;
  for(const [i,t] of item.tiles.entries()){
    const img=await loadImage(t.image);
    if(i===0)g.drawImage(img,0,0,960,960);
    g.drawImage(img,i%item.size*step,Math.floor(i/item.size)*step,step,step);
  }
  return c.toDataURL("image/png");
}
async function shareDraft(item) {
  const painting=await existingPainting(item);
  const form=new FormData();form.set("size",item.size);form.set("title",item.tiles[0].title);
  form.set("previous",JSON.stringify(item.tiles.map(t=>t.title)));
  form.set("picture",await (await fetch(painting)).blob(),"canvas");
  const r=await fetch("/api/gallery/import",{method:"POST",body:form});
  if(r.status===401){location.reload();throw Error("다시 접속해 주세요.");}
  if(!r.ok)throw Error("이 기기의 작품을 갤러리에 저장하지 못했어요.");
  return persist({...item,painting,sharedId:(await r.json()).shared_id},false);
}
let openingGallery=false;
async function gallery() {
  if(busy||openingGallery)return;
  setScreen("gallery");openingGallery=true;
  $("galleryStatus").textContent="";
  try{
    if(db){
      boards=await listBoards();
      for(const item of boards.slice()){
        if(!item.sharedId && item.tiles.length && item.tiles.length<item.size**2){
          try{await shareDraft(item);}catch(err){$("galleryStatus").textContent=err.message;}
        }
      }
    }
    await refreshWorks();
    const collection=$("collection");collection.replaceChildren();
    const local=boards.filter(item=>!item.sharedId);
    $("mineTitle").hidden=!local.length;
    for(const item of local){
      const btn=document.createElement("button");btn.className="gallery-card";
      const mini=thumbnail(item.painting,item.size,item.tiles.length);
      if(legacy(item))item.tiles.forEach((t,i)=>{const img=new Image();img.src=t.image;img.alt="";mini.children[i].replaceWith(img);});
      const meta=document.createElement("span");meta.className="card-meta";
      meta.innerHTML=`<strong>${pngName(item.id)}</strong><small>${item.tiles.length}/${item.size**2}</small>`;
      btn.append(mini,meta);btn.onclick=()=>{if(busy)return;resetInput();board=item;remember(board.id);studio();};collection.append(btn);
    }
  }finally{openingGallery=false;}
}
function resizeInput(){const input=$("words");input.style.height="auto";input.style.height=Math.min(input.scrollHeight,110)+"px";}
function loadImage(url){return new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>reject(Error("장면 이미지를 열지 못했어요."));img.src=url;});}
// Render exactly the revealed portion for the detail view and the download.
async function renderPainting(b) {
  const img=await loadImage(b.painting), c=document.createElement("canvas");
  c.width=img.naturalWidth;c.height=img.naturalHeight;
  const g=c.getContext("2d"), step=c.width/b.size;
  g.drawImage(img,0,0);g.fillStyle="#faf9f5";
  for(let i=b.tiles.length;i<b.size**2;i++)g.fillRect(i%b.size*step,Math.floor(i/b.size)*step,step,step);
  return c;
}
async function submit(event) {
  event.preventDefault();
  const words=$("words").value.trim();
  if(busy||isFull()||(!words&&!picture))return;
  busy=true;drawBoard();message(`${board.tiles.length+1}번째 칸에 풍경을 그리고 있어요. 그림이 완성되면 여기에 나타나요…`);
  try {
    if(board.tiles.length && !board.sharedId)board=await shareDraft(board);
    const run=Flow.start(!!board.painting);
    const body=new FormData();
    body.set("words",words);if(picture)body.set("picture",picture);
    body.set("size",String(board.size));body.set("previous",JSON.stringify(board.tiles.map(t=>t.title)));
    body.set("work_id",board.sharedId||board.newKey);
    body.set("run_id",run);
    const r=await fetch("/api/tiles",{method:"POST",body});
    if(r.status===401){location.reload();return;}
    if(!r.ok){const err=await r.json().catch(()=>({}));throw Error(typeof err.detail==="string"?err.detail:"장면을 만들지 못했어요. 다시 시도해 주세요.");}
    const {painting,title,text,shared_id}=await r.json();
    if(!painting?.startsWith("data:image/webp;base64,"))throw Error("풍경 이미지를 받지 못했어요. 다시 시도해 주세요.");
    await Flow.saving();
    const saved={...board,painting,sharedId:shared_id,tiles:[...board.tiles,{title,text}]};
    try{await persist(saved);}catch{
      board={...saved,revision:0};delete board.id;remember(null);
    }
    await Flow.finish();
    resetInput();message(isFull()?"모든 칸을 채웠어요. 갤러리에 저장했어요.":`${board.tiles.length}번째 장면을 저장했어요. 갤러리에서 이어 그릴 수 있어요.`);
  } catch(err){await Flow.finish("실패 · "+err.message);message(err.message||"연결을 확인하고 다시 시도해 주세요.",true);}
  finally {busy=false;drawBoard();if(!isFull())$("words").focus({preventScroll:true});}
}
async function exportBoard() {
  const snapshot=board;const side=512;let c=document.createElement("canvas");c.width=c.height=side*snapshot.size;
  const g=c.getContext("2d");g.fillStyle="#faf9f5";g.fillRect(0,0,c.width,c.height);
  try{
    if(snapshot.painting)c=await renderPainting(snapshot);
    else for(const [i,tile] of snapshot.tiles.entries()){
      const img=await loadImage(tile.image);const dim=Math.min(img.naturalWidth,img.naturalHeight);
      g.drawImage(img,(img.naturalWidth-dim)/2,(img.naturalHeight-dim)/2,dim,dim,(i%snapshot.size)*side,Math.floor(i/snapshot.size)*side,side,side);
    }
    const blob=await new Promise(resolve=>c.toBlob(resolve,"image/png"));const url=URL.createObjectURL(blob);
    const a=document.createElement("a");a.href=url;a.download=pngName(numberOf(snapshot))+".png";a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
  }catch{message("캔버스를 PNG로 저장하지 못했어요.",true);}
}
function bind(){
  setInterval(refreshWorks,6000);
  document.addEventListener("visibilitychange",refreshWorks);
  $("words").oninput=()=>{resizeInput();controls();};
  $("words").onkeydown=e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229){e.preventDefault();if(!$("send").disabled)$("form").requestSubmit();}};
  $("form").onsubmit=submit;
  $("attach").onclick=()=>$("file").click();$("file").onchange=()=>{acceptFile($("file").files);$("file").value="";};
  $("remove").onclick=()=>{clearFile();controls();$("words").focus();};
  $("words").onpaste=e=>{if(e.clipboardData.files.length){e.preventDefault();acceptFile(e.clipboardData.files);}};
  $("form").ondragover=e=>{if(e.dataTransfer.types.includes("Files")){e.preventDefault();$("form").classList.add("over");}};
  $("form").ondragleave=e=>{if(!$("form").contains(e.relatedTarget))$("form").classList.remove("over");};
  $("form").ondrop=e=>{e.preventDefault();$("form").classList.remove("over");acceptFile(e.dataTransfer.files);};
  $("brand").onclick=$("studioNav").onclick=studio;$("galleryNav").onclick=gallery;
  $("new").onclick=()=>{const size=board.size;resetInput();board=blank(size);remember(null);studio();$("words").focus();};
  for(const btn of document.querySelectorAll("[data-size]")) btn.onclick=()=>{
    const size=Number(btn.dataset.size);if(busy||board.size===size)return;
    const started=board.tiles.length>0;
    board=blank(size);remember(null);drawBoard();
    message(started?"이전 작품은 갤러리에 있어요. 새 크기의 풍경을 시작하세요.":"");
  };
  $("shareOld").onclick=async()=>{
    busy=true;controls();
    try{
      const data=new FormData();data.set("size",String(board.size));data.set("title",board.tiles[0].title||pngName(numberOf(board)));
      const blob=await (await fetch(await existingPainting(board))).blob();
      data.set("picture",blob,"painting");const r=await fetch("/api/gallery/import",{method:"POST",body:data});
      if(r.status===401){location.reload();return;}if(!r.ok)throw Error();
      await persist({...board,sharedId:(await r.json()).shared_id});message("공유 갤러리에 전시했어요.");
    }catch{message("작품을 공유하지 못했어요. 다시 시도해 주세요.",true);}finally{busy=false;controls();}
  };
  window.addEventListener("hashchange",()=>{if(!busy){if(location.hash==="#gallery")gallery();else studio();}});
  $("export").onclick=exportBoard;$("dismiss").onclick=()=>$("detail").close();
}
async function init() {
  try{
    board=blank();bind();
    db=await openDB();boards=await listBoards();let active;
    try{active=Number(localStorage.getItem(activeKey));}catch{}
    board=boards.find(item=>item.id===active)||blank();
    drawBoard();if(location.hash==="#gallery")await gallery();
  }catch{drawBoard();message("이 기기에 저장하려면 브라우저 저장을 허용해 주세요.",true);if(location.hash==="#gallery")await gallery();}
}
init();
