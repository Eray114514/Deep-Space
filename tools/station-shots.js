// Real campaign scene, hardware renderer and post. Poses are relative to the
// moving port, in metres. Only HUD and (on survey views) the ship are hidden.
// PORT=zhenhai selects the yard cameras. TIME=hours overrides the clock.
// SEAMS=0 removes the fine service-cover relief; the structural joints stay.
// Set POSE='[eye,aim,roll,time,ship,bay,open,arrival,zoom]' and any new view
// name. TWINPORT=1 adds the ?twinport=1 stand-in at Zhenhai's site.
import { mkdir } from 'node:fs/promises';
import { clusterQuery, sampleClusters } from './cluster-sample.js';
import { startServer } from './server.js';
import { launchTestBrowser, openTestGame } from './test-renderer.js';
import { TITLE_HOURS } from '../src/station/arrival.js';

const tianque = {
  hero: [undefined,undefined,undefined,TITLE_HOURS,false,null,0,0],
  flyin: [undefined,undefined,undefined,TITLE_HOURS,false,null,0,2.15],
  // Bracket the former 320 km transition and inspect the same structure
  // through a longer lens without translating the camera.
  orbitalOuter: [[190006,176064,-189033],[0,-1800,0],-.735,TITLE_HOURS],
  orbitalShell: [[300000,277500,-298750],[0,-1800,0],-.735,TITLE_HOURS],
  orbitalBlend: [[214800,198690,-213905],[0,-1800,0],-.735,TITLE_HOURS],
  orbitalInner: [[188822,174967,-187856],[0,-1800,0],-.735,TITLE_HOURS],
  orbitalZoom: [[190006,176064,-189033],[0,-1800,0],-.735,TITLE_HOURS,false,null,0,null,3],
  darkFront: [[0,10,581],[0,-40,-25],.04,8.57,false,'A01',1],
  darkLimb: [[6600,180,-64634],[0,0,0],.02,8.57],
  darkPier: [[-4380,2040,45580],[-3150,510,41840],.06,8.57],
  darkQuay: [[11220,570,36650],[9800,107,35390],.05,8.57],
  seamStudy: [[504,44,-106],[484,41,-138],0,3.02,false,'A01'],
  bayFront: [[0,10,581],[0,-40,-25],.04,3.75,false,'A01',1],
  airside: [[-16,9,38],[-7,5,0],0,2.45,false,'A01'],
  wall: [[11440,815,35510],[9980,614,35570],-.07,2.68],
  abutment: [[1620,604,15480],[1060,211,17200],.05,2.8],
  bearingAft: [[0,180,64680],[0,180,65300],0,3.7,true],
  bearingRear: [[12000,180,-62400],[0,180,43500],0,3.7,true],
  finalApproach: [[0,180,44200],[0,180,43500],0,3.7,true],
  homeward: [[0,8,433],[0,2,0],0,2.2,false,'A01',.8],
  lockface: [[85,172,16053],[-282,38,16392],-.105,2.71],
  lockseal: [[-25,61,16329],[-242,41,16382],-.035,2.71],
  galleryroof: [[1562,791,15241],[1240,373,15542],.03,2.71],
  lockline: [[0,144,15786],[-184,-8,16645],-.17,2.71],
  crossrail: [[300,258,16091],[-340,60,16531],.12,2.71],
  stationarms: [[3290,1900,11020],[900,240,14370],-.13,2.66],
  banks: [[7960,3450,35050],[4900,830,34340],-.1,2.7],
  bearing: [[12300,9910,8100],[900,6850,1500],-.32,2.78],
  shaft: [[7410,24870,-3530],[210,23100,0],.22,4.8],
  dispatch: [[-5.4,-20.3,-191],[-10.23,-20.34,-186.5],0,3.7,false,'A01'],
  concourse: [[10680,568,35870],[8800,161,36160],-.11,2.67],
  inner: [[-25,169,15000],[-430,-36,16410],.05,2.71],
  departure: [[-34,6,-151],[6,-8,-57],-.02,3.72,false,'A01',.52],
  orbitline: [[11900,1079,35740],[10560,540,35210],-.067,2.68],
  detail: [[10550,254,35610],[10030,119,35680],-.06,2.66],
  crane: [[23,4,-28],[-10,-17,-119],-.09,3.72,false,'A01'],
  overpass: [[1870,335,15190],[1180,140,15940],-.12,2.8],
  loom: [[1840,260,16100],[950,130,14800],-.06,2.8],
  crown: [[62400,62700,-51500],[0,-4800,0],-.56,4.7],
  line: [[620,1210,13350],[200,0,20200],.22,2.68],
  truss: [[-4610,-1260,16320],[-810,-100,19370],-.083,6.72],
  lunette: [[-11900,2960,37100],[-3600,270,35240],.09,2.8],
  terminus: [[2340,347,13600],[1040,0,16200],-.06,2.66],
  gallery: [[1600,116,15700],[1310,0,16120],.04,2.65],
  track: [[11100,120,36620],[9370,-220,36590],-.08,2.69],
  dawn: [[-67000,61000,-41900],[0,-5400,0],-.50,3.72],
  orbit: [[62000,54000,-38000],[0,-3600,0],.77,3.73],
  afterglow: [[62500,52100,-48700],[0,-4100,0],-.6,4.8],
  inside: [[-14,-13,-145],[0,-3,-5],0,2.63,false,'A01'],
  lane: [[21,-20.3,-99],[19,-5,-26],0,2.47,false,'A01'],
  sidewall: [[14,-17,-138],[52,-4,-74],-.07,2.62,false,'A01'],
  opening: [[-3,-13,-125],[0,0,45],0,2.93,false,'A01',.24],
  clear: [[-18,-18,-79],[3,-1,50],0,2.34,false,'A01',1],
  tram: [[13210,1590,34850],[11200,940,34320],-.11,2.67],
  stations: [[7730,2310,36700],[12030,630,34190],-.08,2.41],
  span: [[5640,3140,11640],[610,160,16960],-.13,2.66],
  bridge: [[2250,1080,15250],[900,100,16850],-.14,2.66],
  road: [[1170,556,15610],[880,292,16560],-.09,2.66],
  spineRun: [[1042,484,15370],[980,415,15830],-.06,2.66],
  viaduct: [[-3370,-1820,20980],[-720,-22,18410],.18,4.6],
  arc: [[17670,5510,37440],[10560,370,33290],-.18,2.89],
  rampart: [[13100,2270,36120],[9230,417,34140],-.12,2.56],
  skin: [[11550,1540,33340],[10220,934,33140],.09,2.75],
  quay: [[11220,570,36650],[9800,107,35390],.05,2.73],
  fly: [[2890,1690,13640],[940,130,17600],-.06,2.95,true],
  inbound: [[-1110,977,46630],[60,288,43220],.03,2.5],
  transfer: [[8370,1200,28890],[11000,350,31200],-.08,6],
  refinery: [[10770,-14280,28720],[13390,-16720,25300],-.18,2.6],
  tianque: [[-47400,49100,63500],[0,-5700,0],-1.10,3.85],
  zephyr: [[-39400,76100,61700],[0,-3100,0],.18,3.48],
  harbour: [[-4960,2660,51200],[140,630,42000],.15,2.65],
  between: [[-30400,16720,30500],[6300,-3300,6100],-.21,2.93],
  overhead: [[-22000,24950,37000],[0,2100,4500],-.16,4.3],
  silhouette: [[-67900,27300,-64900],[0,-3760,0],.84,5.74],
  ship: [[-37200,21800,43900],[-5000,7100,11400],-.31,3.95,true],
  flyby: [[19800,5300,35800],[1100,-6800,31100],-.19,3.75,true],
  approach: [[58700,41700,-53500],[0,-5400,0],-.57,4.87,true],
  transit: [[1240,880,14680],[211,112,17830],-.17,2.71,true],
  dock: [[-127,36,232],[-28,-1,0],.10,2.45,false,'A01'],
  berth: [[-34,24,197],[-8,3,0],0,2.42,true,'A01'],
  return: [[96,35,131],[57,22,0],.09,2.54,true,'A01'],
  reveal: [[118,53,102],[76,29,0],-.15,3.83,true,'A01'],
  gantry: [[69,16,83],[40,9,10],.09,2.45,false,'A01'],
  capital: [[-339,82,808],[-37,0,9],-.1,4365.2,false,'B01'],
  both: [[74100,44100,53900],[0,-5000,0],1.02,3.6],
  pair: [[83100,53900,35600],[0,-5000,0],-.88,3.84],
  gateway: [[105,26,201],[25,3,2],-.11,4.02,false,'A01'],
  transport: [[-3400,-2780,34600],[400,-2170,33930],-.25,2.55],
  midnight: [[-57000,40500,72400],[0,-3800,0],-.91,8.57],
  gate: [[120,90,2300],[0,-20,0],0,2.6,false,'A01'],
  lookback: [[92,58,640],[-14,-6,0],0,2.6,false,'A01'],
  quarter: [[980,330,1180],[-40,0,-90],0,2.6,false,'A01'],
  fromBelow: [[420,-520,1050],[0,-20,-80],0,2.6,false,'A01'],
  gateRoof: [[-1500,1500,1700],[0,0,-1200],0,2.6,false,'A01'],
  rimface: [[9000,1500,39200],[14000,0,33800],0,2.7,false],
  spindle: [[9500,3500,15500],[0,1500,0],0,2.7,false],
  canyon: [[-20,18,300],[150,20,60],0,2.6,false,'A01'],
  canyonPort: [[10,6,190],[-170,30,60],0,2.6,false,'A01'],
  portal: [[14,-4,150],[0,4,0],0,2.6,false,'A01'],
  controlTower: [[-360,470,520],[-430,520,-120],0,2.6,false,'A01'],
  jaw: [[260,-420,360],[0,-190,40],0,2.6,false,'A01'],
  gateFlank: [[1100,120,260],[560,20,-200],0,2.6,false,'A01'],
  terminalRoof: [[-1500,1500,45200],[300,700,41000],0,2.65,false],
  dockTower: [[2100,1300,45600],[3260,1700,44240],0,2.65,false],
  terminalSide: [[6400,900,46200],[2600,500,41500],0,2.65,false],
  terminalWing: [[1500,900,43300],[2600,350,39800],0,2.65,false],
  capitalLock: [[-1100,320,1900],[0,0,-100],0,2.6,false,'B01'],
  hall1: [[0,-20.3,-176],[0,-12,-60],0,2.6,false,'A01'],
  hall2: [[24,-20.3,-60],[-20,-12,-130],0,2.6,false,'A01'],
  hallHigh: [[40,18,-170],[-20,-16,-40],0,2.6,false,'A01'],
  vault: [[0,-20.3,-120],[10,30,-60],0,2.6,false,'A01'],
  bulkhead: [[14,-19.5,-150],[22,-8,-184],0,2.6,false,'A01'],
  keelPost: [[-4,-12,-140],[-2,2,-184],0,2.6,false,'A01'],
  stores: [[3,-20.3,-190],[-3,-20.4,-214],0,2.6,false,'A01'],
};
// Curie's limb eclipses the yard at 24 h. Keep a lit grazing pass for
// the door and metal studies; TIME=24 captures the same poses in darkness.
const yardSun = 21;
const zhenhai = {
  hero: [[52000,30000,-22000],[0,0,26000],0,0],
  orbit: [[81000,31000,-15400],[0,0,24600],-.31,0],
  side: [[120000,6000,26000],[0,0,26000],0,0],
  below: [[20000,-14000,118000],[0,0,24000],0,0],
  far: [[150000,60000,-90000],[0,0,26000],0,0],
  lee: [[-70000,26000,66000],[0,0,24000],0,yardSun],
  crown: [[-32000,20000,-26000],[0,0,-3500],0,0],
  claw: [[26000,-22000,20000],[0,2000,30000],0,yardSun],
  city: [[9000,-17000,-13500],[0,-3000,-6000],0,0],
  arm: [[30000,14000,20000],[12000,4000,27000],0,0],
  elbow: [[9000,26000,3000],[0,14500,9500],0,0],
  wing: [[-15500,20500,-9000],[-13000,9500,-9800],0,0],
  hull: [[-2500,2600,14500],[-8600,-4900,24500],0,yardSun],
  ship: [[9500,2500,37000],[0,9800,27000],0,yardSun],
  rail: [[5200,-7800,4300],[0,0,14500],0,0],
  tie: [[9000,-16000,35000],[0,-5000,45000],0,yardSun],
  quay: [[-6000,-13500,9000],[-2500,-10200,3800],0,yardSun],
  inbound: [[210,-8500,24300],[150,-2000,1100],0,1.51],
  root: [[210,-8500,24300],[150,-2000,1100],0,yardSun],
  keep: [[-3190,-4200,6510],[10,-5600,1910],0,yardSun],
  back: [[-690,-7500,9110],[210,-5000,1910],0,yardSun],
  basin: [[60,40,1500],[0,60,0],0,yardSun,false,'D04'],
  stage: [[40,12,520],[0,40,0],0,yardSun,false,'D04'],
  pier: [[-180,60,900],[-620,-120,760],0,yardSun,false,'D04'],
  throat: [[400,-5700,2600],[0,-1500,70000],0,0],
  lookback: [[0,30,760],[0,60,0],0,0,false,'D04'],
  gate: [[70,30,340],[0,18,0],0,yardSun,false,'D04'],
  door: [[-38,3,100],[4,0,0],0,yardSun,false,'D04'],
  panel: [[5,7,19],[0,9,0],0,yardSun,false,'D04'],
  berth: [[175,62,195],[-15,12,8],0,yardSun,false,'D04'],
  apron: [[48,-7,147],[91,-5,75],.03,yardSun,false,'D04'],
  approach: [[0,4,620],[0,0,0],0,yardSun,true,'D04',1],
  open: [[-30,6,150],[0,0,-60],0,yardSun,false,'D04',1],
  inside: [[-14,-6,-150],[0,2,10],0,yardSun,false,'D04',1],
  hall: [[40,8,-30],[-20,-8,-150],0,yardSun,false,'D04'],
  floor: [[2.3,-14.3,-142],[2.5,-15.86,-139.8],0,yardSun,false,'D04'],
  bearingAft: [[0,0,5700],[0,0,6800],0,yardSun,true,'D04'],
  bearingRear: [[12000,180,-62400],[210,-5700,1910],0,yardSun,true],
  finalApproach: [[0,4,620],[0,4,0],0,yardSun,true,'D04'],
};
const portId = process.env.PORT || '';
const portQuery = (portId ? '&port='+encodeURIComponent(portId) : '')+(process.env.TWINPORT ? '&twinport=1' : '');
const out = process.env.SHOT_OUT || (portId ? 'screenshots/port-'+portId.toLowerCase() : 'screenshots/tianque');
await mkdir(out,{recursive:true});
const width=Number(process.env.WIDTH || 1920);
const {server,port} = await startServer(0);
const browser = await launchTestBrowser();
const errors = [];
try {
  const page = await browser.newPage({viewport:{width,height:Math.round(width*9/16)}});
  const frames = Number(process.env.BENCH_FRAMES || 0);
  if (!Number.isInteger(frames) || frames<0 || frames>600) throw new RangeError('BENCH_FRAMES must be 0..600');
  const reference = process.env.BENCH_A01;
  if (frames && reference) {
    if (!/^[0-9a-f]{7,40}$/i.test(reference)) throw new Error('Use a commit hash for BENCH_A01');
    const {execFileSync} = await import('node:child_process');
    const body = execFileSync('git',['show',reference+':assets/station/a01.glb'],{maxBuffer:128*1024*1024});
    await page.route('**/assets/station/a01.glb',route=>route.fulfill({body,contentType:'model/gltf-binary'}));
  }
  function report(msg) {
    if (errors.length<8) console.error(msg.slice(0,2000));
    errors.push(msg);
  }
  page.on('pageerror', e => report(e.stack || String(e)));
  page.on('console', m => {
    if (m.type()==='error' || /validation error|invalid shader|compilation failure/i.test(m.text())) {
      report(`${m.text()} ${m.location().url}`);
    }
  });
  const navViews=['bearingAft','bearingRear','finalApproach'];
  await openTestGame(page,`http://127.0.0.1:${port}/?nolock=1&nohero=1&scene=station&time=0&freeze=1&quality=ultra&buildms=25${clusterQuery}${portQuery}`);
  if (frames) await page.evaluate(()=>{ NMS.setAdaptiveQualityLocked(true); NMS.resetAdaptiveQuality(); });
  const mask = await page.addStyleTag({content:'body > *:not(#app) { visibility: hidden !important; }'});
  const settle = async () => {
    // Compilation and uploads can skip a world draw even when RAF runs.
    await page.evaluate(()=>NMS.resetPerformanceStats());
    await page.waitForFunction(()=>NMS.stats().performanceFrames>=15,null,{timeout:60000});
    await page.evaluate(async () => {
      const {renderer} = NMS._internals;
      if (renderer.isWebGPURenderer) await renderer.backend.device.queue.onSubmittedWorkDone();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    await page.waitForTimeout(Number(process.env.HOLD || 950));
  };
  const bay = await page.evaluate(id => NMS.port(id)?.bay.id,portId);
  if (!bay) throw new Error('No port '+(portId || 'in this system'));
  const views = bay==='D04' && !process.env.TWINPORT ? zhenhai : tianque;
  const selected = process.argv[2]?.split(',') || Object.keys(views).filter(id=>!navViews.includes(id));
  // The first frame at the port starts its exterior. Wait for the hangar too.
  await page.evaluate(id => NMS.port(id).prepare(),portId);
  if (process.env.SEAMS === '0') {
    await page.evaluate(id => { NMS.port(id).material.uniforms.seamDetail.value = 0; },portId);
  }
  await settle();
  for (const id of selected) {
    const pose = views[id] || JSON.parse(process.env.POSE);
    if (process.env.TIME) pose[3]=Number(process.env.TIME);
    const navigation=navViews.includes(id);
    await mask.evaluate((el,show)=>{el.sheet.disabled=show;},navigation);
    await page.evaluate(async ([[eye,aim,roll,time=0,ship=false,bay,open=0,arrival,zoom=1],portId]) => {
      const track=arrival==null ? null : await import('/src/station/arrival.js');
      NMS.setTime(time);
      const p = NMS.port(portId);
      // Berth views are written for A01. Another port shows its own berth.
      if (!NMS.stationView(eye,aim,roll,bay==='A01' ? p.bay.id : bay,p.site.id)) throw new Error('Station not built');
      NMS.shipVisible(ship);
      const { camera }=NMS._internals;
      camera.zoom=zoom;
      camera.updateProjectionMatrix();
      if (track) {
        const { universe, nav, ship: hull }=NMS._internals;
        const shot=new track.StationArrival(p,null,false);
        shot.pose(nav,innerWidth/innerHeight,arrival);
        hull.shipQuat?.copy(nav.quat);
        universe.updateRelative(nav.pos);
      }
      p.aperture=open;
    },[pose,portId]);
    await settle();
    const lighting = await page.evaluate(id=>{
      const p=NMS.port(id), u=p.material.uniforms;
      return [u.sun.value.clone().applyQuaternion(p.group.quaternion.clone().invert()).toArray(),u.flux.value.toArray()];
    },portId);
    await sampleClusters(page, id);
    if (frames) {
      // Restore the gameplay terrain grant before timing the camera.
      await page.evaluate(()=>{ NMS.setBuildBudget(0); NMS.resetPerformanceStats(); });
      await page.waitForFunction(count=>NMS.stats().performanceFrames>=count,frames,{timeout:120000});
      const stats = await page.evaluate(id=>{
        const {performanceFrames,averageFps,medianFrameMs,p95FrameMs,dpr,adaptiveStage}=NMS.stats();
        const gate = NMS.port(id).services.gates[0];
        return {performanceFrames,averageFps,medianFrameMs,p95FrameMs,dpr,adaptiveStage,triangles:gate.geometry.index.count/3};
      },portId);
      console.log('BENCH',reference || 'current',id,JSON.stringify(stats));
      if (stats.adaptiveStage!==0) throw new Error('Adaptive quality changed');
      if (!process.env.SHOT_OUT) continue;
    }
    await page.screenshot({path:`${out}/${id}.png`,timeout:20000});
    if (navigation) {
      const marker=await page.evaluate(id=>{
        const label=document.getElementById('berth-marker');
        const {nav,ship,shipView}=NMS._internals;
        return {hidden:label.hidden,edge:label.classList.contains('offscreen'),
          paused:NMS.stats().paused,state:NMS.state,speed:nav.vel.length(),ship:ship.debugHidden,
          look:shipView.chaseLookActive(),location:NMS.port(id).localPoint(nav.pos,nav.pos.clone()).toArray(),
          width:parseFloat(getComputedStyle(label,'::after').borderTopWidth)};
      },portId);
      if (marker.hidden || marker.edge!==(id==='bearingAft') || !marker.width) throw new Error(id+' '+JSON.stringify(marker));
    }
    console.log(id,lighting.map(v=>v.map(t=>t.toFixed(2)).join(' ')).join(' / '));
  }
  if (errors.length) throw new Error(`${errors.length} errors`);
} finally {
  await browser.close();
  server.close();
}
