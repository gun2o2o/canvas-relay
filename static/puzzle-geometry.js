/* Pure geometry shared by the collection, reveal animation and playable puzzle. */
(function(root){
  'use strict';
  const presets=[[24,16]];
  function layout(board){
    const cols=board.cols||board.size||24,rows=board.rows||board.size||16;
    return {cols,rows,count:cols*rows,width:900,height:900*rows/cols,step:900/cols};
  }
  function path(index,cols,rows=cols){
    const step=900/cols,x=index%cols*step,y=Math.floor(index/cols)*step,tab=step*.18;
    let d=`M${x} ${y}`,x0=x,y0=y;
    function side(dx,dy,bump){
      const sx=x0,sy=y0,at=t=>[sx+dx*t,sy+dy*t],a=at(.35),b=at(.65);
      const nx=dy/step*tab*bump,ny=-dx/step*tab*bump;
      d+=` L${a} C${a[0]+nx} ${a[1]+ny} ${b[0]+nx} ${b[1]+ny} ${b} L${sx+dx} ${sy+dy}`;
      x0+=dx;y0+=dy;
    }
    side(step,0,index>=cols?1:0);side(0,step,index%cols<cols-1?1:0);
    side(-step,0,index<cols*(rows-1)?-1:0);side(0,-step,index%cols>0?-1:0);
    return d+' Z';
  }
  function fragments(pieces){
    return pieces.filter(p=>p.image).flatMap((p,i)=>{
      const cols=p.fragment_layout?.cols||6,rows=p.fragment_layout?.rows||6;
      const indices=p.fragment_layout?.indices||Array.from({length:cols*rows},(_,n)=>n);
      return indices.map(fragment=>({...p,fragment,fragmentCols:cols,fragmentRows:rows,
        fragmentKey:`${p.id||p.ordinal||i}:${p.image}:${fragment}`}));
    });
  }
  function assemblyGroups(board){
    const g=layout(board),used=new Set(),groups=[];
    for(const item of board.plan?.assembly_groups||[]){
      if(item.id==='background')continue;
      // Old paintings stored 12×8 region IDs. Subdivide their cells without moving a motif.
      const sc=item.grid_cols||12,sr=item.grid_rows||8;
      const source=new Set((item.tiles||[]).filter(i=>Number.isInteger(i)&&i>=0&&i<sc*sr));
      const tiles=Array.from({length:g.count},(_,i)=>i).filter(i=>!used.has(i)&&source.has(
        Math.floor((Math.floor(i/g.cols)+.5)*sr/g.rows)*sc+Math.floor((i%g.cols+.5)*sc/g.cols)));

      tiles.forEach(i=>used.add(i));if(!tiles.length)continue;
      const cx=(item.bounds?.x||.5)*g.cols,cy=(item.bounds?.y||.5)*g.rows;
      tiles.sort((a,b)=>Math.hypot(a%g.cols+.5-cx,Math.floor(a/g.cols)+.5-cy)-Math.hypot(b%g.cols+.5-cx,Math.floor(b/g.cols)+.5-cy));
      groups.push({...item,tiles});
    }
    const rest=Array.from({length:g.count},(_,i)=>i).filter(i=>!used.has(i));
    if(rest.length)groups.push({id:'background',label:'주변 풍경',tiles:rest});
    return groups;
  }
  function gameKey(board){const g=layout(board);return `story.puzzle.play.${board.id}.${g.cols}x${g.rows}`;}
  const api={presets,layout,path,fragments,gameKey,assemblyGroups};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  else root.PuzzleGeometry=api;
})(globalThis);
