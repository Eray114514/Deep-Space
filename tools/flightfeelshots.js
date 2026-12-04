// Capture the #1 acceptance scenario for flight-feel / in-flight free-look:
// take off from an atmospheric planet, climb outward, hold free-look (Z) to
// orbit around HALCYON VII and look back as the planet recedes behind the ship.
import { mkdir } from 'node:fs/promises';
import { launchTestBrowser, openTestGame } from './test-renderer.js';
import { startServer } from './server.js';

const outDir = 'test-results/flight-feel';
await mkdir(outDir, { recursive: true });

const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => { errors.push(String(e)); console.error('[pageerror]', e); });
page.on('console', (m) => {
  if (m.type() === 'error') { errors.push(m.text()); console.error('[console.error]', m.text().slice(0, 400)); }
});

const waitFrames = (n = 8) => page.evaluate((count) => new Promise((resolve) => {
  let left = count;
  const step = () => {
    if (--left <= 0) resolve();
    else requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}), n);

try {
  await openTestGame(page, `http://127.0.0.1:${port}/?renderer=webgl&nohero=1&nolock=1&farflora=0&buildms=35`);

  // 1. Land on the sunlit atmospheric home planet, then take off into active flight.
  await page.evaluate(() => {
    window.NMS.land(0, 0, 'meadow');
    window.NMS.setLocalSunAltitude(0, 38);
  });
  await page.waitForFunction(() => window.NMS._internals.ship.parkAmt > 0.95, null, { timeout: 60000 });
  await page.evaluate(() => window.NMS.takeoff());
  await page.waitForFunction(() => window.NMS.state === 'space', null, { timeout: 90000 });
  await page.evaluate(() => window.NMS.shipViewDebug.setViewMode('chase'));
  await waitFrames(4);

  // Helper to stage a clean climb altitude along the planet's sunlit radial
  // axis with outward climb velocity and active boost, then look back via Z.
  const captureClimbStage = async (filename, altMeters, speedMs, { yawRad, pitchRad, zoom = 1.0 }) => {
    await page.evaluate(({ alt, spd, yaw, pitch, z }) => {
      const { universe, nav, spaceCtl, shipView } = window.NMS._internals;
      const T = window.NMS._THREE;
      const p = universe.system.planets[0];
      // Pick a sunlit surface normal (~35 deg off sun direction) for dramatic terminator + lit surface.
      const sunDir = p.sunDirWorld.clone().normalize();
      const ref = Math.abs(sunDir.y) < 0.9 ? new T.Vector3(0, 1, 0) : new T.Vector3(1, 0, 0);
      const side = new T.Vector3().crossVectors(sunDir, ref).normalize();
      const radial = sunDir.clone().multiplyScalar(0.84).addScaledVector(side, 0.54).normalize();
      const climbDir = radial.clone().multiplyScalar(0.95).addScaledVector(side, 0.31).normalize();
      const camUp = new T.Vector3().crossVectors(side, climbDir).normalize();
      const m = new T.Matrix4().lookAt(new T.Vector3(0, 0, 0), climbDir, camUp);
      const localDir = p.worldOffsetToLocal(radial, new T.Vector3()).normalize();
      const surfR = p.surfaceRadius(localDir);

      nav.pos.copy(p.posUniv).addScaledVector(radial, surfR + alt);
      nav.quat.setFromRotationMatrix(m);
      nav.vel.copy(climbDir).multiplyScalar(spd);
      spaceCtl.clearTransientInput();
      shipView.freeLookKey = true;
      shipView.freeYaw = yaw;
      shipView.freePitch = pitch;
      shipView.chaseZoom = z;
    }, { alt: altMeters, spd: speedMs, yaw: yawRad, pitch: pitchRad, z: zoom });

    // Hold Shift briefly so main thrusters visibly burn during climb.
    await page.keyboard.down('ShiftLeft');
    await waitFrames(18);
    const diag = await page.evaluate(() => ({
      alt: Math.round(window.NMS.alt()),
      speed: Math.round(window.NMS._internals.nav.vel.length()),
      view: window.NMS.shipViewState(),
      fov: +window.NMS._internals.camera.fov.toFixed(1),
    }));
    await page.screenshot({ path: `${outDir}/${filename}` });
    await page.keyboard.up('ShiftLeft');
    console.log(`${filename}: alt=${diag.alt}m speed=${diag.speed}m/s yaw=${(diag.view.freeYaw * 180 / Math.PI).toFixed(1)}° pitch=${(diag.view.freePitch * 180 / Math.PI).toFixed(1)}° zoom=${diag.view.chaseZoom}x fov=${diag.fov}°`);
  };

  // 4 progressive climb shots: ship climbing outward, free-look orbited ~155°-172°
  // so HALCYON VII sits in foreground with the planet receding behind the engines.
  await captureClimbStage('01-climb-low-atmo.png', 4800, 420, { yawRad: 2.72, pitchRad: 0.14, zoom: 1.05 });
  await captureClimbStage('02-climb-upper-atmo.png', 38000, 1450, { yawRad: 2.86, pitchRad: 0.10, zoom: 1.12 });
  await captureClimbStage('03-climb-low-orbit.png', 240000, 5200, { yawRad: 2.94, pitchRad: 0.08, zoom: 1.18 });
  await captureClimbStage('04-climb-high-orbit.png', 960000, 14500, { yawRad: 2.98, pitchRad: 0.06, zoom: 1.24 });

  // Bonus shot: release free-look and open pause menu to visually verify keybind legend.
  await page.evaluate(() => { window.NMS._internals.shipView.clearFreeLook({ resetAngles: true }); });
  await waitFrames(4);
  await page.keyboard.press('Escape');
  await page.waitForFunction(
    () => !document.getElementById('pause-overlay').classList.contains('hidden'),
    null,
    { timeout: 10000 },
  );
  await page.waitForTimeout(350);
  await page.screenshot({ path: `${outDir}/05-pause-controls.png` });
  console.log('05-pause-controls.png captured');

  if (errors.length) {
    throw new Error(`Errors during capture: ${errors.join(' | ')}`);
  }
  console.log('DONE: flight-feel climb freelook screenshots captured');
} finally {
  await browser.close();
  server.close();
}
