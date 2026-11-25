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
for(const [cols,rows] of [[2,2],[3,3],...G.presets]){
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
console.log('Puzzle geometry: matching edges, legacy layouts, 384 pieces, fragment coverage and saved-game isolation passed.');

const adaptive=G.fragments([{id:'cutout',image:'/a',fragment_layout:{cols:8,rows:4,indices:[0,1,9,17,25]}}]);
assert.equal(adaptive.length,5);assert.equal(adaptive[0].fragmentCols,8);assert.equal(adaptive[0].fragmentRows,4);
const groups=G.assemblyGroups({cols:12,rows:8,plan:{assembly_groups:[{id:'boat',label:'배',tiles:[40,40,41,52]},{id:'flower',label:'꽃',tiles:[41,60,61,-1,96]}]}});
assert.deepEqual(groups.map(g=>g.id),['boat','flower','background']);
assert.equal(groups.flatMap(g=>g.tiles).length,96);assert.equal(new Set(groups.flatMap(g=>g.tiles)).size,96);
assert.equal(G.layout({}).count,384);

// Historical 96-cell regions expand into four children per cell, preserving placement.
const oldPlan={assembly_groups:[{id:'boat',label:'배',tiles:[40,41,52]},{id:'flower',label:'꽃',tiles:[60,61]}]};
const expanded=G.assemblyGroups({cols:24,rows:16,plan:oldPlan});
assert.equal(expanded[0].tiles.length,12);assert.equal(expanded[1].tiles.length,8);
assert.deepEqual([...expanded[0].tiles].sort((a,b)=>a-b),[152,153,154,155,176,177,178,179,200,201,224,225]);
assert.equal(expanded.flatMap(g=>g.tiles).length,384);assert.equal(new Set(expanded.flatMap(g=>g.tiles)).size,384);
const native=G.assemblyGroups({cols:24,rows:16,plan:{assembly_groups:[{id:'new',label:'새 소재',grid_cols:24,grid_rows:16,tiles:[152,153,176,177]}]}});
assert.equal(native[0].tiles.length,4);assert.equal(native.flatMap(g=>g.tiles).length,384);
assert.notEqual(G.gameKey({id:'same',cols:24,rows:16}),G.gameKey({id:'same',cols:12,rows:8}));
