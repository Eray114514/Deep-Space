// Run a close-range camera and controls check against the live game.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { startServer } from './server.js';
import { launchTestBrowser, openTestGame } from './test-renderer.js';

const out = process.env.SHOT_OUT || 'test-results/tianque/walk';
await mkdir(out, { recursive: true });
const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.setDefaultTimeout(150000);   // (a slow machine draws few frames in that)
  const errors = [];
  const report = e => { errors.push(String(e)); console.error(String(e).slice(0, 400)); };
  page.on('pageerror', report);
  page.on('console', m => { if (m.type() === 'error') report(m.text()); });
  const wait = predicate => page.waitForFunction(predicate);
  const shot = async name => {
    await page.waitForTimeout(700);
    await page.screenshot({path: out + '/' + name + '.png'});
    console.log(name, await page.evaluate(() => {
      const { camera, surfaceGameplay, departure, shipView } = NMS._internals;
      return [NMS.state, surfaceGameplay.fpBodyMode, camera.fov.toFixed(1), shipView.fpZoom.toFixed(2),
        departure.eye.z.toFixed(2), shipView.walkPos.z.toFixed(1), !!document.pointerLockElement];
    }));
  };
  const walk = async (x,z,yaw,pitch) => page.evaluate(([x,z,yaw,pitch]) => {
    const d = NMS._internals.departure;
    d.eye.x = x; d.eye.z = z; d.velocity.setScalar(0);
    d.yaw = yaw; d.pitch = pitch;
  }, [x,z,yaw,pitch]);
  await openTestGame(page, 'http://127.0.0.1:' + port + '/?quality=ultra&scene=hangar&nohero=1&time=1.5&buildms=22');
  await wait(() => NMS.state === 'hangar' && NMS._internals.ship.heroLoaded);
  await page.mouse.click(960,540);
  await wait(() => document.pointerLockElement);
  await shot('stores');
  const fov = await page.evaluate(() => NMS._internals.camera.fov);
  await walk(0,-205,0,-1.34);
  await shot('boots');
  assert.equal(await page.evaluate(() => NMS._internals.surfaceGameplay.fpBodyMode),'hangar');
  await walk(0,-205,0,0);
  await page.mouse.wheel(0,-360);
  await wait(() => NMS._internals.shipView.fpZoom > 1.15);
  await shot('zoom');
  assert.ok(await page.evaluate(() => NMS._internals.camera.fov) < fov-6);
  await page.mouse.click(960,540,{button:'middle'});
  await wait(() => NMS._internals.shipView.fpZoom < 1.01);
  await walk(-5.84,-189.81,-.83,.07);
  await shot('dispatch');
  // the desk has the board first; the ship's file is at the foot of it
  await wait(() => document.querySelector('#interact-prompt').textContent.includes('委托'));
  await page.keyboard.press('f');
  const file = async () => { await wait(() => document.querySelectorAll('.fs-foot button').length > 1); await page.locator('.fs-foot button').last().click(); };
  await wait(() => document.querySelectorAll('.fs-foot button').length > 1 && !document.pointerLockElement);
  await shot('board');
  await file();
  await wait(() => document.querySelector('dialog.fleet')?.open && !document.pointerLockElement);
  await shot('viewer');
  await page.mouse.move(960,540);
  await page.mouse.down();
  await page.mouse.move(1400,654,{steps:10});
  await page.mouse.up();
  await page.mouse.wheel(0,-220);
  await shot('rotated');
  await page.keyboard.down('Escape');
  await page.keyboard.down('Escape');
  await page.keyboard.up('Escape');
  await wait(() => !document.querySelector('dialog.fleet').open && document.pointerLockElement);
  assert.ok(!await page.evaluate(()=>NMS.stats().paused));
  await page.keyboard.press('f');
  await file();
  await wait(() => document.querySelector('dialog.fleet').open && !document.pointerLockElement);
  await page.locator('.fleet [data-close]').click();
  await wait(() => document.pointerLockElement);
  await walk(0,-118,0,-1.33);
  await shot('apron');
  await page.keyboard.down('w');
  await wait(() => NMS.state === 'shipwalk');
  await page.keyboard.up('w');
  await shot('crossing');
  assert.ok(Math.abs(await page.evaluate(() => NMS._internals.camera.fov) - fov) < .3);
  const aboard = (x,z,yaw,pitch) => page.evaluate(([x,z,yaw,pitch]) => {
    const v=NMS._internals.shipView;
    v.walkPos.set(x,0,z);v.walkVelocity.setScalar(0);
    v.walkYaw=yaw;v.walkPitch=pitch;
  },[x,z,yaw,pitch]);
  await aboard(.84,6.83,-.59,.01);
  await shot('lab');
  await aboard(.13,7.38,-1.32,-.35);
  await shot('bench');
  await page.keyboard.press('f');
  await shot('locker');
  assert.ok(await page.evaluate(() => NMS._internals.ship.lockerOpen?.stbd));
  await page.keyboard.press('f');
  await aboard(0,8.4,.51,-.14);
  await shot('port');
  assert.deepEqual(errors,[]);
  console.log('PASS hangar body, zoom, dispatch, controls, boarding and sample locker');
} finally {
  await browser.close();
  server.close();
}
