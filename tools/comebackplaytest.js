// Other graphics are chosen in the middle of a game, the page begins anew, and everybody is where they were: on foot, flying,
// in the seat of a ship that stands, about in her, in the port and in bed, and at another star.
// (how far the stones reach is what is changed: the page begins anew for it, and no programs have to be made for it)
//   node tools/comebackplaytest.js [dir for the pictures] [--only foot,flight,seat,cabin,deck,bed,star]
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { startServer } from './server.js';
import { launchTestBrowser, patience } from './test-renderer.js';

const { values: a, positionals: [dir = 'test-results/comeback'] } = parseArgs({ allowPositionals: true, options: { only: { type: 'string', default: '' } } });
await mkdir(dir, { recursive: true }); const { server, port } = await startServer(0), browser = await launchTestBrowser(), page = await browser.newPage({ viewport: { width: 1280, height: 720 } }), errors = [];
page.on('pageerror', (e) => { errors.push(String(e.stack || e).split('\n').slice(0, 4).join(' | ')); console.error('PAGEERROR', errors.at(-1)); });
page.on('console', (m) => { if (/not back|no way back|validation|parsing WGSL/i.test(m.text())) { errors.push(m.text().slice(0, 400)); console.error('CONSOLE', errors.at(-1)); } });
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms)), pic = (name) => page.screenshot({ path: `${dir}/${name}.jpg`, type: 'jpeg', quality: 88, timeout: 60000 * patience }).catch((e) => console.log('no picture', String(e.message).slice(0, 80)));
const ready = () => page.waitForFunction(() => { const g = window.NMS?.booted && NMS.startupGates(); return g && g.systemBuilt && g.loadingCleared; }, null, { timeout: 240000 * patience });
const open = async (query) => { await page.goto(`http://127.0.0.1:${port}/?nolock=1&nohero=1&lang=zh-CN&quality=performance&${query}`, { waitUntil: 'domcontentloaded' }); await ready(); await page.waitForFunction(() => NMS.startupGates().shipPipelinesWarmed, null, { timeout: 240000 * patience }); };
// (a place need not be complete to be come back to: it is given a while, and no more)
const settled = () => page.waitForFunction(() => NMS.idle(), null, { timeout: 40000 }).catch(() => console.log('not settled'));
/** What is to be the same again: who, where in the world that turns, looking where, and at what hour. */
const facts = () => page.evaluate(() => {
  const { nav, ship, shipView, departure, universe } = NMS._internals, stay = departure?.port?.stay ?? departure?.stay, body = universe.nearest?.planet ?? universe.system.planets.reduce((a, b) => (a.posUniv.distanceTo(nav.pos) - a.R < b.posUniv.distanceTo(nav.pos) - b.R ? a : b)), v = nav.pos.clone();
  const out = { star: NMS.system().id, state: NMS.state, view: shipView.viewMode, hours: NMS._internals.celestialClock?.hours };
  if (departure) return { ...out, port: true, inside: !!stay?.inside, bed: !!stay?.bed, eye: [departure.eye.x, departure.eye.y, departure.eye.z], look: [Math.sin(departure.yaw), Math.cos(departure.yaw), departure.pitch] };
  const look = v.clone().set(0, 0, -1).applyQuaternion(nav.quat).applyQuaternion(body.frameOrientation.clone().invert());
  return { ...out, body: body.bodyId, at: body.worldPositionToLocal(nav.pos, v.clone()).toArray(), look: look.toArray(), deck: NMS.state === 'shipwalk' ? [shipView.walkPos.x, shipView.walkPos.z, Math.sin(shipView.walkYaw)] : null };
});
/** How light the picture is, of 255, where no menu lies on it; and how far the page has got with drawing it. */
const light = async () => { const shot = (await page.screenshot({ type: 'jpeg', quality: 60, timeout: 60000 * patience })).toString('base64'); return page.evaluate(async (b) => {
  const im = new Image(); im.src = `data:image/jpeg;base64,${b}`; await im.decode(); const c = document.createElement('canvas'); c.width = 64; c.height = 36; const g = c.getContext('2d'); g.drawImage(im, im.width * .55, 0, im.width * .45, im.height * .85, 0, 0, 64, 36);
  const d = g.getImageData(0, 0, 64, 36).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return +(s / (d.length / 4 * 3)).toFixed(1); }, shot); };
const drawn = () => page.evaluate(() => ({ frame: NMS.frame(), idle: NMS.idle(), exposure: NMS._internals.renderer?.toneMappingExposure, ...NMS.startupGates() }));
const far = (p, q) => (p && q ? Math.hypot(...p.map((x, k) => x - q[k])) : p || q ? Infinity : 0);
const again = async (name, { off = 1.5, turn = .03 } = {}) => {
  await pic(`${name}-1`); const was = await facts(), lit = await light(); await page.evaluate(() => { const now = JSON.parse(localStorage.getItem('deep-space.graphics.v1') || '{}'); window.__old = true; NMS.applyGraphics({ quality: 'performance', overrides: { rocks: now.overrides?.rocks === 'balanced' ? 'high' : 'balanced' } }); });
  await page.waitForFunction(() => !window.__old && window.NMS?.booted, null, { timeout: 60000 * patience }); const t0 = Date.now(); await ready(); const took = (Date.now() - t0) / 1000; await pic(`${name}-2`); await wait(600); const now = await facts(); if (process.env.TELL) console.log(name, 'back', JSON.stringify(await drawn())); await settled(); await wait(1200); let dark = await light(); for (let k = 0; k < 60 && lit > 20 && dark < 8; k++) { await wait(1500); dark = await light(); } await pic(`${name}-3`); if (process.env.TELL) console.log(name, 'later', JSON.stringify(await drawn()));
  const moved = far(was.at ?? was.eye, now.at ?? now.eye), turned = far(was.look, now.look), walked = far(was.deck, now.deck); console.log(name, `${took.toFixed(0)} s`, JSON.stringify({ was: [was.state, was.view, was.body ?? was.port, was.bed], now: [now.state, now.view, now.body ?? now.port, now.bed], light: [lit, dark], moved: +moved.toFixed(2), turned: +turned.toFixed(3), walked: +walked.toFixed(2) }));
  assert.equal(now.star, was.star, `${name}: another star`); assert.equal(now.state, was.state, `${name}: ${was.state} became ${now.state}`); assert.equal(now.view, was.view, `${name}: seen from ${now.view}`); assert.equal(now.body, was.body); assert.equal(now.inside, was.inside); assert.equal(now.bed, was.bed); assert.ok(moved < off, `${name}: ${moved.toFixed(1)} m off`); assert.ok(turned < turn, `${name}: looks elsewhere (${turned.toFixed(2)})`); assert.ok(walked < .6, `${name}: elsewhere aboard`); assert.ok(lit < 20 || dark >= 8, `${name}: it is black behind the pause (${lit}, then ${dark})`);
};
// (one comes back to the pause; the next place is gone to without it)
const goOn = async () => { if (await page.evaluate(() => !!document.querySelector('#pause-overlay:not(.hidden)')).catch(() => false)) { await page.keyboard.press('Escape'); await wait(1500); } };
const cases = {
  async foot() { await open('time=0'); await page.evaluate(() => { NMS.landAt(0, [.12398, -.681896, -.720865]); NMS.setLocalSunAltitude(0, 30); const w = NMS.snowboard.walk; w.yaw += .7; w.pitch = .12; }); await settled(); await wait(1500); await again('foot', { off: 2.5 }); },
  async flight() { await page.evaluate(() => NMS.teleport(0, .004, { horizon: true, pitch: -.1 })); await settled(); await wait(500); await page.evaluate(() => NMS._internals.nav.vel.setScalar(0)); await again('flight', { off: 400, turn: .12 }); },
  async seat() { await page.evaluate(() => { NMS.teleport(0, .00003, { dir: [-.221916, .367178, .90329], horizon: true, pitch: -.05 }); NMS._internals.nav.vel.setScalar(0); }); await settled(); await page.keyboard.press('KeyL'); await page.waitForFunction(() => NMS.state === 'landed', null, { timeout: 60000 * patience }); await wait(8000); await settled(); await wait(1500); await again('seat', { off: 4, turn: .2 }); },
  async cabin() { await page.keyboard.press('KeyF'); await page.waitForFunction(() => NMS.state === 'shipwalk', null, { timeout: 20000 * patience }); await wait(1500); await page.evaluate(() => { NMS.shipViewDebug.teleportNearRamp(); NMS._internals.shipView.walkYaw = 2.2; }); await wait(8000); await again('cabin', { off: 5, turn: .2 }); },
  async star() { await page.evaluate(() => { NMS.teleport(0, 1.4, {}); }); await wait(3000); await page.evaluate(() => { NMS.warpToStar('MW-0903'); }); await page.waitForFunction(() => NMS.system().id === 'MW-0903' && NMS.state === 'space' && NMS._internals.universe.system.planets.length && NMS.idle(), null, { timeout: 120000 * patience }); await page.evaluate(() => NMS.teleport(0, .3, { horizon: true })); await settled(); await page.evaluate(() => NMS._internals.nav.vel.setScalar(0)); await again('star', { off: 4e4, turn: .15 }); },
  async bed() { await open('scene=home&fresh=0&time=1.5'); await page.waitForFunction(() => NMS._internals.departure?.port.stay?.bed, null, { timeout: 90000 * patience }); await wait(5000); await page.evaluate(() => { const u = new URL(location.href); u.searchParams.delete('scene'); u.searchParams.delete('time'); history.replaceState(null, '', u); }); await again('bed', { off: .6, turn: .3 }); },
  async deck() { await open('scene=home&fresh=0&time=1.5&home=0'); await page.waitForFunction(() => NMS._internals.departure, null, { timeout: 90000 * patience }); await wait(3000); await page.evaluate(() => { const u = new URL(location.href); for (const k of ['scene', 'time', 'home']) u.searchParams.delete(k); history.replaceState(null, '', u); }); await again('deck', { off: .6, turn: .1 }); },
};
try {
  const only = a.only.split(',').filter(Boolean); if (only.length && !only.includes('foot')) await open('time=0');
  for (const [name, run] of Object.entries(cases)) { if (only.length && !only.includes(name)) continue; try { await goOn(); await run(); } catch (e) { process.exitCode = 1; console.error('FAILED', name, String(e.message).slice(0, 300), JSON.stringify(await facts().catch(() => null))); await pic(`${name}-failed`).catch(() => {}); } }
  assert.equal(errors.length, 0, `${errors.length} errors`); if (!process.exitCode) console.log('come back, in the game: ok');
} catch (e) { console.error('FAILED', e.message); process.exitCode = 1; } finally { await browser.close(); server.close(); server.closeAllConnections?.(); }
process.exit(process.exitCode ?? 0);
