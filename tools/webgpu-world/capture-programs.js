// Translation sources for WGSL world materials: boot the WebGL game, bring a
// view on screen, and save the shader programs three.js actually compiled for
// the materials of interest, raw (includes expanded, define prefix applied)
// and preprocessed (active branches only).
//   node tools/webgpu-world/capture-programs.js <pattern> [view]
//   pattern: substring of the program cache key, e.g. terrain-layered
//   view: orbit | ground (default) | lowflight | ocean-sea | ocean-coast | ocean-orbit | ocean-tidal
import { mkdir, writeFile } from 'node:fs/promises';
import { startServer } from '../server.js';
import { launchHardwareBrowser, resolveSystemChromePath } from '../browser.js';
import { preprocessGLSL } from './glsl-preprocess.js';
import { oceanView } from './ocean-views.js';

const pattern = process.argv[2] || 'terrain-layered';
const view = process.argv[3] || 'ground';
const out = 'test-results/webgpu-world/programs';
await mkdir(out, { recursive: true });
const VIEWS = {
  orbit: `NMS.teleport(0, 0.13, { horizon: true, pitch: -0.27 })`,
  lowflight: `NMS.teleport(0, 0.0022, { horizon: true, pitch: -0.05 })`,
  ground: `NMS.land(0, 0, 'meadow')`,
};
const { server, port } = await startServer(0);
const browser = await launchHardwareBrowser({ executablePath: resolveSystemChromePath() });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await page.goto(`http://127.0.0.1:${port}/?renderer=webgl&nolock=1&nohero=1`);
await page.waitForFunction('window.NMS?.booted', null, { timeout: 120000 });
await page.evaluate(view.startsWith('ocean-') ? oceanView(view.slice(6)) : VIEWS[view]);
await page.waitForTimeout(8000);
const programs = await page.evaluate((pat) => {
  const { renderer } = NMS._internals;
  const gl = renderer.getContext();
  return renderer.info.programs
    .filter((p) => String(p.cacheKey).includes(pat))
    .map((p) => ({
      name: p.name, id: p.id, cacheKey: String(p.cacheKey).slice(0, 400), usedTimes: p.usedTimes,
      vertex: gl.getShaderSource(p.vertexShader), fragment: gl.getShaderSource(p.fragmentShader),
    }));
}, pattern);
console.log(`${programs.length} program(s) matching "${pattern}" in view ${view}`);
for (const p of programs) {
  const base = `${out}/${pattern}-${view}-${p.id}`;
  await writeFile(`${base}.vert`, p.vertex);
  await writeFile(`${base}.frag`, p.fragment);
  await writeFile(`${base}.active.vert`, preprocessGLSL(p.vertex));
  await writeFile(`${base}.active.frag`, preprocessGLSL(p.fragment));
  await writeFile(`${base}.json`, JSON.stringify({ name: p.name, id: p.id, usedTimes: p.usedTimes, cacheKey: p.cacheKey }, null, 2));
  const lines = (s) => s.split('\n').length;
  console.log(`  #${p.id} ${p.name} used ${p.usedTimes}x: vert ${lines(p.vertex)} -> ${lines(preprocessGLSL(p.vertex))} lines, frag ${lines(p.fragment)} -> ${lines(preprocessGLSL(p.fragment))} lines`);
}
await browser.close();
server.close();
