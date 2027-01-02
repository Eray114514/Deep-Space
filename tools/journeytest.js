// The first hour, from the bed to the picture on the wall, with the keys and then with a
// controller: one wakes, signs one's own card, goes down in the lift, takes a job, boards, leaves,
// looks at the wrist wherever one is, lands, does what was asked, is asked for something on the
// way, names a place, and finds it all written up on coming back. Pictures of every step go to
// test-results/journey.
//   node tools/journeytest.js [--only wake,port,leave,ground,moon,back,paint,pad,padout] [--query quality=high]
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { startServer } from './server.js';
import { launchTestBrowser, openTestGame, patience } from './test-renderer.js';

const { values: a } = parseArgs({ options: { only: { type: 'string', default: 'wake,port,leave,ground,moon,back,paint,pad,padout' }, query: { type: 'string', default: 'quality=performance' }, dir: { type: 'string', default: 'test-results/journey' } } });
const stages = a.only.split(','), B = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, VIEW: 8, MENU: 9, LS: 10, RS: 11, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };
await mkdir(a.dir, { recursive: true });
const { server, port } = await startServer(0), browser = await launchTestBrowser(), wait = (ms) => new Promise((r) => setTimeout(r, ms)), errors = [];
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, locale: 'zh-CN' });
page.on('pageerror', (e) => { errors.push(e.message); console.log('PAGEERROR', String(e.stack).split('\n').slice(0, 4).join(' | ')); });
await page.addInitScript(() => {
  const pad = { id: 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })) };
  // (nothing here is done with a mouse: one that moves is the owner's of this machine)
  window.__mice = 0; for (const type of ['mousemove', 'pointermove', 'wheel']) window.addEventListener(type, (e) => { if (e.isTrusted) { window.__mice++; e.stopImmediatePropagation(); } }, true);
  window.__padOn = false; navigator.getGamepads = () => [window.__padOn ? pad : null, null, null, null];
  window.__padSet = (i, on) => { pad.buttons[i] = { pressed: on, touched: on, value: on ? 1 : 0 }; pad.timestamp++; };
  window.__padAxes = (v) => { v.forEach((x, i) => { if (x != null) pad.axes[i] = x; }); pad.timestamp++; };
});
const picture = (name) => page.screenshot({ path: `${a.dir}/${name}.jpg`, quality: 90, type: 'jpeg', timeout: 60000 }).catch(() => console.log('no picture', name));
const facts = () => page.evaluate(() => ({ state: NMS.state, mice: window.__mice, yaw: NMS._internals.departure?.yaw, lock: document.pointerLockElement?.id ?? null, focus: document.hasFocus(), arm: (({ wanted, open, awake, model }) => ({ wanted, open, awake, model: !!model, ready: NMS.wrist.ready, holds: NMS.wrist.g?.wrist.holds(), can: NMS.wrist.g?.wrist.ready() }))(NMS.wrist.map), paused: NMS.paused, name: NMS._internals.farshore.forum.name, taken: NMS._internals.farshore.forum.taken.map(({ id, got }) => [id, got]), prompt: document.querySelector('#interact-prompt')?.textContent, wrist: NMS.wrist.map.open }));
const until = async (what, fn, arg, ms = 20000) => { try { await page.waitForFunction(fn, arg, { timeout: ms * patience }); } catch { await picture('failed'); throw new Error(`waited in vain: ${what}; ${JSON.stringify(await facts())}`); } };
// (held for two pictures at the least: on a busy machine one of them takes longer than a finger does)
const seen = async (ms) => { const from = await page.evaluate(() => NMS.frame()); await wait(ms); await page.waitForFunction((n) => NMS.frame() >= n + 2, from, { timeout: 4000 }).catch(() => {}); };
const press = async (key, ms = 70) => { await page.keyboard.down(key); await seen(ms); await page.keyboard.up(key); await wait(90); };
const tap = async (i, ms = 110) => { await page.evaluate((b) => __padSet(b, true), i); await seen(ms); await page.evaluate((b) => __padSet(b, false), i); await wait(180); };
const takePad = async () => { await page.evaluate(() => { window.__padOn = true; __padAxes([0, 0, .6, 0]); }); await wait(400); await page.evaluate(() => __padAxes([0, 0, 0, 0])); };
const open = async (query) => {
  await openTestGame(page, `http://127.0.0.1:${port}/?nolock=1&nohero=1&${a.query}&${query}`).catch(() => {}); await page.waitForFunction(() => window.NMS?.booted && NMS.startupGates().loadingCleared, null, { timeout: 240000 * patience });
};
const read = (what) => page.evaluate((s) => (0, eval)(`((f, i) => (${s}))(NMS._internals.farshore, NMS._internals)`), what);

// The wrist: raised with whatever raises it, looked at, one thing on it pressed, put down.
const raise = async (name, how = () => press('Tab')) => { await how(); await until(`the wrist, ${name}`, () => NMS.wrist.map.open >= 1 && !!NMS.wrist.map.model); await wait(700); await picture(name); return page.evaluate(() => { const { model } = NMS.wrist.map; return { tiles: model.tiles.map(({ id }) => id), card: model.card }; }); };
const touch = async (hit) => { await page.evaluate((hit) => { const m = NMS.wrist.map, s = m.scene, at = s.hits.find((one) => one.hit === hit)?.at.clone().sub(s.centre); if (!at) throw new Error(`not on the wrist: ${hit}: ${s.hits.map((one) => one.hit)}`); m.pointer.x = at.dot(s.x); m.pointer.y = at.dot(s.y); m.down(); m.up(); }, hit); await wait(500); };
const lower = async (how = () => press('Tab')) => { await how(); await until('the wrist down', () => NMS.wrist.map.open <= 0); };
// (through the passage: from one room into the next one does not go through the wall)
const stand = async (...at) => { for (const [x, z, yaw] of at) { await page.evaluate(([x, z, yaw]) => { const d = NMS._internals.departure; d.velocity.setScalar(0); d.eye.x = x; d.eye.z = z; d.yaw = yaw; d.pitch = .07; }, [x, z, yaw]); await wait(200); } };
const atDesk = async () => { await stand([0, -190, 0], [-5.84, -189.81, -.83]); await until('the desk', () => NMS._internals.departure.atDispatch()); };
// On one's own feet, from one place of the living ring's plan to the next
const steer = async (how, ...points) => {
  const { go, halt } = how; for (const [x, z] of points) {
    const aim = () => page.evaluate(([x, z]) => { const d = NMS._internals.departure, { at } = d.stay ?? { at: { x, z } }; d.yaw = Math.atan2(at.x - x, at.z - z); d.pitch = 0; return Math.hypot(at.x - x, at.z - z); }, [x, z]);
    let left = await aim(), t0 = Date.now(); await go(); while (left > .22) { await wait(40); left = await aim(); if (Date.now() - t0 > 15000 * patience) { await halt(); await picture('failed'); throw new Error(`did not get to ${x}, ${z}: ${left.toFixed(2)} m short`); } } await halt(); await wait(120);
  }
};
const KEYS = { go: () => page.keyboard.down('w'), halt: () => page.keyboard.up('w') }, STICK = { go: () => page.evaluate(() => __padAxes([0, -1])), halt: () => page.evaluate(() => __padAxes([0, 0])) };
const prompt = (word) => until(`"${word}" is offered`, (w) => document.querySelector('#interact-prompt')?.textContent.includes(w), word);
const stay = (what) => page.evaluate((s) => (0, eval)(`((s) => (${s}))(NMS._internals.departure.port.stay)`), what);
const wake = async (first) => { if (first) { await page.goto(`http://127.0.0.1:${port}/assets/`).catch(() => {}); await page.evaluate(() => localStorage.clear()).catch(() => {}); } await open(`scene=home&fresh=${first ? 1 : 0}&time=3.7`); await until('in bed', () => NMS._internals.departure?.stay?.lying, null, 90000); };
// The first picture of the day, passed over with a key; the eyes, opened; and up, to sit on the edge of the bed until somebody writes
const morning = async (name, skip, use) => {
  await until('the picture at the window', () => NMS._internals.opening.film && NMS._internals.opening.t > .6, null, 60000); await picture(`${name}1-window`); await skip(); await until('asleep', () => !NMS._internals.opening.film);
  await until('the eyes open', () => NMS._internals.opening.g.waking.lids > .5, null, 30000); await picture(`${name}1-waking`); await prompt('起身'); await use(); await until('on the edge of the bed', () => NMS._internals.departure.stay.seated); await picture(`${name}2-seated`);
  await until('the office writes', () => NMS._internals.farshore.rung && !!NMS._internals.farshore.forum.chat('survey', { read: false }).says?.names, null, 40000); await wait(400); await picture(`${name}3-asked`);
};
// Out of the cabin, along the corridor and down, all of it walked
const down = async (how, use, name) => {
  await steer(how, [4.4, -4.2], [4.4, -1.35]); await picture(`${name}-corridor`); await steer(how, [0, -1.25]); await prompt('电梯'); await use(); await until('the lift is open', () => NMS._internals.departure.port.stay.doors.landing === 1); await wait(300); await picture(`${name}-lift`);
  await steer(how, [0, 1.35]); await page.evaluate(() => { NMS._internals.departure.yaw = 0; }); await prompt('A01'); await use(); await until('it is going', () => NMS._internals.departure.port.stay.speed > 2); await wait(900);
  // (out of the glass at its back: shut in, then the open stretch)
  await page.evaluate(() => { const d = NMS._internals.departure; d.yaw = Math.PI; d.pitch = -.12; }); await wait(300); await picture(`${name}-ride`); await wait(2200); await picture(`${name}-ride-open`); await page.evaluate(() => { const d = NMS._internals.departure; d.yaw = 0; d.pitch = 0; });
  await until('it is down', () => { const s = NMS._internals.departure.port.stay; return s.car === 'a01' && s.doors.landing === 1; }, null, 30000); await picture(`${name}-a01`); await how.go(); await until('out of it', () => !NMS._internals.departure.stay); await wait(500); await how.halt(); await wait(700); await picture(`${name}-stores`);
};
const inPort = async (query) => { await open(`scene=hangar&time=3.7&${query}`); await until('the storeroom', () => NMS.state === 'hangar' && !NMS._internals.arrival, null, 90000); await wait(600); };
const land = async (i, dir, way) => {
  await page.evaluate(([i, dir, way]) => { NMS.landAt(i, dir, way); NMS.setSunAltitude(i, 34); NMS.shipVisible?.(false); }, [i, dir, way]);
  await until('on foot', () => NMS.state === 'walk' && (NMS.surfaceWarmupState?.().ready ?? true), null, 120000); await until('standing', () => NMS._internals.walkCtl.grounded, null, 60000);
  // (the pictures want the country laid out; what is played does not)
  await page.waitForFunction(() => NMS.idle(), null, { timeout: 60000 }).catch(async () => console.log('still being laid out:', JSON.stringify(await page.evaluate(() => { const s = NMS.stats(); return { frame: s.frame, pending: s.pending, terrain: s.terrainPending, water: s.waterPending, near: s.nearWater?.pending, dpr: s.dpr }; }))));
};
const atFalls = async () => { const at = await page.evaluate(async () => { const { fallsNear } = await import('/src/atlas/notable.js'), p = NMS._internals.universe.system.planets[0], fall = fallsNear(p, { x: .15436, y: -.62703, z: .76355 }, 1)[0], s = 105 / p.R; return [fall.dir.map((v, i) => v + fall.way[i] * s), fall.way.map((v) => -v)]; }); await land(0, ...at); };
const shoot = async (name, by = () => press('Enter')) => { await by(); await until('a picture', () => { const c = NMS._internals.fieldCamera; return c.phase === 'live' && c.review?.told && c.review.id != null; }); await wait(700); await picture(name); };

const run = {
  // ---- a morning -----------------------------------------------------------------------------------
  async wake() {
    await wake(true); assert.equal(await read('f.forum.name'), '2291'); await morning('0', () => press('Space'), () => press('KeyF')); assert.ok(await stay('s.wants.lamps > 0'), 'the lamp by the bed is on');
    const on = await raise('04-wrist-bed'); assert.equal(on.card.title, '踏勘处'); assert.ok(!on.card.rows.length, 'a name is not written on the wrist');
    await touch('act:shore'); await until('the card', () => !!document.querySelector('.fl-name input')); await wait(900); await picture('05-card'); await page.locator('.fl-name input').click(); await page.keyboard.type('山雀'); await wait(150); assert.equal(await page.evaluate(() => document.querySelector('.fl-name input').value), '山雀'); await picture('06-written'); await press('Enter'); await until('signed', () => NMS._internals.farshore.forum.name === '山雀'); await wait(900); await picture('07-stamped'); await wait(5000); await picture('07-answered'); await press('Escape'); await until('put away', () => !NMS._internals.farshore.isOpen && !NMS.paused);
    if (await page.evaluate(() => NMS.wrist.map.open > 0)) await lower(); await prompt('站起来'); await press('KeyF'); await until('up', () => !NMS._internals.departure.stay.lying); await wait(1500); await picture('10-cabin');
    await down(KEYS, () => press('KeyF'), '11'); assert.equal(await read('i.departure.port.away'), false);
  },
  // ---- in the port ---------------------------------------------------------------------------------
  async port() {
    if (stages[0] === 'port') { await page.goto(`http://127.0.0.1:${port}/assets/`).catch(() => {}); await page.evaluate(() => localStorage.clear()).catch(() => {}); await inPort(''); }
    await atDesk(); await wait(400); await press('KeyF'); await until('the board', () => !!document.querySelector('.fs-list')); await page.evaluate(() => { NMS._internals.farshore.open('work', 'first-wall'); }); await wait(500); await picture('15-board'); await press('KeyF'); assert.deepEqual(await read('f.forum.taken.map(({ id }) => id)'), ['first-wall']); await wait(300);
    await press('KeyQ'); await wait(300); await press('KeyQ'); await wait(300); await picture('16-talk'); await press('Escape'); await until('put away', () => !NMS._internals.farshore.isOpen && !NMS.paused); await wait(900); await picture('17-desk');
    let on = await raise('18-wrist-port'); if (!/A01/.test(on.card.title)) { await lower(); on = await raise('18-wrist-port'); } assert.match(on.card.title, /A01/); assert.ok(on.tiles.includes('shore') && !on.tiles.includes('ship')); await lower();
  },
  // ---- aboard and away ------------------------------------------------------------------------------
  async leave() {
    if (!(await read('f.forum.taken.length'))) { await page.evaluate(() => NMS._internals.farshore.open('work', 'first-wall')); await until('the job', () => !!document.querySelector('.fs-list')); await wait(500); await press('KeyF'); await press('Escape'); await until('put away', () => !NMS._internals.farshore.isOpen && !NMS.paused); }
    assert.deepEqual(await read('f.forum.taken.map(({ id }) => id)'), ['first-wall']);
    await page.evaluate(() => { const d = NMS._internals.departure; d.eye.set(0, -20.3, -130); d.yaw = 0; d.pitch = .02; }); await wait(300);
    if (await page.evaluate(() => NMS._internals.shipView.rampT < .5)) await press('KeyF');
    await page.keyboard.down('Shift'); await page.keyboard.down('w'); await until('aboard', () => NMS.state === 'shipwalk', null, 40000); await page.keyboard.up('Shift'); await wait(700); await page.keyboard.up('w'); await wait(300);
    let on = await raise('10-wrist-cabin'); assert.deepEqual(on.tiles, ['map', 'shore', 'book', 'radio']); await lower();
    await page.keyboard.down('w'); await until('the seat', () => NMS._internals.shipView.interactPrompt(true).includes('坐入驾驶座'), null, 60000); await page.keyboard.up('w'); await press('KeyF'); await until('seated', () => NMS.state === 'landed'); await wait(1600);
    on = await raise('11-wrist-seat'); assert.ok(on.tiles.includes('shore')); await lower();
    await page.keyboard.down('w'); await until('leaving', () => NMS.state === 'takeoff'); await wait(6000); await picture('12-leaving'); await until('in space', () => NMS.state === 'space' && !NMS._internals.departure, null, 150000); await page.keyboard.up('w'); await wait(1500);
    assert.equal(await read('i.worldPlaces.goal?.kind'), 'falls', 'the place that was taken on in port is the one she is pointed at'); await picture('13-away'); on = await raise('14-wrist-flying'); if (!/A01/.test(on.card.title)) { await lower(); on = await raise('14-wrist-flying'); }      // (a letter not yet seen is on top, once)
    assert.match(on.card.title, /A01/); await lower(); assert.equal(await page.evaluate(() => NMS.paused), false);
  },
  // ---- down there --------------------------------------------------------------------------------------
  async ground() {
    if (!(await read('f.forum.taken.length'))) await page.evaluate(() => NMS._internals.farshore.forum.take('first-wall'));
    const before = await read('i.surveyor.survey.standing'); await atFalls(); let on = await raise('20-wrist-ground'); assert.equal(on.tiles.length, 8); await lower();
    await press('KeyP'); await until('the camera', () => NMS._internals.fieldCamera.risen >= 1); await until('it is what was asked for', () => document.querySelector('.fc-job')?.textContent.includes('A01')); await wait(400); await picture('21-asked'); await shoot('22-sent');
    assert.equal(await read('f.forum.state("first-wall")'), 'done'); assert.ok((await read('i.surveyor.survey.standing')) >= before + 40); assert.ok(await read('f.wall.pictures.falls?.data?.length > 1000'), 'it is on its way to the wall'); await press('Escape'); await until('put away', () => !NMS._internals.fieldCamera.up); await wait(2500); await picture('23-news');
    on = await raise('24-wrist-done'); assert.ok(on.card.facts.some(({ value }) => value === '+40')); await touch('act:shore'); await until('Farshore', () => !!document.querySelector('.fs-page')); await wait(500); await picture('25-thanks'); await press('Escape'); await until('on foot', () => !NMS.paused && !NMS._internals.farshore.isOpen);
    if (await page.evaluate(() => NMS.wrist.map.open > 0)) await lower();
    // the letter comes some hours later, and wants half a minute in the grass
    await page.evaluate(() => { const { forum } = NMS._internals.farshore; for (let h = 0; h < 40 && !forum.threads().some(({ id }) => id === 'watch-1'); h++) forum.tick(1); }); await wait(2500);
    assert.ok(await read('f.forum.threads().some(({ id }) => id === "watch-1")'), 'the Third Watch has written'); const letter = await read('f.forum.threads().find(({ id }) => id === "watch-1").title');
    // (what has not been looked at comes up one by one, each time the arm is raised)
    for (let n = 0; ; n++) { on = await raise('24-wrist-letter'); if (on.card.title === letter) break; assert.ok(n < 8, `the wrist never shows ${letter}: ${on.card.title}`); await lower(); } await touch('act:shore'); await until('the letter', () => !!document.querySelector('.fs-errand')); await wait(600); await picture('25-letter'); await press('KeyF'); await wait(300); await press('Escape'); await until('on foot', () => !NMS.paused && !NMS._internals.farshore.isOpen); if (await page.evaluate(() => NMS.wrist.map.open > 0)) await lower();
    assert.ok(await read('f.forum.taken.some(({ id }) => id === "watch-1")'), 'the Third Watch has written');
    await page.evaluate(async () => { const { dir } = NMS._internals.worldPlaces.of(NMS._internals.farshore.g.key()).find(({ kind }) => kind === 'meadow') ?? {}; window.__meadow = dir ? [dir.x, dir.y, dir.z] : null; });
    const meadow = await page.evaluate(() => window.__meadow); if (meadow) { await land(0, meadow, null); await wait(1500); }
    await until('it is noticed', () => document.querySelector('#errand-line').classList.contains('is-on'), null, 30000).catch((e) => { throw new Error(`${e.message} ${meadow}`); }); await picture('26-stay-lacks'); await page.keyboard.down('KeyC'); await wait(3500); await picture('27-stay'); await until('half a minute', () => NMS._internals.farshore.forum.state('watch-1') === 'seen', null, 60000); await wait(800); await picture('28-stay-done'); await page.keyboard.up('KeyC');
    // and somebody asks for something on the way (there has to be something to ask for: some way short of a place that has not been photographed)
    const short = await page.evaluate(() => { const { worldPlaces, walkCtl } = NMS._internals, one = worldPlaces.of(NMS._internals.farshore.g.key()).find(({ kind }) => ['canyon', 'flowers', 'dunes', 'cliff', 'peak', 'basin', 'marsh', 'rainforest'].includes(kind)); if (!one) return null; const { x, y, z } = one.dir, s = 800 / walkCtl.planet.R / Math.hypot(x, z); return [x - z * s, y, z + x * s]; }); if (short) await land(0, short, null);
    await page.evaluate(() => { const f = NMS._internals.farshore; f.queue = []; f.fresh = []; f.forum.leave(); f.quiet = 1e4; });
    // (when there is nothing to ask for, it is asked again in three quarters of a minute: not waited for here)
    await until('somebody asks', () => { const f = NMS._internals.farshore; f.quiet = Math.max(f.quiet, 1e4); return !!f.forum.record.chance; }, null, 40000).catch(async (e) => { throw new Error(`${e.message} ${JSON.stringify(await page.evaluate(() => { const f = NMS._internals.farshore, { g } = f; return { asks: g.asks(), calm: g.calm(), idle: g.idle(), queue: f.queue.map(({ kind }) => kind), around: g.around() ?? null, foot: !!g.foot() }; }))}`); }); await wait(3000); await picture('29-chance'); on = await raise('30-wrist-chance');
    assert.equal(on.card.actions[0].id, 'chance'); assert.ok(on.card.text && on.card.title); console.log('asked:', on.card.title); await touch('act:chance'); assert.ok(await read('f.forum.taken.some(({ id }) => id.startsWith("c:"))')); await wait(300); await picture('31-chance-taken'); await lower();
    await page.evaluate(() => { const f = NMS._internals.farshore, [job] = f.forum.taken.filter(({ id }) => id.startsWith('c:')); f.raced({ key: 'x', course: 'none', place: 9, time: 1, rivals: [], world: '', long: 0 }); f.record.jobs[job.id].order.until = f.record.hours - 1; f.forum.tick(.06); }); assert.ok(!(await read('f.forum.taken.some(({ id }) => id.startsWith("c:"))')), 'its hour is over, and nothing is asked any more');
    await page.evaluate(() => { const f = NMS._internals.farshore; f.forum.take('first-race'); f.raced({ key: '0,0,0/planet-0', course: 'c1', place: 3, time: 142.31, rivals: [{ id: 'snowline', time: 121.4 }, { id: 'bantang', time: 188.02 }, { id: 'yuanlu', time: 139.9 }, { id: 'cat', time: 151.7 }], world: NMS._internals.walkCtl.planet.name, long: 3611 }); f.placed({ key: '0,0,0/planet-0', sport: 'board', order: 'first-race', place: 3 }); });
    assert.equal(await read('f.forum.state("first-race")'), 'done');
  },
  // ---- a name for a place on the moon ----------------------------------------------------------------
  async moon() {
    await page.evaluate(() => NMS._internals.farshore.forum.take('first-name')); const i = await page.evaluate(() => NMS._internals.universe.system.planets.findIndex(({ bodyId }) => bodyId === 'planet-0-moon-0')); assert.ok(i > 0); await land(i, [.3, .2, .93], null);
    await until('landed', () => NMS._internals.farshore.forum.taken.find(({ id }) => id === 'first-name')?.got[0]); await press('KeyP'); await until('the camera', () => NMS._internals.fieldCamera.risen >= 1); await wait(400); await shoot('40-moon'); await press('Escape'); await until('put away', () => !NMS._internals.fieldCamera.up);
    await wait(500); await raise('41-wrist-moon'); await page.evaluate(() => { const m = NMS.wrist.map; m.mode = null; m.chosen = 'self'; m.model = null; }); await wait(400); await touch('act:name'); await until('a name', () => !!document.querySelector('.fs-sheet input')); await wait(500); await picture('42-naming');
    await page.keyboard.type('第一站'); await press('Enter'); await until('done', () => NMS._internals.farshore.forum.state('first-name') === 'done'); await wait(600); await picture('43-named');
  },
  // ---- back in the port -------------------------------------------------------------------------------
  async back() {
    await inPort(''); assert.ok(await read('f.signed'), 'the name is known'); await atDesk(); await wait(1500); await picture('50-wall');
    await stand([-6.2, -188.2, 0], [-9.6, -188.2, 0]); await wait(900); await picture('51-wall-near'); await stand([-9.6, -188.2, 1.1]); await wait(900); await picture('52-times'); await stand([-9.6, -188.2, -1.1]); await wait(900); await picture('53-other-side');
  },
  // ---- the ship, in another coat -----------------------------------------------------------------------
  async paint() {
    await atDesk(); await page.evaluate(() => NMS._internals.surveyor.survey.grant('journey', 130)); await wait(400); await press('KeyF'); await until('the board', () => !!document.querySelector('.fs-list')); await page.evaluate(() => [...document.querySelectorAll('.fs-foot button')].at(-1).click());
    await until('the file', () => NMS._internals.fleet.isOpen); await wait(3500); await picture('60-file'); for (let n = 1; n <= 4; n++) { await press('KeyC'); await wait(900); await picture(`6${n}-coat`); } assert.equal(await read('f.record.look.ship'), 'snowline', 'what has not been come by is only looked at');
    await page.evaluate(() => NMS._internals.fleet.dress(1)); await wait(200); await press('Escape'); await until('shut', () => !NMS._internals.fleet.isOpen); await page.evaluate(() => { const d = NMS._internals.departure; d.eye.set(24, -20.3, -128); d.yaw = -.9; d.pitch = .08; }); await wait(1200); await picture('66-in-the-hall');
  },
  // ---- all of it with a controller ------------------------------------------------------------------------
  async pad() {
    await wake(true); await takePad();
    await morning('70-pad-', () => tap(B.A), () => tap(B.A)); await raise('71-pad-wrist-bed', () => tap(B.VIEW)); await touch('act:shore'); await until('the card', () => !!document.querySelector('.fl-name input')); await wait(900); await picture('72-pad-card');
    // (somebody is thought of for her, and it is signed: no keys at all)
    for (let n = 0; n < 4 && !(await page.evaluate(() => document.querySelector('.fl-name input').value)); n++) { await tap(B.A); if (!(await page.evaluate(() => document.querySelector('.fl-name input')?.value))) await tap(B.RIGHT); } const name = await page.evaluate(() => document.querySelector('.fl-name input').value); assert.ok(name, 'one can be named without a keyboard'); await picture('72-pad-thought');
    for (let n = 0; n < 4 && (await read('f.forum.name')) !== name; n++) { await tap(B.LEFT); await tap(B.A); await wait(300); } assert.ok((await read('f.forum.name')) !== '2291' && await read('!f.forum.chat("survey", { read: false }).says?.names'), 'and it is signed'); await wait(2500); await picture('72-pad-named'); await tap(B.B); await until('put away', () => !NMS._internals.farshore.isOpen && !NMS.paused); if (await page.evaluate(() => NMS.wrist.map.open > 0)) await tap(B.B); await until('down', () => NMS.wrist.map.open <= 0);
    await prompt('站起来'); await tap(B.A); await until('up', () => !NMS._internals.departure.stay.lying); await down(STICK, () => tap(B.A), '73-pad');
    await atDesk(); await wait(400); await tap(B.A); await until('the board', () => !!document.querySelector('.fs-list')); await wait(400); await picture('74-pad-board');
    await tap(B.RIGHT); for (let n = 0; n < 5 && !(await read('f.forum.taken.length')); n++) { await tap(B.A); await wait(250); if (!(await read('f.forum.taken.length'))) await tap(B.DOWN); } assert.ok(await read('f.forum.taken.length'), 'a job can be taken'); await tap(B.LB); await wait(300); await picture('72-pad-tab'); await tap(B.B); await until('put away', () => !NMS._internals.farshore.isOpen && !NMS.paused);
    await raise('73-pad-wrist-port', () => tap(B.VIEW)); await tap(B.B); await until('down', () => NMS.wrist.map.open <= 0);
  },
  // (and what was taken is done: a part of its own, so that it can be walked again by itself)
  async padout() {
    await inPort(''); await takePad(); await page.evaluate(() => NMS._internals.farshore.forum.take('first-wall')); await atFalls(); await raise('74-pad-wrist-ground', () => tap(B.VIEW)); await tap(B.B); await until('down', () => NMS.wrist.map.open <= 0);
    await page.keyboard.press('KeyP'); await until('the camera', () => NMS._internals.fieldCamera.risen >= 1); await wait(300); await shoot('75-pad-sent', () => tap(B.RT)); if (await read('!!i.fieldCamera.review')) await tap(B.RB); /* (the picture first: with one up, the button that lowers the camera keeps it) */ await tap(B.A); await until('put away', () => !NMS._internals.fieldCamera.up); await wait(1500);
    await raise('76-pad-wrist-done', () => tap(B.VIEW)); await tap(B.A); await wait(900); await picture('77-pad-read'); console.log('after A on the wrist', JSON.stringify(await facts()));
  },
};
try {
  if (!['wake', 'port', 'pad', 'padout'].includes(stages[0])) await inPort('');
  const broken = [];      // (one part that fails says so, and the rest are walked all the same)
  for (const name of stages) {
    const t0 = Date.now(), took = () => `${((Date.now() - t0) / 1000).toFixed(0)} s`;
    try { await run[name](); console.log(name, 'done in', took()); } catch (error) { await picture(`failed-${name}`).catch(() => {}); broken.push(name); console.log(name, 'FAILED after', took(), error); await wait(400); if (await page.evaluate(() => NMS.paused || NMS._internals.farshore.isOpen).catch(() => false)) await press('Escape'); await wait(600); }
  }
  assert.deepEqual(broken, []); assert.deepEqual(errors, []); console.log('the journey: all right; pictures in', a.dir);
} catch (error) { await picture('failed'); throw error; } finally { await browser.close(); server.close(); server.closeAllConnections?.(); }
process.exit(0);
