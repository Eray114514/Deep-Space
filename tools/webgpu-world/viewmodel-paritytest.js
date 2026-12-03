// World-material parity: first-person weapon viewmodel materials (G13) in
// src/weapons/pac9-viewmodel.js, src/weapons/viewmodel-kit.js, and
// src/weapons/viewmodels.js (port: src/webgpu/world/materials/viewmodel-wgsl.js).
//   node tools/webgpu-world/viewmodel-paritytest.js [case]
//
// Cases:
//   pac9-body-dry        viewmodel-pac9 anodised/phosphate/polymer/polymer_tan, wet=0
//   pac9-body-wet        viewmodel-pac9 anodised/phosphate/polymer/polymer_tan, wet=0.85
//   pac9-markings        pac9-viewmodel.js receiver marking decals (transparent, double-sided,
//                        polygon offset) over the body; standard-wgsl.js
//   pac9-reddot          pac9-viewmodel.js buildRedDotLens (reticle + dichroic glass)
//   pac9-muzzle-flash    pac9-viewmodel.js buildMuzzleFlash (aType 0..4, additive)
//   kit-detail-dry       viewmodel-kit.js applyDetailShader kinds 0/1/2/-1, maps + non-morph hand, wet=0
//   kit-detail-wet       viewmodel-kit.js applyDetailShader kinds 0/1/2/-1, maps + non-morph hand, wet=0.85
//   kit-optic-lenses     viewmodel-kit.js buildOpticLens (dot, holo, chevron, microdot)
//   kit-muzzle-flash     viewmodel-kit.js buildMuzzleFlash (unsuppressed + suppressed)
//   kit-scope-display    viewmodel-kit.js buildMagnifiedScopeDisplay (ADS live tScope + hip dark tube)
//   tactical-laser       viewmodels.js buildTacticalLaser (crossed additive beam)
import { runWorldParity, report } from './world-parity.js';

const DETERMINISTIC_ENV_SRC = `
function makeDeterministicCubeUV(T) {
  const W = 768, H = 1024, half = new Uint16Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    const v = y / H;
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const k = (y * W + x) * 4;
      const sky = 0.5 + 0.5 * Math.sin(u * 6.283185 + v * 3.141593);
      const sun = Math.pow(Math.max(0, 0.5 + 0.5 * Math.cos(u * 12.56637 - v * 6.283185)), 4);
      half[k] = T.DataUtils.toHalfFloat(0.24 + 0.42 * sky + 0.55 * sun);
      half[k + 1] = T.DataUtils.toHalfFloat(0.28 + 0.40 * (0.5 + 0.5 * Math.cos(u * 9.42478 + v * 6.283185)) + 0.35 * sun);
      half[k + 2] = T.DataUtils.toHalfFloat(0.32 + 0.46 * (1 - v) + 0.18 * sun);
      half[k + 3] = T.DataUtils.toHalfFloat(1);
    }
  }
  const env = new T.DataTexture(half, W, H, T.RGBAFormat, T.HalfFloatType);
  env.name = 'vm-synth-cubeuv';
  env.mapping = T.CubeUVReflectionMapping;
  env.minFilter = T.LinearFilter;
  env.magFilter = T.LinearFilter;
  env.generateMipmaps = false;
  env.needsUpdate = true;
  return env;
}

function makeDeterministicMaps(T) {
  const S = 128;
  const alb = new Uint8Array(S * S * 4);
  const nrm = new Uint8Array(S * S * 4);
  const orm = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, k = (y * S + x) * 4;
    alb[k] = Math.round(70 + 135 * u + 30 * Math.sin(v * 18.849556));
    alb[k + 1] = Math.round(60 + 125 * v + 25 * Math.cos(u * 12.56637));
    alb[k + 2] = Math.round(80 + 110 * (1 - u) * (0.4 + 0.6 * v));
    alb[k + 3] = 255;
    const nx = 0.36 * Math.sin(u * 25.13274) + 0.16 * (v - 0.5);
    const ny = 0.34 * Math.cos(v * 18.84956) - 0.14 * (u - 0.5);
    const nz = Math.sqrt(Math.max(0.1, 1 - nx * nx - ny * ny));
    nrm[k] = Math.round((nx * 0.5 + 0.5) * 255);
    nrm[k + 1] = Math.round((ny * 0.5 + 0.5) * 255);
    nrm[k + 2] = Math.round((nz * 0.5 + 0.5) * 255);
    nrm[k + 3] = 255;
    orm[k] = 255;
    orm[k + 1] = Math.round((0.28 + 0.60 * (0.4 * u + 0.6 * v)) * 255);
    orm[k + 2] = Math.round((0.15 + 0.80 * (u > 0.45 ? 1 : 0.2)) * 255);
    orm[k + 3] = 255;
  }
  const mk = (data, name, srgb, rep) => {
    const tex = new T.DataTexture(data, S, S, T.RGBAFormat, T.UnsignedByteType);
    tex.name = name;
    tex.colorSpace = srgb ? T.SRGBColorSpace : T.NoColorSpace;
    tex.wrapS = T.RepeatWrapping;
    tex.wrapT = T.RepeatWrapping;
    tex.repeat.set(rep, rep);
    tex.minFilter = T.LinearFilter;
    tex.magFilter = T.LinearFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    return tex;
  };
  return {
    map: mk(alb, 'vm-synth-albedo', true, 2),
    normalMap: mk(nrm, 'vm-synth-normal', false, 5),
    roughnessMap: mk(orm, 'vm-synth-orm', false, 3),
    metalnessMap: mk(orm, 'vm-synth-metal', false, 3),
  };
}

function makeDeterministicScopeTex(T) {
  const S = 128;
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, k = (y * S + x) * 4;
    const sky = v > 0.48;
    const checker = (((Math.floor(u * 12) + Math.floor(v * 12)) & 1) ? 1 : 0.55);
    if (sky) {
      data[k] = Math.round((40 + 140 * (1 - v)) * (0.85 + 0.15 * Math.sin(u * 18.85)));
      data[k + 1] = Math.round((75 + 120 * (1 - v)));
      data[k + 2] = Math.round(145 + 95 * v);
    } else {
      data[k] = Math.round((55 + 110 * u) * checker);
      data[k + 1] = Math.round((85 + 90 * v) * checker);
      data[k + 2] = Math.round((35 + 65 * (1 - u)) * checker);
    }
    data[k + 3] = 255;
  }
  const tex = new T.DataTexture(data, S, S, T.RGBAFormat, T.UnsignedByteType);
  tex.name = 'vm-synth-scope';
  tex.colorSpace = T.LinearSRGBColorSpace;
  tex.minFilter = T.LinearFilter;
  tex.magFilter = T.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function setupWeaponLayer7(T) {
  const { camera, surfaceWeapons } = NMS._internals;
  surfaceWeapons.lighting.root.visible = true;
  surfaceWeapons.lighting.suns[0].intensity = 2.6;
  surfaceWeapons.lighting.suns[0].color.setRGB(1.0, 0.92, 0.80);
  surfaceWeapons.lighting.suns[1].intensity = 0.55;
  surfaceWeapons.lighting.suns[1].color.setRGB(0.55, 0.72, 1.0);
  surfaceWeapons.lighting.hemi.intensity = 0.75;
  surfaceWeapons.lighting.hemi.color.setRGB(0.65, 0.80, 1.0);
  surfaceWeapons.lighting.hemi.groundColor.setRGB(0.24, 0.22, 0.18);
  surfaceWeapons.lighting.ambient.intensity = 0.16;
  camera.near = 0.01;
  camera.far = 50;
  camera.fov = 54;
  camera.updateProjectionMatrix();
  camera.layers.set(7);
}
`;

function pac9BodyView(wet) {
  return `(async () => {
  const T = NMS._THREE;
  const { outpostView } = await import('/tools/webgpu-spike/outpost-view.js');
  await outpostView(true);
  ${DETERMINISTIC_ENV_SRC}
  const { scene, surfaceWeapons } = NMS._internals;
  const env = makeDeterministicCubeUV(T);
  const pac9 = surfaceWeapons.ensureModel(0);
  pac9.group.visible = true;
  surfaceWeapons.rig.visible = true;
  pac9.viewmodel.setWetness(${wet});
  pac9.group.position.set(0.05, -0.04, -0.26);
  pac9.group.rotation.set(${wet > 0 ? 0.32 : 0.12}, 0.52, -0.14, 'YXZ');
  pac9.group.updateMatrixWorld(true);
  pac9.group.traverse((o) => {
    if (!o.isMesh || !o.material) return;
    if (/^pac9_(anodised|phosphate|polymer|polymer_tan)$/.test(o.material.name || '')) {
      o.material.envMap = env;
      o.material.envMapIntensity = 1.25;
      o.material.needsUpdate = true;
    }
  });
  setupWeaponLayer7(T);
  await new Promise((r) => setTimeout(r, 1000));
})()`;
}

const pac9BodySelect = (wet) => `(scene) => {
  const { camera, surfaceWeapons } = NMS._internals;
  camera.layers.set(7);
  camera.near = 0.01;
  camera.far = 50;
  camera.fov = 54;
  camera.updateProjectionMatrix();
  const pac9 = surfaceWeapons.ensureModel(0);
  pac9.group.visible = true;
  surfaceWeapons.rig.visible = true;
  surfaceWeapons.lighting.root.visible = true;
  pac9.viewmodel.setWetness(${wet});
  pac9.group.position.set(0.05, -0.04, -0.26);
  pac9.group.rotation.set(${wet > 0 ? 0.32 : 0.12}, 0.52, -0.14, 'YXZ');
  pac9.group.updateMatrixWorld(true);
  const meshes = [];
  pac9.group.traverse((o) => {
    if (o.isMesh && /^pac9_(anodised|phosphate|polymer|polymer_tan)$/.test(o.material?.name || '')) {
      meshes.push(o);
    }
  });
  return meshes;
}`;

// The marking decal mesh over the dry body. It shares the body's synthetic
// environment so both backends reflect the same PMREM.
const pac9MarkingsSelect = `(scene) => {
  const meshes = (${pac9BodySelect(0)})(scene);
  const env = meshes[0].material.envMap;
  NMS._internals.surfaceWeapons.ensureModel(0).group.traverse((o) => {
    const m = o.material;
    if (o.isMesh && m?.isMeshStandardMaterial && m.transparent && m.map && m.polygonOffsetUnits === -3) {
      m.envMap = env;
      m.envMapIntensity = 1.25;
      meshes.push(o);
    }
  });
  return meshes;
}`;
const pac9RedDotView = `(async () => {
  const T = NMS._THREE;
  const { outpostView } = await import('/tools/webgpu-spike/outpost-view.js');
  await outpostView(true);
  ${DETERMINISTIC_ENV_SRC}
  const { surfaceWeapons } = NMS._internals;
  const pac9 = surfaceWeapons.ensureModel(0);
  pac9.group.visible = true;
  surfaceWeapons.rig.visible = true;
  // Aim near sightY = 0.069, z = -0.031 so the red-dot glass fills the center of the view.
  pac9.group.position.set(0.002, -0.068, -0.025);
  pac9.group.rotation.set(0.015, 0.02, 0.0, 'YXZ');
  pac9.group.updateMatrixWorld(true);
  setupWeaponLayer7(T);
  await new Promise((r) => setTimeout(r, 1000));
})()`;

const pac9RedDotSelect = `(scene) => {
  const { camera, surfaceWeapons } = NMS._internals;
  camera.layers.set(7);
  camera.near = 0.01;
  camera.far = 50;
  camera.fov = 54;
  camera.updateProjectionMatrix();
  const pac9 = surfaceWeapons.ensureModel(0);
  pac9.group.visible = true;
  surfaceWeapons.rig.visible = true;
  pac9.group.position.set(0.002, -0.068, -0.025);
  pac9.group.rotation.set(0.015, 0.02, 0.0, 'YXZ');
  pac9.group.updateMatrixWorld(true);
  const meshes = [];
  pac9.group.traverse((o) => {
    if (o.isMesh && o.material?.isShaderMaterial && o.material.uniforms?.uBright && !o.material.uniforms?.uReticleMode) {
      const u = o.material.uniforms;
      u.uBright.value = 7.0;
      u.uTilt.value = 0.1;
      u.uSun.value.set(0.45, 0.62, -0.64).normalize();
      u.uSunCol.value.setRGB(1.2, 0.88, 0.52);
      u.uZen.value.setRGB(0.08, 0.14, 0.28);
      u.uHor.value.setRGB(0.42, 0.50, 0.62);
      meshes.push(o);
    }
  });
  return meshes;
}`;

const pac9MuzzleFlashView = `(async () => {
  const T = NMS._THREE;
  const { outpostView } = await import('/tools/webgpu-spike/outpost-view.js');
  await outpostView(true);
  ${DETERMINISTIC_ENV_SRC}
  const { surfaceWeapons } = NMS._internals;
  const pac9 = surfaceWeapons.ensureModel(0);
  pac9.group.visible = true;
  surfaceWeapons.rig.visible = true;
  setupWeaponLayer7(T);
  await new Promise((r) => setTimeout(r, 1000));
})()`;

const pac9MuzzleFlashSelect = `(scene) => {
  const { camera, surfaceWeapons } = NMS._internals;
  camera.layers.set(7);
  camera.near = 0.01;
  camera.far = 50;
  camera.fov = 54;
  camera.updateProjectionMatrix();
  const pac9 = surfaceWeapons.ensureModel(0);
  pac9.group.visible = true;
  surfaceWeapons.rig.visible = true;
  // Place rifle so muzzle (0, 0, -0.531) sits ~0.42 m in front of camera at a 3/4 angle.
  pac9.group.position.set(0.24, -0.02, 0.04);
  pac9.group.rotation.set(0.18, 0.62, 0.0, 'YXZ');
  const meshes = [];
  pac9.group.traverse((o) => {
    if (o.isMesh && o.material?.isShaderMaterial && o.material.uniforms?.uSeed && o.geometry?.attributes?.aType) {
      o.visible = true;
      o.scale.set(1.15, 1.15, 1.15);
      o.rotation.set(0, 0, 0.25);
      const u = o.material.uniforms;
      u.uSeed.value = 42.5;
      u.uInt.value = 5.5;
      u.uHeat.value = 1.6;
      u.uJet.value = 0.95;
      meshes.push(o);
    }
  });
  pac9.group.updateMatrixWorld(true);
  return meshes;
}`;

function kitDetailView(wet) {
  return `(async () => {
  const T = NMS._THREE;
  const { outpostView } = await import('/tools/webgpu-spike/outpost-view.js');
  await outpostView(true);
  ${DETERMINISTIC_ENV_SRC}
  const { camera, surfaceWeapons } = NMS._internals;
  const kit = await import('/src/weapons/viewmodel-kit.js');
  const old = camera.getObjectByName('__g13_kit_detail');
  if (old) camera.remove(old);
  const group = new T.Group();
  group.name = '__g13_kit_detail';
  const env = makeDeterministicCubeUV(T);
  const maps = makeDeterministicMaps(T);
  const wetU = { value: ${wet} };
  // Outpost local-up (deterministic) so overhead rain beads form on top surfaces
  // just as WeaponLighting/SurfaceWeapons supply lf.worldUp in gameplay.
  const worldUp = new T.Vector3(0.00088, -0.59634, -0.80273).normalize();
  kit.SHARED_RAIN_WETNESS.value = ${wet};
  group.userData.applyEnv = () => {
    kit.SHARED_RAIN_WETNESS.value = ${wet};
    wetU.value = ${wet};
    kit.setLensEnvironment({ worldUp });
  };
  group.userData.applyEnv();

  const addVertexColors = (geo) => {
    const pos = geo.attributes.position;
    const arr = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      arr[i * 3] = 0.72 + 0.28 * Math.sin(pos.getX(i) * 14.0 + 0.4);
      arr[i * 3 + 1] = 0.72 + 0.28 * Math.cos(pos.getY(i) * 16.0 + 0.2);
      arr[i * 3 + 2] = 0.70 + 0.30 * Math.sin(pos.getZ(i) * 18.0 + 0.9);
    }
    geo.setAttribute('color', new T.BufferAttribute(arr, 3));
    return geo;
  };

  const prep = (m) => {
    m.envMap = env;
    m.envMapIntensity = 1.25;
    m.needsUpdate = true;
    return m;
  };

  // 1. kind=0 anodised (unmapped, vertexColors)
  const m0 = prep(kit.applyDetailShader(kit.VIEWMODEL_BASE_COLOURS.anodized_black(), 0, wetU));
  // 2. kind=1 machined (unmapped, vertexColors)
  const m1 = prep(kit.applyDetailShader(kit.VIEWMODEL_BASE_COLOURS.gunmetal(), 1, wetU));
  // 3. kind=2 polymer (unmapped, vertexColors)
  const m2 = prep(kit.applyDetailShader(kit.VIEWMODEL_BASE_COLOURS.polymer(), 2, wetU));
  // 4. kind=-1 wetness-only (unmapped, vertexColors)
  const mWetOnly = prep(kit.applyDetailShader(new T.MeshStandardMaterial({
    color: new T.Color(0.28, 0.22, 0.16), roughness: 0.48, metalness: 0.35, vertexColors: true,
  }), -1, wetU));
  // 5. kind=0 with normalMap + roughnessMap + vertexColors (weapons-engine body pattern)
  const mNR = prep(kit.applyDetailShader(new T.MeshStandardMaterial({
    color: new T.Color(0.22, 0.24, 0.26), roughness: 0.65, metalness: 0.78, vertexColors: true,
    normalMap: maps.normalMap, roughnessMap: maps.roughnessMap, normalScale: new T.Vector2(0.45, 0.45),
  }), 0, wetU));
  // 6. kind=1 with map + normalMap + roughnessMap + metalnessMap, no vertexColors (shell pattern)
  const mAllMaps = prep(kit.applyDetailShader(new T.MeshStandardMaterial({
    color: 0xffffff, roughness: 1.0, metalness: 1.0, vertexColors: false,
    map: maps.map, normalMap: maps.normalMap, roughnessMap: maps.roughnessMap, metalnessMap: maps.metalnessMap,
    normalScale: new T.Vector2(0.85, 0.85),
  }), 1, wetU));

  const place = (geo, mat, x, y, z, rx, ry) => {
    const mesh = new T.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, 0.12);
    mesh.frustumCulled = false;
    group.add(mesh);
  };
  place(addVertexColors(new T.BoxGeometry(0.095, 0.095, 0.095, 4, 4, 4)), m0, -0.24, 0.085, -0.64, 0.26, 0.5);
  place(addVertexColors(new T.CylinderGeometry(0.048, 0.052, 0.105, 24)), m1, -0.08, 0.085, -0.64, 0.28, -0.35);
  place(addVertexColors(new T.SphereGeometry(0.056, 24, 18)), m2, 0.08, 0.085, -0.64, 0.24, 0.6);
  place(addVertexColors(new T.BoxGeometry(0.095, 0.095, 0.095, 4, 4, 4)), mWetOnly, 0.24, 0.085, -0.64, 0.28, -0.45);
  place(addVertexColors(new T.SphereGeometry(0.056, 24, 18)), mNR, -0.18, -0.075, -0.64, 0.26, 0.3);
  place(new T.CylinderGeometry(0.048, 0.048, 0.105, 24), mAllMaps, 0.0, -0.075, -0.64, 0.26, 0.25);

  // 7. Non-morph articulated right hand with fallback glove_fabric + applyDetailShader(kind=2)
  const gloveMat = prep(kit.applyDetailShader(kit.VIEWMODEL_BASE_COLOURS.glove_fabric(), 2, wetU));
  const handRig = kit.createRightHandRig({
    gripPos: [0.22, -0.08, -0.62],
    gloveMaterial: gloveMat,
  });
  handRig.setTriggerFinger(0.45);
  group.add(handRig.group);

  group.traverse((o) => o.layers.set(7));
  camera.add(group);
  camera.updateMatrixWorld(true);
  setupWeaponLayer7(T);
  await new Promise((r) => setTimeout(r, 1000));
})()`;
}

const kitDetailWetSelect = `(scene) => {
  const { camera, surfaceWeapons } = NMS._internals;
  camera.layers.set(7);
  camera.near = 0.01;
  camera.far = 50;
  camera.fov = 54;
  camera.updateProjectionMatrix();
  surfaceWeapons.lighting.root.visible = true;
  const group = camera.getObjectByName('__g13_kit_detail');
  if (!group) throw new Error('__g13_kit_detail not found');
  group.userData.applyEnv?.();
  group.updateMatrixWorld(true);
  const meshes = [];
  group.traverse((o) => { if (o.isMesh) meshes.push(o); });
  return meshes;
}`;

const kitOpticLensesView = `(async () => {
  const T = NMS._THREE;
  const { outpostView } = await import('/tools/webgpu-spike/outpost-view.js');
  await outpostView(true);
  ${DETERMINISTIC_ENV_SRC}
  const { camera } = NMS._internals;
  const kit = await import('/src/weapons/viewmodel-kit.js');
  const old = camera.getObjectByName('__g13_kit_optics');
  if (old) camera.remove(old);
  const group = new T.Group();
  group.name = '__g13_kit_optics';
  kit.setLensEnvironment({
    sunDir: new T.Vector3(0.45, 0.55, -0.70).normalize(),
    sunColor: new T.Color(1.3, 0.92, 0.55),
    skyZenith: new T.Color(0.08, 0.14, 0.28),
    skyHorizon: new T.Color(0.95, 0.62, 0.34),
    skyHorizonAway: new T.Color(0.24, 0.32, 0.44),
    worldUp: new T.Vector3(0, 1, 0),
  });
  const specs = [
    ['dot', [1.0, 0.16, 0.08], -0.055, 0.036],
    ['holo', [1.0, 0.20, 0.10], 0.055, 0.036],
    ['chevron', [0.22, 1.0, 0.42], -0.055, -0.036],
    ['microdot', [1.0, 0.65, 0.12], 0.055, -0.036],
  ];
  for (const [reticle, color, x, y] of specs) {
    const lens = kit.buildOpticLens(kit.rectWindowPoly(0, 0, 0.085, 0.058, 0.006), 0, {
      reticle, color, brightness: 6.5, tilt: 0.12,
    });
    lens.position.set(x, y, -0.22);
    // Aim each lens slightly toward camera so reticle sits inside window.
    lens.lookAt(0, 0, 0);
    lens.rotateY(Math.PI);
    group.add(lens);
  }
  group.traverse((o) => o.layers.set(7));
  camera.add(group);
  camera.updateMatrixWorld(true);
  setupWeaponLayer7(T);
  await new Promise((r) => setTimeout(r, 1000));
})()`;

const kitOpticLensesSelect = `(scene) => {
  const { camera } = NMS._internals;
  camera.layers.set(7);
  camera.near = 0.01;
  camera.far = 50;
  camera.fov = 54;
  camera.updateProjectionMatrix();
  const group = camera.getObjectByName('__g13_kit_optics');
  if (!group) throw new Error('__g13_kit_optics not found');
  group.updateMatrixWorld(true);
  const meshes = [];
  group.traverse((o) => { if (o.isMesh) meshes.push(o); });
  return meshes;
}`;

const kitMuzzleFlashView = `(async () => {
  const T = NMS._THREE;
  const { outpostView } = await import('/tools/webgpu-spike/outpost-view.js');
  await outpostView(true);
  ${DETERMINISTIC_ENV_SRC}
  const { camera } = NMS._internals;
  const kit = await import('/src/weapons/viewmodel-kit.js');
  const old = camera.getObjectByName('__g13_kit_flash');
  if (old) camera.remove(old);
  const group = new T.Group();
  group.name = '__g13_kit_flash';

  const fStd = kit.buildMuzzleFlash({ suppressed: false });
  fStd.position.set(-0.14, 0.0, -0.45);
  fStd.rotation.set(0.2, 0.55, 0.15);
  // Power-of-two seeds avoid ANGLE/D3D11 non-deterministic FMA contraction flips on
  // (n * 127.1 + uSeed * 311.7) (exact exponent shift -> fused === unfused).
  fStd.material.uniforms.uSeed.value = 8.0;
  fStd.material.uniforms.uInt.value = 5.2;
  fStd.material.uniforms.uHeat.value = 1.5;
  fStd.material.uniforms.uJet.value = 0.9;

  const fSup = kit.buildMuzzleFlash({ suppressed: true });
  fSup.position.set(0.14, 0.0, -0.42);
  fSup.rotation.set(-0.18, -0.52, -0.2);
  fSup.scale.setScalar(1.45);
  fSup.material.uniforms.uSeed.value = 32.0;
  fSup.material.uniforms.uInt.value = 6.0;
  fSup.material.uniforms.uHeat.value = 1.8;
  fSup.material.uniforms.uJet.value = 0.45;

  group.add(fStd, fSup);
  group.traverse((o) => o.layers.set(7));
  camera.add(group);
  camera.updateMatrixWorld(true);
  setupWeaponLayer7(T);
  await new Promise((r) => setTimeout(r, 1000));
})()`;

const kitMuzzleFlashSelect = `(scene) => {
  const { camera } = NMS._internals;
  camera.layers.set(7);
  camera.near = 0.01;
  camera.far = 50;
  camera.fov = 54;
  camera.updateProjectionMatrix();
  const group = camera.getObjectByName('__g13_kit_flash');
  if (!group) throw new Error('__g13_kit_flash not found');
  group.updateMatrixWorld(true);
  const meshes = [];
  group.traverse((o) => { if (o.isMesh) meshes.push(o); });
  return meshes;
}`;

const kitScopeDisplayView = `(async () => {
  const T = NMS._THREE;
  const { outpostView } = await import('/tools/webgpu-spike/outpost-view.js');
  await outpostView(true);
  ${DETERMINISTIC_ENV_SRC}
  const { camera } = NMS._internals;
  const kit = await import('/src/weapons/viewmodel-kit.js');
  const old = camera.getObjectByName('__g13_kit_scope');
  if (old) camera.remove(old);
  const group = new T.Group();
  group.name = '__g13_kit_scope';
  kit.setLensEnvironment({
    sunDir: new T.Vector3(0.45, 0.55, -0.70).normalize(),
    sunColor: new T.Color(1.3, 0.92, 0.55),
    skyZenith: new T.Color(0.08, 0.14, 0.28),
    skyHorizon: new T.Color(0.95, 0.62, 0.34),
    skyHorizonAway: new T.Color(0.24, 0.32, 0.44),
    worldUp: new T.Vector3(0, 1, 0),
  });
  const scopeTex = makeDeterministicScopeTex(T);

  // Left: live ADS magnified scope picture + mil-dot + illuminated reticle + eye-box crescent
  const sAds = kit.buildMagnifiedScopeDisplay({ radius: 0.068, y: 0, z: 0, reticleColor: [1.0, 0.22, 0.12] });
  sAds.opticGlass.position.set(-0.078, 0, -0.24);
  sAds.opticGlass.material.map = scopeTex;
  sAds.update({ ads: 0.92, eyeBox: 0.84, eyeOffsetX: 0.08, eyeOffsetY: -0.05 });

  // Right: hip dark-tube multi-coated ocular glass reflection (uHasScope = 0)
  const sHip = kit.buildMagnifiedScopeDisplay({ radius: 0.068, y: 0, z: 0, reticleColor: [1.0, 0.22, 0.12] });
  sHip.opticGlass.position.set(0.078, 0, -0.24);
  sHip.opticGlass.rotation.set(0.18, -0.24, 0);
  sHip.update({ ads: 0.0, eyeBox: 1.0, eyeOffsetX: 0, eyeOffsetY: 0 });

  group.add(sAds.opticGlass, sHip.opticGlass);
  group.traverse((o) => o.layers.set(7));
  camera.add(group);
  camera.updateMatrixWorld(true);
  setupWeaponLayer7(T);
  await new Promise((r) => setTimeout(r, 1000));
})()`;

const kitScopeDisplaySelect = `(scene) => {
  const { camera } = NMS._internals;
  camera.layers.set(7);
  camera.near = 0.01;
  camera.far = 50;
  camera.fov = 54;
  camera.updateProjectionMatrix();
  const group = camera.getObjectByName('__g13_kit_scope');
  if (!group) throw new Error('__g13_kit_scope not found');
  group.updateMatrixWorld(true);
  const meshes = [];
  group.traverse((o) => { if (o.isMesh) meshes.push(o); });
  return meshes;
}`;

const tacticalLaserView = `(async () => {
  const T = NMS._THREE;
  const { outpostView } = await import('/tools/webgpu-spike/outpost-view.js');
  await outpostView(true);
  ${DETERMINISTIC_ENV_SRC}
  const { surfaceWeapons } = NMS._internals;
  // Slot 2 is KR-7 Vantage, which creates buildTacticalLaser in src/weapons/viewmodels.js
  const vantage = surfaceWeapons.ensureModel(2);
  vantage.group.visible = true;
  surfaceWeapons.rig.visible = true;
  setupWeaponLayer7(T);
  await new Promise((r) => setTimeout(r, 1000));
})()`;

const tacticalLaserSelect = `(scene) => {
  const { camera, surfaceWeapons } = NMS._internals;
  camera.layers.set(7);
  camera.near = 0.01;
  camera.far = 50;
  camera.fov = 54;
  camera.updateProjectionMatrix();
  const vantage = surfaceWeapons.ensureModel(2);
  vantage.group.visible = true;
  surfaceWeapons.rig.visible = true;
  // Angle the rifle across the frame so the 2.6 m crossed laser beam is large and clear.
  vantage.group.position.set(0.06, -0.02, -0.14);
  vantage.group.rotation.set(0.05, 0.35, 0.0, 'YXZ');
  const laser = vantage.group.getObjectByName('tactical-laser');
  if (!laser) throw new Error('tactical-laser not found on KR-7 Vantage');
  laser.visible = true;
  laser.scale.set(4.5, 4.5, 1.0);
  const meshes = [];
  laser.traverse((o) => {
    if (o.isMesh && o.material?.isShaderMaterial && o.material.uniforms?.uAlpha) {
      o.material.uniforms.uAlpha.value = 0.78;
      meshes.push(o);
    }
  });
  vantage.group.updateMatrixWorld(true);
  return meshes;
}`;

const CASES = {
  'pac9-body-dry': {
    label: 'viewmodel-pac9 body (pac9_anodised/phosphate/polymer/polymer_tan, wet=0)',
    view: pac9BodyView(0),
    select: pac9BodySelect(0),
  },
  'pac9-body-wet': {
    label: 'viewmodel-pac9 body (pac9_anodised/phosphate/polymer/polymer_tan, wet=0.85)',
    view: pac9BodyView(0.85),
    select: pac9BodySelect(0.85),
  },
  'pac9-markings': {
    label: 'viewmodel-pac9 receiver marking decals over the dry body',
    view: pac9BodyView(0),
    select: pac9MarkingsSelect,
  },
  'pac9-reddot': {
    label: 'pac9-viewmodel.js buildRedDotLens (reticle + dichroic coated glass)',
    view: pac9RedDotView,
    select: pac9RedDotSelect,
  },
  'pac9-muzzle-flash': {
    label: 'pac9-viewmodel.js buildMuzzleFlash (aType 0..4, additive DoubleSide)',
    view: pac9MuzzleFlashView,
    select: pac9MuzzleFlashSelect,
  },
  'kit-detail-dry': {
    label: 'viewmodel-kit.js applyDetailShader (kinds 0/1/2/-1, maps + non-morph hand, wet=0)',
    view: kitDetailView(0),
    select: kitDetailWetSelect,
  },
  'kit-detail-wet': {
    label: 'viewmodel-kit.js applyDetailShader (kinds 0/1/2/-1, maps + non-morph hand, wet=0.85)',
    view: kitDetailView(0.85),
    select: kitDetailWetSelect,
  },
  'kit-optic-lenses': {
    label: 'viewmodel-kit.js buildOpticLens (dot, holo, chevron, microdot)',
    view: kitOpticLensesView,
    select: kitOpticLensesSelect,
  },
  'kit-muzzle-flash': {
    label: 'viewmodel-kit.js buildMuzzleFlash (unsuppressed + suppressed)',
    view: kitMuzzleFlashView,
    select: kitMuzzleFlashSelect,
  },
  'kit-scope-display': {
    label: 'viewmodel-kit.js buildMagnifiedScopeDisplay (ADS tScope + hip dark tube)',
    view: kitScopeDisplayView,
    select: kitScopeDisplaySelect,
  },
  'tactical-laser': {
    label: 'viewmodels.js buildTacticalLaser (crossed additive beam)',
    view: tacticalLaserView,
    select: tacticalLaserSelect,
  },
};

const only = process.argv.slice(2).find((a) => !a.startsWith('-'));
let ok = true;
for (const [key, c] of Object.entries(CASES)) {
  if (only && only !== key) continue;
  const result = await runWorldParity({
    name: `viewmodel-${key}`,
    view: c.view,
    select: c.select,
    settle: 1500,
  });
  ok = report({ ...result, view: c.label }) && ok;
}
if (!ok) process.exitCode = 1;
