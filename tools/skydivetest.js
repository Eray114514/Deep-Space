// End-to-end browser verification for:
//   1. 3-pad tripod sloped landing + telescopic gear pistons (zero floating pads)
//   2. Rugged/steep terrain rejection -> Hover -> HALO skydive -> Parafoil canopy -> PAC-9 draw
//   3. Unmanned hover ship auto-departure to orbital standby
//   4. Out-of-sight cinematic fly-in recall (T): Steep-slope Hot Extraction hover & flat-pad open-ramp landing
//
//   node tools/skydivetest.js [--gpu]
import { mkdir } from 'node:fs/promises';
import { startServer } from './server.js';
import { launchTestBrowser, patience } from './test-renderer.js';


const gpu = process.argv.includes('--gpu') || !!process.env.SHIP_GPU;
const OUT = process.env.SHOTS || 'screenshots/skydive';
await mkdir(OUT, { recursive: true });

const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.setDefaultTimeout(30000 * patience);

const errors = [];
const shaderErrors = [];
let failures = 0;
const check = (ok, label) => {
  console.log(`${ok ? '✓' : '✗'} ${label}`);
  if (!ok) failures++;
};

page.on('pageerror', (e) => {
  errors.push(String(e));
  console.error('PAGEERROR:', String(e).split('\n')[0]);
});
page.on('console', (m) => {
  const t = m.text();
  if (m.type() === 'error') console.error('CONSOLE:', t.slice(0, 300));
  if (/WebGLProgram|shader error|INVALID_OPERATION/i.test(t)) shaderErrors.push(t);
});

// The ground's own shader takes the card seconds to build. The start builds it, and
// a second form of it, asked for when something lands or walks, holds the picture.
await page.addInitScript(() => {
  const forms = window.__groundForms = new Set(), device = globalThis.GPUDevice?.prototype, long = new WeakSet();
  if (!device) return;
  const { createShaderModule } = device;
  device.createShaderModule = function (from) {
    const made = createShaderModule.call(this, from);
    if (from.code.length > 400000) long.add(made);
    return made;
  };
  for (const name of ['createRenderPipeline', 'createRenderPipelineAsync']) {
    const create = device[name];
    device[name] = function (from) {
      if (from.fragment && !/depth$/.test(from.label) && long.has(from.vertex.module)) {   // (what only draws depth is quick to build)
        forms.add(`${from.label} ${JSON.stringify(from.vertex.constants ?? {})} ${from.vertex.buffers.map((b) => b?.arrayStride).join()}`);
      }
      return create.call(this, from);
    };
  }
});

async function shot(name) {
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log(`  [shot] ${OUT}/${name}.png`);
}

try {
  await page.goto(`http://127.0.0.1:${port}/?nolock=1&nohero=1&post=0&farflora=0&buildms=25`);
  await page.waitForFunction('window.NMS?.booted', null, { timeout: 90000 * patience });
  console.log('booted');

  // Locate:
  //   (A) a moderate 7°..13° dry sunlit slope (should allow tripod landing with 0 floating!)
  //   (B) a genuinely steep > 22° sunlit mountain slope (should reject landing -> hover skydive!)
  const sites = await page.evaluate(() => {
    const THREE = NMS._THREE;
    const p = NMS._planet(0);
    const sv = new THREE.Vector3();
    const se1 = new THREE.Vector3();
    const se2 = new THREE.Vector3();
    const e1 = new THREE.Vector3();
    const e2 = new THREE.Vector3();
    const sampleSlopeDeg = (dir, span = 8) => {
      if (Math.abs(dir.y) < 0.93) se1.set(dir.z, 0, -dir.x).normalize();
      else se1.set(0, -dir.z, dir.y).normalize();
      se2.crossVectors(dir, se1).normalize();
      const hX1 = p.height(sv.copy(dir).addScaledVector(se1, span / p.R).normalize(), p.fullMaxFreq);
      const hX0 = p.height(sv.copy(dir).addScaledVector(se1, -span / p.R).normalize(), p.fullMaxFreq);
      const hZ1 = p.height(sv.copy(dir).addScaledVector(se2, span / p.R).normalize(), p.fullMaxFreq);
      const hZ0 = p.height(sv.copy(dir).addScaledVector(se2, -span / p.R).normalize(), p.fullMaxFreq);
      const grad = Math.hypot((hX1 - hX0) / (2 * span), (hZ1 - hZ0) / (2 * span));
      return (Math.atan(grad) * 180) / Math.PI;
    };

    let moderate = null;
    let steep = null;
    const cand = new THREE.Vector3();
    const N = 24000;
    for (let k = 0; k < N && (!moderate || !steep); k++) {
      const y = 1 - (2 * (k + 0.5)) / N;
      const r = Math.sqrt(1 - y * y), ga = k * 2.399963229728653;
      cand.set(Math.cos(ga) * r, y, Math.sin(ga) * r);
      if (cand.dot(p.sunDirLocal) < 0.25) continue;
      const h = p.height(cand, p.fullMaxFreq);
      if (p.hasLiquid && h < p.seaLevel + 35) continue;
      const deg = sampleSlopeDeg(cand, 9);

      if (!moderate && deg >= 7.0 && deg <= 11.5) {
        const deg2 = sampleSlopeDeg(cand, 32);
        if (deg2 >= 6.5 && deg2 <= 12.0) moderate = { dir: cand.toArray(), deg };
      }
      if (!steep && deg >= 22.0 && sampleSlopeDeg(cand, 90) >= 19.5) {
        // Ensure an entire 110 m mountainside around this point is > 17.5° steep
        let allSteep = true;
        if (Math.abs(cand.y) < 0.93) e1.set(cand.z, 0, -cand.x).normalize();
        else e1.set(0, -cand.z, cand.y).normalize();
        e2.crossVectors(cand, e1).normalize();
        for (const rad of [24, 52, 82, 110]) {
          for (let a = 0; a < 10; a++) {
            const ang = (a / 10) * Math.PI * 2;
            const sub = cand.clone()
              .addScaledVector(e1, (Math.cos(ang) * rad) / p.R)
              .addScaledVector(e2, (Math.sin(ang) * rad) / p.R)
              .normalize();
            if (sampleSlopeDeg(sub, 8) < 17.5) { allSteep = false; break; }
          }
          if (!allSteep) break;
        }
        if (allSteep) steep = { dir: cand.toArray(), deg };
      }
    }
    return { moderate, steep };
  });

  console.log('sites:', JSON.stringify(sites));
  check(Boolean(sites.moderate), `found moderate slope test site (${sites.moderate?.deg?.toFixed(1)}°)`);
  check(Boolean(sites.steep), `found steep rugged mountainside test site (${sites.steep?.deg?.toFixed(1)}°)`);

  // =========================================================================
  // 1. Moderate slope landing: verify tripod tilt + zero floating gear pads!
  // =========================================================================
  await page.evaluate((dir) => {
    const THREE = NMS._THREE;
    const p = NMS._planet(0);
    const groundR = p.surfaceRadius(new THREE.Vector3(...dir));
    NMS.teleport(0, (groundR + 130 - p.R) / p.R, { dir, horizon: true, pitch: -0.14 });
    NMS.shipViewDebug.setViewMode('chase');
  }, sites.moderate.dir);
  await page.waitForTimeout(350);
  // (the flight captions say it; the button is only for a touch screen)
  const offered = (words) => page.waitForFunction((words) => [...document.querySelectorAll('.hc-action, #land-btn:not(.hidden)')]
    .some((el) => el.textContent.includes(words)), words, { timeout: 20000 * patience }).then(() => true, () => false);
  check(await offered('着陆'), 'moderate slope offers normal landing');

  await page.keyboard.press('KeyL');
  await page.waitForFunction('NMS.state === "landed"', null, { timeout: 60000 * patience });
  if (await page.evaluate('NMS.shipViewState().viewMode !== "chase"')) await page.keyboard.press('KeyV');
  await page.waitForFunction('NMS.shipViewState().viewMode === "chase" && NMS.shipViewState().parkedCamBlend >= 0.99', null, { timeout: 25000 * patience });
  await page.waitForTimeout(450);
  const forms = await page.evaluate('[...__groundForms]');
  // (from orbit and far off it has short programs of its own, by other names)
  const names = forms.map((form) => form.split(' ')[0]);
  check(new Set(names).size === names.length, `each of the ground's programs is built in one form (${forms.join(' | ') || 'none'})`);

  const slopedLand = await page.evaluate(() => {
    const THREE = NMS._THREE;
    const { ship } = NMS._internals;
    const sphereUp = ship.parkedLocal.clone().normalize();
    const shipUp = new THREE.Vector3(0, 1, 0).applyQuaternion(ship.parkedLocalQuat).normalize();
    const tiltDeg = (Math.acos(Math.min(1, Math.max(-1, sphereUp.dot(shipUp)))) * 180) / Math.PI;
    return {
      tiltDeg: +tiltDeg.toFixed(2),
      landing: NMS.shipLandingState(),
    };
  });
  console.log('slopedLand:', JSON.stringify(slopedLand));
  check(slopedLand.tiltDeg > 3.5, `ship tilts naturally with sloped ground (${slopedLand.tiltDeg}°)`);
  check(slopedLand.landing.padGaps.length === 3
      && slopedLand.landing.padGaps.every((g) => Math.abs(g) < 0.04),
    `all 3 landing-gear footpads sit flush on sloped terrain (< 4 cm gap): ${JSON.stringify(slopedLand.landing.padGaps)}`);
  await shot('01-sloped-tripod-landed');

  // Launch back to space
  await page.keyboard.press('Space');
  await page.waitForFunction('NMS.state === "space"', null, { timeout: 60000 * patience });

  // =========================================================================
  // 2. Steep mountainside (> 24°): reject landing -> Hover -> Open Ramp ->
  //    HALO Skydive -> Parafoil Canopy -> Touchdown + PAC-9 Draw!
  // =========================================================================
  await page.evaluate((dir) => {
    const THREE = NMS._THREE;
    const p = NMS._planet(0);
    const groundR = p.surfaceRadius(new THREE.Vector3(...dir));
    NMS.teleport(0, (groundR + 175 - p.R) / p.R, { dir, horizon: true, pitch: -0.16 });
    NMS.shipViewDebug.setViewMode('chase');
  }, sites.steep.dir);
  await page.waitForTimeout(400);

  check(await offered('贴地悬停'), 'steep mountainside switches L prompt to the hover over the slope');

  // With Shift she stops where she is, high enough to jump.
  await page.keyboard.press('Shift+KeyL');
  await page.waitForFunction('NMS.state === "landed"', null, { timeout: 60000 * patience });
  const hoverState = await page.evaluate(() => NMS.shipLandingState());
  check(hoverState.hoverMode === 'high' && hoverState.gearT < 0.08,
    `ship settles in level high-hover with landing gear stowed ${JSON.stringify(hoverState)}`);

  // Stand up (F), walk to cargo hold, open jump ramp (F), and leap out!
  await page.keyboard.press('KeyF');
  await page.waitForFunction('NMS.state === "shipwalk" && NMS.shipViewState().seatT >= 1', null, { timeout: 30000 * patience });
  await page.evaluate(() => {
    const sv = NMS._internals.shipView;
    sv.walkPos.set(0, 0, sv.def.dims.rampControlZ + 0.7);
    sv.walkYaw = Math.PI;
    sv.walkPitch = -0.22;
  });
  await page.waitForTimeout(200);
  await page.keyboard.press('KeyF');
  await page.waitForFunction('NMS.shipViewState().rampWalkable', null, { timeout: 30000 * patience });
  await shot('02-hover-ramp-abyss');

  await page.evaluate(() => {
    window.jumpTrace = { rise: 0, gripGap: 0, heldFrames: 0, minLeapSpan: Infinity, maxTumble: 0, blow: 0, upright: 9, beats: [] };
    const { scene, skydiveCtl } = NMS._internals, heard = skydiveCtl.onBeat;
    skydiveCtl.onBeat = (name, loud) => { jumpTrace.beats.push(name); heard?.(name, loud); };
    const sample = () => {
      const s = NMS.skydiveState();
      if (s.active) {
        jumpTrace.rise = Math.max(jumpTrace.rise, -s.sinkRate);
        jumpTrace.maxTumble = Math.max(jumpTrace.maxTumble, skydiveCtl.exitMotion().tip);
        const { jumper, toggles } = skydiveCtl.rig, [hL, hR] = jumper.grips;
        if (skydiveCtl.time > 0.05 && skydiveCtl.time < 0.55) jumpTrace.minLeapSpan = Math.min(jumpTrace.minLeapSpan, Math.abs(hR.p.x - hL.p.x));
        jumpTrace.blow = Math.max(jumpTrace.blow, skydiveCtl.shock);
        if (s.deployT > .3) jumpTrace.upright = Math.min(jumpTrace.upright, skydiveCtl.motion.torso);
        for (let i = 0; i < 2; i++) {
          if (!jumper.held[i] || s.deployT < .93) continue;
          const palm = skydiveCtl.rig.root.localToWorld(jumper.palms[i].clone());
          jumpTrace.gripGap = Math.max(jumpTrace.gripGap, palm.distanceTo(toggles[i].getWorldPosition(new NMS._THREE.Vector3())));
          jumpTrace.heldFrames++;
        }
      }
      if (s.deployT < 1) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await page.keyboard.down('ShiftLeft');
  await page.keyboard.down('KeyW');
  await page.waitForFunction('NMS.state === "skydive"', null, { timeout: 30000 * patience });
  await page.keyboard.up('KeyW');
  await page.keyboard.up('ShiftLeft');

  const freefall0 = await page.evaluate(() => NMS.skydiveState());
  check(freefall0.active && freefall0.phase === 'freefall' && freefall0.agl > 60
      && freefall0.handsVisible && !freefall0.canopyVisible,
    `running off open hover ramp enters seamless freefall ${JSON.stringify(freefall0)}`);
  // (the leap throws the hands forward: what is asked here is of the fall that follows)
  await page.waitForFunction('NMS._internals.skydiveCtl.time > 1.5 || NMS.state !== "skydive"', null, { timeout: 30000 * patience });
  // Verify freefall camera pitch/yaw decoupling: looking up or sideways does not drag hands with camera!
  const freefallLookCheck = await page.evaluate(() => {
    const THREE = NMS._THREE;
    const { scene, camera, skydiveCtl: ctl, skydiveViewCamera: cam } = NMS._internals;
    const syncPose = () => {
      ctl.updateQuat();
      ctl.syncRig(0);
      camera.quaternion.copy(ctl.planet.frameOrientation).multiply(ctl.quat);
      scene.updateMatrixWorld(true);
      cam.updateMatrixWorld(true);
    };
    const inCam = (p) => ctl.rig.root.localToWorld(p.clone()).applyMatrix4(new THREE.Matrix4().copy(cam.matrixWorld).invert());
    const handYInCam = () => inCam(ctl.rig.jumper.grips[1].p).y;
    const origPitch = ctl.pitch;
    const origYaw = ctl.yaw;
    ctl.pitch = -0.18;
    syncPose();
    const levelHandY = handYInCam();
    // Look sharply up (+60 deg): hands stay in belly pose below camera instead of rising skyward.
    NMS.lookPitch(60);
    syncPose();
    const lookupHandY = handYInCam();
    // Look down sharply (-75 deg): where the suit is open at the neck stays below the picture.
    ctl.pitch = -1.32;
    syncPose();
    const neck = inCam(ctl.rig.jumper.collar), neckBelow = Math.atan2(-neck.y, -neck.z) * 180 / Math.PI - cam.fov / 2;
    // Turn head +22 deg sideways: body heading lags independently of camera yaw.
    ctl.pitch = origPitch;
    ctl.yaw = origYaw;
    NMS.lookYaw(22);
    syncPose();
    const headYawAfter = (ctl.yaw - ctl.glideYaw) * 180 / Math.PI;
    ctl.yaw = origYaw;
    syncPose();
    return { levelHandY, lookupHandY, neckBelow, headYawAfter };
  });
  check(freefallLookCheck.lookupHandY < freefallLookCheck.levelHandY - 0.15
      && freefallLookCheck.neckBelow > 0
      && Math.abs(freefallLookCheck.headYawAfter - 22) < 1.5,
    `freefall hands stay anchored to body across up/down/yaw camera motion ${JSON.stringify(freefallLookCheck)}`);
  await page.evaluate('NMS.lookPitch(-35)');
  await page.waitForTimeout(700);
  await shot('03-skydive-freefall');

  await page.waitForFunction('NMS.skydiveState().sinkRate > 14');
  const freefallPeak = await page.evaluate(() => NMS.skydiveState());
  check(freefallPeak.airspeed > 14, `freefall builds downward airspeed (${freefallPeak.airspeed} m/s)`);

  // Deploy the parafoil canopy manually with Space!
  await page.keyboard.press('Space');
  await page.waitForFunction('NMS.skydiveState().phase === "canopy" && NMS.skydiveState().deployT > 0.65', null, { timeout: 20000 * patience });
  const canopyState = await page.evaluate(() => NMS.skydiveState());
  check(canopyState.canopyVisible && canopyState.handsVisible && !canopyState.aadTriggered,
    `manual deployment raises the nine-cell wing and keeps both gloves visible ${JSON.stringify(canopyState)}`);

  const yawStops = await page.evaluate(() => [360, -720, 26].map(delta => {
    NMS.lookYaw(delta);
    return NMS.skydiveState().headYaw * 180 / Math.PI;
  }));
  check(yawStops.every((angle, i) => Math.abs(angle - [26, -26, 0][i]) < .001),
    'canopy look stops on both sides and releases immediately on reversal');
  const pitchFloorOk = await page.evaluate(() => {
    const startPitch = NMS._internals.skydiveCtl.pitch;
    NMS.lookPitch(-300);
    const clamped = NMS._internals.skydiveCtl.pitch;
    NMS.lookPitch(Math.round((startPitch - clamped) * 180 / Math.PI));
    return Math.abs(clamped + 0.62) < 0.01;
  });
  check(pitchFloorOk, 'canopy downward look pitch is clamped at -0.62 rad');
  // Look up overhead to capture the inflated wing and the loaded line groups.
  await page.evaluate(() => {
    const sd = NMS._internals;
    NMS.lookPitch(120);
    void sd;
  });
  await page.waitForTimeout(300);
  await shot('04-parafoil-canopy-overhead');
  await page.waitForFunction('NMS.skydiveState().deployT === 1 && jumpTrace.heldFrames > 0');
  const trace = await page.evaluate(() => jumpTrace);
  check(trace.rise > 4 && trace.gripGap < .001 && trace.minLeapSpan < 0.55 && trace.maxTumble > 0.30,
    `ramp pushes off upward with forward leap throw, loops stay in the fists ${JSON.stringify(trace)}`);
  // (what the frames happened to catch of it: skydiveopeningtest.js has the whole curve)
  check(trace.blow > .6 && trace.upright < -.2 && trace.beats.filter((b) => b !== 'open').join(' ') === 'throw pin load slip slip slip tip tip loops',
    `one blow swings the jumper upright, and what is heard keeps its order ${trace.beats.join(' ')}`);

  // Look toward the mountain horizon (-6° pitch so peripheral risers/toggles + mountain both show) and bank right!
  await page.evaluate('NMS.lookPitch(-76)');
  await page.keyboard.down('KeyD');
  await page.waitForFunction('NMS.skydiveState().brakeRight > 0.8 && NMS.skydiveState().brakeLeft < 0.1');
  await shot('05-parafoil-glide-mountain');
  await page.keyboard.up('KeyD');

  // Hold W to swoop down faster to touchdown on the mountain!
  await page.keyboard.down('KeyW');
  await page.waitForFunction('NMS.state === "walk"', null, { timeout: 90000 * patience });
  await page.keyboard.up('KeyW');

  const postTouchdown = await page.evaluate(() => ({
    state: NMS.state,
    weapon: NMS.surfaceWeaponState(),
    shipLanding: NMS.shipLandingState(),
    landDip: NMS._internals.walkCtl.landDip,
    runOut: NMS._internals.walkCtl.runOut,
    collapsing: NMS.skydiveState().collapsing,
  }));
  check(postTouchdown.state === 'walk' && !postTouchdown.weapon.rendered && postTouchdown.weapon.equip === 'holstered'
      && (postTouchdown.landDip > 0.05 || postTouchdown.runOut > 0.05 || postTouchdown.collapsing),
    `parachute touchdown transitions seamlessly to walk with knee dip, run-out, canopy collapse and empty hands ${JSON.stringify(postTouchdown)}`);
  await page.waitForFunction(() => NMS._internals.skydiveCtl.holding === 0
      && Math.abs(NMS._internals.walkCtl.eyeHeight - NMS._internals.walkCtl.standEyeHeight) < 0.06,
    null, { timeout: 10000 * patience });
  const settled = await page.evaluate(() => { const { rig, lying } = NMS._internals.skydiveCtl, { x } = rig.cloth; let top = 0; for (let i = 1; i < x.length; i += 3) top = Math.max(top, x[i]); return { lying: !!lying, seen: rig.root.visible, layer: rig.root.layers.mask, top }; });
  check(settled.lying && settled.seen && settled.layer === 1, `the wing lies where the feet came down, a thing of the world ${JSON.stringify(settled)}`);
  check(true, 'hands let the loops go and knees recover to standing height');

  await page.waitForFunction('NMS.shipLandingState().orbitalStandby === true', null, { timeout: 30000 * patience });
  check(true, 'unmanned hover ship automatically seals ramp and climbs to orbital standby');

  // =========================================================================
  // 3. Stand on the steep (> 25°) mountainside and press T -> Out-of-sight
  //    fly-in Hot Extraction hover (`hoverMode === 'extract'`) -> sprint up
  //    open hovering ramp -> sit -> takeoff!
  // =========================================================================
  await page.keyboard.press('KeyG');
  await page.waitForFunction('NMS.surfaceWeaponState().equip === "ready"', null, { timeout: 25000 * patience });
  await page.evaluate((dirArr) => {
    const THREE = NMS._THREE;
    const { walkCtl, nav } = NMS._internals;
    const p = walkCtl.planet;
    const dir = new THREE.Vector3(...dirArr).normalize();
    const e1 = Math.abs(dir.y) < 0.93
      ? new THREE.Vector3(dir.z, 0, -dir.x).normalize()
      : new THREE.Vector3(0, -dir.z, dir.y).normalize();
    const e2 = new THREE.Vector3().crossVectors(dir, e1).normalize();
    const h0 = p.surfaceRadius(dir);
    let downhill = e1.clone();
    let bestDrop = -Infinity;
    for (let a = 0; a < 12; a++) {
      const ang = (a / 12) * Math.PI * 2;
      const candFwd = e1.clone().multiplyScalar(Math.cos(ang))
        .addScaledVector(e2, Math.sin(ang)).normalize();
      const drop = h0 - p.surfaceRadius(dir.clone().addScaledVector(candFwd, 12 / p.R).normalize());
      if (drop > bestDrop) {
        bestDrop = drop;
        downhill = candFwd;
      }
    }
    const pos = dir.clone().multiplyScalar(h0 + walkCtl.eyeHeight);
    walkCtl.enter(p, pos, downhill);
    p.localPositionToWorld(walkCtl.posLocal, nav.pos);
    nav.quat.copy(p.frameOrientation).multiply(walkCtl.quat);
  }, sites.steep.dir);
  await page.waitForTimeout(200);
  await page.keyboard.press('KeyT');
  check(await page.evaluate(() => NMS.shipLandingState().recallInFlight === true),
    'KeyT starts out-of-sight recall fly-in sequence');
  await page.waitForTimeout(1900);
  await page.evaluate('NMS.faceShip()');
  await page.waitForTimeout(250);
  await shot('06-recall-flyin');

  await page.waitForFunction('!NMS.shipLandingState().recallInFlight', null, { timeout: 60000 * patience });
  await page.evaluate('NMS.faceShip()');
  await page.waitForTimeout(300);
  const extractState = await page.evaluate(() => ({
    landing: NMS.shipLandingState(),
    shipView: NMS.shipViewState(),
    dist: NMS.shipDistance(),
  }));
  console.log('extractState:', JSON.stringify(extractState));
  check(extractState.landing.hoverMode === 'extract'
      && extractState.shipView.rampWalkable
      && extractState.dist < 30,
    `steep-cliff recall executes Hot Extraction Hover with open ramp (${extractState.landing.hoverMode}, dist=${extractState.dist.toFixed(1)} m)`);
  await shot('07-hot-extraction-hover');

  // Position right in front of the open extraction ramp tip and sprint up into the cabin!
  await page.evaluate(() => {
    const THREE = NMS._THREE;
    const { ship, walkCtl, nav, shipView } = NMS._internals;
    const planet = walkCtl.planet;
    const tip = shipView.rampTipLocal();
    const footLocal = new THREE.Vector3(0, 0, tip.z + 0.75)
      .applyQuaternion(ship.parkedLocalQuat).add(ship.parkedLocal);
    const dir = footLocal.clone().normalize();
    const groundR = planet.surfaceRadius(dir);
    const pos = dir.clone().multiplyScalar(groundR + walkCtl.eyeHeight);
    const toHold = new THREE.Vector3(0, 0, -1).applyQuaternion(ship.parkedLocalQuat)
      .projectOnPlane(dir).normalize();
    walkCtl.enter(planet, pos, toHold);
    planet.localPositionToWorld(walkCtl.posLocal, nav.pos);
    nav.quat.copy(planet.frameOrientation).multiply(walkCtl.quat);
  });
  await page.waitForTimeout(180);
  await page.keyboard.down('ShiftLeft');
  await page.keyboard.down('KeyW');
  await page.waitForFunction('NMS.state === "shipwalk"', null, { timeout: 30000 * patience });
  await page.keyboard.up('KeyW');
  await page.keyboard.up('ShiftLeft');
  check(await page.evaluate(() => {
    const w = NMS.surfaceWeaponState();
    return NMS.state === 'shipwalk' && (w.equip === 'holstering' || w.equip === 'holstered');
  }), 'running up recalled ramp boards seamlessly into shipwalk and auto-holsters PAC-9');

  await page.evaluate(() => window.NMS.shipViewDebug?.teleportNearSeat?.());
  await page.waitForTimeout(200);
  await page.keyboard.press('KeyF');
  await page.waitForFunction('NMS.state === "landed"', null, { timeout: 30000 * patience });
  await page.keyboard.press('Space');
  await page.waitForFunction('NMS.state === "space"', null, { timeout: 60000 * patience });
  check(true, 'seated pilot launches cleanly from recalled ship back into space');

  // =========================================================================
  // 4. Flat clearing recall (T): verify cloud-layer ordering during fly-in
  //    AND tripod-flush open-ramp landing!
  // =========================================================================
  await page.evaluate('NMS.land(0)');
  await page.waitForFunction('NMS.state === "walk"', null, { timeout: 30000 * patience });
  // Force heavy cloud cover overhead and move 95 m away so recall flies right across the clouds!
  await page.evaluate(() => {
    const THREE = NMS._THREE;
    const { walkCtl, nav } = NMS._internals;
    const p = walkCtl.planet;
    p.setWeatherFixture?.('cumulus');
    const up = walkCtl.posLocal.clone().normalize();
    const east = new THREE.Vector3(up.z, 0, -up.x).normalize();
    const farDir = up.clone().addScaledVector(east, 95 / p.R).normalize();
    const pos = farDir.clone().multiplyScalar(p.surfaceRadius(farDir) + walkCtl.eyeHeight);
    walkCtl.enter(p, pos, east);
    p.localPositionToWorld(walkCtl.posLocal, nav.pos);
    nav.quat.copy(p.frameOrientation).multiply(walkCtl.quat);
  });
  await page.waitForTimeout(250);
  await page.keyboard.press('KeyT');
  await page.waitForTimeout(1600);
  await page.evaluate('NMS.faceShip()');
  await page.waitForTimeout(150);
  const recallCloudOrder = await page.evaluate(() => {
    const { ship, nodePipeline } = NMS._internals;
    return {
      recallInFlight: NMS.shipLandingState().recallInFlight,
      foregroundOnly: ship.foregroundOnly,
      foregroundPassEnabled: nodePipeline.foregroundPass.enabled,
      clearDepth: nodePipeline.foregroundPass.clearDepth,
      liteCloudEnabled: Boolean(nodePipeline.cloudPass?.enabled),
    };
  });
  console.log('recallCloudOrder:', JSON.stringify(recallCloudOrder));
  check(recallCloudOrder.recallInFlight
      && recallCloudOrder.foregroundOnly === true
      && recallCloudOrder.foregroundPassEnabled === true
      && recallCloudOrder.clearDepth === false,
    `recalled ship renders after LiteCloudPass with scene-depth occlusion preserved ${JSON.stringify(recallCloudOrder)}`);
  await shot('09-recall-flyin-in-front-of-clouds');

  await page.waitForFunction('!NMS.shipLandingState().recallInFlight', null, { timeout: 60000 * patience });
  await page.evaluate('NMS.faceShip()');
  // (it can be boarded while its legs still give and come back)
  await page.waitForFunction(() => { const legs = NMS.shipLandingState().gearOffsets.join(), still = window.legsWere === legs; window.legsWere = legs; return still; }, null, { timeout: 15000, polling: 400 });
  const flatRecall = await page.evaluate(() => ({
    landing: NMS.shipLandingState(),
    shipView: NMS.shipViewState(),
    dist: NMS.shipDistance(),
  }));
  check(!flatRecall.landing.hoverMode
      && flatRecall.shipView.rampWalkable
      && flatRecall.landing.padGaps.every((g) => Math.abs(g) < 0.04),
    `flat clearing recall lands tripod-flush with open ramp facing player ${JSON.stringify(flatRecall)}`);
  await shot('08-recall-flat-open-ramp');
  await page.evaluate(() => NMS._planet(0).setWeatherFixture?.(null));

  // =========================================================================
  // 5. Ultra-low-altitude 3rd-person landing (~5 m AGL, nose pitched -20°):
  //    verify hull NEVER sinks underground and NEVER balloons upward!
  // =========================================================================
  await page.evaluate((dir) => {
    const THREE = NMS._THREE;
    const p = NMS._planet(0);
    const groundR = p.surfaceRadius(new THREE.Vector3(...dir));
    NMS.teleport(0, (groundR + 5.2 - p.R) / p.R, { dir, horizon: true, pitch: -0.35 });
    NMS.shipViewDebug.setViewMode('chase');
    NMS._internals.shipView.viewBlend = 0;
  }, sites.moderate.dir);
  await page.waitForTimeout(320);

  const preLandClearance = await page.evaluate(() => {
    const THREE = NMS._THREE;
    const { ship, nav } = NMS._internals;
    const p = NMS._planet(0);
    const hullLocal = p.worldPositionToLocal(nav.pos.clone().add(ship.group.position), new THREE.Vector3());
    const r = hullLocal.length();
    const dir = hullLocal.clone().multiplyScalar(1 / r);
    const bellyClearance = r - .32 - p.surfaceRadius(dir);
    return +bellyClearance.toFixed(3);
  });
  console.log('preLandClearance:', preLandClearance);
  check(preLandClearance >= 0.8,
    `3rd-person ground-effect keeps low-flying hull belly above ground before L (${preLandClearance} m belly clearance)`);

  // Put down this low the ship is thrown up by the cushion under it. A pilot lands from where
  // it has come to rest, and it has to: it keeps no speed it was only lent.
  const climb = () => page.evaluate(() => {
    const { nav } = NMS._internals;
    return nav.vel.dot(nav.pos.clone().sub(NMS._planet(0).posUniv).normalize());
  });
  let rest = await climb();
  for (let i = 0; i < 40 && Math.abs(rest) > 0.2; i++) { await page.waitForTimeout(200); rest = await climb(); }
  check(Math.abs(rest) <= 0.2, `a low flight left alone comes to rest over the ground (${rest.toFixed(2)} m/s up)`);

  // Sample hull belly clearance & 3 gear footpads on EVERY animation frame from KeyL to landed!
  const gearPads = await page.evaluate(async () => {
    const { GEAR_PADS, GEAR_GROUND_Y } = await import('/src/ship-landing.js');
    return GEAR_PADS.map(([x, z]) => [x, GEAR_GROUND_Y, z]);
  });
  const lowTracePromise = page.evaluate((pads) => new Promise((resolve) => {
    const THREE = NMS._THREE;
    const { ship, nav } = NMS._internals;
    const p = NMS._planet(0);
    const invFrame = p.frameOrientation.clone().invert();
    const bellySamples = [];
    const minPadSamples = [];
    // How fast it still goes up, to the moment the landing takes over.
    let rising = Math.max(0, nav.vel.dot(nav.pos.clone().sub(p.posUniv).normalize()));
    const tick = () => {
      invFrame.copy(p.frameOrientation).invert();
      const worldPos = ship.landingPose ? ship.landingPose.posUniv : nav.pos.clone().add(ship.group.position);
      const worldQuat = ship.landingPose ? ship.landingPose.quat : ship.group.quaternion;
      const hullLocal = p.worldPositionToLocal(worldPos, new THREE.Vector3());
      const localQuat = invFrame.clone().multiply(worldQuat).normalize();
      const r = hullLocal.length();
      const dir = hullLocal.clone().multiplyScalar(1 / r);
      if (!ship.landingPose) rising = Math.max(rising, nav.vel.dot(worldPos.clone().sub(p.posUniv).normalize()));
      bellySamples.push(+(r - .32 - p.surfaceRadius(dir)).toFixed(3));

      let minPad = Infinity;
      for (let i = 0; i < pads.length; i++) {
        const [px, py, pz] = pads[i];
        const pt = new THREE.Vector3(px, py + (ship.gearOffsets?.[i] || 0), pz)
          .applyQuaternion(localQuat).add(hullLocal);
        const pr = pt.length();
        const pdir = pt.clone().multiplyScalar(1 / pr);
        minPad = Math.min(minPad, pr - p.surfaceRadius(pdir));
      }
      minPadSamples.push(+minPad.toFixed(3));

      if (NMS.state === 'landed' && bellySamples.length > 5) {
        resolve({
          count: bellySamples.length, rising: +rising.toFixed(2),
          bellyFirst: bellySamples[0],
          bellyMin: Math.min(...bellySamples),
          bellyMax: Math.max(...bellySamples),
          padFirst: minPadSamples[0],
          padMin: Math.min(...minPadSamples),
          padMax: Math.max(...minPadSamples),
          padLast: minPadSamples[minPadSamples.length - 1],
        });
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }), gearPads);

  await page.keyboard.press('KeyL');
  await page.waitForTimeout(260);
  await shot('10-ultra-low-landing-start');
  const lowTrace = await lowTracePromise;
  console.log('lowTrace:', JSON.stringify(lowTrace));
  check(lowTrace.bellyMin >= 0.30
      && lowTrace.padMin >= -0.04 // a shoe may press this far into a slope before the leg takes its tilt
      && lowTrace.bellyMax <= lowTrace.bellyFirst + 2.5 + lowTrace.rising * 0.2 + lowTrace.rising ** 2 / 60,
    `ultra-low landing never sinks into terrain or balloons upward ${JSON.stringify(lowTrace)}`);

  // Both voluntary entries must work over the same terrain that accepted a
  // normal tripod landing earlier. Only the close approach has a landing hint.
  for (const [height, key] of [[7300, 'KeyL'], [130, 'Shift+KeyL']]) {
    await page.evaluate(({ dir, height }) => {
      const p = NMS._planet(0);
      const radius = p.surfaceRadius(new NMS._THREE.Vector3(...dir));
      NMS.teleport(0, (radius + height - p.R) / p.R, { dir, horizon: true });
      NMS.shipViewDebug.setViewMode('chase');
    }, { dir: sites.moderate.dir, height });
    await page.waitForFunction(h => Math.abs(NMS.alt() - h) < 5, height);
    if (height > 420) {
      await page.waitForFunction(() => document.getElementById('land-btn').classList.contains('hidden'));
      await page.evaluate(async () => {
        const { SHIP_INTERIOR_LAYER } = await import('/src/render-layers.js');
        const { ship, shipView } = NMS._internals;
        const trace = { tailClear: true, frames: 0, interiorReady: false };
        window.__hoverCameraTrace = trace;
        const sample = () => {
          if (NMS.state === 'landing') {
            const { p } = shipView.captureShipLocalCamera();
            trace.frames++;
            // Follow the expedition hull from its aft fin across the roof to the glazing.
            if (p.z >= 4.34 && p.z <= 10.05 && p.y < 5.9) trace.tailClear = false;
            if (p.z > -6.6 && p.z < 4.34 && p.y < 4.78) trace.tailClear = false;
            if (shipView.viewMode === 'chase' && p.z > -11.6 && p.z < -6.6 && p.y < 4.30) {
              trace.interiorReady ||= !ship.separateInterior
                || NMS._pipeline.foregroundPass.layers.includes(SHIP_INTERIOR_LAYER);
            }
          }
          if (NMS.state !== 'landed') requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      });
    }
    const hoverStartMs = Date.now();
    await page.keyboard.press(key);
    if (height === 130) {
      await page.keyboard.press('KeyF');
      await page.waitForFunction('NMS.state === "shipwalk"');
      check(await page.evaluate(h => NMS.shipLandingState().hoverMode === 'high' && Math.abs(NMS.alt() - h) < 12, height),
        'stand input during hover capture carries through to the cabin at the held altitude');
      continue;
    }
    await page.waitForFunction('NMS.state === "landed"', null, { timeout: 60000 * patience });
    const hoverElapsedMs = Date.now() - hoverStartMs;
    const hoverCamera = await page.evaluate(() => window.__hoverCameraTrace);
    check(hoverCamera.frames > 5 && hoverCamera.tailClear && hoverCamera.interiorReady
        && await page.evaluate(() => NMS.shipViewState().viewMode === 'cockpit'),
      `hover push clears the hull and enters through the overhead canopy into a visible cockpit ${JSON.stringify(hoverCamera)}`);
    check(await page.evaluate(h => NMS.shipLandingState().hoverMode === 'high'
        && Math.abs(NMS.alt() - h) < 12
        && !NMS.surfaceGameplayState().campDeployed
        && NMS._internals.ship.foregroundOnly === true, height) && hoverElapsedMs < 5000,
      `voluntary hover preserves ${height} m over landable terrain without ground-camp stall (${hoverElapsedMs} ms)`);
    await page.keyboard.press('KeyV');
    await page.evaluate(() => { NMS._internals.shipView.parkedOrbitYaw = 0.8; });
    await page.keyboard.down('KeyW');
    await page.waitForFunction('NMS.state === "space"');
    await page.keyboard.up('KeyW');
    check(await page.evaluate(h => Math.abs(NMS.alt() - h) < 15
        && !NMS.shipLandingState().hoverMode
        && Math.abs(NMS._internals.shipView.parkedOrbitYaw) < 1e-4, height),
      'forward input releases high hover at the held altitude from chase/orbited view');
  }

  check(errors.length === 0, `no page errors ${JSON.stringify(errors.slice(0, 3))}`);
  check(shaderErrors.length === 0, `no shader errors ${JSON.stringify(shaderErrors.slice(0, 3))}`);
} finally {
  await browser.close();
  server.close();
}

console.log(errors.length || shaderErrors.length || failures
  ? `DONE: ${failures} check failure(s), ${errors.length} page error(s), ${shaderErrors.length} shader error(s)`
  : 'DONE - all tripod landing, skydive, parafoil and recall checks passed');
process.exit(errors.length || shaderErrors.length || failures ? 1 : 0);
