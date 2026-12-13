// Type C: sculpt smaller, rounded voxel volumes. Adjacent voxels of equal
// color on the same depth run share one cuboid, so no interior faces are drawn.
import {blend,shade,mean,clamp,green,vivid,random} from './objects.js';
import {modelFor} from './models.js';

const cream=0xffefd8,ink=0x272230;
function palette(b){
  const pixels=b.detail.length?b.detail:b.points;
  const bins=Array.from({length:24*24},()=>[]);
  for(const p of pixels)bins[Math.floor(p.y*24)*24+Math.floor(p.x*24)].push(p.color);
  const sample=(x,y)=>bins[clamp(Math.floor(y*24),0,23)*24+clamp(Math.floor(x*24),0,23)];
  function band(lo,hi,base,filter=()=>true){
    return mean(pixels.filter(p=>p.y>=lo&&p.y<hi&&filter(p.color)).map(p=>p.color),base);
  }
  function paint(c,x,y,strength=.14){
    const colors=sample(x,y);
    return colors.length?blend(c,mean(colors,c),strength):c;
  }
  return {band,paint};
}

// Shape units are voxel counts. Each part stores its own pivot-relative
// geometry, so only joint transforms have to be evaluated during playback.
function sculpture(b,resolution){
  const {paint,band}=palette(b),u=1/resolution,rng=random(b.id+731);
  const parts=new Map();
  const add=(name,x,y,z,w,h,d,c)=>{
    if(!parts.has(name))parts.set(name,[]);
    parts.get(name).push([x*u,y*u,z*u,w*u,h*u,d*u,c]);
  };
  function oval(name,x,y,z,w,h,d,c,round=2,tint=.13){
    for(let i=0;i<w;i++)for(let j=0;j<h;j++){
      const px=i+.5-w*.5,py=j+.5-h*.5;
      const inside=1-Math.abs(px*2/w)**round-Math.abs(py*2/h)**round;
      if(inside<=0)continue;
      const span=Math.max(1,Math.round(d*Math.pow(inside,1/round)));
      const color=paint(c,.5+(x+px)*u/Math.max(.54,b.ratio),1-(y+py)*u,tint);
      add(name,x+px,y+py,z,1,1,span,shade(color,(rng()-.49)*.093+.077*py/h));
    }
  }
  function draw(box,name,x=0,y=0,z=0){
    const group=parts.get(name);
    if(group)for(const p of group)box(p[0]+x*u,p[1]+y*u,p[2]+z*u,p[3],p[4],p[5],p[6]);
  }
  return {add,oval,draw,band,paint};
}

function person(b){
  const {add,oval,draw,band}=sculpture(b,31);
  const hair=blend(band(0,.25,0x463326,c=>!green(c)&&(c>>16)<144),0x31212a,.36);
  const skin=blend(band(.14,.4,0xe8b482,c=>(c>>16)>(c&255)*1.27),0xffc38e,.72);
  const fabric=(lo,hi,fallback)=>band(lo,hi,band(lo,hi,fallback,c=>!green(c)),c=>vivid(c)&&!green(c));
  const shirt=shade(fabric(.36,.65,b.color),.08);
  const pants=blend(fabric(.65,.84,0x445779),0x263658,.26);
  const collar=shade(shirt,.46);
  const long=b.points.filter(p=>p.y>.29&&p.y<.48&&(p.x<.31||p.x>.69)&&(p.color>>16)<100).length>b.points.length*.025;
  oval('body',0,13.5,0,10,11,7,shirt,3.6,.33);
  oval('body',0,9,0,10,4,7,pants,3.7);
  oval('body',0,18,0,5,3,5,skin);
  add('body',0,17,3.36,4,1,1,collar);
  add('body',1.8,14,3.36,2,2,1,shade(shirt,.31));
  oval('head',0,24,.15,13,12,12,skin,3.1,.06);
  oval('head',0,26.5,-2,14,10,10,hair,2.87);
  oval('head',0,28.5,-.2,15,6,12,hair,3.21);
  for(let i=-6;i<=6;i++){
    const n=1+Math.round(1+Math.sin(i*1.4));
    add('head',i,28-n*.5,5.6-Math.abs(i)*.18,1,n,2,shade(hair,i%2 ? .06:-.13));
  }
  if(long)oval('head',0,21,-4.3,14,11,5,hair,3.6);
  else oval('head',-1,31,-1.3,6,2,5,shade(hair,.07));
  for(const s of [-1,1]){
    oval('head',s*6.1,25,-.4,2,6,8,hair,2.6);
    add('head',s*6.5,22.4,.7,1.7,2.3,2,skin);
    add('head',s*2.55,23.1,6.03,1.47,2.2,1.05,ink);
    add('head',s*2.55-.23,23.66,6.64,.63,.63,.33,cream);
    add('head',s*4.33,21.6,5.14,1.56,.91,.85,0xe68c74);
    oval('arm'+s,5.58*s,15,0,4,5,5,shade(shirt,-.06));
    oval('arm'+s,5.88*s,11.97,.43,3,5,4,skin);
    oval('leg'+s,2.5*s,7.21,0,4,5,5,pants,3.4);
    oval('leg'+s,2.5*s,4,0,3,5,4,skin);
    add('leg'+s,2.5*s,2.7,0,3.27,1.43,4.2,cream);
    oval('leg'+s,2.5*s,1.44,.85,4,3,6,shade(pants,-.45),3.72);
    add('leg'+s,2.5*s,.35,.85,4,.69,6,cream);
  }
  add('head',0,20.86,5.64,1.94,.57,.77,0xb45648);
  return (box,t,stride=1)=>{
    const beat=Math.sin(t),bob=.55*Math.abs(beat)*stride;
    draw(box,'body',0,bob);
    draw(box,'head',.27*Math.sin(t/2),bob,.28);
    for(const s of [-1,1]){
      const step=beat*s*stride;
      draw(box,'arm'+s,0,bob+.29*Math.abs(step),-step*2.25);
      draw(box,'leg'+s,0,Math.max(0,s*Math.cos(t))*1.4*stride,step*2.77);
    }
  };
}

function animal(b){
  const {add,oval,draw,band}=sculpture(b,26);
  const cat=b.model==='cat';
  const fur=band(.05,.84,b.color,c=>!green(c)),light=blend(fur,cream,.68),ear=shade(fur,-.26);
  oval('body',0,10.8,-1.8,13,12,22,fur);
  oval('body',0,10,6.18,10,10,6,light);
  oval('head',0,18.7,7.97,15,14,14,fur,2.74,.17);
  oval('head',0,16.6,14.57,9,6,6,light);
  add('head',0,17.91,17.3,3.25,2.02,1.2,ink);
  if(!cat)add('head',0,13.8,16.1,2.41,2.01,1.28,0xf27a7a);
  for(const s of [-1,1]){
    if(cat){
      for(let n=0;n<6;n++)add('head',s*(4.86+n*.37),24+n,7.85,6-n,1,4,ear);
      add('head',s*5.51,25.2,10,2.4,2.42,1,0xde8f8a);
    }else{
      oval('head',s*6.85,20.36,6.78,5,10,8,ear);
      oval('head',s*7.13,18.21,7.31,5,6,6,shade(ear,.04));
    }
    add('head',s*3.61,20.2,14.45,1.95,2.37,1.23,ink);
    add('head',s*3.53-.32,20.74,15.14,.68,.68,.24,cream);
    for(const v of [-1,1]){
      const name='paw'+s+v;
      oval(name,s*3.96,5.75,v*6.39-1.77,4,8,5,fur,3);
      oval(name,s*3.96,1.97,v*6.39-.82,5,4,6,light,3);
    }
  }
  return (box,t,stride=1)=>{
    const step=Math.sin(t)*stride,up=Math.abs(step)*.92;
    draw(box,'body',0,up);
    draw(box,'head',0,up+(b.action==='sniff'?1.65*Math.cos(t*.52)-1.57:.56*Math.sin(t*.85)));
    for(const s of [-1,1])for(const v of [-1,1]){
      draw(box,'paw'+s+v,0,Math.max(0,s*v*Math.cos(t))*stride*1.49,2.56*step*s*v);
    }
    for(let i=0;i<8;i++)box(Math.sin(t*1.14-i*.15)*i*.027,.456+i*.045+up/26,-.47-i*.029,.109,.093,.101,i>5?light:fur);
  };
}

function bird(b){
  const {oval,add,draw,band}=sculpture(b,26);
  const duck=b.model==='duck';
  const plumage=duck?blend(band(0,.46,0x23634c,green),0x14543b,.44):blend(b.color,0xfffcf5,.75);
  const back=duck?blend(band(.46,.85,b.color),0x745238,.48):shade(plumage,-.08);
  oval('body',0,5,0,12,9,18,back);
  oval('body',0,4,2,10,7,15,duck?0xb49476:cream);
  oval('body',0,8,5.4,7,7,6,cream);
  oval('head',0,12,6.7,8,8,8,plumage,2.3,.04);
  oval('head',0,10.67,11.2,5,2,5,0xffae20,3.1);
  for(const s of [-1,1]){
    add('head',s*3.49,12.74,8.95,1.06,1.43,1.3,ink);
    if(duck){
      oval('body',s*5,6,-1,4,6,14,0x896449);
      add('body',s*6.81,6,-2.88,.86,1.7,6.34,0x364e97);
      add('body',s*6.72,7.1,-2.66,.84,.76,6.66,cream);
    }
  }
  for(let i=0;i<4;i++)add('body',0,6+i*.67,-8-i,8-i,1.3,2,shade(back,-i*.1));
  return (box,t)=>{
    draw(box,'body');draw(box,'head',0,.39*Math.sin(t*3),0);
    if(!duck)for(const s of [-1,1]){
      let y=.276,x=.16;
      const beat=b.action==='glide' ? .46+.54*Math.cos(t*1.1):1;
      for(let k=0;k<16;k++){
        const a=.16+beat*.82*Math.sin(t*5.45-k*.083)-.016*k;
        x+=Math.cos(a)*.054;y+=Math.sin(a)*.054;
        box(s*x,y,.025-k*.014,.076,.079,.381-.015*k,k<12?plumage:shade(back,-.31));
        if(k<12)box(s*x,y-.024,-.178-.011*k,.071,.048,k%2 ? .15:.106,shade(back,-.12));
      }
    }
  };
}

function paperBoat(b){
  const {add,draw,band,paint}=sculpture(b,32);
  const red=band(.32,.91,b.color,c=>(c>>16)>(c&255)*1.24);
  for(let i=-16;i<=16;i++){
    const u=Math.abs(i)/16;
    const top=6+Math.floor(7*u*u),base=Math.max(0,Math.round((u-.52)*23));
    const c=paint(red,.5+i/33,.51,.21);
    for(let j=base;j<=top;j++){
      const z=(2+j*.42)*(1-u**3);
      for(const s of [-1,1])add('boat',i,j+.5,s*z,1,1,1.38,shade(c,j===top ? .25:.15*j/top-.13));
    }
    add('boat',i,base+.48,0,1,1,Math.max(1,2*(2+base*.42)*(1-u**3)),shade(red,-.28));
    if(Math.abs(i)<11){
      for(let n=1;n<15-Math.abs(i);n++){
        add('boat',i,n,0,1,1,Math.max(1,4-.21*n),shade(red,i<0 ? .42:.18));
      }
    }
  }
  return box=>draw(box,'boat');
}

function flower(b){
  const {add,oval,draw,band}=sculpture(b,24);
  const petals=band(.1,.85,0xffad98,c=>(c>>16)>(c>>8&255)*1.12);
  add('flower',0,3,0,1,6,1,0x62904d);
  for(let i=0;i<8;i++){
    const a=i*Math.PI/4;
    oval('flower',4*Math.cos(a),7+i%2,4*Math.sin(a),5,4,5,shade(petals,(i%3)*.11));
  }
  oval('flower',0,8.93,0,5,3,5,0xffbe38);
  return box=>draw(box,'flower');
}

export function fineModel(b){
  if(b.model==='person')return person(b);
  if(['dog','cat','bear','animal','sheep'].includes(b.model))return animal(b);
  if(['bird','duck'].includes(b.model))return bird(b);
  if(b.model==='boat')return paperBoat(b);
  if(b.kind==='flower')return flower(b);
  if(b.model==='ball'){
    const {oval,draw}=sculpture(b,18);
    oval('ball',0,9,0,18,18,18,b.color,2,.52);
    return box=>draw(box,'ball');
  }
  // Thin components keep their joints. Subdivide across their largest faces
  // and pull the extra shades from the original pixels inside this object.
  const coarse=modelFor(b,true),{paint}=palette(b);
  return (box,t,stride)=>coarse((x,y,z,w,h,d,c,light)=>{
    const nx=clamp(Math.ceil(w*19),1,10),ny=clamp(Math.ceil(h*19),1,10);
    for(let i=0;i<nx;i++)for(let j=0;j<ny;j++){
      const a=x+w*((i+.5)/nx-.5),v=y+h*((j+.5)/ny-.5);
      box(a,v,z,w/nx,h/ny,d,paint(c,.5+a,1-v,.36),light);
    }
  },t,stride);
}
