// The IBEX lab played as a player has it: real keys, then a controller (a made-up one, for the browser to find).
//   node tools/ibexplaytest.js [out folder]
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';

const out = process.argv[2]; if (out) mkdirSync(out, { recursive: true });
const { server, port } = await startServer(0), browser = await launchWebGPUHardwareBrowser(); setTimeout(() => { console.error('too long'); process.exit(3); }, 240000).unref();
const errors = [], sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } }); page.on('pageerror', (e) => errors.push(String(e).slice(0, 300))); page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) errors.push(m.text().slice(0, 300)); });
  await page.addInitScript(() => { window.pad = null; const real = navigator.getGamepads.bind(navigator); navigator.getGamepads = () => window.pad ? [window.pad] : real(); window.hold = (axes = [0, 0, 0, 0], down = {}) => { window.pad = { connected: true, id: 'test', mapping: 'standard', axes, buttons: Array.from({ length: 17 }, (_, i) => ({ value: down[i] || 0, pressed: (down[i] || 0) > .5 })) }; }; });
  // (another set of the same files may stand in for these, to be tried before they are put here)
  if (process.env.IBEX_OVER) await page.context().route('**/*', (r) => { const f = `${process.env.IBEX_OVER}${decodeURIComponent(new URL(r.request().url()).pathname)}`; return existsSync(f) && statSync(f).isFile() ? r.fulfill({ path: f, contentType: f.endsWith('.html') ? 'text/html' : 'text/javascript' }) : r.continue(); });
  const t0 = Date.now(); await page.goto(`http://127.0.0.1:${port}/tools/ibex-lab.html`); await page.waitForFunction(() => window.ready, null, { timeout: 60000 }); console.log('in the picture after', ((Date.now() - t0) / 1000).toFixed(1), 's');
  const now = () => page.evaluate(() => ({ d: -lab.ride.mass.z, x: lab.ride.mass.x, v: lab.ride.speed, on: lab.ride.grounded, act: lab.ride.act?.kind, first: lab.eye.first, jet: lab.ride.jet, over: lab.ride.tipped, round: lab.ride.round, log: lab.log.splice(0), brake: lab.ride.brake }));
  const until = async (f, ms = 8000, every = 25) => { const t = Date.now(); let s; do { s = await now(); if (f(s)) return s; await sleep(every); } while (Date.now() - t < ms); throw new Error('it never came to that: ' + f); };
  const go = (k) => page.evaluate((d) => { lab.begin({ d }); lab.log.length = 0; }, k), at = (k) => page.evaluate((n) => lab.SECTIONS[n].from, k), fall = (s) => s.log.filter((e) => e.kind === 'fall').length;
  await page.click('canvas');
  // How many pictures a second there are, going along
  await page.keyboard.down('KeyW'); await until((s) => s.v > 8); const rate = await page.evaluate(() => new Promise((r) => { let n = 0; const t = performance.now(); requestAnimationFrame(function f() { n++; performance.now() - t < 2500 ? requestAnimationFrame(f) : r(n / (performance.now() - t) * 1000); }); })); console.log(rate.toFixed(0), 'pictures a second');
  // Turn, brake, look out of the helmet, slow it down
  const a = await now(); await page.keyboard.down('KeyD'); await sleep(500); await page.keyboard.up('KeyD'); assert((await now()).x > a.x + .15, 'D does not turn it'); await page.keyboard.up('KeyW'); await page.keyboard.down('KeyS'); await until((s) => s.v < 1); await page.keyboard.up('KeyS');
  await page.keyboard.press('KeyV'); assert((await now()).first); await sleep(700); if (out) writeFileSync(`${out}/first.png`, await page.screenshot()); await page.keyboard.press('KeyV'); await page.keyboard.press('KeyT'); assert.equal(await page.getAttribute('#slow', 'aria-pressed'), 'true'); await page.keyboard.press('KeyT');
  // Off the fourth cliff: a trick with the one key, another with a side, and whole turns by the keys alone
  const cliff = await page.evaluate(() => lab.CLIFFS[3].d);
  for (const [name, keys, wants] of [['space', ['Space'], (s) => s.act], ['D and space', ['KeyD', 'Space'], (s) => s.act === 'tailwhip'], ['S and space', ['KeyS', 'Space'], (s) => s.act === 'nohand'], ['W and space', ['KeyW2', 'Space'], (s) => s.act === 'superman'], ['S held', ['KeyS'], (s) => s.over > 1], ['A held', ['KeyA'], (s) => s.round < -1]]) {
    await go(cliff - 26); await page.keyboard.down('KeyW'); await until((s) => !s.on, 9000); await sleep(130); if (keys[0] === 'KeyW2') { await page.keyboard.up('KeyW'); await sleep(40); keys[0] = 'KeyW'; } else if (keys.includes('KeyS')) await page.keyboard.up('KeyW');
    for (const k of keys) await page.keyboard.down(k); const s = await until(wants, 1500).catch(() => { throw new Error(name + ' does nothing'); }); if (out) writeFileSync(`${out}/${name.replaceAll(' ', '-')}.png`, await page.screenshot()); await sleep(name.endsWith('held') ? 500 : 60); for (const k of keys) await page.keyboard.up(k); await page.keyboard.up('KeyW'); await until((q) => q.on, 6000); console.log('keys:', name, '->', s.act || (abs(s.over) > 1 ? 'over' : 'round'));
  }
  // Up the wall by Shift, and home by R
  await go(await at('valley')); await page.keyboard.down('KeyW'); await page.keyboard.down('ShiftLeft'); const top = await at('saddle'); let falls = 0; await until((s) => { falls += fall(s); return s.d > top; }, 40000, 60); await page.keyboard.up('ShiftLeft'); await page.keyboard.up('KeyW'); assert.equal(falls, 0); await page.keyboard.press('KeyR'); assert((await now()).d < 20); console.log('keys: up the climb, and back to the top');
  // All six with nothing but W
  await go(await page.evaluate(() => lab.CLIFFS[0].d) - 30); await page.keyboard.down('KeyW'); const end = await page.evaluate(() => lab.CLIFFS[5].d + 60); falls = 0; await until((s) => { falls += fall(s); return s.d > end; }, 60000, 60); await page.keyboard.up('KeyW'); assert.equal(falls, 0); console.log('keys: six cliffs on W alone');
  // The same by a controller
  const hold = (axes, down) => page.evaluate(([p, q]) => window.hold(p, q), [axes, down]); await go(20); await hold([0, -1, 0, 0], {}); await until((s) => s.v > 8); await hold([.8, -1, 0, 0], {}); const b = await now(); await sleep(500); assert((await now()).x > b.x + .15, 'the stick does not turn it'); await hold([0, 0, 0, 0], { 6: 1 }); await until((s) => s.v < 1);
  await hold([0, 0, 0, 0], { 1: 1 }); await sleep(120); assert((await now()).first, 'B does not look out of the helmet'); await hold([0, 0, 0, 0], {}); await sleep(80); await hold([0, 0, 0, 0], { 1: 1 }); await sleep(80); await hold([0, 0, 0, 0], {});
  await go(cliff - 26); await hold([0, -1, 0, 0], {}); await until((s) => !s.on, 9000); await sleep(130); await hold([1, 0, 0, 0], { 3: 1 }); await until((s) => s.act === 'tailwhip', 1500); await hold([0, 0, 0, 0], {}); await until((s) => s.on, 6000);
  await go(cliff - 26); await hold([0, -1, 0, 0], {}); await until((s) => !s.on, 9000); await sleep(130); await hold([0, 1, 0, 0], {}); await until((s) => s.over > 1, 1500); await hold([0, 0, 0, 0], {}); await until((s) => s.on, 6000);
  await go(await at('valley')); await hold([0, -1, 0, 0], { 7: 1 }); await until((s) => s.d > top, 40000, 60); await hold([0, 0, 0, 0], { 2: 1 }); await sleep(150); assert((await now()).d < 25, 'X does not go back to the top'); await hold([0, 0, 0, 0], {}); console.log('controller: rides, turns, stops, looks, tricks, flips, climbs, goes back');
  // By itself, from the top to the foot, at the pace it is drawn
  await page.evaluate(() => { window.pad = null; lab.log.length = 0; document.exitPointerLock(); }); await sleep(200); await page.click('#demo'); falls = 0; let tricks = 0, far = 0; await until((s) => { falls += fall(s); tricks += s.log.filter((e) => e.kind === 'trick').length; const done = far > 2000 && s.d < 100; far = Math.max(far, s.d); return done || s.d > 700; }, 80000, 200); assert.equal(falls, 0); console.log('by itself:', Math.round(far), 'm,', tricks, 'tricks');
  assert.deepEqual([...new Set(errors)], [], 'errors'); assert.deepEqual(await page.evaluate(() => lab.bad), []); console.log('ok');
} finally { await browser.close(); server.close(); }
function abs(x) { return Math.abs(x); }
process.exit(0);
