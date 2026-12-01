// World-material parity: destructible architectural glass material
// (createDestructibleGlassMaterial in src/surface/destructibles.js, port
// src/webgpu/world/materials/destructible-glass-wgsl.js) through the
// capture-replay framework (world-parity.js).
//   node tools/webgpu-world/destructible-glass-paritytest.js [case-substring]
//
// All cases land on planet 0 meadow so Forward Camp deploys its three
// Voronoi-destructible glass panes (surfaceGameplay.destructibles.panes).
// Camera sits inside the pavilion looking toward the front-left corner so
// Pane 0 (west wall, normal +X) is viewed front-facing and Pane 2 (front-left
// wall, normal +Z) is viewed back-facing in the same frame:
//   intact            intact glass panes with live PMREM envMap
//   cracked           same panes after deterministic raycast + damageAt hits
//                     (Voronoi fracture lines + punched holes + live shards)
//   intact-synthenv   intact panes with identical synthetic CubeUV envMap
//   cracked-synthenv  cracked panes + shards with identical synthetic CubeUV envMap
//   cracked-noenv     cracked panes with envMap = null (no USE_ENVMAP branch)
import { runWorldParity, report } from './world-parity.js';

const campView = ({ noEnv = false, synthEnv = false } = {}) => `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const T = NMS._THREE;
  NMS.setTimeFrozen(true);
  NMS.setTime(0);
  NMS.land(0, 0, 'meadow');
  await sleep(1200);
  NMS.setSunAltitude(0, 32);
  await sleep(1000);
  const { surfaceGameplay } = NMS._internals;
  const d = surfaceGameplay.destructibles;
  if (!d || !d.panes.length) throw new Error('Forward Camp destructible glass panes did not deploy');
  if (!d.__parityOrigUpdate) {
    d.__parityOrigUpdate = d.update.bind(d);
    d.update = () => {};
  }
  const mat = d.glassMaterial;
  ${noEnv ? `
  surfaceGameplay.envMaterials.delete(mat);
  mat.envMap = null;
  mat.needsUpdate = true;
  ` : ''}
  ${synthEnv ? `{
    surfaceGameplay.envMaterials.delete(mat);
    const W = 768, H = 1024, half = new Uint16Array(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const k = (y * W + x) * 4;
      half[k] = T.DataUtils.toHalfFloat(0.45 + 0.45 * Math.sin(x * 0.37 + y * 0.11));
      half[k + 1] = T.DataUtils.toHalfFloat(0.48 + 0.42 * Math.sin(x * 0.13 - y * 0.29));
      half[k + 2] = T.DataUtils.toHalfFloat(0.3 + 0.7 * (((x * 7 + y * 13) % 97) / 97));
      half[k + 3] = T.DataUtils.toHalfFloat(1);
    }
    const env = new T.DataTexture(half, W, H, T.RGBAFormat, T.HalfFloatType);
    env.name = 'destructible-glass-synth-cubeuv';
    env.mapping = T.CubeUVReflectionMapping;
    env.minFilter = T.LinearFilter;
    env.magFilter = T.LinearFilter;
    env.generateMipmaps = false;
    env.needsUpdate = true;
    mat.envMap = env;
    mat.envMapIntensity = 2.2;
    mat.needsUpdate = true;
  }` : ''}
  await sleep(1000);
})()`;

const selectGlass = ({ cracked = false, includeShards = false } = {}) => `(scene, T) => {
  const { camera, surfaceGameplay } = NMS._internals;
  const d = surfaceGameplay.destructibles;
  if (!d || d.panes.length < 3) throw new Error('Expected 3 Forward Camp glass panes');
  const pane0 = d.panes[0]; // west wall (x = -6, yaw = PI/2, normal +X) -> front-facing
  const pane2 = d.panes[2]; // front-left wall (z = +4, yaw = 0, normal +Z) -> back-facing
  const winY = pane2.center.y;

  // Deterministic pavilion interior camera viewing Pane 0 (front) & Pane 2 (back).
  const eyeLocal = new T.Vector3(0.4, winY + 0.05, -0.6);
  const aimLocal = new T.Vector3(-4.6, winY - 0.05, 2.3);
  const eyeWorld = surfaceGameplay.campToWorldPoint(eyeLocal, new T.Vector3());
  const aimWorld = surfaceGameplay.campToWorldPoint(aimLocal, new T.Vector3());
  if (camera.parent) camera.parent.worldToLocal(eyeWorld);
  camera.position.copy(eyeWorld);
  camera.up.copy(surfaceGameplay.campWorldAxes[1]);
  camera.lookAt(aimWorld);
  camera.updateMatrixWorld(true);

  ${cracked ? `
  // Trigger deterministic glass damage through the game's raycast + damageAt API.
  const hits = [
    [new T.Vector3(-4.0, winY + 0.1, 1.5), new T.Vector3(-1, 0, 0), 8, 6.5],
    [new T.Vector3(-4.0, winY - 0.35, 0.3), new T.Vector3(-1, 0.08, -0.2), 8, 5.5],
    [new T.Vector3(-3.6, winY + 0.2, 2.0), new T.Vector3(-0.15, 0.05, 1), 8, 6.5],
    [new T.Vector3(-4.8, winY - 0.3, 2.0), new T.Vector3(0.1, -0.05, 1), 8, 5.5],
  ];
  for (const [orig, dir, dmg, imp] of hits) {
    dir.normalize();
    const h = d.raycast(orig, dir, 12);
    if (!h || h.kind !== 'glass') throw new Error('Expected glass raycast hit');
    d.damageAt(h, dmg, dir, imp);
  }
  const origUpdate = d.__parityOrigUpdate || d.update.bind(d);
  origUpdate(0.04);
  surfaceGameplay.campRoot.updateMatrixWorld(true);
  const out = [pane0.fractureMesh, pane2.fractureMesh];
  ${includeShards ? 'out.push(d.shardMesh);' : ''}
  return out.filter(Boolean);
  ` : `
  surfaceGameplay.campRoot.updateMatrixWorld(true);
  return [pane0.intactMesh, pane2.intactMesh];
  `}
}`;

const CASES = [
  {
    name: 'destructible-glass-intact',
    label: 'planet-0 meadow Forward Camp, intact panes (live PMREM)',
    view: campView(),
    settle: 2500,
    select: selectGlass({ cracked: false }),
  },
  {
    name: 'destructible-glass-cracked',
    label: 'planet-0 meadow Forward Camp, cracked panes + shards (live PMREM)',
    view: campView(),
    settle: 2500,
    select: selectGlass({ cracked: true, includeShards: true }),
  },
  {
    name: 'destructible-glass-intact-synthenv',
    label: 'planet-0 meadow Forward Camp, intact panes (synthetic CubeUV)',
    view: campView({ synthEnv: true }),
    settle: 2500,
    select: selectGlass({ cracked: false }),
  },
  {
    name: 'destructible-glass-cracked-synthenv',
    label: 'planet-0 meadow Forward Camp, cracked panes + shards (synthetic CubeUV)',
    view: campView({ synthEnv: true }),
    settle: 2500,
    select: selectGlass({ cracked: true, includeShards: true }),
  },
  {
    name: 'destructible-glass-cracked-noenv',
    label: 'planet-0 meadow Forward Camp, cracked panes (no envMap)',
    view: campView({ noEnv: true }),
    settle: 2500,
    select: selectGlass({ cracked: true, includeShards: false }),
  },
];

const only = process.argv[2];
let pass = true;
for (const c of CASES) {
  if (only && !c.name.includes(only)) continue;
  const result = await runWorldParity(c);
  pass = report({ ...result, view: c.label }) && pass;
}
console.log(pass ? 'destructible-glass parity: PASS' : 'destructible-glass parity: FAIL');
