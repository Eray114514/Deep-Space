// Draw-call profile of the WebGL game in heavy views, to size the CPU side of
// the WebGPU renderer: calls, triangles, programs, visible meshes, and the CPU
// time spent inside renderer.render() per frame.  node tools/webgpu-spike/drawstats.js
import { startServer } from '../server.js';
import { launchHardwareBrowser, resolveSystemChromePath } from '../browser.js';

const { server, port } = await startServer(0);
const browser = await launchHardwareBrowser({ executablePath: resolveSystemChromePath() });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
page.on('pageerror', (e) => console.error('PAGEERROR', String(e).split('\n')[0]));
await page.goto(`http://127.0.0.1:${port}/?renderer=webgl&nolock=1`);
await page.waitForFunction('window.NMS?.booted', null, { timeout: 120000 });

await page.evaluate(() => {
  const { renderer } = NMS._internals;
  renderer.info.autoReset = false;
  const render = renderer.render.bind(renderer);
  window.__cpu = 0;
  renderer.render = (...a) => { const t = performance.now(); render(...a); window.__cpu += performance.now() - t; };
  window.__frames = [];
  const tick = () => {
    const r = renderer.info.render;
    window.__frames.push({ calls: r.calls, tris: r.triangles, cpu: window.__cpu });
    renderer.info.reset(); window.__cpu = 0;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
});

const scenarios = {
  'ground-meadow': `NMS.land(0, 0, 'meadow')`,
  'low-flight-2km': `NMS.teleport(0, 0.0022, { horizon: true, pitch: -0.05 })`,
  orbit: `NMS.teleport(0, 0.13, { horizon: true, pitch: -0.27 })`,
};
for (const [name, cmd] of Object.entries(scenarios)) {
  await page.evaluate(cmd);
  await page.waitForTimeout(9000);
  const stats = await page.evaluate(async () => {
    window.__frames.length = 0;
    await new Promise((r) => setTimeout(r, 3000));
    const f = window.__frames.slice(2);
    const med = (k) => { const a = f.map((x) => x[k]).sort((x, y) => x - y); return a[a.length >> 1]; };
    const { renderer, scene } = NMS._internals;
    let meshes = 0, visible = 0, instanced = 0, instances = 0;
    const materials = new Set();
    scene.traverse((o) => {
      if (!o.isMesh && !o.isPoints && !o.isLine) return;
      meshes++;
      if (o.visible) visible++;
      if (o.isInstancedMesh) { instanced++; instances += o.count; }
      (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m && materials.add(m));
    });
    let shaderMaterials = 0;
    materials.forEach((m) => { if (m.isShaderMaterial) shaderMaterials++; });
    return {
      frames: f.length, callsMedian: med('calls'), trianglesMedian: med('tris'), cpuRenderMsMedian: +med('cpu').toFixed(2),
      programs: renderer.info.programs?.length, meshes, visible, instancedMeshes: instanced, instances,
      materials: materials.size, shaderMaterials,
    };
  });
  console.log(name, JSON.stringify(stats));
}
await browser.close();
server.close();
