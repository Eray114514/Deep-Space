// Stage-1 HALCYON VII (ISOBATH) real-engine 12-scene capture harness.
// Invoked via `node tools/ship-shots.js --isobath [options]`.
//
// Captures all 12 scenarios required by docs/codex-task-ship-exterior.md §6:
//   01-03: real chase camera (noon atmosphere, sunset atmosphere, orbital space)
//   04-06: real ground eye-level walk around parked ship (front 3/4, side, rear 3/4)
//   07:    real ground eye-level standing in front of open ramp
//   08:    real cockpit first-person pilot view looking out
//   09-12: all four operational states (parked, hover, atmosphere, vacuum)
//   --shape-review adds a close chase and a terrain-level view 3 m from the shoulder.
//   17-20: optional ventral views using the flight free-look camera.
//   --with-hud also captures the flight views with instruments visible.
//
// Runs on system Chrome with WebGPU by default, records full per-shot engine
// state and screen-space framing checks to <out>/status.json, and generates
// side-by-side comparisons against test-results/ship-design/codex/ (read-only).
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { startServer } from './server.js';
import { VACUUM_SWEEP_DEG } from '../src/halcyon/ship/ships/halcyon.js';
import {
  launchHardwareBrowser,
  launchWebGPUHardwareBrowser,
  resolveSystemChromePath,
} from './browser.js';
import {
  buildComparisons,
  CODEX_DEFAULT_DIR,
  DEFAULT_OUT_DIR,
  ISOBATH_SCENES,
} from './ship-exterior-compare.js';

function parseIsobathArgs(argv) {
  const opt = (name, fallback) => {
    const idx = argv.indexOf(`--${name}`);
    return idx >= 0 && idx + 1 < argv.length ? argv[idx + 1] : fallback;
  };
  const finalReview = argv.includes('--final-review');
  const shapeReview = finalReview || argv.includes('--shape-review');
  const outDir = opt('out', process.env.SHOT_OUT || (finalReview ? 'test-results/ship-exterior-stage2' : shapeReview ? 'test-results/ship-exterior-facets' : DEFAULT_OUT_DIR));
  const codexDir = opt('codex', CODEX_DEFAULT_DIR);
  const renderer = opt('renderer', 'webgpu');
  if (!['webgpu', 'webgl'].includes(renderer)) {
    throw new Error(`Unsupported --renderer "${renderer}" (expected webgpu or webgl)`);
  }
  const width = Math.max(640, Number(opt('width', '1600')) || 1600);
  const height = Math.max(360, Number(opt('height', '900')) || 900);
  const onlyRaw = opt('only', '');
  const only = onlyRaw ? onlyRaw.split(',').map((s) => s.trim()).filter(Boolean) : null;
  const compare = !argv.includes('--no-compare');
  const overview = !argv.includes('--no-overview');
  return { outDir, codexDir, renderer, width, height, only, compare, overview, shapeReview, finalReview, diagnostics: !argv.includes('--no-diagnostics') };
}

async function launchIsobathBrowser(renderer) {
  const chromePath = resolveSystemChromePath();
  if (!chromePath) {
    throw new Error('System Chrome/Edge not found; isobath captures require system Chrome hardware GPU.');
  }
  if (renderer === 'webgpu') {
    const browser = await launchWebGPUHardwareBrowser({ headless: true });
    if (!browser) throw new Error('Failed to launch system Chrome for WebGPU.');
    return { browser, chromePath };
  }
  const browser = await launchHardwareBrowser({ executablePath: chromePath, headless: true });
  return { browser, chromePath };
}

async function waitSettle(page, extraMs = 2200) {
  const idle = await page.waitForFunction(() => window.NMS?.idle?.(), null, { timeout: 20000 })
    .then(() => true, () => false);
  await page.waitForTimeout(extraMs);
  return idle;
}

async function installRuntimeHelpers(page) {
  await page.evaluate(() => {
    const THREE = NMS._THREE;
    const { ship } = NMS._internals;

    // Non-intrusive pose hook: null by default so real chase, walk, cockpit,
    // parked, and hover modes run 100% unmodified. Only 11/12 dorsal planform
    // state shots activate it AFTER ship.update() finishes animating the hull.
    const originalUpdate = ship.update.bind(ship);
    window.__isobathPose = null;
    ship.update = (dt, nav, ...rest) => {
      originalUpdate(dt, nav, ...rest);
      const pose = window.__isobathPose;
      if (!pose) return;
      const camera = NMS._internals.camera;
      const q = pose.opticalFov ? camera.quaternion : nav.quat;
      const Q = q.constructor;
      const V = ship.group.position.constructor;
      const rad = Math.PI / 180;
      const rel = new Q().setFromAxisAngle(new V(1, 0, 0), pose.pitch * rad)
        .multiply(new Q().setFromAxisAngle(new V(0, 1, 0), pose.yaw * rad))
        .multiply(new Q().setFromAxisAngle(new V(0, 0, 1), (pose.roll || 0) * rad));
      ship.group.quaternion.copy(q).multiply(rel);
      ship.group.position.set(pose.right || 0, pose.up || 0, -pose.distance).applyQuaternion(q);
      if (pose.opticalFov) {
        ship.group.position.add(camera.position);
        camera.zoom = Math.tan(camera.fov * rad / 2) / Math.tan(pose.opticalFov * rad / 2);
        camera.updateProjectionMatrix();
      }
      ship.group.updateMatrixWorld(true);
    };

    const isFxMesh = (obj) => {
      const n = (obj.name || '').toLowerCase();
      const mn = (obj.material?.name || '').toLowerCase();
      if (/plume|halo|glow|strobe|barrier|beam|flare/.test(n) || /plume|halo|glow|barrier/.test(mn)) {
        return true;
      }
      if (obj.material?.blending === THREE.AdditiveBlending) return true;
      return false;
    };

    const shipLocalExtBounds = () => {
      const { ship: s } = NMS._internals;
      const root = s.ext?.group || s.group;
      s.group.updateMatrixWorld(true);
      const invShip = new THREE.Matrix4().copy(s.group.matrixWorld).invert();
      const box = new THREE.Box3();
      const corner = new THREE.Vector3();
      const meshBox = new THREE.Box3();
      const relMat = new THREE.Matrix4();
      root.traverse((obj) => {
        if (!obj.isMesh || !obj.visible || isFxMesh(obj)) return;
        const geo = obj.geometry;
        if (!geo) return;
        if (!geo.boundingBox) geo.computeBoundingBox();
        if (!geo.boundingBox || geo.boundingBox.isEmpty()) return;
        relMat.multiplyMatrices(invShip, obj.matrixWorld);
        meshBox.copy(geo.boundingBox).applyMatrix4(relMat);
        // Ignore stray huge helper geometry if any
        const sz = meshBox.getSize(corner);
        if (sz.length() > 120) return;
        box.union(meshBox);
      });
      if (box.isEmpty()) {
        box.set(new THREE.Vector3(-18.2, -1.6, -20.6), new THREE.Vector3(18.2, 4.2, 19.6));
      }
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      return {
        min: box.min.toArray(),
        max: box.max.toArray(),
        size: size.toArray(),
        center: center.toArray(),
      };
    };

    const computeFraming = (applicable = true) => {
      if (!applicable) return { applicable: false };
      const { ship: s, camera } = NMS._internals;
      const b = shipLocalExtBounds();
      s.group.updateMatrixWorld(true);
      camera.updateMatrixWorld(true);
      camera.updateProjectionMatrix();
      const v = new THREE.Vector3();
      const clip = new THREE.Matrix4();
      const projection = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      let inFront = true;
      for (const root of [s.ext.hull, ...s.ext.wings, s.ext.rampPivot, ...s.ext.gear]) {
        root.traverseVisible(obj => {
          const points = obj.geometry?.attributes.position;
          if (!points) return;
          clip.multiplyMatrices(projection, obj.matrixWorld);
          for (let i = 0; i < points.count; i++) {
            v.fromBufferAttribute(points, i).applyMatrix4(clip);
            if (v.z < -1 || v.z > 1) inFront = false;
            const x = (1 + v.x) * 0.5, y = (1 - v.y) * 0.5;
            minX = Math.min(minX, x); maxX = Math.max(maxX, x);
            minY = Math.min(minY, y); maxY = Math.max(maxY, y);
          }
        });
      }
      const widthPct = Math.max(0, (maxX - minX) * 100);
      const heightPct = Math.max(0, (maxY - minY) * 100);
      const cx = (minX + maxX) * 0.5;
      const cy = (minY + maxY) * 0.5;
      const clipped = !inFront || minX < 0.015 || maxX > 0.985 || minY < 0.015 || maxY > 0.985;
      return {
        applicable: true,
        inFront,
        clipped,
        boundsLocal: b,
        minX: +minX.toFixed(4),
        maxX: +maxX.toFixed(4),
        minY: +minY.toFixed(4),
        maxY: +maxY.toFixed(4),
        widthPct: +widthPct.toFixed(1),
        heightPct: +heightPct.toFixed(1),
        centerOffsetX: +(cx - 0.5).toFixed(3),
        centerOffsetY: +(cy - 0.5).toFixed(3),
      };
    };

    const collectShipExtTelemetry = () => {
      const { ship: s } = NMS._internals;
      return {
        exteriorProbe: [...s.exteriorMaterials].filter(m => m.name === 'basalt-lacquer').map(m => ({
          pmrem: m.envMap?.isPMREMTexture === true && m.envMap.isCubeTexture === true,
          intensity: m.envMapIntensity, coat: m.clearcoat, roughness: m.roughness,
        })),
        ssrEnabled: !!NMS._internals.nodePipeline?.indirectLight?.reflections,
        indirectFade: NMS._internals.nodePipeline?.indirectLight?.fade,
        mode: s.exteriorMode,
        sweepDeg: +s.sweepAngle.toFixed(2),
        radiatorOpen: +s.radiatorOpen.toFixed(3),
        liftOpen: +s.liftOpen.toFixed(3),
        airDensity: +s.airDensity.toFixed(4),
        enginePower: +s.enginePower.toFixed(3),
      };
    };

    const currentSunAltitudeDeg = (planetIndex = 0) => {
      const p = NMS._planet(planetIndex ?? 0);
      if (!p) return null;
      const { nav } = NMS._internals;
      const localUp = p.worldPositionToLocal(nav.pos, new THREE.Vector3()).normalize();
      const elev = THREE.MathUtils.clamp(localUp.dot(p.sunDirLocal), -1, 1);
      return +(Math.asin(elev) * 180 / Math.PI).toFixed(2);
    };

    const solveGroundDistance = (projWidth, targetFill = 0.66, minDist = 22, maxDist = 54) => {
      const { camera } = NMS._internals;
      const tanHalfV = Math.tan(camera.fov * Math.PI / 360);
      const tanHalfH = tanHalfV * camera.aspect;
      const d = (projWidth * 0.5) / Math.max(0.15, targetFill * tanHalfH);
      return THREE.MathUtils.clamp(d, minDist, maxDist);
    };

    // Place the real walking player on terrain around the parked ship at
    // ship-local (localX, localZ) looking toward ship-local (aimX, aimY, aimZ).
    const placeWalkerAtShipLocal = (localX, localZ, aimLocal = [0, 1.8, 0], rangeLocal = aimLocal) => {
      const { ship: s, walkCtl, nav } = NMS._internals;
      const planet = walkCtl.planet || s.parkedPlanet;
      if (!planet || !s.parkedLocal || !s.parkedLocalQuat) {
        throw new Error('Ship is not parked on a planet');
      }
      const worldTarget = new THREE.Vector3(localX, 0, localZ)
        .applyQuaternion(s.parkedLocalQuat)
        .add(s.parkedLocal);
      const dir = worldTarget.clone().normalize();
      const groundR = planet.surfaceRadius(dir);
      const eyeLocal = dir.clone().multiplyScalar(groundR + walkCtl.eyeHeight);

      const aimPlanetLocal = new THREE.Vector3(...aimLocal)
        .applyQuaternion(s.parkedLocalQuat)
        .add(s.parkedLocal);
      const toAim = aimPlanetLocal.clone().sub(eyeLocal);
      const up = dir.clone();
      const e1 = new THREE.Vector3();
      if (Math.abs(up.y) < 0.93) e1.set(up.z, 0, -up.x).normalize();
      else e1.set(0, -up.z, up.y).normalize();
      const e2 = new THREE.Vector3().crossVectors(up, e1);
      const fwdHoriz = toAim.clone().addScaledVector(up, -toAim.dot(up));
      if (fwdHoriz.lengthSq() < 1e-6) fwdHoriz.copy(e2);
      fwdHoriz.normalize();

      walkCtl.enter(planet, eyeLocal.clone(), fwdHoriz);
      walkCtl.yaw = Math.atan2(toAim.dot(e1), toAim.dot(e2));
      const dh = Math.hypot(toAim.dot(e1), toAim.dot(e2));
      walkCtl.pitch = THREE.MathUtils.clamp(Math.atan2(toAim.dot(up), Math.max(dh, 1)), -1.1, 0.85);
      walkCtl.hSpeed.set(0, 0, 0);
      walkCtl.vR = 0;
      walkCtl.grounded = true;
      walkCtl.update(0.001);
      planet.localPositionToWorld(walkCtl.posLocal, nav.pos);
      nav.quat.copy(planet.frameOrientation).multiply(walkCtl.quat);

      // Compute terrain clearance difference between walker ground and ship pad.
      const padR = s.parkedLocal.length();
      return {
        walkerDist: +new THREE.Vector3(...rangeLocal).applyQuaternion(s.parkedLocalQuat)
          .add(s.parkedLocal).distanceTo(eyeLocal).toFixed(2),
        groundDeltaM: +(groundR - padR).toFixed(2),
        eyeHeight: +walkCtl.eyeHeight.toFixed(2),
      };
    };

    // Place flight camera above planet 0 site with explicit sun elevation and
    // heading azimuth relative to sun (0 = into sun, 180 = sun behind).
    const placeAtmosphericFlight = ({
      siteDir,
      terrainRadius,
      clearanceM = 550,
      sunDeg = 55,
      headingFromSunDeg = 135,
      pitchRad = -0.10,
      forwardSpeed = 0,
    }) => {
      const p = NMS._planet(0);
      const { nav } = NMS._internals;
      const dirVec = new THREE.Vector3(...siteDir).normalize();
      NMS.teleport(0, (terrainRadius + clearanceM - p.R) / p.R, {
        dir: siteDir,
        horizon: true,
        pitch: pitchRad,
      });
      // Teleport bypasses the takeoff sequence that normally seals the door.
      // A ground review may have left it open in the preceding shot.
      NMS._internals.shipView.closeRamp();
      NMS.setLocalSunAltitude(0, sunDeg);
      // Re-aim heading cleanly relative to the updated local sun vector.
      const upLocal = dirVec.clone();
      const sunHoriz = p.sunDirLocal.clone().addScaledVector(upLocal, -p.sunDirLocal.dot(upLocal));
      if (sunHoriz.lengthSq() < 1e-5) {
        sunHoriz.set(upLocal.z, 0, -upLocal.x);
      }
      sunHoriz.normalize();
      const forwardLocal = sunHoriz.clone().applyAxisAngle(upLocal, headingFromSunDeg * Math.PI / 180).normalize();
      const rightLocal = new THREE.Vector3().crossVectors(forwardLocal, upLocal).normalize();
      const trueUp = new THREE.Vector3().crossVectors(rightLocal, forwardLocal).normalize();
      const basis = new THREE.Matrix4().makeBasis(rightLocal, trueUp, forwardLocal.clone().negate());
      const qLocal = new THREE.Quaternion().setFromRotationMatrix(basis);
      nav.quat.copy(p.frameOrientation).multiply(qLocal);
      nav.quat.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), pitchRad));
      if (forwardSpeed > 0) {
        const fwdWorld = new THREE.Vector3(0, 0, -1).applyQuaternion(nav.quat);
        nav.vel.copy(fwdWorld).multiplyScalar(forwardSpeed);
      } else {
        nav.vel.set(0, 0, 0);
      }
      NMS.shipViewDebug.setViewMode('chase');
      return true;
    };

    // Orient sun on the desired ship-local azimuth so the viewed side of the
    // parked ship is well-lit (avoiding flat silhouette backlight).
    const aimSunAtShipLocalDir = (sunDeg, shipLocalAzimuth) => {
      const { ship: s } = NMS._internals;
      if (!s.parkedLocalQuat) return NMS.setLocalSunAltitude(0, sunDeg);
      const hint = new THREE.Vector3(...shipLocalAzimuth).applyQuaternion(s.parkedLocalQuat).normalize();
      return NMS.setLocalSunAltitude(window.__groundIndex ?? 0, sunDeg, { azimuthHint: hint.toArray() });
    };

    const reviewOrbit = (side, height, aft) => {
      const sv = NMS._internals.shipView;
      const p = new THREE.Vector3(side, height, aft);
      const q = new THREE.Quaternion().setFromRotationMatrix(
        new THREE.Matrix4().lookAt(p, new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 1, 0))
      );
      sv.parkedChasePose = () => ({ p, q });
      sv.parkedCamBlend = 1;
    };

    window.__isobath = {
      reviewOrbit,
      shipLocalExtBounds,
      computeFraming,
      collectShipExtTelemetry,
      currentSunAltitudeDeg,
      solveGroundDistance,
      placeWalkerAtShipLocal,
      placeAtmosphericFlight,
      aimSunAtShipLocalDir,
    };
  });
}

async function ensureWeaponHolstered(page) {
  const cur = await page.evaluate(() => NMS.surfaceWeaponState());
  if (cur.equip !== 'holstered' || cur.rendered) {
    await page.keyboard.press('KeyG');
    await page.waitForFunction(() => {
      const w = NMS.surfaceWeaponState();
      return w.equip === 'holstered' && !w.rendered;
    }, null, { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(250);
  }
}

async function waitRampSettled(page, wantOpen) {
  await page.evaluate((open) => {
    const sv = NMS._internals.shipView;
    if (open) sv.openRamp();
    else sv.closeRamp();
  }, wantOpen);
  await page.waitForFunction((open) => {
    const sv = NMS._internals.shipView;
    const target = open ? Math.min(1, sv.rampMax ?? 1) : 0;
    return Math.abs(sv.rampT - target) < 0.015;
  }, wantOpen, { timeout: 20000 });
  await page.waitForTimeout(350);
}

// Record the normal player controls and the live mechanism positions. Site changes cut
// between the atmospheric, orbital and approach legs of the same recording.
async function recordFlightCycle(page, site, outDir) {
  await page.evaluate(() => {
    const stream = NMS._internals.renderer.domElement.captureStream(30);
    const rec = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8', videoBitsPerSecond: 7000000 });
    const chunks = [];
    rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = () => {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob(chunks, { type: 'video/webm' }));
      link.download = 'flight-cycle.webm';
      link.click();
      stream.getTracks().forEach(t => t.stop());
    };
    window.__finishCycle = () => rec.stop();
    rec.start(500);
  });
  const samples = [];
  const mark = async (label) => {
    const sample = await page.evaluate(() => ({
      ...window.__isobath.collectShipExtTelemetry(),
      state: NMS.state, gear: NMS.shipLandingState().gearT, ramp: NMS.shipViewState().rampT,
      time: performance.now(),
    }));
    samples.push({ label, ...sample });
    console.log('Film', label, sample.state, sample.mode, sample.gear, sample.ramp);
  };
  const wait = predicate => page.waitForFunction(predicate, null, { timeout: 65000 });
  await mark('parked');
  await page.waitForTimeout(1400);
  await waitRampSettled(page, false);
  await page.keyboard.press('Space');
  await wait(() => NMS.state === 'takeoff');
  await mark('liftoff');
  await wait(() => NMS._internals.ship.gearT < 0.75);
  await mark('gear-retracting');
  await wait(() => NMS.state === 'space');
  const flight = (clearanceM, pitchRad) => page.evaluate(({site, clearanceM, pitchRad}) => {
    window.__isobath.placeAtmosphericFlight({siteDir: site.dir, terrainRadius: site.terrainRadius,
      clearanceM, pitchRad, sunDeg: 36, headingFromSunDeg: 66});
    window.__isobathPose = { yaw: -35, pitch: 32, distance: 45, up: -1 };
  }, { site, clearanceM, pitchRad });
  await flight(700, -0.25);
  await wait(() => NMS._internals.ship.sweepAngle < 0.1 && NMS._internals.ship.gearT < 0.02);
  await mark('atmosphere');
  await flight(205000, -0.45);
  await wait(() => NMS._internals.ship.radiatorOpen > 0.99);
  await mark('vacuum');
  await page.keyboard.down('ShiftLeft');
  try {
    await wait(() => NMS._internals.ship.exteriorMode === 'boost' && NMS._internals.ship.radiatorOpen < 0.01);
    await mark('boost');
    await page.waitForTimeout(650);
  } finally { await page.keyboard.up('ShiftLeft'); }
  await flight(110, -0.08);
  await page.evaluate(() => { window.__isobathPose = null; });
  await page.waitForTimeout(650);
  await page.keyboard.press('KeyL');
  await wait(() => NMS.state === 'landing');
  await mark('approach');
  await wait(() => NMS.state === 'landed' && NMS._internals.ship.gearT > 0.98);
  await page.evaluate(() => {
    NMS.shipViewDebug.setViewMode('chase');
    window.__isobath.reviewOrbit(12, 4.5, 33);
  });
  await waitRampSettled(page, false);
  await page.waitForTimeout(700);
  await waitRampSettled(page, true);
  await mark('ramp-down');
  await page.waitForTimeout(1900);
  const downloading = page.waitForEvent('download');
  await page.evaluate(() => window.__finishCycle());
  await (await downloading).saveAs(path.join(outDir, 'flight-cycle.webm'));
  await writeFile(path.join(outDir, 'flight-cycle.json'), JSON.stringify(samples, null, 2));
}

async function captureShot(page, rawDir, scene, {
  settleMs = 2000,
  hudSheet = null,
  framingApplicable = true,
  extraInfo = {},
  warnings = [],
  statusShots,
  errors,
}) {
  const expectedMode = [3, 12, 17, 18, 20].includes(scene.index) ? 'vacuum'
    : scene.index === 10 ? 'hover' : [1, 2, 11, 13, 15, 16, 19].includes(scene.index) ? 'atmosphere' : 'parked';
  await page.waitForFunction(({ mode, vacuumSweep }) => {
    const s = NMS._internals.ship;
    // Parked wings stay spread in air. Match Ship.updateMotion on airless sites too.
    const target = s.airDensity <= 0.025 ? vacuumSweep : mode === 'hover' ? 10 : 0;
    return s.exteriorMode === mode && Math.abs(s.sweepAngle - target) < 0.1
      && (mode === 'parked' || mode === 'hover' || s.rampT < 0.01)
      && Math.abs(s.radiatorOpen - Number(mode === 'vacuum')) < 0.01
      && Math.abs(s.liftOpen - Number(mode === 'hover')) < 0.01;
  }, { mode: expectedMode, vacuumSweep: VACUUM_SWEEP_DEG }, { timeout: 30000 });
  const sceneIdle = await waitSettle(page, settleMs);
  if (scene.id === '14-shoulder-at-three-metres') {
    const eyeDistanceM = await page.evaluate((target) => {
      const { ship, walkCtl } = NMS._internals;
      if (NMS.state !== 'walk') throw new Error('Review eye left the outdoor walking camera');
      return new NMS._THREE.Vector3(...target).applyQuaternion(ship.parkedLocalQuat)
        .add(ship.parkedLocal).distanceTo(walkCtl.posLocal);
    }, extraInfo.target);
    if (Math.abs(eyeDistanceM - 3) > 0.04) throw new Error(`Outdoor eye drifted to ${eyeDistanceM} m`);
    extraInfo.eyeDistanceM = +eyeDistanceM.toFixed(3);
  }
  const outPath = path.join(rawDir, `${scene.id}.png`);
  await page.screenshot({ path: outPath });
  if (hudSheet) {
    await hudSheet.evaluate(style => { style.disabled = true; });
    try {
      await page.screenshot({ path: path.join(rawDir, `${scene.id}-hud.png`) });
    } finally {
      await hudSheet.evaluate(style => { style.disabled = false; });
    }
  }

  const telemetry = await page.evaluate(({ applicable }) => {
    const stats = NMS.stats();
    const landing = NMS.shipLandingState();
    const shipView = NMS.shipViewState();
    const inert = NMS.webgpuInert();
    return {
      rendererBackend: stats.rendererBackend,
      rendererRequested: stats.rendererRequested,
      gpu: stats.gpu,
      gameState: stats.state,
      viewMode: shipView.viewMode,
      alt: Math.round(stats.alt || 0),
      fov: +Number(stats.fov || 0).toFixed(2),
      calls: stats.calls,
      tris: stats.tris,
      fps: stats.fps,
      environment: stats.environment ? {
        atmosphere: +(stats.environment.atmosphere ?? 0).toFixed(3),
        day: +(stats.environment.day ?? 0).toFixed(3),
        sunset: +(stats.environment.sunset ?? 0).toFixed(3),
        skyIrradiance: +(stats.environment.skyIrradiance ?? 0).toFixed(3),
      } : null,
      sunAltitudeDeg: window.__isobath.currentSunAltitudeDeg(NMS._internals.ship.parkedPlanet ? window.__groundIndex : 0),
      landing,
      shipView,
      shipExt: window.__isobath.collectShipExtTelemetry(),
      framing: window.__isobath.computeFraming(applicable),
      inertMaterials: Object.keys(inert?.materials || {}),
    };
  }, { applicable: framingApplicable });

  const shotWarnings = [...warnings];
  if (telemetry.inertMaterials.length) {
    shotWarnings.push(`inertMaterials: ${telemetry.inertMaterials.join(',')}`);
    errors.push(`${scene.id}: inert materials ${telemetry.inertMaterials.join(',')}`);
  }
  if (telemetry.framing?.applicable) {
    if (!telemetry.framing.inFront) shotWarnings.push('ship behind camera');
    if (telemetry.framing.clipped) shotWarnings.push('ship clipped at frame edge');
  }

  const record = {
    id: scene.id,
    index: scene.index,
    group: scene.group,
    title: scene.title,
    codexFile: scene.codexFile,
    rawPath: outPath,
    ...telemetry,
    sceneIdle,
    extra: extraInfo,
    warnings: shotWarnings,
  };
  statusShots.push(record);

  const fStr = telemetry.framing?.applicable
    ? `hull=${telemetry.framing.widthPct}%x${telemetry.framing.heightPct}% clipped=${telemetry.framing.clipped}`
    : `view=${telemetry.viewMode}`;
  const warnStr = shotWarnings.length ? ` [WARN: ${shotWarnings.join('; ')}]` : '';
  console.log(
    `✓ [${String(scene.index).padStart(2, '0')}] ${scene.id}`
    + ` | ${telemetry.gameState}/${telemetry.viewMode}`
    + ` alt=${telemetry.alt}m sun=${telemetry.sunAltitudeDeg}° atmo=${telemetry.environment?.atmosphere}`
    + ` | ${fStr}${warnStr}`,
  );
  return record;
}

export async function runIsobathShots(argv = []) {
  const opts = parseIsobathArgs(argv);
  const rawDir = path.join(opts.outDir, 'raw');
  await mkdir(rawDir, { recursive: true });

  const wanted = opts.only?.length
    ? new Set(opts.only)
    : new Set(ISOBATH_SCENES.filter(s => s.index <= (opts.finalReview ? 15 : opts.shapeReview ? 14 : 12)).map(s => s.id));
  const sceneById = new Map(ISOBATH_SCENES.map((s) => [s.id, s]));
  const need = (id) => wanted.has(id);
  const needAny = (...ids) => ids.some((id) => wanted.has(id));

  const { server, port } = await startServer(0);
  const { browser, chromePath } = await launchIsobathBrowser(opts.renderer);
  const page = await browser.newPage({ viewport: { width: opts.width, height: opts.height } });

  const errors = [];
  page.on('pageerror', (e) => {
    const msg = String(e).split('\n')[0];
    errors.push(`PAGEERROR: ${msg}`);
    console.error('PAGEERROR:', msg);
  });
  page.on('console', (m) => {
    const txt = m.text();
    if (m.type() === 'error'
      || /GPUValidationError|Error while parsing WGSL|THREE\.WebGLProgram: Shader Error/.test(txt)) {
      errors.push(`CONSOLE: ${txt.slice(0, 300)}`);
      console.error('CONSOLE:', txt.slice(0, 300));
    }
  });

  const statusShots = [];
  let bootMeta = {};

  try {
    const url = `http://127.0.0.1:${port}/?nolock=1&nohero=1&renderer=${opts.renderer}&time=0&freeze=1`;
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.NMS?.booted, null, { timeout: 180000 });

    bootMeta = await page.evaluate(() => {
      NMS.setAdaptiveQualityLocked(true);
      NMS.resetAdaptiveQuality();
      NMS.setTimeFrozen(true);
      const s = NMS.stats();
      return {
        backend: s.rendererBackend,
        requested: s.rendererRequested,
        gpu: s.gpu,
        quality: s.quality,
        dpr: s.dpr,
        version: NMS.version,
      };
    });

    const expectedBackend = opts.renderer === 'webgl' ? 'webgl2' : 'webgpu';
    if (bootMeta.backend !== expectedBackend) {
      throw new Error(`Requested ${expectedBackend} but game booted on ${bootMeta.backend}`);
    }
    console.log(`Booted on ${bootMeta.backend} (${bootMeta.gpu || 'unknown GPU'}) via ${chromePath}`);

    const hideHud = await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
    const hudSheet = argv.includes('--with-hud') ? hideHud : null;
    await installRuntimeHelpers(page);

    // Establish a deterministic flat meadow site on planet 0 once so flight,
    // ground, cockpit, parked, and hover shots share a proven scenic backdrop.
    const site = await page.evaluate(() => {
      const ok = NMS.land(0, 0, 'meadow');
      if (!ok) throw new Error('NMS.land(0, 0, meadow) failed');
      const ref = NMS.referenceState();
      const len = Math.hypot(...ref.playerLocal);
      return {
        dir: ref.playerLocal.map((v) => v / len),
        terrainRadius: ref.terrainRadius,
      };
    });
    await page.waitForTimeout(800);

    // =========================================================================
    // GROUP 1: Real chase camera (01 noon, 02 sunset, 03 space)
    // =========================================================================
    if (needAny('01-chase-noon', '13-close-chase')) {
      await page.evaluate((s) => {
        window.__isobathPose = null;
        window.__isobath.placeAtmosphericFlight({
          siteDir: s.dir,
          terrainRadius: s.terrainRadius,
          clearanceM: 580,
          sunDeg: 58,
          headingFromSunDeg: 132,
          pitchRad: -0.10,
        });
      }, site);
      if (need('01-chase-noon')) await captureShot(page, rawDir, sceneById.get('01-chase-noon'), {
        hudSheet,
        settleMs: 3200,
        statusShots,
        errors,
      });
      if (need('13-close-chase')) {
        await page.evaluate(() => { window.__isobathPose = { yaw: 0, pitch: 0, distance: 34.0, up: -4.7 }; });
        await captureShot(page, rawDir, sceneById.get('13-close-chase'), { statusShots, errors });
        if (opts.renderer === 'webgpu' && opts.shapeReview) {
          const dir = path.join(opts.outDir, 'diagnostics');
          await mkdir(dir, { recursive: true });
          for (const mode of ['roughness', 'reflection']) {
            const frame = await page.evaluate(mode => {
              NMS._internals.nodePipeline.indirectLight.debug = mode;
              return NMS.frame();
            }, mode);
            await page.waitForFunction(f => NMS.frame() >= f + 24, frame);
            await page.screenshot({ path: path.join(dir, `13-${mode}.png`) });
          }
          await page.evaluate(() => { NMS._internals.nodePipeline.indirectLight.debug = null; });
        }
        await page.evaluate(() => { window.__isobathPose = null; });
      }
    }

    if (need('02-chase-sunset')) {
      await page.evaluate((s) => {
        window.__isobathPose = null;
        window.__isobath.placeAtmosphericFlight({
          siteDir: s.dir,
          terrainRadius: s.terrainRadius,
          clearanceM: 520,
          sunDeg: 5.5,
          headingFromSunDeg: 38,
          pitchRad: -0.06,
        });
      }, site);
      await captureShot(page, rawDir, sceneById.get('02-chase-sunset'), {
        hudSheet,
        settleMs: 3200,
        statusShots,
        errors,
      });
    }

    if (need('03-chase-space')) {
      await page.evaluate(s => {
        window.__isobathPose = null;
        const p = NMS._planet(0);
        window.__isobath.placeAtmosphericFlight({
          siteDir: s.dir, terrainRadius: p.R, clearanceM: p.R * 0.17,
          sunDeg: 61, headingFromSunDeg: 155, pitchRad: -0.48,
        });
      }, site);
      await captureShot(page, rawDir, sceneById.get('03-chase-space'), {
        hudSheet,
        settleMs: 3200,
        statusShots,
        errors,
      });
    }

    // =========================================================================
    // GROUP 2: Real ground eye-level walk around parked ship (04-07)
    //          + Cockpit FPV (08) + Parked State (09)
    // =========================================================================
    if (needAny('04-ground-front34', '05-ground-side', '06-ground-rear34', '07-ground-ramp-open', '08-cockpit-fpv', '09-state-parked', '14-shoulder-at-three-metres')) {
      await page.evaluate(() => {
        window.__isobathPose = null;
        const site = NMS.planets().find(p => p.type === 'ice' && !p.isMoon);
        window.__groundIndex = site?.i ?? 0;
        NMS.land(window.__groundIndex, 0, 'snow');
      });
      await page.waitForFunction(() => NMS.shipLandingState().gearT >= 0.98, null, { timeout: 15000 }).catch(() => {});
      await waitRampSettled(page, false);
      await ensureWeaponHolstered(page);

      // Measure actual hull dimensions (supports both old 36m ship and new 40.2m ISOBATH).
      const hullMeta = await page.evaluate(() => window.__isobath.shipLocalExtBounds());
      const hullLen = hullMeta.size[2];
      const hullWid = hullMeta.size[0];
      const centerZ = hullMeta.center[2];
      const centerY = Math.max(1.2, hullMeta.center[1] + 0.25);

      if (need('04-ground-front34')) {
        const extra = await page.evaluate(({ len, wid, cz, cy }) => {
          // Sun from front-port 3/4 so nose, canopy, and port flank are cleanly lit.
          window.__isobath.aimSunAtShipLocalDir(36, [-0.85, 0, -0.52]);
          const projW = len * 0.76 + wid * 0.48;
          const dist = window.__isobath.solveGroundDistance(projW, 0.68, 26, 46);
          const ang = -132 * Math.PI / 180; // front-port (-X, -Z) matching codex/04-approach.png
          return window.__isobath.placeWalkerAtShipLocal(
            Math.sin(ang) * dist,
            cz + Math.cos(ang) * dist,
            [0, cy, cz - 1.0],
          );
        }, { len: hullLen, wid: hullWid, cz: centerZ, cy: centerY });
        await captureShot(page, rawDir, sceneById.get('04-ground-front34'), {
          settleMs: 2600,
          extraInfo: extra,
          statusShots,
          errors,
        });
      }

      if (need('05-ground-side')) {
        const extra = await page.evaluate(({ len, cz, cy }) => {
          // Sun from port-front so the entire port profile & crease catch directional light.
          window.__isobath.aimSunAtShipLocalDir(36, [-0.92, 0, -0.38]);
          const dist = window.__isobath.solveGroundDistance(len * 1.04, 0.72, 28, 48);
          // Standing on port side (-X): nose is LEFT, tail is RIGHT (matches codex/05-ground.png).
          return window.__isobath.placeWalkerAtShipLocal(-dist, cz, [0, cy, cz]);
        }, { len: hullLen, cz: centerZ, cy: centerY });
        await captureShot(page, rawDir, sceneById.get('05-ground-side'), {
          settleMs: 2600,
          extraInfo: extra,
          statusShots,
          errors,
        });
      }

      if (need('06-ground-rear34')) {
        const extra = await page.evaluate(({ len, wid, cz, cy }) => {
          // Sun from rear-starboard 3/4 so stern shoulders & starboard flank are lit cleanly.
          window.__isobath.aimSunAtShipLocalDir(36, [0.85, 0, 0.52]);
          const projW = len * 0.74 + wid * 0.52;
          const dist = window.__isobath.solveGroundDistance(projW, 0.68, 26, 46);
          const ang = 42 * Math.PI / 180; // rear-starboard (+X, +Z) matching codex/01-stern.png
          return window.__isobath.placeWalkerAtShipLocal(
            Math.sin(ang) * dist,
            cz + Math.cos(ang) * dist,
            [0, cy, cz + 1.5],
          );
        }, { len: hullLen, wid: hullWid, cz: centerZ, cy: centerY });
        await captureShot(page, rawDir, sceneById.get('06-ground-rear34'), {
          settleMs: 2600,
          extraInfo: extra,
          statusShots,
          errors,
        });
      }

      if (need('07-ground-ramp-open')) {
        await waitRampSettled(page, true);
        const extra = await page.evaluate(() => {
          window.__isobath.aimSunAtShipLocalDir(34, [0.55, 0, 0.84]);
          const sv = NMS._internals.shipView;
          const tip = sv.rampTipLocal();
          const hingeZ = sv.def.dims?.rampHingeZ ?? 15.15;
          // Stand slightly off-center aft of the deployed ramp foot, looking up the ramp into the bay.
          const standX = 4.2;
          const standZ = Math.max(tip.z + 7.2, hingeZ + 11.5);
          const res = window.__isobath.placeWalkerAtShipLocal(standX, standZ, [0, 1.35, hingeZ + 0.8]);
          return { ...res, rampTipZ: +tip.z.toFixed(2), rampTipY: +tip.y.toFixed(2) };
        });
        await captureShot(page, rawDir, sceneById.get('07-ground-ramp-open'), {
          framingApplicable: false,
          settleMs: 2600,
          extraInfo: extra,
          statusShots,
          errors,
        });
      }

      if (need('14-shoulder-at-three-metres')) {
        await waitRampSettled(page, true);
        const info = await page.evaluate(() => {
          window.__isobath.aimSunAtShipLocalDir(34, [0.55, 0, 0.84]);
          const { ship } = NMS._internals;
          const T = NMS._THREE;
          const ray = new T.Raycaster();
          ray.layers.enableAll();
          ship.group.updateWorldMatrix(true, true);
          const origin = ship.group.localToWorld(new T.Vector3(4.85, 0.95, 27));
          const dir = new T.Vector3(0, 0, -1).transformDirection(ship.group.matrixWorld);
          ray.set(origin, dir);
          const hit = ray.intersectObject(ship.ext.hull, true)[0];
          if (!hit) throw new Error('Starboard tail cheek not found at camera target');
          const target = ship.group.worldToLocal(hit.point);
          // Measure to the cheek itself, looking slightly inboard to include
          // the open tread and the exhaust lip in the same human-eye frame.
          const aim = [target.x - 1.48, target.y, target.z - 0.60];
          let lo = 0, hi = 4;
          let sample;
          for (let i = 0; i < 14; i++) {
            const r = (lo + hi) / 2;
            sample = window.__isobath.placeWalkerAtShipLocal(
              target.x - 0.10 * r, target.z + 0.995 * r, aim, target.toArray(),
            );
            if (sample.walkerDist < 3) lo = r;
            else hi = r;
          }
          if (Math.abs(sample.walkerDist - 3) > 0.03) throw new Error('Cannot reach a 3 m eye-to-surface distance');
          return { ...sample, aim, target: target.toArray() };
        });
        await captureShot(page, rawDir, sceneById.get('14-shoulder-at-three-metres'), {
          framingApplicable: false, extraInfo: info, statusShots, errors,
        });
      }

      // Transition into real seated landed state for 08-cockpit-fpv and 09-state-parked.
      if (needAny('08-cockpit-fpv', '09-state-parked')) {
        // Move walker close enough to board cleanly, then board and sit in pilot chair.
        await page.evaluate(() => {
          const sv = NMS._internals.shipView;
          const tip = sv.rampTipLocal();
          window.__isobath.placeWalkerAtShipLocal(0, tip.z + 2.5, [0, 1.2, sv.def.dims?.rampHingeZ ?? 15.15]);
        });
        await page.waitForTimeout(250);
        const boarded = await page.evaluate(() => NMS.board());
        if (!boarded) throw new Error('NMS.board() returned false while transitioning to seated landed state');
        await page.waitForFunction(() => NMS.state === 'shipwalk', null, { timeout: 20000 });
        await page.evaluate(() => NMS.shipViewDebug.teleportNearSeat());
        await page.waitForTimeout(250);
        await page.keyboard.press('KeyF');
        await page.waitForFunction(
          () => NMS.state === 'landed' && NMS.shipViewState().seatT >= 0.999,
          null,
          { timeout: 30000 },
        );

        if (need('08-cockpit-fpv')) {
          await waitRampSettled(page, false);
          await page.evaluate(() => {
            window.__isobathPose = null;
            // Lit forward terrain & sky outside the canopy, with sun slightly off-axis so no harsh glare washout.
            window.__isobath.aimSunAtShipLocalDir(32, [-0.65, 0, -0.76]);
            NMS.shipViewDebug.setViewMode('cockpit');
            const sv = NMS._internals.shipView;
            sv.freeYaw = 0;
            sv.freePitch = 0;
          });
          await captureShot(page, rawDir, sceneById.get('08-cockpit-fpv'), {
            settleMs: 2600,
            framingApplicable: false,
            statusShots,
            errors,
          });
        }

        if (need('09-state-parked')) {
          await waitRampSettled(page, true);
          await page.evaluate(() => {
            window.__isobathPose = null;
            window.__isobath.aimSunAtShipLocalDir(38, [0.76, 0, 0.65]);
            NMS.shipViewDebug.setViewMode('chase');
            window.__isobath.reviewOrbit(23, 16, 29);
          });
          await captureShot(page, rawDir, sceneById.get('09-state-parked'), {
            settleMs: 3000,
            statusShots,
            errors,
          });
        }
      }
    }

    // =========================================================================
    if (argv.includes('--movie')) {
      if (!need('09-state-parked')) throw new Error('--movie requires the parked shot');
      await recordFlightCycle(page, site, opts.outDir);
    }

    // GROUP 4 (cont.): 10 Hover, 11 Atmosphere, 12 Vacuum
    // =========================================================================
    if (need('10-state-hover')) {
      await page.evaluate((s) => {
        window.__isobathPose = null;
        window.__isobath.placeAtmosphericFlight({
          siteDir: s.dir,
          terrainRadius: s.terrainRadius,
          clearanceM: 185,
          sunDeg: 22,
          headingFromSunDeg: 115,
          pitchRad: 0.0,
        });
      }, site);
      await page.waitForTimeout(500);
      await page.evaluate(() => NMS.tryLand({ hover: true }));
      await page.waitForFunction(
        () => NMS.state === 'landed' && NMS._internals.ship.hoverMode === 'high',
        null,
        { timeout: 45000 },
      );
      await page.evaluate(() => {
        window.__isobathPose = null;
        // Low-angle cross-sun illuminates the ventral belly and lift nozzles cleanly.
        window.__groundIndex = 0;
        window.__isobath.aimSunAtShipLocalDir(18, [0.75, 0, 0.66]);
        NMS.shipViewDebug.setViewMode('chase');
        window.__isobath.reviewOrbit(23, -15, 29);
      });
      await captureShot(page, rawDir, sceneById.get('10-state-hover'), {
        settleMs: 3800,
        statusShots,
        errors,
      });
    }

    if (need('11-state-atmosphere')) {
      await page.evaluate((s) => {
        window.__isobathPose = null;
        window.__isobath.placeAtmosphericFlight({
          siteDir: s.dir,
          terrainRadius: s.terrainRadius,
          clearanceM: 680,
          sunDeg: 44,
          headingFromSunDeg: 128,
          pitchRad: -0.14,
        });
      }, site);
      // Allow time for any atmospheric wing-unfold animation to reach steady state.
      await page.waitForTimeout(4500);
      await page.evaluate(() => {
        const b = window.__isobath.shipLocalExtBounds();
        const span = Math.max(b.size[0], b.size[2], 36.4);
        const dist = window.__isobath.solveGroundDistance(span * 1.15, 0.68, 52, 56);
        // High dorsal rear-starboard 3/4 matching codex/08-states.png bottom-left.
        window.__isobathPose = { yaw: -38, pitch: 48, roll: 0, distance: dist, right: 0, up: -1.0 };
      });
      await captureShot(page, rawDir, sceneById.get('11-state-atmosphere'), {
        settleMs: 2600,
        statusShots,
        errors,
      });
    }

    if (need('12-state-vacuum')) {
      await page.evaluate(s => {
        window.__isobathPose = null;
        const p = NMS._planet(0);
        window.__isobath.placeAtmosphericFlight({
          siteDir: s.dir, terrainRadius: p.R, clearanceM: p.R * 0.17,
          sunDeg: 61, headingFromSunDeg: 155, pitchRad: -0.48,
        });
      }, site);
      // Allow time for vacuum wing-sweep & dorsal radiator louver open animations.
      await page.waitForTimeout(5500);
      await page.evaluate(() => {
        const b = window.__isobath.shipLocalExtBounds();
        // Use the same distance scale as atmosphere so wing-sweep contraction reads 1:1.
        const span = Math.max(b.size[0], b.size[2], 36.4);
        const dist = window.__isobath.solveGroundDistance(span * 1.15, 0.68, 52, 56);
        // High dorsal rear-starboard 3/4 matching codex/08-states.png bottom-right.
        window.__isobathPose = { yaw: -38, pitch: 48, roll: 0, distance: dist, right: 0, up: -1.0 };
      });
      await captureShot(page, rawDir, sceneById.get('12-state-vacuum'), {
        settleMs: 2600,
        statusShots,
        errors,
      });
      await page.evaluate(() => { window.__isobathPose = null; });
    }

    if (need('15-stern-materials')) {
      await page.evaluate(site => {
        window.__isobath.placeAtmosphericFlight({ siteDir: site.dir, terrainRadius: site.terrainRadius,
          clearanceM: 620, sunDeg: 25, headingFromSunDeg: 14, pitchRad: -0.38 });
        // Fit the reference's two wingtips, two exhausts and nose in normalized image coordinates.
        window.__isobathPose = { yaw: -32.31, pitch: 20.66, distance: 65.32,
          right: 1.13, up: -0.35, opticalFov: 23.17 };
      }, site);
      await captureShot(page, rawDir, sceneById.get('15-stern-materials'), {
        statusShots, errors, extraInfo: await page.evaluate(() => ({ ...window.__isobathPose })),
      });
      if (argv.includes('--ortho')) {
        const { captureShipOrthos } = await import('./ship-exterior-ortho.js');
        await captureShipOrthos(page, rawDir);
      }
      if (opts.diagnostics && opts.renderer === 'webgpu') {
        const dir = path.join(opts.outDir, 'diagnostics');
        await mkdir(dir, { recursive: true });
        for (const mode of ['roughness', 'reflection', null]) {
          const start = await page.evaluate(mode => {
            NMS._internals.nodePipeline.indirectLight.debug = mode;
            if (!mode) {
              for (const m of NMS._internals.ship.exteriorMaterials) {
                m.userData.reviewEnvironmentGain = m.userData.baseEnvMapIntensity;
                m.userData.baseEnvMapIntensity = 0;
              }
            }
            return NMS.frame();
          }, mode);
          await page.waitForFunction(f => NMS.frame() >= f + 24, start);
          await page.screenshot({ path: path.join(dir, '15-' + (mode ?? 'without-probe') + '.png') });
        }
        await page.evaluate(() => {
          for (const m of NMS._internals.ship.exteriorMaterials) {
            m.userData.baseEnvMapIntensity = m.userData.reviewEnvironmentGain;
            delete m.userData.reviewEnvironmentGain;
          }
        });
      }
    }

    if (need('15-stern-materials')) {
      await page.evaluate(() => {
        window.__isobathPose = null;
        const { camera } = NMS._internals;
        camera.zoom = 1;
        camera.updateProjectionMatrix();
      });
    }
    if (need('16-nozzle-aft')) {
      const pose = { yaw: 0, pitch: 0, distance: 26.8, right: -6.65, up: -1.05, opticalFov: 28 };
      await page.evaluate(({ site, pose }) => {
        window.__isobath.placeAtmosphericFlight({ siteDir: site.dir, terrainRadius: site.terrainRadius,
          clearanceM: 580, sunDeg: 32, headingFromSunDeg: 155, pitchRad: -0.10 });
        window.__isobathPose = pose;
      }, { site, pose });
      await captureShot(page, rawDir, sceneById.get('16-nozzle-aft'), {
        framingApplicable: false, extraInfo: pose, statusShots, errors,
      });
    }
    // Orbit the actual chase arm, including its off-centre pivot and distance
    // limits. Keep the ship in its real pose so the light and shadows follow it.
    for (const [id, clearanceM, sunDeg, headingFromSunDeg, pitchRad, yaw, pitch, zoom] of [
      ['17-keel-eclipse', 227600, 68, 179, 0, -149, 65, 1.26],
      ['18-keel-sun', 227600, 24, 142, -1.26, -104, 74, 1.13],
      ['19-keel-pass', 1800, 29, 122, 0.06, -122, 58, 1.08],
      ['20-keel-detail', 227600, 34, 157, -1.10, -68, 62, 0.56],
    ]) {
      if (!need(id)) continue;
      const pose = { clearanceM, sunDeg, headingFromSunDeg, pitchRad, yaw, pitch, zoom };
      await page.evaluate(({ site, pose }) => {
        window.__isobathPose = null;
        const { camera, shipView } = NMS._internals;
        camera.zoom = 1;
        camera.updateProjectionMatrix();
        window.__isobath.placeAtmosphericFlight({ siteDir: site.dir, terrainRadius: site.terrainRadius, ...pose });
        shipView.freeLookLocked = true;
        shipView.freeYaw = pose.yaw * Math.PI / 180;
        shipView.freePitch = pose.pitch * Math.PI / 180;
        shipView.chaseZoom = pose.zoom;
      }, { site, pose });
      const scene = sceneById.get(id);
      await captureShot(page, rawDir, scene, {
        hudSheet, framingApplicable: !scene.closeCrop, extraInfo: pose, statusShots, errors,
      });
    }
    const statusDoc = {
      mode: opts.finalReview ? 'isobath-stage2' : opts.shapeReview ? 'isobath-facet-review' : 'isobath-stage1',
      capturedAt: new Date().toISOString(),
      viewport: { width: opts.width, height: opts.height },
      chromePath,
      ...bootMeta,
      codexDir: opts.codexDir,
      outDir: opts.outDir,
      shotCount: statusShots.length,
      errorCount: errors.length,
      errors,
      shots: statusShots,
    };
    statusShots.sort((a, b) => a.index - b.index);
    const statusPath = path.join(opts.outDir, 'status.json');
    await writeFile(statusPath, JSON.stringify(statusDoc, null, 2));
    console.log(`✓ status -> ${statusPath}`);

    if (opts.compare) {
      await buildComparisons({
        inDir: opts.outDir,
        outDir: opts.outDir,
        codexDir: opts.codexDir,
        only: opts.only,
        status: statusDoc,
        overview: opts.overview,
        browser,
      });
    }

    if (errors.length) {
      console.error(`Completed with ${errors.length} runtime error(s).`);
      process.exitCode = 1;
    } else {
      console.log(`Done: ${statusShots.length} shot(s) captured cleanly in ${opts.outDir}`);
    }
  } finally {
    await browser.close();
    server.close();
  }
}
