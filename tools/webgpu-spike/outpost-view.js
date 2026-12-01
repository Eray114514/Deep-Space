// Put the player at the mining yard on MW-0019 planet-0. Use a fixed camera
// on either side of the crane and leave the game's surface lighting active.
export async function outpostView(sunlit = true) {
  const T = NMS._THREE;
  const { universe, nav, walkCtl } = NMS._internals;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  NMS.setTimeFrozen(true);
  NMS.setTime(0);
  const star = universe.nearStarsList.find((s) => s.id === 'MW-0019');
  nav.pos.copy(star.pos).add(new T.Vector3(0, 0, 3e11));
  const system = universe.setSystem(star, false, { fadeInPlanets: false });
  system.buildBody('planet-0');
  const i = system.planets.findIndex((p) => p.bodyId === 'planet-0');
  NMS.land(i);
  await sleep(1500);
  const planet = system.planets[i], site = planet.civilizationVisual;
  const local = (x, y, z) => new T.Vector3(x, y, z).applyQuaternion(site.quaternion).add(site.position);
  const place = () => {
    const eye = local(12, 0, -4).normalize();
    eye.multiplyScalar(planet.surfaceRadius(eye) + 1.7);
    const aim = local(41, 9, -28).sub(eye).normalize();
    walkCtl.enter(planet, eye, aim);
    walkCtl.update(0.001);
  };
  place();
  NMS.setSunAltitude(i, 32);
  place();
  // Keep the eye above the pad and independent of walking bob and terrain LOD.
  const { nodePipeline, camera } = NMS._internals;
  const aim = new T.Vector3(42, 10, -31);
  const offset = planet.sunDirLocal.clone().applyQuaternion(site.quaternion.clone().invert());
  offset.y = 0;
  const eyeLocal = sunlit ? aim.clone().addScaledVector(offset.normalize(), 50) : new T.Vector3(12, 14, -4);
  if (sunlit) eyeLocal.y = 18;
  const submit = nodePipeline.submitFrame.bind(nodePipeline);
  nodePipeline.submitFrame = (work) => submit((draw) => work((options) => {
    site.updateWorldMatrix(true, false);
    const eye = site.localToWorld(eyeLocal.clone());
    camera.position.copy(camera.parent ? camera.parent.worldToLocal(eye) : eye);
    camera.up.set(0, 1, 0).transformDirection(site.matrixWorld);
    camera.lookAt(site.localToWorld(aim.clone()));
    camera.updateMatrixWorld(true);
    if (!window.__outpostSelection) return draw(options);
    const masked = new Map();
    NMS._internals.scene.traverse((o) => {
      if (o.material && !window.__outpostSelection.has(o)) {
        masked.set(o, o.layers.mask);
        o.layers.disableAll();
      }
    });
    try {
      const result = draw(options);
      if (result !== false) window.__outpostFrames++;
      return result;
    } finally {
      for (const [o, mask] of masked) o.layers.mask = mask;
    }
  }));
}

// Draw with the game's camera, lights, material env maps and shadow
// configuration. Inspect scene-linear light independently of post or exposure.
export async function managedOutpost(mode = 'lit') {
  const T = NMS._THREE;
  const { universe, renderer, scene, camera } = NMS._internals;
  const site = universe.system.planets.find((p) => p.bodyId === 'planet-0').civilizationVisual;
  const keep = new Set(), materials = new Set(), craneMaterials = new Set();
  site.traverseVisible((o) => {
    if (!o.isMesh) return;
    const list = [o.material].flat();
    if (list.every((m) => !m.isShaderMaterial && !m.userData.wgslWorld &&
      m.onBeforeCompile === T.Material.prototype.onBeforeCompile)) {
      keep.add(o);
      for (const m of list) materials.add(m);
    }
  });
  if (!keep.size) throw new Error('Empty outpost selection');
  site.getObjectByName('rtg_crane').traverse((o) => {
    if (keep.has(o)) for (const m of [o.material].flat()) craneMaterials.add(m);
  });
  const width = 1024, height = 576;
  const target = new T.WebGLRenderTarget(width, height, { type: T.HalfFloatType });
  const prev = renderer.getRenderTarget(), bg = scene.background;
  const clearColor = renderer.getClearColor(new T.Color()), alpha = renderer.getClearAlpha();
  const masks = new Map(), lights = [];
  const savedMaps = new Map(), receivers = new Map(), suns = [];
  if (mode === 'noenv') for (const m of materials) {
    if (!m.envMap) continue;
    savedMaps.set(m, m.envMap);
    m.envMap = null;
    m.needsUpdate = true;
  }
  if (mode === 'noshadow') for (const o of keep) {
    receivers.set(o, o.receiveShadow);
    o.receiveShadow = false;
  }
  scene.traverse((o) => {
    if (o.material && !keep.has(o)) {
      masks.set(o, o.layers.mask);
      o.layers.disableAll();
    }
  });
  scene.traverseVisible((o) => {
    if (mode === 'nosun' && o.isDirectionalLight) {
      suns.push([o, o.layers.mask]);
      o.layers.disableAll();
    }
    if (o.isLight && camera.layers.test(o.layers)) lights.push([o.type, o.intensity, o.color.toArray()]);
  });
  const gpu = !!renderer.isWebGPURenderer;
  let pixels;
  try {
    scene.background = null;
    renderer.setClearColor(0, 0);
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, camera);
    if (gpu) pixels = renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height);
    else {
      pixels = new Uint16Array(width * height * 4);
      renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
    }
  } catch (error) {
    target.dispose();
    throw error;
  } finally {
    for (const [o, mask] of masks) o.layers.mask = mask;
    renderer.setRenderTarget(prev);
    renderer.setClearColor(clearColor, alpha);
    scene.background = bg;
    for (const [m, env] of savedMaps) { m.envMap = env; m.needsUpdate = true; }
    for (const [o, receive] of receivers) o.receiveShadow = receive;
    for (const [o, mask] of suns) o.layers.mask = mask;
  }
  const data = await Promise.resolve(pixels).finally(() => target.dispose());
  const half = new Uint16Array(data.buffer, data.byteOffset, width * height * 4);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d'), img = ctx.createImageData(width, height);
  const linear = T.DataUtils.fromHalfFloat;
  let count = 0, luminance = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const src = ((gpu ? y : height - y - 1) * width + x) * 4;
    const dst = (y * width + x) * 4;
    if (linear(half[src + 3]) > 0) {
      count++;
      luminance += linear(half[src]) * 0.2126 + linear(half[src + 1]) * 0.7152 + linear(half[src + 2]) * 0.0722;
      for (let c = 0; c < 3; c++) {
        const v = linear(half[src + c]);
        img.data[dst + c] = 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
      }
      img.data[dst + 3] = 255;
    }
  }
  if (!count) throw new Error('No managed outpost pixels in the capture');
  ctx.putImageData(img, 0, 0);
  const crane = [...craneMaterials].map((m) => ({
    name: m.name, metalness: m.metalness, map: m.map?.name ?? null, env: m.envMap?.name ?? null,
  }));
  window.__outpostMeshes = keep;
  return { png: canvas.toDataURL().split(',')[1], count, luminance: luminance / count,
    exposure: renderer.toneMappingExposure, toneMapping: renderer.toneMapping,
    sceneEnvironment: scene.environment?.name ?? null, crane,
    meshes: keep.size, materials: materials.size, withEnvMap: [...materials].filter((m) => m.envMap).length, lights };
}
