// Solid local-space models. Feet, keels and stems meet y=0, local +Z faces
// forward. Each model is parameterized by its own source colors and proportions.
import {blend,shade,clamp,mean,green,vivid} from './objects.js';

const dark=0x28202b,cream=0xffedcf,white=0xfff6df;

const cloth=c=>vivid(c)&&!green(c);

function person(b){
  const hair=shade(b.swatch(0,.21,0x513227),-.52);
  const skin=blend(b.swatch(.17,.38,0xe8b285,c=>(c>>16)>(c&255)*1.28),0xffbd87,.64);
  const fabric=b.swatch(.35,.7,b.swatch(.32,.7,b.color),cloth);
  const shirt=(fabric>>16)>(fabric&255)*1.64?blend(fabric,0xffbb32,.46):fabric;
  const pants=shade(b.swatch(.7,.92,0x506184),-.38);
  const long=b.ratio<.55,shoe=shade(pants,-.46);
  return (box,t,amount=1)=>{
    const step=Math.sin(t)*amount,bob=.014*Math.abs(step);
    const part=(x,y,z,w,h,d,c)=>box(x,y+bob,z,w,h,d,c);
    part(0,.467,0,.316,.34,.23,shirt);
    part(0,.339,0,.32,.064,.235,shade(shirt,-.2));
    part(0,.61,0,.16,.09,.19,skin);
    part(0,.79,.018,.432,.35,.405,skin);
    part(0,.96,-.01,.48,.124,.46,hair);
    part(0,1.026,-.014,.352,.04,.34,shade(hair,.08));
    part(0,.809,-.16,.466,long ? .36:.24,.161,hair);
    part(-.08,.902,.221,.251,.094,.052,hair);
    part(.148,.879,.216,.098,.143,.06,hair);
    part(-.06,.875,.231,.067,.053,.034,shade(hair,.09));
    if(long)part(0,.741,-.257,.197,.194,.088,hair);
    else part(.075,1.057,-.019,.129,.05,.097,hair);
    part(0,.683,.224,.064,.016,.014,0xb75a40);
    part(0,.567,.119,.097,.054,.015,cream);
    for(const s of [-1,1]){
      part(s*.214,.873,-.018,.052,.14,.35,hair);
      part(s*.227,.757,.014,.057,.082,.082,skin);
      part(s*.093,.771,.226,.045,.066,.026,dark);
      part(s*.139,.712,.224,.056,.028,.019,0xf28b6a);
      if((b.gesture==='wave'&&s===1)||b.gesture==='dance'||b.gesture==='jump'){
        const swing=.105*Math.sin(t);
        part(s*.228,.585,0,.102,.17,.14,shirt);
        part(s*(.31+swing*.45),.69,0,.093,.13,.1,skin);
        part(s*(.34+swing),.78,0,.096,.105,.11,skin);
      }else{
      part(s*.203,.517,-step*s*.039,.101,.17,.161,shade(shirt,-.07));
      part(s*.203,.398,-step*s*.083,.086,.109,.117,skin);
      }
      const kick=b.gesture==='kick'&&s===1?Math.max(0,Math.sin(t)):0;
      part(s*.086,.269,s*step*.026,.144,.146,.187,pants);
      const up=Math.max(0,Math.cos(t)*s)*amount*.048+kick*.10;
      box(s*.086,.151+up,s*step*.064+kick*.085,.115,.154,.14,skin);
      box(s*.086,.059+up,.025+s*step*.083+kick*.18,.136,.106,.206,shoe);
      box(s*.086,.014+up,.025+s*step*.083+kick*.18,.14,.028,.212,cream);
    }
  };
}

function animal(b){
  const cat=b.model==='cat',big=b.model==='elephant',tall=b.model==='horse'||b.model==='giraffe';
  const fur=b.swatch(.08,.83,b.color,c=>!green(c)),patch=shade(fur,-.23);
  const muzzle=blend(fur,cream,.53),ear=shade(fur,-.28);
  const neck=tall?(b.model==='giraffe' ? .64:.23):0;
  const markings=['cow','giraffe','zebra'].includes(b.model);
  return (box,t,amount=1)=>{
    const stride=Math.sin(t)*amount,bob=Math.abs(stride)*.025;
    const body=(x,y,z,w,h,d,c)=>box(x,y+bob,z,w,h,d,c);
    const dip=b.action==='sniff' ? .08*(Math.cos(t*.52)-1):.027*Math.sin(t*2);
    const head=(x,y,z,w,h,d,c)=>body(x,y+neck+dip,z,w,h,d,c);
    body(0,.399,-.053,.49,.379,.78,fur);
    body(0,.552,-.045,.37,.14,.65,shade(fur,.09));
    body(0,.395,.317,.274,.28,.102,muzzle);
    if(tall)body(0,.612+neck*.5,.25,.264,neck+.39,.245,fur);
    head(0,.707,.337,.53,.425,.483,fur);
    head(0,.919,.337,.409,.058,.376,shade(fur,.09));
    head(0,.632,.603,.291,.18,.165,muzzle);
    head(0,.694,.688,.132,.081,.047,dark);
    if(big){
      for(let i=0;i<5;i++)head(.054*Math.sin(t+i*.3),.58-i*.082,.688,.128,.091,.126,fur);
    }else if(!cat&&!tall)head(0,.53,.659,.098,.081,.06,0xf68181);
    for(const s of [-1,1]){
      head(s*.128,.773,.58,.062,.081,.028,dark);
      head(s*.128-.009,.791,.597,.021,.02,.009,white);
      if(cat||tall){
        head(s*.183,.964,.305,.126,.152,.14,ear);
        head(s*.206,1.057,.305,.069,.08,.13,ear);
        head(s*.183,.98,.38,.06,.083,.021,0xe49787);
      }else{
        head(s*(big ? .32:.26),.79,.315,big ? .25:.132,big ? .44:.269,.268,ear);
        head(s*.272,.686,.344,.124,.12,.187,patch);
      }
      for(const leg of [-1,1]){
        const step=stride*s*leg,lift=Math.max(0,Math.cos(t)*s*leg)*amount*.067;
        box(s*.152,.184+lift,leg*.253-.058+.04*step,.139,.262,.162,patch);
        box(s*.152,.062+lift,leg*.253-.028+.062*step,.153,.127,.196,muzzle);
      }
      if(markings)for(let n=0;n<3;n++)body(s*.246,.4+.044*(n%2),-.29+n*.21,.018,.197,.094,shade(patch,-.51));
    }
    for(let j=0;j<5;j++)body(Math.sin(t*1.5-j*.27)*.043*j,.468+j*.053,-.443-j*.045,.102,.124,.108,j===4?muzzle:fur);
  };
}

function bird(b){
  const duck=b.model==='duck',back=duck?blend(b.color,0x735040,.48):blend(b.color,white,.65);
  const plumage=duck?b.swatch(0,.39,back,green):shade(back,.25);
  const wing=shade(back,-.17);
  return (box,t)=>{
    box(0,.211,0,.435,.269,.59,back);
    box(0,.128,.045,.339,.159,.521,cream);
    box(0,.266,-.326,.28,.108,.212,wing);
    box(0,.319,-.418,.206,.082,.113,shade(wing,-.32));
    box(0,.337,.19,.21,.195,.188,white);
    box(0,.447,.249,.262,.245,.259,plumage);
    box(0,.565,.24,.207,.053,.203,shade(plumage,.13));
    box(0,.399,.413,.185,.075,.123,0xffab2c);
    for(const s of [-1,1]){
      box(s*.127,.479,.308,.027,.047,.043,0x291e22);
      if(duck){
        box(s*.204,.244,-.062,.091,.167,.423,wing);
        box(s*.212,.3,-.062,.079,.063,.292,cream);
        box(s*.239,.249,-.169,.041,.064,.168,0x395c80);
        box(s*.106,.04,-.042+s*Math.sin(t*5)*.07,.086,.079,.14,0xe79625);
      }else{
        for(let i=0;i<6;i++){
          const rise=Math.sin(t*5.3-i*.23)*.071;
          box(s*(.245+i*.119),.264+(i+1)*rise,.003-i*.031,.151,.141,.387-i*.041,i>=4?wing:white);
        }
      }
    }
  };
}

function boat(b){
  const body=b.swatch(.12,.92,b.color,vivid),paper=shade(body,.34),inside=shade(body,-.24);
  return (box)=>{
    // Folded paper hull. Both faces and the inside of the bow are modeled.
    for(let n=0;n<6;n++){
      const distance=.099+n*.025;
      for(const s of [-1,1]){
        box(0,n*.052+.026,s*distance,.61+.081*n,.06,.058,s>0?body:shade(body,-.08));
        box(s*(.277+n*.041),n*.052+.026,0,.074,.062,distance*2,inside);
      }
    }
    box(0,.039,0,.61,.078,.216,body);
    for(let i=0;i<7;i++)box(0,.147+i*.068,0,.54-i*.069,.071,.234-i*.026,paper);
    for(const s of [-1,1])for(let i=0;i<3;i++)
      box(s*(.402+i*.043),.322+i*.043,0,.195-i*.061,.054,.428-i*.126,body);
  };
}

function craft(b){
  const c=b.color;
  return (box,t)=>{
    if(b.model==='plane'){
      box(0,.25,0,.22,.23,1,shade(c,.25));
      box(0,.26,.041,1.1,.07,.226,c);
      box(0,.39,-.39,.08,.24,.18,c);
      box(0,.23,-.4,.51,.05,.12,c);box(0,.31,.41,.21,.09,.21,0x3a5267);
      return;
    }
    for(let i=-4;i<=4;i++){
      const span=(5-Math.abs(i))*.086;
      for(const s of [-1,1])box(s*span/2,.57+i*.115,.05-Math.abs(i)*.027,span,.119,.087,
        s*Math.sign(i)>0?shade(c,.28):c);
    }
    box(0,.57,-.049,.041,1.058,.045,0x7b4d33);
    box(0,.57,-.043,.839,.046,.04,0x7b4d33);
    for(let n=0;n<11;n++){
      const x=.17*Math.sin(t*3-n*.38)*(n/11);
      box(x,.026-n*.064,-n*.046,n%4===1 ? .175:.075,.081,.073,n%4===1?0xffca46:c);
    }
  };
}

function vehicle(b){
  const c=b.swatch(.22,.84,b.color,vivid),long=['train','bus','truck'].includes(b.model);
  return box=>{
    if(b.model==='bike'){
      for(const s of [-1,1])for(let n=0;n<12;n++){
        const a=Math.PI*n/6;
        box(0,.17+.141*Math.cos(a),s*.34+.141*Math.sin(a),.065,.083,.083,dark);
      }
      box(0,.272,0,.082,.126,.69,c);box(0,.385,-.135,.138,.148,.129,dark);
      box(0,.424,.31,.082,.48,.072,c);box(0,.654,.31,.4,.056,.08,dark);
      return;
    }
    box(0,.263,0,.576,.249,1.04,c);
    box(0,.468,-.046,.49,long ? .363:.216,long ? .94:.61,0x385777);
    box(0,long ? .657:.582,-.046,.523,.067,long ? .95:.647,shade(c,.13));
    for(const s of [-1,1]){
      box(s*.181,.29,.529,.131,.078,.037,0xffde85,.65);
      box(s*.19,.27,-.53,.097,.069,.037,0xff4936);
      box(s*.245,.45,0,.042,.213,.043,c);
      for(const v of [-1,1]){
        box(s*.288,.122,v*.313,.105,.242,.242,dark);
        box(s*.338,.122,v*.313,.016,.123,.123,0xaab5c7);
      }
    }
  };
}

function building(b){
  const c=b.color,roof=shade(b.swatch(0,.31,shade(c,-.3)),-.2);
  const width=clamp(b.ratio,.6,1.45),depth=width*.77;
  return box=>{
    box(0,.047,0,width+.048,.094,depth+.048,shade(c,-.35));
    box(0,.39,0,width,.678,depth,c);
    for(let i=0;i<6;i++){
      box(0,.733+i*.062,0,width+.111-i*width*.158,.072,depth+.126,i%2?shade(roof,.08):roof);
    }
    for(const s of [-1,1]){
      for(const v of [-1,1]){
        box(s*width*.49,.405,v*depth*.49,.06,.673,.064,shade(c,-.38));
        box(s*width*.503,.439,v*depth*.21,.036,.213,depth*.228,shade(c,-.48));
        box(s*(width*.5+.023),.439,v*depth*.21,.025,.159,depth*.174,0xffdb82,.65);
        box(v*width*.27,.436,s*depth*.502,width*.203,.207,.042,shade(c,-.46));
        box(v*width*.27,.436,s*(depth*.5+.023),width*.156,.153,.024,0xffcd79,.66);
      }
    }
    box(0,.251,depth*.51,width*.205,.408,.076,0x694434);
    box(.049,.242,depth*.51+.046,.033,.038,.027,0xffc955);
  };
}

export function blossom(box,color){
  box(0,.185,0,.073,.37,.073,0x458347);
  box(-.082,.161,0,.153,.087,.086,0x73ab4b);
  box(.086,.236,0,.15,.073,.099,0x65a34b);
  box(0,.408,0,.176,.158,.176,0xffc441);
  for(const s of [-1,1]){
    box(s*.141,.397,0,.142,.097,.177,color);
    box(0,.396,s*.141,.177,.098,.142,shade(color,.09));
  }
}

function round(b){
  const color=b.swatch(0,1,b.color,vivid);
  return box=>{
    for(let y=-3;y<=3;y++)for(let x=-3;x<=3;x++){
      const z=Math.floor(Math.sqrt(12.2-x*x-y*y));
      if(!Number.isFinite(z))continue;
      const c=y>0&&x===-1?shade(color,.2):color;
      box(x/7,.5+y/7,0,1/7,1/7,(2*z+1)/7,c);
    }
  };
}

// Unknown categories keep their measured silhouette and palette. Fit a solid
// elliptical cross section to each horizontal run. Depth shifts its spine.
// The visible and hidden halves narrow at the edges, including the back.
function volume(b,fine=false){
  const dense=fine&&b.detail.length;
  const factor=Math.min(dense?3:1,(fine?56:22)/Math.max(b.cols,b.rows));
  const w=Math.max(1,Math.round(b.cols*factor)),h=Math.max(1,Math.round(b.rows*factor));
  const rows=Array.from({length:h},()=>Array.from({length:w},()=>[]));
  for(const p of dense?b.detail:b.points)rows[Math.floor(p.y*h)][Math.floor(p.x*w)].push(p);
  const cells=[],unit=1/Math.max(w,h);
  for(const [y,row] of rows.entries()){
    let x=0;
    while(x<w){
      if(!row[x].length){x++;continue;}
      const left=x;
      while(x<w&&row[x].length)x++;
      const span=x-left;
      for(let j=left;j<x;j++){
        const points=row[j],depth=points.reduce((a,p)=>a+p.depth,0)/points.length;
        const delta=2*(j-left+.5)/span-1;
        const radius=Math.max(1,Math.round(Math.sqrt(1-delta*delta)*Math.min(fine?18:7,span*.43)));
        const c=mean(points.map(p=>p.color));
        cells.push([(j+.5-w/2)*unit,(h-y-.5)*unit,(depth-b.depth)*.14,unit,unit,(2*radius-1)*unit,c]);
      }
    }
  }
  return box=>{for(const cell of cells)box(...cell);};
}

export function modelFor(b,fine=false){
  switch(b.model){
    case 'person':return person(b);
    case 'duck':case 'bird':return bird(b);
    case 'boat':return boat(b);
    case 'ball':return round(b);
    case 'plane':case 'kite':return craft(b);
    case 'structure':return building(b);
    case 'flower':case 'plant':return box=>blossom(box,b.swatch(0,.73,b.color,c=>!green(c)));
    case 'cloud':return box=>{
      box(0,.16,0,.98,.305,.414,shade(b.color,.43));
      box(-.102,.31,.012,.46,.237,.284,shade(b.color,.6));
      box(.101,.162,.138,.533,.176,.305,shade(b.color,.5));
    };
    default:
      if(b.kind==='animal')return animal(b);
      if(b.kind==='vehicle'&&b.model!=='board')return vehicle(b);
      return volume(b,fine);
  }
}
