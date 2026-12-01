// Gate for the shared WGSL lighting library: MeshStandardMaterial on WebGL vs
// its WGSL port through WgslWorldRenderer (tools/webgpu-world/standard-parity.*).
//   node tools/webgpu-world/standard-paritytest.js [--capture]
// --capture saves WebGL's compiled programs (translation sources) instead.
import { mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { startServer } from '../server.js';
import { launchWebGPUHardwareBrowser } from '../browser.js';
import { preprocessGLSL } from './glsl-preprocess.js';

const capture = process.argv.includes('--capture');
const out = 'test-results/webgpu-world';
await mkdir(`${out}/programs`, { recursive: true });
const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
if (!browser) { console.error('no system Chrome'); process.exit(2); }
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const problems = [];
page.on('pageerror', (e) => problems.push(String(e).split('\n')[0]));
page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(m.text().slice(0, 300)); });
page.on('response', (r) => { if (r.status() >= 400 && !r.url().endsWith('/favicon.ico')) problems.push(`HTTP ${r.status()} ${r.url()}`); });
await page.goto(`http://127.0.0.1:${port}/tools/webgpu-world/standard-parity.html${capture ? '?capture=1' : ''}`);
await page.waitForFunction('window.parityResult', null, { timeout: 60000 });
const result = await page.evaluate(() => window.parityResult);
try {
  if (result.error) throw new Error(result.error);
  if (capture) {
    for (const p of result.programs) {
      const base = `${out}/programs/standard-${p.id}`;
      await writeFile(`${base}.vert`, p.vertex);
      await writeFile(`${base}.frag`, p.fragment);
      await writeFile(`${base}.active.vert`, preprocessGLSL(p.vertex));
      await writeFile(`${base}.active.frag`, preprocessGLSL(p.fragment));
      console.log(`#${p.id} ${p.name}: ${p.cacheKey.slice(0, 120)}`);
    }
  } else {
    for (const [k, v] of Object.entries(result.images)) await writeFile(`${out}/standard-${k}.png`, Buffer.from(v.split(',')[1], 'base64'));
    console.log('WebGL:', result.glRenderer, '| world', JSON.stringify(result.world));
    console.table(result.stats);
    console.log('Material bytes:', result.uniformWrites);
    console.log('Textures:', JSON.stringify(result.textures));
    console.log('Vertex inputs:', JSON.stringify(result.vertexInputs));
    assert.equal(problems.length, 0, problems.join('\n'));
    for (const ch of result.stats) {
      assert.equal(ch.nonFinite, 0, `${ch.ch} non-finite`);
      assert.ok(ch.meanAbs < 1e-4 * Math.max(1, ch.range), `${ch.ch} meanAbs ${ch.meanAbs}`);
      assert.ok(ch.pct1e2 < 0.5, `${ch.ch} ${ch.pct1e2}% of pixels differ by more than 1e-2`);
    }
    console.log('standard-paritytest: PASS');
  }
} catch (error) {
  console.error(problems.slice(0, 10).join('\n'));
  console.error(String(error.message || error).slice(0, 2000));
  process.exitCode = 1;
}
await browser.close();
server.close();
