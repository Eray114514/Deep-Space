// The drives as a player meets them: from the open ramp while she hovers, at
// the end of a landing, and through a take-off from outside.
//
//   node tools/exhaust-live.js [--parts hover,start,stop] [--sun 38,4] [--out dir]
import { mkdir } from 'node:fs/promises';
import { startServer } from './server.js';
import { launchTestBrowser, openTestGame } from './test-renderer.js';

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const OUT = option('out', 'test-results/exhaust/live');
const parts = option('parts', 'hover,start,stop').split(','), suns = option('sun', '38,4').split(',').map(Number);
await mkdir(OUT, { recursive: true });
const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
page.on('pageerror', (e) => console.error('PAGEERROR:', String(e).split('\n')[0]));
page.on('console', (m) => { if (m.type() === 'error') console.error('CONSOLE:', m.text().slice(0, 400)); });
await openTestGame(page, `http://127.0.0.1:${port}/?nolock=1&nohero=1&weather=clear&buildms=25`);
await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
const until = (f, arg, timeout = 60000) => page.waitForFunction(f, arg, { timeout });
const shot = async (name) => { await page.screenshot({ path: `${OUT}/${name}.jpg`, quality: 92, type: 'jpeg' }); console.log('✓', name); };
const part = async (name, run) => { try { await run(); } catch (e) { console.error('FAILED', name, String(e.message).split('\n')[0], await page.evaluate(() => JSON.stringify([NMS.state, NMS.shipViewState()])).catch(() => '')); process.exitCode = 1; } };
// A key pressed before the seat is reached goes unheard, and a slow machine is slow to reach it.
const press = async (key, done, wait = 12000) => { for (let k = 0; k < 4; k++) { await page.keyboard.press(key); try { return await until(done, undefined, wait); } catch { /* again */ } } throw new Error(`${key} went unheard`); };
// What is drawn with a program still being compiled is left out of the picture.
const settled = async () => {
  const left = () => page.evaluate(async () => (await import('/src/webgpu/shader-lease.js')).programsComing.count);
  let quiet = 0, first = await left();
  for (let k = 0; k < 360 && quiet < 4; k++) { await page.waitForTimeout(500); quiet = await left() ? 0 : quiet + 1; }
  console.log(`programs to come: ${first}, then ${await left()}`);
};
const drives = () => page.evaluate(() => { const c = NMS._internals.ship.ext.exhaust.cells; return `flow ${c.mean.toFixed(2)} metal ${c.metal.toFixed(2)}`; });
// The eye in ship space, whatever the game's own camera does.
await page.evaluate(() => {
  const { ship, camera } = NMS._internals, T = NMS._THREE;
  const before = camera.updateMatrixWorld.bind(camera);
  window.__eye = null;
  camera.updateMatrixWorld = (...a) => {
    const e = window.__eye;
    if (e) {
      const m = new T.Matrix4().lookAt(new T.Vector3(...e.eye), new T.Vector3(...e.aim), new T.Vector3(0, 1, 0));
      camera.position.copy(ship.group.position).add(new T.Vector3(...e.eye).applyQuaternion(ship.group.quaternion));
      camera.quaternion.copy(ship.group.quaternion).multiply(new T.Quaternion().setFromRotationMatrix(m));
    }
    before(...a);
  };
});

const hover = (sun) => part(`hover ${sun}`, async () => {
  // (the sun is set on foot, which would end a hover: first the light, then up into the air over the same place)
  await page.evaluate((s) => { window.__eye = null; NMS.setWeatherFixture(0, 'cumulus'); NMS.setSunAltitude(0, s); }, sun);
  // (and some frames between: a ship in flight is carried along by as much as her planet has moved since the last one,
  // and to set the sun is to move the planet)
  await page.waitForTimeout(1500);
  await page.evaluate(() => {
    // (measured from the ground there: a hill may stand higher than the hover would)
    const p = NMS._internals.universe.system.planets[0], at = NMS._internals.walkCtl.posLocal.clone().normalize();
    NMS.teleport(0, (p.surfaceRadius(at) + 600 - p.R) / p.R, { dir: at.toArray(), horizon: true, pitch: 0 });
  });
  await page.waitForTimeout(1000);
  console.log('metres up:', await page.evaluate(() => Math.round(NMS.alt())));
  await until(() => Math.abs(NMS.alt() - 600) < 60);
  await page.waitForTimeout(1500);
  await press('Shift+KeyL', () => NMS._internals.ship.hoverMode === 'high');
  await until(() => NMS.state === 'landed');
  await settled();
  // from outside and above
  await page.evaluate(() => { NMS.shipViewDebug.setViewMode('chase'); window.__eye = { eye: [34, 20, 30], aim: [0, -2, 2] }; });
  await page.waitForTimeout(800);
  await shot(`hover-${sun}-lift`);
  await page.evaluate(() => { window.__eye = null; NMS.shipViewDebug.setViewMode('cockpit'); });
  await until(() => NMS.shipViewState().seatT >= 1);
  await press('KeyF', () => NMS.state === 'shipwalk');
  await until(() => NMS.shipViewState().seatT >= 1);
  await page.evaluate(() => { NMS.shipViewDebug.teleportNearRamp(); NMS.shipViewDebug.toggleRamp(); });
  await until(() => NMS.shipViewState().rampWalkable);
  await page.waitForTimeout(1500);
  for (const [name, back, yaw, pitch, x] of [['right', 3.2, 1.1, -.02, .9], ['close', 2.2, 1.45, .02, 1.2], ['edge', .9, 1.2, -.05, 1.3]]) {
    await page.evaluate(([back, yaw, pitch, x]) => {
      const v = NMS._internals.shipView;
      v.walkPos.set(-x, 0, v.rampTipLocal().z - back); v.walkYaw = Math.PI - yaw; v.walkPitch = pitch;
    }, [back, yaw, pitch, x]);
    await page.waitForTimeout(700);
    await shot(`hover-${sun}-${name}`);
  }
  console.log(await drives(), await page.evaluate(() => JSON.stringify([NMS.state, NMS._internals.shipView.walkPos, NMS._internals.ship.airDensity])));
});
const SIDE = { eye: [15.5, 2.4, 25.5], aim: [5.5, 1.0, 18] };
const NEAR = { eye: [9.6, 2.5, 22.8], aim: [6.0, 1.1, 18.6] };   // inside whatever wood she stands in
const LOW = { eye: [17, .4, 13], aim: [0, -1.6, 1] };            // the jets that lift her, and the ground they light
if (parts.includes('start') || parts.includes('stop')) await part('start', async () => {
  await page.evaluate((s) => { NMS.setSunAltitude(0, s); NMS.land(0, 0, 'meadow'); }, suns.at(-1));
  await until(() => NMS.state === 'walk');
  await page.evaluate(() => { if (!NMS.board()) throw new Error('not near the ship'); });
  await until(() => NMS.state === 'shipwalk');
  await page.waitForTimeout(3000);
  await page.evaluate(() => NMS.shipViewDebug.teleportNearSeat());
  await page.waitForTimeout(300);
  await press('KeyF', () => NMS.state === 'landed');
  await page.waitForTimeout(1200);
  await page.evaluate((e) => { NMS.shipViewDebug.setViewMode('chase'); window.__eye = e; }, NEAR);
  await page.waitForTimeout(1500);
  await settled();
  await shot('start-0');
  await page.keyboard.press('Space');
  for (let i = 1; i <= 9; i++) { await page.waitForTimeout(110); await shot(`start-${i}`); console.log(await drives()); }
  await page.evaluate((e) => { window.__eye = e; }, LOW);
  for (let i = 1; i <= 4; i++) { await page.waitForTimeout(150); await shot(`lift-${i}`); }
});
if (parts.includes('stop')) await part('stop', async () => {
  await until(() => NMS.state === 'space');
  await page.evaluate((e) => { window.__eye = e; }, SIDE);
  await page.waitForTimeout(1500);
  await page.keyboard.down('KeyW'); await page.waitForTimeout(2500); await shot('stop-burn'); await page.keyboard.up('KeyW');
  for (let i = 1; i <= 4; i++) { await shot(`stop-ease-${i}`); await page.waitForTimeout(60); }
  await page.evaluate(() => { const { nav } = NMS._internals; nav.vel.set(0, 0, 0); NMS.land(0, 0, 'meadow'); });
});
if (parts.includes('hover')) for (const sun of suns) await hover(sun);
await browser.close();
server.close();
