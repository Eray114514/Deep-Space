// A race in the game itself, with the keys and then with a gamepad, and pictures of it:
//   node tools/raceplaytest.js [dir] [--size 1600x900] [--query quality=high] [--night] [--every 9] [--brief]
//     [--bike] on IBEX instead of the board; [--body planet-1-moon-0] on another world of the home system
// (--brief: only for the pictures, and only of the first half minute)
// Every frame is 1/30 of a second however long it took to draw, so what is ridden does not hang on how busy the
// machine is. The way down is ridden by race-pilot.js, which presses keys (or moves the stick) and nothing else.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { startServer } from './server.js';
import { launchTestBrowser, openTestGame, patience } from './test-renderer.js';
import { canonicalHomeBody } from './canonical-planet-fixture.js';
import { racePilot } from './race-pilot.js';

const { values: a, positionals: [dir = 'test-results/race/play'] } = parseArgs({ allowPositionals: true, options: { size: { type: 'string', default: '1600x900' }, query: { type: 'string', default: 'quality=performance' }, night: { type: 'boolean' }, brief: { type: 'boolean' }, every: { type: 'string', default: '9' }, bold: { type: 'string', default: '.6' }, bike: { type: 'boolean' }, body: { type: 'string', default: 'planet-0' } } });
const [width, height] = a.size.split('x').map(Number), SNOW = [.1574669887951219, -.8964389362120969, -.41424797052335827], home = canonicalHomeBody({ bodyId: a.body }).spec;
const HILL = !a.bike ? SNOW : a.body === 'planet-0' ? [.12398, -.681896, -.720865] : a.body === 'planet-1-moon-0' ? [.222404, .974954, -.000204] : SNOW;
await mkdir(dir, { recursive: true });
const { server, port } = await startServer(0), browser = await launchTestBrowser(), page = await browser.newPage({ viewport: { width, height } }), errors = [];
page.on('pageerror', (e) => { errors.push(String(e.stack || e).split('\n').slice(0, 4).join(' | ')); console.error('PAGEERROR', errors.at(-1)); });
page.on('console', (m) => { if (m.type() === 'error' || /validation|parsing WGSL|Missing text|prewarm failed/i.test(m.text())) { if (/favicon|404/.test(m.text())) return; errors.push(m.text().slice(0, 500)); console.error('CONSOLE', errors.at(-1)); } });
await page.addInitScript(() => {
  const real = performance.now.bind(performance), raf = window.requestAnimationFrame.bind(window);
  // (as in board-shots.js: inside a step the clock creeps on, never past the next)
  const film = window.__film = { on: false, now: 0, step0: 0, size: 33, queue: [], real,
    start() { if (!film.on) { film.now = film.step0 = real(); film.on = true; } },
    clock() { return film.now + film.size * (1 - Math.exp((film.step0 - real()) / film.size)); },
    async step(ms) {
      film.now += ms; film.size = ms; film.step0 = real(); for (const f of film.queue.splice(0)) f(film.now); film.work = real() - film.step0;
      const until = real() + 20000; while (!film.queue.length && real() < until) await new Promise((r) => setTimeout(r, 0));
      await Promise.race([new Promise(raf), new Promise((r) => setTimeout(r, 3000))]);
    } };
  performance.now = () => (film.on ? film.clock() : real()); window.requestAnimationFrame = (f) => (film.on ? film.queue.push(f) : raf(f));
  const pad = window.__pad = { id: 'Xbox 360 Controller (XInput STANDARD GAMEPAD)', index: 0, connected: false, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })) };
  navigator.getGamepads = () => (pad.connected ? [pad, null, null, null] : [null, null, null, null]);
});
const shot = async (name) => { await page.screenshot({ path: `${dir}/${name}.jpg`, type: 'jpeg', quality: 90, timeout: 60000 }).catch(() => console.log('no picture', name)); };
/** Goes on until something is so: frames of the game, with keys held as `hold` says. */
const on = (until, { most = 40, hold = null } = {}) => page.evaluate(async ([until, most, hold]) => {
  const over = (0, eval)(until), keys = hold ? (0, eval)(hold) : null; for (let i = 0; i < most * 30; i++) { if (over()) return i / 30; if (keys) __ride.holds(keys()); await __film.step(1000 / 30); } return null;
}, [`() => (${until})`, most, hold && `() => (${hold})`]);
const press = async (code) => { await page.evaluate(async (code) => { __ride.key('keydown', code); await __film.step(1000 / 30); await __film.step(1000 / 30); __ride.key('keyup', code); await __film.step(1000 / 30); }, code); };
const button = async (n) => { await page.evaluate(async (n) => { const b = __pad.buttons[n]; Object.assign(b, { pressed: true, touched: true, value: 1 }); __pad.timestamp++; for (let i = 0; i < 4; i++) await __film.step(1000 / 30); Object.assign(b, { pressed: false, touched: false, value: 0 }); __pad.timestamp++; for (let i = 0; i < 3; i++) await __film.step(1000 / 30); }, n); };
const told = () => page.evaluate(() => { const { race } = NMS, { me } = race; return { state: race.state, t: race.t, gate: me?.gate, place: me?.place, missed: me?.missed, speed: __it.ride.speed, course: race.course?.id, words: race.words?.key ?? null }; });

try {
  await openTestGame(page, `http://127.0.0.1:${port}/?nolock=1&nohero=1&time=0&lang=zh-CN&${a.query}`);
  await page.waitForFunction(() => { const g = NMS.startupGates(); return g.systemBuilt && g.loadingCleared && g.shipPipelinesWarmed && !g.postPipelinesWarmPending && !g.surfaceBootstrapPending; }, null, { timeout: 240000 * patience });
  // ---- to the hill, and onto the board
  const here = await page.evaluate(([id, hill, night]) => {
    NMS.setAdaptiveQualityLocked?.(true); const planets = NMS.planets(), i = planets.findIndex((p) => (p.bodyId ?? p.id) === id); if (i < 0) return JSON.stringify(planets.map((p) => [p.bodyId, p.id, p.name])); NMS.landAt(i, hill); (NMS.setLocalSunAltitude ?? NMS.setSunAltitude)(i, night ? -24 : 26); return i;
  }, [home.bodyId ?? home.id, HILL, !!a.night]);
  assert.equal(typeof here, 'number', `no home planet: ${here}`);
  await page.waitForFunction(() => (NMS.surfaceWarmupState?.().ready ?? true) && NMS.idle(), null, { timeout: 120000 * patience }).catch(() => console.log('not settled'));
  await page.evaluate((pilot) => {
    const down = new Set(), key = (type, code) => window.dispatchEvent(new KeyboardEvent(type, { code, key: code.replace(/^Key/, '').toLowerCase(), bubbles: true, cancelable: true }));
    window.__ride = { key, down, holds(codes) { for (const c of [...down]) if (!codes.includes(c)) { down.delete(c); key('keyup', c); } for (const c of codes) if (!down.has(c)) { down.add(c); key('keydown', c); } } }; window.__pilot = (0, eval)(`(${pilot})`); __film.start();
  }, racePilot.toString()); await page.evaluate((bike) => { Object.defineProperty(window, '__with', { get: () => (bike ? { pull: .6 * NMS.race.course.g, turns: false, lead: .3 } : {}) }); }, !!a.bike);
  // (what is ridden: the board, or the bicycle)
  await page.evaluate((bike) => { Object.defineProperty(window, '__it', { get: () => (bike ? NMS.bike : NMS.snowboard) }); }, !!a.bike);
  await page.evaluate(async () => { const board = __it; for (let i = 0; i < 1500 && !board.ready; i++) { board.wanted = true; board.load(); board.pool.load(); await __film.step(1000 / 30); await new Promise((r) => setTimeout(r, 20)); } });
  assert.notEqual(await on('(__it.where !== "orbit" || (__it.stage === null && __it.call(), false)) && (__it.where === "snow" || __it.where === "ground" && !__it.pool.flight) && !__it.held', { most: 60 }), null, 'no board came');
  await page.evaluate(() => { __ride.toBoard = () => { const { walk } = __it, V = walk.posLocal.constructor, e = new V(), n = new V(), up = walk.posLocal.clone().normalize(), to = __it.spot(walk.planet).clone().sub(walk.posLocal); walk.frame(up, e, n); walk.yaw = Math.atan2(to.dot(e), to.dot(n)); return ['KeyW']; }; });
  assert.notEqual(await on('__it.near()', { most: 16, hold: '__ride.toBoard()' }), null, 'could not get to the board');
  await page.evaluate(() => __ride.holds([])); await press('KeyF');
  assert.notEqual(await on('__it.stage === "ride"', { most: 12 }), null, 'never on the board'); await on('false', { most: 1 }); await shot('01-on'); console.log('on the board');

  // ---- with the keys
  await page.evaluate(async () => { window.__times = []; const { step } = __film; __film.step = async (ms) => { const t = __film.real(); await step(ms); __times.push([NMS.race.state, +(__film.real() - t).toFixed(1), +__film.work.toFixed(1)]); }; });
  const worst = (state) => page.evaluate((state) => { const all = __times.filter((q) => !state || q[0] === state), of = (k) => { const s = all.map((q) => q[k]).sort((x, y) => x - y); return { mid: s[s.length >> 1], p95: s[Math.floor(s.length * .95)], most: s.at(-1) }; }; return { frames: all.length, whole: of(1), work: of(2) }; }, state);
  await on('false', { most: 2 }); console.log('frames before', JSON.stringify(await worst('idle')));
  await press('KeyG'); assert.notEqual(await on('NMS.race.state !== "idle"', { most: 90 }), null, `no race: ${JSON.stringify(await told())}`);
  if ((await told()).state === 'lift') { await on('false', { most: 7 }); await shot('02-lift'); } assert.notEqual(await on('NMS.race.state === "ready" || NMS.race.state === "count"', { most: 90 }), null, 'never at the start');
  await on('false', { most: .9 }); await shot('03-start'); await on('NMS.race.state === "count" && NMS.race.t > -1.3', { most: 20 }); await shot('04-count'); console.log('frames before the start', JSON.stringify([await worst('ready'), await worst('count')]));
  assert.notEqual(await on('NMS.race.state === "run"', { most: 20 }), null, 'never went'); await on('NMS.race.t > .25', { most: 2 }); await shot('05-go');
  await page.evaluate((bold) => { window.__hand = __pilot(NMS.race, { bold, ...__with }); }, Number(a.bold)); const seen = new Set();
  for (let n = 6, k = 1; n < 40; n++, k++) {
    if (a.brief && k * Number(a.every) > 32) { console.log('frames in the race', JSON.stringify(await worst('run'))); throw Object.assign(new Error('brief'), { brief: true }); }
    const t = await on(`NMS.race.state !== "run" || NMS.race.t > ${k * Number(a.every)}`, { most: 30, hold: '__hand()' }); assert.notEqual(t, null, 'stuck'); const now = await told(); seen.add(now.place); if (now.state !== 'run') break; await shot(`${String(n).padStart(2, '0')}-run`); console.log(JSON.stringify(now));
  }
  await page.evaluate(() => __ride.holds([])); console.log('frames in the race', JSON.stringify(await worst('run')));
  const first = await told(); assert.equal(first.state, 'done', `ended as ${first.state}`); await on('NMS.race.since > 3.4', { most: 6 }); await shot('90-done');
  const kept = await page.evaluate(() => ({ result: { ...NMS.race.result, splits: NMS.race.result.splits.length }, records: NMS.race.records().length, held: !!localStorage.getItem('deepspace.races.v1') })); console.log(JSON.stringify(kept), 'places', [...seen].join()); assert.ok(kept.held && kept.records === 1, 'the result was not kept');
  await press('KeyR'); const wait = await on('NMS.race.state === "run"', { most: 12 }); assert.ok(wait !== null && wait < 6, `again took ${wait}`); console.log('again to GO', wait?.toFixed(1), 's');
  await on('false', { most: 1 }); await press('KeyG'); await shot('91-leave'); await press('KeyG'); assert.equal((await told()).state, 'idle', 'could not leave'); await on('false', { most: 1.2 }); await shot('92-free');

  // ---- and with a gamepad: up begins it, the stick rides it, X starts over, up twice leaves
  await page.evaluate(() => { __pad.connected = true; const e = new Event('gamepadconnected'); e.gamepad = __pad; window.dispatchEvent(e); }); await on('false', { most: .5 });
  await button(12); assert.notEqual(await on('NMS.race.state !== "idle"', { most: 90 }), null, `no race from the pad: ${JSON.stringify(await told())}`); assert.notEqual(await on('NMS.race.state === "run"', { most: 100 }), null, 'never went, from the pad'); await shot('93-pad-start');
  await page.evaluate(() => { const hand = __pilot(NMS.race, { bold: .5, ...__with }); let x = 0; __ride.pad = () => { const down = hand(), to = down.includes('KeyD') ? 1 : down.includes('KeyA') ? -1 : 0; x += (to - x) * .5; __pad.axes[0] = x; __pad.axes[1] = down.includes('KeyS') ? 1 : down.includes('KeyW') ? -1 : 0; __pad.timestamp++; return []; }; });
  assert.notEqual(await on('NMS.race.me.gate >= 3 || NMS.race.state !== "run"', { most: 60, hold: '__ride.pad()' }), null, 'the stick rides nowhere'); const pad = await told(); assert.ok(pad.gate >= 3, `with the pad: ${JSON.stringify(pad)}`); await shot('94-pad-ride'); console.log('with the pad', JSON.stringify(pad));
  await page.evaluate(() => { __pad.axes.fill(0); __pad.timestamp++; }); await button(2); assert.notEqual(await on('NMS.race.state === "count" || NMS.race.state === "ready"', { most: 6 }), null, 'X does not start over');
  await button(12); if ((await told()).state !== 'idle') await button(12); assert.equal((await told()).state, 'idle', 'up does not leave');
  assert.equal(errors.length, 0, `${errors.length} errors`); console.log('race play: ok');
} catch (e) { if (!e.brief) { console.error('FAILED', e.message, JSON.stringify(await told().catch(() => null))); await shot('failed'); process.exitCode = 1; } } finally { await browser.close(); server.close(); server.closeAllConnections?.(); }
process.exit(process.exitCode ?? 0);
