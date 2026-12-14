import assert from 'node:assert/strict';
import {agentScene} from '../static/voxel/agent.js';
const tiles=Array.from({length:32*24},(_,i)=>[i%32+.5,Math.floor(i/32)+.5,i%32<16?0:-.28,0x453352,i%32<16?'g':'w']);
const body={id:'boat',x:17,y:-.28,z:5,height:1,lift:0,yaw:0,blocks:[[0,5,0,8,10,10,0x123456,'body']],
  move:{action:'float',period:5,delay:0,dx:-4,dz:1,target:''}};
const scene=agentScene({tiles,sky:0x99aaee,bodies:[body]});
assert.ok(scene.fixed.every(Number.isFinite));
for(let i=0;i<100;i++){
  const [positions,rain]=scene.animate(i*.1,'rain');
  assert.ok(positions.every(Number.isFinite)&&rain.every(Number.isFinite));
  assert.ok(positions.at(-12)>=0,'boat must remain on water');
}
assert.notDeepEqual(scene.rest,scene.animate(1,'sun')[0]);
console.log('Agent island animation and shoreline passed.');
const cycle={...body,id:'cycle',x:4,z:5,lift:0,y:0,move:{...body.move,action:'glide',dx:3,dz:0}};
const rider={...cycle,id:'rider',lift:1.25,y:1.25};
const ride=agentScene({tiles,sky:0x99aaee,bodies:[cycle,rider]});
for(let i=0;i<100;i++){
  const [frame]=ride.animate(i*.1,'sun');
  assert.equal(frame.at(-23),ride.rest.at(-23));
  assert.equal(frame.at(-11),ride.rest.at(-11));
  assert.equal(frame.at(-24),frame.at(-12));
}
