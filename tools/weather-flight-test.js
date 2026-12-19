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
      return { state: NMS.stats().state, backend: NMS.stats().rendererBackend, ...w.state,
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
  await page.evaluate(() => NMS.landAt(0, site.dir));
  await shot('walk', 3400);
  await page.evaluate(() => { NMS._internals.walkCtl.pitch = -0.67; });
  await shot('feet');
  await page.keyboard.down('KeyW');
  await shot('step', 800);
  await page.keyboard.up('KeyW');
  await page.evaluate(() => { window.testRain = 0; });
  await shot('stopped', 1800);
  await page.evaluate(() => {
    NMS.shipViewDebug.setViewMode('chase');
    NMS.setAtmosphereAltitude(0, 10000, { dir: site.dir, pitch: -0.75 });
  });
  await shot('aerial', 3100);
  await page.evaluate(() => NMS.setWaterWake(0, { height: 28, speed: 0 }));
  await shot('ocean', 4500);
  writeFileSync(out + '/stats.json', JSON.stringify({ site, report, errors }, null, 2));
  const shots = Object.fromEntries(report.map(s => [s.name, s]));
  if (!(shots.cloud.level === 0 && shots.natural.level > 0 && shots.chase.level > 0.4 &&
      shots.glass.shelter && shots.feet.ground && shots.stopped.level < 0.04 &&
      shots.stopped.wetness > 0.1 && shots.aerial.level === 0)) throw Error('Rain state regression');
  if (errors.length) throw Error(errors[0]);
} finally {
  await browser.close();
  server.close();
}
