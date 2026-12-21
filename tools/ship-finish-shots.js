// Fixed in-game views for inspecting the canopy and metre-scale material response.
import { mkdir } from 'node:fs/promises';
import { strict as assert } from 'node:assert';
import { launchTestBrowser, openTestGame } from './test-renderer.js';
import { startServer } from './server.js';

const out = process.argv[2] || 'test-results/ship-finish';
const only = new Set(process.argv.slice(3));
const want = name => !only.size || only.has(name);
await mkdir(out, { recursive: true });
const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
const page = await browser.newPage({ viewport: { width: 1680, height: 1050 } });
page.setDefaultTimeout(60000);
const errors = [];
page.on('pageerror', e => { errors.push(String(e)); console.error(e); });
page.on('console', m => {
  if (m.type() === 'error') { errors.push(m.text()); console.error(m.text().slice(0, 900)); }
});
const wait = fn => page.waitForFunction(fn, null, { timeout: 150000 });
async function settle() {
  // GPU pacing can skip the world draw for many consecutive RAF callbacks.
  const seq = await page.evaluate(() => NMS._pipeline.frameState.sequence);
  await page.waitForFunction(f => NMS._pipeline.frameState.sequence >= f + 16, seq, { timeout: 120000 });
}
async function shot(name) {
  if (!want(name)) return;
  await settle();
  await page.screenshot({ path: out + '/' + name + '.png' });
  console.log(name);
}
async function look(name, yaw, pitch, zoom = 1) {
  if (!want(name)) return;
  await page.evaluate(([y, p, z]) => {
    const sv = NMS._internals.shipView;
    sv.freeLookLocked = true;
    sv.freeYaw = y;
    sv.freePitch = p;
    sv.chaseZoom = z;
  }, [yaw, pitch, zoom]);
  await shot(name);
}
try {
  const url = new URL(`http://127.0.0.1:${port}/?nohero=1&nolock=1&farflora=0&buildms=25&quality=ultra`);
  if (process.env.SHIP_ASSETS) url.searchParams.set('shipassets', '/' + process.env.SHIP_ASSETS.replace(/\/?$/, '/'));
  try {
    await openTestGame(page, url.href);
  } catch (e) {
    if (e.name !== 'TimeoutError' || !e.message.includes('waitForFunction') || errors.length) throw e;
    // Ultra quality can take longer to warm up on a cold driver cache.
    await wait(() => window.NMS?.booted);
    const backend = await page.evaluate(() => NMS.stats().rendererBackend);
    console.log('Game booted on', backend);
    if (process.env.TEST_RENDERER === 'webgpu') assert.equal(backend, 'webgpu');
    if (process.env.TEST_RENDERER === 'webgl') assert.equal(backend, 'webgl2');
  }
  if (want('chase') || want('flight')) {
    await page.setViewportSize({ width: 2560, height: 1358 });
    await page.evaluate(() => {
      NMS.setAdaptiveQualityLocked();
      NMS.resetAdaptiveQuality();
      NMS.teleport(0, 235300 / NMS._planet(0).R);
    });
    await wait(() => NMS._internals.ship.radiatorOpen > .99);
    for (const name of ['chase', 'flight']) {
      if (!want(name)) continue;
      if (name === 'flight') {
        await page.evaluate(() => {
          const { nav } = NMS._internals;
          nav.vel.set(0, 0, -803).applyQuaternion(nav.quat);
        });
      }
      await shot(name);
      const prefix = name === 'chase' ? 'vent-' : 'moving-';
      for (let i = 0; i < 6; i++) {
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
        await page.screenshot({ path: out + '/' + prefix + i + '.png',
          clip: { x: 1180, y: 795, width: 200, height: 160 } });
      }
    }
    await page.setViewportSize({ width: 1680, height: 1050 });
  }
  await page.evaluate(() => {
    NMS.setAdaptiveQualityLocked();
    NMS.resetAdaptiveQuality();
    NMS.teleport(0, .13, { horizon: true, pitch: -.64 });
  });
  await wait(() => NMS._internals.ship.radiatorOpen > .99);
  if (want('survey')) {
    const sheet = await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
    await look('survey', .93, .93, 1.12);
    await sheet.evaluate(style => style.remove());
  }
  await look('ventral', -2.54, 1.10, .82);
  await look('underwing', .69, .76, .74);
  await look('belly', .04, 1.48, .85);
  await look('hull', -.42, -.42, .78);
  await look('dorsal', .11, -.23, .79);
  await look('stern', -.19, -.04, .56);
  await look('wing', -.84, -.36, .65);
  await page.evaluate(() => {
    const sv = NMS._internals.shipView;
    sv.freeLookLocked = false;
    sv.freeYaw = sv.freePitch = 0;
    sv.chaseZoom = 1;
  });
  // Inspection views only. As in ship-shots-isobath, move the model relative
  // to the chase camera without changing the game's surface or lighting code.
  if (want('cooler') || want('rail')) {
    const hideHud = await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
    await page.evaluate(() => {
      const { ship, camera } = NMS._internals;
      const { group } = ship;
      const original = ship.update;
      const offset = group.position.clone();
      const rotation = group.quaternion.clone();
      window.inspectHull = (eye, target) => {
        offset.fromArray(eye);
        const view = group.matrix.clone().lookAt(offset, offset.clone().fromArray(target), group.up);
        rotation.setFromRotationMatrix(view).invert();
        ship.update = function (...args) {
          original.apply(this, args);
          group.quaternion.copy(camera.quaternion).multiply(rotation);
          group.position.copy(offset).applyQuaternion(group.quaternion).negate().add(camera.position);
          group.updateMatrixWorld(true);
        };
      };
      window.releaseHull = () => { ship.update = original; };
    });
    await page.evaluate(() => window.inspectHull([1.54, 6.12, 14.56], [0, 3.35, 11.35]));
    await shot('cooler');
    await page.evaluate(() => window.inspectHull([5.75, 4.18, 14.44], [4.23, 2.45, 12.35]));
    await shot('rail');
    await page.evaluate(() => window.releaseHull());
    await hideHud.evaluate(sheet => sheet.remove());
  }
  await page.keyboard.press('KeyV');
  await wait(() => NMS.shipViewState().viewMode === 'cockpit' && NMS.shipViewState().viewBlend >= .999);
  if (want('orbit')) await shot('orbit');
  else await settle();
  const state = await page.evaluate(() => {
    const { ship } = NMS._internals;
    const pane = ship.int.cockpit.glass;
    const u = pane.material.uniforms;
    pane.geometry.computeBoundingBox();
    const range = (mesh, coord) => {
      const uv = mesh.geometry.attributes.uv;
      let min = Infinity, max = -Infinity;
      for (let i = 0; i < uv.count; i++) {
        const v = uv.getComponent(i, coord);
        min = Math.min(min, v);
        max = Math.max(max, v);
      }
      return [min, max];
    };
    let folds, cooler;
    ship.ext.hull.traverse(m => {
      if (m.material?.name !== 'spine-cooler') return;
      folds = range(m, 1);
      const { map, normalMap } = m.material;
      cooler = {
        triangles: m.geometry.index.count / 3,
        filtered: [map, normalMap].every(t => t?.image?.width && t.generateMipmaps && t.anisotropy > 1),
      };
    });
    return { eye: u.uEye.value.toArray(), sun: u.uSun.value.toArray(), face: u.uCorner.value.toArray(),
      bounds: pane.geometry.boundingBox, vertices: pane.geometry.attributes.position.count,
      seal: range(pane, 0), folds, cooler };
  });
  console.log('glass', JSON.stringify(state));
  assert.ok(Math.abs(state.eye[1] - 2.54) < .02, 'Pilot eye height');
  assert.ok(state.seal[0] < .05 && state.seal[1] > .8, 'Canopy clearance in metres');
  assert.ok(state.folds?.[0] < .01 && state.folds[1] > .99, 'Spine cooler UV coverage');
  assert.ok(state.cooler.triangles > 500 && state.cooler.filtered, 'Cooler relief and filtered surface maps');
  await look('shoulder', -.87, .04);
  await look('beam', 1.41, -.08);
  await look('stars', 0, .46);
  await look('panel', -.28, -.56);
  await page.evaluate(() => {
    const sv = NMS._internals.shipView;
    sv.freeLookLocked = false;
    sv.freeYaw = sv.freePitch = 0;
  });
  if (want('day')) {
    await page.evaluate(() => {
      NMS.teleport(0, .13, { horizon: true, pitch: -1.32 });
    });
    await shot('day');
    await page.evaluate(() => NMS.teleport(0, .13, { horizon: true, pitch: -.64 }));
  }
  if (want('sun')) {
    await page.evaluate(() => {
      const p = NMS._planet(0);
      NMS.teleport(0, .13, { dir: [0, 0, 1], horizon: true });
      NMS.setLocalSunAltitude(0, 14);
      NMS.teleport(0, .13, { dir: [0, 0, 1], horizon: true, forward: p.sunDirLocal.toArray(), pitch: .03 });
    });
    await shot('sun');
    if (process.env.SHIP_DIAGNOSTICS) {
      await page.evaluate(() => { NMS._internals.ship.mats.glass.uniforms.uRoomGain.value = 0; });
      await page.waitForTimeout(1200);
      await page.screenshot({ path: out + '/no-room.png' });
      await page.evaluate(() => { NMS._internals.ship.mats.glass.uniforms.uRoomGain.value = .5; });
      await page.evaluate(() => { NMS._internals.ship.mats.glass.visible = false; });
      await page.waitForTimeout(1200);
      await page.screenshot({ path: out + '/no-glass.png' });
      await page.evaluate(() => { NMS._internals.ship.mats.glass.visible = true; });
    }
    await page.evaluate(() => NMS.teleport(0, .13, { horizon: true, pitch: -.64 }));
  }
  const interiors = [
    ['helm', .55, -5.08, .19, -.21], ['controls', .26, -7.15, 1.28, -.48],
    ['chair', .35, -5.84, .21, -.66], ['bunk', -.88, .8, 1.32, -.38],
    ['desk', -.94, 2.68, -.94, -.49], ['counter', 1.48, 2.37, -2.10, -.42],
    ['table', -1.32, .82, 1.12, -.51], ['trim', .63, -7.46, -1.08, -.71],
    ['bay', .2, 12.8, 0, -.19], ['bench', .67, 8.98, -.68, -.34],
    ['stairs', .14, -2.16, 0, -.59],
  ].filter(([name]) => want(name));
  if (interiors.length) {
    await page.keyboard.press('KeyF');
    await wait(() => NMS.shipViewState().shipwalk && NMS.shipViewState().seatT >= .999);
  }
  for (const [name, x, z, yaw, pitch] of interiors) {
    await page.evaluate(([x, z, yaw, pitch]) => {
      const sv = NMS._internals.shipView;
      sv.walkPos.set(x, 0, z);
      sv.walkYaw = yaw;
      sv.walkPitch = pitch;
    }, [x, z, yaw, pitch]);
    await shot(name);
  }
  assert.deepEqual(errors, []);
} finally {
  server.close();
  server.closeAllConnections();
  await browser.close();
}
