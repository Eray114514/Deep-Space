// A01 load path from the lintel to the end towers. The large ties are
// pre-tensioned during assembly and locked off, independent of the doors.
import { pitched, ledge, servicePanel, cooler } from './exterior-kit.js';
import { P } from './fabrication.js';

const both = [-1,1];
const bronze = [.253,.119,.047,0];
const graphite = [.014,.019,.023,0];
const enamel = [.118,.154,.172,0];
const turned = ([r,g,b]) => [r,g,b,.25];
const rootZ = end => end ? -192 : -58;
const joint = (s,t,u,h=0,d=0) => [s*(131+262*u),t*(91+46*u+h),12-90*u+d];

// These housings go through the sheet-metal bevel in Blender.
export function pierFrames(f,s,t) {
  for (const end of [0,1]) {
    const [x,y,z]=joint(s,t,end);
    const c=end ? 59 : 54;
    f.hull([[rootZ(end),x,y-t*19,c+34,78,16],[z-16,x,y-t*8,c+7,56,12],
      [z+11,x,y,c-3,43,10],[z+17,x,y,c-13,35,8]],P.slate,P.blue);
    const [u,v,w]=joint(s,t,end ? .912 : .088);
    f.hull([[w-10,u,v,13,24,2.4],[w+22,u,v,12,22,1.8],[w+24,u,v,10,19,1.4]],P.steel,graphite);
  }
  const tube=(a,b,d,paint,n=36)=>f.beam(joint(s,t,a),joint(s,t,b),d,turned(paint),d,n);
  tube(.065,.934,17,P.alloy,48);
  tube(.076,.455,26,enamel);
  tube(.464,.54,20,P.steel);
  tube(.738,.93,24,P.slate);
  for (const [u,w,d] of [[.095,.03,30],[.163,.015,28],[.345,.014,28],
    [.425,.036,30],[.53,.014,23],[.742,.028,28],[.886,.026,28]]) {
    tube(u,u+w,d,P.steel);
    tube(u+w*.25,u+w*.56,d+.48,u===.425 ? bronze : P.alloy);
  }
}

// Segments are swept around the pin, with a folded return on both rims.
// Do not fill the centre. The retaining race and the cap are independent.
function segment(f,r0,r1,z,depth,start,end,paint,steps) {
  let prev;
  for (let i=0;i<=steps;i++) {
    const a=start+(end-start)*i/steps;
    const point=(r,w)=>f.point(Math.cos(a)*r,Math.sin(a)*r,w);
    const row=[point(r0,z-depth),point(r0,z),point(r1,z),point(r1,z-depth)];
    if (prev) f.join(prev,row,[P.steel,paint,P.steel,graphite]);
    else f.face(row.slice().reverse(),P.steel);
    prev=row;
  }
  f.face(prev,P.steel);
}

function bearing(f,hand) {
  const drum=(a,b,d,c,n=64)=>f.beam([0,0,a],[0,0,b],d,turned(c),d,n);
  drum(16.7,18.16,31.7,graphite);
  drum(18.16,18.57,31.03,P.alloy);
  drum(18.57,19.12,30.5,P.basalt);
  drum(19.12,19.46,24,P.steel);
  drum(19.46,20.07,21.95,graphite);
  drum(20.07,20.39,20.64,bronze);
  drum(20.39,20.65,19.97,P.steel);
  drum(20.65,21.14,18.6,graphite);
  drum(21.14,21.68,12.42,P.alloy);
  drum(21.68,22.07,11.9,P.blue);
  drum(22.07,22.33,9.52,graphite);
  drum(22.33,22.52,9.06,enamel);
  for (let i=0;i<12;i++) {
    const a=i*Math.PI/6;
    segment(f,11.46,14.93,19.89,.83,a+.01,a+.514,i%3 ? P.alloy : P.slate,5);
    segment(f,6.51,9.04,21.48,.46,a+.021,a+.503,i%3===0 ? P.blue : P.steel,4);
    if (i%3===0) segment(f,14.34,14.71,19.97,.11,a+.042,a+.482,P.amber,5);
    for (const k of [.097,.2618,.427]) {
      const x=13.08*Math.cos(a+k), y=13.08*Math.sin(a+k);
      f.beam([x,y,19.84],[x,y,20.02],1.08,graphite,1.08,12);
      f.beam([x,y,20.02],[x,y,20.41],.65,P.steel,.65,6);
      f.beam([x,y,20.41],[x,y,20.48],.37,P.alloy,.37,8);
    }
    const x=7.8*Math.cos(a+.26), y=7.8*Math.sin(a+.26);
    f.beam([x,y,21.38],[x,y,21.66],.57,P.basalt,.57,8);
  }
  // Opposed lifting eyes and a flush inspection cover on the oil sump.
  for (const k of both) {
    f.box(0,k*3.13,22.61,4.12,.62,.34,P.steel,.14);
    f.box(0,k*3.13,22.84,2.83,.24,.28,bronze);
    for (const j of both) f.box(j*1.38,k*3.13,22.76,.31,.52,.52,P.alloy);
  }
  f.box(0,0,22.6,5.92,4.12,.31,P.basalt,.78);
  f.box(0,0,22.83,5.61,3.83,.29,P.slate,.72);
  for (const k of both) {
    for (const j of both) f.beam([k*2.15,j*1.29,22.96],[k*2.15,j*1.29,23.09],.23,P.alloy,.23,6);
    f.box(k*1.25,0,23.01,.22,1.97,.12,graphite);
  }
  // Separate fill and drain couplings, protected by a raised hatch.
  f.box(0,0,23.08,1.91,2.88,.27,graphite,.23);
  for (const k of both) {
    const y=k*.63;
    f.beam([0,y,23.2],[0,y,23.34],1.15,P.steel,1.15,16);
    f.beam([0,y,23.34],[0,y,23.49],.84,k===hand ? bronze : P.alloy,.84,8);
    f.beam([0,y,23.49],[0,y,23.53],.52,P.basalt,.52,6);
    for (let j=-2;j<=2;j++) f.box(k*1.95,j*.32,23.05,.72,.139,.24,P.steel);
  }
}

// Forced circulation manifold. The three hard lines turn into the
// trestle through separate unions, with access on the outward face.
function manifold(f,hand) {
  for (const k of both) {
    f.box(k*4.86,0,23.99,.64,15.91,.73,P.alloy,.21);
    for (let i=-3;i<=3;i++) {
      f.beam([4.86*k,i*2.39,24.3],[4.86*k,i*2.39,24.55],.32,P.steel,.32,6);
    }
    for (const y of [-7.47,7.47]) {
      f.box(k*2.28,y,24.29,3.98,1.98,.78,enamel,.26);
      f.box(k*2.28,y,24.73,3.16,1.33,.16,P.basalt,.12);
      f.box(k*2.28,y,24.83,1.88,.21,.08,y>0 ? bronze : P.alloy);
    }
  }
  for (const j of [-1,0,1]) {
    const y=4*j;
    f.box(0,y,24.21,8.36,3.71,.66,P.steel,.49);
    f.box(0,y,24.55,7.72,3.19,.25,graphite,.35);
    const x=-2.08*hand;
    f.beam([x,y,24.63],[x,y,25],2.65,P.slate,2.65,20);
    f.beam([x,y,25],[x,y,25.24],2.19,j===0 ? bronze : P.alloy,2.19,16);
    f.beam([x,y,25.24],[x,y,25.57],1.61,P.steel,1.61,8);
    f.beam([x,y,25.57],[x,y,25.6],.79,graphite,.79,6);
    for (let i=-2;i<=2;i++) f.box(1.63*hand,y+i*.46,24.96,3.55,.18,.84,enamel);
    f.box(2.91*hand,y,25.38,.13,2.29,.17,P.alloy);
  }
}

// Tie-down rails carry individual removable covers over the supply
// trough. The first 27 m of the plinth have a slightly rising roof.
function roof(f,t,outer) {
  const panel=(start,end,y,slope) => {
    const mid=(start+end)/2, h=Math.hypot(end-start,slope*(end-start));
    pitched(f,0,t*y,mid,-t*Math.PI/2-Math.atan(slope*t),()=>{
      f.box(0,0,.03,32,h-.23,.63,P.blue,.82);
      for (const s of both) {
        f.box(14.86*s,0,.56,1.04,h-.48,.84,P.steel,.26);
        f.box(14.86*s,0,1.01,.36,h-.89,.17,P.alloy);
        f.box(12.29*s,0,.41,2.72,h-.44,.22,enamel,.32);
        for (const q of both) {
          const y=q*(h/2-2);
          f.box(s*12.29,y,.62,1.64,.81,.21,P.steel,.15);
          f.box(s*12.29,y,.75,1.02,.37,.09,graphite);
        }
      }
      f.box(0,0,.37,20.72,h-.91,.24,graphite,.81);
      for (const s of both) {
        const x=s*6.59;
        f.box(x,0,.81,6.32,h-1.6,.96,P.slate,.67);
        f.box(x,0,1.27,5.78,h-2.24,.27,P.steel,.34);
        const count=Math.floor((h-4)/.68);
        for (let j=0;j<count;j++) f.box(x,.68*(j-(count-1)*.5),1.52,5.22,.28,.45,enamel);
        f.box(x,0,1.77,.16,h-2.24,.21,P.alloy);
      }
      for (const i of [-1,0,1]) {
        const x=i*1.63;
        f.beam([x,-h/2,1.36],[x,h/2,1.36],1.17,turned(i ? P.steel : bronze),1.17,16);
        for (const q of both) f.beam([x,q*(h/2-2),1.36],[x,q*(h/2-1.51),1.36],1.44,P.alloy,1.44,12);
      }
      for (const q of both) {
        const y=q*(h/2-1.76);
        f.box(0,y,2.18,6.61,.71,.47,P.steel,.14);
        for (const k of both) f.box(k*2.77,y,1.28,.6,.77,2.1,P.slate,.11);
      }
    });
  };
  panel(-16,11,20.75,1.5/27);
  const count=outer ? 4 : 2;
  for (let i=0;i<count;i++) panel(-16-21*(i+1),-16-21*i,20,0);
  // Radiused elbows into cast sockets. Each section is normal to
  // the pipe centreline, including where the run leaves the slope.
  const metal=turned(P.steel);
  f.box(0,t*20.17,13.43,6.91,1.87,3.8,P.steel,.53);
  f.box(0,t*21.22,13.43,6.23,.37,2.61,P.slate,.12);
  for (const k of [-1,0,1]) {
    const x=k*1.63;
    const rows=[];
    for (let j=0;j<=10;j++) {
      const a=j*Math.PI/20;
      const r=2.41, y=22.86-r+r*Math.cos(a), z=10.91+r*Math.sin(a);
      rows.push(Array.from({length:16},(_,i)=>{
        const u=(i+.5)*Math.PI/8, v=Math.sin(u)*.585;
        return f.point(x+.585*Math.cos(u),t*y+v*Math.cos(a),z+v*Math.sin(a));
      }));
    }
    f.loft(rows,metal);
    f.beam([x,t*21.32,13.32],[x,t*21.6,13.32],1.53,P.alloy,1.53,12);
  }
  // Removable bonnet over each elbow seat with its own socket.
  f.box(0,t*20.17,15.38,6.42,1.54,.29,graphite,.22);
  for (const k of [-1,0,1]) {
    const x=k*1.63;
    f.beam([x,t*20.17,15.42],[x,t*20.17,15.72],1.29,enamel,1.29,16);
    f.beam([x,t*20.17,15.72],[x,t*20.17,15.91],.91,P.alloy,.91,8);
    f.beam([x,t*20.17,15.91],[x,t*20.17,15.97],.49,P.basalt,.49,6);
  }
  const end=-16-21*count;
  f.box(0,t*20.67,end,29,4.38,4.7,P.steel,.74);
  f.box(0,t*22.96,end,26,.55,2.91,P.slate,.19);
  for (const k of both) {
    for (const j of both) f.box(10*k,t*23.29,end+j*.62,5.97,.26,.32,P.alloy);
    f.box(3.21*k,t*23.29,end,3.47,.26,.72,P.basalt);
  }
}

export function pierOutfit(f,s,t) {
  for (const end of [0,1]) {
    const hand=end ? -s : s;
    f.at(...joint(s,t,end),0,()=>{
      bearing(f,hand);
      roof(f,t,end);
      // The forward cheek recedes 5 m in 27 m. The outer face carries
      // the hydraulic lines, so put the service plates on the free cheek.
      const flank=(end?59:54)/2+1;
      f.at(-hand*flank,-t*3.1,-2.5,-hand*Math.atan2(27,5),()=>{
        servicePanel(f,0,0,23,14,'access');
      });
      // Follow both diagonal shoulders of the formed casing. Each
      // bevel is the plane |x|+t*y=width/2+height/2-cut+t*centreY.
      for (const sign of both) {
        const c=end?59:54;
        // The chamfer tapers by 1.5 m from the rear to the nose.
        const panelX=c/2-5;
        const panelY=15.75;
        f.at(sign*panelX,t*panelY,-2.5,sign*Math.PI/2,()=>{
          pitched(f,0,0,0,-t*Math.PI/4,()=>{
            f.at(0,0,0,-sign*Math.atan(1.5/(27*Math.SQRT2)),()=>servicePanel(f,0,0,25,9.3,'spine'));
          });
        });
      }
      // rootZ is in port space. Convert it to the bearing's frame
      // before computing the tangent of the rear chamfer.
      const run=joint(s,t,end)[2]-16-rootZ(end);
      for (const sign of both) {
        const y=13.3;
        const x=(end?59:54)/2+11.5+9.5/2-y;
        f.at(sign*x,t*y,-16-run/2,sign*Math.PI/2,()=>{
          pitched(f,0,0,0,-t*Math.PI/4,()=>{
            f.at(0,0,0,-sign*Math.atan(9.5/(run*Math.SQRT2)),()=>{
              const n=end?3:2;
              for (let k=0;k<n;k++) servicePanel(f,(k-(n-1)/2)*run/n,0,run/n-1,12,
                k===0 ? 'access' : 'spine');
            });
          });
        });
      }
      // The service doors sit beside the keeper. The ledge is level
      // on both upper and lower housings.
      ledge(f,32,-17.18,20.61);
      for (const q of both) {
        const x=q*12.57;
        f.box(x,-15.71,16.63,3.83,3.72,1.84,P.steel,.54);
        f.box(x,-15.85,17.63,2.44,2.65,.43,graphite,.23);
        f.box(x,-15.86,17.91,2.08,2.32,.19,enamel,.21);
        f.box(x,-15.38,18.05,1.46,.57,.17,P.office,.14);
        f.box(x,-14.19,17.66,2.72,.24,.66,P.ice);
        f.box(x+.74*q,-16.16,18.1,.11,.44,.17,bronze);
      }
      // Tapered bolting ears tie the pin housing into its side cheeks.
      const x=-hand*(end ? 19 : 17);
      f.hull([[14,x,0,7.92,25,1.2],[17.78,x,0,5.77,22,1],[18.14,x,0,5.18,21,.84]],P.steel,enamel);
      for (const q of both) {
        f.box(x,q*5.22,18.21,3.79,9.33,.33,P.basalt,.58);
        for (let i=0;i<5;i++) {
          const y=q*(1.71+i*1.73);
          f.box(x,y,18.42,3.33,1.38,.3,P.slate,.23);
          for (const k of both) f.beam([x+k,y,18.57],[x+k,y,18.83],.51,P.alloy,.51,6);
        }
      }
    });
    f.at(...joint(s,t,end ? .912 : .088),0,()=>manifold(f,hand));
  }
  // Split ferrules register with the clamps along the actual sloping
  // pipe axis. No rigid block running through all three feeds.
  const tube=(a,b,h,d,r,paint,n=16)=>f.beam(joint(s,t,a,h,d),joint(s,t,b,h,d),r,turned(paint),r,n);
  const clamps=[.12,.288,.43,.59,.75,.88];
  for (const h of [-4,0,4]) {
    tube(.089,.91,h,19,2.1,h===0 ? bronze : P.steel,24);
    for (const u of clamps) {
      tube(u-.012,u+.012,h,19,2.85,P.slate);
      for (const k of both) {
        tube(u+k*.009,u+k*.012,h,19,3.04,P.alloy);
        tube(u+k*.012,u+k*.015,h,19,2.38,P.basalt);
      }
    }
  }
  for (const u of clamps) {
    f.at(...joint(s,t,u),0,()=>{
      f.box(0,0,14.03,3.23,15.37,7.34,P.steel,.68);
      if (u===.59) f.box(0,0,9.7,2.57,9.4,6.89,P.slate,.6);
      for (const k of both) {
        f.box(0,k*6.62,19,3.46,2.39,6.92,P.slate,.51);
        f.beam([0,k*6.62,22.43],[0,k*6.62,22.85],1.43,P.basalt,1.43,12);
        f.beam([0,k*6.62,22.85],[0,k*6.62,23.1],.88,P.alloy,.88,6);
      }
      f.box(0,0,21.72,3.41,12.37,1.61,P.steel,.38);
      for (const h of [-4,0,4]) {
        f.box(0,h,22.58,2.72,3.63,.19,graphite,.33);
        f.box(0,h,22.76,2.27,3.19,.21,enamel,.3);
        for (const k of both) f.box(0,h+k*.55,22.96,2.44,.22,.21,P.alloy);
      }
    });
  }
}

// The belly skin runs from the 435 m throat to the 1010 m rear belt.
// Fit panels in surface metres. Keep the access gallery level in port
// coordinates so the floor and rails do not follow the pitch of the skin.
export function recoveryDeck(f,s) {
  const pitch=Math.atan2(140,177);
  pitched(f,0,-122.5,-74,pitch,()=>{
    for (let row=0;row<5;row++) {
      const y=-28-row*42;
      const a=row<3 ? 90 : 12;
      const edge=176+row*40;
      const count=3+row+(row>2 ? 2 : 0);
      const w=(edge-a)/count;
      for (let i=0;i<count;i++) {
        const x=s*(a+w*(i+.5));
        const paint=(i+2*row)%5===0 ? P.blue : P.steel;
        f.box(x,y,.21,w-.54,41.45,1.08,paint,1.65);
        f.box(x,y-17.8,.78,w-5,.43,.28,P.basalt);
        if ((i+row)%3===1) f.box(x+s*w*.25,y-16.6,.79,w*.29,.49,.21,P.slate);
      }
    }
    // Deep channels tie the upper trunking into the lower belt.
    for (let i=0;i<3;i++) {
      const x=s*(111+i*77), start=14+46*i, h=207-start;
      const y=-start-h/2;
      f.box(x,y,.95,13.43,h,1.38,graphite,1.1);
      for (const q of both) {
        f.box(x+q*5.72,y,2.1,1.47,h,3.54,enamel,.7);
        f.box(x+q*5.72,y,3.96,.79,h-.8,.29,P.alloy);
      }
      for (let k=-1;k<=1;k++) {
        const u=x+k*2.88;
        f.beam([u,-start,2.82],[u,-207,2.82],2.08,turned(k===0 ? bronze : P.slate),2.08,16);
      }
      for (const v of [-start,-206]) {
        f.box(x,v,2.6,14.4,6.1,6.26,P.slate,.94);
        f.box(x,v,5.79,11.67,4.27,.83,P.basalt,.65);
        for (let k=-2;k<=2;k++) f.box(x+2*k,v,6.23,1.31,3.22,.58,P.steel,.24);
      }
      for (let v=14;v<h-8;v+=17) {
        f.box(x,-start-v,4.23,12.41,1.32,1.17,P.steel,.31);
        f.box(x,-start-v,4.87,10.43,.67,.26,P.alloy);
      }
    }
    for (const [a,b,n] of [[149.5,-72,3],[226.5,-86,2],[149.5,-178,2],[55,-178,2]]) {
      const x=s*a;
      for (let i=0;i<n;i++) {
        const y=b+(i-(n-1)/2)*28;
        f.hull([[-.24,x,y,60,27.56,2.81],[3.72,x,y,57,25,2.2],[4.4,x,y,55.78,24,1.8]],P.slate,P.blue);
        // A service end on each bank, and stagger the bypass between
        // supply and return. The two halves share a common plenum.
        const section = i===n-1 ? 'header' : a===55 || (a===226.5 && s<0) ? 'bypass' : 'core';
        f.at(x,y,4.4,0,()=>cooler(f,section,s*(a===149.5?1:-1)));
      }
    }
  });
  const y=-122.5-134*Math.cos(pitch), z=-74-134*Math.sin(pitch);
  f.at(s*189,y,z,0,()=>{
    f.hull([[-7,0,0,195,22,4],[12,0,0,187,13,2.4],[15,0,0,181,9,1.3]],P.blue,P.steel);
    f.box(0,0,15.46,177,6.11,1.42,graphite,.93);
    f.box(0,.35,16.31,175,4.17,.54,P.office);
    for (const q of both) {
      f.box(0,.35+q*2.15,16.71,175,.22,.63,P.slate);
      f.box(0,.35+q*1.73,16.71,175,.11,.41,P.steel);
      f.box(0,-2.62+q*.16,16.72,175,.093,.37,q<0 ? P.alloy : bronze);
    }
    // Project the underside webs onto the sloping return below the windows.
    for (let i=-6;i<=6;i++) {
      const u=i*14.08;
      f.beam([u,-4.73,15],[u,-7.42,-.33],.86,P.steel,.89);
      f.box(u,-4.49,14.18,1.22,1.31,1.96,enamel,.16);
      f.box(u,-4.67,15.25,.78,.34,.19,P.alloy);
      for (const q of both) f.box(u+q*3.23,-4.28,15.18,5.1,.24,.71,P.steel);
    }
    f.box(0,3.25,16.2,179,1.28,6.26,P.slate,.47);
    for (let i=-12;i<=12;i++) {
      const u=i*7.04;
      f.box(u,.04,16.74,.34,5.99,.64,P.slate);
      if (i%4) continue;
      f.box(u,0,17.47,3,7.88,2.93,P.blue,.56);
      f.box(u,-1.62,19.1,1.97,2.93,.48,P.basalt,.26);
      f.box(u,-1.62,19.38,1.58,2.57,.14,enamel,.18);
      f.box(u,-1.1,19.47,.52,.76,.08,P.basalt,.12);
      f.box(u+.56,-1.69,19.51,.086,.51,.144,P.alloy);
      for (const q of both) f.box(u+q*1.23,-1.34,19.02,.16,2.33,.23,P.slate);
      f.box(u,.18,19.04,2.34,.17,.6,P.ice);
    }
    ledge(f,178,-3.11,21.03);
  });
}

// The eight terraces above and below the lifts share a pair of headers.
// Each tube enters the next stage on the back of a split coupling. A
// plain cap seals the ends of the run rather than suggesting another feed.
export function heatExchange(f,t) {
  // Header inspection strips follow the actual upper roof planes.
  if (t>0) {
    for (const side of both) {
      pitched(f,side*76,119.75,-69,-Math.atan2(84,31.5),()=>{
        for (let j=-1;j<=1;j++) servicePanel(f,0,j*26,24,25.5,j===0?'access':'spine');
      });
      // A removable cover between pairs of pipe saddles on the visor.
      for (const x of [109,169,233]) {
        pitched(f,side*x,184+30*7/58,-158,-Math.atan2(58,7),()=>{
          for (const j of both) servicePanel(f,j*11,0,21.5,31,j>0?'access':'spine');
        });
      }
    }
  }
  for (let k=0;k<8;k++) {
    const w=71+10*k, z=-10-24*k, y=t*(87+16*k);
    for (const s of both) {
      const x=s*(w/2-5);
      f.box(x,y+5*t,z+10,9,12,7,P.steel,1.3);
      f.box(x,y+5*t,z+13.72,8.52,10.43,1.18,graphite,.94);
      for (const j of both) {
        const u=x+j*1.93;
        f.box(u,y+5*t,z+14.38,3.63,9.43,1.1,enamel,.57);
        f.box(u,y+5*t,z+15.03,3.16,4.76,.49,P.steel,.42);
        f.beam([u,y+5*t,z+15.21],[u,y+5*t,z+15.55],2.65,P.alloy,2.65,20);
        f.beam([u,y+5*t,z+15.55],[u,y+5*t,z+15.93],1.98,P.basalt,1.98,12);
        f.beam([u,y+5*t,z+15.93],[u,y+5*t,z+16.08],1.37,j===s?bronze:P.slate,1.37,6);
        for (const q of both) {
          f.box(u,y+t*(5+q*3.62),z+14.97,3.17,1.82,.83,P.slate,.36);
          for (const r of both) f.beam([u+r*.86,y+t*(5+q*3.62),z+15.3],
            [u+r*.86,y+t*(5+q*3.62),z+15.65],.49,P.alloy,.49,6);
        }
        if (k===7) continue;
        const line=(a,b,d,c)=>f.beam([u+s*5*a,y+t*(8.4+9*a),z+13-24*a],
          [u+s*5*b,y+t*(8.4+9*b),z+13-24*b],d,turned(c),d,16);
        line(0,1.04,2.32,j===s ? bronze : P.steel);
        for (const v of [.069,.78]) {
          line(v,v+.128,2.81,P.steel);
          line(v+.018,v+.052,3.06,P.alloy);
          line(v+.101,v+.124,2.94,P.slate);
        }
      }
    }
    const span=(w-30)/5;
    f.box(0,y+5.9*t,z+11.7,w-26,3.27,1.1,graphite,.46);
    for (let j=-2;j<=2;j++) {
      const x=j*span;
      f.box(x,y+6*t,z+12.37,span-.64,2.46,.74,P.slate,.36);
      f.box(x,y+6*t,z+12.73,span-1.6,1.78,.44,P.basalt,.27);
      for (const q of both) f.box(x,y+t*(6+q*.32),z+13.02,span-2.2,.23,.49,P.steel);
      for (const q of both) f.box(x+q*span*.31,y+6*t,z+13.23,.21,1.76,.31,P.alloy);
    }
    // Removable cassettes on the broad shelf behind the louvres.
    for (let j=-2;j<=2;j++) {
      const x=j*span;
      f.box(x,y+t*11.47,z,span-.31,.91,15.75,enamel,.35);
      f.box(x,y+t*11.95,z,span-1.92,.17,12.28,P.steel);
      for (const q of both) {
        f.box(x+q*(span*.5-1.19),y+t*12.1,z,.41,.38,13.21,P.alloy);
        f.box(x,y+t*12.06,z+q*4.86,span-4,.24,.49,P.basalt);
      }
    }
  }
}

export function pipeRack(f,s,t) {
  // Tie the exposed utility run back into the bridge above the glazing.
  // Place the saddles on each of its two slopes, not a single straight line.
  for (const u of [142,165,204,238,262,302,322]) {
    const z=u<187 ? 22-20*(u-123)/64 : 2-41*(u-187)/135;
    const h=u<187 ? 45+8*(u-123)/64 : 53+15*(u-187)/135;
    const x=s*u,y=t*(h+4.65);
    const end=u===322;
    f.box(x,y,z-6.49,end?11:3.81,17.1,9.48,P.steel,.92);
    for (const q of both) {
      f.box(x,y+q*7.26,z-.11,3.86,1.92,6.01,enamel,.41);
      f.beam([x,y+q*7.26,z+2.86],[x,y+q*7.26,z+3.46],1.43,P.alloy,1.43,8);
    }
    f.box(x,y,z+2.42,3.72,14.46,1.51,P.steel,.41);
    f.box(x,y,z+3.23,2.53,11.8,.41,graphite,.32);
    for (let j=0;j<4;j++) {
      const a=t*(h+j*3.1);
      const d=j ? 2.71 : 3.19;
      if (end) f.box(x,a,z,5.6,3.1,4.51,P.slate,.41);
      else f.beam([x-s*2.7,a-t*.3,z+.83],[x+s*2.7,a+t*.3,z-.83],d,turned(P.slate),d,16);
      f.box(x,a,z+3.47,2.02,1.81,.32,enamel,.25);
      f.box(x,a,z+3.71,1.11,.26,.23,j===2 ? bronze : P.alloy);
    }
  }
}
