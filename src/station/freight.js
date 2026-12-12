import * as THREE from 'three';
import { makeRng } from '../rng.js';

// Metres, +Y up, origin under the load. The batch keeps pigment and finish.
const steel=0x9ca5a3, alloy=0x646e6d, gun=0x394244, black=0x1c2226;
const web=0xbd612e, ivory=0xd6d2b7, oxide=0x994b30;
const sides=[-1,1];
const half=Math.PI/2;
const unit=new THREE.BoxGeometry();
const swatches=new Map();
const timber=[0x987551,0x806044,0x95745b,0x785a41];
// Fractional offsets within the hall's -12 coating (see finish.js).
const finishes=new Map([
  [steel,.36],[alloy,.36],[gun,.36],[0xb19459,.36],
  [0x9c261d,.23],[0xbf4327,.23],[0xd08b4e,.23],
  [black,-.12],[0x323535,-.12],[0x414442,-.12],
  [web,-.24],[0x757d87,-.24],[0x7d8174,-.24],
  ...timber.map(color=>[color,-.36]),[0x75624b,-.36],[0xa27340,-.36],
]);

// Four indexed courses, with explicit corner normals. Keep the centre of
// each face flat even when it is a metre wide and the bevel is only 3 mm.
function rounded(w,h,d,r) {
  const lip=Math.min(h*.26,r*.38);
  const n=r>.04?5:3, stride=n*4;
  const pos=[],normal=[],indices=[];
  for(let j=0;j<4;j++) {
    const face=j===0 || j===3, sign=j<2?-1:1;
    const radial=face?r-lip:r;
    for(let i=0;i<stride;i++) {
      const quadrant=Math.floor(i/n), angle=half*(quadrant+i%n/(n-1));
      const x=(w/2-r)*(quadrant===1 || quadrant===2?-1:1);
      const z=(d/2-r)*(quadrant>=2?-1:1);
      const u=Math.cos(angle),v=Math.sin(angle);
      pos.push(x+radial*u,sign*(h/2-(face?0:lip)),z+radial*v);
      if (face) normal.push(0,sign,0);
      else normal.push(u,0,v);
      const a=j*stride+i,b=j*stride+(i+1)%stride;
      if (j<3) indices.push(a,a+stride,b,b,a+stride,b+stride);
      if (face && i>0 && i<stride-1) {
        if (j) indices.push(j*stride,b,a);
        else indices.push(0,a,b);
      }
    }
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute('normal',new THREE.Float32BufferAttribute(normal,3));
  g.setIndex(indices);
  return g;
}

export function freightLoad(name,seed,library) {
  const rand=makeRng('a01-freight/'+seed);
  const load=new THREE.Group();
  function part(geometry,paint,x,y,z,axis='y') {
    // Temporary meshes only. No material program is created or uploaded.
    if (!swatches.has(paint)) swatches.set(paint,{color:new THREE.Color(paint),finish:finishes.get(paint)});
    const m=new THREE.Mesh(geometry,swatches.get(paint));
    m.position.set(x,y,z);
    if (axis==='z') m.rotation.x=half;
    if (axis==='x') m.rotation.z=-half;
    load.add(m);
    return m;
  }
  function box(c,x,y,z,w,h,d,r=0) {
    if (!r) {
      const m=part(unit,c,x,y,z);
      m.scale.set(w,h,d);
      return m;
    }
    return part(rounded(w,h,d,r),c,x,y,z);
  }
  const turn=(c,x,y,z,profile,axis,n=24)=>
    part(new THREE.LatheGeometry(profile.map(([r,t])=>new THREE.Vector2(r,t)),n),c,x,y,z,axis);
  const pin=(c,x,y,z,r,h,axis='y',n=12)=>
    part(new THREE.CylinderGeometry(r,r,h,n),c,x,y,z,axis);
  // The pressings and paper inserts are separate surfaces. The room batch
  // keeps just the atlas row and the four local UVs of each insert.
  function print(row,x,y,z,w,h,rotation) {
    const sheet=part(new THREE.PlaneGeometry(w,h),ivory,x,y,z);
    sheet.rotation.y=rotation;
    sheet.userData.print=row;
  }
  function ticket(x,y,z,s) {
    box(black,x,y,z,.008,.123,.193,.003);
    print(name==='ibc_tote'?17:16,x+s*.0046,y,z,.186,.116,s*half);
  }
  function skid(y=0,dx=0,dz=0) {
    const plank=()=>timber[Math.floor(rand()*4)];
    for(const z of [-.42,0,.42]) {
      box(plank(),dx,y+.011,z+dz,1.2,.022,.146);
      for(const x of [-.515,0,.515]) box(plank(),x+dx,y+.061,z+dz,.163,.078,.14,.01);
    }
    for(const x of [-.515,0,.515]) box(plank(),dx+x,y+.111,dz,.163,.022,.996);
    for(let i=-3;i<=3;i++) box(plank(),dx,y+.133,dz+i*.145,1.2,.022,.129,Math.abs(i)===3?.006:0);
  }
  function cases() {
    skid();
    const tiers=2+Math.floor(rand()*3);
    const paint=[0x687372,0x8c8672,0x646e77,0x827567][seed%4];
    for(let i=0;i<tiers;i++) {
      const y=.144+.427*i;
      box(black,0,y+.021,0,1.086,.042,.91,.06);
      box(paint,0,y+.218,0,1.135,.36,.932,.058);
      box(gun,0,y+.343,0,1.152,.019,.95,.055);
      box(alloy,0,y+.391,0,1.166,.072,.966,.05);
      for (const s of sides) {
        box(black,s*.57,y+.236,0,.014,.101,.24);
        box(steel,s*.585,y+.254,0,.021,.024,.185);
        for (const t of sides) {
          box(alloy,s*.58,y+.254,t*.087,.032,.039,.018);
          box(gun,s*.576,y+.341,t*.33,.017,.127,.067);
          box(steel,s*.589,y+.343,t*.33,.017,.083,.05);
          pin(gun,s*.599,y+.315,t*.33,.008,.01,'x');
          pin(alloy,s*.599,y+.366,t*.33,.006,.009,'x',6);
          box(alloy,s*.529,y+.195,t*.431,.118,.296,.106,.022);
          box(gun,s*.296,y+.22,t*.475,.043,.303,.019);
        }
      }
      ticket(.57,y+.144,.202,1);
      ticket(-.57,y+.144,-.202,-1);
    }
    for (const x of [-.39,.39]) {
      const top=.144+.427*tiers;
      for(const s of sides) box(gun,x,(top+.09)/2,s*.487,.032,top-.09,.007);
      box(gun,x,top+.003,0,.032,.006,.98);
      box(gun,x,.094,0,.032,.007,.98);
    }
  }
  function reel() {
    const y=.663;
    turn(black,0,y,0,[[.07,-.397],[.506,-.37],[.506,.37],[.07,.397],[.07,-.397]],'z',48);
    for(let j=0;j<20;j++) {
      const z=(j-9.5)*.037;
      turn(j===5?oxide:0x323535,0,y,z,[[.5,-.0185],[.516,-.014],[.521,0],[.516,.014],[.5,.0185]],'z',48);
    }
    for(const s of sides) {
      const profile=[[.102,-.033],[.643,-.033],[.657,-.022],[.657,.022],[.643,.033],[.102,.033],[.102,-.033]];
      turn(0x75624b,0,y,s*.404,profile,'z',64);
      turn(alloy,0,y,s*.404,[[.628,-.036],[.661,-.036],[.661,.036],[.628,.036]],'z',64);
      turn(gun,0,y,s*.437,[[.07,-.04],[.18,-.04],[.18,.04],[.07,.04],[.07,-.04]],'z',40);
      for(let j=0;j<8;j++) {
        const a=j*Math.PI/4;
        for(const r of [.134,.53]) {
          const x=r*Math.cos(a),h=y+r*Math.sin(a),z=s*(r>.2?.441:.48);
          pin(gun,x,h,z,.027,.014,'z');
          pin(steel,x,h,z+s*.012,.017,.02,'z',6);
        }
      }
      for (let j=-3;j<=3;j++) {
        const x=j*.156+.072;
        const l=Math.sqrt(.631*.631-x*x),h=Math.sqrt(Math.max(0,.176*.176-x*x));
        for(const t of sides) box(0x4c4237,x,y+t*(l+h)/2,s*.438,.005,l-h,.003);
      }
      // The stop follows the flange over 22 degrees of arc. The heel,
      // anti-slip sole and recessed carry hole stay outside the rim.
      for(const t of sides) {
        const path=new THREE.Shape();
        path.moveTo(.12*t,.012);
        for(let i=0;i<=10;i++) {
          const x=.12+.03*i;
          path.lineTo(t*x,y-Math.sqrt(.661*.661-x*x)+.001);
        }
        path.lineTo(.469*t,.152);
        path.lineTo(.515*t,.024);
        path.lineTo(.507*t,.012);
        path.closePath();
        const hole=new THREE.Path();
        hole.absarc(t*.4,.078,.026,0,Math.PI*2);
        path.holes.push(hole);
        const wedge=new THREE.ExtrudeGeometry(path,{depth:.157,bevelThickness:.003,
          bevelSize:.002,bevelSegments:2,curveSegments:12});
        part(wedge,0xa27340,0,0,s*.404-.0785);
        box(black,.319*t,.006,s*.404,.398,.012,.171,.006);
        for(const side of sides) {
          box(oxide,.447*t,.076,s*.404+.082*side,.024,.094,.004);
          box(ivory,.447*t,.076,s*.404+.085*side,.024,.028,.004);
        }
      }
      box(gun,0,y+.344,s*.44,.214,.118,.009);
      print(17,0,y+.344,s*.445,.201,.111,s===1?0:Math.PI);
    }
  }
  function tarpaulin() {
    // The cover and webbing sample the same transverse profile. Pleats gather
    // under each buckle and run out towards the crown of the load.
    skid();
    const phase=rand()*6.28, height=1.28+rand()*.23;
    const belts=[-.321,.283];
    const {sin,cos,abs,exp}=Math;
    const profile=[];
    for (let i=0;i<25;i++) profile.push([-.563,.156+i*(height-.276)/24,-1,0]);
    for (let i=1;i<=8;i++) {
      const a=i*half/8;
      profile.push([-.443-.12*cos(a),height-.12+.12*sin(a),-cos(a),sin(a)]);
    }
    for (let i=1;i<23;i++) profile.push([-.443+.886*i/23,height,0,1]);
    for (const [x,y,nx,ny] of profile.slice(0,33).reverse()) profile.push([-x,y,-nx,ny]);
    function panel(zs,c,offset) {
      const xyz=[],index=[],colour=[],stride=profile.length;
      for(let j=0;j<zs.length;j++) {
        const z=zs[j],end=Math.max(0,(abs(z)-.395)/.082);
        const round=Math.sqrt(Math.max(0,1-end*end));
        const clamp=Math.min(...belts.map(b=>abs(z-b)));
        const release=1-exp(-Math.pow(clamp/.072,2));
        for (let i=0;i<stride;i++) {
          const [x,y,nx,ny]=profile[i];
          const t=y/height;
          const s=i/(stride-1);
          const f=44*z+sin(28*z+2.6*t)+phase+4.2*t+1.6*sin(s*14+z*13);
          const pleat=.016*sin(f)+.006*sin(2*f+.6)+.01*sin(68*s+8*sin(z*9));
          const hem=.023*sin(26*t+z*9+phase)*exp(-t*3);
          // Creases radiate from the lower tie-downs, and break over
          // the harder edge of the load at shoulder height.
          const tension=exp(-clamp*4.8)*sin(52*(clamp-.33*t)+sin(18*t)+phase);
          const fold=release*(pleat*(1-.64*t)+hem+.018*sin(19*z-s*6)
            +.021*tension*(1-t)+.007*sin(38*t+18*z+3*sin(9*z))*exp(-((t-.72)**2)*72));
          const drape=.032*release+fold+offset-.082*(1-round);
          const u=x-.065*t*t+nx*drape;
          const v=y+ny*drape-.14*t*(.5-x)*(.7+.3*sin(6*z+phase));
          xyz.push(u,v,z);
          const a=offset ? (j===0 || j===zs.length-1 ? .52 : .94) : .81+fold*5-.19*(1-release)-.18*(1-t);
          colour.push(a,a,a);
          if (i && j) {
            const k=j*stride+i;
            index.push(k-stride-1,k-1,k,k-stride-1,k,k-stride);
          }
        }
      }
      // Weave each end across the open U-shaped profile. Share the edge
      // vertices with the cover so neither normals nor diagonals pinch.
      if (!offset) for (const sign of sides) {
        const base=sign<0?0:stride*(zs.length-1);
        const shoulder=32,span=stride-1-2*shoulder;
        let last=[];
        for(let i=0;i<=shoulder;i++) {
          const row=[],left=base+i,right=base+stride-i-1;
          for(let j=0;j<=span;j++) {
            if (i===shoulder) row.push(left+j);
            else if (!j || j===span) row.push(j?right:left);
            else {
              const t=j/span;
              const x=xyz[left*3]*(1-t)+xyz[right*3]*t;
              const y=xyz[left*3+1]*(1-t)+xyz[right*3+1]*t;
              const fold=.017*sin(x*17+2.7*y+phase)+.006*sin(x*39+6*y+sin(7*y));
              const depth=(.023+fold)*sin(t*Math.PI)*Math.min(1,(shoulder-i)*.18);
              row.push(xyz.length/3);
              xyz.push(x,y,sign*(.477+depth));
              const a=.74+fold*4-.12*(1-i/shoulder);
              colour.push(a,a,a);
            }
            if (i && j) {
              const a=last[j-1],b=last[j],d=row[j-1],e=row[j];
              if(sign>0) index.push(a,b,d,d,b,e);
              else index.push(a,d,b,d,e,b);
            }
          }
          last=row;
        }
      }
      const g=new THREE.BufferGeometry();
      g.setAttribute('position',new THREE.Float32BufferAttribute(xyz,3));
      g.setAttribute('color',new THREE.Float32BufferAttribute(colour,3));
      g.setIndex(index);
      g.computeVertexNormals();
      part(g,c,0,0,0);
      if (!offset) {
        // Sewn returns follow the displaced profile, including its lean
        // over the buckles. The rolled edge softens the unsupported hem.
        const welt=(indices,radius)=>{
          const path=indices.map(i=>new THREE.Vector3().fromArray(xyz,i*3));
          part(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(path),path.length,radius,6),0x515960,0,0,0);
        };
        for (const j of [1,zs.length-2]) welt(profile.map((_,i)=>j*stride+i),.0052);
        for (const i of [0,stride-1]) welt(zs.map((_,j)=>j*stride+i),.0076);
      }
    }
    const zs=Array.from({length:77},(_,i)=>(i-38)*.477/38);
    panel(zs,seed%2 ? 0x757d87 : 0x7d8174,0);
    for (const s of sides) {
      box(gun,-.072,.812,.501*s,.277,.189,.045,.016);
      print(16,-.072,.812,.525*s,.258,.167,s===1?0:Math.PI);
      for (const t of sides) pin(black,-.072+.132*t,.81,.525*s,.004,.004,'z');
    }
    box(gun,0,.151,0,1.08,.014,.85);
    for(const z of belts) {
      panel([z-.024,z-.012,z,z+.012,z+.024],web,.009);
      box(web,0,.098,z,1.212,.005,.048);
      for(const s of sides) {
        // Fold the web around a black corner protector where it turns
        // under the pallet runner. Nothing hangs loose beneath the skid.
        box(black,.588*s,.13,z,.039,.068,.071,.008);
        box(web,.608*s,.131,z,.005,.069,.048);
        box(web,.591*s,.164,z,.04,.005,.048);
        // Twin cheek plates, rolled webbing spool and hinged ratchet grip.
        // Follow the load's small lean so both handles touch their straps.
        const x=s*.572-.065*(.47/height)**2;
        box(black,x,.468,z,.036,.152,.073,.009);
        for (const t of sides) {
          box(alloy,x+.021*s,.47,z+.032*t,.036,.129,.006,.003);
          pin(steel,x+.039*s,.516,z+.037*t,.012,.011,'z',8);
          for(let j=0;j<10;j++) {
            const a=j*Math.PI/5;
            box(steel,x+s*(.039+.017*cos(a)),.516+.017*sin(a),z+.029*t,.007,.006,.005)
              .rotation.z=a*s;
          }
          box(steel,x+.047*s,.475,z+.022*t,.012,.091,.007,.003).rotation.z=s*.21;
        }
        pin(gun,x+.039*s,.516,z,.018,.071,'z',20);
        pin(web,x+.039*s,.516,z,.019,.046,'z',20);
        pin(gun,x+.056*s,.431,z,.011,.061,'z',18);
        box(oxide,x+.053*s,.461,z,.009,.021,.035,.004);
        pin(alloy,x+.027*s,.413,z,.008,.075,'z');
        // Loose return of the strap threaded back through a keeper.
        const path=[[.042,.503],[.034,.478],[.021,.441],[.018,.397],
          [.009,.356],[.009,.323],[.017,.301],[.026,.285]];
        for(let i=1;i<path.length;i++) {
          const [a,b]=path[i-1],[u,v]=path[i];
          const tail=box(web,x+s*(a+u)*.5,(b+v)*.5,z,.003,Math.hypot(u-a,v-b)+.001,.038);
          tail.rotation.z=s*Math.atan2(u-a,b-v);
        }
        box(gun,x+s*.009,.345,z,.019,.016,.053,.004);
      }
    }
  }
  function tank() {
    skid();
    const paint=seed%2 ? 0xa9aea5 : 0x949e9f;
    box(paint,0,.649,0,1.107,1.01,.891,.097);
    for(let i=0;i<5;i++) {
      const y=.194+i*.232;
      for (const s of sides) {
        pin(steel,0,y,.477*s,.013,1.16,'x');
        pin(steel,.578*s,y,0,.013,.966,'z');
      }
    }
    for(const s of sides) {
      for(let i=-3;i<=3;i++) pin(alloy,.188*i,.66,.459*s,.012,1.018);
      for(let i=-2;i<=2;i++) pin(alloy,.563*s,.66,.221*i,.012,1.018);
      box(gun,s*.593,.776,0,.021,.327,.423,.01);
      box(steel,s*.606,.776,0,.009,.293,.39);
      ticket(s*.613,.842,-.062,s);
      for (let i=0;i<4;i++) box(gun,s*.614,.656+.025*i,-.041,.014,.01,.246);
      pin(gun,.58*s,.29,0,.078,.115,'x',22);
      pin(oxide,.643*s,.29,0,.058,.042,'x',22);
      pin(steel,.606*s,.377,0,.013,.046);
      box(oxide,.606*s,.394,0,.023,.02,.162);
    }
    pin(gun,0,1.163,0,.155,.036,'y',32);
    pin(oxide,0,1.19,0,.143,.037,'y',32);
    for(let i=0;i<16;i++) {
      const a=i*Math.PI/8;
      box(oxide,.14*Math.cos(a),1.188,.14*Math.sin(a),.024,.032,.019).rotation.y=-a;
    }
  }
  function gases() {
    box(gun,0,.064,0,.978,.128,.834,.053);
    for(const s of sides) {
      for (const t of sides) {
        box(alloy,.455*s,.841,.382*t,.042,1.47,.042);
        box(black,.49*s,.06,.215*t,.007,.075,.238);
      }
      for(const y of [.188,.695,1.29,1.553]) {
        box(alloy,0,y,.382*s,.926,.051,.035);
        box(steel,s*.455,y,0,.035,.051,.786);
      }
      ticket(.484*s,1.28,0,s);
      for(const z of [-.23,0,.23]) {
        const c=z===0?0x516875:0x7e8379;
        const u=s*.266,v=z*1.045;
        turn(c,u,.128,v,[[.084,0],[.109,.025],[.112,.062],[.112,1.146],[.107,1.193],
          [.096,1.222],[.068,1.249],[.039,1.259],[.039,1.282],[0,1.282]]);
        pin(z===0?ivory:oxide,u,1.28,v,.113,.065,'y',24);
        pin(alloy,u,1.452,v,.027,.093);
        pin(0xb19459,u,1.47,v,.026,.107,'x');
        pin(oxide,u,1.509,v,.063,.021);
      }
    }
    for(const y of [.69,1.3]) for (const s of sides) box(gun,.398*s,y,0,.097,.043,.694);
  }
  function toolCart() {
    const paint=seed%2?oxide:0x5c7076;
    box(paint,0,.567,0,.614,.774,.91,.047);
    for(const y of [.188,.959]) box(gun,0,y,0,.651,.058,.952,.043);
    for (const s of sides) {
      for (const t of sides) {
        const x=.238*s,z=.364*t;
        pin(black,x,.073,z,.073,.053,'x',22);
        pin(steel,x,.073,z,.035,.063,'x');
        box(alloy,x,.13,z,.075,.09,.047);
      }
      box(black,.308*s,.566,0,.015,.68,.827);
      for(let j=0;j<5;j++) {
        const y=.31+.135*j;
        box(paint,.324*s,y,0,.031,.127,.796,.015);
        box(steel,.346*s,y+.04,0,.013,.021,.746);
        box(ivory,.342*s,y-.012,.258,.009,.038,.123);
      }
      pin(steel,0,.919,.549*s,.019,.535,'x');
      for (const t of sides) pin(steel,t*.254,.919,.49*s,.02,.135,'z');
    }
    box(black,0,.991,0,.587,.008,.886);
    box(alloy,.035,1.016,.087,.318,.041,.506,.029);
    for (let j=0;j<7;j++) pin(gun,.033,1.048,-.114+j*.064,.015+j*.0017,.027);
  }
  function liftWheel(x,r,z,width,hub,s) {
    // Solid industrial tread. A shallow chevron is cut into each shoulder,
    // with an unbroken centre band. Bridge the existing wheel at its bead.
    const tire=0x323535;
    const h=width/2;
    const face=z+h;
    const edge=[[hub,-h+.013],[hub+.009,-h],[r-.05,-h-.002],[r-.027,-h],
      [r-.012,-h+.005],[r+.002,-h+.021],[r+.004,-h+.035]];
    turn(tire,x,r+.003,s*z,[...edge,...edge.map(([a,b])=>[a,-b]).reverse()],'z',48);
    const cells=32;
    const path=[],indices=[];
    for(let i=0;i<cells;i++) {
      for (const [phase,depth] of [[0,0],[.09,0],[.15,.009],[.81,.009],[.89,0]]) {
        for (const t of [-1,-.74,-.21,0,.21,.74,1]) {
          const j=path.length/3;
          const a=(i+phase+.38*Math.abs(t))*2*Math.PI/cells;
          const radius=r+.002+depth*Math.min(1,Math.abs(t)*5)-.007*Math.pow(t,6);
          path.push(x+radius*Math.cos(a),r+.011+radius*Math.sin(a),s*z+t*(h-.021));
          if (t===1) continue;
          const k=(j+7)%(cells*5*7);
          indices.push(j,k,j+1,j+1,k,k+1);
        }
      }
    }
    const tread=new THREE.BufferGeometry();
    tread.setAttribute('position',new THREE.Float32BufferAttribute(path,3));
    tread.setIndex(indices);
    tread.computeVertexNormals();
    part(tread,0x414442,0,0,0);
    function lip(c,profile) {
      const p=profile.map(([a,b])=>[a,s*b]);
      turn(c,x,r,s*face,s>0?p:p.reverse(),'z',40);
    }
    lip(gun,[[.036,-.024],[hub-.002,-.027],[hub+.003,0],[hub-.007,.008],
      [hub-.023,.008],[hub-.035,-.004],[.065,-.007],[.055,.006],[.036,.006]]);
    lip(steel,[[hub-.01,.007],[hub,.005],[hub-.001,.01],[hub-.009,.011]]);
    lip(black,[[r-.061,-.003],[r-.058,.005],[r-.054,.005],[r-.052,0]]);
    pin(alloy,x,r,s*face,.046,.039,'z',24);
    pin(black,x,r,s*(face+.019),.031,.006,'z',24);
    pin(steel,x,r,s*(face+.024),.017,.012,'z',8);
    for(let i=0;i<8;i++) {
      const a=i*Math.PI/4;
      const dx=x+hub*.57*Math.cos(a),dy=r+hub*.57*Math.sin(a);
      pin(black,dx,dy,s*(face-.005),.019,.009,'z');
      pin(steel,dx,dy,s*(face+.003),.013,.017,'z',6);
    }
  }
  function liftTruck() {
    // Keep the catalogue's detailed lifting chains and linkages. Decals
    // disappear during the static bake, so fit physical reflectors, data
    // plates and cooling shutters to the counterweight instead.
    const truck=library.create('forklift',{seed});
    truck.traverse(o=>{
      if (o.isMesh && o.material.name==='paint_yellow_halcyon') {
        // The catalogue shares materials across vehicles. Tint only this
        // batch to ochre enamel without mutating its material registry.
        o.material={color:new THREE.Color(seed%2?0xb78842:0xc0893d),finish:.12};
      }
    });
    load.add(truck);
    // Rear elastomer bumper and recessed tow-pin housing.
    box(black,-1.698,.428,0,.084,.294,.609,.035);
    box(gun,-1.736,.425,0,.036,.246,.565,.016);
    box(black,-1.756,.425,0,.019,.157,.239,.009);
    for(const t of sides) {
      box(alloy,-1.76,.425+t*.088,0,.073,.028,.223,.013);
      box(black,-1.754,.425,t*.213,.029,.223,.123,.012);
      for(const u of sides) pin(steel,-1.773,.425+u*.077,t*.213,.014,.017,'x',6);
    }
    pin(steel,-1.784,.426,0,.019,.218);
    pin(gun,-1.784,.541,0,.026,.018);
    box(black,-1.709,.784,0,.049,.103,.886,.019);
    print(18,-1.734,.784,0,.853,.083,-half);
    // The rear plate is fastened to a recessed channel above the socket.
    box(gun,-1.718,.628,0,.034,.121,.437,.018);
    print(19,-1.736,.628,0,.39,.104,-half);
    for (const s of sides) {
      pin(steel,-1.737,.629,.205*s,.007,.012,'x',8);
      box(black,-1.712,.619,.338*s,.029,.097,.132,.013);
      for (let j=0;j<4;j++) box(alloy,-1.731,.588+j*.02,.338*s,.012,.007,.106);
    }
    box(gun,-1.71,1.007,0,.051,.246,.57,.02);
    box(black,-1.738,1.007,0,.009,.209,.509);
    for (let i=0;i<9;i++) box(gun,-1.751,.917+i*.022,0,.027,.005,.485,.002).rotation.z=.44;
    for (let i=-9;i<=9;i++) box(alloy,-1.741,1.007,.025*i,.007,.186,.003);
    for (const s of sides) for (const t of sides) pin(steel,-1.739,1.007+s*.103,.267*t,.007,.009,'x',6);
    box(gun,-1.398,1.233,0,.419,.038,.895,.047);
    for(let i=-4;i<=4;i++) box(black,-1.384,1.253,i*.085,.335,.009,.062,.015);
    // A saddle, tension rods and a short flexible feed follow the curved
    // receiver. The inspection sleeve conforms to the tank barrel.
    for (const s of sides) {
      box(black,-1.4,1.277,s*.2,.265,.054,.072,.022);
      pin(gun,-1.531,1.327,s*.2,.013,.167);
      pin(steel,-1.531,1.259,s*.2,.021,.023,'y',6);
      turn(gun,-1.4,1.435,s*.316,[[.139,-.01],[.153,-.009],[.153,.009],[.139,.01]],'z',36);
    }
    const hose=new THREE.CatmullRomCurve3([
      [-1.4,1.436,.444],[-1.42,1.44,.508],[-1.51,1.357,.519],[-1.48,1.284,.493],[-1.441,1.221,.482],
    ].map(p=>new THREE.Vector3(...p)));
    part(new THREE.TubeGeometry(hose,21,.012,10,false),black,0,0,0);
    pin(alloy,-1.4,1.435,.444,.029,.071,'z',8);
    pin(steel,-1.44,1.238,.482,.024,.032,'y',8);
    const sleeve=new THREE.PlaneGeometry(.258,.153,1,16);
    const {position,normal}=sleeve.attributes;
    for(let i=0;i<position.count;i++) {
      const a=position.getY(i)/.157+.27;
      position.setXYZ(i,-.157*Math.cos(a),.157*Math.sin(a),position.getX(i));
      normal.setXYZ(i,-Math.cos(a),Math.sin(a),0);
    }
    const placard=part(sleeve,ivory,-1.4,1.435,0);
    placard.userData.print=17;
    for(const s of sides) {
      liftWheel(.22,.33,.47,.23,.195,s);
      liftWheel(-1.1,.27,.46,.18,.155,s);
      // Rolled mudguard spanning the tops of the original pressed facets.
      const section=[[.358,-.138],[.392,-.138],[.397,-.13],[.397,.13],
        [.392,.138],[.358,.138],[.355,.126],[.372,.121],[.372,-.121],
        [.355,-.126],[.358,-.138]].map(([r,t])=>new THREE.Vector2(r,t));
      part(new THREE.LatheGeometry(section,36,half+.12,Math.PI-.5),
        gun,.22,.33,s*.475,'z');
      for (let j=0;j<5;j++) {
        const a=.227+.605*j;
        pin(steel,.22+.377*Math.cos(a),.33+.377*Math.sin(a),s*.615,.009,.011,'z',6);
      }
      // Guard collars for the rear canister.
      turn(alloy,-1.4,1.435,.2*s,[[.154,-.022],[.161,-.022],[.163,-.017],
        [.163,.017],[.161,.022],[.154,.022]],'z',36);
      box(gun,-1.563,1.43,.2*s,.025,.085,.057,.01);
      pin(steel,-1.579,1.43,.2*s,.013,.012,'x',6);
      box(black,-1.707,1.01,.385*s,.047,.224,.151,.02);
      for(const t of sides) {
        const y=1.01+t*.05;
        box(t>0?0x9c261d:oxide,-1.739,y,.385*s,.023,.082,.123,.009);
        for(let i=-2;i<=2;i++) box(t>0?0xbf4327:0xd08b4e,-1.751,y,.385*s+i*.02,.004,.064,.007);
        pin(steel,-1.743,y+t*.044,.276*s,.009,.018,'x',6);
      }
      // Side step, grab plate, removable access door, and metal rub strip.
      box(gun,-.469,.362,.505*s,.526,.185,.049,.017);
      box(black,-.469,.373,.533*s,.442,.129,.012);
      box(alloy,-.469,.298,.559*s,.477,.026,.11,.013);
      for(let j=0;j<10;j++) box(gun,-.67+.044*j,.315,.561*s,.014,.011,.085);
      box(black,-.709,.786,.473*s,.298,.28,.014);
      box(0x9e7235,-.709,.786,.487*s,.274,.261,.023,.01);
      box(gun,-.709,.849,.502*s,.143,.047,.015);
      box(steel,-.709,.858,.512*s,.112,.017,.016);
      for(const t of sides) {
        box(alloy,-.829,.784+t*.078,.501*s,.056,.031,.023);
        pin(steel,-.829,.784+t*.078,.514*s,.007,.012,'z',6);
      }
      box(gun,-1.397,.727,.546*s,.402,.066,.046,.016);
      box(alloy,-1.397,.728,.572*s,.359,.025,.012);
      for(let j=0;j<5;j++) box(gun,-1.397,1.052+j*.019,.556*s,.343,.012,.023);
      const z=s*.571;
      box(black,-1.391,.903,z,.355,.221,.038,.014);
      box(steel,-1.391,.903,z+s*.021,.321,.183,.007);
      print(19,-1.391,.903,z+s*.026,.293,.123,s===1?0:Math.PI);
      for(const t of sides) pin(black,-1.391+t*.143,.978,z+s*.027,.007,.008,'z',6);
      box(gun,-.882,1.011,.471*s,.169,.065,.037,.014);
      box(steel,-.882,1.011,.497*s,.12,.021,.022);
      for(let i=0;i<6;i++) box(steel,-.448+.047*i,.57,.423*s,.014,.018,.137);
      // Mast rollers and bolted chain inspection covers, clear of the forks.
      box(alloy,.664,1.462,.378*s,.101,.253,.023,.009);
      box(black,.664,1.462,.391*s,.082,.211,.008);
      for(const t of sides) pin(steel,.664,1.462+t*.082,.403*s,.016,.026,'z',6);
      pin(steel,.67,1.901,.171*s,.026,.057,'z');
      box(black,-.317,2.073,.458*s,1.266,.069,.083,.023);
      box(alloy,-.307,2.073,.503*s,1.039,.033,.014);
      box(black,-.898,2.028,.511*s,.118,.086,.036,.014);
      box(oxide,-.898,2.028,.536*s,.088,.053,.019,.009);
    }
  }
  switch(name) {
    case 'forklift': liftTruck(); break;
    case 'tarp_cargo': tarpaulin(); break;
    case 'cable_reel': reel(); break;
    case 'crate_stack': cases(); break;
    case 'ibc_tote': tank(); break;
    case 'gas_cylinders': gases(); break;
    case 'toolbox_cart': toolCart(); break;
    case 'pallet_stack':
      for(let i=0;i<7;i++) skid(.144*i,(rand()-.5)*.069,(rand()-.5)*.048);
      break;
    default: return null;
  }
  return load;
}
