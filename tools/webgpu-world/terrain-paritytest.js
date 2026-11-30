// Terrain surface parity: planet.terrainMaterial on WebGL vs its WGSL port
// (src/webgpu/world/materials/terrain-wgsl.js) through the capture-replay
// framework (world-parity.js). The visible terrain chunks of the landed
// planet are drawn (and cast the sun shadow) on both backends.
//   node tools/webgpu-world/terrain-paritytest.js [ground|lowflight|lowflight-land|orbit ...]
//
// Chunk builds are asynchronous and the quadtree's split/merge hysteresis
// makes the settled chunk set depend on build timing, which differs between
// the backends. So each view waits until the LOD is quiet, then freezes it
// and imposes one canonical chunk set on both sides: split while
// nodeDistance < size * 4 * lodDistanceScaleAtLevel (inside the horizon, up to
// maxLevel; ~600 chunks at the ground view, all already built by the game,
// any missing one is built synchronously), every shown chunk at morph 0.5 so the
// LOD-morph deltas are exercised in the colour and shadow vertex stages.
// The selector orders the chunks by position.
import { runWorldParity, report, VIEWS } from './world-parity.js';

// The WGSL world renderer's samplers have no anisotropic filtering yet, while
// the KTX2 ground scans carry anisotropy 8 on WebGL: unless --aniso is given,
// the scans are set to anisotropy 1 on both sides before the capture, so the
// gate compares the translation and not the missing sampler capability.
const iso = !process.argv.includes('--aniso') && !process.argv.includes('--raw');
const morph = Number(process.argv.find((a) => a.startsWith('--morph='))?.slice(8) ?? 0.5);
// Diagnostics: --set uName=value overrides a patch uniform on the WebGL side
// before the capture (the replay copies captured uniforms to WebGPU).
const sets = process.argv.filter((a) => a.startsWith('--set=')).map((a) => a.slice(6).split('='));
// Diagnostics: --debug=<expr> outputs vec4(<expr>, 1) instead of the colour on
// both sides (an expression valid in GLSL and WGSL over names both programs
// have in scope at the end of main, e.g. diffuseColor.rgb or vec3(gMeadow)).
// --at=<statement> emits it right after that statement instead (text common to
// both programs, e.g. 'base = mix(base, sward, meadow);').
const debug = process.argv.find((a) => a.startsWith('--debug='))?.slice(8) || null;
const debugAt = process.argv.find((a) => a.startsWith('--at='))?.slice(5) || null;
// The meadow sward warps its scan UVs by fields of the planet-local position
// (vec2(mC, mD) * 0.46 tile etc.). vLocalPos is ~1e6 m, so Float32 resolves it
// to 1/16 m, and the two backends' interpolators disagree by that last bit on
// ~28% of pixels (measured with --debug=fract(vLocalPos), also at morph 0);
// through mD (0.034 / m) and the 0.46-tile warp that is up to ~9 texels of the
// 1 k scan, so the sward is not reproducible at the gate's 1e-2. Unless --raw
// is given, the three warps are pinned to constants in both programs (same
// edit on each side), which keeps every other line of the sward under test.
// --raw also keeps WebGL's anisotropic scans.
const raw = process.argv.includes('--raw');
const pinBend = !raw && !process.argv.includes('--no-pin');
const BEND_PINS = [
  // [GLSL from, GLSL to, WGSL from, WGSL to]
  ['vec2(mC, mD) * 0.46', 'vec2(0.31, 0.67) * 0.46', 'vec2f(mC, mD) * 0.46', 'vec2f(0.31, 0.67) * 0.46'],
  ['vec2(mB, mC) * 0.73', 'vec2(0.43, 0.31) * 0.73', 'vec2f(mB, mC) * 0.73', 'vec2f(0.43, 0.31) * 0.73'],
  ['vec2(mD, mB) * 0.35', 'vec2(0.67, 0.43) * 0.35', 'vec2f(mD, mB) * 0.35', 'vec2f(0.67, 0.43) * 0.35'],
];
const settledView = (pose) => `(async () => {
  await (${pose});
  const planet = NMS._internals.universe.system.planets[0];
  let quiet = 0;
  for (let i = 0; i < 900 && quiet < 20; i++) {
    await new Promise((r) => setTimeout(r, 100));
    const s = planet.lod.debugStats();
    quiet = s.pending === 0 && s.activeMorphs === 0 ? quiet + 1 : 0;
  }
  if (${iso}) {
    const { surfaceMaterialSlots } = await import('/src/surface-materials.js');
    for (const slot of Object.values(surfaceMaterialSlots)) { slot.value.anisotropy = 1; slot.value.needsUpdate = true; }
  }
  for (const [name, value] of ${JSON.stringify(sets)}) {
    const u = planet.terrainMaterial.userData.shader?.uniforms?.[name];
    if (u) u.value = Number(value);
  }
  // Test-only program edits, applied to both programs the same way.
  const debug = ${JSON.stringify(debug)};
  const debugAt = ${JSON.stringify(debugAt)};
  const pins = ${JSON.stringify(pinBend ? BEND_PINS : [])};
  const inject = (code, text) => {
    const at = code.indexOf(debugAt);
    if (at < 0) throw new Error('debug anchor not found');
    return code.slice(0, at + debugAt.length) + text + code.slice(at + debugAt.length);
  };
  const replace = (code, from, to) => {
    if (!code.includes(from)) throw new Error('pin anchor not found: ' + from);
    return code.split(from).join(to);
  };
  if (debug || pins.length) {
    const material = planet.terrainMaterial;
    const desc = material.userData.wgslWorld;
    if (desc) {
      for (const pin of pins) desc.code = replace(desc.code, pin[2], pin[3]);
      if (debug) {
        const ret = 'return fragColor;';
        const at = desc.code.lastIndexOf(ret);
        desc.code = debugAt ? inject(desc.code, ' return vec4f(' + debug + ', 1.0);')
          : desc.code.slice(0, at) + 'return vec4f(' + debug + ', 1.0);' + desc.code.slice(at + ret.length);
      }
      desc.version = (desc.version || 0) + 1;
    } else {
      const original = material.onBeforeCompile;
      material.onBeforeCompile = (shader, renderer) => {
        original(shader, renderer);
        for (const pin of pins) shader.fragmentShader = replace(shader.fragmentShader, pin[0], pin[1]);
        if (!debug) return;
        const at = shader.fragmentShader.lastIndexOf('}');
        shader.fragmentShader = debugAt ? inject(shader.fragmentShader, ' gl_FragColor = vec4(' + debug + ', 1.0); return;')
          : shader.fragmentShader.slice(0, at) + 'gl_FragColor = vec4(' + debug + ', 1.0); }';
      };
      const key = material.customProgramCacheKey;
      material.customProgramCacheKey = () => key() + '-parity-edit';
      material.needsUpdate = true;
    }
  }
  const lod = planet.lod;
  lod.update = () => {};
  for (const root of lod.roots) lod.hideSubtree(root);
  const show = (node) => {
    if (node.level < planet.maxLevel && lod.nodeDistance(node) < node.size * 4 * planet.lodDistanceScaleAtLevel(node.level) && !lod.beyondHorizon(node)) {
      if (!node.children) lod.createChildren(node);
      for (const child of node.children) show(child);
      return;
    }
    if (!node.mesh) lod.buildNodeMesh(node);
    lod.setMorph(node, ${morph});
    node.mesh.visible = true;
  };
  for (const root of lod.roots) show(root);
})()`;

// world-parity's flight views place the camera from the sun direction, which
// moves with game time, so the two boots would look at different ground. The
// terrain views pin the position to planet-local directions: DIR lies over a
// shallow sea at low flight (seabed palette, shelf sand and caustics) and
// over a coast from orbit; lowflight-land flies over the ground view's meadow.
const DIR = '[0.656045, 0.000369, 0.754719]';
const TERRAIN_VIEWS = {
  ground: VIEWS.ground,
  lowflight: `NMS.teleport(0, 0.0022, { horizon: true, pitch: -0.05, dir: ${DIR} })`,
  'lowflight-land': `(async () => {
    NMS.land(0, 0, 'meadow');
    await new Promise((r) => setTimeout(r, 2000));
    const d = NMS._internals.universe.system.planets[0].lod.camLocal.clone().normalize();
    NMS.teleport(0, 0.0022, { horizon: true, pitch: -0.05, dir: [d.x, d.y, d.z] });
  })()`,
  orbit: `NMS.teleport(0, 0.13, { horizon: true, pitch: -0.27, dir: ${DIR} })`,
};

const select = `(scene) => {
  const planet = NMS._internals.universe.system.planets[0];
  const meshes = [];
  scene.traverseVisible((o) => { if (o.isMesh && o.material === planet.terrainMaterial) meshes.push(o); });
  const p = (m) => m.position;
  return meshes.sort((a, b) => (p(a).x - p(b).x) || (p(a).y - p(b).y) || (p(a).z - p(b).z));
}`;

const views = process.argv.slice(2).filter((a) => !a.startsWith('--'));
let pass = true;
for (const view of views.length ? views : ['ground', 'lowflight', 'lowflight-land', 'orbit']) {
  const result = await runWorldParity({ name: `terrain-${view}`, view: settledView(TERRAIN_VIEWS[view]), select, settle: 3000 });
  result.view = view;
  pass = report(result) && pass;
}
if (!pass) process.exitCode = 1;
