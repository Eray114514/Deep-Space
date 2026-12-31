import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from './server.js';
import { launchTestBrowser, openTestGame } from './test-renderer.js';

const out = join(tmpdir(), 'deep-space-ship-transitions');
await mkdir(out, { recursive: true });
const label = process.env.TRANSITION_CAPTURE || 'current';
const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
page.setDefaultTimeout(150000);   // (a slow machine draws few frames in that)
const errors = [];
page.on('pageerror', err => errors.push(err.message));
page.on('console', message => {
  if (message.type() === 'error' && /shader|webgpu|webgl/i.test(message.text())) errors.push(message.text());
});
const inTakeoff = () => NMS.state === 'takeoff';
const inFlight = () => NMS.state === 'space';
const inParkedChase = () => NMS.state === 'landed' && NMS.shipViewState().viewMode === 'chase';
const distance = (a, b) => Math.hypot(...a.map((value, i) => value - b[i]));

// A landing seen from outside: the hull is braked and set down, not dropped, no
// part of it goes underground, and the camera never cuts or sinks into the soil.
function checkDescent(frames) {
  const descent = frames.filter(f => f.state === 'landing');
  assert.ok(descent.length > 60, 'the descent was sampled');
  assert.ok(descent.every(f => f.view === 'chase'), 'the view stays outside the ship');
  const last = descent.at(-1), first = descent[0], took = last.time - first.time;
  assert.ok(took > 5 && took < 40, `the ship takes its time to come down (${took.toFixed(1)} s)`);
  assert.ok(Math.min(...descent.map(f => f.clearance)) > -0.05, 'no part of the hull goes through the ground');
  assert.ok(Math.min(...descent.map(f => f.cameraHeight)) > 1, 'the camera stays above the ground');
  // vertical speed over a quarter of a second, close to the ground and at the end
  const sink = (i) => {
    let j = i; while (j > 0 && descent[i].time - descent[j].time < 0.25) j--;
    return (descent[j].height - descent[i].height) / Math.max(0.05, descent[i].time - descent[j].time);
  };
  // The legs hang at full length until the ground takes them.
  const hang = Math.min(...descent.map(f => f.strut[1]));
  let touch = descent.length - 1; while (touch > 0 && descent[touch].strut[1] > hang + 0.03) touch--;
  assert.ok(touch > 0 && touch < descent.length - 1, 'the legs take the weight');
  assert.ok(sink(touch) < 1.8, `it is set down at walking speed (${sink(touch).toFixed(2)} m/s)`);
  assert.ok(Math.max(...descent.map(f => f.strut[1])) - Math.min(...descent.map(f => f.strut[1])) > 0.15, 'the struts travel under the load');
  assert.ok(Math.max(...descent.map(f => f.nose)) > 4, 'it noses up to brake');
  return { seconds: took, wall: last.wall - first.wall, touchdownSink: sink(touch), maxNose: Math.max(...descent.map(f => f.nose)) };
}

function launchBoundary(frames, after = 0) {
  const start = frames.findIndex((f, index) => index > after && f.state === 'takeoff');
  const end = frames.findIndex((f, index) => index > start && f.state === 'space');
  assert.ok(start > 0 && end > start + 5, 'liftoff was sampled through its handoff to flight');
  const boundary = (index) => ({
    framingStep: distance(frames[index].camera, frames[index - 1].camera),
    positionStep: distance(frames[index].pos, frames[index - 1].pos),
    angleStep: 2 * Math.acos(Math.min(1, Math.abs(frames[index].facing.reduce(
      (dot, value, i) => dot + value * frames[index - 1].facing[i], 0)))),
  });
  return { frames: end - start, start: boundary(start), handoff: boundary(end) };
}

try {
  await openTestGame(page, `http://127.0.0.1:${port}/?nolock=1&nohero=1&buildms=25`);
  await page.evaluate(() => {
    const THREE = NMS._THREE;
    const planet = NMS._planet(0);
    const axis = new THREE.Vector3();
    let best, bestScore = -Infinity;
    for (let i = 0; i < 2400; i++) {
      const y = 1 - 2 * (i + 0.5) / 2400;
      const r = Math.sqrt(1 - y * y), angle = i * 2.399963229728653;
      axis.set(Math.cos(angle) * r, y, Math.sin(angle) * r);
      const height = planet.height(axis, planet.fullMaxFreq);
      if (planet.hasLiquid && height < planet.seaLevel + 18) continue;
      const score = axis.dot(planet.sunDirLocal) * 10 - Math.abs(height - (planet.seaLevel || 0)) * 0.002;
      if (score > bestScore) { best = axis.toArray(); bestScore = score; }
    }
    const ground = planet.surfaceRadius(axis.fromArray(best));
    window.shipTransitionLandingDir = best;
    NMS.teleport(0, (ground + 145 - planet.R) / planet.R, { dir: best, horizon: true, pitch: -0.14 });
    NMS.shipViewDebug.setViewMode('chase');
  });
  await page.waitForTimeout(1400);

  await page.evaluate(() => {
    const { nav, camera, ship, shipView } = NMS._internals;
    const planet = NMS._planet(0);
    const frames = window.shipTransitionFrames = [];
    const V = NMS._THREE.Vector3, above = (p) => p.length() - Math.max(planet.surfaceRadius(p.clone().normalize()), planet.hasLiquid ? planet.seaRadius : 0);
    // Seconds of the game, which never moves on by more than a tenth in one frame.
    let clock = 0, before = performance.now();
    function record() {
      const now = performance.now(); clock += Math.min(.1, (now - before) / 1000); before = now;
      const pose = shipView.captureShipLocalCamera();
      const pos = planet.worldPositionToLocal(nav.pos.clone().add(camera.position));
      const hull = planet.worldPositionToLocal(nav.pos.clone().add(ship.group.position));
      const turn = planet.frameOrientation.clone().invert().multiply(ship.group.quaternion);
      const corners = [[0, -1.66, -17.7], [0, -1.33, 12.2], [7, -0.9, 18.1], [-7, -0.9, 18.1], [11.9, 0.3, 10.1], [-11.9, 0.3, 10.1]];
      frames.push({
        state: NMS.state, view: shipView.viewMode, zoom: shipView.chaseZoom,
        foreground: ship.foregroundOnly, sun: ship.sun.visible,
        lightError: ship.sun.target.position.distanceTo(ship.group.position),
        camera: pose.p.toArray(), facing: pose.q.toArray(), pos: pos.toArray(),
        time: clock, wall: now / 1000, height: above(hull), cameraHeight: above(pos), strut: [...(ship.gearOffsets || [0, 0, 0])],
        clearance: Math.min(...corners.map(c => above(new V(...c).applyQuaternion(turn).add(hull)))),
        nose: Math.asin(new V(0, 0, -1).applyQuaternion(turn).dot(hull.clone().normalize())) * 180 / Math.PI,
      });
      requestAnimationFrame(record);
    }
    requestAnimationFrame(record);
  });
  await page.keyboard.press('KeyL');
  await page.waitForFunction(() => NMS.state === 'landing' && NMS._internals.ship.parkAmt >= 0.50);
  await page.screenshot({ path: join(out, `${label}-01-approach.png`) });
  // Taking the picture can outlast the rest of the descent; the frames recorded above are what is checked.
  await page.waitForFunction(() => NMS.state === 'landed' || NMS._internals.ship.parkAmt >= 0.68);
  await page.screenshot({ path: join(out, `${label}-02-descent.png`) });
  await page.waitForFunction(() => NMS.state === 'landed');
  assert.equal(await page.evaluate(() => NMS._internals.ship.hoverMode), null, 'the fixture must touch down');
  assert.ok(await page.evaluate(inParkedChase), 'a landing watched from outside ends outside');
  // the camera walks back from where it stood
  await page.waitForFunction(() => NMS._internals.shipView.parkedCamBlend >= 1);
  await page.screenshot({ path: join(out, `${label}-02b-landed.png`) });
  await page.keyboard.press('Space');
  await page.waitForFunction(inTakeoff);
  await page.waitForFunction(() => NMS.state === 'space' || NMS._internals.ship.parkAmt < 0.2);
  await page.screenshot({ path: join(out, `${label}-03-liftoff.png`) });
  await page.waitForFunction(inFlight);
  await page.screenshot({ path: join(out, `${label}-04-flight.png`) });

  const groundFrames = await page.evaluate(() => window.shipTransitionFrames.length);
  await page.evaluate(() => {
    const { nav } = NMS._internals;
    const planet = NMS._planet(0), dir = window.shipTransitionLandingDir;
    const ground = planet.surfaceRadius(new NMS._THREE.Vector3(...dir));
    NMS.teleport(0, (ground + 1600 - planet.R) / planet.R, { dir, horizon: true });
    nav.vel.set(0, 0, 0);
  });
  await page.waitForFunction(() => NMS.alt() > 900);
  await page.keyboard.press('KeyL');
  await page.waitForFunction(() => NMS.state === 'landed' && NMS._internals.ship.hoverMode === 'high');
  await page.keyboard.press('KeyV');
  await page.waitForFunction(inParkedChase);
  await page.evaluate(() => {
    const { shipView } = NMS._internals;
    shipView.parkedOrbitYaw = 0.35;
    shipView.parkedOrbitPitch = 0.2;
    shipView.chaseZoom = 1.25;
  });
  // Allow the parked camera to present its orbited pose before launching.
  await page.waitForFunction(() => NMS._internals.shipView.captureShipLocalCamera().p.x > 8);
  await page.keyboard.press('Space');
  await page.waitForFunction(inTakeoff);
  await page.waitForFunction(inFlight);
  await page.screenshot({ path: join(out, `${label}-05-hover-release.png`) });

  const frames = await page.evaluate(() => window.shipTransitionFrames);
  const approachFrames = frames.slice(0, groundFrames).filter(f => f.state === 'landing' && f.view === 'chase');
  const report = {
    descent: checkDescent(frames.slice(0, groundFrames)),
    approachFrames: approachFrames.length,
    unlitFrames: approachFrames.filter(f => f.foreground !== f.sun).length,
    lightSwitches: approachFrames.filter((f, i) => i && f.foreground !== approachFrames[i - 1].foreground).map(f => f.height),
    maxLightError: Math.max(...approachFrames.filter(f => f.foreground).map(f => f.lightError)),
    groundLaunch: launchBoundary(frames),
    hoverRelease: launchBoundary(frames, groundFrames),
  };
  console.log(JSON.stringify(report, null, 2));
  assert.ok(report.approachFrames > 12, 'the exterior approach was sampled');
  assert.equal(report.unlitFrames, 0, 'the ship always has a light of its own or the world\'s');
  // One change, low over the pad: by then its own lamp has faded to the light of
  // the place, so the hull does not turn dark as it touches down.
  assert.ok(report.lightSwitches.length <= 1 && report.lightSwitches.every(h => h < 8), `the world's light takes over once and close to the ground (${report.lightSwitches})`);
  assert.ok(report.maxLightError < 1e-4, 'ship light and its shadow map follow the current hull pose');
  for (const launch of [report.groundLaunch, report.hoverRelease]) {
    assert.ok(launch.start.framingStep < 0.75 && launch.start.angleStep < 0.035, 'launch starts at the parked chase pose');
    assert.ok(launch.handoff.framingStep < 0.75 && launch.handoff.angleStep < 0.035, 'flight takes over without a framing cut');
  }
  assert.equal(frames.at(-1).zoom, 1.25, 'hover release preserves chase zoom');
  assert.deepEqual(errors, [], 'no rendering or runtime errors during the transition');
} finally {
  await browser.close();
  server.close();
}
