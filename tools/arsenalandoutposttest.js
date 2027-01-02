// End-to-end browser verification & visual capture of the surface gameplay:
//  - The one tool that can be drawn: hip, sights, a shot, the magazine
//  - First-person explorer lower body (`FirstPersonBody`), crouch (`KeyC`), sprint-slide
//  - Frontier Survey & Habitation Outpost (industrial props + habitat furniture +
//    Voronoi destructible glass + Verlet physics props + Colonist crew + K9 unit)
//
// Usage:
//   node tools/arsenalandoutposttest.js [--gpu] [--out screenshots/arsenal-outpost]
import { mkdirSync } from 'node:fs';
import { startServer } from './server.js';
import { launchTestBrowser } from './test-renderer.js';

const argv = process.argv.slice(2);
const gpu = argv.includes('--gpu');
const outIdx = argv.indexOf('--out');
const out = outIdx >= 0 ? argv[outIdx + 1] : null;
if (out) mkdirSync(out, { recursive: true });

let failures = 0;
const check = (ok, label) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${label}`);
  if (!ok) failures++;
};

const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const pageErrors = [];
const shaderErrors = [];
page.on('pageerror', (err) => {
  console.error('[PAGEERROR]', err);
  pageErrors.push(String(err));
});
page.on('console', (msg) => {
  const txt = msg.text();
  if (msg.type() === 'error') console.error('[CONSOLE_ERROR]', txt);
  if (/WebGLProgram|shader error|INVALID_OPERATION/i.test(txt)) shaderErrors.push(txt);
});

const frames = (n = 4) => page.evaluate((count) => new Promise((resolve) => {
  let left = count;
  const tick = () => (--left <= 0 ? resolve() : requestAnimationFrame(tick));
  requestAnimationFrame(tick);
}), n);

const shot = async (name) => {
  if (!out) return;
  await frames(3);
  await page.screenshot({ path: `${out}/${name}.png` });
};

try {
  await page.goto(`http://127.0.0.1:${port}/?nolock=1&nohero=1&farflora=0&buildms=25&camp=1`);
  await page.waitForFunction('window.NMS?.booted', null, { timeout: 400000 });      // (pipelines still to compile, and others at work)
  await page.evaluate(() => {
    NMS.setLocalSunAltitude?.(0, 34);
    NMS.land(0);
  });
  await page.waitForFunction(() => NMS.state === 'walk', null, { timeout: 60000 });
  await page.evaluate(() => NMS.surfaceWeapon(0));
  await page.waitForFunction(() => {
    const st = NMS.surfaceWeaponState();
    return st.rendered && (st.equip === 'ready' || st.equip === 'lowered');
  }, null, { timeout: 60000 });
  await page.waitForTimeout(gpu ? 1200 : 2500);

  const wState0 = await page.evaluate(() => NMS.surfaceWeaponState());
  check(wState0.weaponCount === 1 && wState0.weaponId === 'PAC9', `one tool to draw (${wState0.weaponCount}, ${wState0.weaponId})`);

  const gState0 = await page.evaluate(() => NMS.surfaceGameplayState());
  check(gState0.campDeployed && gState0.campColliders >= 10, `Frontier Camp deployed near landing pad (${gState0.campColliders} colliders, K9=${gState0.k9Deployed})`);
  check(gState0.fpBodyVisible === true, 'FirstPersonBody is active in walk mode');

  // 1. Hip, sights, a shot
  await shot('weapon-hip');
  await page.mouse.move(640, 360);
  await page.mouse.down({ button: 'right' });
  await frames(8);
  await shot('weapon-ads');
  const ammoBefore = (await page.evaluate(() => NMS.surfaceWeaponState())).ammo;
  await page.mouse.down({ button: 'left' });
  await frames(3);
  await page.waitForTimeout(80);
  await page.mouse.up({ button: 'left' });
  await page.mouse.up({ button: 'right' });
  await frames(3);
  const ammoAfter = (await page.evaluate(() => NMS.surfaceWeaponState())).ammo;
  check(ammoAfter < ammoBefore, `a shot takes a round (${ammoBefore} -> ${ammoAfter})`);

  // 2. Look down at explorer's legs & boots (FirstPersonBody) + Crouch + Sprint-Slide!
  await page.evaluate(() => {
    const ctl = NMS._internals.walkCtl;
    ctl.pitch = -1.18;
    ctl.updateQuat();
  });
  await frames(6);
  await shot('fpbody-legs-standing');

  await page.keyboard.down('KeyC');
  await page.waitForTimeout(350);
  const crouchState = await page.evaluate(() => NMS.surfaceWeaponState());
  check(crouchState.crouching && crouchState.stance === 'crouch', `KeyC crouches smoothly (stance=${crouchState.stance})`);
  await page.keyboard.up('KeyC');
  await page.waitForTimeout(250);

  // Sprint + Slide
  await page.evaluate(() => { NMS._internals.walkCtl.pitch = -0.12; NMS._internals.walkCtl.updateQuat(); });
  await page.keyboard.down('ShiftLeft');
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(450);
  await page.keyboard.down('KeyC');
  await page.waitForTimeout(120);
  const slideState = await page.evaluate(() => NMS.surfaceWeaponState());
  check(slideState.sliding && slideState.stance === 'slide', `Shift+W+C triggers tactical sprint-slide (stance=${slideState.stance})`);
  await shot('movement-sprint-slide');
  await page.keyboard.up('KeyC');
  await page.keyboard.up('KeyW');
  await page.keyboard.up('ShiftLeft');
  await page.waitForTimeout(350);

  // 3. Walk up to the Frontier Outpost Camp, inspect props/furniture/K9/Colonists & shoot Voronoi glass!
  await page.evaluate(() => {
    const { walkCtl, surfaceGameplay } = NMS._internals;
    const p = walkCtl.planet;
    const [e, n, f] = surfaceGameplay.campAxes;
    const standPos = surfaceGameplay.campOriginLocal.clone()
      .addScaledVector(f, 15.5)
      .addScaledVector(e, -2.5);
    const dir = standPos.clone().normalize();
    standPos.copy(dir).multiplyScalar(p.R + p.height(dir, p.fullMaxFreq) + walkCtl.standEyeHeight);
    const lookDir = surfaceGameplay.campOriginLocal.clone().sub(standPos).normalize();
    walkCtl.enter(p, standPos, lookDir);
  });
  await page.waitForTimeout(gpu ? 500 : 900);
  await frames(6);
  await shot('outpost-camp-exterior');

  // Aim directly at the front-left Voronoi glass window and fire!
  const glassShot = await page.evaluate(() => {
    const { walkCtl, surfaceGameplay, camera, nav } = NMS._internals;
    const winWorld = surfaceGameplay.campToWorldPoint(new NMS._THREE.Vector3(-3.9, 1.85, 4.0));
    const eye = camera.getWorldPosition(new NMS._THREE.Vector3());
    const dir = winWorld.clone().sub(eye).normalize();
    let panesBrokenBefore = 0;
    for (const pane of surfaceGameplay.destructibles.panes) if (pane.broken || pane.cracked) panesBrokenBefore++;
    for (let i = 0; i < 3; i++) {
      surfaceGameplay.resolveShot(eye, dir, {
        planet: walkCtl.planet,
        navPos: nav.pos,
        damage: 34,
        impulse: 8,
        maxRange: 120,
      });
    }
    let panesDamagedAfter = 0;
    for (const pane of surfaceGameplay.destructibles.panes) {
      if (pane.shattered || pane.cracks > 0 || pane.hp < 30 || pane.holes?.length) panesDamagedAfter++;
    }
    return { panesBrokenBefore, panesDamagedAfter, activeShards: surfaceGameplay.destructibles.active };
  });
  check(glassShot.panesDamagedAfter > 0 || glassShot.activeShards > 0,
    `Voronoi glass window fractures/shatters on gunfire (${JSON.stringify(glassShot)})`);
  await page.waitForTimeout(220);
  await shot('outpost-glass-shatter');

  check(pageErrors.length === 0, `zero page errors (${pageErrors.slice(0, 2).join('; ')})`);
  check(shaderErrors.length === 0, `zero WebGL shader errors (${shaderErrors.slice(0, 2).join('; ')})`);
} finally {
  await browser.close();
  server.close();
}

if (failures > 0) {
  console.error(`${failures} check(s) failed`);
  process.exit(1);
}
console.log('arsenal & outpost E2E: ALL CHECKS PASSED');
