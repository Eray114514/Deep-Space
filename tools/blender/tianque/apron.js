// The forward exchange. All dimensions below are local to the threshold.
// Large structure is built from the rear flange through an open, tapered
// service trench, then folded back inside to meet the closed pressure door.
import { P } from './fabrication.js';
import { serviceWall, leafMechanisms, galleryFitout } from './lock-equipment.js';

const both = [-1,1];
const bronze = [.253,.119,.047,0];
const oxidised = [.108,.142,.159,0];
const ceramic = [.357,.369,.35,0];
const seal = [.006,.009,.012,0];
const deck = [.086,.081,.079,0];
const orange = [.36,.105,.034,0];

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

function duct(f,pts,diameter,paint,n=8) {
  for (let k=1;k<pts.length;k++) {
    f.beam(pts[k-1],pts[k],diameter,paint,diameter,n);
  }
}

// Terminal cheeks taper backwards towards the main pressure hull, leaving
// deep exterior wells between the shuttle cassette and the approach galleries.
function forebody(f,xl) {
  const cut=xl ? [31,31,25,25] : [17,17,14,14];
  const throat = xl ? [957,485,36,[103,103,84,84],5] : [435,231,-74,[39,39,58,58],-7];
  const rim = xl ? 592 : 421;
  if (!f.detail) {
    const z=xl ? -614 : -461;
    const c=xl ? -39 : -60;
    const p=shell(f,[
      [1190,695,z,[153,153,119,119],c],
      [1154,648,z+124,[131,131,112,112],c,P.slate],
      [1116,619,z+136,[128,128,95,95],c,P.steel],
      [1090,585,z+201,[121,121,96,96],c+18,P.blue],
      [1075,569,z+204,[115,115,96,96],c+17,P.seam],
      [1066,556,z+218,[109,109,91,91],c+18,P.steel],
      [1010,515,z+247,[111,111,85,85],c+18,P.alloy],
      [...throat, [P.basalt,P.slate,P.steel,P.steel,P.basalt,P.steel,P.steel,P.slate]],
    ]);
    const q=shell(f,[[xl ? 661:209,xl ? 363:114,11,cut,0]]);
    f.join(p,q,P.basalt);
    for (const s of both) {
      f.hull([[z+51,s*500,c-23,195,438,81],[z+188,s*513,c,185,422,56],
        [z+296,s*(rim+55),c+11,149,334,30],[xl ? 40 : -128,s*rim,0,133,259,34]],
      [P.steel,P.slate,P.blue,P.steel,P.alloy,P.blue,P.ivory,P.slate],P.steel);
      if (!xl) continue;
      f.beam([s*464,153,z+151],[s*rim,114,xl ? 11 : -113],104,P.ivory,86);
      f.beam([s*499,-265,z+82],[s*rim,-86,xl ? 16 : -121],111,P.slate,92);
    }
    return;
  }
  for (const s of both) {
    const x0=xl ? 494 : 167;
    const z0=xl ? 29 : -88;
    const z1=xl ? 38 : -135;
    for (const t of both) {
      const y=t*(xl ? 90 : 45);
      const a=[s*x0,y,z0], b=[s*rim,t*66,z1];
      f.beam(a,b,13,P.blue,34);
      f.beam([a[0],y+19,z0-5],[b[0],b[1]+19,z1-5],8,P.alloy,11);
      for (let i=0;i<3;i++) {
        const yy=y-9+i*9;
        duct(f,[[s*(x0-23),yy,z0-68],[s*(x0-23),yy,z0+1],[s*x0,yy,z0+22],
          [s*rim,b[1]-9+i*9,z1+22]],i===2 ? 3.2 : 5.9,i===2 ? bronze : P.steel);
      }
    }
    if (!xl) {
      for (let i=0;i<10;i++) {
        const y=-101+i*21;
        f.beam([s*150,y,-156],[s*421,y*.78,-202],5,P.steel,10);
      }
      for (let i=0;i<8;i++) {
        const x=177+i*33, z=-88-i*6;
        f.beam([s*x,-45,z],[s*(x+33),51,z-6],5,oxidised,9);
        f.beam([s*x,-45,z+21],[s*x,54,z+21],2.7,P.steel,17);
      }
      f.at(s*321,9,-143,-s*.145,()=>{
        sheet(f,oct(0,0,133,63,[13,18,4,8]),23,116,2,P.slate);
        f.box(0,11,26,125,17,7,P.glass,2);
        f.box(0,21,28,133,4,23,ceramic,1);
        for (let i=0;i<8;i++) f.box(-57+16*i,11,30,1,18,2,P.seam);
      });
    }
    // Exchange tower: elevators run through this shaft to the cargo docks.
    f.at(s*rim,0,z1+12,0,()=>{
      sheet(f,oct(0,0,125,246,[22,22,32,32]),8,51,2,P.slate);
      sheet(f,oct(0,0,113,214,[16,16,27,27]),12,7,1,P.seam);
      for (let j=-3;j<=3;j++) {
        f.box(0,j*26,13,97,19,3,j<2 ? P.atrium : P.office,1.3);
        f.box(0,j*26+10,17,105,4,17,P.alloy,1);
      }
      for (let i=-3;i<=3;i++) f.box(i*15,0,21,1.4,184,9,P.steel);
      for (const t of both) {
        f.beam([t*52,-95,16],[t*52,92,16],7,P.steel,25);
        f.beam([t*53,84,29],[t*53,67,29],1.3,P.white);
      }
    });
  }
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
  workLights(f,1);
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

function shutter(f,xl) {
  const [w,h]=xl ? [360,160] : [96,44];
  const r=xl ? 3.6 : 1;
  if (!f.detail) {
    const end=shell(f,[
      [xl ? 661:209,xl ? 363:114,11,xl ? [31,31,25,25] : [17,17,14,14],0],
      [w+53*r,h+38*r,20*r,[10*r,10*r,14*r,14*r],0,P.steel],
      [w+42*r,h+32*r,22*r,10*r,0,P.blue],
      [w+31*r,h+24*r,27*r,11*r,0,deck],
      [w+18*r,h+18*r,28*r,11*r,0,oxidised],
      [w+16*r,h+16*r,28.6*r,10*r,0,ceramic],
      [w+11*r,h+11*r,28.6*r,9*r,0,bronze],
      [w+10*r,h+10*r,27.8*r,9*r,0,P.steel],
      [w+9*r,h+9*r,26*r,8*r,0,seal],
      [w+8*r,h+8*r,25*r,8*r,0,P.alloy],
      [w+7*r,h+7*r,24*r,8*r,0,P.slate],
      [w+7*r,h+7*r,9*r,8*r,0,deck],
      [w+4*r,h+4*r,8*r,7*r,0,P.steel],
      [w+3*r,h+3*r,5*r,7*r,0,seal],
      [w,h,1,6*r,0,P.steel],
    ]);
    if (xl) f.face(end,seal);
    else {
      // The A01 aperture continues into the pressure lock. Return the skin
      // back to the interior wall, leaving both pockets clear for the leaves.
      shell(f,[[96,44,1,6,0],[96,44,-.98,6,0,seal],[102,50,-.98,6,0,P.steel]]);
    }
    return;
  }
  const moving=f.name.startsWith('Leaf');
  if (!moving) for (let i=0;i<4;i++) {
    const z=9*r+i*4.86*r;
    const lip=(i===0 ? 2 : 5)*r;
    shell(f,[
      [w+8*r,h+8*r,z,8*r,0],
      [w+lip,h+lip,z+.6*r,8*r,0,i===0 ? bronze : P.steel],
      [w+lip,h+lip,z+1.5*r,8*r,0,P.basalt],
      [w+8*r,h+8*r,z+1.75*r,8*r,0,i===3 ? P.alloy : P.slate],
    ]);
  }
  for (const s of moving ? [f.name.startsWith('LeafL') ? -1 : 1] : both) {
    const edge=w/2;
    if (!moving) for (let j=-1;j<=1;j++) {
      f.box(s*(edge+4.4*r),j*11*r,27*r,.85*r,7*r,2*r,P.steel,.3*r);
      f.box(s*(edge+4.4*r),j*11*r,28.2*r,.26*r,3.8*r,.55*r,P.ice);
    }
    if (!xl && !moving) { lockFrame(f,s); continue; }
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
    const a=xl ? 3.75 : 1;
    const panel=(xy,z,d,b,coat,c)=>sheet(f,xy.map(([x,y])=>[a*x,y*r]),z*r,d*r,b*r,coat,s,c);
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
      const y=t*18.72*r;
      f.box(s*18.91*a,y,2.1*r,35*a,1.5*r,.89*r,P.steel,.22*r);
      f.box(s*18.8*a,y,2.54*r,29*a,.37*r,.25*r,P.seam,.1*r);
      f.beam([s*39*a,t*16*r,2.4*r],[s*44*a,t*11*r,2.4*r],.46*r,bronze);
      for (let k=0;k<8;k++) {
        const x=s*(4+k*3.85)*a;
        f.box(x,y,2.75*r,.41*r,.53*r,.5*r,P.alloy,.04*r);
        f.box(x+t*.6,y,2.75*r,.16*r,.39*r,.46*r,P.steel);
      }
      f.box(s*26*a,t*16.1*r,2.26*r,12*a,.31*r,.21*r,ceramic);
      f.box(s*28*a,t*15.3*r,2.27*r,8*a,.25*r,.19*r,ceramic);
      // Stiffeners and inset inspection covers are grouped at the latches,
      // leaving broad uninterrupted metal around the central pressure seam.
      for (const k of [3.38,4.14,12.12]) {
        f.box(s*k*a,t*10.1*r,2.29*r,.23*r,12.68*r,.24*r,P.steel,.055*r);
        f.box(s*(k+.095)*a,t*10.1*r,2.4*r,.07*r,12.13*r,.07*r,P.alloy);
      }
      for (const k of [6.8,9.1]) {
        const x=s*k*a;
        f.box(x,t*14.14*r,2.28*r,1.9*r,2.79*r,.29*r,P.basalt,.25*r);
        f.box(x,t*14.14*r,2.44*r,1.55*r,2.51*r,.18*r,P.steel,.22*r);
        f.box(x,t*13.4*r,2.54*r,1.09*r,.13*r,.12*r,P.alloy);
      }
      f.box(s*24.1*a,t*7.44*r,2.3*r,7.44*r,1.45*r,.33*r,P.steel,.42*r);
      for (let k=0;k<8;k++) {
        f.box(s*(21.64+.65*k)*a,t*7.46*r,2.51*r,.3*r,1.11*r,.18*r,k%2 ? deck : P.alloy);
      }
      f.box(s*32.94*a,t*11.4*r,2.27*r,7.81*r,5.81*r,.18*r,P.steel,.54*r);
      f.box(s*32.94*a,t*11.4*r,2.36*r,7.57*r,5.59*r,.12*r,oxidised,.52*r);
      for (const side of both) {
        const x=s*(32.94+side*2.7)*a;
        f.box(x,t*13.16*r,2.48*r,.67*r,1.11*r,.22*r,seal,.12*r);
        f.box(x,t*13.16*r,2.64*r,.13*r,.81*r,.15*r,P.alloy);
      }
      if (xl) {
        for (let j=0;j<4;j++) {
          const x=s*(14.7+j*3.41)*a;
          f.box(x,t*10.57*r,2.3*r,3.24*r,3.72*r,.34*r,P.steel,.42*r);
          f.box(x,t*10.57*r,2.52*r,2.91*r,3.46*r,.22*r,P.slate,.39*r);
          f.box(x,t*10.57*r,2.66*r,2.17*r,2.3*r,.14*r,j===1 ? P.alloy : oxidised,.32*r);
        }
      }
    }
    panel([[1,-1.92],[15,-1.92],[18,-4.8],[36,-4.8],[41,-9.6],[44,-9.6],
      [44,9.6],[41,9.6],[36,4.8],[18,4.8],[15,1.92],[1,1.92]],2.03,.41,.13,P.basalt);
    for (const t of both) {
      f.beam([s*1.1*a,t*2.52*r,2.56*r],[s*16*a,t*2.52*r,2.56*r],.83*r,bronze,.33*r);
      f.beam([s*15.9*a,t*2.46*r,2.56*r],[s*18.7*a,t*5.2*r,2.56*r],.82*r,bronze,.34*r);
      f.beam([s*18.5*a,t*5.13*r,2.56*r],[s*35*a,t*5.13*r,2.56*r],.83*r,bronze,.34*r);
    }
    f.box(s*.48*a,0,2.59*r,.51*a,42.4*r,1.5*r,P.basalt,.12*r);
    f.box(s*.52*a,0,3.37*r,.31*a,40*r,.21*r,P.alloy,.1*r);
    f.box(s*6.4*a,0,2.3*r,10*a,2.6*r,.4*r,deck,.4*r);
    for (const t of both) {
      const x=s*(28+t*7.7)*a;
      f.box(x,0,2.21*r,13*a,7.36*r,.62*r,P.steel,.8*r);
      f.box(x,0,2.53*r,12.64*a,6.83*r,.22*r,P.basalt,.67*r);
      if (t===-1) {
        for (let i=-4;i<=4;i++) f.box(x,i*.69*r,2.79*r,11.8*a,.21*r,.54*r,P.steel,.09*r);
      } else {
        f.box(x,0,2.7*r,11.93*a,6.09*r,.22*r,deck,.48*r);
        f.box(x,0,2.85*r,9.41*a,3.52*r,.17*r,P.steel,.61*r);
        for (let k=-1;k<=1;k++) {
          f.box(x,k*1.14*r,3.05*r,8.48*a,.48*r,.31*r,P.basalt,.11*r);
          f.box(x,k*1.14*r,3.18*r,5.51*a,.29*r,.27*r,bronze);
        }
      }
    }
    f.box(s*17.27*a,0,2.44*r,3*a,2.24*r,.39*r,seal,.19*r);
    f.box(s*17.27*a,0,2.64*r,1.75*a,.27*r,.25*r,P.hot);
    f.label(s*5.8*a,0,2.54*r,7*a,1.75*r,5);
  }
}

// A service walk is 2.38 m deep, with a toe plate, handrail and interrupted
// safety rail. Scale the number of segments, not the height, on the XL bay.
function catwalk(f,x,y,z,length,side=1) {
  const x0=x-length/2, x1=x+length/2;
  const n=Math.ceil(length/2.95);
  f.box(x,y,z-1,length,.35,2.38,P.steel,.12);
  f.box(x,y+.13,z+.16,length,.37,.11,P.alloy);
  for (const h of [.65,1.22]) f.beam([x0,y+h,z],[x1,y+h,z],.085,h>1?bronze:P.alloy);
  for (let i=0;i<=n;i++) {
    const xx=x0+i*length/n;
    f.box(xx,y+.57,z,.105,1.36,.1,i%4===0 ? bronze : P.alloy);
    if (i%2===0) {
      f.beam([xx,y-1.6,z-2.31],[xx,y-.22,z],.17,P.steel);
      if (i%4===0) f.box(xx,y-.14,z+.15,.81,.08,.08,P.gold);
    }
  }
  for (const x of [x0,x1]) {
    f.beam([x,y+1.22,z],[x,y+1.22,z-2.22],.093,bronze);
    f.beam([x,y,z-2.22],[x,y+1.22,z-2.22],.12,P.steel);
  }
  f.box(x+side*(length*.5-2),y+1.63,z-2.4,1.83,3.49,.62,deck,.24);
  f.box(x+side*(length*.5-2),y+1.52,z-2.02,1.61,3.06,.22,P.slate,.19);
  f.box(x+side*(length*.5-2),y+3.19,z-1.96,1.21,.1,.16,P.ice);
  f.box(x+side*(length*.5-2),y+2.01,z-1.81,.61,.45,.11,seal,.08);
}

// Bellows are protected behind a profiled cowl. Each guide carries a pair
// of segmented sliding blocks and two machined V tracks.
function guide(f,s,r) {
  const x= s*49;
  f.at(x*r,0,0,0,()=>{
    const strut=(xy,z,d,b,coat)=>sheet(f,xy.map(([x,y])=>[x*r,y*r]),z*r,d*r,b*r,coat,s);
    strut([[5,-16],[11,-22],[19,-22],[19,19],[15,26],[4,20]],23,13,.4,P.basalt);
    strut([[6,-13],[9,-16],[14,-16],[14,20],[9,20],[6,17]],28.6,6,.45,P.steel);
    for (const i of [6.8,11.3]) {
      duct(f,[[s*i*r,-16*r,29*r],[s*i*r,17.9*r,29*r]],.63*r,P.alloy,10);
      f.box(s*i*r,0,28.5*r,1.2*r,35*r,.7*r,seal,.12*r);
    }
    for (const t of both) {
      f.box(s*9.1*r,t*12.1*r,29*r,7.44*r,6.12*r,3.19*r,P.steel,.82*r);
      f.box(s*9.1*r,t*12.1*r,30.67*r,6.79*r,4.7*r,.59*r,P.alloy,.61*r);
      f.box(s*9.1*r,t*12.1*r,31.1*r,6*r,3.92*r,.61*r,P.slate,.51*r);
      for (let i=0;i<6;i++) f.box(s*9.1*r,(t*12.1-1.62+i*.61)*r,31.48*r,4.33*r,.26*r,.46*r,deck,.1*r);
      for (let j=0;j<2;j++) {
        const xx=(s*9.1-2.62+5.24*j)*r;
        f.box(xx,t*12.1*r,31.49*r,.32*r,2.55*r,.31*r,P.steel,.08*r);
        f.box(xx,t*12.44*r,31.7*r,.14*r,.54*r,.12*r,P.gold);
      }
    }
    for (let j=-8;j<=8;j++) f.box(s*9.1*r,j*.95*r,28.93*r,2.7*r,.42*r,.74*r,P.basalt);
    strut([[12,-17],[16,-22],[20,-22],[22,-18],[22,25],[18,29],[12,21]],32,14,.64,oxidised);
    strut([[13,-16],[15,-18],[17,-16],[17,22],[13,18]],32.82,1,.28,ceramic);
    strut([[13,-16],[15,-18],[17,-16],[17,-9],[13,-9]],32.95,.36,.15,orange);
    for (const t of both) {
      strut(oct(15,t*8,1.47,1.97,.23),33.01,.22,.07,P.basalt);
      for (const q of both) f.box(s*(15+q*.4)*r,t*8*r,33.15*r,.18*r,1.29*r,.17*r,P.alloy);
    }
    for (let i=0;i<3;i++) {
      const q=18.5+i*1.1;
      duct(f,[[s*q*r,-14*r,32*r],[s*q*r,-10*r,33.3*r],[s*q*r,17*r,33.3*r],
        [s*q*r,19*r,32*r]],.46*r,i===1 ? bronze : P.steel);
      for (const y of [-7,6,9,13]) f.box(s*q*r,y*r,33.3*r,.67*r,.27*r,.66*r,P.alloy);
    }
  });
}

function controlDeck(f,r) {
  // A continuous overhung visor, recessed clerestory and structural keystone
  // form the upper edge of the dock. The corner cuts follow shutter guides.
  const plate=(xy,z,d,b,c)=>sheet(f,xy.map(([x,y])=>[x*r,y*r]),z*r,d*r,b*r,c);
  plate([[-52,28.5],[52,28.5],[66,42.5],[66,49],[52,57],[-69,57],[-69,45.5]],
    25,24,1.3,deck);
  plate([[-51,30.5],[51,30.5],[59,38.5],[59,44],[-61,44],[-61,40.5]],
    29,7,.6,P.steel);
  plate([[-68,42],[68,42],[76,52],[72,61],[51,66],[-64,66],[-77,57],[-77,51]],
    42,44,1.4,oxidised);
  plate([[-70,44],[70,44],[76,50],[73,54],[-76,54],[-76,50]],
    44,4,.65,P.pearl);
  plate([[-59,54.9],[62,54.9],[66,58.9],[56,64],[-60,64],[-65,59]],
    42.8,3,.44,P.alloy);
  for (const s of both) {
    f.beam([s*50*r,28.6*r,25*r],[s*65*r,42.5*r,38*r],3*r,P.slate,2.5*r);
    f.beam([s*51*r,28.1*r,25*r],[s*63*r,41.5*r,37*r],.66*r,bronze,1.1*r);
    f.box(s*51*r,44*r,44.9*r,14*r,.71*r,1.1*r,bronze,.25*r);
    f.box(s*51*r,45*r,44.91*r,13*r,.31*r,1.07*r,P.slate,.13*r);
    for (let j=0;j<3;j++) {
      const x=s*(18+j*7.46)*r;
      f.box(x,51*r,44.21*r,6.85*r,2.84*r,.61*r,P.alloy,.39*r);
      f.box(x,51*r,44.52*r,6.32*r,2.14*r,.25*r,P.steel,.25*r);
      for (let k=0;k<4;k++) f.box(x,(50.27+k*.47)*r,44.73*r,5.98*r,.26*r,.34*r,oxidised);
    }
    for (const j of [16,36.3,58.4]) {
      f.box(s*j*r,58.64*r,42.98*r,.44*r,7.36*r,.49*r,deck,.12*r);
      f.box(s*j*r,55.86*r,43.32*r,1.42*r,.69*r,1.1*r,oxidised,.21*r);
    }
    f.box(s*41.11*r,49.34*r,44.33*r,8*r,8.48*r,.95*r,deck,.83*r);
    f.box(s*41.11*r,49.76*r,44.91*r,6.81*r,6.46*r,.54*r,P.slate,.62*r);
    f.box(s*41.11*r,51.57*r,45.21*r,5.67*r,.94*r,.44*r,P.alloy,.18*r);
    for (let j=0;j<3;j++) {
      f.box(s*(39.42+j*1.67)*r,48.76*r,45.28*r,.94*r,2.61*r,.45*r,P.steel,.11*r);
      f.box(s*(39.42+j*1.67)*r,48.76*r,45.54*r,.61*r,2.08*r,.24*r,j===1 ? bronze : P.alloy,.06*r);
    }
    f.box(s*52*r,51.4*r,44.22*r,10.12*r,.31*r,.51*r,deck);
    f.box(s*51*r,50.4*r,44.22*r,8.21*r,.17*r,.53*r,P.alloy);
    f.box(s*51*r,49.7*r,44.22*r,8.21*r,.17*r,.53*r,P.alloy);
    // Two pairs of articulated forks carry the leading edge of the roof.
    for (let j=0;j<2;j++) {
      const x=s*(61.8+j*4.3)*r;
      f.beam([x,43.74*r,45*r],[x,54*r,45*r],2.18*r,P.steel,2.8*r);
      f.beam([x,45*r,46.51*r],[x,53*r,46.51*r],1.29*r,oxidised,1.6*r);
      f.beam([x,43.74*r,45*r],[x,40*r,35*r],2.18*r,P.steel,2.8*r);
      f.beam([x,54*r,45*r],[x,59*r,32*r],2.18*r,P.steel,2.8*r);
      f.box(x,44.7*r,46.7*r,.8*r,.54*r,.49*r,P.gold,.08*r);
    }
  }
  f.box(0,37.16*r,30*r,91*r,7*r,2.8*r,seal,.81*r);
  const n=Math.round(24*r);
  for (let i=0;i<n;i++) {
    const x=(i+.5-n/2)*88*r/n;
    f.box(x,37.19*r,31.45*r,88*r/n-.16,6.1*r,.47*r,i%7<2 ? P.atrium : P.glass,.14);
    f.box(x-44*r/n,37.18*r,31.71*r,.14,6.54*r,.71,P.steel);
    if (i%5===1) f.beam([x,32.58*r,30.5*r],[x,42*r,36*r],.64,P.alloy,1.12);
    f.box(x,37.31*r,32.36*r,.131,6.46*r,.74,deck);
  }
  for (let k=0;k<Math.round(r*2);k++) {
    f.box(0,(34.2+6/(2*r)*k)*r,31.81*r,89*r,.19,.86,P.slate);
  }
  f.box(0,33.2*r,31*r,94*r,.87*r,4.64*r,P.slate,.34*r);
  f.box(0,40.72*r,33*r,97*r,1.31*r,8*r,oxidised,.54*r);
  f.box(0,49*r,44.12*r,23.76*r,6.48*r,1.03*r,deck,.51*r);
  f.label(0,49*r,44.7*r,22*r,5.5*r,6);
  for (let k=-4;k<=4;k++) {
    const x=k*10.53*r;
    f.box(x,30.26*r,30*r,5.03*r,1.27*r,3.28*r,P.basalt,.31*r);
    f.box(x,30.2*r,31.8*r,3.94*r,.76*r,.84*r,seal);
    for (const s of both) f.box(x+s*.87*r,30.1*r,32.26*r,1.46*r,.21*r,.21*r,P.white);
  }
  catwalk(f,-17*r,32.47*r,34.21*r,46*r);
}

function portMachinery(f,s,r) {
  // A recessed gantry well on the port side, a single long painted
  // pressure cheek and allocation stencil on the starboard side.
  const plate=(xy,z,d,b,c)=>sheet(f,xy.map(([x,y])=>[x*r,y*r]),z*r,d*r,b*r,c,s);
  const foot= r>1 ? 2 : 43;
  plate([[68,-37],[91,-37],[105,-23],[105,23],[94,34],[71,34],[68,28]],
    19,19+foot,.63,P.steel);
  plate(oct(85,1,32,63,[6,9,3,7]),22,4,.75,P.basalt);
  plate(oct(86,1,27,56,[5,6,3,5]),23,1.6,.41,seal);
  if (s>0) {
    plate([[68.8,-25],[73.8,-30],[91,-30],[95,-26],[95,25],[89,31],[68.8,31]],
      32,18,1.12,P.blue);
    plate(oct(81,6,22,44,[3,3,6,2]),32.51,1.1,.19,oxidised);
    f.label(81*r,9*r,32.56*r,20*r,20*r,r===1 ? 0 : 7);
    f.box(81*r,-3*r,32.74*r,19*r,.19*r,.32*r,bronze);
    f.box(78*r,-4*r,32.74*r,13*r,.18*r,.32*r,ceramic);
    for (let i=0;i<6;i++) f.box((70.9+i*.73)*r,-6*r,32.74*r,.42*r,1.82*r,.34*r,bronze);
    plate(oct(81,-11.6,17,4.8,1.32),32.92,1.1,.14,P.basalt);
    for (let i=0;i<9;i++) f.box((75.1+i*1.46)*r,-11.71*r,33*r,.74*r,4*r,.36*r,P.steel);
    plate(oct(81.3,-22,19,7.67,[.69,2,2,.69]),32.7,1.5,.16,P.slate);
    f.box(80*r,-22*r,32.95*r,11*r,2.1*r,.79*r,P.basalt,.31*r);
    for (let i=0;i<7;i++) f.box((76+i*1.34)*r,-22*r,33.39*r,.72*r,.88*r,.22*r,i===0 ? P.gold : bronze);
  } else {
    for (let i=0;i<5;i++) {
      const x=75.7+i*2.52, d=i<2 ? 1.97 : 1.32;
      duct(f,[[-x*r,-27*r,21*r],[-x*r,-21*r,27*r],[-x*r,17*r,27*r],
        [-(x+3)*r,20*r,27*r],[-(x+3)*r,24*r,27*r],[-(x+3)*r,30*r,21*r]],
      d*r,i===2 ? bronze : P.alloy,10);
      for (const h of [-18,-11,-5,-3,6,13]) {
        f.beam([-x*r,h*r,27*r],[-x*r,(h+.49)*r,27*r],(d+.28)*r,P.steel,(d+.28)*r,10);
      }
    }
    for (let i=-1;i<=1;i++) {
      const y=12.4*i;
      f.beam([-71*r,(y-4)*r,29*r],[-79*r,(y+4)*r,32*r],.83*r,P.steel);
      f.beam([-79*r,(y+4)*r,32*r],[-96*r,(y+4)*r,26*r],1.22*r,P.slate);
      f.beam([-80*r,(y+4)*r,32*r],[-80*r,(y+4)*r,27*r],2*r,P.alloy,2*r,8);
      f.box(-80*r,(y+4)*r,33.42*r,.73*r,.73*r,.46*r,P.copper,.11*r);
    }
    plate(oct(90,2,8,48,[1,3,1,2]),33,11,.48,ceramic);
    plate(oct(90,-6,5.62,21,[1,2,.73,1]),33.41,.7,.21,deck);
    for (let i=0;i<8;i++) f.box(-90*r,(3-i*2.52)*r,33.54*r,4.7*r,1.96*r,.46*r,P.slate,.35*r);
    plate(oct(90,14,6.7,10,[.4,1.2,1.1,.4]),33.43,1.7,.28,orange);
    f.label(-90*r,14*r,33.49*r,6.36*r,6.36*r,1);
  }
  plate([[96,-37],[102,-37],[109,-30],[109,39],[102,46],[96,46]],
    30,30+foot,.83,P.slate);
  f.box(102*s*r,8*r,30*r,8*r,70*r,4*r,P.seam,.61*r);
  for (let i=-3;i<=3;i++) {
    const y=7+i*9;
    f.beam([s*99*r,(y-4)*r,32*r],[s*105*r,(y+4)*r,32*r],.74*r,P.alloy,.89*r);
    f.box(s*102*r,y*r,31.76*r,4.8*r,4.15*r,1.09*r,i===2 ? bronze : P.basalt,.63*r);
    if (i===-2 || i===2) f.box(s*102*r,y*r,32.54*r,.89*r,.49*r,1.75*r,P.hot);
  }
  for (const t of both) f.box((102+t*3.1)*s*r,8*r,33*r,.93*r,72*r,2.6*r,P.steel);
  catwalk(f,s*81*r,-27.42*r,34.31*r,23.28*r,s);
}

function sill(f,r,xl) {
  const panel=(xy,z,d,b,c)=>sheet(f,xy.map(([x,y])=>[x*r,y*r]),z*r,d*r,b*r,c);
  panel([[-60,-31],[60,-31],[40,-52],[-40,-52]].reverse(),23,44,.8,P.slate);
  panel([[-56,-32],[56,-32],[50,-37],[-50,-37]].reverse(),33,11,.76,oxidised);
  panel(oct(0,-29.4,87,6.1,[2,2,.8,.8]),30,9,.48,deck);
  panel(oct(0,-29.5,83,4.2,[1,1,.6,.6]),30.44,1,.29,P.basalt);
  for (const t of both) {
    for (let k=0;k<4;k++) {
      const x=t*(6+9.5*k)*r;
      f.box(x,-29.37*r,30.65*r,8*r,3.31*r,1.25*r,P.steel,.43*r);
      f.box(x,-29.37*r,31.44*r,6.8*r,1.48*r,.59*r,seal,.28*r);
      f.box(x,-29.37*r,31.78*r,3.47*r,.22*r,.55*r,k===0 ? P.gold : P.white);
      for (const q of both) {
        f.box(x+q*3.1*r,-29.37*r,31.81*r,.27*r,1.64*r,.68*r,P.slate,.05*r);
        f.box(x+q*1.72*r,-30.68*r,31.28*r,1.41*r,.17*r,.45*r,P.alloy);
      }
    }
    const ramp=[[42,-27],[58,-11],[65,-11],[65,-32],[59,-38],[44,-38]].reverse();
    const profile=ramp.map(([x,y])=>[x*r,y*r]);
    sheet(f,profile,31*r,21*r,.46*r,oxidised,t);
    f.beam([t*42*r,-25.5*r,31*r],[t*54.5*r,-13*r,31*r],1.28*r,P.amber,.51*r);
    const x=t*61;
    // The deck starts at a structural clevis. Light slots mark the usable
    // length of the guide rail, whose carriage returns underneath the deck.
    const tip=xl ? 86 : 53;
    f.hull([[-2*r,x*r,-36*r,19*r,16*r,2.7*r],
      [31*r,x*r,-36*r,16*r,13*r,1.7*r],
      [(tip-11)*r,x*r,-33*r,8.1*r,8*r,1.12*r],
      [tip*r,x*r,-32*r,5.1*r,5.2*r,.82*r]],
    [P.blue,P.steel,P.slate,P.alloy,P.steel,P.steel,P.slate,P.steel],P.basalt);
    for (const j of both) {
      f.beam([(x+j*4.8)*r,-30*r,25*r],[(x+j*1.6)*r,-29.6*r,tip*r],1.09*r,oxidised,.86*r);
      f.beam([(x+j*4.8)*r,-29.51*r,25*r],[(x+j*1.6)*r,-29.13*r,tip*r],.36*r,P.alloy,.24*r);
    }
    f.beam([x*r,-29*r,26*r],[x*r,-29*r,tip*r],1.32*r,P.steel,.65*r);
    const n=xl ? 18 : 6;
    for (let j=0;j<n;j++) {
      const z=28+(tip-28)*j/n;
      f.box(x*r,-28.61*r,z*r,.49*r,.36*r,1.53*r,j%5 ? P.white : P.gold,.09*r);
    }
    f.box(x*r,-32*r,tip*r,4.17*r,4*r,.65*r,P.alloy,.52*r);
    f.box(x*r,-32*r,(tip+.3)*r,3.38*r,2.91*r,.6*r,deck,.31*r);
    f.box(x*r,-31*r,(tip+.68)*r,1.42*r,.22*r,.36*r,P.strobe);
    for (let i=0;i<4;i++) f.box(x*r,(-32.8+i*.4)*r,(tip+.68)*r,2.4*r,.17*r,.31*r,P.steel);
  }
  for (let i=0;i<8;i++) {
    const x=(i-3.5)*9*r;
    f.beam([x,-37*r,30*r],[x,-50*r,15*r],1.8*r,deck,2.2*r);
    f.box(x,-39*r,27*r,.81*r,.3*r,.94*r,i%3 ? P.steel : P.gold);
  }
}

// The return galleries form a suspended transfer route between the end lifts
// and the doors. The front chord is darker than its flanges. Small access
// platforms, covers and overhead manifolds are carried by the same frame.
function transferDeck(f,s) {
  const x = n => s*n;
  const carrier = [[-205,x(329),8,165,161,22],[-144,x(265),8,157,150,26],
    [-83,x(229),6,139,145,27],[-27,x(165),0,123,128,24],[4,x(149),0,99,112,16]];
  f.hull(carrier,[P.steel,P.slate,oxidised,P.steel,deck,oxidised,P.slate,P.alloy],P.basalt);
  f.hull([[-99,x(214),-87,84,86,19],[-21,x(125),-57,79,71,13],
    [11,x(108),-42,50,45,9]],P.blue,P.steel);
  f.hull([[-177,x(273),93,92,87,14],[-32,x(157),61,103,65,21],
    [17,x(99),43,58,33,12]],oxidised,P.slate);
  const a=[x(107),52,11], b=[x(323),75,-49];
  f.beam(a,b,13,P.slate,24);
  f.beam([x(107),-52,11],[x(323),-75,-49],13,P.slate,24);
  for (const t of both) {
    for (let k=0;k<4;k++) {
      const y=t*(45+k*3.1);
      const points=[[x(107),y,-15],[x(107),y,19],[x(111),y,22],[x(123),y,22],[x(187),y+8*t,2],[x(322),y+23*t,-39],
        [x(381),y+23*t,-100],[x(400),y+23*t,-147]];
      duct(f,points,k===0 ? 2.82:2.17,k===2 ? bronze:P.alloy);
    }
    const b=[x(78),t*41,3];
    for (let j=0;j<4;j++) {
      const xx=111+j*24;
      f.beam([x(xx),t*36,-25-7*j],[x(xx),t*50,24-7*j],2.42,P.steel);
    }
    f.beam(b,[x(122),t*44,18],6,deck,8);
  }
  for (let i=0;i<9;i++) {
    const xx=121+i*23, zz=13-i*7.2, dy=45+2.6*i;
    f.at(x(xx),0,zz,-s*.29,()=>{
      for (const t of both) {
        f.box(0,t*dy,5,4,19,15,P.steel,.53);
        f.box(0,t*dy,12,2,14,2,P.alloy,.35);
      }
      if (i===0 || i===3 || i===7) {
        f.box(0,0,1,13,dy*2+16,29,P.steel,4);
        f.box(0,0,12,9,dy*2+7,15,oxidised,2.4);
        f.box(0,0,19,6,dy*2-17,2,P.seam,.7);
        for (const q of both) {
          f.beam([q*1.92,-dy+5,20],[q*1.92,dy-5,20],1.11,P.alloy,1.11,8);
          f.beam([q*.66,-dy+6,20],[q*.66,dy-6,20],.74,q===1 ? bronze : P.steel,.74,8);
        }
        for (const y of [-dy+12,-dy+24,-6,9,dy-23,dy-11]) {
          f.box(0,y,20.5,7.2,1.77,2.2,oxidised,.32);
          f.box(0,y,21.7,4.71,.26,.56,P.alloy);
        }
        for (const y of [-27,13]) {
          f.box(-3.1,y,19,3.64,14.18,7.19,P.slate,.8);
          f.box(-3.1,y,22.72,2.7,12.41,.7,deck,.4);
          for (let j=-2;j<=2;j++) {
            f.box(-3.1,y+j*2.15,23.2,1.98,1.71,.57,P.steel,.16);
            if (j===2) f.box(-3.1,y+j*2.15,23.61,1.62,.39,.27,P.gold);
          }
        }
      } else {
        for (const t of both) {
          f.beam([0,t*dy,6],[s*23,-t*3,2],3.7,P.steel,6.6);
          f.beam([0,t*dy,9],[s*23,-t*3,5],1.36,P.alloy,1.71);
        }
      }
      if (i===2 || (i===5 && s>0)) {
        f.box(0,2,12,51,28,21,P.steel,4);
        f.box(0,3,22,47,16,4,i===2 ? P.office : P.hotel,2);
        f.box(0,13,24,49,3,8,P.slate,.57);
        for (let j=0;j<4;j++) f.box(0,j*5-4,24.5,47,2.43,2.3,deck,.21);
        for (let j=-6;j<=6;j++) f.box(j*3.73,2,24.8,.47,21,3.23,P.steel,.11);
        catwalk(f,0,-8.5,25,42,s);
      }
    });
  }
  // Individually collared gas accumulators. The necks are plumbed back into
  // the primary manifold. No external fitting projects across the flight axis.
  for (let j=0;j<3;j++) {
    const xx=x(122+j*12.7), z=12-j*3.7;
    const tube=(y0,y1,d,c)=>f.beam([xx,y0,z],[xx,y1,z],d,c,d,12);
    tube(-26,22,10.38,j===2 ? oxidised : P.slate);
    tube(-28,25,8.4,P.steel);
    tube(-34,29,4.6,P.alloy);
    tube(-19,-16,10.56,bronze);
    for (const y of [-23,-8,14,21]) tube(y,y+1.23,11.44,P.steel);
    f.beam([xx,29,z],[xx,36,z-9],2.84,P.alloy,2.84,8);
    f.beam([xx,36,z-9],[xx,41,z-18],2.84,bronze,2.84,8);
    f.beam([xx,-34,z],[xx,-39,z-7],2.7,P.steel,2.7,8);
    f.beam([xx,-39,z-7],[xx,-42,z-26],2.7,P.steel,2.7,8);
  }
}

// Anchors seat in the gallery and lift tower. All moving-axis hardware
// references the same two centres, including the collar and keeper offsets.
function tie(f,s,t) {
  // The barrel and bearing caps use a continuous turned finish. A service
  // plate pattern is only appropriate on the sheet-metal housing.
  const turned=paint=>[paint[0],paint[1],paint[2],.25];
  const point=(u,h=0,d=0)=>[s*(131+262*u),t*(91+46*u+h),12-90*u+d];
  const tube=(a,b,r,coat,h=0,d=0,n=24)=>f.beam(point(a,h,d),point(b,h,d),r,turned(coat),r,Math.max(20,n));
  for (const end of [0,1]) {
    const [x,y,z]=point(end);
    const c=end ? 59 : 54;
    f.hull([[end ? -192 : -58,x,y-t*19,c+34,78,16],[z-16,x,y-t*8,c+7,56,12],
      [z+11,x,y,c-3,43,10],[z+17,x,y,c-13,35,8]],P.slate,P.blue);
    const pin=(a,b,r,coat)=>f.beam([x,y,z+a],[x,y,z+b],r,turned(coat),r,48);
    pin(16,18.5,31,P.seam);
    pin(18.5,20,28,P.alloy);
    pin(20,21,21,oxidised);
    pin(21,21.6,14,P.steel);
    pin(21.6,22,12,deck);
    pin(22,22.4,10,P.slate);
    pin(22.4,22.8,6,P.steel);
    pin(22.8,23,4,oxidised);
    for (let k=0;k<12;k++) {
      const a=k*Math.PI/6, u=x+12*Math.cos(a), v=y+12*Math.sin(a);
      f.beam([u,v,z+20],[u,v,z+20.28],1.91,turned(P.seam),1.91,12);
      f.beam([u,v,z+20.28],[u,v,z+20.8],1.5,turned(P.steel),1.5,6);
      f.beam([u,v,z+20.8],[u,v,z+20.86],.86,turned(P.basalt),.86,6);
    }
    // The lines terminate in offset manifolds, clear of the bearing seal.
    const [boss,by,bz]=point(end ? .912 : .088,0,24);
    f.box(boss,by,bz-19,12,23,38,P.steel,2);
    f.box(boss,by,bz+1,10.6,20,2,oxidised,1.6);
    f.box(boss,by,bz+2.1,7.8,14,.45,P.seam,.9);
    for (let k=-3;k<=3;k++) {
      f.box(boss,by+k*1.72,bz+2.44,6.8,.82,.59,k===3 ? bronze : P.slate,.15);
    }
  }
  tube(.065,.934,17,P.alloy,0,0,36);
  tube(.076,.455,26,oxidised,0,0,24);
  tube(.464,.54,20,P.steel);
  tube(.738,.93,24,P.slate,0,0,24);
  for (const [u,w,d] of [[.095,.03,30],[.163,.015,28],[.345,.014,28],
    [.425,.036,30],[.53,.014,23],[.742,.028,28],[.886,.026,28]]) {
    tube(u,u+w,d,P.steel,0,0,24);
    tube(u+w*.25,u+w*.56,d+.48,u===.425 ? bronze : P.alloy,0,0,24);
  }
  for (const h of [-4,0,4]) {
    tube(.089,.91,2.1,h===0 ? bronze : P.steel,h,19,12);
    for (const u of [.12,.43,.75,.88]) tube(u-.012,u+.012,3.54,P.alloy,h,19,12);
  }
  for (const u of [.12,.43,.75,.88]) {
    const [x,y,z]=point(u,0,15);
    f.box(x,y,z,3.6,15,14,P.steel,.65);
    f.box(x,y,z+7.5,2.8,14,1.6,oxidised,.43);
    for (const sign of both) f.box(x,y+sign*5,z+8.4,1.3,1.8,.4,P.alloy,.26);
  }
}

// Two inset traffic galleries on the sloping roof. The lower plinths
// disappear into the skin, while the visor projects over the glazing.
function trafficGallery(f,s) {
  const x=s*192;
  f.hull([[-186,x,164,258,54,10],[-128,x,164,247,40,9],
    [-111,x,165,218,25,6],[-104,x,165,206,21,5]],P.slate,P.steel);
  f.box(x,165,-102,199,15,5,seal,3);
  f.box(x,165,-99.6,193,10,2,P.office,1.1);
  for (const t of both) {
    f.box(x,165+8*t,-99,203,3.8,11,oxidised,.89);
    f.box(x,165+8.9*t,-93.32,192,.94,.85,P.alloy,.23);
    f.box(x,165+5.73*t,-97.19,191,.73,3.6,bronze);
    f.box(x+t*99,165,-99,6,14,9,P.steel,1.4);
  }
  for (let j=-8;j<=8;j++) {
    const u=x+j*11.28;
    f.box(u,165,-98.1,j%4 ? .93 : 2.4,12,4,P.steel);
    if (j%4) continue;
    f.hull([[-124,u,177,12,24,2],[-100,u,178,11,17,2],
      [-93,u,177,7,10,1]],P.alloy,deck);
    f.box(u,177,-92.4,5,5,1.8,P.steel,.63);
    f.box(u,177,-91.4,3.3,.81,.39,j===0 ? P.gold : P.white);
  }
  // Two coolant returns from the lift house turn down into the roof.
  for (let i=0;i<2;i++) {
    const y=188+5*i,z=-130-7*i;
    duct(f,[[s*46,y,z-55],[s*46,y,z-12],[s*58,y,z],[s*273,y,z],
      [s*299,y,z-26],[s*299,y,z-67]],3.8,i ? P.alloy : bronze,12);
  }
  for (const u of [81,137,202,265]) {
    f.box(s*u,190,-157,7,17,28,deck,1);
    f.box(s*u,190,-133,5,15,24,P.slate,1);
    f.box(s*u,190,-120,2,9,2,ceramic);
  }
}

function terminalRibs(f) {
  for (const s of both) trafficGallery(f,s);
  for (const t of both) {
    for (const s of both) tie(f,s,t);
    // Main lift house above and below the departure level.
    const tY=82*t;
    f.hull([[-207,0,164*t,644,95,21],[-111,0,102*t,381,67,16],
      [-27,0,tY,193,44,11],[9,0,67*t,140,21,6]],oxidised,P.steel);
    f.hull([[-211,0,t*173,158,131,18],[-79,0,t*111,129,71,16],
      [6,0,t*69,72,29,6],[16,0,t*67,62,18,4]],P.steel,P.slate);
    f.box(0,65*t,18,57,11.2,11,P.seam,1.92);
    f.box(0,65*t,24,48,4.4,3.5,P.glass,.77);
    f.box(0,68.1*t,24,62,2.6,7,P.alloy,.76);
    for (let k=-4;k<=4;k++) f.box(k*5.19,65*t,25.9,.51,5,1.66,P.slate);
    for (let k=0;k<8;k++) {
      const w=71+10*k, z=-10-24*k, y=t*(87+16*k);
      f.box(0,y,z,w,15,21,P.basalt,2.5);
      f.box(0,y+6*t,z,w+8,6,23,oxidised,1.8);
      // The forward lips of the stepped cooling stack are seen almost
      // edge on from the approach. Seat two feed headers on each lip.
      for (const s of both) {
        const x=s*(w/2-5);
        f.box(x,y+5*t,z+10,9,12,7,P.steel,1.3);
        f.box(x,y+5*t,z+14,6,8,2,P.alloy,.74);
        f.box(x,y+5*t,z+15.2,3.9,5,.95,deck,.52);
        if (k<7) {
          for (const j of both) {
            const u=x+j*1.79;
            f.beam([u,y+8*t,z+14],[u+s*5,y+18*t,z-10],2.87,j===1 ? bronze : P.steel,2.87,12);
          }
        }
      }
      f.box(0,y+5.9*t,z+11.7,w-26,3.27,1.1,deck,.46);
      for (let j=-2;j<=2;j++) {
        const span=(w-30)/5;
        f.box(j*span,y+6*t,z+12.37,span-1,2.19,.66,P.slate,.25);
        f.box(j*span,y+6*t,z+12.74,span-2.6,.79,.43,seal);
      }
      f.box(0,y+10*t,z,w-9,3.21,17,k%3 ? P.steel : P.alloy,.74);
      f.box(0,y,z+10.6,w-12,7,.9,P.seam,.8);
      for (const side of both) {
        f.box(side*(w*.5-10),y,z+11,3.5,9,2,P.slate,.5);
        f.box(side*(w*.5-10),y,z+12,2.2,2,.56,k===1 ? P.gold : bronze,.36);
        for (let j=0;j<3;j++) f.box(side*(w*.25-6),y+t*(j*1.7-1.6),z+11.2,w*.5-15,.85,1.2,P.steel,.14);
      }
    }
  }
}

function loadoutBridge(f) {
  // The heavy terminal carries two independent cargo corridors and extends
  // its rail supports into space with a trussed access bridge.
  for (const s of both) {
    f.hull([[-264,s*503,-139,142,171,24],[64,s*432,-154,121,137,19],
      [155,s*380,-139,77,87,13],[307,s*246,-128,51,47,9]],P.slate,P.steel);
    f.beam([s*302,-135,23],[s*292,-126,161],48,oxidised,52);
    f.beam([s*292,-126,161],[s*251,-115,307],28,P.steel,32);
    f.beam([s*302,-105,68],[s*424,-145,72],29,P.slate,31);
    f.hull([[284,s*247,-114,59,48,8],[308,s*246,-112,53,42,7],
      [319,s*246,-112,40,32,5]],P.slate,P.steel);
    f.box(s*246,-112,319,37,29,5,P.slate,4.3);
    f.box(s*246,-112,322,32,24,3,deck,3.2);
    f.box(s*246,-109,324,29,9,2,P.office,1.23);
    f.box(s*246,-104,324,33,1.72,6,P.alloy,.5);
    for (let i=-3;i<=3;i++) {
      f.box(s*246+i*3.68,-109,325,.61,10.26,1.61,P.steel);
      f.box(s*246+i*3.68,-119,324,2.58,5.51,3.64,i===0 ? bronze : P.steel,.37);
    }
    f.beam([s*446,-138,58],[s*289,-124,294],12,P.steel,9);
    f.beam([s*446,-146,58],[s*289,-132,294],4,bronze,4);
    for (let k=0;k<8;k++) {
      const x=s*(437-k*20), y=-139+k*2, z=70+k*30;
      f.beam([x,y-24,z],[x,y+21,z],5.17,P.steel,12.11);
      f.box(x,y+14,z,8.14,9.87,14.91,P.slate,1.21);
    }
    for (const t of both) {
      f.beam([s*303,-101+t*9,88],[s*252,-94+t*9,306],4.7,P.alloy);
      for (let k=0;k<10;k++) {
        const xx=(305-5.2*k)*s, y=-102+k*.8, z=92+k*21;
        f.beam([xx,y+9*t,z],[xx-5.2*s,y-9*t,z+21],2.72,t===1?P.steel:bronze);
        if (t===1 && k%3===0) f.box(xx,y+11,z,4.51,2,3.22,P.hot);
      }
    }
    for (let h=0;h<2;h++) {
      const y=38+h*28;
      f.beam([s*344,y,77],[s*484,y+4,55],25,P.slate,19);
      f.beam([s*346,y,86],[s*485,y+4,64],17.3,P.glass,8);
      for (let k=0;k<11;k++) {
        const xx=s*(348+12*k), z=86-k*1.95;
        f.box(xx,y+.4*k,z,2.5,23,11,P.steel,.67);
      }
    }
    f.beam([s*230,108,52],[s*354,108,52],31,P.slate,63);
    f.beam([s*287,223,42],[s*391,223,42],31,P.steel,69);
    f.beam([s*292,223,24],[s*421,149,-35],28,P.steel,47);
    f.beam([s*334,110,23],[s*461,157,-116],41,P.steel,31);
    for (let k=0;k<4;k++) {
      const x=s*(244+26*k);
      f.beam([x,105,73],[x+54*s,223,56],13,P.slate,25);
      f.beam([x,105,86],[x+54*s,223,69],4,bronze,7);
    }
  }
}


// Bake local spill from the inspection lights on the underlying metal.
// Keep a small margin below the -22 branch threshold. Perspective
// interpolation can otherwise move an unlit corner into the beacon branch.
function workLights(f,r) {
  for (let i=0;i<f.pos.length;i+=3) {
    const w=4*i/3+3;
    if (f.coats[w]!==0) continue;
    const x=Math.abs(f.pos[i])/r, y=f.pos[i+1]/r, z=f.pos[i+2]/r;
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

function build(f,xl) {
  const r=xl ? 3.6 : 1;
  forebody(f,xl);
  shutter(f,xl);
  if (f.detail) {
    if (xl) loadoutBridge(f);
    else {
      for (const s of both) transferDeck(f,s);
      terminalRibs(f);
    }
    for (const s of both) {
      guide(f,s,r);
      portMachinery(f,s,r);
    }
    controlDeck(f,r);
    sill(f,r,xl);
  }
  if (f.detail && !xl) {
    f.formedCorners=f.pos.length/3;
    for (const s of both) {
      serviceWall(f,s);
      galleryFitout(f,s);
    }
  }
  workLights(f,r);
}

export function apron(f) {
  build(f,false);
}

export function leaf(f) {
  shutter(f,false);
  f.formedCorners=f.pos.length/3;
  leafMechanisms(f,f.name.startsWith('LeafL') ? -1 : 1);
  workLights(f,1);
}

export function heavyApron(f) {
  build(f,true);
}
