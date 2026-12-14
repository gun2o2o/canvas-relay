import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {directBody,emotionMap,makeDiorama} from '../static/voxel/diorama.js';

const tags=vm.runInNewContext(readFileSync(new URL('../static/emotions.js',import.meta.url),'utf8')+';sentenceCues',{URLSearchParams,location:{search:''},document:{addEventListener(){}}});
const rows=tags('선물을 받고 기뻤어. 화가 났어! 슬퍼서 울었어. 친구와 신나게 달렸어.');
assert.deepEqual(Array.from(rows,x=>x.mood),['희','로','애','락']);
assert.equal(rows[2].action,'cry');
assert.equal(rows[3].action,'run');
assert.ok(rows[3].tags.includes('친구'));
const bird={kind:'bird',model:'bird',action:'fly'};
directBody(bird,rows);
assert.equal(bird.action,'fly');
const bytes=new Uint8Array(24*16*6);
for(let y=0;y<16;y++)for(let x=0;x<24;x++){
  const person=x>8&&x<14&&y>3&&y<13;
  bytes.set(person?[222,121,50,255,150,1]:[95,165,93,255,120,0],(y*24+x)*6);
}
const plan={width:24,height:16,bytes,labels:['ground','person'],actors:[{id:1,kind:'person',action:'walk'}]};
const world={mood:3,parts:['jump','run'].map(action=>({plan,cues:[{actor:'person',action}]}))};
const map=emotionMap(world);
assert.equal(map.bodies.length,2);
assert.equal(map.bodies[0].gesture,'jump');
assert.equal(map.bodies[1].action,'run');
assert.ok(map.bodies[0].x<map.bodies[1].x);
for(const action of ['wave','dance','cry','rest','kick','swim','jump']){
  world.parts[0].cues[0].action=action;
  const scene=makeDiorama(world);
  for(const time of [0,.4,1.6])assert.ok(scene.animate(time,'sun')[0].every(Number.isFinite));
}
console.log('Four moods, tags, per-source direction and joined animation passed.');
