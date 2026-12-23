import { P } from './fabrication.js';

const turn=2*Math.PI;
const sides=[-1,1];

// A pair of guide rails runs through the pressure drum. Maintenance decks
// cantilever from the rails. Only enclosed crossovers have lit windows.
function liftBay(f,r,y,h,j,dt) {
  const centre=(j+.5)*dt;
  const z=r*1.126*Math.cos(dt*.5);
  const w=r*2.236*Math.sin(dt*.5);
  const pitch=Math.min(w,h);
  const variant=(j*7+Math.floor(y/117))%11;
  const left=variant%2===0 ? -1 : 1;
  const dock=variant===0 || variant===5 || variant===-3;
  f.at(z*Math.sin(centre),y,z*Math.cos(centre),centre,()=>{
    const bay=(x,v,d,a,b,c,coat,cut=0)=>
      f.box(w*x,h*v,pitch*d,w*a,h*b,pitch*c,coat,cut*pitch);
    bay(0,0,-.061,.99,.89,.143,P.basalt);
    const u=.274*left;
    for (const sign of sides) {
      const x=u+sign*.082;
      bay(x,0,.026,.067,.95,.092,P.steel);
      bay(x,0,.081,.027,.94,.037,sign===left ? P.alloy : P.copper);
    }
    // The column widens into a foot and a lintel under the two flanges.
    const post=left*.454*w;
    f.rail([[-.498, .18,.175],[-.29,.088,.09],[.28,.092,.098],[.47,.157,.18]]
      .map(([v,b,d])=>[v*h,post,-pitch*.044,b*w,d*pitch,pitch*.018]),P.slate,true);
    const offset=-.169*left;
    const levels=dock ? [-.29,.23] : variant%3 ? [-.24,.015,.24] : [-.31,-.15,.12,.32];
    for (let i=0;i<levels.length;i++) {
      const v=levels[i];
      const ledge=i%2 ? .092 : .065;
      bay(offset,v,.028,.642,.041,ledge+.071,P.steel);
      bay(offset,v+.021,ledge,.64,.018,.05,i===1 ? P.pearl : P.alloy);
      if (i===1 || dock) {
        bay(offset,v-.05,.041,.581,.055,.05,dock ? P.hotel : P.office);
        for (const s of sides) bay(offset+.18*s,v-.05,.071,.016,.06,.025,P.slate);
      }
    }
    if (dock) {
      bay(u,-.055,.128,.203,.24,.122,P.slate,.044);
      bay(u,-.035,.199,.168,.17,.047,P.alloy,.021);
      bay(u,-.012,.23,.121,.046,.026,P.seam);
      bay(u,-.012,.245,.076,.008,.01,P.gold);
    } else {
      for (const s of sides) {
        const x=offset+.154*s;
        if (s===left && variant%3===0) {
          f.beam([w*(x-.13),-.32*h,.11*pitch],[w*(x+.13),.32*h,.11*pitch],pitch*.034,P.alloy);
        } else {
          bay(x,0,.079,.049,.76,.072,s===1 ? P.blue : P.steel);
          bay(x,.02,.128,.014,.61,.039,s===left ? P.copper : P.alloy);
        }
      }
    }
  });
}

// The spine is an orbital elevator interchange. A service core continues
// through the bearings, surrounded by tapered hollow shield petals. Only the
// middle floors meet the radial lines. Heights and radii are in metres.
export function spindle(f) {
  if (!f.detail) {
    f.revolve([[90,-44600],[390,-44600],[425,-42180],[720,-41900],[720,-39800],
      [1330,-38300],[1460,-30300],[1970,-28800],[1970,-24000],[1560,-23300],
      [1730,-19100],[2480,-18500],[2510,-15000],[2850,-12400],[3140,-9700],
      [3160,13600],[3010,15500],[2560,15850],[2560,19200],[1770,19800],
      [1670,29300],[1130,29700],[1010,34600],[510,35200],[510,39600],
      [245,40400],[170,42600],[90,42600]],P.steel,0,turn,72);
    for (const [y,r,h] of [[-38300,1350,520],[-29700,2200,1060],[-25000,2470,1990],
      [-16600,3470,3140],[-11850,3250,1150],[-7100,3790,2470],[-2000,4260,4670],
      [4210,3940,2910],[10300,3840,1860],[14550,3680,1520],[17800,2430,1910],
      [22400,2070,1780],[28200,2110,1630],[33000,1380,960],[38400,770,910]]) {
      f.ring(r*.71,y,r*.79,h,P.basalt,Math.min(h*.26,r*.1),0,turn,84);
      for (const s of sides) {
        f.ring(r*.96,y+s*h*.39,r*.42,h*.18,s===1 ? P.pearl : P.slate,h*.05,0,turn,84);
        f.ring(r*1.04,y+s*h*.22,r*.21,h*.037,P.copper,0,0,turn,84);
      }
    }
  } else {
    // Pressure seals above and below the free spinning transfer drum.
    for (const s of sides) {
      const y=17800+s*1135;
      f.ring(2920,y,1310,316,P.slate,68,0,turn,96);
      f.ring(3400,y+s*102,410,97,P.pearl,18,0,turn,96);
      f.ring(3140,y+s*183,570,102,P.copper,26,0,turn,96);
    }
    for (let j=0;j<40;j++) f.at(0,0,0,j*turn/40,()=>{
      const y=17980;
      f.beam([0,y-3100,3320],[0,y-1260,3190],103,P.alloy,237);
      f.beam([0,y-2790,3420],[0,y-1540,3350],51,P.glass,115);
      f.beam([0,y+1000,3350],[0,y+2590,1530],132,P.steel,217);
      if (j%3===0) f.beam([0,y+1150,3350],[0,y+1810,2630],163,P.pearl,216);
    });
    // Transformer floors and ribbon windows under the broad flange lips.
    for (const [y,r,N,h] of [[-37600,1380,17,520],[-30000,2270,27,830],
      [-24600,2520,35,1110],[-20100,1650,19,810],[-13700,2760,36,1400],
      [-7140,4100,50,1510],[-1770,4500,57,2220],[4690,4270,43,940],
      [10100,3900,42,1100],[14420,3950,31,570],[21240,1820,37,1060],
      [26850,1710,19,560],[31710,1080,26,560],[37600,545,12,930]]) {
      f.ring(r,y,r*.24,h,P.seam,28,0,turn,72);
      for (let j=0;j<N;j++) {
        liftBay(f,r,y,h,j,turn/N);
      }
      f.ring(r*1.083,y+h*.51,r*.18,71,P.alloy,13,0,turn,92);
    }
    for (let i=0;i<42;i++) f.at(0,0,0,i*turn/42,()=>{
      const y=26500+f.rng()*4110;
      f.lathe(0,1710,[[19240,94],[y-155,117],[y,61,P.ivory]],i%4 ? P.slate : P.copper,9);
      f.lathe(0,1530,[[-27600,117],[-22000,144],[-18500,85]],P.alloy,10);
      f.lathe(0,3180,[[-11200,119],[13250,157]],i%4 ? P.copper : P.steel,8);
      const h=36500+f.rng()*5100;
      f.beam([0,31800,830],[0,h,790],27,P.alloy);
      if (i%6===0) f.box(0,h,790,39,50,39,P.strobe);
    });
  }
  for (let i=0;i<6;i++) f.at(0,0,0,turn*i/6,()=>{
    const large=i%2===1;
    petal(f,large ? 1 : .61,large);
    if (!large) {
      // Below the interchange the orbital yards are suspended well off the
      // core. Long radial slots open on Rhea and leave room for traffic.
      const offset=6900;
      if (!f.detail) {
        f.rail([[-24300,0,-4830,640,520,135],[-23500,0,-5360,1350,1120,240],
          [-16800,0,-offset,2190,1720,367,P.pearl],[-7100,0,-7420,2960,2340,411],
          [-4200,0,-6630,2350,2000,350,P.ivory],[-850,0,-4400,1350,1970,327,P.blue]],P.steel,true);
        f.beam([0,-22400,5190],[0,-24710,1800],483,P.blue,650);
        f.beam([0,-6400,6800],[0,-7600,3360],1060,P.blue,1260);
        f.beam([0,-16600,6200],[0,-16300,2910],1470,P.slate,1400);
      } else {
        for (const s of sides) {
          f.beam([s*951,-16900,7500],[s*1320,-6870,8370],228,P.alloy,302);
          f.beam([s*750,-16200,7690],[s*1010,-7070,8540],77,P.copper);
          f.beam([s*693,-16200,7720],[s*954,-7070,8550],39,P.glass);
          f.lathe(s*692,6580,[[-20900,119],[-20300,347],[-19400,351],[-19300,357,P.red],
            [-18600,357],[-18400,367,P.steel],[-17600,327],[-16600,226,P.slate]],P.pearl,16);
        }
        for (let j=0;j<20;j++) {
          const y=-15800+j*422,z=7780+j*40;
          f.box(0,y,z,1360,255,140,j%4 ? P.seam : P.steel,60);
          for (const s of sides) f.box(390*s,y+74,z+82,531,63,51,j%3 ? P.atrium : P.cells);
        }
      }
    }
  });
  // Split crown. One deep-space communications blade continues above the
  // second bearing, the other carries the shorter transfer galleries.
  for (const s of sides) f.at(0,0,0,1.08+(s>0 ? Math.PI : 0),()=>{
    const top=s<0 ? 45100 : 38530;
    if (!f.detail) {
      f.rail([[18800,0,-1760,900,1500,194],[21400,0,-3700,1330,2150,380],
        [28900,0,-4680,1540,2450,240,P.ivory],[top-4700,0,-4830,1170,2090,235,P.ivory],
        [top-1700,0,-5140,920,1220,220,P.pearl],[top,0,-5380,630,590,113,P.blue]],P.steel,true);
      f.beam([0,28100,1660],[0,25500,4400],570,P.alloy,720);
      f.beam([0,32500,960],[0,30600,4830],377,P.slate,563);
    } else {
      for (const side of sides) {
        f.beam([side*752,28600,4870],[side*606,top-4700,4870],116,P.blue,1110);
        f.beam([side*835,28600,4780],[side*666,top-4700,4780],58,P.copper,367);
        f.beam([side*467,29700,5850],[side*370,top-4840,5860],152,P.slate,98);
        f.beam([side*467,29700,5910],[side*370,top-4840,5920],56,P.glass,37);
      }
      f.beam([0,28100,5820],[0,top-4840,5860],455,P.red,135);
      for (let j=0;j<13;j++) {
        const x=385*(f.rng()-.5), h=top+f.rng()*1490;
        f.beam([x,top-1780,5400],[x,h,5400],12+f.rng()*44,P.steel);
        if (!j) f.box(x,h,5400,51,84,54,P.strobe);
      }
    }
  });
}

function petal(f,k,long) {
  const high=long ? 14800 : 10400;
  if (!f.detail) {
    f.rail([[-9500,0,-3570,1170*k,1090,250],[-5200,0,-5480,2350*k,2280,372],
      [-2600,0,-6180,2840*k,2900,440,P.pearl],[3360,0,-6980,2770*k,2800,468,P.ivory],
      [7380,0,-6840,2260*k,2460,342,P.ivory],[high-1750,0,-5240,1670*k,1800,311,P.pearl],
      [high,0,-3970,1120*k,1400,210,P.slate]],P.steel,true);
    f.beam([0,4150,3690],[0,5800,6720],1280*k,P.blue,2150);
    f.beam([0,-1900,3910],[0,1300,6200],1510*k,P.steel,1140);
  } else {
    const sections=[[-4470,6760,1870],[-2700,7600,2360],[3200,8400,2180],[7350,8090,1620],[high-1700,6120,1130]];
    for (let j=1;j<sections.length;j++) {
      const [y0,r0,w0]=sections[j-1], [y1,r1,w1]=sections[j];
      for (const s of sides) {
        f.beam([s*w0*k*.43,y0,r0-131],[s*w1*k*.43,y1,r1-131],290*k,P.blue,510);
        f.beam([s*w0*k*.43,y0,r0+123],[s*w1*k*.43,y1,r1+123],130*k,P.alloy,64);
        f.beam([s*w0*k*.335,y0,r0+8],[s*w1*k*.335,y1,r1+8],58*k,P.copper,67);
      }
      f.beam([0,y0,r0],[0,y1,r1],w1*k*.52,P.basalt,266);
      for (const s of sides) {
        f.beam([s*w0*k*.179,y0,r0+145],[s*w1*k*.179,y1,r1+145],48*k,P.alloy,72);
        f.beam([s*w0*k*.132,y0,r0+139],[s*w1*k*.132,y1,r1+139],27*k,P.copper,43);
      }
      for (let i=0;i<8;i++) {
        const a=(i+.5)/8, z=r0+(r1-r0)*a, y=y0+(y1-y0)*a, w=w0+(w1-w0)*a;
        f.box(0,y,z+70,w*k*.66,44,260,i===0 ? P.pearl : P.slate,12);
        if (i%3===0) {
          f.box(0,y+43,z+153,w*k*.27,51,60,P.office);
          f.box(0,y+74,z+166,w*k*.31,16,79,P.steel);
          f.box(0,y,z+207,w*k*.097,7,17,P.gold);
        }
      }
    }
  }
}
