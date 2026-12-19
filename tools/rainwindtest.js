// Compare real ground winds at the same camera. Only the test showers override
// the rain amount. The storm wind comes from the same planet's live forecast.
// node tools/rainwindtest.js [capture-directory]
import { startServer } from './server.js';
import { launchTestBrowser, openTestGame } from './test-renderer.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const out = process.argv[2] || 'test-results/rain-wind';
mkdirSync(out, { recursive: true });
const dir = [0.9660670982006033, -0.07115384615384612, 0.2482971847439693];
const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', e => {
    if (e.type() === 'error' || /validation error|invalid shader|error while parsing/i.test(e.text())) {
      if (errors.length < 5) console.error(e.text().slice(0, 650));
      errors.push(e.text().slice(0, 360));
    }
  });
  await openTestGame(page, `http://127.0.0.1:${port}/?nolock=1&nohero=1&time=0&freeze=1&quality=ultra`);
  await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
  await page.waitForFunction(() => !!NMS._internals.universe.system.planets[0]?.weatherField?.precipitationAtlas,
    null, { timeout: 90000 });
  const result = await page.evaluate(async dir => {
    const { DROP_FALL_SPEED, rainDrift } = await import('/src/weather/wind.js');
    const body = NMS._internals.universe.system.planets[0], d = body.sunDirLocal.clone();
    const sample = body.weatherAt.bind(body);
    const angles = [], ordinary = [], storms = [];
    const drift = d.clone();
    for (let i = 0; i < 32000; i++) {
      const y = 2 * (i + 0.5) / 32000 - 1, r = Math.sqrt(1 - y * y);
      d.set(Math.cos(i * 2.39996323) * r, y, Math.sin(i * 2.39996323) * r);
      const w = sample(d);
      if (w.precipitationKind !== 'rain' || w.precipitation < 0.06 || w.coverage < 0.55) continue;
      const speed = rainDrift(drift, w, 0, w.cloudBaseMeters).length();
      const angle = Math.atan(speed / DROP_FALL_SPEED) * 180 / Math.PI;
      angles.push(angle);
      if (w.kind === 'storm') storms.push({ angle, w });
      else ordinary.push(angle);
    }
    function stat(values) {
      values.sort((a, b) => a - b);
      return { count: values.length, calm: values.filter(i => i === 0).length,
        lt5: values.filter(i => i < 5).length, lt10: values.filter(i => i < 10).length,
        percentiles: [0.1, 0.5, 0.9].map(q => values[Math.floor((values.length - 1) * q)]) };
    }
    const strong = storms.filter(s => s.w.storm > 0.8).sort((a, b) => a.angle - b.angle);
    const storm = strong[Math.floor(strong.length / 2)].w;
    window.windMode = 'native';
    body.weatherAt = (...args) => {
      const w = sample(...args);
      if (window.windMode === 'native') return w;
      w.fixture = 'rain';
      w.precipitationKind = 'rain';
      w.precipitation = 0.92;
      if (window.windMode === 'storm') {
        // Transport the sampled wind between tangent planes without changing its speed.
        const q = body.frameOrientation.clone().setFromUnitVectors(d.copy(storm.direction), drift.copy(w.direction));
        const rotate = v => {
          const { x, y, z } = d.copy(v).applyQuaternion(q);
          return { x, y, z, speed: v.speed };
        };
        w.wind = rotate(storm.wind);
        w.aloft = rotate(storm.aloft);
        w.storm = storm.storm;
        w.gust = storm.gust;
        w.kind = 'storm';
      }
      if (window.windMode === 'calm') {
        w.wind = w.aloft = { x: 0, y: 0, z: 0, speed: 0 };
        w.gust = w.storm = 0;
      }
      return w;
    };
    const h = body.surfaceRadius(d.fromArray(dir)) - body.R;
    NMS.setAtmosphereAltitude(0, 4200, { dir, pitch: -0.22 });
    return { backend: NMS.stats().rendererBackend, h, all: stat(angles), ordinary: stat(ordinary),
      storms: stat(storms.map(s => s.angle)), stormSource: storm.direction };
  }, dir);
  console.log(result);
  await page.waitForTimeout(7400);
  await page.evaluate(({ dir, h }) => NMS.setAtmosphereAltitude(0, h + 98, { dir, pitch: -0.15 }), { dir, h: result.h });
  await page.waitForTimeout(3300);
  await page.evaluate(dir => NMS.landAt(0, dir), dir);
  await page.waitForFunction(() => NMS.stats().state === 'walk' && NMS.surfaceWeaponState().rendered,
    null, { timeout: 60000 });
  await page.waitForTimeout(4250);
  await page.evaluate(() => {
    const { ship, walkCtl, nav } = NMS._internals, body = walkCtl.planet;
    const eye = ship.parkedLocal.clone().set(27, 0, 7.25).applyQuaternion(ship.parkedLocalQuat).add(ship.parkedLocal).normalize();
    eye.multiplyScalar(body.surfaceRadius(eye) + walkCtl.eyeHeight);
    const dir = eye.clone().set(-1, 0, 0).applyQuaternion(ship.parkedLocalQuat);
    walkCtl.enter(body, eye, dir);
    walkCtl.pitch = 0;
    walkCtl.updateQuat();
    body.localPositionToWorld(walkCtl.posLocal, nav.pos);
    nav.quat.copy(body.frameOrientation).multiply(walkCtl.quat);
  });
  for (const mode of ['native', 'ordinaryRain', 'storm', 'calm']) {
    await page.evaluate(m => { window.windMode = m; }, mode);
    await page.waitForTimeout(mode === 'ordinaryRain' ? 5100 : 2100);
    await page.waitForFunction(f => NMS.stats().frame >= f + 20, await page.evaluate(() => NMS.stats().frame));
    const metrics = await page.evaluate(async () => {
      const { DROP_FALL_SPEED } = await import('/src/weather/wind.js');
      const { WIND } = await import('/src/shaders.js');
      const { weatherEffects, walkCtl, camera } = NMS._internals;
      const rain = weatherEffects.rainFx, u = rain.uniforms, v = u.uVel.value;
      const right = camera.position.clone().set(1, 0, 0).applyQuaternion(camera.quaternion);
      const vWorld = v.clone().transformDirection(rain.group.matrixWorld).multiplyScalar(v.length());
      const w = walkCtl.planet.weatherAt(walkCtl.posLocal.clone().normalize());
      return { level: rain.level, drift: v.toArray(), eyeSpeed: u.uEyeVel.value.length(), right: vWorld.dot(right),
        angle: Math.atan(v.length() / DROP_FALL_SPEED) * 180 / Math.PI,
        speed: w.wind.speed, gust: w.gust, sway: WIND.z, rainVisible: rain.drops.visible };
    });
    console.log(mode, metrics);
    result[mode] = metrics;
    await page.screenshot({ path: `${out}/${mode}.jpg`, quality: 98 });
  }
  writeFileSync(`${out}/stats.json`, JSON.stringify(result, null, 2));
  assert.deepEqual(errors, []);
  assert.ok(result.ordinary.calm > 0, 'naturally calm rain occurs in the forecast');
  assert.ok(result.ordinary.percentiles[1] < 12 && result.storms.percentiles[1] > 30);
  assert.ok(result.ordinaryRain.eyeSpeed < 0.1 && result.ordinaryRain.angle < 10);
  assert.ok(result.storm.angle > 30 && result.storm.sway > result.ordinaryRain.sway * 3);
  assert.ok(result.ordinaryRain.rainVisible && result.storm.rainVisible && result.storm.level > 0.5);
  assert.equal(result.calm.angle, 0);
  assert.equal(result.calm.sway, 0);
} finally {
  await browser.close();
  server.close();
}
