// Browser regression for the manual spatial-rift passage: shader compilation,
// living edge motion, destination-light continuity and the closing lifecycle.
import { launchTestBrowser, openTestGame, testRenderer } from './test-renderer.js';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { PNG } from 'pngjs';
import { lanePortalSize } from '../src/portal/space-portal.js';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';

const { server, port } = await startServer(0, { archivedRoutes: true });
const webgpuBrowser = !testRenderer && await launchWebGPUHardwareBrowser({ headless: true });
const browser = webgpuBrowser || await launchTestBrowser();
const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
await context.addInitScript(() => {
  window.__riftGpuErrors = [];
  const adapterPrototype = globalThis.GPUAdapter?.prototype;
  const requestDevice = adapterPrototype?.requestDevice;
  if (typeof requestDevice !== 'function') return;
  adapterPrototype.requestDevice = async function tracedRequestDevice(...args) {
    const device = await requestDevice.apply(this, args);
    device.addEventListener('uncapturederror', (event) => {
      window.__riftGpuErrors.push(event.error?.message || String(event.error || event));
    });
    return device;
  };
});
const page = await context.newPage();
const errors = [];
const shaderErrors = [];
const shaderWarnings = [];
page.on('pageerror', (error) => {
  if (!errors.length) console.error(error.stack || error.message);
  errors.push(String(error));
});
page.on('console', (message) => {
  const text = message.text();
  const precisionWarningOnly = text.replaceAll('\0', '').split('\n')
    .map((line) => line.trim()).filter(Boolean)
    .every((line) => /^(?:THREE\.WebGLProgram: Program Info Log: )?\(\d+,\d+(?:-\d+)?\): warning X4122: sum of .* cannot be represented accurately in double precision$/.test(line));
  // NVIDIA's GLSL compiler emits X4122 for constant-folding differences at
  // ~1e-17. It is a warning (not a shader failure) and is reproducible on the
  // untouched WebGL baseline. Keep it visible without turning it into an
  // error; every other program log remains fatal.
  if (precisionWarningOnly) {
    shaderWarnings.push(text);
    return;
  }
  if (message.type() === 'error' || /WebGLProgram|shader error|GPUValidationError/i.test(text)) {
    shaderErrors.push(text);
  }
});

let failures = 0;
const check = (ok, label) => {
  console.log(`${ok ? '✓' : '✗'} ${label}`);
  if (!ok) failures++;
};

const shotDirectory = await mkdtemp(path.join(os.tmpdir(), 'deep-space-rift-'));
const frameA = path.join(shotDirectory, 'deep-space-rift-open-a.png');
const frameB = path.join(shotDirectory, 'deep-space-rift-open-b.png');
const openingFrame = path.join(shotDirectory, 'deep-space-rift-opening.png');
const thresholdFrame = path.join(shotDirectory, 'deep-space-rift-threshold.png');
const arrivalFrame = path.join(shotDirectory, 'deep-space-rift-arrival.png');
const routeFrame = path.join(shotDirectory, 'deep-space-route-choice.png');
const routeMobileFrame = path.join(shotDirectory, 'deep-space-route-choice-mobile.png');
const warpTunnelFrameA = path.join(shotDirectory, 'deep-space-warp-tunnel-a.png');
const warpTunnelFrameB = path.join(shotDirectory, 'deep-space-warp-tunnel-b.png');
const warpArrivalFrame = path.join(shotDirectory, 'deep-space-warp-arrival.png');
const warpMovedFrame = path.join(shotDirectory, 'deep-space-warp-moved.png');

try {
  const rendererQuery = webgpuBrowser ? '&renderer=webgpu' : '';
  await openTestGame(page, `http://127.0.0.1:${port}/?nolock=1&nohero=1&quality=low&vclouds=1&farflora=0&freeze=1&buildms=25${rendererQuery}`);

  const target = await page.evaluate(() => {
    const { universe, starMap } = NMS._internals;
    for (const star of universe.nearStarsList) {
      if (star.id === universe.system.star.id) continue;
      const preview = starMap.systemPreview(star);
      const body = preview.bodies.find((candidate) => !candidate.isMoon
        && !['gasGiant', 'iceGiant', 'blackHole'].includes(candidate.type)
        && (candidate.clouds?.coverage || 0) > 0.12);
      if (body) return { starId: star.id, bodyIndex: body.index, coverage: body.clouds.coverage };
    }
    return null;
  });
  check(!!target, 'a cloudy neighboring planet is available for the rift route');
  await page.evaluate((id) => {
    NMS.openStarMap();
    NMS.selectStarMapTarget(id);
  }, target.starId);
  await page.locator(`#sm-systemGlyph [data-glyph-index="${target.bodyIndex}"]`).click({ force: true });
  await page.waitForFunction(() => document.querySelector('#sm-planetLeft')?.classList.contains('active'));
  await page.locator('#sm-routeAction').click();
  await page.waitForFunction(() => !document.getElementById('route-choice').classList.contains('hidden'));
  await page.waitForTimeout(260);
  const routeFocusState = await page.evaluate(() => ({
    active: document.body.classList.contains('route-choice-active'),
    hudDisplay: getComputedStyle(document.getElementById('ship-hud-stage')).display,
    hudVisibility: getComputedStyle(document.getElementById('ship-hud-stage')).visibility,
    hudOpacity: getComputedStyle(document.getElementById('ship-hud-stage')).opacity,
  }));
  const routeHudRetired = routeFocusState.hudDisplay === 'none'
    || routeFocusState.hudVisibility === 'hidden'
    || Number(routeFocusState.hudOpacity) < 0.05;
  check(routeFocusState.active && routeHudRetired,
  'route protocol takes visual focus and retires the flight HUD');
  await page.locator('#route-rift-btn').hover();
  await page.waitForTimeout(220);
  const routeHoverState = await page.locator('#route-rift-btn').evaluate((button) => ({
    filter: getComputedStyle(button).filter,
    transform: getComputedStyle(button).transform,
  }));
  check(routeHoverState.filter !== 'none' && routeHoverState.transform !== 'none',
    'hovering a route gives the chosen protocol a distinct active state');
  await page.screenshot({ path: routeFrame });
  await page.setViewportSize({ width: 640, height: 720 });
  const mobileRouteBounds = await page.locator('#route-choice').boundingBox();
  check(mobileRouteBounds && mobileRouteBounds.x >= 0
      && mobileRouteBounds.x + mobileRouteBounds.width <= 640
      && mobileRouteBounds.y >= 0
      && mobileRouteBounds.y + mobileRouteBounds.height <= 720,
  'route choice remains fully inside a 640 px viewport');
  await page.screenshot({ path: routeMobileFrame });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(() => {
    window.__foldNavEvents = [];
    window.addEventListener('fold-nav', (event) => {
      window.__foldNavEvents.push({ ...(event.detail || {}), at: performance.now() });
    });
  });
  await page.locator('#route-rift-btn').click();
  await page.waitForFunction(() => window.__foldNavEvents.some((e) => e.phase === 'sync'), null, { timeout: 5000 });
  const syncNav = await page.evaluate(() => ({
    events: window.__foldNavEvents.slice(),
    routeHidden: getComputedStyle(document.getElementById('route-choice')).display,
    rift: NMS.riftState(),
  }));
  check(syncNav.events[0]?.phase === 'sync' && typeof syncNav.events[0]?.label === 'string'
      && syncNav.routeHidden === 'none' && syncNav.rift.active,
    'rift click immediately dispatches fold-nav sync and dismisses route selector');
  await page.waitForFunction(() => {
    const rift = NMS.riftState();
    return rift.phase === 'opening' && rift.seam > 0.9 && rift.open > 0.10 && rift.open < 0.85;
  }, null, { timeout: 90000 });
  const openingState = await page.evaluate('NMS.riftState()');
  await page.screenshot({ path: openingFrame });
  check(openingState.composite && openingState.farRendered && openingState.seam > 0.9 && openingState.burst <= 1.0
      && openingState.shape === 'plane' && openingState.throat === undefined
      && openingState.halfWidth > 0 && openingState.halfHeight > 0,
    `rift opening tears from planar seam with live far composite (seam ${openingState.seam.toFixed(2)}, open ${openingState.open.toFixed(2)}, burst ${openingState.burst.toFixed(2)})`);
  await page.waitForFunction(() => {
    const rift = NMS.riftState();
    return rift.phase === 'open' && rift.open > 0.985 && rift.burst < 0.001 && rift.anchorLocked;
  }, null, { timeout: 90000 });
  await page.waitForFunction(() => NMS.riftState().previewVolume?.ready,
    null, { timeout: 90000 });

  check(await page.evaluate('NMS.stats().audio'), 'route gesture unlocks procedural audio');
  const stable = await page.evaluate(() => ({
    rift: NMS.riftState(),
    events: window.__foldNavEvents.slice(),
    cinematic: document.body.classList.contains('travel-cinematic'),
    hudVisibility: getComputedStyle(document.getElementById('ship-hud-stage')).visibility,
  }));
  const expectedSize = lanePortalSize(stable.rift.reach);
  check(stable.rift.visible && stable.rift.composite && stable.rift.farRendered && stable.rift.phase === 'open'
      && stable.rift.shape === 'plane' && Math.abs(stable.rift.halfWidth - expectedSize.halfWidth) < 1e-4
      && Math.abs(stable.rift.halfHeight - expectedSize.halfHeight) < 1e-4
      && stable.rift.destinationLight.length > 0,
    'stable planar lane renders the destination at the flight lane profile dimensions');
  check(stable.events.some((e) => e.phase === 'open') && !stable.cinematic && stable.hudVisibility !== 'hidden',
    'stable opening dispatches fold-nav open and keeps the real flight HUD available');
  const portalContract = await page.evaluate(() => {
    const { scene, ship, universe, riftPreviewSystem } = NMS._internals;
    const pipeline = NMS._pipeline;
    const composite = pipeline.portalComposite;
    const targetBodyId = NMS.riftState().previewVolume?.bodyId;
    const targetBody = riftPreviewSystem?.bodyById.get(targetBodyId);
    const previewBodies = [
      ...(riftPreviewSystem?.planets || []),
      ...(riftPreviewSystem?.compactObjects || []),
    ];
    return {
      compositeActive: !!composite?.enabled && !!composite.uniforms.tPortal.value && composite.uniforms.uPortalReady.value === 1,
      previewSceneHidden: previewBodies.every((body) => !body.group.visible)
        && (riftPreviewSystem?.starViews || []).every((view) =>
          !view.group.visible && !view.light.visible),
      mainSceneIntact: !!ship.group.visible && !!scene.fog
        && (universe.system?.starViews || []).every((view) => view.group.visible && view.light.visible),
      radius: targetBody?.R || 0,
      atmosphereRadius: targetBody?.atmoMesh?.geometry?.parameters?.radius || 0,
      cloudRadius: targetBody?.cloudMesh?.geometry?.parameters?.radius || 0,
      volumeCloudRadius: targetBody?.volCloudMesh?.geometry?.parameters?.radius || 0,
      cloudPassEnabled: !!pipeline.cloudPass,
      previewPreloaded: NMS.riftState().previewVolume?.preloaded,
      previewReady: NMS.riftState().previewVolume?.ready,
      cloudCoverage: NMS.riftState().previewVolume?.cloudCoverage,
      farAtmosphereBody: NMS.riftState().previewVolume?.farAtmosphereBody,
      farCloudBody: NMS.riftState().previewVolume?.farCloudBody,
      bodyId: targetBodyId,
    };
  });
  check(portalContract.compositeActive,
    'per-pixel portal composite is active with a rendered far-view texture');
  check(portalContract.previewSceneHidden,
    'destination scene remains isolated from the source-world main pass');
  check(portalContract.mainSceneIntact,
    'far-view lease restores source-world stars, ship and fog after drawing');
  const targetShellsBounded = portalContract.radius > 0
    && portalContract.atmosphereRadius / portalContract.radius < 1.2
    && portalContract.cloudRadius / portalContract.radius < 1.08
    && (!portalContract.volumeCloudRadius || portalContract.volumeCloudRadius / portalContract.radius < 1.08);
  check(targetShellsBounded,
    'destination atmosphere and cloud shells stay bounded to the selected planet');
  check(portalContract.previewPreloaded && portalContract.previewReady,
    'rift reuses the destination prepared when the route selector opened');
  check(portalContract.cloudCoverage > 0.12
      && portalContract.farAtmosphereBody === portalContract.bodyId
      && (!portalContract.cloudPassEnabled || portalContract.farCloudBody === portalContract.bodyId),
  `far view binds the selected planet's atmosphere and clouds (${portalContract.cloudCoverage?.toFixed(2) || 'missing'} coverage, atmo=${portalContract.farAtmosphereBody}, cloud=${portalContract.farCloudBody})`);

  const portalOcclusion = await page.evaluate(async () => {
    const THREE = NMS._THREE;
    const renderer = NMS._renderer;
    const { PortalCompositePass } = await import('/src/portal/portal-composite-pass.js');
    const width = 128, height = 128;
    const cam = new THREE.PerspectiveCamera(60, 1, 0.5, 10000);
    cam.position.set(0, 0, 0);
    cam.lookAt(0, 0, -1);
    cam.updateMatrixWorld(true);
    cam.updateProjectionMatrix();

    const baseTarget = new THREE.WebGLRenderTarget(width, height, {
      depthBuffer: true,
      depthTexture: new THREE.DepthTexture(width, height, THREE.UnsignedIntType),
    });
    baseTarget.depthTexture.format = THREE.DepthFormat;
    const farTarget = new THREE.WebGLRenderTarget(width, height);
    const outTarget = new THREE.WebGLRenderTarget(width, height);
    const pass = renderer.isWebGPURenderer
      ? new (await import('/src/webgpu/post/portal/portal-composite-pass.js')).PortalCompositePassWebGPU(renderer, cam)
      : new PortalCompositePass(cam);
    pass.enabled = true;
    pass.renderToScreen = false;
    const u = pass.uniforms;
    u.uCenter.value.set(0, 0, -100);
    u.uRight.value.set(1, 0, 0);
    u.uUp.value.set(0, 1, 0);
    u.uNormal.value.set(0, 0, 1);
    u.uHalf.value.set(28, 28);
    u.uOpen.value.set(1, 1);
    u.uPortalReady.value = 1;
    u.uRimIntensity.value = 0;
    u.uLensing.value = 0;

    const scene = new THREE.Scene();
    // The production material writes logarithmic depth on GL and reversed
    // hardware depth on GPU. Both occlude the aperture at the same distance.
    const occluderMat = new THREE.MeshBasicMaterial({ color: 0xff00ff, toneMapped: false });
    const occluder = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), occluderMat);
    occluder.position.set(0, 0, -30);
    scene.add(occluder);

    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevClearColor = new THREE.Color();
    renderer.getClearColor(prevClearColor);
    const prevClearAlpha = renderer.getClearAlpha();
    const prevTone = renderer.toneMapping;

    const readCenterAndCorner = async target => {
      const px = await renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height,
        renderer.isWebGPURenderer ? 0 : new Uint8Array(width * height * 4));
      const sample = (x, y) => {
        const i = (y * width + x) * 4;
        return [px[i], px[i + 1], px[i + 2]];
      };
      return {
        center: sample(width >> 1, height >> 1),
        corner: sample(4, 4),
      };
    };

    try {
      renderer.autoClear = true;
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.setRenderTarget(farTarget);
      renderer.setClearColor(0x00ffff, 1);
      renderer.clear(true, true, false);
      u.tPortal.value = farTarget.texture;

      // Case 1: unoccluded (depth = 1.0 clear, magenta base) -> center shows cyan portal, corner shows magenta base
      renderer.setRenderTarget(baseTarget);
      renderer.setClearColor(0xff00ff, 1);
      occluder.visible = false;
      renderer.render(scene, cam);
      pass.render(renderer, outTarget, baseTarget);
      const unoccluded = readCenterAndCorner(outTarget);

      // Case 2: near source occluder at z = -30 in front of portal at z = -100 -> center shows magenta source
      occluder.visible = true;
      renderer.setRenderTarget(baseTarget);
      renderer.setClearColor(0xff00ff, 1);
      renderer.render(scene, cam);
      pass.render(renderer, outTarget, baseTarget);
      const occluded = readCenterAndCorner(outTarget);

      return { unoccluded: await unoccluded, occluded: await occluded };
    } finally {
      renderer.setRenderTarget(prevTarget);
      renderer.autoClear = prevAutoClear;
      renderer.setClearColor(prevClearColor, prevClearAlpha);
      renderer.toneMapping = prevTone;
      occluder.geometry.dispose();
      occluderMat.dispose();
      baseTarget.dispose();
      farTarget.dispose();
      outTarget.dispose();
      pass.dispose();
    }
  });
  const isCyan = (rgb) => rgb[0] < 30 && rgb[1] > 210 && rgb[2] > 210;
  const isMagenta = (rgb) => rgb[0] > 210 && rgb[1] < 30 && rgb[2] > 210;
  check(isCyan(portalOcclusion.unoccluded.center) && isMagenta(portalOcclusion.unoccluded.corner)
      && isMagenta(portalOcclusion.occluded.center),
  `portal composite occludes behind near source geometry and reveals far pixels through the opening (${JSON.stringify(portalOcclusion)})`);

  await page.screenshot({ path: frameA });
  await page.waitForTimeout(420);
  await page.screenshot({ path: frameB });
  const [a, b] = await Promise.all([readFile(frameA), readFile(frameB)])
    .then((buffers) => buffers.map((buffer) => PNG.sync.read(buffer)));
  let changed = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    const delta = Math.abs(a.data[i] - b.data[i])
      + Math.abs(a.data[i + 1] - b.data[i + 1])
      + Math.abs(a.data[i + 2] - b.data[i + 2]);
    if (delta > 24) changed++;
  }
  check(changed > 1200, `stable passage edge remains visibly alive (${changed} changed pixels)`);

  // Read the presented game image at each side of the crossing. DOM flight
  // instruments and the destination title belong to separate HUD checks.
  async function captureCrossing(distance, path) {
    const png = await page.evaluate(async distance => {
      if (!NMS.approachRift(distance)) throw new Error('Rift threshold unavailable');
      const deadline = performance.now() + 10000;
      const source = NMS._renderer.domElement;
      const canvas = document.createElement('canvas');
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
      const capture = () => canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
      const ready = () => distance >= 0 || NMS.riftState().arrived;
      const pacer = NMS._pipeline.framePacer;
      let frames = 0;
      if (pacer?.submittedFrame) {
        // A refresh without a WebGPU submission can read a cleared swap
        // texture. Copy inside the draw callback, before presentation.
        const submit = pacer.submittedFrame;
        try {
          await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('Rift crossing was not presented')), 10000);
            pacer.submittedFrame = function (...args) {
              const result = submit.apply(this, args);
              if (++frames >= 3 && ready()) {
                clearTimeout(timer);
                try { capture(); resolve(); } catch (error) { reject(error); }
              }
              return result;
            };
          });
        } finally {
          pacer.submittedFrame = submit;
        }
      } else {
        do {
          await new Promise(requestAnimationFrame);
          if (performance.now() > deadline) throw new Error('Rift crossing was not presented');
        } while (++frames < 3 || !ready());
        capture();
      }
      return canvas.toDataURL('image/png').split(',')[1];
    }, distance);
    await writeFile(path, Buffer.from(png, 'base64'));
  }
  await captureCrossing(38, thresholdFrame);
  await captureCrossing(-10, arrivalFrame);
  const arrived = await page.evaluate('NMS.riftState()');
  const maxLightDelta = Math.max(0, ...stable.rift.destinationLight.map((value, index) =>
    Math.abs(value - (arrived.destinationLight[index] ?? value))));
  check(maxLightDelta < 0.002,
    `destination stellar light is continuous across the threshold (max Δ ${maxLightDelta.toFixed(5)})`);
  check(arrived.audioCue === 'rift-close', 'threshold crossing triggers the dedicated closing cue');
  check(await page.evaluate(() => window.__foldNavEvents.at(-1)?.phase === 'clear'),
    'threshold handoff dispatches fold-nav clear');
  const closingPoseChecks = await page.evaluate(() => new Promise((resolve) => {
    const samples = [];
    const THREE = NMS._THREE;
    const fwd = new THREE.Vector3();
    const center = new THREE.Vector3();
    const normal = new THREE.Vector3();
    const sample = () => requestAnimationFrame(() => {
      const rift = NMS.riftState();
      const { camera, nav, riftPortal } = NMS._internals;
      center.copy(riftPortal.source.position).sub(nav.pos).sub(camera.position);
      normal.set(0, 0, 1).applyQuaternion(riftPortal.source.quaternion);
      const denom = fwd.set(0, 0, -1).applyQuaternion(camera.quaternion).dot(normal);
      const tPlane = Math.abs(denom) > 1e-6 ? center.dot(normal) / denom : -1;
      if (rift.visible) {
        samples.push({ phase: rift.phase, open: rift.open, distanceToThreshold: rift.distanceToThreshold,
          tPlane, composite: rift.composite });
      }
      if (!rift.visible || samples.length >= 8) resolve(samples);
      else sample();
    });
    sample();
  }));
  check(closingPoseChecks.length > 0 && closingPoseChecks.every((s) => s.distanceToThreshold === null && s.tPlane < 0 && !s.composite),
    `closing fold stays behind the forward view and skips rear composite (${closingPoseChecks.length} sampled frames)`);
  await page.evaluate(() => NMS._internals.nav.vel.set(0, 0, 0));
  await page.waitForTimeout(80);
  const [thresholdPng, arrivalPng] = await Promise.all([readFile(thresholdFrame), readFile(arrivalFrame)])
    .then((buffers) => buffers.map((buffer) => PNG.sync.read(buffer)));
  const continuity = (aPng, bPng) => {
    const sumA = [0, 0, 0], sumB = [0, 0, 0];
    let pixelDiffSum = 0, changedPixels = 0, count = 0;
    // Sample central sky/planet area above the foreground ship hull (y: 120..380, x: 280..1000)
    // and full inner portal box (y: 190..650, x: 300..980) for exposure.
    for (let y = 190; y < 650; y++) {
      for (let x = 300; x < 980; x++) {
        const i = (y * aPng.width + x) * 4;
        for (let channel = 0; channel < 3; channel++) {
          sumA[channel] += aPng.data[i + channel];
          sumB[channel] += bPng.data[i + channel];
        }
        count++;
      }
    }
    let farCount = 0;
    for (let y = 120; y < 380; y++) {
      for (let x = 280; x < 1000; x++) {
        const i = (y * aPng.width + x) * 4;
        const d = (Math.abs(aPng.data[i] - bPng.data[i])
          + Math.abs(aPng.data[i + 1] - bPng.data[i + 1])
          + Math.abs(aPng.data[i + 2] - bPng.data[i + 2])) / 3;
        pixelDiffSum += d;
        if (d > 12) changedPixels++;
        farCount++;
      }
    }
    const meanA = sumA.map((v) => v / count);
    const meanB = sumB.map((v) => v / count);
    return {
      exposureDelta: Math.max(...meanA.map((v, idx) => Math.abs(v - meanB[idx]))),
      meanPixelDelta: pixelDiffSum / farCount,
      changedPct: (changedPixels / farCount) * 100,
    };
  };
  const cont = continuity(thresholdPng, arrivalPng);
  check(cont.exposureDelta < 8,
    `destination final-image exposure stays continuous across threshold (max RGB mean Δ ${cont.exposureDelta.toFixed(2)})`);
  check(cont.meanPixelDelta < 8 && cont.changedPct < 15,
    `destination pixels stay continuous across threshold (mean Δ ${cont.meanPixelDelta.toFixed(2)}, >12/255: ${cont.changedPct.toFixed(2)}%)`);
  await page.waitForFunction(() => !NMS.riftState().active, null, { timeout: 5000 });
  const closed = await page.evaluate('NMS.riftState()');
  check(!closed.visible && !closed.composite && closed.phase === 'closed' && closed.open === 0 && closed.seam === 0,
    'fold closes and composites off cleanly after traversal');

  // Giants have a countChunks-only LOD facade. Exercise both types through the
  // real buttons; the terrain-only route above cannot catch this deadlock.
  for (const type of ['gasGiant', 'iceGiant']) {
    await page.waitForFunction(() => !document.body.classList.contains('travel-cinematic'));
    const giantTarget = await page.evaluate((type) => {
      const { universe, starMap } = NMS._internals;
      for (const star of universe.nearStarsList) {
        if (star.id === universe.system.star.id) continue;
        const body = starMap.systemPreview(star).bodies.find((body) => body.type === type);
        if (body) return { starId: star.id, bodyIndex: body.index, bodyId: body.bodyId };
      }
      return null;
    }, type);
    check(!!giantTarget, `${type} destination is available`);
    await page.evaluate((id) => {
      NMS.openStarMap();
      NMS.selectStarMapTarget(id);
      // Hold the queued destination portal preparation to verify the waiting UI
      // deterministically, even on a driver with a warm shader cache.
      const pipeline = NMS._pipeline;
      const prepare = pipeline.prepare.bind(pipeline);
      const gate = new Promise((resolve) => { window.__releaseRiftWarmup = resolve; });
      pipeline.prepare = function (work, options) {
        if (options?.label === 'destination-lod' || options?.label === 'portal-programs') {
          pipeline.prepare = prepare;
          return Promise.all([prepare(work, options), gate]).then(([value]) => value);
        }
        return prepare(work, options);
      };
    }, giantTarget.starId);
    await page.locator(`#sm-systemGlyph [data-glyph-index="${giantTarget.bodyIndex}"]`).click({ force: true });
    await page.waitForFunction((bodyId) => NMS._internals.starMap.mode === 'system'
      && NMS._internals.starMap.selectedPlanet?.bodyId === bodyId
      && document.querySelector('#sm-planetLeft')?.classList.contains('active')
      && !document.getElementById('sm-routeAction')?.disabled, giantTarget.bodyId);
    await page.locator('#sm-routeAction').click();
    await page.waitForFunction(() => !document.getElementById('route-choice').classList.contains('hidden'));
    await page.locator('#route-rift-btn').click();
    const portalStartAnchor = await page.evaluate(() => NMS._internals.riftPortal.source.position.toArray());
    if (type === 'gasGiant') {
      await page.keyboard.down('KeyW');
      await page.keyboard.down('KeyD');
      await page.keyboard.down('ShiftLeft');
    }
    await page.waitForTimeout(420);
    if (type === 'gasGiant') {
      await page.keyboard.up('ShiftLeft');
      await page.keyboard.up('KeyD');
      await page.keyboard.up('KeyW');
    }
    const waiting = await page.evaluate((startAnchor) => {
      const anchorNow = NMS._internals.riftPortal.source.position;
      const drift = Math.hypot(anchorNow.x - startAnchor[0], anchorNow.y - startAnchor[1], anchorNow.z - startAnchor[2]);
      return {
        rift: NMS.riftState(),
        cinematic: document.body.classList.contains('travel-cinematic'),
        hud: getComputedStyle(document.getElementById('ship-hud-stage')).visibility === 'hidden' ? 'none' : 'shown',
        hint: document.getElementById('hint').textContent,
        anchorDrift: drift,
        speed: NMS._internals.nav.vel.length(),
      };
    }, portalStartAnchor);
    check(waiting.rift.active && waiting.rift.visible && !waiting.cinematic && waiting.hud !== 'none'
        && waiting.rift.open < 0.1 && !waiting.rift.anchorLocked && !waiting.rift.arrived
        && waiting.speed < .001 && Math.abs(waiting.rift.distanceToThreshold - waiting.rift.reach) < .02 && waiting.anchorDrift < 1e-3,
      `${type} holds at the world-anchored glowing seam while preparing without hiding HUD or black aperture (drift=${waiting.anchorDrift.toFixed(4)})`);
    if (type === 'gasGiant') {
      await page.screenshot({ path: path.join(shotDirectory, 'deep-space-rift-loading.png') });
    }
    await page.evaluate(() => window.__releaseRiftWarmup());
    await page.waitForFunction(() => NMS.riftState().anchorLocked, null, { timeout: 90000 });
    const preparation = await page.evaluate(() => NMS.warpPreparationState());
    check(preparation.lodWarmState === 'complete' && preparation.riftWarmState === 'complete'
        && !preparation.lodWarmError && !preparation.riftWarmError,
    `${type} completes portal preparation without terrain-quadtree calls`);
    check(await page.evaluate(() => NMS.riftState().visible && NMS.riftState().composite && NMS.riftState().open > 0.985),
      `${type} passage opens and renders`);
    check(await page.evaluate((bodyId) => {
      const body = NMS._internals.riftPreviewSystem.bodyById.get(bodyId);
      return body.appear === 1 && (!body.terrainMaterial || body.terrainMaterial.opacity === 1);
    }, giantTarget.bodyId), `${type} destination surface is opaque inside the portal`);
    await page.screenshot({ path: path.join(shotDirectory, `deep-space-rift-${type}.png`) });
    await page.evaluate(() => NMS.approachRift(-10));
    await page.waitForFunction(() => NMS.riftState().arrived, null, { timeout: 10000 });
    check(await page.evaluate((target) => NMS._internals.universe.system.star.id === target.starId
        && NMS._internals.universe.system.bodyById.has(target.bodyId), giantTarget),
    `${type} passage reaches the selected destination`);
    await page.waitForFunction(() => !NMS.riftState().active
      && !document.body.classList.contains('travel-cinematic'), null, { timeout: 10000 });
    check(await page.locator('#ship-hud-stage').isVisible(), `${type} arrival restores the flight HUD`);
  }

  // Off-axis free lateral approach + crossing in cockpit view with cloud handoff.
  await page.waitForFunction(() => !document.body.classList.contains('travel-cinematic'));
  const cockpitTarget = await page.evaluate(() => {
    NMS.shipViewDebug.setViewMode('cockpit');
    const { universe, starMap } = NMS._internals;
    for (const star of universe.nearStarsList) {
      if (star.id === universe.system.star.id) continue;
      const body = starMap.systemPreview(star).bodies.find((candidate) => !candidate.isMoon
        && !['gasGiant', 'iceGiant', 'blackHole'].includes(candidate.type)
        && (candidate.clouds?.coverage || 0) > 0.12);
      if (body) return { starId: star.id, bodyIndex: body.index, bodyId: body.bodyId };
    }
    return null;
  });
  check(!!cockpitTarget, 'a cloudy destination is available for cockpit off-axis crossing');
  await page.evaluate((id) => {
    NMS.openStarMap();
    NMS.selectStarMapTarget(id);
  }, cockpitTarget.starId);
  await page.locator(`#sm-systemGlyph [data-glyph-index="${cockpitTarget.bodyIndex}"]`).click({ force: true });
  await page.waitForFunction((bodyId) => NMS._internals.starMap.mode === 'system'
    && NMS._internals.starMap.selectedPlanet?.bodyId === bodyId
    && document.querySelector('#sm-planetLeft')?.classList.contains('active')
    && !document.getElementById('sm-routeAction')?.disabled, cockpitTarget.bodyId);
  await page.locator('#sm-routeAction').click();
  await page.waitForFunction(() => !document.getElementById('route-choice').classList.contains('hidden'));
  await page.locator('#route-rift-btn').click();
  await page.waitForFunction(() => {
    const rift = NMS.riftState();
    return rift.phase === 'open' && rift.open > 0.985 && rift.anchorLocked && rift.previewVolume?.ready;
  }, null, { timeout: 30000 });
  const offAxis = await page.evaluate(async () => {
    const T = NMS._THREE;
    const { nav, riftPortal, shipView, nodePipeline } = NMS._internals;
    const hw = riftPortal.halfWidth, hh = riftPortal.halfHeight;
    const latX = hw * 0.24, latY = -hh * 0.18;
    NMS.approachRift(95, { x: latX, y: latY, yaw: 0.14, pitch: -0.06 });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    // Give oblique forward + lateral velocity and verify free lateral approach (no axis pull).
    const srcQ = riftPortal.source.quaternion.clone();
    const tgtQ = riftPortal.target.quaternion.clone();
    const localVel = new T.Vector3(48, -22, -460);
    nav.vel.copy(localVel).applyQuaternion(srcQ);
    // No trim or main thrust was commanded. Coasting in vacuum must
    // preserve direction independently of both ship and portal attitude.
    const expectedDir = localVel.clone().normalize();
    const sourceInverse = srcQ.clone().invert();
    const lastPreCrossQuat = nav.quat.clone();
    let lateralPullError = 0, measured = false;
    const crossed = await new Promise((resolve) => {
      const deadline = performance.now() + 5000;
      const poll = () => {
        const rift = NMS.riftState();
        if (rift.arrived) {
          const expectedQuat = tgtQ.clone().multiply(srcQ.clone().invert()).multiply(lastPreCrossQuat);
          const postLocal = nav.pos.clone().sub(riftPortal.source.position)
            .applyQuaternion(riftPortal.source.quaternion.clone().invert());
          const postLocalVel = nav.vel.clone().applyQuaternion(tgtQ.clone().invert()).normalize();
          resolve({
            arrived: true,
            cockpit: shipView.isCockpit(),
            angVel: shipView.angVel.length(),
            lateralX: postLocal.x,
            lateralY: postLocal.y,
            expectedX: latX,
            expectedY: latY,
            velDirError: postLocalVel.distanceTo(expectedDir),
            quatError: nav.quat.angleTo(expectedQuat),
            hasCloudPass: !!nodePipeline.cloudPass,
            cloudValid: !!nodePipeline.cloudPass?.historyValid,
            cloudBody: nodePipeline.cloudPass?.activePlanet?.bodyId || null,
          });
          return;
        }
        const preCrossLocalVel = nav.vel.clone().applyQuaternion(sourceInverse).normalize();
        lateralPullError = Math.max(lateralPullError, preCrossLocalVel.distanceTo(expectedDir));
        measured = true;
        lastPreCrossQuat.copy(nav.quat);
        if (performance.now() > deadline) { resolve({ arrived: false }); return; }
        requestAnimationFrame(poll);
      };
      requestAnimationFrame(poll);
    });
    return { lateralPullError, measured, ...crossed };
  });
  check(offAxis.arrived && offAxis.cockpit,
    'cockpit off-axis free flight crosses the planar lane directly');
  check(offAxis.measured && offAxis.lateralPullError < 1e-4,
    `free lateral approach preserves oblique velocity without axis pull (Δ ${offAxis.lateralPullError.toExponential(2)})`);
  check(offAxis.lateralX > offAxis.expectedX * 0.95 && offAxis.lateralY < offAxis.expectedY * 0.95
      && offAxis.velDirError < 1e-3 && offAxis.quatError < 0.02,
    `off-axis lateral position, velocity and orientation carry through cleanly (x=${offAxis.lateralX?.toFixed(1)}, y=${offAxis.lateralY?.toFixed(1)}, velΔ=${offAxis.velDirError?.toExponential(2)}, qΔ=${offAxis.quatError?.toFixed(4)})`);
  check(offAxis.angVel < 0.5,
    `cockpit angular smoothing does not spike across crossing (angVel=${offAxis.angVel?.toFixed(3)})`);
  check(!offAxis.hasCloudPass || (offAxis.cloudValid && offAxis.cloudBody === cockpitTarget.bodyId),
    `cloud temporal history stays valid across cockpit off-axis handoff (valid=${offAxis.cloudValid}, body=${offAxis.cloudBody})`);
  await page.waitForFunction(() => !NMS.riftState().active, null, { timeout: 5000 });

  // Cancel in flight (KeyX and cancel-fold-route event) plus non-debug normal flight approach.
  await page.waitForFunction(() => !document.body.classList.contains('travel-cinematic'));
  const flightTarget = await page.evaluate(() => {
    const { universe, starMap } = NMS._internals;
    for (const star of universe.nearStarsList) {
      if (star.id === universe.system.star.id) continue;
      const body = starMap.systemPreview(star).bodies.find((candidate) => !candidate.isMoon
        && !['gasGiant', 'iceGiant', 'blackHole'].includes(candidate.type));
      if (body) return { starId: star.id, bodyIndex: body.index, bodyId: body.bodyId };
    }
    return null;
  });
  check(!!flightTarget, 'a destination is available for cancel and normal flight approach checks');
  const openRouteChoice = async (targetInfo) => {
    await page.evaluate((id) => {
      NMS.openStarMap();
      NMS.selectStarMapTarget(id);
    }, targetInfo.starId);
    await page.locator(`#sm-systemGlyph [data-glyph-index="${targetInfo.bodyIndex}"]`).click({ force: true });
    await page.waitForFunction((bodyId) => NMS._internals.starMap.mode === 'system'
      && NMS._internals.starMap.selectedPlanet?.bodyId === bodyId
      && document.querySelector('#sm-planetLeft')?.classList.contains('active')
      && !document.getElementById('sm-routeAction')?.disabled, targetInfo.bodyId);
    await page.locator('#sm-routeAction').click();
    await page.waitForFunction(() => !document.getElementById('route-choice').classList.contains('hidden'));
  };

  // 1) KeyX cancels an active rift in flight and emits fold-nav clear.
  await openRouteChoice(flightTarget);
  await page.evaluate(() => { window.__foldNavEvents.length = 0; });
  await page.locator('#route-rift-btn').click();
  await page.waitForFunction(() => NMS.riftState().active && NMS.riftState().visible);
  await page.keyboard.press('KeyX');
  await page.waitForFunction(() => !NMS.riftState().active, null, { timeout: 5000 });
  const keyXCancel = await page.evaluate(() => ({
    rift: NMS.riftState(),
    events: window.__foldNavEvents.slice(),
    cinematic: document.body.classList.contains('travel-cinematic'),
    hudVis: getComputedStyle(document.getElementById('ship-hud-stage')).visibility,
  }));
  check(!keyXCancel.rift.active && !keyXCancel.rift.visible && !keyXCancel.rift.composite
      && keyXCancel.events.at(-1)?.phase === 'clear' && !keyXCancel.cinematic && keyXCancel.hudVis !== 'hidden',
    'KeyX cancels an in-flight fold route and restores flight HUD state');

  // 2) Custom window event 'cancel-fold-route' cancels an active rift cleanly.
  await openRouteChoice(flightTarget);
  await page.evaluate(() => { window.__foldNavEvents.length = 0; });
  await page.locator('#route-rift-btn').click();
  await page.waitForFunction(() => NMS.riftState().active && NMS.riftState().visible);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('cancel-fold-route')));
  await page.waitForFunction(() => !NMS.riftState().active, null, { timeout: 5000 });
  const eventCancel = await page.evaluate(() => ({
    rift: NMS.riftState(),
    events: window.__foldNavEvents.slice(),
    hudVis: getComputedStyle(document.getElementById('ship-hud-stage')).visibility,
  }));
  check(!eventCancel.rift.active && !eventCancel.rift.composite
      && eventCancel.events.at(-1)?.phase === 'clear' && eventCancel.hudVis !== 'hidden',
    'cancel-fold-route custom event cancels the route and dispatches fold-nav clear');

  // 3) Normal non-debug forward flight input during load crosses the anchored portal without approachRift().
  await openRouteChoice(flightTarget);
  await page.evaluate(() => { window.__foldNavEvents.length = 0; });
  await page.locator('#route-rift-btn').click();
  await page.keyboard.down('KeyW');
  await page.keyboard.down('ShiftLeft');
  await page.waitForFunction((starId) => NMS._internals.universe.system.star.id === starId,
    flightTarget.starId, { timeout: 90000 }).catch(async (err) => {
    console.error('NORMAL_FLIGHT_FAIL_DIAG:', JSON.stringify(await page.evaluate(() => ({
      star: NMS._internals.universe.system.star.id,
      rift: NMS.riftState(),
      warm: NMS.warpPreparationState(),
      speed: NMS._internals.nav.vel.length(),
      scale: NMS._internals.spaceCtl.speedScale,
      enabled: NMS._internals.spaceCtl.enabled,
    })), null, 2));
    throw err;
  });
  await page.keyboard.up('ShiftLeft');
  await page.keyboard.up('KeyW');
  const normalFlight = await page.evaluate((starId) => ({
    starId: NMS._internals.universe.system.star.id,
    expectedStarId: starId,
    events: window.__foldNavEvents.slice(),
    speed: NMS._internals.nav.vel.length(),
  }), flightTarget.starId);
  check(normalFlight.starId === normalFlight.expectedStarId
      && normalFlight.events[0]?.phase === 'sync'
      && normalFlight.events.some((e) => e.phase === 'clear')
      && normalFlight.speed > 0,
    `normal flight input during load crosses world-anchored portal without debug staging (speed=${normalFlight.speed.toFixed(1)})`);
  await page.waitForFunction(() => !NMS.riftState().active, null, { timeout: 5000 });

  // Reload and exercise the sibling route through the real star-map choice.
  // Both travel methods share the cinematic state, but this guards against a
  // future route handler forgetting to enter it before starting the tween.
  await openTestGame(page, `http://127.0.0.1:${port}/?nolock=1&nohero=1&quality=low&vclouds=1&farflora=0&freeze=1&buildms=1.6${rendererQuery}`);
  const warpTarget = await page.evaluate(() => {
    const { universe, starMap } = NMS._internals;
    const star = universe.nearStarsList.find((candidate) => candidate.id === 'MW-0919')
      || universe.nearStarsList[0];
    const preview = starMap.systemPreview(star);
    const body = preview.bodies.find((candidate) => candidate.bodyId === 'planet-4')
      || preview.bodies.find((candidate) => !candidate.isMoon
        && !['gasGiant', 'iceGiant', 'blackHole'].includes(candidate.type));
    return { starId: star.id, bodyIndex: body.index, bodyId: body.bodyId };
  });
  await page.evaluate((id) => {
    NMS.openStarMap();
    NMS.selectStarMapTarget(id);
  }, warpTarget.starId);
  await page.locator(`#sm-systemGlyph [data-glyph-index="${warpTarget.bodyIndex}"]`).click({ force: true });
  await page.waitForFunction(() => document.querySelector('#sm-planetLeft')?.classList.contains('active'));
  await page.evaluate(() => NMS._internals.starMap.warpToSelection());
  await page.waitForFunction(() => !document.getElementById('route-choice').classList.contains('hidden'), null,
    { timeout: 60000 });
  const immediatePreparation = await page.evaluate(() => NMS.warpPreparationState());
  await page.evaluate(() => {
    window.__warpFrameGaps = [];
    window.__warpFrameGapsPhase1 = [];
    window.__warpLongFrames = [];
    window.__warpTracePaused = false;
    window.__warpTraceReset = false;
    let previous = performance.now();
    let started = false;
    const sample = (now) => {
      if (NMS.state === 'warp') started = true;
      if (started && NMS.state !== 'warp') return;
      if (started && window.__warpTraceReset) {
        window.__warpFrameGapsPhase1 = window.__warpFrameGaps;
        window.__warpFrameGaps = [];
        window.__warpLongFrames = [];
        window.__warpTraceReset = false;
        previous = now;
      }
      if (started && !window.__warpTracePaused) {
        const gap = now - previous;
        window.__warpFrameGaps.push(gap);
        if (gap > 100) {
          const system = NMS._internals.universe.system;
          window.__warpLongFrames.push({
            gap,
            systemId: system?.star?.id || null,
            builtBodies: system?.bodyById?.size || 0,
            totalBodies: system?._specs?.length || 0,
            built: system?.built || false,
            warp: NMS.warp(),
            pendingChunks: NMS.stats().pending,
          });
        }
      }
      previous = now;
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await page.locator('#route-warp-btn').click();
  await page.waitForFunction(() => NMS.state === 'warp'
    && document.body.classList.contains('travel-cinematic'), null, { timeout: 10000 });
  check(immediatePreparation.routeStarId === warpTarget.starId,
    `stellar warp accepts the real button immediately (pre-click terrain ${immediatePreparation.lodWarmState}, water ${immediatePreparation.waterWarmState})`);
  await page.waitForFunction(() => getComputedStyle(document.getElementById('ship-hud-stage')).visibility === 'hidden',
    null, { timeout: 3000 }).catch(() => {});
  const warpHudHidden = await page.evaluate(() => (getComputedStyle(
    document.getElementById('ship-hud-stage'),
  ).visibility === 'hidden' ? 'none' : 'shown'));
  check(warpHudHidden === 'none', 'stellar warp hides the complete cockpit HUD');
  await page.waitForFunction(() => NMS.state === 'warp' && NMS.warp() > 0.72,
    null, { timeout: 20000 });
  await page.evaluate(() => { window.__warpTracePaused = true; });
  await page.screenshot({ path: warpTunnelFrameA });
  await page.waitForTimeout(180);
  await page.screenshot({ path: warpTunnelFrameB });
  const [warpTunnelA, warpTunnelB] = await Promise.all([
    readFile(warpTunnelFrameA),
    readFile(warpTunnelFrameB),
  ]).then((buffers) => buffers.map((buffer) => PNG.sync.read(buffer)));
  let warpTunnelChanged = 0;
  for (let i = 0; i < warpTunnelA.data.length; i += 4) {
    const delta = Math.abs(warpTunnelA.data[i] - warpTunnelB.data[i])
      + Math.abs(warpTunnelA.data[i + 1] - warpTunnelB.data[i + 1])
      + Math.abs(warpTunnelA.data[i + 2] - warpTunnelB.data[i + 2]);
    if (delta > 24) warpTunnelChanged++;
  }
  check(warpTunnelChanged > 1200,
    `perspective warp starflow remains visibly alive (${warpTunnelChanged} changed pixels)`);
  await page.evaluate(() => {
    window.__warpTracePaused = false;
    window.__warpTraceReset = true;
  });
  await page.waitForFunction((target) => NMS.state === 'space'
    && NMS.system().id === target.starId
    && (NMS.volumeState().activeBodyId
      || NMS._pipeline?.cloudPass?.activePlanet?.bodyId
      || NMS._pipeline?.atmospherePass?.activePlanet?.bodyId) === target.bodyId,
  warpTarget, { timeout: 90000 });
  const arrival = await page.evaluate((target) => {
    const { universe, nav, camera } = NMS._internals;
    const body = universe.system.bodyById.get(target.bodyId);
    const stalePlanets = universe.fadingSystem?.planets?.map((planet) => ({
      bodyId: planet.bodyId,
      distance: nav.pos.distanceTo(planet.posUniv),
      radius: planet.R,
      ring: !!planet.ringMesh,
    })) || [];
    const activeMediumBodyId = NMS.volumeState().activeBodyId
      || NMS._pipeline?.cloudPass?.activePlanet?.bodyId
      || NMS._pipeline?.atmospherePass?.activePlanet?.bodyId
      || null;
    return {
      state: NMS.state,
      systemId: NMS.system().id,
      bodyId: body?.bodyId || null,
      bodyName: body?.name || null,
      position: NMS.pos(),
      distanceRatio: body ? nav.pos.distanceTo(body.posUniv) / body.R : null,
      fov: camera.fov,
      // BASE_FOV plus the view mode's offset (the chase view pulls in to 52°).
      baseFov: 62 + NMS._internals.shipView.fovOffset(),
      warp: NMS.warp(),
      volume: NMS.volumeState(),
      activeMediumBodyId,
      stalePlanets,
      gpuErrors: window.__riftGpuErrors || [],
      frameGaps: window.__warpFrameGaps || [],
      phase1FrameGaps: window.__warpFrameGapsPhase1 || [],
      longFrames: window.__warpLongFrames || [],
    };
  }, warpTarget);
  check(arrival.state === 'space' && arrival.systemId === warpTarget.starId,
    'stellar warp completes in the selected destination system');
  check(arrival.position.every(Number.isFinite) && arrival.warp === 0 && Math.abs(arrival.fov - arrival.baseFov) < 0.1,
    `stellar warp restores finite navigation state and the base camera (fov ${arrival.fov.toFixed(2)} vs ${arrival.baseFov.toFixed(2)}, warp ${arrival.warp})`);
  check(arrival.bodyId === warpTarget.bodyId && arrival.activeMediumBodyId === warpTarget.bodyId,
    `arrival medium belongs to the selected body (${arrival.bodyName || arrival.bodyId})`);
  check(arrival.gpuErrors.length === 0,
    `stellar warp arrival produces no uncaptured WebGPU errors (${arrival.gpuErrors.length})`);
  const sortedWarpGaps = arrival.frameGaps.filter((gap) => gap >= 0)
    .sort((a, b) => a - b);
  const phase1WarpMax = Math.max(0, ...arrival.phase1FrameGaps);
  const warpP95 = sortedWarpGaps[Math.floor(sortedWarpGaps.length * 0.95)] || 0;
  const warpMaxGap = sortedWarpGaps.at(-1) || 0;
  const warpFrozenGaps = sortedWarpGaps.filter((gap) => gap > 250).length;
  check(warpFrozenGaps === 0,
    `stellar warp has no frozen-effect frame gaps (p95 ${warpP95.toFixed(1)} ms, max ${warpMaxGap.toFixed(1)} ms, spool ${phase1WarpMax.toFixed(1)} ms)`);
  if (arrival.longFrames.length) console.log('warp long frames:', arrival.longFrames);
  const visibleStalePlanets = arrival.stalePlanets.filter((planet) =>
    planet.distance < Math.max(planet.radius * 64, 1.4e9));
  check(visibleStalePlanets.length === 0,
    `stellar warp leaves no old-system planet or ring near the arrival camera (${visibleStalePlanets.length})`);
  if (arrival.gpuErrors.length) {
    console.log('warp GPU errors:', [...new Set(arrival.gpuErrors)].slice(0, 5));
  }
  if (arrival.stalePlanets.length) {
    console.log('warp fading-system planets:', arrival.stalePlanets);
  }
  await page.screenshot({ path: warpArrivalFrame });
  const beforeMove = await page.evaluate('NMS.pos()');
  const frameBeforeMove = await page.evaluate('NMS.frame()');
  await page.keyboard.down('KeyW');
  // The main drive now accelerates from rest instead of setting cruise
  // speed immediately. Allow time to cover the same 100 m under thrust.
  await page.waitForTimeout(4000);
  await page.keyboard.up('KeyW');
  const afterMove = await page.evaluate('NMS.pos()');
  const frameAfterMove = await page.evaluate('NMS.frame()');
  await page.screenshot({ path: warpMovedFrame });
  const [warpBeforePng, warpAfterPng] = await Promise.all([
    readFile(warpArrivalFrame),
    readFile(warpMovedFrame),
  ]).then((buffers) => buffers.map((buffer) => PNG.sync.read(buffer)));
  let warpChangedPixels = 0;
  for (let i = 0; i < warpBeforePng.data.length; i += 4) {
    const delta = Math.abs(warpBeforePng.data[i] - warpAfterPng.data[i])
      + Math.abs(warpBeforePng.data[i + 1] - warpAfterPng.data[i + 1])
      + Math.abs(warpBeforePng.data[i + 2] - warpAfterPng.data[i + 2]);
    if (delta > 24) warpChangedPixels++;
  }
  const moved = Math.hypot(...afterMove.map((value, index) => value - beforeMove[index]));
  check(moved > 100 && frameAfterMove > frameBeforeMove + 2,
    `post-warp controls and rendered frames remain live (${moved.toFixed(1)} m, ${frameAfterMove - frameBeforeMove} frames)`);
  check(warpChangedPixels > 1200,
    `post-warp forward flight visibly changes the final image (${warpChangedPixels} changed pixels)`);

  const hole = await page.evaluate(() => {
    NMS.openStarMap();
    const map = NMS._internals.starMap;
    const star = map.globalStars.find(s => s.kind === 'blackHole');
    NMS.selectStarMapTarget(star.id);
    const body = map.systemPreview(star).bodies.find(b => b.type === 'blackHole');
    return { star: star.id, id: body.bodyId, index: body.index };
  });
  await page.locator(`#sm-systemGlyph [data-glyph-index="${hole.index}"]`).click({ force: true });
  await page.locator('#sm-routeAction').click();
  await page.locator('#route-rift-btn').click();
  await page.waitForFunction(() => NMS.riftState().anchorLocked, null, { timeout: 90000 });
  await page.evaluate(() => NMS.approachRift(25));
  await page.keyboard.down('KeyW');
  try {
    await page.waitForFunction(() => NMS.riftState().arrived, null, { timeout: 20000 });
  } finally { await page.keyboard.up('KeyW'); }
  await page.waitForFunction(() => !NMS.riftState().active);
  check(await page.evaluate(({ star, id }) => NMS._internals.universe.system.star.id === star
    && NMS._internals.universe.system.compactObjects.includes(NMS._internals.universe.system.bodyById.get(id))
    && NMS.state === 'space', hole), 'black-hole fold closes in the selected system and resumes flight');
  check(shaderErrors.length === 0, 'rift shaders compile without browser errors');
  check(errors.length === 0, 'rift traversal produces no page errors');
  console.log(`captures: ${routeFrame}, ${routeMobileFrame}, ${openingFrame}, ${frameA}, ${frameB}, ${thresholdFrame}, ${arrivalFrame}, ${warpTunnelFrameA}, ${warpTunnelFrameB}, ${warpArrivalFrame}, ${warpMovedFrame}`);
} finally {
  await context.close();
  await browser.close();
  server.close();
}

console.log(failures || errors.length || shaderErrors.length
  ? `DONE: ${failures} check failure(s), ${errors.length} page error(s), ${shaderErrors.length} shader/console error(s)`
  : 'DONE - spatial-rift browser checks passed');
if (shaderErrors.length) console.error(JSON.stringify({ shaderErrors }, null, 2));
if (shaderWarnings.length) console.warn(`non-fatal GLSL precision warnings: ${shaderWarnings.length}`);
process.exit(failures || errors.length || shaderErrors.length ? 1 : 0);
