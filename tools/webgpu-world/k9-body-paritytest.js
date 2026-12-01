// World-material parity test for G17: K9 & Operator body materials in
// src/surface/k9-and-body.js (ported in src/webgpu/world/materials/k9-body-wgsl.js):
//   - gh-k9-main-4 (`k9:main`): posed skinned chassis + stencils + damage + envMap
//   - gh-k9-main-4 dissolve: `uK9Fade = 0.55` burnout discard + hot edge
//   - gh-k9-main-4 + shadow: deformed K9 casting sun shadow onto ground catcher
//   - gh-k9-fx-3 (`k9:fx`): visor glass + glow cards (isolated and composited over k9:main)
//   - gh-operator-5 (`Wk`): posed ColonistRig + deformed shadow onto ground catcher
//   - gh-operator-5 (`FP_BODY`): FirstPersonBody lower-body shader branch
//   - gh-operator-5 (`WN`): transparent fade clone over ground backdrop
//   node tools/webgpu-world/k9-body-paritytest.js [case-substring]
import { runWorldParity, report } from './world-parity.js';

const SYNTH_ENV_SRC = `
function makeSynthEnv(THREE) {
  const W = 768, H = 1024, half = new Uint16Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const k = (y * W + x) * 4;
    half[k] = THREE.DataUtils.toHalfFloat(0.42 + 0.40 * Math.sin(x * 0.37 + y * 0.11));
    half[k + 1] = THREE.DataUtils.toHalfFloat(0.45 + 0.38 * Math.sin(x * 0.13 - y * 0.29));
    half[k + 2] = THREE.DataUtils.toHalfFloat(0.24 + 0.55 * (((x * 7 + y * 13) % 97) / 97));
    half[k + 3] = THREE.DataUtils.toHalfFloat(1);
  }
  const env = new THREE.DataTexture(half, W, H, THREE.RGBAFormat, THREE.HalfFloatType);
  env.name = 'g17-synth-cubeuv';
  env.mapping = THREE.CubeUVReflectionMapping;
  env.minFilter = THREE.LinearFilter;
  env.magFilter = THREE.LinearFilter;
  env.generateMipmaps = false;
  env.needsUpdate = true;
  return env;
}
`;

// Land on planet 0 meadow, ensure camp assets exist, and preload deterministic
// ColonistRig / FirstPersonBody constructors plus portStandardMaterial for the
// shadow-catching ground plane on WebGPU.
const k9View = `(() => {
  NMS.land(0, 0, 'meadow');
  NMS.setSunAltitude(32);
  const { surfaceGameplay, renderer } = NMS._internals;
  surfaceGameplay._ensureCampAssets?.();
  import('/src/surface/k9-and-body.js').then((mod) => {
    window.__g17Mod = mod;
  });
  if (renderer.isWebGPURenderer) {
    import('/src/webgpu/world/standard-wgsl.js').then(({ portStandardMaterial }) => {
      window.__g17PortStandard = portStandardMaterial;
    });
  }
})()`;

const LIGHT_SETUP_SRC = `
function setupDeterministicLights(scene, THREE) {
  let sun = null;
  scene.traverse((o) => {
    if (!o.isLight) return;
    if (o.isDirectionalLight && o.castShadow && !sun) {
      sun = o;
      o.visible = true;
      o.position.set(4.5, 6.2, 3.8);
      o.target.position.set(0, 0.5, 0);
      o.color.setRGB(1.0, 0.95, 0.86);
      o.intensity = 2.6;
      o.shadow.camera.left = -3.0;
      o.shadow.camera.right = 3.0;
      o.shadow.camera.top = 3.0;
      o.shadow.camera.bottom = -3.0;
      o.shadow.camera.near = 0.5;
      o.shadow.camera.far = 20.0;
      o.shadow.camera.zoom = 1;
      o.shadow.camera.updateProjectionMatrix();
      o.shadow.bias = -0.0002;
      o.shadow.normalBias = 0.02;
      o.shadow.radius = 2.0;
      o.updateMatrixWorld(true);
      o.target.updateMatrixWorld(true);
    } else if (o.isHemisphereLight) {
      o.visible = true;
      o.position.set(0, 1, 0);
      o.color.setRGB(0.45, 0.58, 0.78);
      o.groundColor.setRGB(0.22, 0.19, 0.16);
      o.intensity = 0.7;
      o.updateMatrixWorld(true);
    } else if (o.isAmbientLight) {
      o.visible = true;
      o.color.setRGB(0.18, 0.20, 0.24);
      o.intensity = 0.4;
    } else {
      o.visible = false;
    }
  });
  if (scene.fog) {
    scene.fog.color.setRGB(0.52, 0.60, 0.68);
    if (scene.fog.isFogExp2) scene.fog.density = 0.0015;
  }
}
`;

const GROUND_HELPER_SRC = `
function makeGroundCatcher(scene, THREE, y = 0) {
  let g = scene.getObjectByName('__g17_ground');
  if (!g) {
    const mat = new THREE.MeshStandardMaterial({ color: 0x7b7e76, roughness: 0.88, metalness: 0.0 });
    mat.name = '__g17_ground_mat';
    if (window.__g17PortStandard) window.__g17PortStandard(mat);
    g = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), mat);
    g.name = '__g17_ground';
    g.rotation.x = -Math.PI / 2;
    g.receiveShadow = true;
    g.castShadow = false;
    scene.add(g);
  }
  g.position.set(0, y, 0);
  g.visible = true;
  g.updateMatrixWorld(true);
  return g;
}
`;

function selectK9({ mode = 'posed', withGround = false, withFx = false, fxOnly = false }) {
  return `(scene, THREE) => {
  ${SYNTH_ENV_SRC}
  ${LIGHT_SETUP_SRC}
  ${GROUND_HELPER_SRC}
  const { camera, surfaceGameplay } = NMS._internals;
  const k9 = surfaceGameplay.k9Companion;
  if (!k9) throw new Error('k9Companion missing');

  setupDeterministicLights(scene, THREE);
  const env = makeSynthEnv(THREE);

  let host = scene.getObjectByName('__g17_k9_host');
  if (!host) {
    host = new THREE.Group();
    host.name = '__g17_k9_host';
    scene.add(host);
  }
  host.position.set(0, 0, 0);
  host.rotation.set(0, 0, 0);
  host.scale.setScalar(1);
  host.visible = true;
  if (k9.root.parent !== host) host.add(k9.root);

  k9.root.visible = true;
  k9.root.position.set(0, 0, 0);
  k9.root.rotation.set(0, 0, 0);

  // Reset every bone rotation explicitly, then apply a deterministic non-rest pose.
  for (const b of k9.bones) {
    b.rotation.set(0, 0, 0);
    b.scale.setScalar(1);
  }
  k9.core.position.set(0, 0.46, 0);
  k9.core.rotation.set(-0.08, 0.52, 0.05);
  k9.neck.rotation.set(0.25, 0.35, 0.0);
  k9.head.rotation.set(-0.22, 0.38, -0.08);
  k9.jaw.rotation.x = 0.24;
  k9.ears[0].rotation.x = 0.28;
  k9.ears[1].rotation.x = -0.22;
  k9.tail[0].rotation.set(0.45, 0.32, 0);
  k9.tail[1].rotation.set(0.30, 0.25, 0);
  k9.tail[2].rotation.set(0.18, 0.15, 0);
  k9.legs[0].hip.rotation.z = 0.08;
  k9.legs[0].upper.rotation.x = 0.48;
  k9.legs[0].lower.rotation.x = -0.78;
  k9.legs[1].hip.rotation.z = -0.08;
  k9.legs[1].upper.rotation.x = -0.35;
  k9.legs[1].lower.rotation.x = -0.45;
  k9.legs[2].hip.rotation.z = 0.06;
  k9.legs[2].upper.rotation.x = -0.30;
  k9.legs[2].lower.rotation.x = -0.52;
  k9.legs[3].hip.rotation.z = -0.06;
  k9.legs[3].upper.rotation.x = 0.42;
  k9.legs[3].lower.rotation.x = -0.68;

  // Freeze per-frame time hook so uK9State.w stays deterministic during capture/replay.
  k9.mesh.onBeforeRender = () => {};
  const u = k9.mesh.material.userData.u;
  if (${JSON.stringify(mode)} === 'dissolve') {
    u.uK9State.value.set(0.95, 0.85, 0.9, 12.5);
    u.uK9Zap.value.set(0.6, 0.3);
    u.uK9Fade.value = 0.55;
  } else if (${JSON.stringify(mode)} === 'alert') {
    u.uK9State.value.set(1.0, 0.92, 0.65, 8.25);
    u.uK9Zap.value.set(0.75, 0.55);
    u.uK9Fade.value = 1.0;
  } else {
    u.uK9State.value.set(1.0, 0.15, 0.35, 4.5);
    u.uK9Zap.value.set(0.2, 0.1);
    u.uK9Fade.value = 1.0;
  }
  u.uK9Team.value.setHex(0x35e0ff);
  u.uK9Hot.value.setHex(0xd8f8ff);
  u.uK9Shell.value.setHex(0xd8e2ec);
  u.uK9Paint.value.setHex(0x1b8ec7);
  u.uK9Glow.value = 1.05;

  k9.mesh.material.envMap = env;
  k9.mesh.material.envMapIntensity = 1.0;
  k9.mesh.material.needsUpdate = true;
  if (k9.visorMesh) {
    k9.visorMesh.material.envMap = env;
    k9.visorMesh.material.envMapIntensity = 1.0;
    k9.visorMesh.material.needsUpdate = true;
  }

  k9.mesh.castShadow = ${withGround ? 'true' : 'false'};
  k9.mesh.receiveShadow = true;
  k9.mesh.frustumCulled = false;
  if (k9.visorMesh) {
    k9.visorMesh.visible = true;
    k9.visorMesh.frustumCulled = false;
  }

  host.updateMatrixWorld(true);
  k9.skeleton.update();

  if (${withGround}) {
    camera.position.set(1.45, 1.55, 2.15);
    camera.lookAt(-0.15, 0.25, -0.15);
  } else if (${fxOnly || withFx}) {
    // Front-3/4 view facing K9's head (-Z) so both the smoked visor glass
    // (vCard.x < 0.5) and glow cards (vCard.x >= 0.5) fill the frame.
    camera.position.set(-0.48, 0.72, -1.02);
    camera.lookAt(0.05, 0.50, -0.15);
  } else {
    camera.position.set(1.05, 0.78, 1.25);
    camera.lookAt(0.0, 0.42, 0.0);
  }
  camera.updateMatrixWorld(true);

  const out = [];
  if (${withGround}) out.push(makeGroundCatcher(scene, THREE, 0.0));
  if (!${fxOnly}) out.push(k9.mesh);
  if (${withFx || fxOnly}) out.push(k9.visorMesh);
  return out;
}`;
}

function selectOperator({ mode = 'colonist', withGround = false }) {
  return `(scene, THREE) => {
  ${SYNTH_ENV_SRC}
  ${LIGHT_SETUP_SRC}
  ${GROUND_HELPER_SRC}
  const { camera } = NMS._internals;
  const mod = window.__g17Mod;
  if (!mod) throw new Error('k9-and-body module not preloaded');
  setupDeterministicLights(scene, THREE);
  const env = makeSynthEnv(THREE);

  let host = scene.getObjectByName('__g17_op_host');
  if (!host) {
    host = new THREE.Group();
    host.name = '__g17_op_host';
    scene.add(host);
  }
  while (host.children.length) host.remove(host.children[0]);
  host.position.set(0, 0, 0);
  host.rotation.set(0, 0, 0);
  host.visible = true;

  if (${JSON.stringify(mode)} === 'fpbody') {
    // Fresh FirstPersonBody shares the cached live FP_BODY material (Gk[0]) while
    // guaranteeing 100% deterministic bone matrices independent of boot timing.
    const fp = new mod.FirstPersonBody({ role: 'explorer', groundHeight: () => 0 });
    host.add(fp.root);
    fp.reset();
    for (let i = 0; i < 16; i++) {
      fp.update(0.025, {
        state: 'walk',
        pos: [0, 0, 0],
        renderPos: [0, 0, 0],
        yaw: 0.25,
        pitch: 0.12,
        up: [0, 1, 0],
        forward: [0, 0, -1],
        velocity: [0, 0, -2.4],
        grounded: true,
        groundHeight: () => 0,
      });
    }
    fp.mesh.visible = true;
    fp.mesh.castShadow = false;
    fp.mesh.receiveShadow = true;
    fp.mesh.frustumCulled = false;
    host.updateMatrixWorld(true);
    fp.skeleton.update();

    camera.position.set(1.05, 0.95, 1.35);
    camera.lookAt(0, 0.62, 0);
    camera.updateMatrixWorld(true);
    return [fp.mesh];
  }

  // Fresh ColonistRig shares the cached live gh-operator-5 material (Vk[1])
  // with 100% deterministic walking/idle pose independent of boot timing.
  const col = new mod.ColonistRig({
    role: 'engineer',
    position: [0, 0, 0],
    yaw: 0.45,
    pose: 'walk',
    seed: 7,
    groundHeight: () => 0,
  });
  host.add(col.root);
  for (let i = 0; i < 20; i++) {
    col.update(0.025, {
      pose: 'walk',
      targetPos: [2.5, 0, -2.5],
      groundHeight: () => 0,
      speed: 1.6,
    });
  }
  // Recenter root horizontally so framing stays centered on the rig.
  col.root.position.set(-col.position.x, 0, -col.position.z);

  if (${JSON.stringify(mode)} === 'fade') {
    col._op.setOpacity(0.55);
  } else {
    col._op.setOpacity(1.0);
  }
  const body = col.body;
  body.material.envMap = env;
  body.material.envMapIntensity = 1.0;
  body.material.needsUpdate = true;
  body.castShadow = ${withGround ? 'true' : 'false'};
  body.receiveShadow = true;
  body.frustumCulled = false;
  host.updateMatrixWorld(true);
  body.skeleton.update();

  if (${withGround}) {
    camera.position.set(1.9, 1.85, 2.75);
    camera.lookAt(-0.15, 0.72, -0.1);
  } else {
    camera.position.set(1.15, 1.22, 1.85);
    camera.lookAt(0.0, 0.92, 0.0);
  }
  camera.updateMatrixWorld(true);

  const out = [];
  if (${withGround}) out.push(makeGroundCatcher(scene, THREE, 0.0));
  out.push(body);
  return out;
}`;
}

const CASES = [
  {
    name: 'g17-k9-main-posed',
    view: k9View,
    settle: 3500,
    select: selectK9({ mode: 'posed', withGround: false, withFx: false }),
  },
  {
    name: 'g17-k9-main-dissolve',
    view: k9View,
    settle: 3500,
    select: selectK9({ mode: 'dissolve', withGround: false, withFx: false }),
  },
  {
    name: 'g17-k9-main-shadow',
    view: k9View,
    settle: 3500,
    select: selectK9({ mode: 'posed', withGround: true, withFx: false }),
  },
  {
    name: 'g17-k9-fx-isolated',
    view: k9View,
    settle: 3500,
    select: selectK9({ mode: 'alert', withGround: false, fxOnly: true }),
  },
  {
    name: 'g17-k9-combined',
    view: k9View,
    settle: 3500,
    select: selectK9({ mode: 'alert', withGround: false, withFx: true }),
  },
  {
    name: 'g17-operator-colonist-shadow',
    view: k9View,
    settle: 3500,
    select: selectOperator({ mode: 'colonist', withGround: true }),
  },
  {
    name: 'g17-operator-fpbody',
    view: k9View,
    settle: 3500,
    select: selectOperator({ mode: 'fpbody', withGround: false }),
  },
  {
    name: 'g17-operator-fade',
    view: k9View,
    settle: 3500,
    select: selectOperator({ mode: 'fade', withGround: true }),
  },
];

const only = process.argv[2];
let pass = true;
for (const c of CASES) {
  if (only && !c.name.includes(only)) continue;
  pass = report(await runWorldParity(c)) && pass;
}
console.log(pass ? 'k9-body parity: PASS' : 'k9-body parity: FAIL');
