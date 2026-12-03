// Star-as-light-source captures on the hardware GPU (WebGPU by default):
// space start, orbit with the star at the planet limb, surface noon / sunset /
// sunrise, cockpit, ship silhouette, an approach ladder, a binary system and
// a turning sequence that logs exposure per frame (pumping / flicker check).
//
//   node tools/star-far-shots.js [label] [--only a,b] [--qs "&star=legacy"]
//
// Output: test-results/star-far/<label>/<scenario>.png and shots.json.
import { mkdir, writeFile } from 'node:fs/promises';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const label = args[0] && !args[0].startsWith('--') ? args[0] : 'current';
const ONLY = (opt('only', '') || '').split(',').filter(Boolean);
const extraQs = opt('qs', '');
const out = `test-results/star-far/${label}`;
await mkdir(out, { recursive: true });

const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
page.on('pageerror', (e) => { errors.push(String(e).split('\n')[0]); console.error('PAGEERROR', String(e).split('\n')[0]); });
page.on('console', (m) => {
  if (m.type() === 'error' || /GPUValidationError|WGSL/.test(m.text())) {
    const t = m.text().slice(0, 300);
    if (/GPUValidation|WGSL|Error/.test(t)) { errors.push(t); console.error('CONSOLE', t); }
  }
});

const ev = (js, arg) => page.evaluate(js, arg);
const frames = (n = 2) => page.evaluate((count) => new Promise((resolve) => {
  let left = count;
  const tick = () => (--left <= 0 ? resolve() : requestAnimationFrame(tick));
  requestAnimationFrame(tick);
}), n);
const log = [];
async function settle(ms = 2500) {
  try { await page.waitForFunction('window.NMS.idle()', null, { timeout: 60000 }); } catch { /* keep going */ }
  await page.waitForTimeout(ms);
}
const want = (n) => !ONLY.length || ONLY.some((o) => n.startsWith(o));
const state = () => ev(() => {
  const { renderer, sceneRadiance, nodePipeline } = NMS._internals;
  return {
    exposure: +renderer.toneMappingExposure.toFixed(4),
    sceneExposure: +sceneRadiance.exposure.toFixed(4),
    adaptation: nodePipeline.post?.glare?.debugState?.() || null,
    state: NMS.stats().state,
    extinction: +(NMS._internals.universe.system._ext ?? 0).toFixed(3),
  };
});
async function shot(name, js, { wait = 3500 } = {}) {
  if (!want(name)) return;
  try {
    if (js) { const ok = await ev(js); if (ok === false || ok === null) { console.warn('skip', name); return; } }
    await settle(wait);
    await page.screenshot({ path: `${out}/${name}.png` });
    const s = await state();
    log.push({ name, ...s });
    console.log('ok', name, JSON.stringify(s));
  } catch (e) { errors.push(`${name}: ${e.message}`); console.warn('FAIL', name, String(e).split('\n')[0]); }
}

// Camera at `dist` planet radii on the night side, the star `offsetDeg`
// beyond the planet's limb (negative: partly behind it).
const limbJs = (dist, offsetDeg, lookBias = 0.25) => `(() => {
  const { nav, universe } = NMS._internals; const T = NMS._THREE;
  const p = NMS._planet(0); const star = universe.system.starViews[0];
  const u = p.posUniv.clone().sub(star.positionUniv).normalize();
  const w = new T.Vector3(0, 1, 0).cross(u).normalize();
  const R = p.R, D = R * ${dist};
  const starAng = Math.asin(star.spec.radiusRender / star.positionUniv.distanceTo(p.posUniv));
  const phi = Math.asin(R / D) + starAng + ${offsetDeg} * Math.PI / 180;
  nav.pos.copy(p.posUniv).addScaledVector(u, D * Math.cos(phi)).addScaledVector(w, D * Math.sin(phi));
  nav.vel.set(0, 0, 0);
  const toStar = star.positionUniv.clone().sub(nav.pos).normalize();
  const toPlanet = p.posUniv.clone().sub(nav.pos).normalize();
  const look = toStar.clone().addScaledVector(toPlanet, ${lookBias}).normalize();
  nav.quat.setFromRotationMatrix(new T.Matrix4().lookAt(new T.Vector3(), look, new T.Vector3(0, 1, 0)));
  return true;
})()`;

try {
  const qs = `nohero=1&time=0&freeze=1${extraQs}`;
  await page.goto(`http://127.0.0.1:${port}/?${qs}`);
  await page.waitForFunction('window.NMS?.booted', null, { timeout: 180000 });
  console.log('backend', await ev(() => NMS.stats().rendererBackend), 'qs', qs);
  await ev(() => { NMS.setAdaptiveQualityLocked(true); NMS.resetAdaptiveQuality?.(); });
  await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
  console.log('home stars', JSON.stringify(await ev(() => NMS._internals.universe.system.starViews.map((v) => ({
    cls: v.spec.spectralClass, T: v.spec.temperatureK, L: v.spec.luminositySolar, R: v.spec.radiusRender })))));

  await shot('01-space-start', null, { wait: 5000 });
  await shot('02-orbit-limb-beside', limbJs(3, 1.5));
  await shot('03-orbit-limb-partial', limbJs(3, -1.2));
  await shot('04-orbit-limb-far', limbJs(9, 0.6, 0.1));
  // Surface: noon looking up at the sun, sunset and the opposite (sunrise) side.
  if (want('05') || want('06') || want('07')) {
    await ev(`NMS.land(0, 0, 'meadow')`); await page.waitForTimeout(1500);
  }
  await shot('05-surface-noon', `(() => { NMS.setSunAltitude(0, 52, { faceSun: true }); NMS.lookPitch(40); return true; })()`, { wait: 6000 });
  await shot('06-surface-sunset', `(() => { NMS.setSunAltitude(0, 2.5, { faceSun: true }); return true; })()`, { wait: 6000 });
  await shot('07-surface-sunrise', `(() => {
    const p = NMS._planet(0); const { walkCtl } = NMS._internals;
    const up = walkCtl.posLocal.clone().normalize();
    const s = p.sunDirLocal.clone().addScaledVector(up, -p.sunDirLocal.dot(up)).normalize().negate();
    NMS.setLocalSunAltitude(0, 4, { azimuthHint: s.toArray() });
    const h = p.sunDirLocal.clone().addScaledVector(up, -p.sunDirLocal.dot(up)).normalize();
    walkCtl.enter(p, walkCtl.posLocal, h); walkCtl.pitch = 0.02; walkCtl.update(0.001);
    return true; })()`, { wait: 6000 });
  // Ship: chase silhouette against the star, cockpit with the star near the frame.
  await shot('08-ship-silhouette', `(() => { NMS.approachStar(0, 26); NMS.shipViewDebug.setViewMode('chase'); return true; })()`, { wait: 4000 });
  // Turn until the primary star sits at a screen point (NDC), whatever the
  // cockpit camera's own offset is.
  const aimStar = async (x, y) => {
    for (let k = 0; k < 8; k++) {
      await frames(3);
      const ndc = await ev(() => {
        const { universe, camera } = NMS._internals;
        const p = universe.system.starViews[0].group.position.clone().project(camera);
        return [p.x, p.y];
      });
      if (Math.abs(ndc[0] - x) < 0.01 && Math.abs(ndc[1] - y) < 0.01) break;
      await ev(([dx, dy]) => { NMS.lookYaw(dx * 40); NMS.lookPitch(dy * 25); }, [ndc[0] - x, ndc[1] - y]);
    }
  };
  if (want('09')) {
    await ev(() => { NMS.approachStar(0, 22); NMS.shipViewDebug.setViewMode('cockpit'); });
    await aimStar(-0.28, 0.38);
    await shot('09-cockpit-star', null, { wait: 3000 });
  }
  if (want('10')) {
    await aimStar(-0.47, 0.27);
    await shot('10-cockpit-frame', null, { wait: 3000 });
  }
  // Approach ladder (free camera).
  for (const f of [40, 20, 8, 3, 1.7]) {
    await shot(`11-approach-${String(f).replace('.', '_')}R`, `(() => { NMS.shipViewDebug.setViewMode('chase'); NMS.approachStar(0, ${f}); NMS.shipVisible(false); return true; })()`, { wait: 4000 });
  }
  if (want('11')) await ev(() => NMS.shipVisible(true));
  await shot('12-offaxis-8R', `(() => { NMS.approachStar(0, 8, { yaw: 0.45, pitch: 0.12 }); return true; })()`);

  // Motion: turn past the star at 20 R and in orbit; log exposure per frame.
  if (want('13')) {
    for (const [tag, setup] of [['space20R', 'NMS.approachStar(0, 20, { yaw: -0.9 })'], ['orbit', limbJs(4, 4, -0.6)]]) {
      await ev(setup); await settle(3000);
      const series = [];
      for (let k = 0; k < 90; k++) {
        await ev(() => NMS.lookYaw(-1.2));
        await frames(1);
        series.push(await state());
        if (k % 15 === 0) await page.screenshot({ path: `${out}/13-turn-${tag}-${String(k).padStart(2, '0')}.png` });
      }
      log.push({ name: `13-turn-${tag}`, series: series.map((s) => s.exposure) });
      console.log('turn', tag, series.map((s) => s.exposure).join(' '));
    }
  }

  // Binary system: nearest catalogue star with two components.
  if (want('14') || want('15')) {
    const target = await ev(async () => {
      const { generateSystemSpec } = await import('/src/astronomy.js');
      const { universe } = NMS._internals;
      for (const s of NMS.nearStars()) {
        const cell = universe.nearStarsList.find((x) => x.id === s.id);
        try { if (generateSystemSpec(NMS.seed(), cell).stars.length === 2) return s.id; } catch { /* skip */ }
      }
      return null;
    });
    console.log('binary target', target);
    if (target) {
      await ev('NMS.teleport(0, 6)'); await page.waitForTimeout(3000);
      await ev(`NMS.warpToStar('${target}')`);
      await page.waitForTimeout(1500);
      await page.waitForFunction(`NMS.stats()?.state !== 'warp'`, null, { timeout: 90000 }).catch(() => {});
      let last = -1, stable = 0;
      for (let k = 0; k < 60 && stable < 6; k++) {
        await page.waitForTimeout(2000);
        const n = await ev('NMS.planets().length');
        stable = n > 0 && n === last ? stable + 1 : 0; last = n;
      }
      console.log('binary stars', JSON.stringify(await ev(() => NMS._internals.universe.system.starViews.map((v) => ({
        cls: v.spec.spectralClass, T: v.spec.temperatureK, L: v.spec.luminositySolar, R: v.spec.radiusRender })))));
      await shot('14-binary-space', `(() => { const { universe, nav } = NMS._internals; const T = NMS._THREE;
        const v = universe.system.starViews; const c = v[0].positionUniv.clone().add(v[1].positionUniv).multiplyScalar(0.5);
        const sep = v[0].positionUniv.distanceTo(v[1].positionUniv);
        const axis = v[1].positionUniv.clone().sub(v[0].positionUniv).normalize();
        const side = new T.Vector3(0.3, 1, 0.2).cross(axis).normalize();
        nav.pos.copy(c).addScaledVector(side, sep * 3.2); nav.vel.set(0, 0, 0);
        nav.quat.setFromRotationMatrix(new T.Matrix4().lookAt(new T.Vector3(), c.clone().sub(nav.pos).normalize(), new T.Vector3(0, 1, 0)));
        NMS.shipVisible(false); return true; })()`, { wait: 4000 });
      await shot('15-binary-planet-orbit', `(() => { NMS.shipVisible(true); const ps = NMS.planets(); const p = ps.find((x) => !x.isMoon && x.type !== 'gasGiant') || ps[0];
        const { universe, nav } = NMS._internals; const T = NMS._THREE; const P = NMS._planet(p.i);
        const v = universe.system.starViews; const c = v[0].positionUniv.clone().add(v[1].positionUniv).multiplyScalar(0.5);
        const u = P.posUniv.clone().sub(c).normalize(); const w = new T.Vector3(0, 1, 0).cross(u).normalize();
        const D = P.R * 4, phi = Math.asin(1 / 4) + 0.09;
        nav.pos.copy(P.posUniv).addScaledVector(u, D * Math.cos(phi)).addScaledVector(w, D * Math.sin(phi)); nav.vel.set(0, 0, 0);
        const look = c.clone().sub(nav.pos).normalize().addScaledVector(P.posUniv.clone().sub(nav.pos).normalize(), 0.3).normalize();
        nav.quat.setFromRotationMatrix(new T.Matrix4().lookAt(new T.Vector3(), look, new T.Vector3(0, 1, 0)));
        return true; })()`, { wait: 5000 });
    }
  }
} finally {
  await writeFile(`${out}/shots.json`, JSON.stringify({ log, errors }, null, 2));
  await browser.close();
  server.close();
}
console.log('done', out, 'errors', errors.length);
