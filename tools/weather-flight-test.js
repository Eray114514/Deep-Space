// Hardware capture. First locate real rain on the day side, then repeat under a controlled shower.
import { startServer } from './server.js';
import { launchTestBrowser, openTestGame } from './test-renderer.js';
import { mkdirSync, writeFileSync } from 'node:fs';

const out = 'test-results/tailfin-flight/' + (process.argv[2] || 'check');
mkdirSync(out, { recursive: true });
const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
const errors = [], report = [];
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('pageerror', e => { if (errors.length < 8) console.error(e); errors.push(String(e)); });
  page.on('console', m => {
    if (m.type() === 'error' || /validation error|invalid shader|error while parsing/i.test(m.text())) {
      if (errors.length < 8) console.error(m.text().slice(0, 900));
      errors.push(m.text().slice(0, 1600));
    }
  });
  await openTestGame(page, `http://127.0.0.1:${port}/?nolock=1&nohero=1&time=0&freeze=1&quality=ultra`);
  await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
  await page.waitForFunction(() => !!NMS._internals.universe.system.planets[0]?.weatherField?.precipitationAtlas, null, { timeout: 90000 });
  const site = await page.evaluate(() => {
    const { universe } = NMS._internals;
    const p = universe.system.planets[0], d = p.sunDirLocal.clone();
    let best = -1, site;
    for (let i = 0; i < 2600; i++) {
      const y = 2 * (i + 0.5) / 2600 - 1, r = Math.sqrt(1 - y * y);
      d.set(r * Math.cos(i * 2.4), y, r * Math.sin(i * 2.4));
      const sun = d.dot(p.sunDirLocal);
      if (sun < 0.22) continue;
      const w = p.weatherAt(d), h = p.height(d, p.fullMaxFreq);
      if (h < p.seaLevel + 4 || h > 1250 || w.precipitationKind === 'snow') continue;
      const score = w.precipitation * (0.25 + 0.75 * w.coverage) + sun * 0.07;
      if (score > best) {
        best = score;
        site = { dir: d.toArray(), sun, h, precip: w.precipitation, cover: w.coverage, hours: p.weatherHours };
      }
    }
    window.site = site;
    return site;
  });
  console.log(site);
  const shot = async (name, delay = 1650) => {
    await page.waitForTimeout(delay);
    if (errors.length) throw Error(errors[0]);
    const data = await page.evaluate(() => {
      const { weatherEffects: w, ship, nodePipeline: n } = NMS._internals;
      const u = w.rainFx.uniforms;
      const stats = NMS.stats();
      return { state: stats.state, backend: stats.rendererBackend, frame: stats.frame, fps: stats.averageFps, medianMs: stats.medianFrameMs, p95Ms: stats.p95FrameMs,
        quality: stats.quality, weather: NMS._internals.universe.system.planets[0].weatherHours,
        grid: !!NMS._internals.universe.system.planets[0].liquidMat?.userData.reflectionGrid,
        ...w.state,
        level: w.rainFx.level, ground: u.uGroundValid.value, offset: u.uOffset.value.toArray(),
        cloud: n.cloudPass?.listenerDensity, ship: ship.group.position.toArray() };
    });
    report.push({ name, ...data });
    console.log(name, data.level.toFixed(3), data.ground, data.ship.map(x => x.toFixed(1)), data.cloud);
    await page.screenshot({ path: out + '/' + name + '.jpg', quality: 93 });
  };
  await page.evaluate(() => NMS.setAtmosphereAltitude(0, 4200, { dir: site.dir, pitch: -0.22 }));
  await page.waitForFunction(() => NMS.stats().state === 'space');
  await shot('cloud', 7400);
  await page.evaluate(() => NMS.setAtmosphereAltitude(0, site.h + 98, { dir: site.dir, pitch: -0.15 }));
  await shot('natural', 2900);
  await page.evaluate(() => {
    const p = NMS._internals.universe.system.planets[0], sample = p.weatherAt.bind(p);
    window.testRain = 0.92;
    p.weatherAt = (...args) => Object.assign(sample(...args), {
      fixture: 'rain', precipitationKind: 'rain', precipitation: window.testRain, gust: 0.4,
    });
  });
  await shot('chase', 3000);
  await page.evaluate(() => NMS.shipViewDebug.setViewMode('cockpit'));
  await shot('glass', 2400);
  await page.evaluate(() => {
    NMS.photo.open();
    NMS.photo.look(-540,0);
  });
  await shot('side',1000);
  await page.evaluate(() => NMS.photo.close());
  await page.evaluate(() => NMS.landAt(0, site.dir));
  await shot('walk', 3400);
  await page.evaluate(() => { NMS._internals.walkCtl.pitch = -0.67; });
  await shot('feet');
  await page.keyboard.down('KeyW');
  await shot('step', 800);
  await page.keyboard.up('KeyW');
  for (const under of [true,false]) {
    const pos = await page.evaluate(under => {
      const { ship, walkCtl, weatherEffects:w, nav } = NMS._internals;
      const p = walkCtl.planet;
      const data = w.rainFx.roof.data, x = 14;
      const line = [];
      for (let z=0;z<192;z++) if (data[z*192+96+x*4]>-100) line.push(z);
      const z = ((line[Math.floor(line.length/2)] ?? 124)-96)/4;
      const eye = ship.parkedLocal.clone().set(under ? x : x+13,0,z)
        .applyQuaternion(ship.parkedLocalQuat).add(ship.parkedLocal).normalize();
      eye.multiplyScalar(p.surfaceRadius(eye)+walkCtl.eyeHeight);
      const dir = eye.clone().set(-1,0,0).applyQuaternion(ship.parkedLocalQuat);
      walkCtl.enter(p,eye,dir);
      walkCtl.pitch = under ? 0.12 : 0.03;
      walkCtl.updateQuat();
      p.localPositionToWorld(walkCtl.posLocal,nav.pos);
      nav.quat.copy(p.frameOrientation).multiply(walkCtl.quat);
      return {z,width:line.length};
    },under);
    console.log('wing',pos);
    await shot(under ? 'sheltered' : 'outside',1400);
  }
  await page.evaluate(() => { window.testRain = 0; });
  await shot('stopped', 1800);
  await page.evaluate(() => {
    NMS.setAtmosphereAltitude(0, 10000, { dir: site.dir, pitch: -0.75 });
    NMS.shipViewDebug.setViewMode('chase');
  });
  await shot('aerial', 3100);
  await page.evaluate(() => NMS.setWaterWake(0, { height: 28, speed: 0 }));
  await shot('ocean', 4500);
  if (process.argv.includes('--bench')) {
    const times = await page.evaluate(async () => {
      const holder = NMS._internals.universe.system.planets[0].liquidMat.userData;
      let grid = holder.reflectionGrid;
      let show = true;
      const stats = [];
      const wait = ms => new Promise(resolve => setTimeout(resolve,ms));
      Object.defineProperty(holder,'reflectionGrid',{configurable:true,get:()=>show ? grid : null,set:g=>{grid=g;}});
      try {
        for (const enabled of [false,true,true,false]) {
          show = enabled;
          await wait(600);
          NMS.resetPerformanceStats();
          await wait(2400);
          const { averageFps,medianFrameMs,p95FrameMs,maximumFrameMs,performanceFrames } = NMS.stats();
          stats.push({enabled,averageFps,medianFrameMs,p95FrameMs,maximumFrameMs,performanceFrames});
        }
      } finally {
        delete holder.reflectionGrid;
        holder.reflectionGrid = grid;
      }
      return stats;
    });
    writeFileSync(out + '/cadence.json',JSON.stringify(times,null,2));
    console.table(times);
  }
  await page.evaluate(() => { window.testRain=0.85; NMS.setWaterWake(0,{height:5,speed:45}); });
  await shot('sea-rain',2800);
  await page.evaluate(() => {
    const { nav, camera, universe } = NMS._internals;
    const p = universe.system.planets[0];
    const d = camera.getWorldDirection(nav.pos.clone());
    d.multiplyScalar(11600).add(nav.pos);
    const dir = p.worldPositionToLocal(d,d.clone()).normalize();
    p.weatherField.stormLightAt = () => ({ x: dir.x, y: dir.y, z: dir.z, power: 0.82, distance: 11600 });
    window.testRain = 0.27;
  });
  await shot('lightning',2300);
  // Measure mountain descent separately with surface-shots.js --site basin.
  writeFileSync(out + '/stats.json', JSON.stringify({ site, report, errors }, null, 2));
  const shots = Object.fromEntries(report.map(s => [s.name, s]));
  if (!(shots.cloud.level === 0 && shots.natural.level > 0 && shots.chase.level > 0.4 &&
      shots.glass.shelter && shots.sheltered.shelter && !shots.outside.shelter && shots.feet.ground && shots.stopped.level < 0.04 &&
      shots.stopped.wetness > 0.1 && shots.aerial.level === 0)) throw Error('Rain state regression');
  if (errors.length) throw Error(errors[0]);
} finally {
  await browser.close();
  server.close();
}
