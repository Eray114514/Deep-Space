// Check that a patched material's uniforms can be produced on WebGPU by
// running its onBeforeCompile on a stand-in shader (src/webgpu/world/
// patch-uniforms.js), and list them: the uniform inventory a WGSL port binds.
//   node tools/webgpu-world/patchprobe.js [terrain|water] [ground|orbit]
import { startServer } from '../server.js';
import { launchWebGPUHardwareBrowser } from '../browser.js';

const which = process.argv[2] || 'terrain';
const view = process.argv[3] || 'ground';
const VIEWS = {
  orbit: `NMS.teleport(0, 0.13, { horizon: true, pitch: -0.27 })`,
  ground: `NMS.land(0, 0, 'meadow')`,
};
const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).split('\n')[0]));
await page.goto(`http://127.0.0.1:${port}/?renderer=webgpu&nolock=1&nohero=1`);
await page.waitForFunction('window.NMS?.booted', null, { timeout: 120000 });
await page.evaluate(VIEWS[view]);
await page.waitForTimeout(4000);
const report = await page.evaluate(async (kind) => {
  const { runOnBeforeCompile } = await import('/src/webgpu/world/patch-uniforms.js');
  const { renderer, universe } = NMS._internals;
  const planet = universe.system.planets[0];
  const material = kind === 'water' ? planet.liquidMat : planet.terrainMaterial;
  const shader = runOnBeforeCompile(material, renderer);
  const describe = (v) => {
    if (v == null) return String(v);
    if (typeof v === 'number' || typeof v === 'boolean') return typeof v;
    if (v.isTexture) return `texture:${v.constructor.name}${v.isDataTexture ? ` ${v.image?.width}x${v.image?.height}` : ''}`;
    if (Array.isArray(v) || ArrayBuffer.isView(v)) return `array[${v.length}]${v[0]?.isColor ? ' Color' : v[0]?.isVector3 ? ' Vector3' : v[0]?.isVector4 ? ' Vector4' : ''}`;
    return v.constructor?.name || typeof v;
  };
  return {
    type: material.type,
    storedOnMaterial: material.userData.shader === shader,
    defines: shader.defines,
    uniforms: Object.fromEntries(Object.entries(shader.uniforms).map(([k, u]) => [k, describe(u?.value)])),
    fragmentLines: shader.fragmentShader.split('\n').length,
  };
}, which);
console.log(JSON.stringify(report, null, 1));
console.log('page errors', errors.length, errors.slice(0, 5));
await browser.close();
server.close();
