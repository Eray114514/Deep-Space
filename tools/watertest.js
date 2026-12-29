// Open water as a surface: the ship skims it, floats on it and lands on it,
// the pilot swims in it, and nobody ends up under it.
//   node tools/watertest.js
//   WATER_SHOTS=<dir> node tools/watertest.js   full-quality run that also saves screenshots
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launchTestBrowser, openTestGame } from './test-renderer.js';
import { startServer } from './server.js';

const shotsDir = process.env.WATER_SHOTS || '';
if (shotsDir) mkdirSync(shotsDir, { recursive: true });
const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (error) => errors.push(String(error)));
let failures = 0;
const check = (ok, label) => {
  console.log(`${ok ? '✓' : '✗'} ${label}`);
  if (!ok) failures++;
};
const shot = async (name) => {
  if (!shotsDir) return;
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.screenshot({ path: join(shotsDir, `${name}.png`) });
};
const frames = (n = 2) => page.evaluate((count) => new Promise((resolve) => {
  const tick = () => (count-- > 0 ? requestAnimationFrame(tick) : resolve());
  tick();
}), n);

// Sea clearance of the flight camera and of the keel, sampled over a stretch
// of real frames while keys are held.
async function watchFlight(milliseconds) {
  return page.evaluate((duration) => new Promise((resolve) => {
    const { nav, universe } = NMS._internals;
    const p = universe.system.planets[0];
    const out = { minEye: Infinity, minKeel: Infinity, maxSpeed: 0, lastKeel: 0, lastSpeed: 0, afloat: 0 };
    const start = performance.now();
    const tick = () => {
      const follow = NMS.terrainFollowState();
      const eye = nav.pos.distanceTo(p.posUniv) - p.seaRadius;
      out.minEye = Math.min(out.minEye, eye);
      if (Number.isFinite(follow.keelClearance)) {
        out.minKeel = Math.min(out.minKeel, follow.keelClearance);
        out.lastKeel = follow.keelClearance;
      }
      out.lastSpeed = nav.vel.length();
      out.maxSpeed = Math.max(out.maxSpeed, out.lastSpeed);
      out.afloat = follow.afloat;
      out.eye = eye;
      if (performance.now() - start < duration) requestAnimationFrame(tick);
      else resolve(out);
    };
    tick();
  }), milliseconds);
}

async function watchSwim(milliseconds) {
  return page.evaluate((duration) => new Promise((resolve) => {
    const out = { minEye: Infinity, maxEye: -Infinity, maxSpeed: 0, underwater: false, everGrounded: false };
    const start = performance.now();
    const tick = () => {
      const s = NMS.swimState();
      if (s.eyeAboveWater !== null) {
        if (s.eyeAboveWater < out.minEye) { out.minEye = s.eyeAboveWater; out.lowest = { ...s, after: Math.round(performance.now() - start) }; }
        out.maxEye = Math.max(out.maxEye, s.eyeAboveWater);
      }
      out.maxSpeed = Math.max(out.maxSpeed, s.speed);
      out.underwater ||= s.underwater;
      out.everGrounded ||= s.grounded;
      out.last = s;
      if (performance.now() - start < duration) requestAnimationFrame(tick);
      else resolve(out);
    };
    tick();
  }), milliseconds);
}

try {
  const lean = shotsDir ? '' : '&post=0&farflora=0&quality=performance';
  await openTestGame(page, `http://127.0.0.1:${port}/?nolock=1&nohero=1&buildms=25${lean}`);

  const oceanDir = await page.evaluate(() => {
    const p = NMS._planet(0);
    const v = new NMS._THREE.Vector3();
    let best = null, bestScore = -Infinity;
    for (let k = 0; k < 4000; k++) {
      const y = 1 - (2 * (k + 0.5)) / 4000;
      const r = Math.sqrt(1 - y * y), ga = k * 2.399963229728653;
      v.set(Math.cos(ga) * r, y, Math.sin(ga) * r);
      const depth = p.seaLevel - p.height(v, p.fullMaxFreq);
      if (depth < 80) continue;
      const score = v.dot(p.sunDirLocal);
      if (score > bestScore) { bestScore = score; best = v.toArray(); }
    }
    return best;
  });
  check(Boolean(oceanDir), 'home planet has a sunlit stretch of deep ocean');
  if (!oceanDir) throw new Error('no ocean to test on');

  // ---- flight: the sea is a floor -------------------------------------------
  await page.evaluate((dir) => {
    const p = NMS._planet(0);
    NMS.teleport(0, (p.seaRadius + 70 - p.R) / p.R, { dir, horizon: true, pitch: -0.5 });
    // a committed dive at the water
    const { nav } = NMS._internals;
    const fwd = new NMS._THREE.Vector3(0, 0, -1).applyQuaternion(nav.quat);
    nav.vel.copy(fwd).multiplyScalar(140);
  }, oceanDir);
  const dive = await watchFlight(3500);
  check(dive.minEye > 1.2 && dive.minKeel > -0.4,
    `a 140 m/s dive at the sea flares above it (eye ≥ ${dive.minEye.toFixed(2)} m, keel ≥ ${dive.minKeel.toFixed(2)} m)`);

  await page.keyboard.down('KeyW');
  await page.keyboard.down('KeyC');
  // Simulated time runs behind the wall clock on a busy machine: wait for the
  // hull to be down on the cushion, then watch it hold there.
  await page.waitForFunction(() => NMS.terrainFollowState().keelClearance < 6, null, { timeout: 60000 }).catch(() => {});
  await page.waitForFunction(() => NMS._internals.nav.vel.length() > 34, null, { timeout: 45000 }).catch(() => {});
  const skim = await watchFlight(4000);
  await shot('01-skim');
  await page.keyboard.up('KeyC');
  await page.keyboard.up('KeyW');
  check(skim.minKeel > -0.4 && skim.lastKeel < 9 && skim.lastSpeed > 30,
    `holding thrust and descent skims the surface (keel ${skim.lastKeel.toFixed(2)} m at ${skim.lastSpeed.toFixed(0)} m/s, never below ${skim.minKeel.toFixed(2)} m)`);

  // ---- stopping: the hull settles and floats --------------------------------
  await page.keyboard.press('KeyX');
  await page.waitForFunction(() => NMS._internals.nav.vel.length() < 0.5, null, { timeout: 30000 });
  await page.waitForFunction(() => NMS.terrainFollowState().afloat > 0.85, null, { timeout: 20000 }).catch(() => {});
  const rest = await watchFlight(2500);
  check(rest.afloat > 0.85 && rest.lastKeel < -1.0 && rest.lastKeel > -2.3 && rest.minEye > 1.2,
    `stopped over water the ship settles to its waterline (afloat ${rest.afloat.toFixed(2)}, keel ${rest.lastKeel.toFixed(2)} m, eye ${rest.eye.toFixed(2)} m)`);
  check(await page.evaluate(() => NMS.state) === 'space', 'floating at rest is still flight: no forced landing');
  await shot('02-afloat-in-flight');

  // ---- L: a water landing ---------------------------------------------------
  // (the button over the ring shows for a few seconds only; the caption stays)
  const offered = await page.waitForFunction(() => [...document.querySelectorAll('.hc, #land-btn')]
    .some((el) => el.textContent.includes('水面降落')), null, { timeout: 20000 }).then(() => true, () => false);
  check(offered,
    'the landing prompt offers a water landing');
  await page.keyboard.press('KeyL');
  await page.waitForFunction(() => NMS.state === 'landed', null, { timeout: 120000 }).catch(async () => {
    console.log('landing did not finish', await page.evaluate(() => ({ state: NMS.state, ...NMS.shipLandingState() })));
  });
  // Read at once: the hull has to arrive at the water as it is now, not as it
  // was when the approach began.
  const parked = await page.evaluate(() => NMS.shipLandingState());
  check(parked.afloat && Math.abs(parked.aboveSea - 0.65) < 0.7 && parked.gearT < 0.1,
    `L sets the hull down afloat, gear stowed ${JSON.stringify(parked)}`);
  await shot('03-landed-afloat-cockpit');
  await page.keyboard.press('KeyV');
  await page.waitForTimeout(1600);
  await shot('04-landed-afloat-chase');
  await page.keyboard.press('KeyV');
  await page.waitForTimeout(800);

  // ---- liftoff from the water -----------------------------------------------
  await page.keyboard.down('KeyW');
  await page.waitForFunction(() => NMS.state === 'takeoff' || NMS.state === 'space', null, { timeout: 15000 });
  await page.keyboard.up('KeyW');
  await page.waitForFunction(() => NMS.state === 'space', null, { timeout: 30000 });
  const aloft = await page.evaluate(() => ({
    afloat: NMS.shipLandingState().afloat,
    sea: NMS._internals.nav.pos.distanceTo(NMS._planet(0).posUniv) - NMS._planet(0).seaRadius,
  }));
  check(!aloft.afloat && aloft.sea > 40, `W lifts the ship off the water (${aloft.sea.toFixed(0)} m up)`);

  // ---- swimming --------------------------------------------------------------
  check(await page.evaluate((dir) => NMS.swim(0, { dir, aft: 34, away: true }), oceanDir),
    'swim fixture: pilot in open water astern of the floating ship');
  await frames(30);
  const idle = await watchSwim(2500);
  check(idle.last.swimming && !idle.everGrounded && !idle.underwater
    && idle.minEye > 0.05 && idle.maxEye < 0.6,
    `treading water keeps the eye just above the surface (${idle.minEye.toFixed(2)}–${idle.maxEye.toFixed(2)} m)`);
  await shot('05-tread');

  await page.keyboard.down('KeyW');
  const breast = await watchSwim(4000);
  check(breast.last.swimming && breast.maxSpeed > 1.2 && breast.maxSpeed < 2.4 && breast.minEye > 0.05,
    `W swims an easy crawl (up to ${breast.maxSpeed.toFixed(2)} m/s, eye ≥ ${breast.minEye.toFixed(2)} m)`);
  check(!breast.last.weaponShown, 'the rifle is slung while swimming');
  if (shotsDir) {
    for (const phase of [0.1, 0.36, 0.58, 0.78]) {
      await page.waitForFunction((target) => {
        const now = NMS.swimState().phase;
        return Math.abs(now - target) < 0.03;
      }, phase, { timeout: 8000 }).catch(() => {});
      await page.screenshot({ path: join(shotsDir, `06-breast-${Math.round(phase * 100)}.png`) });
    }
  }
  await page.keyboard.down('ShiftLeft');
  const crawl = await watchSwim(3500);
  check(crawl.maxSpeed > 2.0 && crawl.maxSpeed < 3.4 && crawl.minEye > 0.05 && !crawl.underwater,
    `Shift swims a front crawl (up to ${crawl.maxSpeed.toFixed(2)} m/s, eye ≥ ${crawl.minEye.toFixed(2)} m)`);
  if (shotsDir) {
    for (const phase of [0.1, 0.35, 0.6, 0.85]) {
      await page.waitForFunction((target) => Math.abs(NMS.swimState().phase - target) < 0.04,
        phase, { timeout: 8000 }).catch(() => {});
      await page.screenshot({ path: join(shotsDir, `07-crawl-${Math.round(phase * 100)}.png`) });
    }
  }
  await page.keyboard.up('ShiftLeft');
  await page.keyboard.up('KeyW');

  // no way under: crouch, jump (which fires the suit's jets and lifts the swimmer out), looking straight down
  await page.keyboard.down('KeyC');
  await page.keyboard.down('Space');
  await page.evaluate(() => NMS.lookPitch(-80));
  const duck = await watchSwim(1800);
  await page.keyboard.up('Space');
  await page.keyboard.up('KeyC');
  await page.evaluate(() => NMS.lookPitch(80));
  check(duck.minEye > 0.05 && !duck.underwater && (duck.last.swimming || duck.maxEye > 0.6),
    `crouch and jump keys cannot take the swimmer under (eye ${duck.minEye.toFixed(2)}–${duck.maxEye.toFixed(2)} m)`);
  await page.waitForFunction(() => NMS.swimState().swimming, null, { timeout: 20000 }).catch(() => {});

  if (shotsDir && await page.evaluate(() => typeof NMS.inspectExplorer === 'function')) {
    await page.keyboard.down('KeyW');
    for (const [name, view] of [
      ['08-observer-side', { azimuth: 1.45, distance: 3.2, side: 0, rise: 0.5, height: 1.5 }],
      ['09-observer-rear', { azimuth: 0.35, distance: 3.4, side: 0.4, rise: 1.3, height: 1.4 }],
    ]) {
      await page.evaluate((v) => NMS.inspectExplorer(v), view);
      await page.waitForTimeout(700);
      await shot(name);
      await page.waitForTimeout(450);
      await shot(`${name}-b`);
    }
    await page.keyboard.down('ShiftLeft');
    await page.waitForTimeout(1400);
    await shot('10-observer-crawl');
    await page.waitForTimeout(260);
    await shot('10-observer-crawl-b');
    await page.keyboard.up('ShiftLeft');
    await page.keyboard.up('KeyW');
    await page.evaluate(() => NMS.inspectExplorer(null));
  }

  // ---- back aboard by the slipway -------------------------------------------
  await page.evaluate((dir) => NMS.swim(0, { dir, aft: 26 }), oceanDir);
  await frames(20);
  await shot('11-approach-ship');
  await page.keyboard.down('KeyW');
  await page.keyboard.down('ShiftLeft');
  const rampPrompt = await page.waitForFunction(
    () => document.body.innerText.includes('打开尾舱门'), null, { timeout: 40000 }).then(() => true, () => false);
  check(rampPrompt, 'swimming up to the stern offers the ramp');
  await page.keyboard.press('KeyF');
  await page.waitForTimeout(2500);
  await shot('11b-ramp-down');
  const boarded = await page.waitForFunction(() => NMS.state === 'shipwalk', null, { timeout: 60000 })
    .then(() => true, () => false);
  await page.keyboard.up('ShiftLeft');
  await page.keyboard.up('KeyW');
  check(boarded, `swimming onto the lowered ramp boards the floating ship (state ${await page.evaluate(() => NMS.state)}, ${(await page.evaluate(() => NMS.shipDistance())).toFixed(1)} m)`);
  await shot('12-aboard');

  // ---- and back down it into the water ---------------------------------------
  await page.keyboard.down('KeyS');
  const backIn = await page.waitForFunction(
    () => NMS.state === 'walk' && NMS.swimState().swimming, null, { timeout: 60000 }).then(() => true, () => false);
  const wet = await watchSwim(2500);
  await page.keyboard.up('KeyS');
  check(backIn && wet.minEye > 0.05 && !wet.underwater,
    `backing down the ramp walks into the water and floats (state ${await page.evaluate(() => NMS.state)}, eye ≥ ${wet.minEye.toFixed(2)} m)`);
  if (wet.minEye <= 0.05) console.log('  lowest', JSON.stringify(wet.lowest));
  await shot('13-off-the-ramp');

  // ---- T: the ship comes to the swimmer and sets down on the water -----------
  await page.evaluate((dir) => NMS.swim(0, { dir, aft: 480, away: true }), oceanDir);
  await frames(20);
  const far = await page.evaluate(() => NMS.shipDistance());
  await page.keyboard.press('KeyT');
  const called = await page.waitForFunction(() => NMS.shipLandingState().recallInFlight, null, { timeout: 10000 })
    .then(() => true, () => false);
  await page.waitForFunction(() => !NMS.shipLandingState().recallInFlight, null, { timeout: 120000 }).catch(() => {});
  await page.waitForTimeout(1500);
  const recalled = await page.evaluate(() => ({ ...NMS.shipLandingState(), distance: NMS.shipDistance(), swim: NMS.swimState() }));
  check(called && recalled.afloat && !recalled.hoverMode && recalled.distance < 75 && recalled.gearT < 0.1
    && recalled.swim.swimming && !recalled.swim.underwater,
    `T brings the ship from ${far.toFixed(0)} m to float beside the swimmer (${recalled.distance.toFixed(0)} m, afloat ${recalled.afloat}, hover ${recalled.hoverMode})`);
  await shot('14-recalled');

  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`);
} catch (error) {
  failures++;
  console.error(error);
} finally {
  await browser.close();
  server.close();
}
if (failures) {
  console.error(`${failures} water check(s) failed`);
  process.exit(1);
}
console.log('water checks passed');
