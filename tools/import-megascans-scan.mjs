// Convert one Megascans surface (downloaded from Fab) into a ground scan that
// overrides a layer of src/terrain-scan-manifest.js on this machine.
//
//   node tools/import-megascans-scan.mjs <unzipped surface dir> <layer id> <fab url> [relief metres] [bump]
//   e.g. node tools/import-megascans-scan.mjs assets-src/megascans/wild_grass_pjwgw0 sparse_grass https://www.fab.com/listings/...
//
// Output goes to assets/fab/scan/, which is not in the repository: Megascans
// may not be redistributed on their own. The game uses a layer from there when
// assets/fab/scan/manifest.json exists, and the shipped CC0 scan otherwise.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { NEAR_SCANS, AERIAL_SCANS, NEAR_SIZE, AERIAL_SIZE, NEAR_TILE } from '../src/terrain-scan-manifest.js';

const [sourceArg, layer, url = '', reliefArg, bumpArg] = process.argv.slice(2);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const near = NEAR_SCANS.some((scan) => scan.id === layer);
if (!sourceArg || !(near || AERIAL_SCANS.some((scan) => scan.id === layer))) {
  throw new Error(`usage: import-megascans-scan.mjs <dir> <layer id> [fab url]; layers: ${[...NEAR_SCANS, ...AERIAL_SCANS].map((s) => s.id).join(', ')}`);
}
const source = path.resolve(root, sourceArg);
const out = path.join(root, 'assets', 'fab', 'scan');
const size = near ? NEAR_SIZE : AERIAL_SIZE;
const files = await readdir(source);
const map = (suffix) => {
  const file = files.find((name) => new RegExp(`_${suffix}\\.(jpg|png)$`, 'i').test(name));
  if (!file) throw new Error(`${source}: no *_${suffix} map`);
  return path.join(source, file);
};
const raw = (file, edge, grey) => sharp(file).resize(edge, edge, { kernel: 'lanczos3' })
  .toColourspace(grey ? 'b-w' : 'srgb').removeAlpha().raw().toBuffer();

await mkdir(out, { recursive: true });
await sharp(map('BaseColor')).resize(size, size, { kernel: 'lanczos3' }).webp({ quality: 90, effort: 6 })
  .toFile(path.join(out, `${layer}_color.webp`));

// The game wants OpenGL normals (green = up the image). Which way this map's
// green points is read off the height map rather than assumed.
const probe = 256;
const [n, h] = await Promise.all([raw(map('Normal'), probe, false), raw(map('Displacement'), probe, true)]);
let agree = 0;
for (let y = 1; y < probe - 1; y++) {
  for (let x = 0; x < probe; x++) {
    const downhill = h[(y + 1) * probe + x] - h[(y - 1) * probe + x];   // height gained going down the image
    agree += (n[(y * probe + x) * 3 + 1] - 127.5) * downhill;
  }
}
const flipGreen = agree < 0;

const [normal, rough] = await Promise.all([raw(map('Normal'), size, false), raw(map('Roughness'), size, true)]);
const packed = Buffer.alloc(size * size * 3);
for (let i = 0; i < size * size; i++) {
  packed[i * 3] = normal[i * 3];
  packed[i * 3 + 1] = flipGreen ? 255 - normal[i * 3 + 1] : normal[i * 3 + 1];
  packed[i * 3 + 2] = rough[i];
}
await sharp(packed, { raw: { width: size, height: size, channels: 3 } }).webp({ quality: 92, effort: 6 })
  .toFile(path.join(out, `${layer}_nrm.webp`));

if (near) {
  const half = size / 2;
  const [height, occlusion] = await Promise.all([raw(map('Displacement'), half, true), raw(map('AO'), half, true)]);
  let lo = 255, hi = 0;
  for (const value of height) { lo = Math.min(lo, value); hi = Math.max(hi, value); }
  const hao = Buffer.alloc(half * half * 3);
  for (let i = 0; i < half * half; i++) {
    hao[i * 3] = Math.round((height[i] - lo) * 255 / Math.max(1, hi - lo));
    hao[i * 3 + 1] = occlusion[i];
  }
  await sharp(hao, { raw: { width: half, height: half, channels: 3 } }).webp({ quality: 86, effort: 6 })
    .toFile(path.join(out, `${layer}_hao.webp`));
}

const manifestFile = path.join(out, 'manifest.json');
const manifest = JSON.parse(await readFile(manifestFile, 'utf8').catch(() => '{"layers":{}}'));
// The surface's own json says how much ground it covers: lay it at that size
// (as a whole number of repeats of the base tile), not stretched.
const about = files.find((name) => /\.json$/i.test(name));
const metres = about ? Number(/"physicalSize":\s*"([\d.]+)x/.exec(await readFile(path.join(source, about), 'utf8'))?.[1]) : NaN;
const entry = { source: path.basename(source), url, converted: new Date().toISOString().slice(0, 10) };
if (near && metres > 0) entry.tile = Math.max(1, Math.round(NEAR_TILE / metres));
if (near && Number(reliefArg) > 0) entry.relief = Number(reliefArg);
if (near && Number(bumpArg) > 0) entry.bump = Number(bumpArg);
manifest.layers[layer] = entry;
await writeFile(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
console.log(`✓ ${layer} ← ${path.basename(source)} (${flipGreen ? 'DirectX normal, green flipped' : 'OpenGL normal'})`);
