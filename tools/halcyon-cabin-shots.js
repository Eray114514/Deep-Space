// Revisit the same cabin surfaces with the live shipwalk camera and ship lighting.
// SHOTS=port,stbd,aft selects views. SHOT_OUT changes the destination.
// SEAT_SHOTS=1 adds the view back down the steps during the pilot's turn.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { startServer } from './server.js';
import { launchTestBrowser, openTestGame } from './test-renderer.js';

const views = {
  entry: [0,14.95,0,-.17],
  port: [0,12.88,1.10,-.13],
  rack: [-.58,11.31,1.39,-.33],
  bench: [.13,7.38,-1.32,-.35],
  stbd: [1.29,10.48,-1.39,-.06],
  close: [1.81,11.68,-1.21,-.27],
  rail: [-1.52,13.43,1.99,-.21],
  return: [1.32,14.79,-.85,.01],
  stairs: [0,.76,0,-.06],
  ascent: [-.13,-2.19,0,.14],
  landing: [.1,-5.46,Math.PI,-.52],
  jamb: [.11,-5.90,2.38,-.20],
  hab: [0,3.8,.51,-.14],
  bulk: [-.40,-.2,2.38,-.1],
  locker: [.36,5.86,-2.62,-.13],
  aft: [0,9.3,3.14,-.17],
  switch: [-.66,6.65,.47,-.35,1.9],
  dial: [-.89,6.58,.27,-.408,3.6],
  seat: [0,-5.24,0,-.45,1.20],
  belts: [0,-5.62,0,-.75,2.1],
  latch: [.47,-5.63,.19,-.65,3.3],
};
const out = process.env.SHOT_OUT || 'screenshots/tianque-night';
const prefix = process.env.SHOT_PREFIX || 'cabin-';
await mkdir(out, { recursive: true });
const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const errors = [];
  const report = e => { errors.push(String(e)); console.error(String(e).slice(0, 400)); };
  page.on('pageerror', report);
  page.on('console', m => { if (m.type() === 'error') report(m.text() + ' ' + m.location().url); });
  const wait = predicate => page.waitForFunction(predicate, null, { timeout: 30000 });
  const url = new URL('http://127.0.0.1:' + port + '/?quality=ultra&scene=hangar&nohero=1&time=1.5&buildms=22');
  if (process.env.SHIP_ASSETS) url.searchParams.set('shipassets', '/' + process.env.SHIP_ASSETS + '/');
  await openTestGame(page, url.href);
  await wait(() => NMS.state === 'hangar' && NMS._internals.ship.heroLoaded);
  await page.mouse.click(960, 540);
  await wait(() => document.pointerLockElement);
  await page.evaluate(() => {
    const d = NMS._internals.departure;
    d.eye.x = 0;
    d.eye.z = -118;
    d.velocity.setScalar(0);
    d.yaw = 0;
  });
  await page.keyboard.down('w');
  await wait(() => NMS.state === 'shipwalk');
  await page.keyboard.up('w');
  await page.evaluate(() => { NMS.setAdaptiveQualityLocked(); NMS.resetAdaptiveQuality(); });

  for (const name of process.env.SHOTS?.split(',') ?? Object.keys(views)) {
    assert.ok(Object.hasOwn(views, name), 'Unknown cabin shot ' + name);
    const start = await page.evaluate(([x, z, yaw, pitch, zoom = 1]) => {
      const v = NMS._internals.shipView;
      v.walkPos.set(x, 0, z);
      v.walkVelocity.setScalar(0);
      v.walkYaw = yaw;
      v.walkPitch = pitch;
      v.fpZoom = zoom;
      return NMS._pipeline.frameState.sequence;
    }, views[name]);
    await page.waitForFunction(frame => NMS._pipeline.frameState.sequence > frame + 14, start);
    assert.ok(await page.evaluate(() => NMS.state === 'shipwalk' && !!document.pointerLockElement));
    if (name === 'switch' || name === 'dial') {
      assert.equal(await page.evaluate(() => NMS._internals.shipView.nearestInteractable()?.id), 'lights');
    }
    await page.screenshot({path: out + '/' + prefix + name + '.png'});
    if (name === 'dial') {
      await page.keyboard.press('f');
      await wait(() => NMS._internals.ship.int.lightSwitch.rotation.z < -.29);
      await page.screenshot({path: out + '/' + prefix + 'dial-night.png'});
      await page.keyboard.press('f');
      await wait(() => NMS._internals.ship.int.lightSwitch.rotation.z > .29);
      const targets = await page.evaluate(() => {
        const v = NMS._internals.shipView;
        const check = (x, z, yaw, pitch) => {
          v.walkPos.set(x, 0, z);
          v.walkYaw = yaw;
          v.walkPitch = pitch;
          return v.nearestInteractable()?.id ?? null;
        };
        const hits = [
          check(-.55,5.1,2.4,-.4),
          check(-1.18,7.05,.02,-.35),
          check(0,7.4,-1.57,-.4),
          check(-1.25,-1.3,1.57,0),
          check(-1.25,.62,1.57,0),
          check(-.89,6.58,2.5,-.4),
        ];
        return hits;
      });
      assert.deepEqual(targets, [null,'lights','locker-stbd','bunk','berth-curtain','locker-port']);
      await page.keyboard.press('f');
      await wait(() => NMS._internals.ship.lockerOpen?.port);
      await page.keyboard.press('f');
      await wait(() => !NMS._internals.ship.lockerOpen.port);
    }
    console.log(name);
  }
  // Sample the actual turn, dip and backwards view on the way into the seat.
  if (process.env.SEAT_SHOTS) {
    const start = await page.evaluate(() => {
      const v = NMS._internals.shipView;
      v.walkPos.set(0, 0, -5.84);
      v.walkVelocity.setScalar(0);
      v.walkYaw = 0;
      v.walkPitch = -.24;
      v.fpZoom = v.fpZoomTarget = 1;
      const move = v.evalSeatMove;
      v.evalSeatMove = function (...args) {
        this.seatT = this.seatSample;
        return move.apply(this, args);
      };
      v.seatSample = .23;
      return NMS._pipeline.frameState.sequence;
    });
    await page.waitForFunction(f => NMS._pipeline.frameState.sequence > f + 2, start);
    await page.keyboard.press('f');
    await wait(() => NMS._internals.shipView.seatT < 1);
    for (const t of [.23, .32, .44, .54]) {
      const frame = await page.evaluate(t => {
        NMS._internals.shipView.seatSample = t;
        return NMS._pipeline.frameState.sequence;
      }, t);
      await page.waitForFunction(f => NMS._pipeline.frameState.sequence > f + 14, frame);
      await page.screenshot({path: out + '/' + prefix + 'sit-' + t * 100 + '.png'});
      console.log('sit', t);
    }
    await page.evaluate(() => {
      const v = NMS._internals.shipView;
      delete v.evalSeatMove;
      delete v.seatSample;
    });
    await wait(() => NMS.state === 'landed' && NMS._internals.shipView.seatT === 1);
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  server.close();
}
