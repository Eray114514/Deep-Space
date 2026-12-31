// A flight over a world to a place on it, in real time: pictures on the way, and what the clock,
// the ground and the card had to say. The ship's program flies, or the keys and mouse with --hands.
//
//   node tools/world-flight-shots.js [--from x,y,z] [--km 300] [--bearing 60] [--every 10] [--at 5,20,60]
//     --left 40 --high 18 begins so far before the place and so high, for a look at the way down
//     --leave 20 gets up from the seat then; --cockpit, --hud, --look yaw:pitch, --hour 10, --max 400
//     --size 1600x900, --out dir, --eval code
import { mkdir } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';
import { launchTestBrowser, openTestGame, testRenderer } from './test-renderer.js';

const { values: a } = parseArgs({ options: {
  from: { type: 'string', default: '0.15436,-0.62703,0.76355' }, km: { type: 'string', default: '300' }, bearing: { type: 'string', default: '60' },
  every: { type: 'string', default: '10' }, at: { type: 'string' }, left: { type: 'string' }, high: { type: 'string' }, leave: { type: 'string' },
  cockpit: { type: 'boolean' }, hud: { type: 'boolean' }, hands: { type: 'boolean' }, look: { type: 'string' }, hour: { type: 'string' }, max: { type: 'string', default: '420' },
  size: { type: 'string', default: '1600x900' }, out: { type: 'string', default: 'test-results/world-flight' }, eval: { type: 'string' }, query: { type: 'string', default: '' },
} });
const [width, height] = a.size.split('x').map(Number), wait = (s) => new Promise(done => setTimeout(done, s * 1000));
await mkdir(a.out, { recursive: true });
const { server, port } = await startServer(0);
const browser = testRenderer ? await launchTestBrowser() : await launchWebGPUHardwareBrowser();
const page = await browser.newPage({ viewport: { width, height }, locale: 'zh-CN' });
let errors = 0;
page.on('pageerror', e => { errors++; console.error('PAGEERROR', String(e.stack || e).split('\n').slice(0, 4).join(' | ')); });
page.on('console', m => { if (m.type() === 'error' || /validation|parsing WGSL/i.test(m.text())) { errors++; console.error('CONSOLE', m.text().slice(0, 600)); } });
await page.addInitScript(() => {
  let last = 0; window.__frames = [];
  const tick = (now) => { if (last) __frames.push(now - last); last = now; requestAnimationFrame(tick); }; requestAnimationFrame(tick);
});
try {
  await openTestGame(page, `http://127.0.0.1:${port}/?nolock=1&nohero=1&time=0${a.query}`).catch(() => page.waitForFunction(() => window.NMS?.booted, null, { timeout: 180000 }));
  await page.waitForFunction(() => { const g = NMS.startupGates(); return g.systemBuilt && g.loadingCleared && g.shipPipelinesWarmed; }, null, { timeout: 120000 });
  if (!a.hud) await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
  await page.evaluate(() => NMS.teleport(0, .01, { horizon: true }));
  const place = await page.evaluate(([from, km, bearing, left, high, hour]) => {
    const { nav, universe, spaceCtl } = NMS._internals, planet = universe.system.planets[0], V = (x, y, z) => nav.pos.clone().set(x, y, z);
    const start = V(...from).normalize(), east = V(start.z, 0, -start.x).normalize(), north = start.clone().cross(east).normalize();
    const ahead = north.clone().multiplyScalar(Math.cos(bearing)).addScaledVector(east, Math.sin(bearing)), axis = start.clone().cross(ahead).normalize();
    const place = start.clone().applyAxisAngle(axis, km * 1000 / planet.R), up = start.clone();
    if (left != null) up.copy(place).applyAxisAngle(axis, -left * 1000 / planet.R);
    if (hour != null) NMS.setSunAltitude?.(hour);
    const nose = axis.clone().cross(up).normalize(), base = Math.max(planet.surfaceRadius(up), planet.hasLiquid ? planet.seaRadius : 0);
    planet.localPositionToWorld(up.clone().multiplyScalar(base + high * 1000), nav.pos);
    const m = nav.quat.clone().setFromUnitVectors(V(0, 1, 0), up), was = V(0, 0, -1).applyQuaternion(m);
    nav.quat.copy(planet.frameOrientation).multiply(m.premultiply(nav.quat.clone().setFromAxisAngle(up, Math.atan2(was.clone().cross(nose).dot(up), was.dot(nose)))));
    nav.vel.set(0, 0, 0); spaceCtl.resetDrive();
    return place.toArray();
  }, [a.from.split(',').map(Number), Number(a.km), Number(a.bearing) * Math.PI / 180, a.left == null ? null : Number(a.left), Number(a.high ?? .12), a.hour == null ? null : Number(a.hour)]);
  if (a.cockpit) await page.evaluate(() => NMS.shipViewDebug.setViewMode('cockpit'));
  await wait(6);
  if (a.eval) console.log(await page.evaluate(a.eval));
  if (!await page.evaluate(([dir, depart]) => NMS.flyOver(dir, depart), [place, !a.hands])) throw new Error('No way there');
  if (a.look) await page.evaluate(([yaw, pitch]) => { const { shipView } = NMS._internals; shipView.freeYaw = yaw * Math.PI / 180; shipView.freePitch = pitch * Math.PI / 180; }, a.look.split(':').map(Number));
  await page.evaluate(() => { __frames.length = 0; });
  const t0 = Date.now(), times = a.at?.split(',').map(Number); let next = 0, shot = 0, told = -5, left = false, ended = null;
  while ((Date.now() - t0) / 1000 < Number(a.max)) {
    await wait(.25);
    const t = (Date.now() - t0) / 1000, f = await page.evaluate(() => ({ ...NMS.worldFlight, state: NMS.state }));
    if (a.leave && !left && t > Number(a.leave)) { left = true; await page.evaluate(() => NMS.shipViewDebug.setViewMode('cockpit')); await page.keyboard.press('KeyF'); }
    if (t - told >= 5) {
      told = t;
      const slow = await page.evaluate(() => { const v = __frames.splice(0).sort((x, y) => x - y); return v.length ? [1000 * v.length / v.reduce((s, x) => s + x, 0), v[Math.floor(v.length * .95)], v.at(-1)] : [0, 0, 0]; });
      console.log(`${t.toFixed(0)} s ${f.state} ${f.program ?? '-'} left ${f.left == null ? '-' : (f.left / 1000).toFixed(1)} km, ${f.seconds?.toFixed(0) ?? '-'} s, high ${(f.clear / 1000).toFixed(2)} km, ${(f.speed / 1000).toFixed(2)} km/s, heat ${f.heat.toFixed(2)}, waiting ${f.pending}, ${slow[0].toFixed(0)} fps, p95 ${slow[1].toFixed(0)} ms, worst ${slow[2].toFixed(0)}`);
    }
    if (times ? t >= times[shot] : t >= next) { shot++; next += Number(a.every); await page.screenshot({ path: `${a.out}/${t.toFixed(0).padStart(3, '0')}-${(f.clear / 1000).toFixed(f.clear < 10000 ? 1 : 0)}km.png` }); }
    if (errors > 5) throw new Error('The page keeps failing');
    if (!f.program && !a.hands) { ended ??= t; if (t > ended + 6) break; }
  }
  await page.screenshot({ path: `${a.out}/end.png` });
} finally {
  await browser.close(); server.close(); server.closeAllConnections?.();
}
if (errors) { console.error(errors + ' errors'); process.exitCode = 1; }
