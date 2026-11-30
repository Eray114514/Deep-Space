// Regenerate src/webgpu/world/dfg-lut.js from the DFG LUT inside the vendored
// three.module.js (not exported by three). Run after upgrading three; with
// --check it only verifies the two still agree.
//   node tools/webgpu-world/dfg-lut-gen.js [--check]
import { readFile, writeFile } from 'node:fs/promises';

const src = await readFile('vendor/three.module.js', 'utf8');
const match = src.match(/const DATA = new Uint16Array\( \[([\s\S]*?)\] \);/);
if (!match) throw new Error('DFG DATA not found in vendor/three.module.js');
const values = match[1].match(/0x[0-9a-f]{4}/g);
if (values.length !== 512) throw new Error(`expected 512 halves, got ${values.length}`);
const rows = [];
for (let i = 0; i < 512; i += 32) rows.push(`  ${values.slice(i, i + 32).join(', ')},`);
const out = `// three r185's precomputed DFG LUT (vendor/three.module.js getDFGLUT: 16x16,
// RG half floats, linear, clamp), which WebGL materials sample as \`dfgLUT\`.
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
  console.log('dfg-lut: in sync with vendor/three.module.js');
} else {
  await writeFile(path, out);
  console.log(`dfg-lut: wrote ${path}`);
}
