// World-material parity: the shared procedural surface material patch
// (applySurfaceMaterialPatch in src/surface/materials.js, port
// src/webgpu/world/materials/surface-material-wgsl.js) through the
// capture-replay framework (world-parity.js).
//   node tools/webgpu-world/surface-material-paritytest.js [sunlit|backlit|interior|transparent|viewmodel|baked-sunlit|baked-viewmodel] [--baked]
//
// All outpost cases use the MW-0019 mining outpost view (outpostView in
// tools/webgpu-spike/outpost-view.js):
//   sunlit       daytime sunlit side of the yard, dry (wet=0), covering
//                non-triplanar SL_TINT 0/1/2/3, SL_FX, SL_ACUT (chainlink
//                alphaTest + DoubleSide), triplanar + vertexColors + DoubleSide
//   backlit      backlit side of the yard, heavy rain (wet=0.85): wet
//                darkening/saturation, vertical streaks, ground splash band
//                (slLow), micro beads, tangent-normal wet flattening
//   interior     interior variant (opts.interior=true, uSlX.x=0.12) under
//                rain (wet=0.85) in the sunlit yard frame
//   transparent  glass / glass_dirty (SL_TINT=3, transparent, depthWrite=false,
//                non-triplanar and triplanar, FrontSide and DoubleSide)
//   viewmodel    the game's own non-skinned `sl` meshes on viewmodel-pac9
//                (brass + glove_fabric, SL_TINT=1, SL_TRIPLANAR, SL_FX,
//                vertexColors) rendered with WEAPON_FOREGROUND_LAYER enabled
//
// Because src/surface/materials.js's offline RawShaderMaterial texture baker
// (BAKE_VERT) is not ported to WebGPU (out of G10 scope), its baked
// WebGLRenderTarget textures are blank on WebGPU; each test replaces the baked
// map/orm/normal slots and PMREM envMap with deterministic identical
// DataTextures on both backends so the comparison isolates the WGSL patch
// translation itself.
import { runWorldParity, report } from './world-parity.js';

// Deterministic procedural textures (sRGB albedo, linear ORM, linear tangent
// normal, CubeUV half-float envMap) injected identically on WebGL and WebGPU.
const TEXTURE_FACTORY_SRC = `
function makeDeterministicTextures(T) {
  const S = 128;
  const albedoData = new Uint8Array(S * S * 4);
  const ormData = new Uint8Array(S * S * 4);
  const normalData = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S;
    const k = (y * S + x) * 4;
    // Asymmetric color + alpha pattern (tests UV orientation, sRGB, tints, alphaCut)
    const diag = Math.abs(((u * 6 + v * 6) % 1) - 0.5);
    const wire = (diag < 0.14 || Math.abs(((u * 6 - v * 6 + 6) % 1) - 0.5) < 0.14) ? 235 : 35;
    albedoData[k] = Math.round(60 + 140 * u + 35 * Math.sin(v * 18.849556));
    albedoData[k + 1] = Math.round(50 + 130 * v + 30 * Math.cos(u * 12.56637));
    albedoData[k + 2] = Math.round(70 + 110 * (1 - u) * (0.5 + 0.5 * v));
    albedoData[k + 3] = wire;
    // ORM: R=AO (0.45..1.0), G=Roughness (0.25..0.92), B=Metalness (0.1..0.95)
    ormData[k] = Math.round((0.45 + 0.55 * (0.5 + 0.5 * Math.sin(u * 12.56637) * Math.cos(v * 12.56637))) * 255);
    ormData[k + 1] = Math.round((0.25 + 0.67 * (0.3 * u + 0.7 * v)) * 255);
    ormData[k + 2] = Math.round((0.10 + 0.85 * (u > 0.45 ? 1 : 0.25)) * 255);
    ormData[k + 3] = 255;
    // Asymmetric tangent-space normal bumps (catches dpdy sign or axis swaps)
    const nx = 0.42 * Math.sin(u * 25.13274) + 0.18 * (v - 0.5);
    const ny = 0.38 * Math.cos(v * 18.84956) - 0.16 * (u - 0.5);
    const nz = Math.sqrt(Math.max(0.05, 1.0 - nx * nx - ny * ny));
    normalData[k] = Math.round((nx * 0.5 + 0.5) * 255);
    normalData[k + 1] = Math.round((ny * 0.5 + 0.5) * 255);
    normalData[k + 2] = Math.round((nz * 0.5 + 0.5) * 255);
    normalData[k + 3] = 255;
  }
  const makeTex = (data, name, srgb) => {
    const tex = new T.DataTexture(data, S, S, T.RGBAFormat, T.UnsignedByteType);
    tex.name = name;
    tex.colorSpace = srgb ? T.SRGBColorSpace : T.NoColorSpace;
    tex.wrapS = T.RepeatWrapping;
    tex.wrapT = T.RepeatWrapping;
    tex.minFilter = T.LinearFilter;
    tex.magFilter = T.LinearFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    return tex;
  };
  const W = 768, H = 1024, half = new Uint16Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const k = (y * W + x) * 4;
    half[k] = T.DataUtils.toHalfFloat(0.45 + 0.45 * Math.sin(x * 0.37 + y * 0.11));
    half[k + 1] = T.DataUtils.toHalfFloat(0.45 + 0.45 * Math.sin(x * 0.13 - y * 0.29));
    half[k + 2] = T.DataUtils.toHalfFloat(0.2 + 0.6 * (((x * 7 + y * 13) % 97) / 97));
    half[k + 3] = T.DataUtils.toHalfFloat(1);
  }
  const env = new T.DataTexture(half, W, H, T.RGBAFormat, T.HalfFloatType);
  env.name = 'sl-synth-cubeuv';
  env.mapping = T.CubeUVReflectionMapping;
  env.minFilter = T.LinearFilter;
  env.magFilter = T.LinearFilter;
  env.generateMipmaps = false;
  env.needsUpdate = true;
  return {
    albedo: makeTex(albedoData, 'sl-synth-albedo', true),
    orm: makeTex(ormData, 'sl-synth-orm', false),
    normal: makeTex(normalData, 'sl-synth-normal', false),
    env,
  };
}
function applyDeterministicTextures(mat, tex, T) {
  const tile = mat.userData.tile || [1, 1];
  const cloneWithTile = (src) => {
    const t = src.clone();
    t.name = src.name + ':' + tile[0] + 'x' + tile[1];
    t.repeat.set(1 / tile[0], 1 / tile[1]);
    t.needsUpdate = true;
    return t;
  };
  const a = cloneWithTile(tex.albedo);
  const o = cloneWithTile(tex.orm);
  const n = cloneWithTile(tex.normal);
  mat.map = a;
  mat.roughnessMap = o;
  mat.metalnessMap = o;
  mat.aoMap = o;
  mat.normalMap = n;
  mat.envMap = tex.env;
  mat.needsUpdate = true;
}
`;

function outpostCaseView({ sunlit, wet, mode, useBaked = false }) {
  return `(async () => {
  const T = NMS._THREE;
  const { outpostView } = await import('/tools/webgpu-spike/outpost-view.js');
  await outpostView(${sunlit});
  const { universe, surfaceWeapons } = NMS._internals;
  const mats = surfaceWeapons.materials;
  if (!mats) throw new Error('surfaceWeapons.materials missing');
  ${TEXTURE_FACTORY_SRC}
  const tex = makeDeterministicTextures(T);
  mats.uniforms.wet.value = ${wet};

  const planet = universe.system.planets.find((p) => p.bodyId === 'planet-0');
  const site = planet.civilizationVisual;
  const old = site.getObjectByName('__g10_parity_group');
  if (old) site.remove(old);
  const group = new T.Group();
  group.name = '__g10_parity_group';

  // Place props right around the outpostView aim point (42, 10, -31) in site-local space,
  // facing the camera so all variants fill the frame clearly.
  const aim = new T.Vector3(42, 10, -31);
  const offset = planet.sunDirLocal.clone().applyQuaternion(site.quaternion.clone().invert());
  offset.y = 0;
  const eyeLocal = ${sunlit} ? aim.clone().addScaledVector(offset.normalize(), 50) : new T.Vector3(12, 14, -4);
  if (${sunlit}) eyeLocal.y = 18;
  const fwd = aim.clone().sub(eyeLocal).normalize();
  const right = new T.Vector3().crossVectors(fwd, new T.Vector3(0, 1, 0)).normalize();
  const up = new T.Vector3().crossVectors(right, fwd).normalize();
  // Anchor center 11 m in front of the camera so meshes cover a large part of the frame.
  const base = eyeLocal.clone().addScaledVector(fwd, 11.0);

  const addVertexColors = (geo) => {
    const pos = geo.attributes.position;
    const arr = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      arr[i * 3] = 0.65 + 0.35 * Math.sin(pos.getX(i) * 1.7 + 0.5);
      arr[i * 3 + 1] = 0.65 + 0.35 * Math.cos(pos.getY(i) * 1.9 + 0.2);
      arr[i * 3 + 2] = 0.60 + 0.40 * Math.sin(pos.getZ(i) * 2.1 + 1.1);
    }
    geo.setAttribute('color', new T.BufferAttribute(arr, 3));
    return geo;
  };

  const useBaked = ${useBaked};
  const makeMat = (name, opts) => {
    const m = mats.get(name, opts);
    if (useBaked) {
      // Keep the real GPU-baked albedo / ORM / normal maps; only standardize
      // envMap so WebGL vs WebGPU PMREM differences do not mask bake parity.
      m.envMap = tex.env;
      m.needsUpdate = true;
    } else {
      applyDeterministicTextures(m, tex, T);
    }
    return m;
  };

  const addItem = (geo, mat, rx, ry, rz, rotX, rotY) => {
    const mesh = new T.Mesh(geo, mat);
    mesh.name = '__g10_' + mat.name;
    mesh.position.copy(base)
      .addScaledVector(right, rx)
      .addScaledVector(up, ry)
      .addScaledVector(fwd, rz);
    mesh.rotation.set(rotX, rotY, 0.15);
    mesh.castShadow = !mat.transparent;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };

  const mode = ${JSON.stringify(mode)};
  if (mode === 'opaque') {
    // 7 distinct non-skinned variants covering all SL_TINT 0/1/2/3, triplanar on/off,
    // SL_FX on/off, SL_ACUT + alphaTest, vertexColors on/off, DoubleSide on/off.
    const box = new T.BoxGeometry(1.7, 1.7, 1.7);
    const boxVC = addVertexColors(new T.BoxGeometry(1.7, 1.7, 1.7));
    const cyl = new T.CylinderGeometry(0.85, 0.95, 1.9, 20);
    const cylVC = addVertexColors(new T.CylinderGeometry(0.85, 0.95, 1.9, 20));
    const plane = new T.PlaneGeometry(2.1, 2.1);
    const torus = new T.TorusKnotGeometry(0.7, 0.24, 64, 14);
    const sphereVC = addVertexColors(new T.SphereGeometry(0.95, 24, 18));

    addItem(box, makeMat('concrete', {}), -3.8, 1.1, 0, 0.25, 0.55);
    addItem(boxVC, makeMat('paint_orange', { vertexColors: true }), -1.3, 1.1, 0, 0.2, -0.4);
    addItem(plane, makeMat('concrete_painted', { doubleSide: true }), 1.3, 1.1, 0, -0.15, 2.55);
    addItem(cyl, makeMat('steel_galv', {}), 3.8, 1.1, 0, 0.3, 0.2);

    addItem(sphereVC, makeMat('armor_white', { triplanar: true, vertexColors: true, scale: 1.5 }), -3.0, -1.2, 0.4, 0.1, 0.8);
    addItem(torus, makeMat('paint_teal', { triplanar: true, doubleSide: true, scale: 1.2 }), 0.0, -1.2, 0.4, 0.4, -0.5);
    addItem(plane.clone(), makeMat('chainlink', {}), 3.0, -1.2, 0.4, 0.1, 0.35);
    // Also place a backlit/reversed plane for chainlink DoubleSide backface coverage
    addItem(plane.clone(), makeMat('chainlink', {}), 3.0, -1.2, -0.8, 0.1, 3.4);
  } else if (mode === 'baked-opaque') {
    // Real GPU-baked textures across non-vor recipes (avoids ANGLE D3D11/FXC's
    // vor() compiler bug on Windows while exercising real baked sRGB albedo,
    // linear ORM, tangent/triplanar normal maps, mipmaps, SL_TINT 0/1/3, SL_FX,
    // SL_ACUT, vertexColors, and DoubleSide).
    const box = new T.BoxGeometry(1.7, 1.7, 1.7);
    const boxVC = addVertexColors(new T.BoxGeometry(1.7, 1.7, 1.7));
    const cyl = new T.CylinderGeometry(0.85, 0.95, 1.9, 20);
    const plane = new T.PlaneGeometry(2.1, 2.1);
    const torus = new T.TorusKnotGeometry(0.7, 0.24, 64, 14);
    const sphereVC = addVertexColors(new T.SphereGeometry(0.95, 24, 18));

    addItem(box, makeMat('brick', {}), -3.8, 1.1, 0, 0.25, 0.55);
    addItem(boxVC, makeMat('hull_paint', { vertexColors: true }), -1.3, 1.1, 0, 0.2, -0.4);
    addItem(plane, makeMat('corrugated_roof', { doubleSide: true }), 1.3, 1.1, 0, -0.15, 2.55);
    addItem(cyl, makeMat('diamond_plate', {}), 3.8, 1.1, 0, 0.3, 0.2);

    addItem(sphereVC, makeMat('steel_bare', { triplanar: true, vertexColors: true, scale: 1.5 }), -3.0, -1.2, 0.4, 0.1, 0.8);
    addItem(torus, makeMat('tarp', { triplanar: true, doubleSide: true, scale: 1.2 }), 0.0, -1.2, 0.4, 0.4, -0.5);
    addItem(plane.clone(), makeMat('chainlink', {}), 3.0, -1.2, 0.4, 0.1, 0.35);
    addItem(plane.clone(), makeMat('chainlink', {}), 3.0, -1.2, -0.8, 0.1, 3.4);
  } else if (mode === 'interior') {
    const box = new T.BoxGeometry(1.9, 1.9, 1.9);
    const boxVC = addVertexColors(new T.BoxGeometry(1.9, 1.9, 1.9));
    const cyl = new T.CylinderGeometry(0.9, 0.9, 2.0, 22);
    const sphere = addVertexColors(new T.SphereGeometry(1.0, 24, 18));
    addItem(box, makeMat('concrete', { interior: true }), -3.3, 0.2, 0, 0.25, 0.5);
    addItem(boxVC, makeMat('paint_orange', { interior: true, vertexColors: true }), -1.1, 0.2, 0, 0.2, -0.45);
    addItem(cyl, makeMat('concrete_painted', { interior: true, doubleSide: true }), 1.1, 0.2, 0, 0.35, 0.3);
    addItem(sphere, makeMat('paint_blue', { interior: true, triplanar: true, vertexColors: true }), 3.3, 0.2, 0, 0.15, -0.6);
  } else if (mode === 'transparent') {
    const box = new T.BoxGeometry(2.0, 2.0, 2.0);
    const plane = new T.PlaneGeometry(2.2, 2.2);
    const sphere = new T.SphereGeometry(1.05, 24, 18);
    // Opaque backdrop box behind the glass so alpha blending is exercised over non-zero color
    addItem(new T.BoxGeometry(8.5, 4.5, 0.4), makeMat('concrete', {}), 0, 0, 2.6, 0, 0);
    addItem(box, makeMat('glass', {}), -2.8, 0.1, 0, 0.25, 0.55);
    addItem(plane, makeMat('glass_dirty', { doubleSide: true }), 0.0, 0.1, -0.2, 0.15, 2.65);
    addItem(sphere, makeMat('glass', { triplanar: true }), 2.8, 0.1, 0, 0.2, -0.4);
  }

  // Also test slLow (world Y near 0..0.5) by placing an extra box with world Y ~ 0.15 in backlit rain case
  if (mode === 'opaque' && ${wet} > 0.5) {
    const lowBox = new T.BoxGeometry(1.6, 1.6, 1.6);
    const m = makeMat('paint_red', {});
    const mesh = new T.Mesh(lowBox, m);
    mesh.name = '__g10_low_band';
    mesh.position.copy(base).addScaledVector(up, -1.6).addScaledVector(fwd, -1.8);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  site.add(group);
  site.updateMatrixWorld(true);
  window.__g10Wet = ${wet};
  await new Promise((r) => setTimeout(r, 1500));
})()`;
}

const outpostSelect = (wet) => `(scene) => {
  const mats = NMS._internals.surfaceWeapons?.materials;
  if (mats) mats.uniforms.wet.value = ${wet};
  const group = scene.getObjectByName('__g10_parity_group');
  if (!group) throw new Error('__g10_parity_group not found');
  const meshes = [];
  group.traverse((o) => {
    if (o.isMesh && o.material?.userData?.sl) meshes.push(o);
  });
  return meshes;
}`;

function buildViewmodelView(useBaked = false) {
  return `(async () => {
  const T = NMS._THREE;
  const { outpostView } = await import('/tools/webgpu-spike/outpost-view.js');
  await outpostView(true);
  const { scene, camera, surfaceWeapons } = NMS._internals;
  ${TEXTURE_FACTORY_SRC}
  const tex = makeDeterministicTextures(T);
  const vm = scene.getObjectByName('viewmodel-pac9');
  if (!vm) throw new Error('viewmodel-pac9 not found');
  vm.visible = true;
  if (vm.parent) vm.parent.visible = true;
  surfaceWeapons.materials.uniforms.wet.value = 0.65;
  const useBaked = ${useBaked};
  // glove_fabric on viewmodel-pac9 carries vertex colors up to 41.3 (scaling its
  // dark ~0.02 base color back into [0,1]); give fabric realistic dielectric ORM
  // (metalness=0) and dark substrate RGB so Favg stays < 1 (physical BRDF range).
  const texFabric = makeDeterministicTextures(T);
  const fAlb = texFabric.albedo.image.data, fOrm = texFabric.orm.image.data;
  for (let i = 0; i < fAlb.length; i += 4) {
    fAlb[i] = Math.round(fAlb[i] * 0.06);
    fAlb[i + 1] = Math.round(fAlb[i + 1] * 0.06);
    fAlb[i + 2] = Math.round(fAlb[i + 2] * 0.06);
    fOrm[i + 2] = 0;
  }
  texFabric.albedo.needsUpdate = true;
  texFabric.orm.needsUpdate = true;
  const seen = new Set();
  vm.traverse((o) => {
    if (!o.isMesh || !o.material?.userData?.sl) return;
    const m = o.material;
    if (seen.has(m)) return;
    seen.add(m);
    if (useBaked) {
      m.envMap = tex.env;
      m.needsUpdate = true;
    } else {
      applyDeterministicTextures(m, m.userData.set === 'fabric' ? texFabric : tex, T);
    }
  });
  // Use WEAPON_FOREGROUND_LAYER (7) only, matching the game's foreground weapon pass,
  // with weapon-lighting active so layer-0 world point lights do not sit inside the rig.
  surfaceWeapons.lighting.root.visible = true;
  if (surfaceWeapons.lighting.suns[0].intensity < 0.1) {
    surfaceWeapons.lighting.suns[0].intensity = 2.4;
    surfaceWeapons.lighting.hemi.intensity = 0.65;
  }
  camera.near = 0.01;
  camera.updateProjectionMatrix();
  camera.layers.set(7);
  await new Promise((r) => setTimeout(r, 1200));
})()`;
}
const viewmodelView = buildViewmodelView(false);

const viewmodelSelect = `(scene) => {
  const { camera, surfaceWeapons } = NMS._internals;
  camera.layers.set(7);
  if (surfaceWeapons?.lighting?.root) surfaceWeapons.lighting.root.visible = true;
  if (surfaceWeapons?.materials) surfaceWeapons.materials.uniforms.wet.value = 0.65;
  const vm = scene.getObjectByName('viewmodel-pac9');
  if (!vm) throw new Error('viewmodel-pac9 not found');
  const meshes = [];
  vm.traverse((o) => {
    if (o.isMesh && o.material?.userData?.sl) meshes.push(o);
  });
  return meshes;
}`;

const useBakedFlag = process.argv.includes('--baked');
const CASES = {
  sunlit: {
    label: `MW-0019 mining outpost, sunlit dry${useBakedFlag ? ' [real baked]' : ''} (all opaque + alphaCut + triplanar variants)`,
    view: outpostCaseView({ sunlit: true, wet: 0, mode: 'opaque', useBaked: useBakedFlag }),
    select: outpostSelect(0),
  },
  backlit: {
    label: `MW-0019 mining outpost, backlit wet=0.85${useBakedFlag ? ' [real baked]' : ''} (streaks, beads, slLow, wet normals)`,
    view: outpostCaseView({ sunlit: false, wet: 0.85, mode: 'opaque', useBaked: useBakedFlag }),
    select: outpostSelect(0.85),
  },
  interior: {
    label: `MW-0019 mining outpost, interior variant${useBakedFlag ? ' [real baked]' : ''} (uSlX.x=0.12, wet=0.85)`,
    view: outpostCaseView({ sunlit: true, wet: 0.85, mode: 'interior', useBaked: useBakedFlag }),
    select: outpostSelect(0.85),
  },
  transparent: {
    label: `MW-0019 mining outpost, transparent glass/glass_dirty${useBakedFlag ? ' [real baked]' : ''} (non-triplanar + triplanar + DoubleSide)`,
    view: outpostCaseView({ sunlit: true, wet: 0, mode: 'transparent', useBaked: useBakedFlag }),
    select: outpostSelect(0),
  },
  viewmodel: {
    label: `MW-0019 viewmodel-pac9 native sl meshes${useBakedFlag ? ' [real baked]' : ''} (brass + glove_fabric, triplanar + vertexColors)`,
    view: buildViewmodelView(useBakedFlag),
    select: viewmodelSelect,
  },
  'baked-sunlit': {
    label: 'MW-0019 mining outpost, real GPU-baked textures (brick, hull, corrugated, diamond, steel_bare, tarp, chainlink)',
    view: outpostCaseView({ sunlit: true, wet: 0.35, mode: 'baked-opaque', useBaked: true }),
    select: outpostSelect(0.35),
  },
  'baked-viewmodel': {
    label: 'MW-0019 viewmodel-pac9 native sl meshes with real GPU-baked textures (brushed + fabric)',
    view: buildViewmodelView(true),
    select: viewmodelSelect,
  },
};

const only = process.argv.slice(2).find((a) => !a.startsWith('-'));
let ok = true;
for (const [key, c] of Object.entries(CASES)) {
  if (only && only !== key) continue;
  const result = await runWorldParity({
    name: `surface-material-${key}${useBakedFlag && !key.startsWith('baked-') ? '-baked' : ''}`,
    view: c.view,
    select: c.select,
    settle: 2500,
  });
  ok = report({ ...result, view: c.label }) && ok;
}
if (!ok) process.exitCode = 1;
