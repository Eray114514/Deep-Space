// The pressure lock of A01: the stepped frame around the opening, its two
// leaves and the bolts between them. Metres, local to the threshold.
import { P } from './fabrication.js';
import { serviceWall, leafMechanisms } from './lock-equipment.js';

const both = [-1,1];
const bronze = [.253,.119,.047,0];
const oxidised = [.108,.142,.159,0];
const ceramic = [.357,.369,.35,0];
const seal = [.006,.009,.012,0];
const deck = [.086,.081,.079,0];

function oct(x,y,w,h,cut) {
  const x0=x-w/2, x1=x+w/2, y0=y-h/2, y1=y+h/2;
  const [a,b,c,d]=typeof cut==='number' ? [cut,cut,cut,cut] : cut;
  return [[x0+a,y0],[x1-b,y0],[x1,y0+b],[x1,y1-c],
    [x1-c,y1],[x0+d,y1],[x0,y1-d],[x0,y0+a]];
}

function profile(f,xy,z,side=1) {
  const ring=xy.map(([x,y])=>f.point(side*x,y,z));
  return side===-1 ? ring.reverse() : ring;
}

// Fold a sheet back along its perimeter. The parallel chamfer at the lip
// catches a thin glint while the return remains dark and visibly recessed.
function sheet(f,xy,z,d,b,coat,side=1,edge=P.steel) {
  const p=profile(f,xy,z,side);
  const c=p[0].clone().setScalar(0);
  for (const v of p) c.add(v);
  c.multiplyScalar(1/p.length);
  const normal=f.point(0,0,1).sub(f.point(0,0,0));
  const under=p.map(v=>v.clone().sub(c).normalize().multiplyScalar(b).add(v));
  for (const v of under) v.addScaledVector(normal,-b);
  f.join(under.map(v=>v.clone().addScaledVector(normal,b-d)),under,edge);
  f.join(under,p,coat);
  // Keep concave shutter cutouts as polygons for Blender to tessellate.
  f.face(p,coat);
}

function shell(f,sections) {
  let prev;
  for (const [w,h,z,cut,y,coat] of sections) {
    const ring=profile(f,oct(0,y,w,h,cut),z);
    if (prev) f.join(prev,ring,coat);
    prev=ring;
  }
  return prev;
}

// Four alternating lock bars bridge the seam. Each retracts through
// the keeper on its own leaf before either pressure plate can move.
export function latch(f) {
  const s=f.name.startsWith('LeafLockL') ? -1 : 1;
  f.formedCorners=0;
  for (const y of [s*6,s*14]) {
    // Two polished rams pass through the split glands. A toothed
    // bronze rack on the moving yoke indicates the remaining stroke.
    for (const t of both) {
      f.beam([-s*3.23,y+t*.29,-2.8],[s*6,y+t*.29,-2.8],.37,P.pearl,.37,24);
      f.beam([-s*3.22,y+t*.29,-2.8],[-s*2.88,y+t*.29,-2.8],.47,bronze,.47,24);
    }
    f.box(s*1.38,y,-2.89,9.12,.19,.28,P.steel,.05);
    for (let j=0;j<37;j++) f.box(s*(j*.24-2.94),y,-3.04,.14,.15,.07,bronze);
  }
  workLights(f);
}

function lockFrame(f,s) {
  // Deep, lit jamb returns beyond the door pocket. The rails continue
  // all the way to the outer reveal, even when the shutters are parked.
  for (const t of both) {
    const y=t*12.7;
    f.box(s*49.3,y,14.2,2.52,4.4,20.8,P.steel,.53);
    for (const j of both) {
      f.box(s*48,y+j*1.67,14.1,.74,.39,20,P.alloy,.1);
      f.box(s*47.58,y+j*1.67,14.1,.13,.16,19.65,bronze);
    }
    for (const z of [7,14.2,21.4]) {
      f.box(s*47.94,y,z,.58,2.7,4.5,seal,.18);
      f.box(s*47.77,y,z,.51,2.54,4.11,oxidised,.32);
    }
    f.box(s*21,t*22.4,6.6,42,.96,2.4,P.slate,.23);
    f.box(s*21,t*21.85,6.6,42,.16,.49,bronze);
    for (let i=0;i<7;i++) {
      f.box(s*(3+6*i),t*21.74,6.6,3.4,.13,.19,P.ice);
    }
  }
  // One pressure housing with two deep service recesses either side
  // of a crew-level access walk. The dark return seals the pocket.
  f.box(s*49.5,0,14.33,2.94,22,21,deck,.35);
  for (const t of both) {
    f.box(s*48.05,t*6.1,14.33,.36,7.53,20.47,seal);
    f.box(s*47.88,t*9.85,14.33,.67,.72,20.7,oxidised,.12);
    f.box(s*47.9,t*2.37,14.33,.8,.42,20.7,P.slate);
  }
  f.box(s*48.07,0,14.33,1.04,4.1,20.6,P.steel);
}

function pressureTruss(f,s,t) {
  for (const u of [6,14]) {
    const y=t*u;
    const x=s*(s===t ? 5 : 2.56);
    f.box(x,y,-1.81,2.52,2.12,1.1,P.slate,.36);
    for (const q of both) {
      f.box(x,y+q*.81,-2.87,1.87,.5,1.34,P.steel,.13);
      f.box(x,y+q*.81,-3.51,1.55,.23,.09,oxidised);
    }
    f.box(x,y,-3.32,1.21,1.59,.38,deck,.22);
    if (s===t) {
      f.box(s*9.37,y,-1.89,6.42,1.89,1.26,deck,.32);
      for (const q of both) {
        f.beam([s*6.16,y+q*.29,-2.8],[s*11.74,y+q*.29,-2.8],.58,P.steel,.58,24);
      }
    }
  }
  for (const q of both) {
    const l=[s*13,t*(10.42+q*7.37),-1.6], r=[s*34,t*10.42,-1.6];
    f.beam(l,r,.64,deck,1.36);
    f.beam([l[0],l[1],-1.97],[r[0],r[1],-1.97],.19,P.slate,.82);
    f.beam([l[0],l[1],-2.09],[r[0],r[1],-2.09],.08,P.alloy,.23);
    f.box(l[0],l[1],-1.87,3.76,1.94,1.18,P.steel,.27);
    f.box(l[0],l[1],-2.5,2.19,.47,.12,bronze);
    f.beam([s*35,t*10.42,-1.61],[s*44,l[1],-1.61],.55,P.slate,1.01);
  }
  f.box(s*34,t*10.42,-1.98,4.6,4.4,1.53,deck,.72);
  for (const [z,w,mat] of [[-2.81,3.21,P.alloy],[-3,2.63,P.steel],[-3.18,1.47,bronze]]) {
    f.beam([s*34,t*10.42,z+.17],[s*34,t*10.42,z-.06],w,mat,w,40);
  }
}

function shutter(f) {
  const w=96, h=44;
  if (!f.detail) {
    shell(f,[
      [w+53,h+38,20,[10,10,14,14],0,P.steel],
      [w+42,h+32,22,10,0,P.slate],
      [w+31,h+24,27,11,0,deck],
      [w+18,h+18,28,11,0,P.slate],
      [w+16,h+16,28.6,10,0,P.alloy],
      [w+11,h+11,28.6,9,0,P.steel],
      [w+10,h+10,27.8,9,0,P.steel],
      [w+9,h+9,26,8,0,seal],
      [w+8,h+8,25,8,0,P.alloy],
      [w+7,h+7,24,8,0,P.slate],
      [w+7,h+7,9,8,0,deck],
      [w+4,h+4,8,7,0,P.steel],
      [w+3,h+3,5,7,0,seal],
      [w,h,1,6,0,P.steel],
    ]);
    // The aperture continues into the pressure lock. Return the skin back
    // to the interior wall, leaving both pockets clear for the leaves.
    shell(f,[[96,44,1,6,0],[96,44,-.98,6,0,seal],[102,50,-.98,6,0,P.steel]]);
    return;
  }
  const moving=f.name.startsWith('Leaf');
  if (!moving) for (let i=0;i<4;i++) {
    const z=9+i*4.86;
    const lip=(i===0 ? 2 : 5);
    shell(f,[
      [w+8,h+8,z,8,0],
      [w+lip,h+lip,z+.6,8,0,i===0 ? P.slate : P.steel],
      [w+lip,h+lip,z+1.5,8,0,P.basalt],
      [w+8,h+8,z+1.75,8,0,i===3 ? P.alloy : P.slate],
    ]);
  }
  for (const s of moving ? [f.name.startsWith('LeafL') ? -1 : 1] : both) {
    const edge=w/2;
    if (!moving) for (let j=-1;j<=1;j++) {
      f.box(s*(edge+4.4),j*11,27,.85,7,2,P.steel,.3);
      f.box(s*(edge+4.4),j*11,28.2,.26,3.8,.55,P.ice);
    }
    if (!moving) { lockFrame(f,s); continue; }
    if (moving) {
      f.box(s*24.9,0,-.02,49.8,46,1.08,P.basalt,.12);
      // Ribbed pressure face seen from the apron. Runners and dog seats
      // are built on the leaf, not the end stops, and travel with it.
      for (const t of both) {
        f.box(s*24,t*10.8,-.68,44.5,19.5,.4,P.steel,2);
        f.box(s*23.6,t*10.8,-.94,43,18.9,.26,P.blue,1.9);
        for (let k=0;k<6;k++) {
          const x=s*(6+k*7);
          f.box(x,t*10.7,-1.09,6.65,17.4,.28,k%3===0 ? P.steel : P.slate,.56);
          f.box(x,t*10.7,-1.245,6.27,16.75,.09,P.steel,.39);
          for (const q of both) {
            f.box(x+q*2.85,t*10.7,-1.31,.10,15.95,.13,P.alloy);
            f.box(x,t*10.7+q*7.58,-1.31,4.7,.34,.21,P.slate);
          }
        }
        pressureTruss(f,s,t);
        for (const x of [1.36,44.91]) {
          f.box(s*x,t*11,-1.47,1.32,22,1.36,deck,.29);
          f.box(s*x,t*11,-2.16,.91,21.5,.13,P.amber);
          for (let i=0;i<8;i++) f.beam([s*(x-.47),t*(1.9+i*2.7),-2.24],
            [s*(x+.47),t*(.94+i*2.7),-2.24],.76,deck,.09);
        }
        f.box(s*23.23,t*19.98,-1.45,42.4,1.44,.83,P.slate,.3);
        for (let k=0;k<7;k++) f.box(s*(5+k*6),t*19.97,-1.91,2.38,.13,.11,P.gold);
      }
      f.box(s*23.12,0,-1.33,42.1,2.57,1.22,deck,.63);
      for (let k=0;k<5;k++) {
        const x=s*(6.34+8.38*k);
        f.box(x,0,-2.02,7.86,1.64,.42,P.slate,.35);
        f.box(x,0,-2.24,6.88,.8,.29,P.basalt,.16);
        // Shielded amber hazard lamps on moving leaves. Solid surrounds
        // remain dark when the small lens reaches peak luminous intensity.
        f.box(x,0,-2.409,5.88,.42,.13,P.steel,.082);
        for (const t of both) {
          f.box(x,t*.175,-2.49,5.59,.055,.18,P.alloy,.02);
          f.box(x+t*1.78,0,-2.484,1.76,.11,.07,P.gold,.036);
        }
        f.box(x,0,-2.51,1.41,.63,.24,deck,.124);
        f.box(x,0,-2.637,1.18,.48,.088,seal,.09);
        for (const j of [-1,0,1]) {
          f.box(x+.32*j,0,-2.71,.265,.255,.108,[.89,.194,.019,-17],.064);
        }
        for (const t of both) {
          f.box(x,t*.225,-2.723,1.17,.032,.277,P.alloy);
          for (const i of both) f.beam([x+t*.59,i*.16,-2.636],[x+t*.59,i*.16,-2.69],.048,P.alloy,.048,10);
        }
      }
    }
    // Each half carries one pair of rigid pressure skins. A central
    // reinforcement strap folds around the upper and lower load bearings.
    const panel=(xy,z,d,b,coat,c)=>sheet(f,xy,z,d,b,coat,s,c);
    panel([[.17,-21.7],[41.8,-21.7],[47.6,-15.9],[47.6,15.9],[41.8,21.7],[.17,21.7]],
      1.48,1.27,.09,P.steel);
    panel([[.75,-19.5],[39.8,-19.5],[45.7,-13.6],[45.7,13.2],[39.4,19.5],[.75,19.5]],
      1.76,.49,.11,oxidised);
    for (const t of both) {
      const wing=[[1.4,3.2],[16.4,3.2],[18.8,5.6],[34.8,5.6],[38.8,9.6],
        [38.8,14.4],[36.2,17],[2.5,17],[1.4,15.9]];
      const xy=t===1 ? wing : wing.map(([x,y])=>[x,-y]).reverse();
      // The stepped inside corner separates the two overlapping rib plates.
      panel(xy,2.22,.58,.17,t===1 ? oxidised : P.slate);
      const y=t*18.72;
      f.box(s*18.91,y,2.1,35,1.5,.89,P.steel,.22);
      f.box(s*18.8,y,2.54,29,.37,.25,P.seam,.1);
      f.beam([s*39,t*16,2.4],[s*44,t*11,2.4],.46,bronze);
      for (let k=0;k<8;k++) {
        const x=s*(4+k*3.85);
        f.box(x,y,2.75,.41,.53,.5,P.alloy,.04);
        f.box(x+t*.6,y,2.75,.16,.39,.46,P.steel);
      }
      f.box(s*26,t*16.1,2.26,12,.31,.21,ceramic);
      f.box(s*28,t*15.3,2.27,8,.25,.19,ceramic);
      // Stiffeners and inset inspection covers are grouped at the latches,
      // leaving broad uninterrupted metal around the central pressure seam.
      for (const k of [3.38,4.14,12.12]) {
        f.box(s*k,t*10.1,2.29,.23,12.68,.24,P.steel,.055);
        f.box(s*(k+.095),t*10.1,2.4,.07,12.13,.07,P.alloy);
      }
      for (const k of [6.8,9.1]) {
        const x=s*k;
        f.box(x,t*14.14,2.28,1.9,2.79,.29,P.basalt,.25);
        f.box(x,t*14.14,2.44,1.55,2.51,.18,P.steel,.22);
        f.box(x,t*13.4,2.54,1.09,.13,.12,P.alloy);
      }
      f.box(s*24.1,t*7.44,2.3,7.44,1.45,.33,P.steel,.42);
      for (let k=0;k<8;k++) {
        f.box(s*(21.64+.65*k),t*7.46,2.51,.3,1.11,.18,k%2 ? deck : P.alloy);
      }
      f.box(s*32.94,t*11.4,2.27,7.81,5.81,.18,P.steel,.54);
      f.box(s*32.94,t*11.4,2.36,7.57,5.59,.12,oxidised,.52);
      for (const side of both) {
        const x=s*(32.94+side*2.7);
        f.box(x,t*13.16,2.48,.67,1.11,.22,seal,.12);
        f.box(x,t*13.16,2.64,.13,.81,.15,P.alloy);
      }
    }
    panel([[1,-1.92],[15,-1.92],[18,-4.8],[36,-4.8],[41,-9.6],[44,-9.6],
      [44,9.6],[41,9.6],[36,4.8],[18,4.8],[15,1.92],[1,1.92]],2.03,.41,.13,P.basalt);
    for (const t of both) {
      f.beam([s*1.1,t*2.52,2.56],[s*16,t*2.52,2.56],.83,bronze,.33);
      f.beam([s*15.9,t*2.46,2.56],[s*18.7,t*5.2,2.56],.82,bronze,.34);
      f.beam([s*18.5,t*5.13,2.56],[s*35,t*5.13,2.56],.83,bronze,.34);
    }
    f.box(s*.48,0,2.59,.51,42.4,1.5,P.basalt,.12);
    f.box(s*.52,0,3.37,.31,40,.21,P.alloy,.1);
    f.box(s*6.4,0,2.3,10,2.6,.4,deck,.4);
    for (const t of both) {
      const x=s*(28+t*7.7);
      f.box(x,0,2.21,13,7.36,.62,P.steel,.8);
      f.box(x,0,2.53,12.64,6.83,.22,P.basalt,.67);
      if (t===-1) {
        for (let i=-4;i<=4;i++) f.box(x,i*.69,2.79,11.8,.21,.54,P.steel,.09);
      } else {
        f.box(x,0,2.7,11.93,6.09,.22,deck,.48);
        f.box(x,0,2.85,9.41,3.52,.17,P.steel,.61);
        for (let k=-1;k<=1;k++) {
          f.box(x,k*1.14,3.05,8.48,.48,.31,P.basalt,.11);
          f.box(x,k*1.14,3.18,5.51,.29,.27,bronze);
        }
      }
    }
    f.box(s*17.27,0,2.44,3,2.24,.39,seal,.19);
    f.box(s*17.27,0,2.64,1.75,.27,.25,P.hot);
    f.label(s*5.8,0,2.54,7,1.75,5);
  }
}

// Bake local spill from the inspection lights on the underlying metal.
// Keep a small margin below the -22 branch threshold. Perspective
// interpolation can otherwise move an unlit corner into the beacon branch.
function workLights(f) {
  for (let i=0;i<f.pos.length;i+=3) {
    const w=4*i/3+3;
    if (f.coats[w]!==0) continue;
    const x=Math.abs(f.pos[i]), y=f.pos[i+1], z=f.pos[i+2];
    if (z<-40) {
      f.coats[w]=-22.004;
      continue;
    }
    const along=Math.max(x-41,0);
    const ceiling=1/(1+(along*along+(y-28)**2+(z-29)**2)*.018);
    const track=1/(1+(along*along+(y+29)**2+(z-31)**2)*.026);
    const side=1/(1+((x-52)**2+Math.max(0,Math.abs(y)-11)**2+(z-23)**2)*.037);
    const shutter=1/(1+((x-19)**2+(y-19)**2+(z-5)**2)*.0043);
    const crew=1/(1+((x-84)**2+(y+22)**2+(z-37)**2)*.061);
    const spill=ceiling*.26+track*.3+side*.19+shutter*.42+crew*.51;
    f.coats[w]=-22.004-spill*(.65+.35*Math.abs(f.normals[i+2]));
  }
}

// Everything outside the 149 x 82 m flange belongs to gatehouse.py.
export function apron(f) {
  shutter(f);
  if (f.detail) {
    f.formedCorners=f.pos.length/3;
    for (const s of both) serviceWall(f,s);
  }
  workLights(f);
}

export function leaf(f) {
  shutter(f);
  f.formedCorners=f.pos.length/3;
  leafMechanisms(f,f.name.startsWith('LeafL') ? -1 : 1);
  workLights(f);
}
