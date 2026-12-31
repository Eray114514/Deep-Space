import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { startServer } from './server.js';
import { resolveSystemChromePath } from './browser.js';

// Example: node tools/ring-shots.js --systems MW-0001 --only disk,inside --flight
// --sequence writes 300 ordered JPEGs for a 30 fps preview (not a benchmark).
// --cold crosses the plane before the close-up shots. --ship retains the player ship.
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const OUT = opt('out', `test-results/rings-${new Date().toISOString().slice(0, 10)}`);
const ONLY = (opt('only', '') || '').split(',').filter(Boolean);
const backend = opt('renderer', 'webgpu');
if (!['webgl', 'webgpu'].includes(backend)) throw new Error('Invalid audit renderer: ' + backend);
await mkdir(OUT, { recursive: true });

const { server, port } = await startServer(0);
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || resolveSystemChromePath(), headless: true,
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl', '--enable-webgpu'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
page.on('pageerror', (e) => { if (errors.length < 4) errors.push(e.stack ?? e.message); });
page.on('console', message => {
  if (/GPUValidationError|validation error|invalid shader|compilation failure|Error while parsing WGSL|WebGLProgram: Shader Error|shader compilation|INVALID_OPERATION: useProgram|program not valid/i.test(message.text())) {
    if (errors.length < 8) errors.push(message.text());
  }
});
const query = new URLSearchParams({
  nohero: '1', shaderchecks: '1', quality: 'ultra', fsr: 'native', renderer: backend, time: '0', freeze: '1',
});
let actual;
const report = [];
try {
  await page.goto(`http://127.0.0.1:${port}/?${query}`);
  await page.waitForFunction('window.NMS && window.NMS.booted', null, { timeout: 360000 });
  actual = await page.evaluate(() => NMS.stats().rendererBackend);
  if (actual !== (backend === 'webgl' ? 'webgl2' : backend)) {
    throw new Error(`Requested ${backend} but booted ${actual}`);
  }
  await page.evaluate(() => { NMS.setAdaptiveQualityLocked(true); NMS.resetAdaptiveQuality(); });
  await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
  await page.waitForFunction(() => NMS.startupGates().systemBuilt && NMS.frame() > 10);
  for (const id of opt('systems', 'MW-0002,MW-0001').split(',')) {
    const body = await page.evaluate(({ id, shipVisible }) => {
      const { universe, nav } = NMS._internals;
      const star = universe.nearStarsList.find(s => s.id === id);
      nav.pos.copy(star.pos).add(new NMS._THREE.Vector3(0, 0, 3e11));
      const sys = universe.setSystem(star, false, { fadeInPlanets: false });
      const spec = sys.spec.bodies.find(b => b.ringSystem?.present);
      sys.buildBody(spec.bodyId);
      const i = sys.planets.findIndex(p => p.bodyId === spec.bodyId);
      NMS.shipVisible(shipVisible);
      NMS.teleport(i, 5);
      const ring = NMS._planet(i).ringSpec;
      return { i, name: spec.name, type: spec.type, width: ring.outerR - ring.innerR };
    }, { id, shipVisible: args.includes('--ship') });
    await page.waitForTimeout(3000);
    console.log(id, body);
    await page.evaluate(i => {
      const p = NMS._planet(i), n = p.ringNormalLocal.clone(), s = p.sunDirLocal.clone();
      if (s.dot(n) < 0) n.negate();
      const radial = s.clone().addScaledVector(n, -s.dot(n)).normalize();
      const { innerR, outerR, gaps } = p.ringSpec;
      // Coordinates in the ring frame keep the horizon level even in a tilted orbit.
      window.ringPose = (height, angle, pitch, azimuth, u = 0.32, along = 0, moving = false) => {
        const x = radial.clone().applyAxisAngle(n, angle);
        const t = n.clone().cross(x);
        const pos = x.clone().multiplyScalar(innerR + (u === 'gap' ? gaps[0] : u) * (outerR - innerR))
          .addScaledVector(n, height).addScaledVector(t, along);
        if (height === 'disk') pos.copy(x).addScaledVector(n, pitch).normalize().multiplyScalar(outerR * 2.2);
        if (height === 'disk') azimuth = 0;
        const axis = x.clone().negate().applyAxisAngle(n, azimuth);
        const fwd = height === 'disk' ? pos.clone().normalize().negate()
          : axis.multiplyScalar(Math.cos(pitch)).addScaledVector(n, Math.sin(pitch));
        const { nav, ship } = NMS._internals;
        if (moving) p.localPositionToWorld(pos, nav.pos);
        else NMS.teleport(i, pos.length() / p.R - 1, { dir: pos.clone().normalize().toArray() });
        nav.quat.setFromRotationMatrix(new NMS._THREE.Matrix4().lookAt(
          x.clone().setScalar(0), p.localOffsetToWorld(fwd), p.localOffsetToWorld(n)));
        ship.shipQuat?.copy(nav.quat);
      };
    }, body.i);
    const fly = async () => {
      const flight = await page.evaluate(async ({ index, cold }) => {
        const tick = () => new Promise(resolve => requestAnimationFrame(resolve));
        const field = NMS._planet(index).ring.debris;
        const count = () => NMS._internals.nodePipeline?.framePacer?.completed ?? NMS.frame();
        const initial = cold ? 75500 : 5400;
        window.ringPose(initial, 0.4, -0.46, -1.55);
        for (let i = 0; i < 10; i++) await tick();
        const t0 = await tick(), first = count(), gaps = [];
        let last = t0, prev = first, maxGap = 0, worstHeight = 0;
        let crossed = false;
        for (;;) {
          const t = await tick();
          const dt = (t - t0) * 0.001;
          const h = Math.max(0, initial * (1 - dt / 6)) - Math.max(0, dt - 9) * 420;
          window.ringPose(h, 0.4, -Math.min(0.46, h / 3400), -1.55, 0.32, dt * 1200, true);
          if (Math.abs(h) < 10 && field.mesh.visible && Math.abs(field.camera.y) < 12) crossed = true;
          if (prev !== count()) {
            if (t - last > maxGap) {
              maxGap = t - last;
              worstHeight = Math.round(h);
            }
            gaps.push(t - last);
            last = t;
            prev = count();
          }
          if (t - last > 1500) throw Error('Frame stalled during ring crossing');
          if (dt >= 11) break;
        }
        if (!crossed) throw Error('Camera missed the ring plane');
        gaps.sort((a, b) => a - b);
        return { frames: count() - first, samples: gaps.length, p95: gaps[Math.floor(gaps.length * 0.95)],
          worst: gaps.at(-1), worstHeight, over50: gaps.filter(dt => dt > 50).length };
      }, { index: body.i, cold: args.includes('--cold') });
      console.log('flight', flight);
      report.push({ id, body, name: 'flight', ...flight });
    };
    if (args.includes('--cold')) await fly();
    const approach = t => {
      const f = Math.max(0, 1 - t / 6);
      const angle = 0.59 + 0.12 * t;
      const along = 185 * (Math.cos(0.59) - Math.cos(angle)) / 0.12;
      const dr = -185 * (Math.sin(angle) - Math.sin(0.59)) / 0.12;
      const height = 1720 * f * f + 65 - 6.7 * t;
      return [height, 0.54, -0.035 - 0.41 * f * f, -angle, 0.32 + dr / body.width, along];
    };
    if (args.includes('--sequence')) {
      await page.evaluate(p => window.ringPose(...p), approach(0));
      await page.waitForTimeout(1000);
      for (let frame = 0; frame < 300; frame++) {
        await page.evaluate(async p => {
          window.ringPose(...p, true);
          const tick = () => new Promise(resolve => requestAnimationFrame(resolve));
          await tick();
          await tick();
          await tick();
        }, approach(frame / 30));
        await page.screenshot({ type: 'jpeg', quality: 95,
          path: OUT + '/' + id + '-' + String(frame).padStart(3, '0') + '.jpg' });
        if (frame % 60 === 0) console.log('frame', frame);
        if (errors.length) throw Error(errors[0]);
      }
    }
    const scenes = [
      ['disk', 'disk', 0.52, 0.45], ['edge', 'disk', 1.2, 0.06], ['back', 'disk', 2.3, -0.5],
      ['orbit', 140000, 0.6, -0.6, 1.25], ['skim', 15000, 0.52, -0.08, 0],
      ['bank', 2400, 1.3, -0.28, 1.4], ['drop', 600, 0.7, -0.42, 0.6],
      ['inside', 20, 0.52, 0, 0], ['along', 0, 0.4, 0, -1.55],
      ['sunward', 42, 0.2, 0.075, 3.02], ['glide', 86, 0.95, -0.07, 0.76],
      ['under', -160, 1.4, 0.19, 1.1], ['gap', 80, 0.52, 0, 0, 'gap'],
    ];
    if (ONLY.includes('close')) {
      for (const frame of [215, 246, 276, 299]) scenes.push(['close-' + frame, ...approach(frame / 30)]);
    }
    for (const [name, ...pose] of scenes) {
      if (ONLY.length && !ONLY.includes(name.split('-')[0])) continue;
      const start = await page.evaluate(args => {
        window.ringPose(...args);
        return NMS._internals.nodePipeline?.framePacer?.completed ?? NMS.frame();
      }, pose);
      await page.waitForTimeout(1500);
      if (errors.length) throw Error(errors[0]);
      const shot = await page.evaluate(i => {
        const field = NMS._planet(i).ring.debris;
        return { frames: NMS._internals.nodePipeline?.framePacer?.completed ?? NMS.frame(),
          visible: field.mesh.visible, instances: field.mesh.children.filter(m => field.mesh.visible && m.visible)
            .reduce((n, m) => n + (m.geometry?.instanceCount ?? 0), 0) };
      }, body.i);
      if (shot.frames <= start) throw Error('Frozen at ' + name);
      console.log(name, shot.frames - start, shot.instances);
      report.push({ id, body, name, pose, ...shot });
      await page.screenshot({ path: OUT + '/' + id + '-' + name + '.png' });
    }
    if (args.includes('--flight') && !args.includes('--cold')) await fly();
    if (errors.length) throw Error(errors[0]);
  }
} finally {
  await writeFile(OUT + '/report.json', JSON.stringify({ actual, report, errors }, null, 2));
  await browser.close();
  server.close();
}
