// List the scene lights, their shadow setup and the shadow casters on one
// backend at a deterministic pose (input for the WGSL world lights/shadow
// provider, docs/engine-webgpu.md C2).
//   node tools/webgpu-spike/lightprobe.js [webgl|webgpu] [ground|orbit]
import { startServer } from '../server.js';
import { launchHardwareBrowser, launchWebGPUHardwareBrowser, resolveSystemChromePath } from '../browser.js';

const backend = process.argv[2] || 'webgl';
const view = process.argv[3] || 'ground';
const VIEWS = {
  orbit: `NMS.teleport(0, 0.13, { horizon: true, pitch: -0.27 })`,
  ground: `NMS.land(0, 0, 'meadow')`,
};
const { server, port } = await startServer(0);
const browser = backend === 'webgpu'
  ? await launchWebGPUHardwareBrowser()
  : await launchHardwareBrowser({ executablePath: resolveSystemChromePath() });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const problems = [];
page.on('console', (m) => { if (m.type() === 'error' || /WGSL|GPUValidation|Invalid/.test(m.text())) problems.push(m.text().slice(0, 240)); });
page.on('pageerror', (e) => problems.push(String(e).split(String.fromCharCode(10))[0]));
await page.goto(`http://127.0.0.1:${port}/?renderer=${backend}&nolock=1&nohero=1`);
await page.waitForFunction('window.NMS?.booted', null, { timeout: 120000 });
await page.evaluate(VIEWS[view]);
await page.waitForTimeout(6000);
const info = await page.evaluate(() => {
  const { scene, renderer } = NMS._internals;
  const r = (x) => +(+x).toPrecision(4);
  const lights = [];
  const casters = {};
  scene.traverse((o) => {
    if (o.isLight) {
      const s = o.shadow;
      lights.push({
        type: o.type, name: o.name, visible: o.visible, intensity: r(o.intensity), color: o.color?.getHexString(),
        castShadow: o.castShadow, layers: o.layers.mask,
        shadow: o.castShadow && s ? {
          mapSize: [s.mapSize.x, s.mapSize.y], bias: s.bias, normalBias: s.normalBias, radius: s.radius,
          blurSamples: s.blurSamples, autoUpdate: s.autoUpdate, needsUpdate: s.needsUpdate,
          camera: s.camera?.isOrthographicCamera ? { l: r(s.camera.left), r: r(s.camera.right), t: r(s.camera.top), b: r(s.camera.bottom), near: r(s.camera.near), far: r(s.camera.far) } : s.camera?.type,
          map: s.map ? { name: s.map.texture?.name, w: s.map.width, h: s.map.height, depth: Boolean(s.map.depthTexture), depthType: s.map.depthTexture?.type } : null,
        } : null,
      });
    }
    if (o.isMesh || o.isInstancedMesh || o.isSkinnedMesh) {
      if (!o.castShadow) return;
      const m = Array.isArray(o.material) ? o.material[0] : o.material;
      const key = `${m?.type}${m?.onBeforeCompile !== NMS._THREE.Material.prototype.onBeforeCompile ? '+patch' : ''}${o.customDepthMaterial ? '+customDepth' : ''}${o.isInstancedMesh ? '+instanced' : ''}`;
      casters[key] = (casters[key] || 0) + 1;
    }
  });
  const world = NMS._internals.nodePipeline?.world;
  const wgsl = world ? {
    stats: world.stats,
    counts: Array.from(world.lights.u32.slice(8, 11)).concat([world.lights.u32[3]]),
    sun: world.lights.sun ? { castShadow: world.lights.sun.castShadow, mapSize: world.shadow.size } : null,
    shadowMatrix: Array.from(world.lights.f32.slice(56, 72)).map(r),
    glShadowMatrix: world.lights.sun?.shadow?.matrix?.elements.map(r),
  } : null;
  return { wgsl, shadowMap: { enabled: renderer.shadowMap?.enabled, type: renderer.shadowMap?.type, autoUpdate: renderer.shadowMap?.autoUpdate }, lights, casters };
});
console.log(JSON.stringify(backend === 'webgpu' ? { wgsl: info.wgsl, casters: info.casters } : info, null, 1));
console.log('problems', problems.length, problems.slice(0, 8));
await browser.close();
server.close();
