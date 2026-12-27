// Run with node tools/explorerplaytest.js [capture-directory].
// The inspection camera is injected by tools/server.js only. No gameplay key.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { startServer } from './server.js';
import { launchTestBrowser, openTestGame } from './test-renderer.js';
import { movementIntent, PACE } from '../src/locomotion.js';

for (const [keys, stick, expected] of [
  [{ KeyW: true, KeyA: true }, [0, 0], PACE.walk],
  [{ KeyW: true, ShiftRight: true }, [0, 0], PACE.run],
  [{}, [.5, 0], .5 * PACE.walk],
  [{}, [.8, .8], PACE.run],
]) {
  const { forward, side, scale } = movementIntent(keys, { x: stick[0], y: stick[1] });
  assert.ok(Math.abs(Math.hypot(forward, side) * scale - expected) < 1e-6);
}

const out = process.argv[2];
if (out) await mkdir(out, { recursive: true });
const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('console', msg => {
    if (msg.type() === 'error' && !msg.text().includes('Failed to load resource')) errors.push(msg.text());
  });
  const until = predicate => page.waitForFunction(predicate, null, { timeout: 90000 });
  const frames = count => page.evaluate(count => new Promise(resolve => {
    const next = () => --count > 0 ? requestAnimationFrame(next) : resolve();
    requestAnimationFrame(next);
  }), count);
  async function pose(name, view) {
    await page.evaluate(view => NMS.inspectExplorer(view), view);
    await frames(10);
    const result = await page.evaluate(() => {
      const body = NMS._internals.surfaceGameplay.fpBody;
      return {
        full: body.upper.visible && body.upper.layers.mask === body.mesh.layers.mask, visible: body.root.visible && body.loaded,
        finite: body.bones.every(b => b.matrixWorld.elements.every(Number.isFinite)), seated: body.wSeat,
      };
    });
    assert.ok(result.visible && result.finite, name);
    assert.equal(result.full, !!view, name);
    if (out) await page.screenshot({ path: `${out}/${name}.jpg`, quality: 95 });
    return result;
  }

  await openTestGame(page, `http://127.0.0.1:${port}/?nolock=1&nohero=1&buildms=25&quality=performance`);
  if (out) await page.evaluate(() => document.body.classList.add('hide-hud'));
  await page.evaluate(() => NMS.land(0));
  await until(() => NMS.state === 'walk' && NMS._internals.surfaceGameplay.fpBody.loaded);
  await page.evaluate(() => NMS.surfaceWeapon(0));
  await until(() => NMS.surfaceWeaponState().equip === 'ready');
  await pose('gloves', null);
  await pose('carry', { azimuth: 2.2, distance: 1.6, height: 1.12, rise: .08, side: 0 });
  await page.keyboard.press('KeyG');
  await until(() => NMS.surfaceWeaponState().equip === 'holstered');
  await pose('helmet', { azimuth: -2.63, distance: .69, height: 1.56, rise: .04, side: 0 });
  if (out) await pose('carrier', { azimuth: -2.94, distance: .73, height: 1.29, rise: .045, side: 0 });
  await pose('suit', { azimuth: 2.56, distance: 1.94, height: .93, rise: .25, side: 0 });
  await page.keyboard.down('KeyC');
  await until(() => NMS._internals.surfaceGameplay.fpBody.wCrouch > .9);
  await pose('crouch', { azimuth: -2.43, distance: 1.52, height: .64, rise: .18, side: 0 });
  if (out) await pose('flex', { azimuth: 2.14, distance: .86, height: .9, rise: .075, side: 0 });
  await page.keyboard.up('KeyC');
  await until(() => NMS._internals.surfaceGameplay.fpBody.wCrouch < .02);
  await page.evaluate(() => {
    const w = NMS._internals.walkCtl;
    w.pitch = -1.42;
    w.updateQuat();
  });
  await pose('legs', null);
  await page.evaluate(() => {
    NMS.inspectExplorer(null);
    if (!NMS.board()) throw new Error('test landing is not near the ship');
  });
  await until(() => NMS.state === 'shipwalk' && NMS.shipViewState().rampWalkable);
  await page.evaluate(() => {
    const v = NMS._internals.shipView;
    v.walkPos.set(0, 0, v.rampTipLocal().z - 3.4);
    v.walkYaw = Math.PI;
    v.walkPitch = -.16;
  });

  // Record the actual nav position in hull metres, including the first
  // surface frames where the collision resolver still supports the capsule.
  async function cross(key, destination, speed) {
    await page.keyboard.down(key);
    const trace = await page.evaluate(destination => new Promise(resolve => {
      const { ship, shipView, camera, walkCtl, nav, surfaceGameplay, nodePipeline } = NMS._internals;
      const pos = nav.pos.clone(), inv = ship.parkedLocalQuat.clone().invert();
      const samples = [];
      let after = 0, crossedAt;
      const sample = () => {
        // The compositor can call RAF more than once for the same game
        // tick. Measure acceleration in simulation seconds, once per tick.
        const time = shipView.t;
        if (time === samples.at(-1)?.time) return requestAnimationFrame(sample);
        const aboard = NMS.state === 'shipwalk';
        if (NMS.state === destination) {
          after++;
          crossedAt ??= time;
        }
        ship.parkedPlanet.worldPositionToLocal(nav.pos, pos).sub(ship.parkedLocal).applyQuaternion(inv);
        samples.push({
          time, epoch: nodePipeline.frameState.epoch, state: NMS.state, z: pos.z, y: pos.y, fov: camera.fov,
          speed: (aboard ? shipView.walkVelocity : walkCtl.hSpeed).length(),
          phase: surfaceGameplay.fpBody.phase,
        });
        if (samples.length > 500 || (after >= 12 && time - crossedAt >= .3)) resolve(samples);
        else requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    }), destination);
    await page.keyboard.up(key);
    const n = trace.findIndex(s => s.state === destination);
    assert.ok(n > 0, `failed to cross to ${destination}`);
    const a = trace[n - 1], b = trace[n];
    const near = trace.slice(n - 1);
    console.log(`${a.state} -> ${destination}   ${a.speed.toFixed(3)} -> ${b.speed.toFixed(3)} m/s   ${b.fov.toFixed(2)} deg`);
    assert.ok(near.every(s => Math.abs(s.fov - 62) < .15), 'lens stays constant');
    assert.equal(b.epoch, a.epoch, 'crossing the ramp keeps the same camera history');
    assert.ok(Math.abs(b.speed - a.speed) < .21, 'no acceleration impulse');
    assert.ok(Math.abs(near.at(-1).speed - speed) < .05, 'same steady pace');
    assert.ok((1 + b.phase - a.phase) % 1 < .25, 'gait stays in phase');
    for (let i = 1; i < near.length; i++) {
      const dz = Math.abs(near[i].z - near[i - 1].z);
      const dy = Math.abs(near[i].y - near[i - 1].y);
      assert.ok(dz < speed * .101 + .015, 'travel at most once per capped game tick');
      assert.ok(dy < dz * .72 + .055, 'no vertical step off the ramp lip');
    }
    await frames(18);
  }
  for (const speed of [PACE.walk, PACE.run]) {
    if (speed === PACE.run) await page.keyboard.down('ShiftLeft');
    await cross('KeyW', 'walk', speed);
    await cross('KeyS', 'shipwalk', speed);
    await page.keyboard.up('ShiftLeft');
  }
  await page.evaluate(() => NMS.shipViewDebug.teleportNearSeat());
  await frames(4);
  await page.keyboard.press('KeyF');
  await until(() => NMS.state === 'landed' && NMS.shipViewState().seatT >= 1);
  const seat = await pose('pilot', { azimuth: 3.02, distance: .95, side: 0, height: .87, rise: .13 });
  assert.equal(seat.seated, 1);
  await page.keyboard.down('KeyZ');
  await page.evaluate(() => {
    const v = NMS._internals.shipView;
    v.freePitch = -1.1;
    v.freeYaw = -.45;
  });
  await pose('cockpit', null);
  await page.keyboard.up('KeyZ');
  await page.keyboard.press('KeyF');
  await until(() => NMS.state === 'shipwalk' && NMS.shipViewState().seatT >= 1);
  assert.equal((await pose('standing', null)).seated, 0);

  // Lift the parked test fixture to a safe jump altitude. Run off the lip
  // through normal input so the observer and the close-up rig see one exit.
  await page.evaluate(() => {
    const { ship, shipView: v } = NMS._internals;
    ship.parkedLocal.setLength(ship.parkedLocal.length() + 900);
    ship.hoverMode = 'high';
    v.openRamp();
    v.walkPos.set(0, 0, v.def.dims.rampHingeZ - .5);
    v.walkYaw = Math.PI;
  });
  await until(() => NMS.shipViewState().rampWalkable);
  await page.keyboard.down('KeyW');
  await until(() => NMS.state === 'skydive');
  await page.keyboard.up('KeyW');
  await frames(18);
  await pose('freefall-gloves', null);
  await pose('freefall', { azimuth: 1.75, side: 0, distance: 2.1, height: 1.36, rise: .2 });
  await page.keyboard.press('Space');
  await until(() => NMS._internals.skydiveCtl.deployT >= 1);
  await pose('canopy', { azimuth: 2.88, distance: 2.28, height: 1.06, side: 0, rise: .1 });
  await pose('toggles', null);
  assert.ok(await page.evaluate(() => NMS._internals.skydiveCtl.rig.hands.every(h => h.visible)));
  assert.deepEqual(errors, []);
  console.log('PASS: explorer perspectives, ramp, pilot seat, freefall and canopy');
} finally {
  await browser.close();
  server.close();
}
