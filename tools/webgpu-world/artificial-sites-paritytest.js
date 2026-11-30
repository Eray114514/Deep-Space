// World-material parity: the civilization sites' lit material
// (withRainWetness in src/artificial-sites.js, port
// src/webgpu/world/materials/artificial-sites-wgsl.js) through the
// capture-replay framework (world-parity.js).
//   node tools/webgpu-world/artificial-sites-paritytest.js [dry|wet|puddle|noenv|puddle-noenv|synthenv|capture]
// All cases switch to MW-0019 (nearest system with a site: a mining outpost
// on planet-0), stand on the ground beside the outpost with the sun 32 degrees
// up and look at it; the selector keeps every rain-wet site mesh.
//   dry    95 m out, rain off: PMREM environment (space-radiance probe), sun
//          shadow, point/hemisphere lights, fog
//   wet    40 m out, rain 0.85 at a fixed rain time: wet darkening, roughness
//   puddle as wet, but the selector turns the site so its up is world +Y (the
//          patch's rain up, see the port's notes) and puts the camera 22 m
//          from the pad looking down at it: puddles and ripple normals
//   noenv  as dry with envMap removed: the WebGL program without USE_ENVMAP
//   puddle-noenv  puddle without envMap (separates the translation from the
//          two backends' PMREM generators, which differ slightly)
//   synthenv  puddle with a synthetic CubeUV env map (same half-float texels
//          on both backends, 1024 high like the game's PMREM): checks the
//          cubeUV addressing and mip blend independently of the generators
// The rain uniforms are the patch's shared RAIN_WET_UNIFORMS; the game writes
// them every frame, so the selector (run right before each render) sets them.
// `capture` saves the compiled WebGL program instead (translation source).
import { mkdir, writeFile } from 'node:fs/promises';
import { runWorldParity, report } from './world-parity.js';
import { startServer } from '../server.js';
import { launchHardwareBrowser, resolveSystemChromePath } from '../browser.js';
import { preprocessGLSL } from './glsl-preprocess.js';

const view = (distance, { noEnv = false, synthEnv = false } = {}) => `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const T = NMS._THREE;
  const { universe: u, nav, walkCtl } = NMS._internals;
  window.__artRain = (await import('/src/weather/wet-ground.js')).RAIN_WET_UNIFORMS;
  const star = u.nearStarsList.find((s) => s.id === 'MW-0019');
  nav.pos.copy(star.pos).add(new T.Vector3(0, 0, 3e11));
  const sys = u.setSystem(star, false, { fadeInPlanets: false });
  await sleep(1000);
  sys.buildBody('planet-0');
  await sleep(500);
  const i = sys.planets.findIndex((p) => p.bodyId === 'planet-0');
  const p = sys.planets[i];
  NMS.land(i);
  await sleep(1500);
  const g = p.civilizationVisual;
  const n = g.userData.surfaceNormal.clone();
  const center = g.position.clone();
  const place = (t) => {
    const eyeDir = n.clone().multiplyScalar(g.userData.surfaceRadius).addScaledVector(t, ${distance}).normalize();
    const eye = eyeDir.multiplyScalar(p.surfaceRadius(eyeDir) + 1.7);
    walkCtl.enter(p, eye, center.clone().sub(eye).normalize());
    walkCtl.update(0.001);
  };
  const side = new T.Vector3(0, 1, 0).cross(n).normalize();
  place(side);
  NMS.setSunAltitude(i, 32);
  place(side);
  ${noEnv ? `g.traverse((o) => { if (o.isMesh && String(o.material.customProgramCacheKey?.()).endsWith(':rainwet-v1')) { o.material.envMap = null; o.material.needsUpdate = true; } });` : ''}
  ${synthEnv ? `{
    const W = 768, H = 1024, half = new Uint16Array(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const k = (y * W + x) * 4;
      half[k] = T.DataUtils.toHalfFloat(0.5 + 0.5 * Math.sin(x * 0.37 + y * 0.11));
      half[k + 1] = T.DataUtils.toHalfFloat(0.5 + 0.5 * Math.sin(x * 0.13 - y * 0.29));
      half[k + 2] = T.DataUtils.toHalfFloat(((x * 7 + y * 13) % 97) / 97);
      half[k + 3] = T.DataUtils.toHalfFloat(1);
    }
    const env = new T.DataTexture(half, W, H, T.RGBAFormat, T.HalfFloatType);
    env.name = 'artificial-synth-cubeuv';
    env.mapping = T.CubeUVReflectionMapping;
    env.minFilter = T.LinearFilter; env.magFilter = T.LinearFilter; env.generateMipmaps = false;
    env.needsUpdate = true;
    g.traverse((o) => { if (o.isMesh && String(o.material.customProgramCacheKey?.()).endsWith(':rainwet-v1')) { o.material.envMap = env; o.material.needsUpdate = true; } });
  }` : ''}
  await sleep(3000);
})()`;

const select = (wet, time, { orient = false } = {}) => `(scene, T) => {
  const rain = window.__artRain;
  if (!rain) throw new Error('rain uniforms not stashed by the view');
  rain.uRainWet.value = ${wet};
  rain.uRainTime.value = ${time};
  const p = NMS._internals.universe.system.planets.find((b) => b.civilizationVisual);
  if (!p) throw new Error('no civilization site in ' + NMS._internals.universe.system.star?.id);
  ${orient ? `const g = p.civilizationVisual;
  g.parent.updateWorldMatrix(true, false);
  g.quaternion.copy(g.parent.getWorldQuaternion(new T.Quaternion()).invert());
  g.updateMatrixWorld(true);
  const at = new T.Vector3().setFromMatrixPosition(g.matrixWorld);
  const camera = NMS._internals.camera;
  const eye = at.clone().add(new T.Vector3(4, 9, 20));
  if (camera.parent) camera.parent.worldToLocal(eye);
  camera.position.copy(eye);
  camera.lookAt(at.clone().add(new T.Vector3(0, 1.6, 0)));
  camera.updateMatrixWorld(true);` : ''}
  const meshes = [];
  p.civilizationVisual.traverse((o) => {
    if (o.isMesh && String(o.material.customProgramCacheKey?.()).endsWith(':rainwet-v1')) {
      const port = o.material.userData.wgslWorld;
      if (port && port.compiled && port.uniforms.uRainWet !== rain.uRainWet) throw new Error('port does not share the rain uniforms');
      meshes.push(o);
    }
  });
  return meshes;
}`;

const CASES = {
  dry: { view: view(95), select: select(0, 0) },
  wet: { view: view(40), select: select(0.85, 12.3) },
  puddle: { view: view(95), select: select(0.85, 12.3, { orient: true }) },
  noenv: { view: view(95, { noEnv: true }), select: select(0, 0) },
  'puddle-noenv': { view: view(95, { noEnv: true }), select: select(0.85, 12.3, { orient: true }) },
  synthenv: { view: view(95, { synthEnv: true }), select: select(0.85, 12.3, { orient: true }) },
};

async function captureProgram() {
  const out = 'test-results/webgpu-world/programs';
  await mkdir(out, { recursive: true });
  const { server, port } = await startServer(0);
  const browser = await launchHardwareBrowser({ executablePath: resolveSystemChromePath() });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.goto(`http://127.0.0.1:${port}/?renderer=webgl&nolock=1&nohero=1`);
    await page.waitForFunction('window.NMS?.booted', null, { timeout: 120000 });
    await page.evaluate(CASES.dry.view);
    await page.waitForTimeout(4000);
    const programs = await page.evaluate(() => {
      const { renderer } = NMS._internals;
      const gl = renderer.getContext();
      return renderer.info.programs.filter((pr) => String(pr.cacheKey).endsWith(':rainwet-v1')).map((pr) => ({
        id: pr.id, vertex: gl.getShaderSource(pr.vertexShader), fragment: gl.getShaderSource(pr.fragmentShader),
      }));
    });
    for (const p of programs) {
      const base = `${out}/artificial-${p.id}`;
      await writeFile(`${base}.vert`, p.vertex);
      await writeFile(`${base}.frag`, p.fragment);
      await writeFile(`${base}.active.vert`, preprocessGLSL(p.vertex));
      await writeFile(`${base}.active.frag`, preprocessGLSL(p.fragment));
      console.log(`saved ${base}.*`);
    }
  } finally {
    await browser.close();
    server.close();
  }
}

const only = process.argv[2];
if (only === 'capture') {
  await captureProgram();
} else {
  let ok = true;
  for (const [key, c] of Object.entries(CASES)) {
    if (only && only !== key) continue;
    const result = await runWorldParity({ name: `artificial-sites-${key}`, view: c.view, select: c.select, settle: 3000 });
    ok = report({ ...result, view: `MW-0019 mining outpost, ${key}` }) && ok;
  }
  if (!ok) process.exitCode = 1;
}
