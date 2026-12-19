// node tools/woodland-shots.js before [webgpu|webgl] [landing,old,roots,glade,side,log,edge,...]
// For the grass and root comparison use old,roots,side,log,close,path,lawn,grove,base
// in that order. Changing the sun also changes the default landing heading.
// Optional WOODLAND_QUERY adds fixed weather, camp=1 or woodlandView=... to the URL.
// WOODLAND_PROFILE=1 separates game submissions and pass timestamps from RAF.
// WOODLAND_PROFILE=paired measures full/off/off/full without reloading the planet.
import { mkdir, writeFile } from 'node:fs/promises';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';
import { measureWoodland } from './woodland-metrics.js';

const [label = 'review', renderer = 'webgpu', requested = 'landing,old,roots,glade,side,log,edge'] = process.argv.slice(2);
const paired = process.env.WOODLAND_PROFILE === 'paired';
const profile = paired || process.env.WOODLAND_PROFILE === '1' ? await import('./perf-webgpu-bench.js') : null;
const out = 'test-results/woodland-study/' + label;
const query = 'nolock=1&nohero=1&time=0&freeze=1&renderer=' + renderer + '&' +
  (process.env.WOODLAND_QUERY || 'weather=clear&quality=ultra&fsr=native');
const centre = [0.729050469047498, -0.25896747660936736, 0.6335781401218006];
const edge = [0.7301535971611658, -0.25816624111227165, 0.632634109499773];
const forward = [-0.665808301221722, -0.4829430209814031, 0.568740137944915];
const outlook = [.698598399160487,-.2040347476116291,.6858061668266504];
const valley = [.7017094500291235,.3827356682577461,-.600930325398146];
const rainforest = [.780678715631945,.1,.6168798448314362];
const sites = {
  ridge: [0,0,-6,0,outlook,0,35], second: [6,-4,-6,0,outlook,0,35],
  landing: [0, 0], old: [86, 22], roots: [86, 22, -24], glade: [-54, 62],
  side: [-54, 62, 0, 100], log: [-80, -25], edge: [0, 0],
  close: [86,22,-18], route: [86,22], path: [86,22,-17], camp: [0,0,-13], yard: [0,0,-24],
  lawn: [-68,24], grove: [42,4,0,0,rainforest,0,43], base: [42,4,-21,0,rainforest,0,43],
  wet: [0,0,-8,0,[.541545650692364,-.175,.8222550141021848],0,29],
  bank: [52,-15,0,0,[.7159086280986664,.085,.6930006033286589],0,36],
  ledge: [36,14,0,105,[.4954898532593492,-.33,.8034860330565982],0,27],
  high: [32,-48,0,0,[.9021623335926836,.275,.3323824962999758],0,33],
  other: [0,0,0,0,[-.669180030829574,-.42,.6130237241240588],2,28],
  ice: [0,0,0,0,[-.669180030829574,-.42,.6130237241240588],2,28],
  dusk: [86,22,3,0,centre,0,9,true],
  ...JSON.parse(process.env.WOODLAND_SITES || '{}'),
};
await mkdir(out, { recursive: true });
const browser = await launchWebGPUHardwareBrowser({ args: ['--use-angle=d3d11', '--enable-gpu'] });
const { server, port } = await startServer(0);
const errors = [], report = { query, errors, scenes: {} };
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 810 } });
  page.on('requestfailed', req => {
    if (/manifest\.json/.test(req.url())) console.warn('Manifest', req.url(), req.failure()?.errorText);
  });
  page.on('pageerror', e => {
    if (errors.length < 6) {
      console.warn(e.stack || String(e));
      errors.push(String(e));
    }
  });
  page.on('console', m => {
    if (/GPUValidationError|Error while parsing WGSL|Invalid RenderPipeline|shader error|validation error/i.test(m.text())
        && errors.length < 6) errors.push(m.text().slice(0, 800));
  });
  if (profile) await page.addInitScript(profile.pageInstrumentation);
  await page.goto('http://127.0.0.1:' + port + '/?' + query);
  await page.waitForFunction(() => window.NMS?.booted && NMS.startupGates().systemBuilt && NMS.frame() > 10, null, { timeout: 240000 });
  await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
  report.backend = await page.evaluate(() => {
    NMS.setAdaptiveQualityLocked(true);
    NMS.resetAdaptiveQuality();
    NMS.setTimeFrozen(true);
    NMS.setBuildBudget(50);
    return NMS.stats().rendererBackend;
  });
  if ((renderer === 'webgl' ? 'webgl2' : renderer) !== report.backend) throw new Error('Backend ' + report.backend);
  console.log(report.backend, query);
  let previous, defaultView;
  for (const name of requested.split(',')) {
    if (name === 'roundtrip') {
      // The flight and walking sequences share a scar. Skip only the
      // interior walk between the pilot seat and the rear ramp.
      const wait = predicate => page.waitForFunction(predicate, null, { timeout: 90000 });
      const pose = async key => {
        if (errors.length) throw Error(errors[0]);
        const s = await page.evaluate(() => {
          const { state, alt, terrainPending, frame } = NMS.stats();
          return { state, alt, terrainPending, frame, pad: NMS.referenceState().shipLocal };
        });
        console.log(key, s.state, s.alt, s.terrainPending);
        await page.screenshot({ path: out + '/' + key + '.png', timeout: 60000 });
        report.scenes[key] = s;
        await writeFile(out + '/report.json', JSON.stringify(report, null, 2));
      };
      await page.evaluate(dir => {
        const p = NMS._planet(0), r = p.surfaceRadius(new NMS._THREE.Vector3(...dir));
        NMS.teleport(0, (r + 145 - p.R) / p.R, { dir, horizon: true, pitch: -.34 });
        NMS.shipVisible(true);
        NMS.shipViewDebug.setViewMode('chase');
      }, centre);
      await page.waitForTimeout(4500);
      await wait(() => NMS.state === 'space' && NMS.idle());
      await pose('approach');
      await page.keyboard.press('KeyL');
      await wait(() => NMS.state === 'landing' && NMS._internals.ship.parkAmt >= .50);
      await pose('descending');
      await wait(() => NMS.state === 'landed');
      if (await page.evaluate(() => NMS._internals.ship.hoverMode)) throw Error('Expected ground landing');
      // Simulation state can change before the final chase frame has
      // reached the screen. Capture the settled cockpit at touchdown.
      const touched = await page.evaluate(() => NMS.frame());
      await page.waitForFunction(f => NMS.frame() >= f + 24 && NMS.state === 'landed',
        touched, { timeout: 90000 });
      await pose('parked');
      await page.keyboard.press('KeyF');
      await wait(() => NMS.state === 'shipwalk' && NMS.shipViewState().seatT >= 1);
      await page.evaluate(() => NMS.shipViewDebug.teleportNearRamp());
      await page.waitForTimeout(350);
      if (!await page.evaluate(() => NMS.exitShip())) throw Error('Ramp exit failed');
      await wait(() => NMS.state === 'walk');
      // Ramp exit leaves the walker looking back towards the ship.
      await page.evaluate(() => { NMS.lookYaw(180); NMS.lookPitch(-12); });
      await page.keyboard.down('w');
      await page.waitForTimeout(2700);
      await page.keyboard.up('w');
      await pose('onfoot');
      await page.keyboard.down('s');
      await page.waitForTimeout(2400);
      await page.keyboard.up('s');
      if (!await page.evaluate(() => NMS.board())) throw Error('Ramp boarding failed');
      await wait(() => NMS.state === 'shipwalk' && NMS.shipViewState().rampWalkable);
      await page.evaluate(() => NMS.shipViewDebug.teleportNearSeat());
      await page.waitForTimeout(350);
      await page.keyboard.press('KeyF');
      await wait(() => NMS.state === 'landed' && NMS.shipViewState().seatT >= 1);
      await page.evaluate(() => NMS.shipViewDebug.setViewMode('chase'));
      await page.waitForTimeout(500);
      await page.keyboard.press('Space');
      await wait(() => NMS.state === 'takeoff' && NMS._internals.ship.parkAmt < .4);
      await pose('lifting');
      await wait(() => NMS.state === 'space');
      await pose('departing');
      if (errors.length) throw Error(errors[0]);
      previous = null;
      continue;
    }
    const [x, y, pitch = 0, yaw = 0, dir, planet = 0, sun, faceSun = false] = sites[name];
    const site = name === 'other' ? await page.evaluate(index => {
      const p = NMS._planet(index), V = NMS._THREE.Vector3;
      for (let i=0; i<4000; i++) {
        const a = i*2.39996323, y = 1-(i+.5)/2000, r = Math.sqrt(1-y*y);
        const dir = new V(r*Math.cos(a),y,r*Math.sin(a));
        const h = p.height(dir,p.fullMaxFreq);
        if (!p.hasLiquid || h > p.seaLevel+20) return dir.toArray();
      }
      throw Error('No dry landing on body '+index);
    },planet) : name === 'edge' ? edge : dir || centre;
    const reset = JSON.stringify(site) !== previous || ['camp','yard','close','path','route'].includes(name);
    previous = JSON.stringify(site);
    if (reset) {
      defaultView = await page.evaluate(({ site, planet, front }) => {
        if (!NMS.landAt(planet, site, front)) throw new Error('Not landable');
        NMS.shipVisible(false);
        NMS.lookPitch(-9);
        const { yaw, pitch } = NMS._internals.walkCtl;
        return { yaw, pitch };
      }, { site, planet, front: name === 'edge' ? forward : site === outlook ? valley : null });
      await page.waitForTimeout(6000);
    }
    const position = await page.evaluate(({ name, site, x, y, pitch, yaw, planet, sun, faceSun, defaultView }) => {
      Object.assign(NMS._internals.walkCtl,defaultView);
      const p = NMS._planet(planet), V = NMS._THREE.Vector3;
      const n = new V(...site), u = new V(-n.z, 0, n.x).normalize(), v = new V().crossVectors(n, u);
      const pos = n.clone().addScaledVector(u, x / p.R).addScaledVector(v, y / p.R).normalize().toArray();
      let look;
      if (name === 'camp' || name === 'yard') {
        const c = NMS._internals.surfaceGameplay;
        if (c.campPlanet !== p) throw Error('Use camp=1');
        const [e,,f] = c.campAxes;
        const eye = c.campOriginLocal.clone().addScaledVector(f,name === 'camp' ? 16 : 7).addScaledVector(e,-2);
        look = c.campOriginLocal.clone().sub(eye);
        eye.normalize().toArray(pos);
      }
      if (!NMS.setWalkDirection(pos)) throw new Error('Walk fixture failed');
      if (look) {
        const w = NMS._internals.walkCtl, right = new V(), front = new V();
        w.frame(w.posLocal.clone().normalize(),right,front);
        w.yaw = Math.atan2(look.dot(right),look.dot(front));
        w.updateQuat();
      }
      if (sun != null) NMS.setSunAltitude(planet, sun, { faceSun });
      if (pitch) NMS.lookPitch(pitch);
      if (yaw) NMS.lookYaw(yaw);
      return pos;
    }, { name, site, x, y, pitch, yaw, planet, sun, faceSun, defaultView });
    await page.waitForTimeout(reset ? 5500 : 2400);
    await page.waitForFunction(() => NMS.stats().terrainPending === 0 && !NMS._plants?.pending?.size &&
      !NMS._plants?.queue?.length, null, { timeout: 60000 }).catch(() => {});
    // A cold pipeline may take many seconds. RAF can keep ticking
    // while no game frame is delivered. Avoid capturing the previous sky.
    const startFrame = await page.evaluate(() => NMS.frame());
    await page.waitForFunction(start => NMS.frame() >= start+28 && NMS.stats().performanceFrames > 25 &&
      NMS.stats().state === 'walk' && !NMS.stats().terrainPending, startFrame, { timeout:120000 });
    if (planet === 0 && !query.includes('plants=0') && !query.includes('rocks=0')) {
      // Wait independently for the scan manifests. Both work queues are
      // also empty while these are still loading, especially on cold boots.
      const scansReady = () => NMS._rocks?.ready && NMS._plants?.ready;
      if (!await page.waitForFunction(scansReady, null, { timeout: 30000 }).catch(() => false)) {
        console.warn('Retrying optional scans', name);
        await page.evaluate(() => {
          for (const field of [NMS._rocks, NMS._plants]) {
            if (field?.planet && !field.ready) field.setPlanet(field.planet);
          }
        });
        await page.waitForFunction(scansReady, null, { timeout: 45000 })
          .catch(() => console.warn('Capture uses scan fallback', name));
      }
    }
    await page.waitForTimeout(2300);
    if (name === 'route') {
      report.walk = [];
      await page.keyboard.down('w');
      try {
        for (let i=0; i<10; i++) {
          await page.waitForTimeout(475);
          const frame = await page.evaluate(() => {
            const w = NMS._internals.walkCtl, p = w.planet;
            const desc = p.terrainMaterial.userData.wgslWorld;
            return { at:w.posLocal.toArray(), eyes:w.posLocal.length()-p.surfaceRadius(w.posLocal.clone().normalize()),
              queue:NMS.stats().terrainPending, trees:desc?.scrub?.grove?.trees.length, frame:NMS.stats().frame };
          });
          report.walk.push(frame);
          if (i%2 === 0) await page.screenshot({path:out+'/walk-'+i+'.png'});
        }
      } finally { await page.keyboard.up('w'); }
    }
    if (name === 'close' || name === 'path') {
      await page.evaluate(name => {
        const w=NMS._internals.walkCtl, p=w.planet, V=NMS._THREE.Vector3;
        const g=p.terrainMaterial.userData.wgslWorld.scrub.grove;
        let target;
        if (name === 'close') {
          target=g.trees.filter(t=>t.radius>.31).sort((a,b)=>a.root.distanceTo(w.posLocal)-b.root.distanceTo(w.posLocal))[0].root;
        } else {
          const bed=new Float32Array(4), probe=new V();
          let best=0;
          for(let i=-54;i<=54;i++) for(let j=-54;j<=54;j++) {
            probe.copy(w.posLocal).addScaledVector(g.u,i*.25).addScaledVector(g.v,j*.25);
            const score=g.sample(probe,bed)[2] - .005*probe.distanceTo(w.posLocal);
            if(score>best) { target=probe.clone(); best=score; }
          }
        }
        if (!target) throw Error('Missing target '+name);
        const dir=target.clone().sub(w.posLocal).projectOnPlane(w.posLocal.clone().normalize()).normalize();
        const point=target.clone().addScaledVector(dir,name==='close'?-3.3:-4.6).normalize();
        NMS.setWalkDirection(point.toArray());
        const right=new V(), front=new V();
        w.frame(point,right,front);
        w.yaw=Math.atan2(dir.dot(right),dir.dot(front));
        w.updateQuat();
      },name);
      await page.waitForTimeout(2300);
    }
    if (errors.length) throw Error(errors[0]);
    const stats = await page.evaluate(async () => {
      const frames = [];
      for (let i = 0; i < 36; i++) frames.push(await new Promise(requestAnimationFrame));
      const s = NMS.stats();
      const p = NMS._internals.walkCtl.planet, { scrub, floor } = p?.terrainMaterial?.userData?.wgslWorld || {};
      const g = scrub?.grove;
      const cover = { bare:0, moss:0, turf:0, shaded:0, worn:0 };
      if (g) {
        const sample = new Float32Array(4), probe = scrub.eye.clone();
        const pos = NMS._internals.walkCtl.posLocal;
        for (let j=-24; j<24; j++) for (let i=-24; i<24; i++) {
          probe.copy(pos).addScaledVector(g.u,i*.25).addScaledVector(g.v,j*.25);
          const [mat,moss,wear,shade] = g.sample(probe,sample);
          if (wear>.5) cover.worn++;
          else if (moss>.44) cover.moss++;
          else if (mat>.58) cover.bare++;
          else cover.turf++;
          if (shade>.65) cover.shaded++;
        }
        for (const k in cover) cover[k] /= 48*48;
      }
      return { planet:p?.type, body:p?.bodyId, woodland:g && { cover, trees:g.trees.length, logs:g.logs.length, ms:g.elapsed, revision:g.version,
          pollen:floor?.motes?.mesh?.visible ? floor.motes.mesh.count : 0, camp:scrub.camp?.length,
          marks:floor?.tiles.reduce((n,t)=>n+t.leaves.length,0),
          atRoots:floor?.tiles.reduce((n,t)=>n+t.leaves.filter(m=>m.bank).length,0),
          bed:Array.from(g.sample(scrub.eye,new Float32Array(4))), rootBanks:scrub.roots?.visible, leaves:floor?.drift?.meshes.map(m=>m.count),
          species:g.trees.slice(0,4).map(t=>[t.entry.name,t.entry.stage,t.radius]) },
        camera: NMS._internals.walkCtl.posLocal.toArray(), quat:NMS._internals.walkCtl.quat.toArray(),
        timings: Object.fromEntries(Object.entries(s).filter(([k,v])=>/time|gpu|cpu|frame|ms$|drawcall/i.test(k) && typeof v === "number")), terrain: s.terrainPending, scans: s.terrainScans, gpu: s.gpu, quality: s.quality,
        rafHz: Math.round(35000 / (frames.at(-1) - frames[0])), state: s.state,
        rocks: NMS._rocks?.assets?.length, plants: NMS._plants?.kinds?.length,
        pending: NMS._plants?.pending?.size, queue: NMS._plants?.queue?.length };
    });
    if (profile) {
      await page.evaluate(profile.installSections, true);
      if (paired) stats.comparison = [];
      for (const enabled of paired ? [true, false, false, true] : [null]) {
        if (paired) {
          const start = await page.evaluate(enabled => {
            const { scrub } = NMS._internals.walkCtl.planet.terrainMaterial.userData.wgslWorld;
            scrub.localBed = enabled;
            return NMS.frame();
          }, enabled);
          await page.waitForFunction(({ start, enabled }) => {
            const { scrub, floor } = NMS._internals.walkCtl.planet.terrainMaterial.userData.wgslWorld;
            return !!scrub.grove === enabled && floor.places === enabled && !floor.pending &&
              NMS.frame() > start + 40 && NMS.stats().terrainPending === 0;
          }, { start, enabled }, { timeout: 90000 });
          await page.waitForTimeout(1400);
        }
        const timing = await page.evaluate(profile.samplePage, 4500);
        if (renderer === 'webgpu' && !timing.gpu?.frames) throw Error('Missing GPU timestamps');
        if (paired) stats.comparison.push({ enabled, timing });
        else stats.delivery = timing;
        console.log('delivery', enabled, timing.presentedFps, 'cpu', timing.cpu.mean, 'gpu', timing.gpu?.mean);
      }
    }
    const data = await page.screenshot({ path: out + '/' + name + '.png', timeout: 60000 });
    report.scenes[name] = { site, position, pitch, yaw, planet, sun, faceSun, stats, metrics: measureWoodland(data) };
    console.log(name, stats.state, stats.rafHz, stats.terrain, stats.rocks, stats.plants, errors.length);
    await page.evaluate(({ pitch, yaw }) => { if (yaw) NMS.lookYaw(-yaw); if (pitch) NMS.lookPitch(-pitch); }, { pitch, yaw });
    await writeFile(out + '/report.json', JSON.stringify(report, null, 2));
    if (errors.length) throw new Error(errors[0]);
  }
} finally {
  await browser.close();
  server.close();
}
