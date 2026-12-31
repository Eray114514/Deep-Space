// Contact frames of a voyage inside one system or to another star, on a clock of our own: every
// frame is 1/fps however long it took to draw, so timing can be judged.
//
//   node tools/voyage-shots.js --to planet-1 [--from 0] [--alt 2.5] [--every 1] [--at 3,3.2,9.5] [--left 3,2,1,.5]
//     --at counts from the order, --left is the time still to go; the frame after arrival always follows
//     --star MW-0002 [--body planet-0] goes to another star, --deep 0,.3,1 counts from the second gear
//     --to CURIE-ZH goes to a berth; --over x,y,z,1200 starts that high over a place (a direction from the
//     centre of --from), --place x,y,z goes to one
//     [--dest low|coordinates] [--cockpit] [--hud] [--leave 8] [--fps 30] [--size 1280x720] [--out dir] [--look yaw]
import { mkdir } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';
import { launchTestBrowser, openTestGame, testRenderer } from './test-renderer.js';

const { values: a } = parseArgs({ options: {
  from: { type: 'string', default: '0' }, to: { type: 'string', default: 'planet-1' }, alt: { type: 'string', default: '2.5' },
  over: { type: 'string' }, place: { type: 'string' },
  star: { type: 'string' }, body: { type: 'string' }, deep: { type: 'string' },
  every: { type: 'string', default: '1' }, at: { type: 'string' }, left: { type: 'string' }, dest: { type: 'string' }, cockpit: { type: 'boolean' },
  fps: { type: 'string', default: '30' }, hud: { type: 'boolean' }, leave: { type: 'string' }, size: { type: 'string', default: '1280x720' }, max: { type: 'string', default: '60' },
  out: { type: 'string', default: 'test-results/voyage' }, look: { type: 'string' }, away: { type: 'boolean' }, eval: { type: 'string' },
} });
const [width, height] = a.size.split('x').map(Number);
const STEP = 1 / Number(a.fps);
await mkdir(a.out, { recursive: true });
const { server, port } = await startServer(0);
const browser = testRenderer ? await launchTestBrowser() : await launchWebGPUHardwareBrowser();
const page = await browser.newPage({ viewport: { width, height } });
let errors = 0;
page.on('pageerror', e => { errors++; console.error('PAGEERROR', String(e.stack || e).split('\n').slice(0, 4).join(' | ')); });
page.on('console', m => {
  if (m.type() === 'error' || /validation|parsing WGSL/i.test(m.text())) { errors++; console.error('CONSOLE', m.text().slice(0, 600)); }
});
await page.addInitScript(() => {
  const real = performance.now.bind(performance), raf = window.requestAnimationFrame.bind(window);
  // Inside a step the clock still creeps on, never past the next step: work that
  // is cut into slices of a few milliseconds has to see them end.
  const film = window.__film = { on: false, now: 0, step0: 0, size: 33, queue: [],
    start() { film.now = film.step0 = real(); film.on = true; },
    clock() { return film.now + film.size * (1 - Math.exp((film.step0 - real()) / film.size)); },
    // The render loop is async: a step ends when it asks for the next frame.
    async step(ms) {
      film.now += ms;
      film.size = ms;
      film.step0 = real();
      const run = film.queue.splice(0);
      for (const f of run) f(film.now);
      const deadline = real() + 20000;
      while (!film.queue.length && real() < deadline) await new Promise(r => setTimeout(r, 0));
      // A page behind a screenshot may be given no more frames.
      await Promise.race([new Promise(raf), new Promise(r => setTimeout(r, 3000))]);
    } };
  performance.now = () => film.on ? film.clock() : real();
  window.requestAnimationFrame = f => film.on ? film.queue.push(f) : raf(f);
});

const left = a.left?.split(',').map(Number) ?? [];
const deep = a.deep?.split(',').map(Number) ?? [];
const times = a.at?.split(',').map(Number) ?? ((a.left || a.deep) && []);
try {
  // The first start after a shader has changed compiles every pipeline.
  await openTestGame(page, `http://127.0.0.1:${port}/?nolock=1&nohero=1&time=0`)
    .catch(() => page.waitForFunction(() => window.NMS?.booted, null, { timeout: 180000 }));
  await page.waitForFunction(() => { const g = NMS.startupGates(); return g.systemBuilt && g.loadingCleared && g.shipPipelinesWarmed && !g.postPipelinesWarmPending && !g.surfaceBootstrapPending; }, null, { timeout: 180000 })
    .catch(async () => console.log('still loading:', JSON.stringify(await page.evaluate(() => NMS.startupGates()))));
  if (!a.hud) await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
  await page.evaluate(([from, alt]) => NMS.teleport(from, alt, { horizon: true, pitch: -.1 }), [Number(a.from), Number(a.alt)]);
  if (a.over) await page.evaluate(([from, [x, y, z, high]]) => {
    const { nav, universe } = NMS._internals, planet = universe.system.planets[from], up = nav.pos.clone().set(x, y, z).normalize();
    const at = up.clone().multiplyScalar(planet.surfaceRadius(up) + high), side = up.clone().set(-up.z, 0, up.x).normalize(), ahead = up.clone().cross(side);
    planet.localPositionToWorld(at, nav.pos); nav.vel.set(0, 0, 0);
    // (nose along the ground, belly down)
    const m = nav.quat.clone().setFromUnitVectors(up.clone().set(0, 1, 0), up), nose = up.clone().set(0, 0, -1).applyQuaternion(m);
    nav.quat.copy(planet.frameOrientation).multiply(m.premultiply(nav.quat.clone().setFromAxisAngle(up, Math.atan2(nose.clone().cross(ahead).dot(up), nose.dot(ahead)))));
  }, [Number(a.from), a.over.split(',').map(Number)]);
  await page.waitForTimeout(6000);
  if (a.cockpit) { await page.evaluate(() => NMS.shipViewDebug.setViewMode('cockpit')); await page.waitForTimeout(1500); }
  if (a.eval) console.log(await page.evaluate(a.eval));
  await page.evaluate(() => __film.start());
  const dest = a.dest === 'low' ? { kind: 'low', label: '低轨' }
    : a.place ? (([x, y, z]) => ({ kind: 'coordinates', label: '坐标', place: true, latitude: Math.asin(y / Math.hypot(x, y, z)) * 180 / Math.PI, longitude: Math.atan2(-z, x) * 180 / Math.PI }))(a.place.split(',').map(Number))
    : a.dest === 'coordinates' ? { kind: 'coordinates', label: '坐标', latitude: 21, longitude: -70 } : null;
  const gone = await page.evaluate(([to, d, star, body]) => (star ? NMS.flyToStar(star, body) : NMS.flyTo(/^\d+$/.test(to) ? Number(to) : to, d)) && !!NMS.voyage,
    [a.to, dest, a.star, a.body]);
  if (!gone) throw new Error('No voyage to ' + (a.star || a.to));
  let next = 0, last = '', shot = 0, geared = null, home = null;
  for (let i = 0; i * STEP < Number(a.max); i++) {
    const t = i * STEP;
    const info = await page.evaluate(async ([ms, leave]) => {
      if (leave) NMS.voyage?.leave();
      await __film.step(ms);
      const v = NMS.voyage;
      return { system: NMS.system().name ?? '', held: !!v?.held, between: !!v?.between, phase: v ? v.between ? 'between' : v.closing ? 'brake' : v.phase : 'free', state: NMS.state, speed: v?.speed, left: v?.remaining, rush: v?.rush };
    }, [STEP * 1000, a.leave && t >= Number(a.leave)]);
    if (errors > 5) throw new Error('The page keeps failing');
    if (info.phase !== last) { console.log(t.toFixed(2), info.phase, info.state, info.speed?.toExponential(2) ?? '', info.left?.toFixed(1) ?? ''); last = info.phase; }
    if (info.system !== home) { if (home !== null) console.log(t.toFixed(2), 'now in', info.system); home = info.system; }
    if (info.between) geared ??= t;
    const near = info.phase !== 'align' && info.left <= left[0], far = geared !== null && t - geared >= deep[0] - 1e-6;
    if (near || far || (times ? t >= times[shot] : t >= next)) {
      if (far) deep.shift(); else if (near) left.shift(); else { next += Number(a.every); shot++; }
      await page.screenshot({ path: `${a.out}/${t.toFixed(2).padStart(5, '0')}-${info.phase}.png` });
    }
    if (times && !a.left && shot >= times.length && !deep.length) break;
    if (info.phase === 'free' && info.state === 'space') {
      if (!times || a.left || a.deep) { for (let k = 0; k < 20; k++) await page.evaluate(ms => __film.step(ms), STEP * 1000); await page.screenshot({ path: `${a.out}/${t.toFixed(2).padStart(5, '0')}-z-after.png` }); }
      break;
    }
  }
} finally {
  await browser.close();
  server.close();
  server.closeAllConnections?.();
}
if (errors) { console.error(errors + ' errors'); process.exitCode = 1; }
