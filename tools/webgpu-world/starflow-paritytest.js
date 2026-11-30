// World-material parity self-test: the starflow capsules (starflow-wgsl.js,
// catalogue stars and galactic backdrop) through the capture-replay framework
// (world-parity.js). At rest every capsule is a round point; the streak case
// sets the shared transit uniforms (stretch, aberration, Doppler) inside the
// selector, which runs right before the WebGL capture render (the replay
// then applies the captured values), so the streak path is exercised too.
// The selector also widens the camera far plane, see the note inside it.
//   node tools/webgpu-world/starflow-paritytest.js [case-substring]
import { runWorldParity, report } from './world-parity.js';

const select = (transit) => `(scene) => {
  const meshes = [];
  scene.traverse((o) => {
    if (o.isMesh && o.geometry?.isInstancedBufferGeometry && o.geometry.getAttribute('aStar') && o.material?.uniforms?.uFlowAxis) meshes.push(o);
  });
  // Many backdrop and catalogue stars lie beyond the game camera's far plane
  // (far 1.2e11, stars out to ~3.1e11). WebGL still draws them: in float32
  // its projection's z row rounds to (-1, -2n) and never far-clips, while
  // WebGPU's reversed projection keeps n / (f - n) = 1e-12 and clips them.
  // That is a camera/renderer difference, not part of this material, so the
  // gate compares the shaders with a far plane that holds every star. The
  // capture calls updateProjectionMatrix after the selector and records far.
  NMS._internals.camera.far = 1e13;
  const t = ${JSON.stringify(transit)};
  if (t && meshes.length) {
    const u = meshes[0].material.uniforms;
    u.uFlowAxis.value.set(t.axis[0], t.axis[1], t.axis[2]).normalize();
    u.uStreak.value = t.streak; u.uAberr.value = t.aberr; u.uDoppler.value = t.doppler;
  }
  return meshes;
}`;

const CASES = [
  { name: 'starflow-rest', view: 'deep-space', select: select(null) },
  // Aberration and Doppler without stretch: the whole vertex path except the
  // per-star tail length, under the default thresholds.
  { name: 'starflow-aberr', view: 'deep-space', select: select({ axis: [0.15, -0.1, -1], streak: 0, aberr: 0.5, doppler: 0.7 }) },
  // Stretched capsules. The tail length comes from starHash(aStar * 3.7e-8):
  // fract() of products near 1e4 in float32, where one rounding step (FXC
  // under ANGLE vs Tint/DXC, FMA contraction) moves the hash by up to ~6e-3
  // for ~5% of stars (measured on the CPU). Streaks are about a pixel wide,
  // so those tails cover different pixels; heads and colours agree. Looser
  // bounds here, still far below what a translation error produces.
  {
    name: 'starflow-streak', view: 'deep-space', select: select({ axis: [0.15, -0.1, -1], streak: 0.8, aberr: 0.5, doppler: 0.7 }),
    thresholds: { meanRel: 3e-4, pct1e2: 2 },
  },
];

const only = process.argv[2];
let pass = true;
for (const c of CASES) {
  if (only && !c.name.includes(only)) continue;
  pass = report(await runWorldParity(c)) && pass;
}
console.log(pass ? 'starflow parity: PASS' : 'starflow parity: FAIL');
