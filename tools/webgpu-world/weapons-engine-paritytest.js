// World-material parity: weapons-engine.js weapon finishes, attachment optic
// lenses and barrel heat (G18; port: src/webgpu/world/materials/weapons-engine-wgsl.js).
//   node tools/webgpu-world/weapons-engine-paritytest.js [case]
//
// Every case draws through the weapon foreground camera ('weapon-view-camera',
// layer 7) with fixed weapon lights, a synthetic CubeUV environment and fixed
// wetness, so both backends see the same state.
//
// Cases:
//   kr7-dry          KR-7 carbine: kr7-body (anodised/polymer/furniture), kr7:hardware, att:hardware; wet 0
//   kr7-wet          the same, wet 0.85 (vm-detail rain beads on top of the patches).
//                    Opt-in only (run it by name): the reference itself is unstable.
//                    viewmodel-kit's bead hash fract(sin(dot(p, (127.1, 311.7))) * 43758.5453)
//                    runs on cell indices of ~100 here (object-space metres / 4.6 mm), so
//                    the sin argument is ~4e4 and one ulp of FMA-contraction difference
//                    re-rolls a bead. WebGL ANGLE D3D11 vs ANGLE Vulkan on this case:
//                    meanAbs 1.7e-4 / 1.5e-4 / 1.1e-4, 0.30 / 0.26 / 0.16 % > 1e-2, the
//                    same size and place as WebGPU vs either (FAIL, ~0.27 %).
//   vantage-camo     KR-7 Vantage: camo:timberline (standard gh-camo-2), wet 0.4
//   vesper-smg       VESPER 9: smg:* (smg-finish-1) + camo:fracture, wet 0
//   m12-dune         M12: camo:dune on painted parts (standard gh-camo-2), wet 0
//   strix-carbon     STRIX 9: camo:carbon (physical: IOR, clearcoat, anisotropy), wet 0.6
//   camo-obsidian    getWeaponCamoMaterial('obsidian') + vm-detail: physical + ember emissive, uCamoTime 1.3
//   lens-dots        attachment lenses reflex (RET 0), holo (RET 1), microdot (RET 0)
//   lens-prism       prism lens: portal (RET 2) seen through the eyepiece + solid (NO_PORTAL)
//   heat             KR-7 barrel heat glow (additive), uHeat 1.1
import { runWorldParity, report } from './world-parity.js';

const SETUP_SRC = `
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
  env.name = 'g18-synth-cubeuv';
  env.mapping = T.CubeUVReflectionMapping;
  env.minFilter = T.LinearFilter;
  env.magFilter = T.LinearFilter;
  env.generateMipmaps = false;
  env.needsUpdate = true;
  return env;
}
const T = NMS._THREE;
const { outpostView } = await import('/tools/webgpu-spike/outpost-view.js');
await outpostView(true);
const kit = await import('/src/weapons/viewmodel-kit.js');
const W = await import('/src/weapons/weapons-engine.js');
const env = makeDeterministicCubeUV(T);
const worldUp = new T.Vector3(0.00088, -0.59634, -0.80273).normalize();
const G = window.__g18 = { T, kit, W, env, worldUp };
G.lights = () => {
  const { surfaceWeapons } = NMS._internals;
  const L = surfaceWeapons.lighting;
  L.root.visible = true;
  L.suns[0].intensity = 2.6;
  L.suns[0].color.setRGB(1.0, 0.92, 0.80);
  L.suns[1].intensity = 0.55;
  L.suns[1].color.setRGB(0.55, 0.72, 1.0);
  L.hemi.intensity = 0.75;
  L.hemi.color.setRGB(0.65, 0.80, 1.0);
  L.hemi.groundColor.setRGB(0.24, 0.22, 0.18);
  L.ambient.intensity = 0.16;
  const cam = surfaceWeapons.viewCamera;
  cam.fov = 54; cam.near = 0.01; cam.far = 50;
  cam.updateProjectionMatrix();
  kit.setLensEnvironment({ worldUp });
};
G.wet = (w) => {
  const { surfaceWeapons } = NMS._internals;
  kit.SHARED_RAIN_WETNESS.value = w;
  for (const m of surfaceWeapons.models) if (m) m.viewmodel.setWetness(w);
};
// Uniform objects of a patched material, from its own onBeforeCompile.
G.patchUniforms = (material) => {
  const shader = { uniforms: {}, vertexShader: '', fragmentShader: '', defines: {} };
  material.onBeforeCompile(shader, NMS._internals.renderer);
  return shader.uniforms;
};
G.prep = (material) => {
  if (material.envMap !== env) { material.envMap = env; material.needsUpdate = true; }
  material.envMapIntensity = 1.25;
};
// Pose one weapon slot in the rig and collect its meshes whose material
// name matches.
G.weapon = (slot, wet, pose, test) => {
  const { surfaceWeapons } = NMS._internals;
  G.lights();
  const m = surfaceWeapons.ensureModel(slot);
  G.wet(wet);
  surfaceWeapons.rig.visible = true;
  surfaceWeapons.rig.position.set(0, 0, 0);
  surfaceWeapons.rig.rotation.set(0, 0, 0);
  m.group.visible = true;
  m.group.position.set(pose[0], pose[1], pose[2]);
  m.group.rotation.set(pose[3], pose[4], pose[5], 'YXZ');
  surfaceWeapons.rig.updateMatrixWorld(true);
  const meshes = [];
  m.group.traverse((o) => {
    if (!o.isMesh || !o.material || Array.isArray(o.material) || !test(o)) return;
    if (!o.material.isShaderMaterial) G.prep(o.material);
    o.visible = true;
    meshes.push(o);
  });
  return meshes;
};
`;

const view = (extra = '') => `(async () => {
${SETUP_SRC}
${extra}
  await new Promise((r) => setTimeout(r, 1000));
})()`;

const weaponSelect = (slot, wet, pose, test) => `(scene) => window.__g18.weapon(${slot}, ${wet}, ${JSON.stringify(pose)}, ${test})`;

const KR7_POSE = [0.03, -0.035, -0.5, 0.12, -1.25, 0.05];

const obsidianView = view(`
  const { camera } = NMS._internals;
  const group = new T.Group();
  group.name = '__g18_obsidian';
  const wetU = { value: 0.5 };
  const add = (part, geo, x, y) => {
    const mat = kit.applyDetailShader(W.getWeaponCamoMaterial('obsidian', part), -1, wetU);
    const pos = geo.attributes.position, col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      col[i * 3] = 0.8 + 0.5 * Math.max(0, Math.sin(pos.getX(i) * 90.0));
      col[i * 3 + 1] = 1.0; col[i * 3 + 2] = 1.0;
    }
    geo.setAttribute('color', new T.BufferAttribute(col, 3));
    const mesh = new T.Mesh(geo, mat);
    mesh.position.set(x, y, -0.34);
    mesh.rotation.set(0.35, 0.6, 0.1);
    mesh.frustumCulled = false;
    group.add(mesh);
  };
  add('metal', new T.SphereGeometry(0.06, 48, 32), -0.1, 0.0);
  add('polymer', new T.BoxGeometry(0.09, 0.09, 0.09, 6, 6, 6), 0.1, 0.0);
  group.traverse((o) => o.layers.set(7));
  camera.add(group);
  camera.updateMatrixWorld(true);
  G.obsidianWet = wetU;
`);

const obsidianSelect = `(scene) => {
  const G = window.__g18;
  G.lights();
  const group = NMS._internals.camera.getObjectByName('__g18_obsidian');
  group.updateMatrixWorld(true);
  const meshes = [];
  group.traverse((o) => {
    if (!o.isMesh) return;
    G.prep(o.material);
    G.patchUniforms(o.material).uCamoTime.value = 1.3;
    meshes.push(o);
  });
  G.obsidianWet.value = 0.5;
  return meshes;
}`;

const lensView = (specs) => view(`
  const { camera } = NMS._internals;
  const group = new T.Group();
  group.name = '__g18_lenses';
  for (const [kind, opts, x, y, z, eye] of ${JSON.stringify(specs)}) {
    const optic = W.buildWeaponOptic(kind, opts);
    const g = optic.group;
    if (eye) g.position.set(-optic.eye.x, -optic.eye.y, -optic.eye.z + z);
    else {
      // Aim the optical axis along the line of sight so the reticle sits in the window.
      g.position.set(x, y - optic.eye.y, z);
      g.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), new T.Vector3(x, y, z).normalize().negate());
    }
    g.traverse((o) => { o.visible = o.isMesh ? o.name === 'lens' : true; o.frustumCulled = false; });
    group.add(g);
  }
  group.traverse((o) => o.layers.set(7));
  camera.add(group);
  camera.updateMatrixWorld(true);
`);

const lensSelect = `(scene) => {
  window.__g18.lights();
  const group = NMS._internals.camera.getObjectByName('__g18_lenses');
  group.updateMatrixWorld(true);
  const meshes = [];
  group.traverse((o) => { if (o.isMesh && o.name === 'lens') meshes.push(o); });
  return meshes;
}`;

const heatSelect = `(scene) => {
  const meshes = window.__g18.weapon(1, 0, ${JSON.stringify([-0.25, -0.02, -0.3, 0.1, -1.25, 0.0])}, (o) => o.name === 'heat');
  for (const o of meshes) o.material.uniforms.uHeat.value = 1.1;
  return meshes;
}`;

const CASES = {
  'kr7-dry': {
    label: 'KR-7 carbine kr7-body / kr7-hard / att-hard (+vm-detail), wet 0',
    view: view(),
    select: weaponSelect(1, 0, KR7_POSE, `(o) => /^(kr7:(anodised|polymer|furniture|hardware)|att:hardware)$/.test(o.material.name)`),
  },
  'kr7-wet': {
    label: 'KR-7 carbine kr7-body / kr7-hard / att-hard (+vm-detail), wet 0.85',
    optIn: true,
    view: view(),
    select: weaponSelect(1, 0.85, [0.03, -0.035, -0.5, 0.45, -1.25, 0.05], `(o) => /^(kr7:(anodised|polymer|furniture|hardware)|att:hardware)$/.test(o.material.name)`),
  },
  'vantage-camo': {
    label: 'KR-7 Vantage camo:timberline (standard gh-camo-2 + vm-detail), wet 0.4',
    view: view(),
    select: weaponSelect(2, 0.4, KR7_POSE, `(o) => /^camo:/.test(o.material.name)`),
  },
  'vesper-smg': {
    label: 'VESPER 9 smg-finish-1 + camo:fracture (+vm-detail), wet 0',
    view: view(),
    select: weaponSelect(3, 0, [0.02, -0.03, -0.4, 0.12, -1.2, 0.04], `(o) => /^(smg:|camo:)/.test(o.material.name)`),
  },
  'strix-carbon': {
    label: 'STRIX 9 camo:carbon (physical IOR + clearcoat + anisotropy, +vm-detail), wet 0.6',
    view: view(),
    select: weaponSelect(5, 0.6, [-0.06, 0.0, -0.3, 0.2, -1.15, 0.04], `(o) => /^camo:/.test(o.material.name)`),
  },
  'm12-dune': {
    label: 'M12 camo:dune (standard gh-camo-2 + vm-detail, triplanar-UV painted parts), wet 0',
    view: view(),
    select: weaponSelect(4, 0, [0.0, -0.02, -0.5, 0.12, -1.25, 0.04], `(o) => /^camo:/.test(o.material.name)`),
  },
  'camo-obsidian': {
    label: "getWeaponCamoMaterial('obsidian') metal + polymer (physical IOR + ember, +vm-detail), uCamoTime 1.3",
    view: obsidianView,
    select: obsidianSelect,
  },
  'lens-dots': {
    label: 'att:lens reflex (RET 0), holo (RET 1), microdot (RET 0)',
    view: lensView([['reflex', {}, -0.05, 0.0, -0.14, false], ['holo', {}, 0.0, 0.0, -0.14, false], ['microdot', {}, 0.05, 0.0, -0.14, false]]),
    select: lensSelect,
  },
  'lens-prism': {
    label: 'att:lens prism portal (RET 2) through the eyepiece + prism solid (NO_PORTAL)',
    view: lensView([['prism', {}, 0, 0, 0.0, true], ['prism', { portal: false }, 0.06, -0.03, -0.16, false]]),
    select: lensSelect,
  },
  heat: {
    label: 'KR-7 barrel heat glow (additive ShaderMaterial), uHeat 1.1',
    view: view(),
    select: heatSelect,
  },
};

const only = process.argv.slice(2).filter((a) => !a.startsWith('-'));
let ok = true;
for (const [key, c] of Object.entries(CASES)) {
  if (only.length ? !only.includes(key) : c.optIn) continue;
  const result = await runWorldParity({
    name: `weapons-engine-${key}`,
    view: c.view,
    select: c.select,
    layerCamera: 'weapon-view-camera',
    settle: 1500,
  });
  ok = report({ ...result, view: c.label }) && ok;
}
if (!ok) process.exitCode = 1;
