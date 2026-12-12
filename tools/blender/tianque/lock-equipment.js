// Replaceable service equipment. All dimensions in metres. The side
// walls share a shop drawing, looking in from the flight corridor.
import { P } from './fabrication.js';

const both=[-1,1];
const bronze=[.253,.119,.047,0];
const dark=[.015,.021,.024,0];
const brushed=[.43,.46,.47,0];

function pipe(f,points,r,coat) {
  for (let i=1;i<points.length;i++) f.beam(points[i-1],points[i],r,coat,r,10);
}

// Machined spindle with a recessed centre and a removable retainer.
// Concentric steps have different radii so each shoulder catches light.
function hub(f,x,y,z,r,dir=1) {
  let prev=-.22;
  for (const [w,h,coat] of [[1,.02,P.basalt],[.92,.1,P.alloy],[.83,.14,P.slate],
    [.63,.155,dark],[.5,.23,brushed],[.36,.27,P.steel],[.24,.29,P.basalt]]) {
    f.beam([x,y,z+dir*r*prev],[x,y,z+dir*r*h],2*r*w,coat,2*r*w,r>.6?40:24);
    prev=h;
  }
  for (let i=0;i<10;i++) {
    const a=i*Math.PI/5, u=x+.74*r*Math.cos(a), v=y+.74*r*Math.sin(a);
    f.beam([u,v,z+dir*r*.14],[u,v,z+dir*r*.19],r*.096,brushed,r*.096,6);
  }
}

function rail(f,a,b,y,z) {
  const count=Math.ceil((b-a)/2.25);
  for (const h of [.53,1.08]) f.beam([a,y+h,z],[b,y+h,z],.05,h>1?P.amber:P.alloy,.05,8);
  for (let i=0;i<=count;i++) {
    const u=a+(b-a)*i/count;
    f.box(u,y+.54,z,.06,1.14,.067,P.alloy);
    f.box(u,y+.08,z,.13,.21,.115,P.steel);
  }
}

function passage(f,s) {
  // A 2.2 m crew hatch, raised sill, service cabinets, inspection
  // glazing and a walkway 1.16 m deep behind the impact guard.
  f.box(0,-1.23,.99,20.28,.22,1.28,P.slate);
  f.box(0,-1.09,1.62,20.32,.19,.09,P.steel);
  rail(f,-10,10,-1.07,1.59);
  for (const x of [-9,-6,-3,0,3,6,9]) {
    f.beam([x,-2.14,.37],[x,-1.32,1.58],.14,P.alloy,.12);
    f.box(x,-1.39,1.27,.17,.22,.69,P.steel);
  }
  const door=-6.1*s;
  f.box(door,.14,.56,2,2.63,.32,dark,.24);
  f.box(door,.14,.75,1.76,2.49,.18,P.alloy,.19);
  f.box(door,.11,.86,1.55,2.30,.09,P.blue,.17);
  f.box(door,.52,.935,.54,.79,.08,dark,.096);
  f.box(door,.52,.98,.44,.69,.035,P.slate,.074);
  f.box(door-.56,.1,.97,.073,.51,.14,bronze);
  f.box(door,1.48,.89,1.25,.1,.16,P.ice);
  for (const u of [-8.7,-3.48,7.92]) {
    const x=s*u;
    f.box(x,.02,.56,2.27,2.14,.36,P.basalt,.12);
    for (const q of both) {
      f.box(x+q*.55,.02,.78,1.025,2.03,.15,P.slate,.078);
      f.box(x+q*.17,.08,.88,.065,.37,.09,P.alloy);
      for (let i=0;i<4;i++) f.box(x+q*.55,-.56-i*.073,.86,.75,.034,.057,dark);
    }
    f.box(x,.74,.87,1.23,.062,.032,bronze);
  }
  f.box(s*2.15,.42,.59,7.96,1.77,.35,dark,.14);
  f.box(s*2.15,.45,.79,7.69,1.44,.095,P.office);
  for (let i=0;i<=6;i++) f.box(s*(2.15+1.28*(i-3)),.42,.88,.09,1.68,.22,P.alloy);
  for (const y of [-.42,1.33]) f.box(s*2.15,y,.87,8.07,.15,.41,P.slate);
  for (const x of [-7,0,7]) {
    f.box(x,1.89,.86,5.13,.37,1.17,P.basalt,.09);
    f.box(x,1.79,1.48,4.84,.11,.09,P.ice);
  }
}

export function serviceWall(f,s) {
  f.at(48*s,0,14.2,-s*Math.PI/2,()=>{
    passage(f,s);
    for (const t of both) {
      // Return idlers sit in pairs at the three rail supports.
      const y=t*12.7;
      for (const x of [-7.2,0,7.2]) {
        for (const q of both) {
          hub(f,x+.935*q,y,.83,.816);
          f.box(x,y+q*1.04,.59,3.8,.21,.26,P.steel,.05);
          f.box(x,y+q*1.05,.73,3.19,.041,.067,bronze);
        }
        f.box(x,y-t*1.67,.43,2.41,.2,.26,P.basalt);
        f.box(x,y-t*1.67,.579,2.24,.081,.072,P.ice);
      }
      for (const x of [-3.6,3.6]) {
        for (let i=-3;i<=3;i++) f.box(x+i*.35,y,.21,.17,2.5,.48,P.slate);
      }
      for (const q of both) {
        f.box(0,y+q*1.37,.46,20,.14,.32,dark);
        f.box(0,y+q*1.37,.63,20,.048,.12,brushed);
      }
      // The feed lines drop in behind the gallery at alternate ends.
      for (let i=0;i<3;i++) {
        const h=t*(7.09+i*.63), d=s*t, x=d*(7.5+i*.61);
        pipe(f,[[-9.76*d,h,-.6],[-9.76*d,h,.15],[-9.26*d,h,.65],
          [x-d*.5,h,.65],[x,h-.5*t,.65],[x,2.47*t,.65],[x,2.18*t,.35]],
          i===0?.37:.25,i===1?bronze:P.alloy);
        for (const u of [-6.4,-1.84,4.8]) {
          const r=i===0?.5:.34;
          f.beam([u-.11,h,.65],[u+.11,h,.65],r,P.steel,r,12);
        }
      }
      for (const x of [-6.4,-1.84,4.8]) {
        f.box(x,t*7.7,.26,.35,3.58,.65,P.steel,.09);
        f.box(x,t*7.7,.94,.18,3.65,.17,P.slate);
        for (const h of [6.02,9.42]) f.box(x,t*h,.68,.26,.25,.71,P.alloy);
      }
      const d=s*t;
      for (let i=0;i<3;i++) {
        const u=(i*4.74-5.73)*d;
        f.box(u,t*4.45,.31,4.55,3.35,.49,P.steel,.28);
        f.box(u,t*4.45,.58,4.25,3.03,.24,dark,.18);
        for (let j=-4;j<=4;j++) {
          const h=t*(4.45+j*.28);
          f.beam([u-1.91,h,.75],[u+1.91,h,.75],.32,j%3?P.slate:P.alloy,.097);
        }
        for (const k of both) f.box(u+k*1.71,t*4.45,.959,.12,2.9,.13,P.steel);
        f.box(u,t*3.07,.82,1.98,.11,.26,i===0?P.gold:P.alloy);
      }
      for (const x of [-9.88,9.88]) {
        f.box(x,t*6.14,.4,.61,7.93,.89,P.slate,.13);
        f.box(x,t*6.14,.87,.36,7.36,.15,dark);
        for (let j=0;j<5;j++) f.box(x,t*(3.28+j*1.43),.989,.17,1.17,.09,P.ice);
      }
    }
  });
}

function keeper(f,x,y) {
  hub(f,x,y,-3.59,.495,-1);
  for (const q of both) {
    for (const side of both) {
      const u=x+q*.69;
      f.beam([u,y+side*.81,-3.61],[u,y+side*.81,-3.76],.117,P.alloy,.117,6);
      // The rod must be able to slide all the way through the gland.
      const yy=y+side*.29;
      f.beam([x+q*.54,yy,-2.8],[x+q*.79,yy,-2.8],.50,P.steel,.50,16);
      f.beam([x+q*.79,yy,-2.8],[x+q*.84,yy,-2.8],.44,brushed,.44,16);
    }
    f.box(x,y+q*.625,-3.53,.81,.085,.11,q>0?P.gold:P.alloy);
  }
}

export function leafMechanisms(f,s) {
  for (const t of both) {
    for (const u of [6,14]) {
      const y=t*u;
      keeper(f,s*(s===t?5:2.56),y);
      if (s!==t) continue;
      for (const q of both) {
        const yy=y+q*.29;
        for (const a of [6.4,6.7,9.52,11.43]) {
          f.beam([s*a,yy,-2.8],[s*(a+.18),yy,-2.8],.681,a===6.7?bronze:P.alloy,.681,24);
        }
        pipe(f,[[s*6.86,yy,-2.9],[s*7.14,y+q*.79,-3.08],[s*11.37,y+q*.79,-3.08],
          [s*11.86,y+q*.52,-3.08]],.115,q>0?bronze:brushed);
      }
      f.box(s*11.95,y,-2.91,.73,1.63,.98,P.slate,.14);
      f.box(s*11.95,y,-3.44,.55,1.13,.14,dark,.061);
      for (let j=-2;j<=2;j++) f.box(s*11.95,y+j*.19,-3.52,.47,.061,.14,P.alloy);
      for (const a of [7.6,9.61,11]) {
        f.box(s*a,y,-3.22,.16,1.78,.13,P.slate);
        for (const v of both) f.box(s*a,y+.79*v,-2.8,.15,.13,.75,P.steel);
      }
    }

    const centre=t*10.42;
    hub(f,s*34,centre,-3.28,1.44,-1);
    for (const q of both) {
      // Harness clamps and flanges run with the diagonals.
      const ys=centre+q*t*7.37;
      for (const j of both) {
        f.beam([s*13,ys+j*.54,-1.98],[s*34,centre+j*.54,-1.98],.16,P.alloy,.108);
        f.beam([s*(13+j*1.41),ys,-2.39],[s*(13+j*1.41),ys,-2.56],.19,brushed,.19,8);
      }
      for (let i=1;i<6;i++) {
        const x=s*(13+i*3.5), y=ys-q*t*7.37*i/6;
        f.beam([x-s*.24*q*t,y-.68,-2.14],[x+s*.24*q*t,y+.68,-2.14],.19,P.steel,.35);
      }
      for (let k=0;k<2;k++) {
        const y=centre+q*(2.68+k*.33);
        pipe(f,[[s*44.5,y,-1.63],[s*40,y,-1.63],[s*39,y-q,-1.63],
          [s*35,y-q,-1.63]],.16,k?P.slate:bronze);
      }
    }
    // Inspection doors and gasket lines in the seven metre bays.
    for (let i=0;i<6;i++) {
      const x=s*(6+7*i);
      const h=t*(i%2?12.4:8.45);
      for (const y of [h,h+t*.14]) f.box(x,y,-1.308,5.63,.056,.084,dark);
      for (const q of both) {
        const y=t*(i%2?16.6:4.63);
        f.box(x+q*2.39,y,-1.32,.46,.88,.12,P.basalt,.07);
        f.box(x+q*2.39,y,-1.4,.16,.46,.09,P.alloy,.047);
      }
    }
    // Opposite face: the inspection boxes stand proud of the skin
    // and share a pair of conduits with the centre seal.
    for (const u of [6.8,9.1]) {
      const x=s*u,y=t*14.14;
      f.box(x,y,2.642,1.29,1.88,.18,P.basalt,.14);
      f.box(x,y,2.75,1.08,1.68,.09,P.slate,.1);
      f.box(x+.34,y,2.85,.075,.53,.12,brushed);
      for (const q of both) f.box(x-.5,y+q*.46,2.82,.15,.26,.12,P.alloy);
      f.box(x,y+t*.6,2.802,.64,.084,.03,bronze);
    }
    for (const j of both) {
      const y=t*(5.78+j*.26);
      pipe(f,[[s*(6+j*.29),t*13,2.59],[s*(6+j*.29),y+t*.9,2.59],
        [s*(6.9+j*.29),y,2.59],[s*14.2,y,2.59],[s*15.3,y-t*1.1,2.59],
        [s*15.3,t*2.74,2.59]],.153,j>0?P.alloy:bronze);
      // A sealed service manifold above the lower intake. Terminate
      // both feeds at compression fittings, clear of the seam stiffener.
      const yy=t*(11.2+j*1.63);
      f.box(s*21.43,yy,2.29,11.38,.26,.23,P.slate,.08);
      f.box(s*21.43,yy,2.42,10.96,.079,.12,brushed);
      for (const u of [16.48,26.38]) {
        f.beam([s*u,yy,2.4],[s*u,yy,2.55],.32,P.steel,.32,12);
        f.beam([s*u,yy,2.55],[s*u,yy,2.6],.18,P.alloy,.18,6);
      }
    }
    const y=t*11.2;
    f.box(s*21.43,y,2.264,11.54,3.37,.19,dark,.31);
    for (let k=0;k<4;k++) {
      const x=s*(17.32+k*2.74);
      f.box(x,y,2.389,2.62,2.76,.17,P.steel,.13);
      f.box(x,y,2.53,2.34,2.44,.15,k===3?P.slate:P.blue,.11);
      for (let j=-3;j<=3;j++) f.box(x,y+j*.215,2.63,1.96,.116,.17,dark,.026);
      for (const q of both) f.box(x+q*.88,y,2.71,.075,1.9,.12,P.alloy);
    }
    // Raised, segmented pressure strips flank the centre seam.
    for (let j=0;j<8;j++) {
      const h=t*(1.9+j*2.7);
      f.box(s*.84,h,-2.16,.22,2.56,.25,P.steel,.04);
      f.box(s*1.9,h,-2.16,.21,2.56,.25,P.slate,.04);
      f.box(s*1.9,h,-2.31,.064,1.86,.09,dark);
      for (const q of both) f.beam([s*.84,h+q*.87,-2.28],[s*.84,h+q*.87,-2.35],.117,P.alloy,.117,6);
    }
    for (const q of both) {
      // Feed from the lower yoke to the upper ram bank.
      const x=s*(11.31+q*.19);
      if (s===t) {
        pipe(f,[[s*11.84,t*6.67,-3],[s*11.84,t*7.19,-3],[x,t*7.82,-2.38],
          [x,t*12.23,-2.38],[s*11.84,t*12.84,-3],[s*11.84,t*13.38,-3]],.14,q>0?P.alloy:bronze);
        for (const h of [8.14,11.87]) f.box(x,t*h,-1.92,.26,.19,1.27,P.steel);
      }
      const u=s*(13+q*1.46);
      for (const h of [3.05,17.79]) {
        f.box(u,t*h,-2.5,.51,1.12,.28,P.slate,.09);
        for (const k of both) f.beam([u,t*h+k*.33,-2.64],[u,t*h+k*.33,-2.7],.14,brushed,.14,6);
      }
    }
  }
}

export function galleryFitout(f,s) {
  // Gallery window cleaners use the lower ledge. Brackets meet the
  // underside of the visor. Repeating spans stay at human scale.
  const x=s*192;
  // Narrow glazing mullions and expansion joints break up the two
  // storeys independently of the 45 m pier spacing.
  for (let j=-16;j<=16;j++) {
    const u=x+j*5.64;
    if (j%2) f.box(u,165,-98.38,.186,9.97,.65,P.slate);
    f.box(u,174.77,-99.42,5.48,.21,4.36,P.steel);
    if ((j+16)%8===0) continue;
    f.box(u,178,-120.7,4.93,2.21,22.64,P.slate,.27);
    f.box(u,178,-109.31,4.21,1.44,.33,dark,.19);
    for (let k=-1;k<=1;k++) f.box(u,178+k*.38,-109.11,4.08,.14,.27,P.alloy);
  }
  for (const y of [161.1,165,168.94]) {
    f.box(x,y,-98.23,193,.27,1.43,P.steel);
    f.box(x,y,-97.45,193,.082,.17,P.alloy);
  }
  for (let i=-8;i<=8;i++) {
    const u=x+i*11.28;
    if (i%4) {
      f.box(u,165,-95.99,.48,10.38,.42,P.slate);
      for (const y of [160.12,169.88]) f.box(u,y,-95.71,.68,.72,.28,P.alloy,.091);
      continue;
    }
    for (const q of both) {
      f.box(u+q*2.41,177,-92.18,.49,6.25,1.31,P.slate,.12);
      for (let j=-2;j<=2;j++) {
        const yy=177+j*1.27;
        f.beam([u+q*2.41,yy,-91.55],[u+q*2.41,yy,-91.29],.3,P.alloy,.3,8);
      }
    }
    f.box(u,177,-91.27,4.73,4.41,.7,dark,.42);
    for (const t of both) {
      for (let j=0;j<4;j++) f.box(u,177+t*(.74+.34*j),-90.77,4.14,.135,.45,P.alloy);
      f.box(u+2*t,177,-90.79,.27,4.17,.43,P.steel);
      f.box(u+1.37*t,177,-90.86,.34,.45,.16,P.ice);
    }
    f.box(u,177,-90.87,1.85,.35,.21,brushed);
    for (const y of [188,193]) {
      const z=y===188?-130:-137;
      for (const q of both) f.beam([u+q*2,y,z],[u+q*2.64,y,z],4.24,P.steel,4.24,16);
    }
  }
  for (const i of [-1,0,1]) {
    const u=x+i*58;
    f.box(u,158.9,-93,57.96,.29,2.54,P.slate);
    rail(f,u-28.95,u+28.95,159.04,-91.84);
    for (let j=-4;j<=4;j++) {
      const xx=u+j*6.82;
      f.beam([xx,157,-93.8],[xx,158.77,-91.95],.28,P.steel,.25);
    }
  }
}
