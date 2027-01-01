// Taking pictures on foot, in the game itself: with the keyboard and then with a controller the lens
// is raised, walked about with, zoomed, fired and put away; a picture goes on the roll and is only
// downloaded when it is asked for; the survey counts it; the album opens from the wrist and from
// the pause menu. Pictures of every step go to test-results/field-camera.
// LIGHTS=6,-20 looks through it once more under a sun so many degrees up; QUALITY=high for the finish.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { startServer } from './server.js';
import { launchTestBrowser, openTestGame, patience } from './test-renderer.js';

const out = 'test-results/field-camera', B = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, VIEW: 8, MENU: 9, LS: 10, RS: 11, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };
await mkdir(out, { recursive: true });
const { server, port } = await startServer(0), browser = await launchTestBrowser(), wait = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, locale: 'zh-CN' }), errors = [], files = [];
  page.on('pageerror', (e) => { errors.push(e.message); console.log('pageerror', String(e.stack).split('\n').slice(0, 4).join(' | ')); });
  page.on('download', (d) => files.push(d.suggestedFilename()));
  await page.addInitScript(() => {
    const pad = { id: 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })) };
    window.__padOn = false; window.__pad = pad; navigator.getGamepads = () => [window.__padOn ? pad : null, null, null, null];
    window.__padSet = (i, on) => { pad.buttons[i] = { pressed: on, touched: on, value: on ? 1 : 0 }; pad.timestamp++; };
    window.__padAxes = (a) => { a.forEach((v, i) => { if (v != null) pad.axes[i] = v; }); pad.timestamp++; };
  });
  await openTestGame(page, `http://127.0.0.1:${port}/?nolock=1&nohero=1&time=0&quality=${process.env.QUALITY ?? 'performance'}`).catch(() => page.waitForFunction(() => window.NMS?.booted, null, { timeout: 180000 }));
  await page.waitForFunction(() => { const g = NMS.startupGates(); return g.systemBuilt && g.loadingCleared && !g.surfaceBootstrapPending; }, null, { timeout: 180000 });

  const camera = () => page.evaluate(() => { const c = NMS._internals.fieldCamera, s = NMS._internals.surveyor; return { wanted: c.wanted, up: c.up, phase: c.phase, lens: c.lens, ev: c.ev, near: c.near, review: c.review && { id: c.review.id, of: c.review.of ?? 0, told: !!c.review.told },
    seen: c.seen.map(({ kind }) => kind), standing: s.survey.standing, context: NMS._internals.pad?.context }; });
  const roll = () => page.evaluate(async () => (await NMS._internals.surveyor.film.list()).map(({ id, things, world, width, height, thumb, size }) => ({ id, things: things.map(({ kind }) => kind), world, width, height, thumb: thumb?.size, size })));
  const until = async (what, fn, arg, ms = 20000) => { try { await page.waitForFunction(fn, arg, { timeout: ms * patience }); } catch { await page.screenshot({ path: `${out}/failed.jpg` }); throw new Error(`waited in vain: ${what}; ${JSON.stringify(await camera())}`); } };
  const raised = () => until('the camera up', () => NMS._internals.fieldCamera.risen >= 1), lowered = () => until('the camera away', () => !NMS._internals.fieldCamera.up);
  const taken = () => until('a picture on the roll', () => { const c = NMS._internals.fieldCamera; return c.phase === 'live' && c.review?.told && c.review.id != null; });
  const picture = (name) => page.screenshot({ path: `${out}/${name}.jpg`, quality: 88, type: 'jpeg' }).catch(() => console.log('no picture', name));
  const here = () => page.evaluate(() => { const p = NMS._internals.walkCtl.posLocal; return [p.x, p.y, p.z]; }), apart = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const press = async (key, ms = 60) => { await page.keyboard.down(key); await wait(ms); await page.keyboard.up(key); await wait(60); };

  // ---- before a waterfall of the home world ------------------------------------------------
  await page.evaluate(async () => {
    await NMS._internals.surveyor.film.list().then((all) => Promise.all(all.map(({ id }) => NMS._internals.surveyor.film.remove(id))));
    NMS.setTimeFrozen(true); const { fallsNear } = await import('/src/atlas/notable.js'), p = NMS._internals.universe.system.planets[0], fall = fallsNear(p, { x: .15436, y: -.62703, z: .76355 }, 1)[0], s = 105 / p.R;
    NMS.landAt(0, fall.dir.map((v, i) => v + fall.way[i] * s), fall.way.map((v) => -v)); NMS.setSunAltitude(0, 38); NMS.shipVisible?.(false);
  });
  await until('on foot', () => NMS.state === 'walk' && (NMS.surfaceWarmupState?.().ready ?? true) && !!NMS._internals.fieldCamera, null, 60000); await wait(600);
  await until('the ground', () => NMS.idle(), null, 60000);

  // ---- with the keyboard ---------------------------------------------------------------------
  const eye = await page.evaluate(() => NMS.camera?.fov ?? NMS._internals.fieldCamera.base); await press('KeyP'); await raised(); await wait(300); assert.ok(Math.abs(await page.evaluate(() => NMS._internals.fieldCamera.fov) - eye) < 1, 'it begins as the eye sees'); let now = await camera(); assert.equal(now.phase, 'live');
  await until('the falls named', () => NMS._internals.fieldCamera.seen.some(({ kind }) => kind === 'falls'));
  const stood = await here(); await press('KeyS', 900); assert.ok(apart(stood, await here()) > .6, 'one walks with the camera up'); assert.ok((await camera()).wanted, 'and it stays up'); await picture('01-raised');
  await page.mouse.move(800, 450); await page.mouse.down(); await page.mouse.up(); await taken(); await wait(700); await picture('02-taken');
  now = await camera(); assert.ok(now.standing > 0, 'it brings standing'); let kept = await roll(); assert.equal(kept.length, 1); assert.ok(kept[0].things.includes('falls') && kept[0].things.includes('rainbow') && kept[0].thumb > 1000 && kept[0].size > kept[0].thumb, JSON.stringify(kept[0]));
  assert.ok(Math.abs(kept[0].width / kept[0].height - 16 / 9) < .02, 'the whole of the screen'); assert.equal(files.length, 0, 'nothing is downloaded by itself');
  await press('KeyX'); assert.equal((await camera()).review, null, 'it can be put away'); assert.equal((await roll()).length, 1, 'and is kept');
  const { lens } = await camera(); await page.mouse.down({ button: 'right' }); await wait(700); assert.ok((await camera()).lens > lens * 2, 'closer while it is held'); await page.mouse.up({ button: 'right' }); await wait(700); assert.ok(Math.abs((await camera()).lens / lens - 1) < .05);
  await press('Equal', 700); now = await camera(); assert.ok(now.lens > lens * 1.6, 'the lens is longer'); await press('KeyQ'); await press('KeyQ'); assert.ok((await camera()).ev < -.5, 'darker'); await picture('03-closer');
  await press('Enter'); await taken(); await wait(1200); assert.equal((await roll()).length, 2); const { standing } = await camera();
  await press('KeyR'); await until('the roll', () => NMS._internals.fieldCamera.review?.of === 2); await press('KeyQ'); await until('the one before', () => NMS._internals.fieldCamera.review?.n === 1); await wait(400); await picture('04-roll');
  await press('KeyF'); await until('a file', () => NMS._internals.fieldCamera.review?.saved); await wait(300); assert.equal(files.length, 1, 'downloaded when asked'); assert.match(files[0], /\.png$/);
  await press('Delete'); assert.equal((await roll()).length, 2, 'deleting is asked for twice'); await press('Delete'); await wait(500); assert.equal((await roll()).length, 1); assert.equal((await camera()).standing, standing, 'what was found stays found');
  await press('KeyR'); await press('KeyV'); await until('the free lens', () => document.body.classList.contains('photo-mode')); await wait(900); await picture('05-free');
  await press('KeyV'); await raised(); assert.equal(await page.evaluate(() => document.body.classList.contains('photo-mode')), false, 'back in the hands');
  await page.keyboard.down('ShiftLeft'); await page.keyboard.down('KeyW'); await wait(700); assert.ok((await camera()).wanted, 'one may run with it'); await page.keyboard.up('KeyW'); await page.keyboard.up('ShiftLeft');
  await press('Escape'); await lowered(); assert.equal(await page.evaluate(() => NMS.paused), false, 'Escape puts it away and does not stop the game');

  // ---- the wrist, and the album from it --------------------------------------------------------
  const wrist = () => page.evaluate(() => { const m = NMS.wrist.map; return { wanted: m.wanted, open: m.open, tiles: m.model?.tiles.map(({ id, note }) => [id, note ?? null]), card: m.model?.card }; });
  await wait(400); await press('Tab'); await until('the wrist', () => NMS.wrist.map.open >= 1);
  await page.evaluate(() => { const m = NMS.wrist.map; m.mode = 'book'; m.model = null; }); await wait(500); await picture('06-wrist'); const book = await wrist();
  assert.equal(book.tiles.length, 8); assert.match(book.tiles.find(([id]) => id === 'book')[1], /\d+ \/ \d+/); assert.ok(book.card.facts.length >= 4, 'the page is read out');
  await page.evaluate(() => { const m = NMS.wrist.map, s = m.scene, at = s.hits.find(({ hit }) => hit === 'act:album').at.clone().sub(s.centre); m.pointer.x = at.dot(s.x); m.pointer.y = at.dot(s.y); m.down(); m.up(); });
  await until('the album', () => !!document.querySelector('#album:not(.hidden) .album-slot')); await wait(700); await picture('07-survey'); assert.equal(await page.evaluate(() => NMS.paused), true);
  await press('KeyQ'); await until('the photographs', () => document.querySelectorAll('.album-photo img[src]').length === 1); await wait(300); await picture('08-photos');
  await press('Enter'); await until('one of them', () => !!document.querySelector('.album-view')); await wait(700); await picture('09-photo'); assert.equal(files.length, 1);
  await press('Escape'); assert.equal(await page.evaluate(() => !!document.querySelector('.album-view') || document.querySelector('#album').classList.contains('hidden')), false, 'back to the page'); await press('Escape');
  await until('on foot again', () => !NMS.paused && document.querySelector('#album').classList.contains('hidden'));

  // ---- with a controller ---------------------------------------------------------------------------
  const tap = async (i, hold = 110) => { await page.evaluate((b) => window.__padSet(b, true), i); await wait(hold); await page.evaluate((b) => window.__padSet(b, false), i); await wait(170); }, axes = (a) => page.evaluate((v) => window.__padAxes(v), a);
  await page.evaluate(() => { window.__padOn = true; }); await wait(300); await axes([0, .9]); await wait(700); await axes([0, 0]); await wait(200);
  await page.keyboard.press('KeyP'); await raised(); await axes([.6, 0]); const from = await here(); await wait(700); await axes([0, 0]); assert.ok(apart(from, await here()) > .4, 'the stick walks'); await picture('10-pad');
  const context = () => page.evaluate(async () => (await import('/src/pad-state.js')).pad.context); assert.equal(await context(), 'camera');
  await tap(B.UP, 600); assert.ok((await camera()).lens > 33, 'the cross zooms'); await tap(B.LEFT); assert.ok((await camera()).ev < 0, 'and darkens');
  await tap(B.RT); await taken(); await wait(500); await picture('11-pad-taken'); assert.equal((await roll()).length, 2);
  await tap(B.X); await until('the roll', () => NMS._internals.fieldCamera.review?.of === 2); await tap(B.LEFT); await until('the one before', () => NMS._internals.fieldCamera.review?.n === 1); await tap(B.X); assert.equal((await camera()).review, null);
  await tap(B.RS); await until('the free lens', () => document.body.classList.contains('photo-mode')); await wait(700); await tap(B.B); await until('out of it', () => !document.body.classList.contains('photo-mode') && !NMS.paused);
  await wait(500); if (!(await camera()).wanted) await page.keyboard.press('KeyP'); await raised(); await tap(B.A); await lowered();
  await tap(B.MENU); await until('the pause menu', () => NMS.paused); await wait(500); await picture('12-pad-pause'); await tap(B.B); await until('on again', () => !NMS.paused);

  for (const deg of (process.env.LIGHTS ?? '').split(',').filter(Boolean)) {
    await page.evaluate((a) => { window.__padOn = false; NMS.setSunAltitude(0, a); }, +deg); await wait(3500); if (!(await camera()).wanted) await page.keyboard.press('KeyP'); await raised(); await wait(900); await picture(`light${deg}`);
  }
  console.log('pictures in', out); assert.deepEqual(errors, []); console.log('field camera tests passed');
} finally { await browser.close(); server.close(); server.closeAllConnections?.(); }
process.exit(0);
