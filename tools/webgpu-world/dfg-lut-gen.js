// Extract the unexported DFG table used by both Three renderers. Run after
// upgrading three; --check verifies the generated WGSL data without writing.
//   node tools/webgpu-world/dfg-lut-gen.js [--check]
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';

async function readLut(path) {
  const src = await readFile(path, 'utf8');
  // r188 ships independent copies for WebGL and TSL. A silent format or
  // filtering change needs a matching change to wgsl-mesh.js before use.
  const data = src.match(/const DATA = new Uint16Array\( \[([^\]]+)\] \);/)?.[1];
  const setup = src.match(/lut = new DataTexture\( DATA, 16, 16, RGFormat, HalfFloatType \);\s*lut.name = 'DFG_LUT';([^}]+)/)?.[1];
  assert(data && setup, `missing or incompatible RG16F DFG LUT in ${path}`);
  for (const [field, expected] of Object.entries({
    minFilter: 'LinearFilter', magFilter: 'LinearFilter',
    wrapS: 'ClampToEdgeWrapping', wrapT: 'ClampToEdgeWrapping', generateMipmaps: 'false',
  })) {
    assert(setup.includes(`lut.${field} = ${expected};`), `unexpected DFG ${field} in ${path}`);
  }
  const values = data.trim().replace(/,$/, '').split(/\s*,\s*/);
  assert.equal(values.length, 512, `expected 512 DFG halves in ${path}`);
  assert(values.every(v => /^0x[0-9a-f]{4}$/.test(v)), `invalid DFG halves in ${path}`);
  return values;
}

const values = await readLut('vendor/three.module.js');
assert.deepEqual(await readLut('vendor/three.nodes.js'), values, 'WebGL and TSL DFG tables differ');
const rows = [];
for (let i = 0; i < 512; i += 32) rows.push(`  ${values.slice(i, i + 32).join(', ')},`);
const out = `// Three's precomputed DFG LUT shared by WebGL and TSL (16x16 RG half floats,
// linear, clamp). Sample at (roughness, dotNV) for the scale and bias.
// three does not export it; tools/webgpu-world/dfg-lut-gen.js regenerates this
// file from the vendored source after a three upgrade.
export const DFG_LUT_SIZE = 16;
export const DFG_LUT_DATA = new Uint16Array([
${rows.join('\n')}
]);
`;
const path = 'src/webgpu/world/dfg-lut.js';
if (process.argv.includes('--check')) {
  const current = await readFile(path, 'utf8');
  if (current.replace(/\r\n/g, '\n') !== out) throw new Error(`${path} is stale: rerun without --check`);
  console.log('dfg-lut: WebGL, TSL and native WGSL tables match');
} else {
  await writeFile(path, out);
  console.log(`dfg-lut: wrote ${path}`);
}
