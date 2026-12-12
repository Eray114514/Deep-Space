// Metric components in a right-handed local frame. +Z points out of the skin.
import { Matrix4 } from 'three';
import { P } from './fabrication.js';

const both = [-1,1];
const bronze = [.253,.119,.047,0];
const graphite = [.014,.019,.023,0];
const enamel = [.118,.154,.172,0];

// Mount equipment square to an inclined plate. Local +Z points out.
export function pitched(f,x,y,z,angle,draw) {
  const saved=f.placement;
  f.placement=saved.clone().multiply(new Matrix4().makeRotationX(angle).setPosition(x,y,z));
  draw();
  f.placement=saved;
}

export function ledge(f,w,y,z) {
  f.box(0,y-.21,z-2.67,w,.42,5.34,P.steel,.11);
  f.box(0,y-.04,z,w,.24,.15,P.alloy);
  for (const h of [.5,1.08]) f.beam([-w/2,y+h,z],[w/2,y+h,z],.085,h>1?P.amber:P.steel);
  const bays=Math.ceil(w/2.5);
  for (let i=0;i<=bays;i++) {
    const x=w*(i/bays-.5);
    f.box(x,y+.51,z,.088,1.16,.093,P.alloy);
    if (i%2===0) f.beam([x,y-.35,z-.35],[x,y-2.45,z-5.3],.24,P.slate,.31);
  }
}


// A rolled rebate, two lifting slots and a removable cover. Keep the
// hardware in metres even if the opening spans multiple deck heights.
export function servicePanel(f,x,y,w,h,kind='access') {
  if (w<12 || h<8) throw new RangeError('Undersized service panel');
  f.hull([[-.24,x,y,w,h,1.21],[.23,x,y,w-.51,h-.51,1.08]],P.slate,graphite);
  f.hull([[.21,x,y,w-.97,h-.98,.85],[.47,x,y,w-1.42,h-1.45,.64]],
    P.alloy,kind==='access'?enamel:P.steel);
  for (const k of both) {
    const u=x+k*(w/2-1.74);
    f.box(u,y,.51,.71,h-2.04,.18,P.slate,.24);
    for (const q of both) {
      f.box(u,y+q*(h/2-1.95),.62,.42,1.11,.12,graphite,.12);
      f.box(u,y+q*(h/2-1.95),.71,.56,.27,.15,P.alloy);
    }
  }
  if (kind==='access') {
    const u=x-w*.19;
    f.box(u,y,.51,5.63,4.87,.21,graphite,.57);
    f.box(u,y,.65,5.08,4.31,.27,P.slate,.42);
    for (const k of both) {
      f.box(u+k*1.76,y,.83,.47,2.44,.32,P.alloy,.18);
      f.box(u+k*1.76,y,1,.22,1.3,.09,graphite);
    }
    for (let j=-2;j<=2;j++) f.box(x+w*.16,y+j*.68,.55,w*.32,.36,.33,P.basalt,.15);
    f.box(x+w*.16,y+2.17,.54,2.86,.27,.16,bronze);
  } else {
    f.box(x,y,.49,w-5.3,3.8,.15,graphite,.38);
    for (const k of both) {
      f.box(x,y+k*.78,.62,w-5.55,.89,.53,k>0 ? enamel : P.slate,.21);
      f.box(x,y+k*.78,.91,w-6.28,.25,.13,k>0 ? P.alloy : bronze);
      f.box(x+k*(w/2-4.1),y,.89,.72,4.42,.84,P.steel,.21);
    }
  }
}

// One standard 56 x 24 m heat rejection cassette. The different inserts
// have the same mating flange. Local origin is the centre of its back face.
export function cooler(f,section,hand=1) {
  const end=section==='header', bypass=section==='bypass';
  const w=end ? 32 : bypass ? 21 : 47;
  const x=hand*(23.5-w/2);
  f.box(0,0,.13,54.1,21.8,.52,graphite,1.12);
  for (const k of both) {
    f.box(0,k*10.36,.62,51.85,.61,.68,P.slate,.18);
    f.box(25.71*k,0,.63,1.33,18.3,.94,enamel,.34);
    f.box(25.71*k,0,1.1,.41,16.9,.25,P.alloy);
    if (end) f.box(25.71*k,5.67,1.26,.34,2.68,.14,P.gold);
  }
  // Folded blades leave an open slot and a deep shadow between courses.
  for (let i=0;i<10;i++) {
    pitched(f,x,1.89*(i-4.5),1.04,-.48,()=>{
      f.box(0,0,0,w,1.29,.34,P.steel);
      f.box(0,-.55,.18,w,.17,.22,i%4?enamel:P.slate);
    });
  }
  const spans=Math.ceil(w/12);
  for (let i=0;i<=spans;i++) f.box(x+w*(i/spans-.5),0,1,.65,19.92,1.77,P.slate,.19);
  if (!end && !bypass) return;
  const u=-hand*w/2;
  if (end) {
    // A removable header protects the pair of return valves.
    f.hull([[.32,u,0,12.41,19.27,1.42],[1.92,u,0,11.44,17.92,1.1]],enamel,P.steel);
    for (const k of both) {
      const y=k*4.2;
      f.beam([u,y,1.86],[u,y,2.37],7.04,graphite,7.04,16);
      f.beam([u,y,2.37],[u,y,2.71],6.12,P.alloy,6.12,16);
      f.beam([u,y,2.71],[u,y,2.91],5.4,P.slate,5.4,16);
      f.beam([u,y,2.91],[u,y,3.3],2.65,k<0?bronze:P.steel,2.65,8);
      for (const q of both) f.box(u+q*4.65,y,2,.61,6.8,.44,P.alloy,.18);
    }
  } else {
    for (let j=-2;j<=2;j++) {
      const v=u+j*4.22;
      f.beam([v,-8.51,1.66],[v,8.51,1.66],2.44,j===1?bronze:P.alloy,2.44,12);
    }
    for (const k of both) {
      f.box(u,k*8.15,1.88,23.44,2.88,3.35,enamel,.81);
      f.box(u,k*8.15,3.61,21.63,1.21,.38,P.steel,.34);
    }
    f.box(u,0,3.04,22.94,1.07,.72,P.slate,.18);
    for (const k of both) f.box(u+k*11.3,0,1.73,1.13,1.63,2.94,P.steel);
  }
}
