// Posed captures of the HALCYON VII drive exhaust in the real renderer: every
// drive state, in vacuum and in air, from the angles a player actually sees.
//
//   node tools/exhaust-shots.js [--env vacuum,air] [--state idle,cruise,boost,warp]
//                               [--view game,chase,side,...] [--ignite] [--out dir]
//   TEST_RENDERER=webgl node tools/exhaust-shots.js --out test-results/exhaust/webgl
//   --set uDecay.z=0,uShock.w=1.2   pin uniform components after the rig update (tuning aid)
//
// Without TEST_RENDERER this uses the hardware WebGPU browser when there is one.
import { mkdir } from 'node:fs/promises';
import { startServer } from './server.js';
import { CHASE_MOUNT_Y, CHASE_MOUNT_Z } from '../src/halcyon/ship/ships/halcyon.js';
import { EXHAUST_SHAPE } from '../src/halcyon/ship/exhaust-shape.js';
import { launchTestBrowser, openTestGame } from './test-renderer.js';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const OUT = option('out', 'test-results/exhaust/shots');
await mkdir(OUT, { recursive: true });

// name: [yaw, pitch, roll, distance, right, up], ship pose relative to the camera
// (as tools/ship-shots.js), or { eye, aim } in ship space, metres.
const VIEWS = {
  game: [0, 0, 0, CHASE_MOUNT_Z, 0, -CHASE_MOUNT_Y],
  chase: [0, 14, 0, 42, 0, -3],
  rear34: [-34, 22, 0, 36, 0, -1],
  side: [-90, 4, 0, 46, 16, 0],
  low: [-18, 3, 0, 34, -2, 1.5],           // nearly in the plane of the sheets
  top: [-90, 78, 0, 52, 14, 0],
  front34: [-150, 14, 0, 44, 0, -1],
  nozzle: { eye: [11.5, 2.6, 24.5], aim: EXHAUST_SHAPE.origin },
  throat: { eye: [6.9, 1.5, 31], aim: EXHAUST_SHAPE.origin },
  wake: { eye: [16, 4.5, 34], aim: [6.45, 0.6, 27] },
  // as near as the camera can be brought, and what is seen on foot from the open ramp
  lip: { eye: [8.6, 2.5, 21.2], aim: [6.45, 1.24, 18.3] },
  mouth: { eye: [5.9, 1.9, 22.4], aim: EXHAUST_SHAPE.origin },
  ramp: { eye: [1.1, .9, 18.5], aim: [6.6, 1.2, 19.6] },
  past: { eye: [1.6, .6, 20], aim: [7.5, 1.1, 25] },
};
// what Ship.updateEngineFx reads: the throttle, warp and boost
const STATES = {
  idle: { throttle: 0, warp: 0, boost: 0 },
  cruise: { throttle: 1, warp: 0, boost: 0 },
  boost: { throttle: 1, warp: 0, boost: 1 },
  warp: { throttle: 1, warp: 1, boost: 1 },
};
const ENVS = {
  vacuum: { air: 0, place: () => NMS.teleport(0, 0.13, { horizon: true, pitch: -0.27 }) },
  air: { air: 0.8, place: () => NMS.teleport(0, 0.0007, { horizon: true, pitch: -0.06 }) },
};
const list = (name, all) => option(name, Object.keys(all).join(',')).split(',').filter((k) => all[k]);
const envs = list('env', ENVS);
const states = list('state', STATES);
const views = option('view', 'game,chase,rear34,side,nozzle').split(',').filter((k) => VIEWS[k]);

const pins = option('set', '').split(',').filter(Boolean).map((entry) => {
  const [path, value] = entry.split('=');
  const [uniform, component] = path.split('.');
  return { uniform, component, value: Number(value) };
});

const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
page.on('pageerror', (e) => console.error('PAGEERROR:', String(e).split('\n')[0]));
page.on('console', (m) => {
  if (m.type() === 'error') console.error('CONSOLE:', m.text().slice(0, 400));
});
await openTestGame(page, `http://127.0.0.1:${port}/?nolock=1&nohero=1&farflora=0&buildms=25&time=0&freeze=1`);
await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
await page.evaluate((pins) => {
  const { ship } = NMS._internals;
  window.__exhaust = { pose: null, state: null, air: 0 };
  const update = ship.update.bind(ship);
  ship.update = (dt, nav, ...rest) => {
    update(dt, nav, ...rest);
    const pose = window.__exhaust.pose;
    if (!pose) return;
    const q = nav.quat;
    const Q = q.constructor, V = ship.group.position.constructor;
    if (pose.eye) {
      const eye = new V(...pose.eye), aim = new V(...pose.aim);
      const localCamera = new NMS._THREE.Matrix4().lookAt(eye, aim, new V(0, 1, 0));
      const orient = new Q().setFromRotationMatrix(localCamera).invert();
      ship.group.quaternion.copy(q).multiply(orient);
      ship.group.position.copy(eye).negate().applyQuaternion(ship.group.quaternion);
      return;
    }
    const rad = Math.PI / 180;
    const rel = new Q().setFromAxisAngle(new V(1, 0, 0), pose[1] * rad)
      .multiply(new Q().setFromAxisAngle(new V(0, 1, 0), pose[0] * rad))
      .multiply(new Q().setFromAxisAngle(new V(0, 0, 1), pose[2] * rad));
    ship.group.quaternion.copy(q).multiply(rel);
    ship.group.position.set(pose[4], pose[5], -pose[3]).applyQuaternion(q);
  };
  const engineFx = ship.updateEngineFx.bind(ship);
  ship.updateEngineFx = (dt, warp, boost) => {
    const forced = window.__exhaust.state;
    if (!forced) return engineFx(dt, warp, boost);
    ship.airDensity = window.__exhaust.air;
    ship.lookYaw = ship.lookPitch = ship.turnLagYaw = ship.turnLagPitch = 0;
    ship.ext.jets.forward = forced.throttle;
    engineFx(dt, forced.warp, forced.boost);
    const uniforms = ship.ext.exhaust.material.uniforms;
    for (const pin of pins) uniforms[pin.uniform].value[pin.component] = pin.value;
  };
}, pins);

const shot = async (name) => {
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log('✓', name);
};
for (const env of envs) {
  await page.evaluate(`(${ENVS[env].place})()`);
  await page.evaluate((air) => { window.__exhaust.air = air; }, ENVS[env].air);
  await page.waitForTimeout(env === 'air' ? 9000 : 1500);
  for (const state of states) {
    await page.evaluate((s) => { window.__exhaust.state = s; }, STATES[state]);
    await page.waitForTimeout(1800);
    console.log(env, state, 'exposure', await page.evaluate(() => +NMS._renderer.toneMappingExposure.toFixed(3)));
    for (const view of views) {
      await page.evaluate((pose) => { window.__exhaust.pose = pose; }, VIEWS[view]);
      await page.waitForTimeout(900);
      await shot(`${env}-${state}-${view}`);
    }
  }
  if (args.includes('--ignite')) {
    // punch from cruise to boost and catch the pressure front on its way out
    await page.evaluate((pose) => { window.__exhaust.pose = pose; }, VIEWS.rear34);
    await page.evaluate((s) => { window.__exhaust.state = s; }, STATES.cruise);
    await page.waitForTimeout(2200);
    await page.evaluate((s) => { window.__exhaust.state = s; }, STATES.boost);
    for (const ms of [90, 220, 420]) {
      await page.waitForTimeout(ms === 90 ? 90 : ms === 220 ? 110 : 180);
      await shot(`${env}-ignite-${ms}ms`);
    }
  }
}
const report = await page.evaluate(() => {
  const { ship } = NMS._internals;
  const rig = ship.ext.exhaust;
  return { backend: NMS.stats().rendererBackend, exposure: NMS._renderer.toneMappingExposure, power: ship.enginePower,
    look: rig.look, light: rig.lights[0].intensity };
});
console.log(JSON.stringify(report));
await browser.close();
server.close();
