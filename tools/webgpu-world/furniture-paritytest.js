// World-material parity for G12: habitat furniture patches (`gh-surface2`,
// `gh-foliage`, `gh-crystal` in src/surface/furniture.js, ported in
// src/webgpu/world/materials/furniture-wgsl.js) and forward-camp rain-wetness
// materials (`camp-pbr-rainwet-v1` in src/surface/surface-gameplay.js, reusing
// `artificial-site-pbr` in src/webgpu/world/materials/artificial-sites-wgsl.js).
//
//   node tools/webgpu-world/furniture-paritytest.js [surface2-layouts|surface2-onyx-sheen|foliage-crystal|camp-rainwet]
//
// Cases:
//   surface2-layouts     gh-surface2 standard MeshStandardMaterial variants:
//                        grid+turn (marbleFloor), grid+round+chips (poolTile),
//                        herringbone (oakFloor), boards (walnut), strips (woodDark),
//                        dual+warp+base-grime (marbleDark), hand-polish (brass)
//   surface2-onyx-sheen  gh-surface2 specialized variants: onyx (emissiveMap +
//                        HAB_DEPTH parallax back-lit stone), velvetTeal
//                        (MeshPhysicalMaterial + USE_SHEEN), and marbleFloor.clone()
//   foliage-crystal      gh-foliage (DoubleSide back-lit translucency) and
//                        gh-crystal (D9 refracted chromatic dispersion sparkle
//                        on chandelier crystal meshes)
//   camp-rainwet         forward-camp slabMat/frameMat/wallMat (`camp-pbr-rainwet-v1`)
//                        with active rain wetness (uRainWet=0.85, uRainTime=3.2)
//                        reusing `artificial-site-pbr`
//
// Note: `gh-leaf-atlas` (`l.alphaToCoverage = true` in furniture.js TD) is
// omitted because WgslWorldRenderer lacks multisample alphaToCoverage support.
import { runWorldParity, report } from './world-parity.js';

const SYNTH_ENV_SRC = `
function makeSynthEnv(T) {
  const W = 768, H = 1024, half = new Uint16Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const k = (y * W + x) * 4;
    half[k] = T.DataUtils.toHalfFloat(0.45 + 0.45 * Math.sin(x * 0.37 + y * 0.11));
    half[k + 1] = T.DataUtils.toHalfFloat(0.45 + 0.45 * Math.sin(x * 0.13 - y * 0.29));
    half[k + 2] = T.DataUtils.toHalfFloat(0.2 + 0.6 * (((x * 7 + y * 13) % 97) / 97));
    half[k + 3] = T.DataUtils.toHalfFloat(1);
  }
  const env = new T.DataTexture(half, W, H, T.RGBAFormat, T.HalfFloatType);
  env.name = 'g12-synth-cubeuv';
  env.mapping = T.CubeUVReflectionMapping;
  env.minFilter = T.LinearFilter;
  env.magFilter = T.LinearFilter;
  env.generateMipmaps = false;
  env.needsUpdate = true;
  return env;
}
`;

function outpostFurnitureView(mode) {
  return `(async () => {
  const T = NMS._THREE;
  const { outpostView } = await import('/tools/webgpu-spike/outpost-view.js');
  await outpostView(true);
  const { createHabitatMaterials, createHabitatFurniture } = await import('/src/surface/furniture.js');
  const { universe } = NMS._internals;
  const planet = universe.system.planets.find((p) => p.bodyId === 'planet-0');
  const site = planet.civilizationVisual;

  const old = site.getObjectByName('__g12_parity_group');
  if (old) site.remove(old);
  const group = new T.Group();
  group.name = '__g12_parity_group';

  ${SYNTH_ENV_SRC}
  const env = makeSynthEnv(T);

  const aim = new T.Vector3(42, 10, -31);
  const offset = planet.sunDirLocal.clone().applyQuaternion(site.quaternion.clone().invert());
  offset.y = 0;
  const eyeLocal = aim.clone().addScaledVector(offset.normalize(), 50);
  eyeLocal.y = 18;
  const fwd = aim.clone().sub(eyeLocal).normalize();
  const right = new T.Vector3().crossVectors(fwd, new T.Vector3(0, 1, 0)).normalize();
  const up = new T.Vector3().crossVectors(right, fwd).normalize();
  const base = eyeLocal.clone().addScaledVector(fwd, 9.5);

  const mats = createHabitatMaterials({ anisotropy: 4, detail: true, shared: false });
  const mode = ${JSON.stringify(mode)};

  const place = (geo, mat, rx, ry, rz, rotX, rotY, name) => {
    mat.envMap = env;
    mat.needsUpdate = true;
    const mesh = new T.Mesh(geo, mat);
    mesh.name = '__g12_' + name;
    mesh.position.copy(base)
      .addScaledVector(right, rx)
      .addScaledVector(up, ry)
      .addScaledVector(fwd, rz);
    mesh.rotation.set(rotX, rotY, 0.12);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };

  if (mode === 'surface2-layouts') {
    // Box UVs span ~[0, 1] -> scale UVs to ~1.5 m so tile/board/herringbone joints and wear read clearly.
    const makeGeo = (g, uvScale = 1.5) => {
      const uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * uvScale, uv.getY(i) * uvScale);
      uv.needsUpdate = true;
      return g;
    };
    place(makeGeo(new T.BoxGeometry(1.5, 1.5, 1.5), 1.8), mats.marbleFloor, -3.4, 1.1, 0, 0.25, 0.55, 'marbleFloor');
    place(makeGeo(new T.BoxGeometry(1.5, 1.5, 1.5), 0.45), mats.poolTile, -1.15, 1.1, 0, 0.22, -0.45, 'poolTile');
    place(makeGeo(new T.BoxGeometry(1.5, 1.5, 1.5), 1.4), mats.oakFloor, 1.15, 1.1, 0, 0.28, 0.35, 'oakFloor');
    place(makeGeo(new T.CylinderGeometry(0.75, 0.85, 1.7, 24), 1.6), mats.walnut, 3.4, 1.1, 0, 0.2, -0.3, 'walnut');

    place(makeGeo(new T.BoxGeometry(1.5, 1.5, 1.5), 1.4), mats.woodDark, -2.5, -1.1, 0.3, -0.18, 0.6, 'woodDark');
    place(makeGeo(new T.BoxGeometry(1.6, 1.6, 1.6), 2.2), mats.marbleDark, 0.0, -1.1, 0.3, 0.15, -0.5, 'marbleDark');
    place(makeGeo(new T.SphereGeometry(0.85, 28, 20), 2.0), mats.brass, 2.5, -1.1, 0.3, 0.3, 0.4, 'brass');
  } else if (mode === 'surface2-onyx-sheen') {
    const makeGeo = (g, uvScale = 1.4) => {
      const uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * uvScale, uv.getY(i) * uvScale);
      uv.needsUpdate = true;
      return g;
    };
    place(makeGeo(new T.BoxGeometry(1.9, 1.9, 1.9), 1.6), mats.onyx, -2.7, 0.0, 0, 0.25, 0.6, 'onyx');
    place(makeGeo(new T.TorusKnotGeometry(0.68, 0.24, 72, 16), 2.0), mats.velvetTeal, 0.0, 0.0, 0, 0.3, -0.4, 'velvetTeal');
    const clonedMarble = mats.marbleFloor.clone();
    clonedMarble.name = 'marbleFloor_clone';
    place(makeGeo(new T.SphereGeometry(0.95, 28, 20), 2.2), clonedMarble, 2.7, 0.0, 0, 0.2, 0.45, 'marbleClone');
  } else if (mode === 'foliage-crystal') {
    // DoubleSide foliage: front-lit + backlit planes and curved cylinder to trigger RE_Direct_Leaf back term
    place(new T.PlaneGeometry(2.1, 2.1), mats.foliage, -2.9, 0.3, 0, -0.15, 0.45, 'foliage_front');
    place(new T.PlaneGeometry(2.1, 2.1), mats.foliage, -0.6, 0.3, -0.3, 0.2, 2.75, 'foliage_back');
    place(new T.CylinderGeometry(0.75, 0.75, 1.9, 20, 1, true), mats.foliage, -1.75, -1.1, 0.5, 0.35, -0.4, 'foliage_open_cyl');

    // Real chandelier D9 crystal meshes (scaled so prisms fill right half of frame)
    const furn = createHabitatFurniture({ materials: mats, detail: true });
    const chand = furn.create('chandelier');
    const crystalMeshes = [];
    chand.traverse((o) => {
      if (o.isMesh && o.material?.customProgramCacheKey?.() === 'gh-crystal') {
        o.material.envMap = env;
        o.material.needsUpdate = true;
        crystalMeshes.push(o);
      }
    });
    if (!crystalMeshes.length) throw new Error('No gh-crystal mesh found on chandelier');
    // Put a clean crystal sphere/octahedron + the chandelier's own crystal mesh
    const crystalMat = crystalMeshes[0].material;
    place(new T.IcosahedronGeometry(0.95, 1), crystalMat, 1.5, 0.35, 0, 0.3, 0.5, 'crystal_ico');
    place(new T.SphereGeometry(0.85, 28, 20), crystalMat, 3.3, -0.6, 0.3, 0.2, -0.4, 'crystal_sphere');
  }

  site.add(group);
  site.updateMatrixWorld(true);
  await new Promise((r) => setTimeout(r, 1500));
})()`;
}

const outpostFurnitureSelect = `(scene) => {
  const group = scene.getObjectByName('__g12_parity_group');
  if (!group) throw new Error('__g12_parity_group not found');
  const meshes = [];
  group.traverse((o) => {
    if (o.isMesh) meshes.push(o);
  });
  return meshes;
}`;

const campRainWetView = `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const T = NMS._THREE;
  window.__g12Rain = (await import('/src/weather/wet-ground.js')).RAIN_WET_UNIFORMS;
  NMS.land(0, 0, 'meadow');
  await sleep(3000);
  NMS.setSunAltitude(0, 32);
  await sleep(1000);

  ${SYNTH_ENV_SRC}
  const env = makeSynthEnv(T);
  window.__g12Env = env;

  const { surfaceGameplay, camera } = NMS._internals;
  const campRoot = surfaceGameplay.campRoot;
  if (!campRoot) throw new Error('campRoot missing');

  // Collect all camp-pbr-rainwet-v1 meshes and standardize envMap
  let count = 0;
  campRoot.traverse((o) => {
    if (o.isMesh && o.material?.customProgramCacheKey?.() === 'camp-pbr-rainwet-v1') {
      o.material.envMap = env;
      o.material.envMapIntensity = 1.0;
      o.material.needsUpdate = true;
      count++;
    }
  });
  if (!count) throw new Error('No camp-pbr-rainwet-v1 meshes found');

  // Position camera looking across the pavilion slab, columns, and rear wall
  const staticGroup = surfaceGameplay.staticGroup;
  staticGroup.updateWorldMatrix(true, false);
  const center = new T.Vector3(0, 1.2, 0).applyMatrix4(staticGroup.matrixWorld);
  const eye = new T.Vector3(6.5, 4.2, 9.5).applyMatrix4(staticGroup.matrixWorld);
  camera.position.copy(eye);
  camera.up.copy(surfaceGameplay.campWorldAxes[1]);
  camera.lookAt(center);
  camera.updateMatrixWorld(true);
  await sleep(1500);
})()`;

const campRainWetSelect = `(scene, T) => {
  const rain = window.__g12Rain;
  if (!rain) throw new Error('__g12Rain missing');
  rain.uRainWet.value = 0.85;
  rain.uRainTime.value = 3.2;

  const { surfaceGameplay, camera } = NMS._internals;
  const campRoot = surfaceGameplay.campRoot;
  // Orient campRoot so its local +Y aligns with world +Y (patchShaderWithRainWetness world-up),
  // exercising puddles, flat wet reflection, and expanding ripple normals as well as vertical wall wetness.
  // campRoot uses matrixAutoUpdate = false (manual matrix), so zero out its rotation basis directly.
  const pos = new T.Vector3().setFromMatrixPosition(campRoot.matrixWorld);
  campRoot.matrixAutoUpdate = true;
  campRoot.position.copy(pos);
  campRoot.quaternion.identity();
  campRoot.scale.set(1, 1, 1);
  campRoot.updateMatrixWorld(true);

  const staticGroup = surfaceGameplay.staticGroup;
  staticGroup.updateWorldMatrix(true, false);
  const center = new T.Vector3(0, 1.1, -0.5).applyMatrix4(staticGroup.matrixWorld);
  const eye = new T.Vector3(7.5, 5.2, 9.5).applyMatrix4(staticGroup.matrixWorld);
  camera.position.copy(eye);
  camera.up.set(0, 1, 0);
  camera.lookAt(center);
  camera.updateMatrixWorld(true);

  const meshes = [];
  campRoot.traverse((o) => {
    if (o.isMesh && o.material?.customProgramCacheKey?.() === 'camp-pbr-rainwet-v1') {
      if (window.__g12Env) {
        o.material.envMap = window.__g12Env;
        o.material.envMapIntensity = 1.0;
        o.material.needsUpdate = true;
      }
      meshes.push(o);
    }
  });
  return meshes;
}`;

const CASES = {
  'surface2-layouts': {
    label: 'MW-0019 outpost, gh-surface2 layouts (grid, round+chips, herringbone, boards, strips, dual+warp, hand)',
    view: outpostFurnitureView('surface2-layouts'),
    select: outpostFurnitureSelect,
  },
  'surface2-onyx-sheen': {
    label: 'MW-0019 outpost, gh-surface2 onyx (HAB_DEPTH+emissiveMap), velvetTeal (USE_SHEEN), marbleFloor.clone()',
    view: outpostFurnitureView('surface2-onyx-sheen'),
    select: outpostFurnitureSelect,
  },
  'foliage-crystal': {
    label: 'MW-0019 outpost, gh-foliage (DoubleSide translucency) + gh-crystal (D9 chromatic dispersion)',
    view: outpostFurnitureView('foliage-crystal'),
    select: outpostFurnitureSelect,
  },
  'camp-rainwet': {
    label: 'Forward camp, slabMat/frameMat/wallMat (camp-pbr-rainwet-v1, uRainWet=0.85, uRainTime=3.2)',
    view: campRainWetView,
    select: campRainWetSelect,
  },
};

const only = process.argv[2];
let ok = true;
for (const [key, c] of Object.entries(CASES)) {
  if (only && only !== key) continue;
  const result = await runWorldParity({
    name: `furniture-${key}`,
    view: c.view,
    select: c.select,
    settle: 2500,
  });
  ok = report({ ...result, view: c.label }) && ok;
}
if (!ok) process.exitCode = 1;
