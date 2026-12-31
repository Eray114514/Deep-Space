// Going from one place on a world to another, in the game itself: the high-speed drive by hand, the
// ship's program and taking the stick back from it, turning aside for something seen on the way,
// getting up from the seat while she flies, sleeping until she is there, and what the wrist has to
// say of the country about. Then once more with a controller. Pictures go to test-results/world-flight-play.
// ONLY=hand,program,sight,sleep,wrist,pad plays some of it.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { startServer } from './server.js';
import { launchTestBrowser, openTestGame } from './test-renderer.js';

const out = 'test-results/world-flight-play', B = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7 };
await mkdir(out, { recursive: true });
const plays = (part) => !process.env.ONLY || process.env.ONLY.split(',').includes(part);
const { server, port } = await startServer(0), browser = await launchTestBrowser(), wait = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, locale: 'zh-CN' }), errors = [];
  page.on('pageerror', (e) => { errors.push(e.message); console.log('pageerror', String(e.stack).split('\n').slice(0, 4).join(' | ')); });
  await page.addInitScript(() => {
    const pad = { id: 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })) };
    window.__padOn = false; navigator.getGamepads = () => [window.__padOn ? pad : null, null, null, null];
    window.__padSet = (i, on) => { pad.buttons[i] = { pressed: on, touched: on, value: on ? 1 : 0 }; pad.timestamp++; };
    window.__padAxes = (a) => { a.forEach((v, i) => { if (v != null) pad.axes[i] = v; }); pad.timestamp++; };
  });
  await openTestGame(page, `http://127.0.0.1:${port}/?nolock=1&nohero=1&time=0&quality=${process.env.QUALITY ?? 'performance'}`).catch(() => page.waitForFunction(() => window.NMS?.booted, null, { timeout: 180000 }));
  await page.waitForFunction(() => { const g = NMS.startupGates(); return g.systemBuilt && g.loadingCleared; }, null, { timeout: 180000 });

  await page.evaluate(() => { window.longFrames = []; let was = performance.now(); const tick = (now) => { if (now - was > 300) longFrames.push({ ms: Math.round(now - was), at: Math.round(now / 1000), speed: Math.round(NMS.worldFlight?.speed ?? 0), high: Math.round(NMS.worldFlight?.clear ?? 0), waiting: NMS.worldFlight?.pending, cruise: !!NMS.worldFlight?.cruise }); was = now; requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
  const flight = () => page.evaluate(() => ({ ...NMS.worldFlight, state: NMS.state, goal: !!NMS._internals.worldPlaces.goal, kind: NMS._internals.worldPlaces.goal?.kind ?? null, hint: document.getElementById('hint')?.textContent ?? '', side: document.querySelector('.hc-r, .hc-side-r')?.textContent ?? '' }));
  const until = async (what, fn, arg, ms = 25000) => { try { await page.waitForFunction(fn, arg, { timeout: ms }); } catch { await picture('failed'); throw new Error(`waited for ${what}: ${JSON.stringify(await flight())}`); } };
  const picture = (name) => page.screenshot({ path: `${out}/${name}.jpg`, quality: 88, type: 'jpeg' }).catch(() => console.log('no picture', name));
  const press = async (key, ms = 70) => { await page.keyboard.down(key); await wait(ms); await page.keyboard.up(key); await wait(80); };
  // At `km` over the ground there, level, and bound for a place so far ahead
  const put = (high, km, depart = false) => page.evaluate(async ([high, km, depart]) => {
    const { nav, universe, spaceCtl, worldPlaces } = NMS._internals, planet = universe.system.planets[0], V = (x, y, z) => nav.pos.clone().set(x, y, z);
    if (!NMS._internals.wfReady) NMS.teleport(0, .01, { horizon: true });
    const up = V(.15436, -.62703, .76355).normalize(), axis = up.clone().cross(V(.3, .5, .4)).normalize(), nose = axis.clone().cross(up).normalize();
    planet.localPositionToWorld(up.clone().multiplyScalar(Math.max(planet.surfaceRadius(up), planet.seaRadius) + high), nav.pos);
    const m = nav.quat.clone().setFromUnitVectors(V(0, 1, 0), up), was = V(0, 0, -1).applyQuaternion(m);
    nav.quat.copy(planet.frameOrientation).multiply(m.premultiply(nav.quat.clone().setFromAxisAngle(up, Math.atan2(was.clone().cross(nose).dot(up), was.dot(nose))))); nav.vel.set(0, 0, 0); spaceCtl.resetDrive();
    worldPlaces.setGoal(null); await new Promise((r) => setTimeout(r, 500));
    return km ? NMS.flyOver(up.clone().applyAxisAngle(axis, km * 1000 / planet.R).toArray(), depart) : true;
  }, [high, km, depart]);

  // ---- by hand -------------------------------------------------------------------------
  let now; if (plays('hand')) {
  await put(9000, 0); await wait(1500); await press('KeyT'); assert.match((await flight()).hint, /没有目的地/, 'with nowhere to go it says where to choose one');
  await press('KeyG'); await until('the drive', () => NMS.worldFlight.cruise && NMS.worldFlight.speed > 900); await picture('01-by-hand');
  const steep = await page.evaluate(() => { const { nav } = NMS._internals; const u = nav.pos.clone().sub(NMS._internals.universe.system.planets[0].posUniv).normalize(); nav.quat.premultiply(nav.quat.clone().setFromAxisAngle(nav.pos.clone().set(1, 0, 0).applyQuaternion(nav.quat), .5)); return !!u; });
  assert.ok(steep); const at = await flight(); await wait(16000); now = await flight(); assert.ok(now.clear > at.clear + 4000 && now.speed > at.speed * 1.25, `the higher, the faster: ${JSON.stringify([at.clear, at.speed, now.clear, now.speed])}`); await picture('02-climbing');
  await press('KeyX'); await until('a stop', () => !NMS.worldFlight.cruise && NMS.worldFlight.speed < 1200);
  }

  // ---- the program, and a hand on the stick ----------------------------------------------
  if (plays('program') || plays('sight')) {
  assert.ok(await put(6000, 420)); await press('KeyT'); await until('the program', () => NMS.worldFlight.program); await wait(1200); assert.match((await flight()).hint, /自动驾驶/); await picture('03-program');
  await press('KeyD'); await until('taken back', () => !NMS.worldFlight.program); assert.match((await flight()).hint, /接手/); await picture('04-taken');
  await press('KeyT'); await until('the program again', () => NMS.worldFlight.program); await until('at speed', () => NMS.worldFlight.speed > 1000 && NMS.worldFlight.cruise);
  await press('KeyT'); await until('taken back by the same key', () => !NMS.worldFlight.program); assert.ok((await flight()).cruise, 'still at speed'); await press('KeyT');

  // ---- something ahead ------------------------------------------------------------------
  await until('something seen', () => { const s = NMS._internals.worldSights; if (!s.sight) s.wait = Math.min(s.wait, .5); return s.sight; }, null, 60000).catch(async (e) => {
    // (over plain country there may be nothing: then one is put there, for the rest of it)
    console.log(e.message); await page.evaluate(() => { const { worldSights, nav, universe } = NMS._internals, p = universe.system.planets[0], v = nav.pos.clone().set(0, 0, -30000).applyQuaternion(nav.quat).add(nav.pos); const dir = p.worldPositionToLocal(v, v.clone()).normalize(); worldSights.sight = { kind: 'falls', figure: 60, dir, left: 26, metres: 30000, radius: p.surfaceRadius(dir) }; });
  });
  await wait(700); await picture('05-seen'); const sight = await page.evaluate(() => NMS._internals.worldSights.sight?.kind); assert.ok(sight);
  assert.ok(await page.evaluate(() => { const m = document.getElementById('sight-marker'); return !m.classList.contains('hidden') && /转去/.test(m.textContent); }), 'it is marked, with its key');
  await press('KeyY'); now = await flight(); assert.ok(now.kind === sight && now.program, 'the program turns aside for it'); assert.ok(await page.evaluate(() => !NMS._internals.worldSights.sight)); await wait(1500); await picture('06-turned');
  }

  // ---- up from the seat, and to bed ---------------------------------------------------------
  if (plays('sleep')) {
  assert.ok(await put(6000, 900, true)); await until('at speed', () => NMS.worldFlight.program && NMS.worldFlight.speed > 1000 && NMS.worldFlight.cruise); await page.evaluate(() => NMS.shipViewDebug.setViewMode('cockpit')); await wait(1200); await picture('07-deck'); await page.evaluate(() => NMS.shipViewDebug.setViewMode('chase')); await wait(300);
  await press('KeyF'); await until('up', () => NMS.state === 'shipwalk' && NMS._internals.shipView.seatT >= 1); const left = (await flight()).left; await wait(4000); now = await flight(); assert.ok(now.program && now.left < left - 3000, 'she flies on by herself'); await picture('08-cabin');
  await page.evaluate(() => { const { shipView } = NMS._internals; shipView.walkPos.x = -1.2; shipView.walkPos.z = -1.36; shipView.walkYaw = Math.PI / 2; }); await wait(700); await picture('09-bunk');
  assert.match(await page.evaluate(() => NMS._internals.shipView.interactPrompt(false)), /睡到目的地/); const hours = await page.evaluate(() => NMS.time().hours);
  await press('KeyF'); await until('awake over the place', () => !NMS.worldFlight.program && !NMS._internals.worldPlaces.goal && NMS.worldFlight.clear < 1500, null, 30000);
  await until('eyes open', () => /一觉醒来/.test(document.getElementById('hint')?.textContent ?? ''), null, 20000); await wait(2600); now = await flight(); assert.ok(now.state === 'shipwalk' && now.speed < 30, 'she hangs there'); await picture('10-awake'); if (hours != null) console.log('hours', hours, await page.evaluate(() => NMS.time().hours));
  await page.evaluate(() => { const { shipView } = NMS._internals; shipView.walkPos.x = 0; shipView.walkPos.z = -6.4; shipView.walkYaw = 0; }); await wait(500); await press('KeyF'); await until('seated', () => NMS.state === 'space' && NMS._internals.shipView.seatT >= 1); await wait(700); await picture('11-seated');
  }

  // ---- what there is about, on the wrist ----------------------------------------------------
  if (plays('wrist')) {
  await page.evaluate(() => { NMS.landAt(0, [.15436, -.62703, .76355], [.3, .5, .4]); NMS.setSunAltitude(0, 34); }); await until('on foot', () => NMS.state === 'walk' && (NMS.surfaceWarmupState?.().ready ?? true), null, 60000);
  await until('the country about', () => { const { worldPlaces: { near }, walkCtl } = NMS._internals; return near?.marks.length >= 3 && walkCtl.grounded && walkCtl.posLocal.clone().normalize().distanceTo(near.at) < .001; }, null, 60000); await wait(600);
  const near = await page.evaluate(() => { const { worldPlaces: p } = NMS._internals; return p.of(p.near.key).filter((m) => m.sort === 'near').map(({ kind, figure }) => kind + (figure ? ' ' + figure : '')); }); console.log('near here:', near.join(', '));
  await press('Tab'); await until('the wrist', () => NMS.wrist.map.open >= 1).catch(async (e) => { console.log(await page.evaluate(() => { const m = NMS.wrist.map; return JSON.stringify({ wanted: m.wanted, open: m.open, planet: !!m.game.planet(), arm: m.game.arm()?.amount ?? null, stopped: NMS.wrist.g.wrist.stopped(), focus: document.hasFocus(), lock: !!document.pointerLockElement }); })); throw e; }); await wait(3200); await picture('12-wrist'); await press('Tab'); await wait(900); await page.evaluate(() => NMS.teleport(0, .01, { horizon: true })); await until('in the air', () => NMS.state === 'space', null, 30000);
  }

  // ---- with a controller: the wheel has the program, a stick takes it back --------------------
  if (plays('pad')) {
  assert.ok(await put(6000, 300)); await page.evaluate(() => { window.__padOn = true; NMS.shipViewDebug.setViewMode('chase'); }); await wait(400); await page.evaluate(() => __padAxes([0, .01, 0, 0])); await wait(400);
  await page.evaluate(() => { __padSet(4, true); }); await wait(500);
  const slots = await page.evaluate(() => [...document.querySelectorAll('.pad-wheel-label')].map((n) => n.textContent.trim())); await picture('13-wheel'); assert.ok(slots.some((s) => s.includes('自动驾驶')) && slots.some((s) => s.includes('转去')), 'both are on the wheel: ' + slots.join('|'));
  const turn = await page.evaluate(() => { const n = document.querySelectorAll('.pad-wheel-label'), i = [...n].findIndex((s) => s.textContent.includes('自动驾驶')); return [i, n.length]; });
  const a = turn[0] / turn[1] * 2 * Math.PI; await page.evaluate(([x, y]) => __padAxes([null, null, x, y]), [Math.sin(a), -Math.cos(a)]); await wait(300); await page.evaluate(() => __padSet(4, false)); await wait(200); await page.evaluate(() => __padAxes([0, 0, 0, 0]));
  await until('the program, from the wheel', () => NMS.worldFlight.program); await wait(1500);
  const looked = await page.evaluate(() => { __padAxes([0, 0, .8, 0]); return NMS._internals.shipView.freeYaw; }); await wait(500); assert.ok(Math.abs(await page.evaluate(() => NMS._internals.shipView.freeYaw) - looked) > .05, 'the right stick looks about'); assert.ok((await flight()).program, 'and takes nothing back'); await picture('14-look');
  await page.evaluate(() => __padAxes([0, 0, 0, 0])); await wait(200); await page.evaluate(() => __padAxes([0, -.9, 0, 0])); await until('a stick takes it back', () => !NMS.worldFlight.program); await page.evaluate(() => __padAxes([0, 0, 0, 0]));
  }
  console.log('frames over 300 ms', JSON.stringify(await page.evaluate(() => longFrames))); assert.deepEqual(errors, []); console.log('world flight in the game ok');
} finally {
  await browser.close(); server.close(); server.closeAllConnections?.();
}
