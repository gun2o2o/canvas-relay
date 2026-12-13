import assert from 'node:assert/strict';
import {unpack} from '../static/voxel/painting.js';
import {makeScene} from '../static/voxel/scene.js';

const width=36,height=24;
function plan(paint){
  const cells=Buffer.alloc(width*height*6);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    cells.set(paint(x,y),6*(y*width+x));
  }
  return unpack({width,height,labels:['surface','water','bird','animal'],cells:cells.toString('base64')});
}
const land=(x,y)=>[20,70,120,255,y*10,0];
const scene=makeScene(plan(land));
assert.equal(scene.fixed.length,width*height*12);
assert.equal(scene.rest.length,0);
assert.deepEqual(scene.motions,[]);
assert.ok(scene.fixed.every(Number.isFinite));
assert.notDeepEqual(scene.fixed,makeScene(plan(()=>[20,70,120,255,0,0])).fixed);
assert.throws(()=>makeScene(plan(()=>[0,0,0,0,0,0])),/보이는/);

// The moving solid uses only the detected pixels, and does not leave an
// identical stationary subject on the filled-in background.
const bird=(x,y)=>x>=11&&x<20&&y>=3&&y<8;
const lake=makeScene(plan((x,y)=>bird(x,y)?[255,20,35,255,130,2]:
  y>=15?[25,100,190,255,200,1]:land(x,y)));
assert.deepEqual(lake.motions,['물결','새']);
assert.ok(lake.fixed.filter((_,i)=>i%12===8).every(r=>r<.5));
assert.equal(lake.rest.filter((r,i)=>i%12===8&&r===1).length,45);
const [moving,rain]=lake.animate(.25,'rain');
assert.ok(rain.length>0);
const frame=moving.slice();
assert.deepEqual(lake.animate(.25,'sun')[0],frame);
assert.equal(lake.animate(.25,'sun')[1].length,0);
const next=lake.animate(1,'sun')[0];
assert.ok(next.every(Number.isFinite));
assert.notEqual(frame.at(-12),next.at(-12));
assert.notEqual(frame.at(-10),next.at(-10));
assert.notEqual(frame[1],next[1]);

// An isolated drawing has neither a sky rectangle nor a landscape underneath it.
const art=makeScene(plan((x,y)=>bird(x,y)?[125,202,0,255,128,3]:[0,0,0,0,0,0]));
assert.equal(art.fixed.length,0);
assert.equal(art.rest.length,45*12);
assert.deepEqual(art.motions,['동물']);
console.log('Voxel projection, transparency, inpainting and object motion passed.');

// A must retain its merged diary subject. B must use each detected person,
// including the supplemental foreground pass, without changing the A data.
const {interpret}=await import('../static/voxel/objects.js');
const {makeDiorama}=await import('../static/voxel/diorama.js');
const {modelFor}=await import('../static/voxel/models.js');
const people=plan((x,y)=>x>=6&&x<13&&y>=5&&y<20?[55,88,221,255,124,3]:land(x,y));
people.labels=['ground','water','bird','person','person','object'];
people.categories=[193,148,16,1,1,0];
const extra=Buffer.alloc(width*height);
for(let x=20;x<26;x++)for(let y=6;y<21;y++)extra[y*width+x]=4;
const split=unpack({...people,cells:Buffer.from(people.bytes).toString('base64'),extra:extra.toString('base64')});
for(let i=0;i<width*height;i++)if(split.instances[i*6+5]>=3)split.bytes[i*6+5]=5;
const before=makeScene(split);
const map=interpret(split);
assert.deepEqual(map.bodies.map(b=>b.model),['person','person']);
const solid=makeDiorama(split);
assert.deepEqual(before.rest,makeScene(split).rest);
assert.deepEqual(solid.rest,makeDiorama(split).rest);
assert.notDeepEqual(solid.rest,solid.animate(1,'sun')[0]);
assert.deepEqual(solid.animate(1,'night')[0],solid.animate(1,'sun')[0]);
assert.equal(solid.animate(0,'rain')[1].length%12,0);
assert.equal(solid.fixed.length%12,0);
for(let i=0;i<solid.fixed.length;i+=12)assert.ok(solid.fixed[i+1]<1,'no standing image or sky wall');

for(const model of ['person','cat','dog','bird','duck','ball','boat','car','kite','structure','object']){
  const boxes=[];
  const kind=({cat:'animal',dog:'animal',car:'vehicle'})[model]||model;
  const draw=modelFor({...map.bodies[0],kind,model});
  draw((...box)=>boxes.push(box),.75);
  for(const box of boxes){
    assert.ok(box.every(Number.isFinite),model);
    assert.ok(box.slice(3,6).every(size=>size>0),model);
  }
  const span=[0,1,2].map(axis=>Math.max(...boxes.map(b=>b[axis]+b[axis+3]/2))-
    Math.min(...boxes.map(b=>b[axis]-b[axis+3]/2)));
  assert.ok(Math.min(...span)>.13,model+' must have real volume on all three axes');
}
assert.throws(()=>makeDiorama(plan(()=>[0,0,0,0,0,0])),/보이는/);
console.log('A/B instance separation, determinism, 3D solids and animation passed.');

const {planMotion,pose,motionSummary}=await import('../static/voxel/motion.js');
const {fineModel}=await import('../static/voxel/fine.js');
const enhanced={...split,actors:[
  {id:3,kind:'person',action:'run'},{id:4,kind:'person',action:'walk'}
]};
const coarse=makeDiorama(enhanced),fine=makeDiorama(enhanced,true);
assert.deepEqual(coarse.motions,fine.motions);
assert.ok(fine.motions.includes('사람 달리기')&&fine.motions.includes('사람 걷기'));
assert.ok(fine.fixed.length>coarse.fixed.length*2);
assert.ok(fine.rest.length>coarse.rest.length*5);
assert.deepEqual(before.rest,makeScene(enhanced).rest);
assert.deepEqual(fine.rest,makeDiorama(enhanced,true).rest);
assert.equal(motionSummary(enhanced).actions,'사람 달리기 · 사람 걷기');
const colored={...enhanced,fine:new Uint8Array(width*height*9*4).fill(255)};
const details=interpret(colored).bodies[0];
assert.equal(details.detail.length,9*details.points.length);
assert.notDeepEqual(fine.rest,makeDiorama(colored,true).rest);
for(const model of ['person','bird','duck','dog','boat','flower','ball','object']){
  const draw=fineModel({...details,kind:model,model});
  const boxes=[];
  draw((...b)=>boxes.push(b),1.2,1);
  assert.ok(boxes.length>30,model);
  for(const box of boxes){
    assert.ok(box.slice(0,7).every(Number.isFinite),model);
    assert.ok(box[7]===undefined||Number.isFinite(box[7]),model); // optional emission
    assert.ok(box.slice(3,6).every(v=>v>0),model);
  }
}
// A constrained shoreline. Actors must translate across the world, stay on
// their surface, avoid the tree and keep their original trajectories on replay.
const shore={width:16,length:12,trunks:[{x:-2,z:1,radius:.48}],
  cell:(x,z)=>Math.abs(x)<8&&Math.abs(z)<6?{wet:x>0,top:0}:null};
const body=(model,x,z,action)=>({b:{kind:model,model,action},size:1.42,phase:.13,angle:.5,
  home:{x,y:model==='bird'?5:0,z},swim:model==='duck',air:model==='bird'});
const cast=()=>[body('person',-3,0,'run'),body('person',-4,.5,'walk'),body('duck',3,2,'float'),body('bird',-2,-3,'glide')];
const group=cast(),repeated=cast();
planMotion(group,shore);planMotion(repeated,shore);
assert.deepEqual(group,repeated);
for(const actor of group){
  assert.ok(actor.route?.length>2);
  const start=pose(actor,0),end=pose(actor,1.5);
  assert.ok(Math.hypot(start.x-end.x,start.z-end.z)>.4);
  for(let i=0;i<320;i++){
    const sample=pose(actor,i/10);
    assert.ok(Object.values(sample).every(Number.isFinite));
    if(!actor.air){
      assert.equal(shore.cell(sample.x,sample.z).wet,actor.swim);
      assert.ok(Math.hypot(sample.x+2,sample.z-1)>.48);
    }
  }
}
const stuck=body('person',-1,0,'walk');
planMotion([stuck],{...shore,cell:()=>null});
assert.equal(pose(stuck,1).stride,0);
assert.notEqual(pose(stuck,1).yaw,pose(stuck,2).yaw);
console.log('C detail, motion decisions, terrain-safe paths and fallback passed.');
