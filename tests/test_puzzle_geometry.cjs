const assert=require('node:assert/strict');
const G=require('../static/puzzle-geometry.js');
function sides(path){
  const commands=path.match(/[MLC][^MLCZ]+/g).map(s=>s.slice(1).match(/-?\d+(?:\.\d+)?/g).map(Number));
  let start=commands[0];const edges=[];
  for(let i=1;i<commands.length;i+=3){
    const line=commands[i],curve=commands[i+1],end=commands[i+2];
    edges.push([start,line,curve.slice(0,2),curve.slice(2,4),curve.slice(4,6),end]);start=end;
  }
  return edges;
}
function same(a,b){a.flat().forEach((n,i)=>assert.ok(Math.abs(n-b.flat()[i])<1e-8));}
for(const [cols,rows] of [[2,2],[3,3],[24,16],[48,32]]){
  const g=G.layout({cols,rows});assert.equal(g.count,cols*rows);assert.equal(g.width/g.height,cols/rows);
  const shapes=Array.from({length:g.count},(_,i)=>sides(G.path(i,cols,rows)));
  shapes.forEach((shape,i)=>{
    if(i%cols<cols-1)same(shape[1],[...shapes[i+1][3]].reverse());
    if(i<cols*(rows-1))same(shape[2],[...shapes[i+cols][0]].reverse());
    for(const [x,y] of shape.flat())assert.ok(x>=-1e-8&&x<=g.width+1e-8&&y>=-1e-8&&y<=g.height+1e-8);
  });
}
const fragments=G.fragments([{id:'a',image:'/a'},{id:'b',image:'/b'},{id:'pending'}]);
assert.equal(fragments.length,72);assert.equal(new Set(fragments.map(p=>p.fragmentKey)).size,72);
assert.deepEqual(fragments.filter(p=>p.id==='a').map(p=>p.fragment),Array.from({length:36},(_,i)=>i));
assert.notEqual(G.gameKey({id:'same',cols:6,rows:4}),G.gameKey({id:'same',cols:9,rows:6}));
assert.equal(G.layout({size:3}).count,9);
console.log('Puzzle geometry: matching edges, legacy layouts, 1536 pieces, fragment coverage and saved-game isolation passed.');

const adaptive=G.fragments([{id:'cutout',image:'/a',fragment_layout:{cols:8,rows:4,indices:[0,1,9,17,25]}}]);
assert.equal(adaptive.length,5);assert.equal(adaptive[0].fragmentCols,8);assert.equal(adaptive[0].fragmentRows,4);
const groups=G.assemblyGroups({cols:12,rows:8,plan:{assembly_groups:[{id:'boat',label:'배',tiles:[40,40,41,52]},{id:'flower',label:'꽃',tiles:[41,60,61,-1,96]}]}});
assert.deepEqual(groups.map(g=>g.id),['boat','flower','background']);
assert.equal(groups.flatMap(g=>g.tiles).length,96);assert.equal(new Set(groups.flatMap(g=>g.tiles)).size,96);
assert.equal(G.layout({}).count,1536);
assert.equal(G.layout({}).step,G.layout({cols:24,rows:16}).step/2);

const grid=G.layout({});
const small=G.layout({cols:3,rows:2});
assert.deepEqual(G.diagonalTiles(small),[0,1,3,2,4,5]);
const groupOrder=tiles=>G.assemblyGroups({...small,plan:{assembly_groups:[{id:'scene',grid_cols:3,grid_rows:2,tiles}]}});
assert.deepEqual(groupOrder([0,2,5]).at(-1).tiles,[1,3,4]);
assert.equal(groupOrder([0,1,2,3,4,5]).length,1);
const wave=G.diagonalTiles(grid);
assert.equal(wave.length,grid.count);
assert.equal(new Set(wave).size,wave.length);
assert.equal(wave[0],0);assert.equal(wave.at(-1),grid.count-1);
const diagonal=i=>Math.floor(i/grid.cols)+i%grid.cols;
assert.ok(wave.every((tile,i)=>!i||diagonal(tile)>=diagonal(wave[i-1])));
const box=G.sceneBounds(grid,{x:.5,y:.5,width:.3,height:.25},2);
assert.deepEqual(box,{x:315,y:232.5,width:270,height:135});
const squareCell=(tile,x,y)=>x>=0&&y>=0&&x<grid.width&&y<grid.height&&
  tile===Math.floor(y/grid.step)*grid.cols+Math.floor(x/grid.step);
const mask={width:5,height:5,data:new Uint8ClampedArray(5*5*4)};
const footprint={x:0,y:0,width:5*grid.step,height:5*grid.step};
const select=(bounds=footprint)=>G.paintedTiles(grid,bounds,mask,squareCell);
assert.deepEqual(select(),[]);
const ink=(col,row,alpha=255)=>{mask.data[4*(row*mask.width+col)+3]=alpha;};
for(let n=0;n<5;n++){ink(n,0);ink(n,4);ink(0,n);ink(4,n);}
ink(2,2,15);
const ring=[0,1,2,3,4,48,52,96,100,144,148,192,193,194,195,196];
assert.deepEqual(select(),ring);
assert.deepEqual(select({...footprint,x:grid.step}),ring.map(tile=>tile+1));
mask.data.fill(0);ink(0,0,16);ink(4,4);
assert.deepEqual(select(),[0,196]);
assert.deepEqual(select({...footprint,x:-grid.step,y:-grid.step}),[147]);

// Historical 96-cell regions expand into four children per cell, preserving placement.
const oldPlan={assembly_groups:[{id:'boat',label:'배',tiles:[40,41,52]},{id:'flower',label:'꽃',tiles:[60,61]}]};
const expanded=G.assemblyGroups({cols:24,rows:16,plan:oldPlan});
assert.equal(expanded[0].tiles.length,12);assert.equal(expanded[1].tiles.length,8);
assert.deepEqual([...expanded[0].tiles].sort((a,b)=>a-b),[152,153,154,155,176,177,178,179,200,201,224,225]);
assert.equal(expanded.flatMap(g=>g.tiles).length,384);assert.equal(new Set(expanded.flatMap(g=>g.tiles)).size,384);
const native=G.assemblyGroups({cols:24,rows:16,plan:{assembly_groups:[{id:'new',label:'새 소재',grid_cols:24,grid_rows:16,tiles:[152,153,176,177]}]}});
assert.equal(native[0].tiles.length,4);assert.equal(native.flatMap(g=>g.tiles).length,384);
assert.notEqual(G.gameKey({id:'same',cols:24,rows:16}),G.gameKey({id:'same',cols:12,rows:8}));

const previous={placed:[0,25,383],order:Array.from({length:384},(_,i)=>383-i)};
const finer=G.subdivideGame(previous);
assert.deepEqual(finer.placed,[0,1,48,49,98,99,146,147,1486,1487,1534,1535]);
assert.equal(G.validGame(finer,1536),true);
assert.equal(G.subdivideGame({placed:[384],order:previous.order}),null);
const resized=G.assemblyGroups({...G.paintingSize,plan:{assembly_groups:[{id:'tree',grid_cols:24,grid_rows:16,tiles:[25]}]}});
assert.deepEqual(resized[0].tiles.sort((a,b)=>a-b),[98,99,146,147]);
