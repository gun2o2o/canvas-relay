import {clamp,blend,green,mean,random,shade} from './objects.js';
import {blossom} from './models.js';

// A low, freestanding tile with a closed bottom. The image's ground plane is
// sampled from above. Sky is atmosphere, never a vertical strip of cubes.
export function terrain(map,fine=false){
  const {w,h,isolated,at,samples,coverage,horizon}=map;
  const rng=random(map.seed);
  const nx=isolated?22:34,nz=isolated?18:clamp(Math.round(32*Math.sqrt(h/w)),24,33);
  const tile=isolated ? .47:.45,width=nx*tile,length=nz*tile;
  const pixel=(x,z)=>at(x/width+.5,horizon+(z/length+.5)*(1-horizon));
  // Split visible surfaces only. Do not consume extra placement randomness:
  // wet cells, tree positions and walking routes must agree between B and C.
  const offsets=fine?[-tile/4,tile/4]:[0],step=tile/offsets.length;
  const detail=random(map.seed^0x3172);
  function surface(x,z,base,wet){
    if(!fine)return base;
    const u=x/width+.5,v=horizon+(z/length+.5)*(1-horizon);
    const p=at(u,v);
    const matched=p.solid&&(wet?p.kind==='water':p.kind==='ground'||p.kind==='tree'&&green(p.color));
    return shade(matched?blend(base,map.source(u,v),wet ? .36:.31):base,detail()*.079-.04);
  }
  const land=[...(samples.ground||[]),...(samples.tree||[]),...(samples.flower||[])].filter(green);
  const naturalGrass=blend(0x78ac4c,mean(land,0x89ba56),.41);
  const grass=map.mood===undefined?naturalGrass:blend(naturalGrass,[0xb3d769,0xe88757,0x789ec7,0x52ce9b][map.mood],.42);
  const pool=blend(0x329eb7,mean(samples.water||[],0x439dae),.34);
  const sky=mean(samples.sky||[],0x90c4d8),sunset=(sky>>16)>(sky&255)+12;
  const woods=blend(0x428446,mean((samples.tree||[]).filter(green),grass),.48);
  const blooms=(samples.flower||[]).filter(c=>(c>>16)>(c>>8&255)*1.21&&(c>>16)>163);
  const cx=x=>Math.floor(x/tile+nx/2),cz=z=>Math.floor(z/tile+nz/2);
  const grid=[],occupied=[],trunks=[],fixed=[],water=[],plants=[];
  const box=(x,y,z,a,b,c,color,light=.04,turn=0)=>{
    fixed.push(x,y,z,a,b,c,Math.cos(turn),Math.sin(turn),(color>>16)/255,(color>>8&255)/255,(color&255)/255,light);
  };
  function isWater(x,z){
    const p=pixel(x,z);
    if(p.kind==='water')return !(green(p.color)&&z>length*.18);
    if(p.kind==='boat')return true;
    // Estimate the water hidden by a duck, boat or water lily. This mask
    // follows the ground, independent of where the model swims later.
    if(!['bird','flower','surface','object'].includes(p.kind))return false;
    let shores=0;
    for(const [dx,dz] of [[0,1],[0,-1],[1,0],[-1,0]]){
      for(let step=1;step<10;step++){
        const q=pixel(x+dx*step*tile,z+dz*step*tile);
        if(q.kind==='water'){shores++;break;}
        if(q.kind==='tree'||q.kind==='ground')break;
      }
    }
    return shores>=3;
  }
  for(let k=0;k<nz;k++)for(let j=0;j<nx;j++){
    const x=(j+.5-nx/2)*tile,z=(k+.5-nz/2)*tile;
    const p=pixel(x,z),edge=Math.min(j,nx-1-j)+Math.min(k,nz-1-k);
    let votes=0;
    for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){
      if(isWater(x+dx*tile,z+dz*tile))votes++;
    }
    const wet=(map.pond&&((x/width+.23)**2+(z/length-.16)**2<.051))||!isolated&&k>1&&coverage('water')>.012&&votes>=4;
    const path=!isolated&&!wet&&p.kind==='ground'&&!green(p.color)&&(p.color>>16)>(p.color&255)*1.18;
    const high=k<3&&!wet&&p.kind==='tree'&&!isolated;
    grid.push({j,k,x,z,p,wet,path,edge,top:wet?-.17:high ? .22:0});
  }
  function cell(x,z){
    const j=cx(x),k=cz(z);
    if(j<0||k<0||j>=nx||k>=nz)return null;
    const v=grid[k*nx+j];
    return v.edge<2?null:v;
  }
  const neighbors=v=>[[1,0],[-1,0],[0,1],[0,-1]].map(([u,d])=>cell(v.x+u*tile,v.z+d*tile)).filter(Boolean);
  // Close pinholes from small occluders, keeping actual islands and banks.
  const pinholes=grid.filter(v=>v.edge>=2&&!v.wet&&v.k>1&&neighbors(v).filter(n=>n.wet).length>=3);
  for(const v of pinholes){v.wet=true;v.top=-.17;}
  for(const v of grid){
    if(v.edge<2)continue;
    const {x,z,wet,top,k,j,path}=v;
    const rim=j===0||k===0||j===nx-1||k===nz-1||v.edge<=2;
    if(rim){
      box(x,-.873,z,tile,.352,tile,shade(0x774835,rng()*.17-.12));
      box(x,-.526,z,tile,.355,tile,shade(0xa26743,rng()*.17-.12));
    }
    const around=neighbors(v);
    v.bank=!wet&&around.some(c=>c.wet);
    if(wet){
      const shallow=around.some(c=>!c.wet);
      const sparkle=sunset&&Math.abs(x-width*.08)<.94+rng()*.82;
      const color=blend(pool,shallow?0x8ee5bf:sparkle?0xffce80:0x197494,shallow ? .52:sparkle ? .39:.17);
      box(x,-.306,z,tile,.121,tile,shade(color,-.15));
      const base=shade(color,rng()*.09-.04);
      for(const a of offsets)for(const b of offsets){
        water.push({x:x+a,z:z+b,tile:step,color:surface(x+a,z+b,base,true),sparkle});
      }
    }else{
      const color=path?0xd3a467:v.bank?blend(grass,0xe2c076,.46):grass;
      const patch=Math.sin(j*.36+k*.27)*.044+Math.cos(k*.51)*.031;
      const base=shade(color,patch+rng()*.065-.028);
      for(const a of offsets)for(const b of offsets){
        box(x+a,(top-.36)/2,z+b,step,top+.36,step,surface(x+a,z+b,base,false));
      }
    }
  }
  box(0,-.697,0,width-4*tile,.699,length-2*tile,0x75503b);
  box(0,-.697,0,width-2*tile,.699,length-4*tile,0x75503b);

  // Position by foot, perspective depth, then nearest suitable unoccupied
  // footing. A boat needs water, a person or a tree needs dry ground.
  function place(x,z,radius,swim=false){
    const waterOnly=swim&&water.length;
    const bank=waterOnly?grid.filter(v=>!v.wet&&v.bank):[];
    let best=null,cost=Infinity;
    for(const v of grid){
      if(v.edge<2||v.wet!==Boolean(waterOnly))continue;
      const margin=Math.min(width/2-Math.abs(v.x),length/2-Math.abs(v.z));
      const distance=(x-v.x)**2+(z-v.z)**2;
      if(distance>=cost)continue;
      const collision=occupied.reduce((n,o)=>n+Math.max(0,o.radius+radius-Math.hypot(v.x-o.x,v.z-o.z))**2,0);
      const shallows=bank.reduce((n,o)=>Math.max(n,radius+.56-Math.hypot(v.x-o.x,v.z-o.z)),0);
      const d=distance+shallows**2*14+collision*20+Math.max(0,radius-margin)**2*10;
      if(d<cost){cost=d;best=v;}
    }
    best=best||cell(0,0);
    occupied.push({x:best.x,z:best.z,radius});
    return best;
  }
  function clear(v,r){return occupied.every(o=>Math.hypot(o.x-v.x,o.z-v.z)>o.radius+r);}
  function tree(v,size,autumn){
    const s=size/4,{x,z,top:y}=v;
    const c=autumn?blend(0xe49b32,0xaf5732,rng()*.6):shade(woods,rng()*.22-.09);
    const leaf=(dx,dy,dz,w,h,d,color)=>{
      const a=fine?Math.ceil(w/.228):1,b=fine?Math.ceil(h/.228):1;
      for(let i=0;i<a;i++)for(let j=0;j<b;j++){
        const u=(i+.5)/a-.5,v=(j+.5)/b-.5;
        const span=1-Math.abs(u*2)**3-Math.abs(v*2)**3;
        if(span<=0)continue;
        const depth=Math.max(1,Math.round(d*Math.cbrt(span)/.21))*.21;
        const tint=fine?shade(color,v*.23+detail()*.17-.085):color;
        plants.push({x:x+(dx+u*w)*s,y:y+(dy+v*h)*s,z:z+dz*s,
          w:w*s/a,h:h*s/b,d:(fine?depth:d)*s,color:tint,phase:x+z*.6});
      }
    };
    trunks.push({x,z,radius:.95*s});
    const wood=0x7b482c;
    box(x,y+1.17*s,z,.53*s,2.4*s,.53*s,wood);
    box(x,y+.202*s,z,.75*s,.41*s,.75*s,shade(wood,-.25));
    for(const dir of [-1,1]){
      box(x+dir*.428*s,y+1.546*s,z,.484*s,.317*s,.351*s,shade(wood,.05));
      box(x+dir*.597*s,y+1.835*s,z,.286*s,.537*s,.366*s,wood);
      box(x,y+.103*s,z+dir*.434*s,.338*s,.209*s,.413*s,wood);
    }
    if(rng()<.39){
      for(let k=0;k<4;k++){
        const span=2.53-k*.51;
        leaf(0,1.951+k*.565,0,span,.71,span,shade(c,k*.075-.18));
        leaf(.09,2.341+k*.565,-.047,span*.67,.198,span*.75,shade(c,k*.074-.051));
      }
      return;
    }
    leaf(0,2.573,0,2.17,1.55,2.08,c);
    leaf(.042,3.475,-.042,1.69,.727,1.557,shade(c,.16));
    leaf(-.17,3.947,-.04,1.04,.314,1.083,shade(c,.24));
    for(let i=0;i<4;i++){
      const angle=i*Math.PI/2;
      leaf(Math.cos(angle)*1.025,2.431+rng()*.53,Math.sin(angle)*1.04,
        .86+rng()*.45,.908+rng()*.499,.872+rng()*.36,shade(c,rng()*.3-.135));
    }
    for(let n=0;n<5;n++){
      const dir=n%2?1:-1;
      leaf(dir*(.867+rng()*.143),3.102+rng()*.354,(rng()-.5)*1.678,.338,.328,.336,shade(c,.24));
    }
  }
  function decorate(){
    if(!isolated&&coverage('mountain')>.006){
      const stone=blend(0x54756b,mean(samples.mountain),.49);
      for(let n=0;n<6;n++){
        const u=(n+.5)/6;
        let amount=0;
        for(let y=0;y<h*.8;y++)if(at(u,y/h).kind==='mountain')amount++;
        if(amount<2)continue;
        const height=clamp(amount/h*21,.77,2.45),x=(u-.5)*(width-1);
        if(!clear({x,z:-length*.429},1.07))continue;
        trunks.push({x,z:-length*.424,radius:1.17});
        for(let k=0;k<5;k++){
          const span=1-k*.148;
          box(x+.102*k*(n%2?1:-1),height*(k+.5)/5,-length*.424,2.748*span,height/5+.018,1.81*span,shade(stone,k*.045-.124));
          if(k<3)box(x+.74,height*(k+.5)/5,-length*.424+.29,1.15*span,height/5+.02,1.448*span,shade(stone,k*.058-.101));
        }
      }
    }
    if(!isolated&&coverage('tree')>.003){
      // Derive crown position, height and season for each projected grove.
      let right=-Infinity;
      for(let n=0;n<11;n++){
        const u=(n+.5)/11;
        let top=1,greenery=0,warm=0;
        for(let y=0;y<h*Math.min(.86,horizon+.2);y++){
          const p=at(u,y/h);
          if(p.kind!=='tree')continue;
          top=Math.min(top,y/h);greenery++;
          if((p.color>>16)>(p.color>>8&255)*1.26)warm++;
        }
        if(greenery<3)continue;
        const size=clamp(1.09+(horizon-top)*5.78+rng()*1.14,1.51,4.96);
        const x=(u-.5)*width;
        if(x-size*.326<right)continue;
        const v=place(x,(-.399+rng()*.139)*length,size*.283);
        if(v.k<nz*.48){
          tree(v,size,warm>greenery*.47);
          right=v.x+size*.339;
        }
      }
    }
    for(const v of grid){
      if(v.edge<2||v.wet||v.path||!clear(v,.18))continue;
      const {x,z,top:y,p}=v,noise=rng();
      if(v.bank&&noise<.19){
        const n=.139+rng()*.191;
        box(x,y+n*.292,z,n*1.45,n*.61,n,shade(0x91968c,rng()*.22-.14));
      }else if(v.bank&&noise<.35){
        for(let j=-1;j<=1;j++){
          const height=.21+rng()*.47;
          box(x+j*.094,y+height/2,z,.054,height,.064,shade(0x719039,rng()*.21));
        }
      }else if(noise<(p.kind==='flower' ? .174:.028)&&!isolated){
        const color=blooms.length?blooms[Math.floor(rng()*blooms.length)]:rng()<.5?0xffca44:0xfffbda;
        const scale=.57+rng()*.36;
        blossom((a,b,c,d,e,f,col)=>box(x+a*scale,y+b*scale,z+c*scale,d*scale,e*scale,f*scale,col),color);
      }else if(noise<.16){
        box(x,y+.059,z,.068,.118,.101,shade(grass,-.24));
        box(x+.096,y+.103,z-.061,.072,.206,.074,shade(grass,.23));
      }
    }
  }
  return {width,length,tile,water,plants,trunks,fixed,place,decorate,cell,sky};
}
