// First-person captures inside the HALCYON VII in the real game renderer.
//
//   node tools/ship-interior-shots.js [--out dir] [--assets /test-results/x/] [--views a,b] [--night] [--landed]
//
// Views are either a seat view (pilot's eye, free-look yaw/pitch) or a walk
// stance (deck x, z, yaw, pitch). `--assets` points the game at another ship
// build (halcyon.glb + probe-*.hdr) through `?shipassets=`.
import { mkdir } from 'node:fs/promises';
import { clusterQuery } from './cluster-sample.js';
import { startServer } from './server.js';
import { launchTestBrowser, openTestGame } from './test-renderer.js';

const args = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const i = args.indexOf('--' + name);
  return i < 0 ? fallback : args[i + 1];
};
const out = flag('out', 'screenshots/ship-interior');
// Git Bash rewrites a leading-slash argument into a Windows path; accept
// `test-results/x/`, `/test-results/x/` or the rewritten form alike.
const assetBase = (value) => {
  if (!value) return null;
  const tail = value.replaceAll('\\', '/').match(/(?:^|\/)((?:test-results|assets)\/.*)$/);
  const path = tail ? tail[1] : value.replace(/^\/+/, '');
  return '/' + path.replace(/\/+$/, '') + '/';
};
const assets = assetBase(flag('assets'));
const SEAT = {
  // name: [yaw, pitch, fov?]  (radians; yaw + = left)
  'seat': [0, 0],
  'seat-panel': [0, -0.42],
  'seat-panel-close': [0, -0.50, 34],
  'seat-left': [0.62, -0.30],
  'seat-left-close': [0.66, -0.40, 34],
  'seat-right': [-0.62, -0.30],
  'seat-right-close': [-0.66, -0.40, 34],
  'seat-up': [0, 0.62],
  'seat-up-high': [0, 1.15],
  'seat-left-up': [0.9, 0.35],
  'seat-side-left': [1.35, -0.05],
  'seat-side-right': [-1.35, -0.05],
  'seat-pedestal': [0, -0.95],
  'seat-aft': [2.5, -0.05],
  // displays: each one filling the frame, then close enough to count pixels
  'seat-pfd': [0, -0.393, 20],
  'seat-pfd-macro': [0.045, -0.385, 3.2],
  'seat-mfd-left': [0.785, -0.41, 16],
  'seat-mfd-right': [-0.785, -0.41, 16],
  'seat-mfd-macro': [0.80, -0.40, 3.2],
  // side consoles from above, and the cassette's starboard trunnion
  'seat-console-left': [1.2, -0.68, 42],
  'seat-console-right': [-1.2, -0.68, 42],
  'seat-trunnion': [-0.385, -0.294, 12],
};
const WALK = {
  // name: [x, z, yaw, pitch]
  'deck-fwd': [0.55, -6.4, 0.1, 0.12],
  'deck-up': [0, -6.9, 0, 0.75],
  'deck-aft': [0, -9.0, Math.PI, 0.0],
  'deck-seat': [0.85, -6.35, 0.5, -0.5],
  'deck-seat-front': [0.7, -8.75, Math.PI - 0.55, -0.45],
  'deck-seat-side': [1.15, -7.6, 1.5708, -0.35],
  'deck-cassette': [0.45, -7.9, -0.14, -0.6],   // stowed display and its starboard trunnion, standing
  'stair-top': [0.35, -5.1, -1.0, -0.55],
  'stair-up': [0.25, -4.15, 0.55, 0.05],
  'stair-up-r': [-0.25, -4.15, -0.55, 0.05],
  'deck-grab': [0.2, -6.3, 2.2, -0.35],
  'berth-lamp': [-1.55, -0.75, 0.3, -0.4],
  'berth-curtain': [-0.9, 0.15, 2.07, -0.25],
  'berth-curtain-wide': [0.6, -0.4, 1.5708, -0.1],
  'berth-curtain-close': [-1.45, 0.45, 2.3, -0.35],
  'galley-top': [1.55, 2.9, -1.5708, -0.5],
  'hab-fwd': [0, -2.2, 0, -0.08],
  'hab-aft': [0, -1.0, Math.PI, 0],
  'hab-desk': [0.2, 0.6, -1.2, -0.25],
  'hab-desk-seat': [1.05, 0.9, -2.0, -0.32],
  'hab-desk-fwd': [0.9, -1.5, -2.7, -0.25],
  'hab-bunk': [-0.2, 1.6, 1.2, -0.15],
  'hab-galley': [0.3, 2.3, -2.0, -0.2],
  'hab-lounge': [0.9, 2.3, 1.9, -0.12],
  'hab-berth': [-1.25, -0.3, 1.5708, -0.2],
  'hab-up': [0, 1.2, Math.PI, 0.95],
  'hab-deck': [0, 0.6, Math.PI, -0.8],
  'hab-wall': [1.7, -2.4, -1.5, 0.02],
  'hab-pdu': [1.9, -1.55, -0.2, -0.04],
  'hab-med': [-1.9, -2.45, 0.6, -0.1],
  'hab-nook': [-1.45, 1.2, 1.5708, -0.1],
  'hab-water': [1.9, 3.9, 3.35, -0.1],
  'door-1': [0, 2.6, Math.PI, 0],
  'door-1-close': [0.3, 3.9, Math.PI, 0],
  'door-2': [0, 7.2, Math.PI, 0],
  'door-2-fwd': [0, 9.6, 0, 0],
  'hold-aft': [0, 11.6, Math.PI, 0.02],
  'hold-aft-close': [0.6, 13.4, Math.PI + 0.2, 0.05],
  'hold-fwd': [0, 13.6, 0, 0],
  'hold-side': [0, 11.0, -1.4, -0.1],
};
const wanted = (flag('views') || [...Object.keys(SEAT), ...Object.keys(WALK)].join(',')).split(',');

await mkdir(out, { recursive: true });
const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
page.on('pageerror', (e) => console.error('PAGEERROR:', String(e).split('\n')[0]));
const wait = (fn) => page.waitForFunction(fn, null, { timeout: 90000 });
const settle = (ms = 900) => page.waitForTimeout(ms);
try {
  const query = `?nohero=1&nolock=1&farflora=0&buildms=25${clusterQuery}${assets ? '&shipassets=' + assets : ''}`;
  await openTestGame(page, `http://127.0.0.1:${port}/${query}`);
  await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
  if (args.includes('--landed')) {
    await page.evaluate(() => NMS.land(0, 0));
    await wait(() => NMS.stats().state === 'walk' || NMS.stats().state === 'landed');
  } else {
    await page.evaluate(() => NMS.teleport(0, 2.5));
  }
  // --hide a,b: drop named ship nodes from view (design studies)
  if (flag('hide')) await page.evaluate((names) => {
    NMS._internals.ship.group.traverse((o) => { if (names.includes(o.name)) o.visible = false; });
  }, flag('hide').split(','));
  await settle(2000);
  await page.keyboard.press('KeyV');
  await wait(() => NMS.shipViewState().viewMode === 'cockpit' && NMS.shipViewState().viewBlend >= 0.999);
  if (args.includes('--night')) await page.evaluate(() => NMS._internals.ship.toggleCabinLights());
  if (args.includes('--bunk')) await page.evaluate(() => { NMS._internals.ship.bunkLampsOn = true; });
  if (flag('curtain')) await page.evaluate((v) => { const c = NMS._internals.ship.berthCurtain; if (v === 'drawn') c.set(true); else if (v !== 'stowed') c.hold(Number(v)); }, flag('curtain'));
  await settle(2500);
  const baseFov = await page.evaluate(() => NMS._internals.camera?.fov ?? null);
  for (const name of wanted.filter((n) => SEAT[n])) {
    const [yaw, pitch, fov] = SEAT[name];
    await page.evaluate(([yaw, pitch, fov, baseFov]) => {
      const v = NMS._internals.shipView;
      v.freeLookKey = true; v.freeYaw = yaw; v.freePitch = pitch;
      window.__shotFov = fov || null;
      const camera = NMS._internals.camera;
      if (camera && !camera.__shotHook) {
        camera.__shotHook = true;
        const update = camera.updateProjectionMatrix.bind(camera);
        camera.updateProjectionMatrix = () => { if (window.__shotFov) camera.fov = window.__shotFov; update(); };
      }
      if (camera) { camera.fov = fov || baseFov; camera.updateProjectionMatrix(); }
    }, [yaw, pitch, fov, baseFov]);
    await settle(700);
    await page.evaluate(([yaw, pitch]) => { const v = NMS._internals.shipView; v.freeLookKey = true; v.freeYaw = yaw; v.freePitch = pitch; }, [yaw, pitch]);
    await settle(500);
    await page.screenshot({ path: `${out}/${name}.png` });
    console.log('✓', name);
  }
  await page.evaluate(() => { const v = NMS._internals.shipView; v.freeLookKey = false; v.freeYaw = 0; v.freePitch = 0; window.__shotFov = null; });
  const walks = wanted.filter((n) => WALK[n]);
  if (walks.length) {
    await page.keyboard.press('KeyF');
    await wait(() => NMS.shipViewState().shipwalk && NMS.shipViewState().seatT >= 1);
    for (const name of walks) {
      await page.evaluate(([x, z, yaw, pitch]) => {
        const v = NMS._internals.shipView; v.walkPos.set(x, 0, z); v.walkYaw = yaw; v.walkPitch = pitch;
      }, WALK[name]);
      await settle(1000);
      if (flag('pick')) console.log(name, JSON.stringify(await page.evaluate((px) => { const T = NMS._THREE, { ship, camera } = NMS._internals; const rc = new T.Raycaster(); rc.layers.enableAll(); ship.group.updateWorldMatrix(true, true); const inv = ship.group.matrixWorld.clone().invert(); return px.map(([x, y]) => { rc.setFromCamera(new T.Vector2(x / 800 - 1, 1 - y / 450), camera); return rc.intersectObject(ship.group, true).filter((h) => h.object.visible && !h.object.isSprite && !h.object.isPoints).slice(0, 2).map((h) => [h.object.name || h.object.parent?.name, h.object.material?.name, ...h.point.clone().applyMatrix4(inv).toArray().map((v) => +v.toFixed(2))]); }); }, flag('pick').split(';').map((q) => q.split(',').map(Number)))));
      await page.screenshot({ path: `${out}/${name}.png` });
      console.log('✓', name);
    }
  }
  // --seat 0.6,1.6,2.6,3.6: frames of standing up out of the seat, then of sitting back down
  if (flag('seat')) {
    const times = flag('seat').split(',').map(Number);
    const frames = async (tag) => {
      let last = 0;
      for (const at of times) {
        await page.waitForTimeout(Math.max(0, (at - last) * 1000));
        last = at;
        await page.screenshot({ path: `${out}/${tag}-${at.toFixed(1)}s.png` });
        console.log('✓', `${tag}-${at.toFixed(1)}s`);
      }
    };
    if (await page.evaluate(() => NMS.shipViewState().shipwalk)) { await page.keyboard.press('KeyF'); await wait(() => !NMS.shipViewState().shipwalk && NMS.shipViewState().seatT >= 1); }
    await page.keyboard.press('KeyF');
    await frames('stand');
    await wait(() => NMS.shipViewState().shipwalk && NMS.shipViewState().seatT >= 1);
    await settle(600);
    await page.screenshot({ path: `${out}/stand-end.png` });
    await page.keyboard.press('KeyF');
    await frames('sit');
  }
  // --ramp 0.5,1.5,3: frames of the aft pressure door opening, seen from the hold
  if (flag('ramp')) {
    if (!walks.length) {
      await page.keyboard.press('KeyF');
      await wait(() => NMS.shipViewState().shipwalk && NMS.shipViewState().seatT >= 1);
    }
    await page.evaluate(([x, z, yaw, pitch]) => {
      const v = NMS._internals.shipView; v.walkPos.set(x, 0, z); v.walkYaw = yaw; v.walkPitch = pitch;
      v.openRamp();
    }, WALK['hold-aft']);
    let last = 0;
    for (const at of flag('ramp').split(',').map(Number)) {
      await page.waitForTimeout(Math.max(0, (at - last) * 1000));
      last = at;
      await page.screenshot({ path: `${out}/ramp-${at.toFixed(1)}s.png` });
      console.log('✓', `ramp-${at.toFixed(1)}s`);
    }
  }
} finally {
  await browser.close();
  server.close();
}
