// In-game check for a fine prop: load it into HALCYON's cabin through the real
// renderer and cabin lighting (src/halcyon/ship/cabin-props.js) and shoot it.
//
//   node tools/cabin-prop-shots.js --prop workstation-display
//   node tools/cabin-prop-shots.js --prop workstation-display --pos -0.9,1.05,3.1 --rot 2.3
//
// Without --pos the prop is placed 1.1 m in front of the desk-view eye,
// facing it. Shots go to test-results/props/<name>/cabin/.
import { mkdir } from 'node:fs/promises';
import { startServer } from './server.js';
import { launchHardwareBrowser, resolveSystemChromePath } from './browser.js';
import { launchTestBrowser, openTestGame } from './test-renderer.js';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : fallback;
};
const prop = arg('prop', 'workstation-display');
const pos = arg('pos', '');
const rot = Number(arg('rot', 'NaN'));
const renderer = arg('renderer', '');
const out = `test-results/props/${prop}/cabin`;
await mkdir(out, { recursive: true });

const { server, port } = await startServer(0);
let browser;
try {
  browser = await launchHardwareBrowser({ executablePath: resolveSystemChromePath() });
} catch {
  browser = await launchTestBrowser();
}
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const wait = (fn) => page.waitForFunction(fn, null, { timeout: 90000 });
const stance = (x, z, yaw, pitch) => page.evaluate(([x, z, yaw, pitch]) => {
  const v = NMS._internals.shipView; v.walkPos.set(x, 0, z); v.walkYaw = yaw; v.walkPitch = pitch;
}, [x, z, yaw, pitch]);
const shot = async (name) => {
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${out}/${name}.jpg`, quality: 92 });
  console.log(`✓ ${out}/${name}.jpg`);
};

try {
  await openTestGame(page, `http://127.0.0.1:${port}/?nohero=1&nolock=1&farflora=0&buildms=25${renderer ? `&renderer=${renderer}` : ''}`);
  await page.keyboard.press('KeyV');
  await wait(() => NMS.shipViewState().viewMode === 'cockpit' && NMS.shipViewState().viewBlend >= 0.999);
  await page.keyboard.press('KeyF');
  await wait(() => NMS.shipViewState().shipwalk && NMS.shipViewState().seatT >= 0.999);
  await stance(-0.35, 2.20, -0.84, -0.18);
  await page.waitForTimeout(600);

  // Default placement: 1.1 m ahead of the eye, 0.25 m below it, facing back.
  const placement = await page.evaluate(([pos, rot]) => {
    const THREE = NMS._THREE;
    const { camera, ship } = NMS._internals;
    const cabin = ship.int.group;
    camera.updateMatrixWorld();
    const eye = cabin.worldToLocal(camera.getWorldPosition(new THREE.Vector3()));
    if (pos) return { position: pos.split(',').map(Number), rotationY: Number.isFinite(rot) ? rot : 0, eye: eye.toArray() };
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.getWorldQuaternion(new THREE.Quaternion()));
    const ahead = cabin.worldToLocal(camera.getWorldPosition(new THREE.Vector3()).addScaledVector(fwd, 1.1));
    ahead.y = eye.y - 0.25;
    const rotationY = Math.atan2(-(eye.x - ahead.x), -(eye.z - ahead.z));
    return { position: ahead.toArray(), rotationY, eye: eye.toArray(), centreOnBox: true };
  }, [pos, rot]);

  const info = await page.evaluate(async ([name, placement]) => {
    const placed = await NMS.placeCabinProp(name, placement);
    if (!placed) return null;
    if (placement.centreOnBox) {
      // Centre the prop's bounds on the requested point (props have their origin on the mount).
      const THREE = NMS._THREE;
      const cabin = NMS._internals.ship.int.group;
      let object = null;
      cabin.traverse((o) => { if (!object && o.name === name && o.userData.cabinProp) object = o; });
      const box = new THREE.Box3().setFromObject(object);
      const centre = cabin.worldToLocal(box.getCenter(new THREE.Vector3()));
      object.position.add(new THREE.Vector3().fromArray(placement.position).sub(centre));
    }
    return placed;
  }, [prop, placement]);
  if (!info) throw new Error(`prop ${prop} did not load (is assets/props/halcyon/${prop}.glb there?)`);
  console.log(JSON.stringify(info));

  await shot('01-cabin');
  // Closer look: halfway to the prop.
  const [ex, , ez] = placement.eye;
  const [px, , pz] = placement.position;
  await stance(ex + (px - ex) * 0.45, ez + (pz - ez) * 0.45, -0.84, -0.30);
  await shot('02-cabin-close');
  // Lights down: the prop must follow the cabin's night lighting like the room does.
  await page.evaluate(() => NMS._internals.ship.toggleCabinLights?.());
  await page.waitForTimeout(2500);
  await shot('03-cabin-night');
  if (errors.length) {
    console.error(errors.slice(0, 5).join('\n'));
    process.exitCode = 1;
  }
} finally {
  await browser?.close();
  server.close();
}
