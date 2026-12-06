// Convert one Megascans surface (downloaded from Fab) into a ground scan that
// overrides a layer of src/terrain-scan-manifest.js on this machine.
//
//   node tools/import-megascans-scan.mjs <unzipped surface dir> <layer id> <fab url> [relief metres] [bump]
//   e.g. node tools/import-megascans-scan.mjs assets-src/megascans/wild_grass_pjwgw0 sparse_grass https://www.fab.com/listings/...
//
// Output goes to assets/fab/scan/, which is not in the repository: Megascans
// may not be redistributed on their own. Each layer is one bundle in the
// game's own packing ('DSG1', three byte lengths, then albedo, normal+roughness
// and height+occlusion as WebP), listed in manifest.json there.
// tools/publish-megascans.mjs uploads that directory to the asset site.
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile, rm } from 'node:fs/promises';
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
const hasHeight = files.some((name) => /_Displacement\.(jpg|png)$/i.test(name));

// Some surfaces come without a height map. Their normal map is the slope of
// one, and a tiling slope field integrates exactly in the frequency domain
// (Frankot & Chellappa 1988). Such maps are taken to be OpenGL, as every
// surface from Fab that could be checked against its height map has been.
function fft(re, im, invert) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = 2 * Math.PI / len * (invert ? 1 : -1), wr = Math.cos(angle), wi = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
        const next = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = next;
      }
    }
  }
  if (invert) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}
function fft2(re, im, edge, invert) {
  const lineRe = new Float64Array(edge), lineIm = new Float64Array(edge);
  for (let pass = 0; pass < 2; pass++) {
    for (let a = 0; a < edge; a++) {
      for (let b = 0; b < edge; b++) { const i = pass ? b * edge + a : a * edge + b; lineRe[b] = re[i]; lineIm[b] = im[i]; }
      fft(lineRe, lineIm, invert);
      for (let b = 0; b < edge; b++) { const i = pass ? b * edge + a : a * edge + b; re[i] = lineRe[b]; im[i] = lineIm[b]; }
    }
  }
}
async function heightFromNormal(file, edge) {
  const n = await raw(file, edge, false);
  const count = edge * edge;
  const pr = new Float64Array(count), pi = new Float64Array(count), qr = new Float64Array(count), qi = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const x = n[i * 3] / 127.5 - 1, y = n[i * 3 + 1] / 127.5 - 1, z = Math.max(0.2, n[i * 3 + 2] / 127.5 - 1);
    pr[i] = -x / z;        // height gained going right
    qr[i] = y / z;         // and going down the image
  }
  fft2(pr, pi, edge, false);
  fft2(qr, qi, edge, false);
  const zr = new Float64Array(count), zi = new Float64Array(count);
  for (let v = 0; v < edge; v++) {
    for (let u = 0; u < edge; u++) {
      const i = v * edge + u;
      const fu = (u < edge / 2 ? u : u - edge) * 2 * Math.PI / edge, fv = (v < edge / 2 ? v : v - edge) * 2 * Math.PI / edge;
      const d = fu * fu + fv * fv;
      if (!d) continue;
      // Z = -j (u P + v Q) / (u² + v²)
      zr[i] = (fu * pi[i] + fv * qi[i]) / d;
      zi[i] = -(fu * pr[i] + fv * qr[i]) / d;
    }
  }
  fft2(zr, zi, edge, true);
  // a scan's broad swell is beyond what a normal map records faithfully: keep
  // the middle 99.6 % of the heights so one stray pit does not flatten the rest
  const sorted = Float64Array.from(zr).sort();
  const lo = sorted[Math.floor(count * 0.002)], hi = sorted[Math.floor(count * 0.998)];
  const out = Buffer.alloc(count);
  for (let i = 0; i < count; i++) out[i] = Math.round(255 * Math.min(1, Math.max(0, (zr[i] - lo) / Math.max(hi - lo, 1e-9))));
  return out;
}

await mkdir(out, { recursive: true });
const colorImage = await sharp(map('BaseColor')).resize(size, size, { kernel: 'lanczos3' }).webp({ quality: 90, effort: 6 })
  .toBuffer();

// The game wants OpenGL normals (green = up the image). Which way this map's
// green points is read off the height map rather than assumed.
const probe = 256;
const [n, h] = hasHeight ? await Promise.all([raw(map('Normal'), probe, false), raw(map('Displacement'), probe, true)]) : [[], []];
let agree = 0;
for (let y = 1; hasHeight && y < probe - 1; y++) {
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
const detailImage = await sharp(packed, { raw: { width: size, height: size, channels: 3 } }).webp({ quality: 92, effort: 6 })
  .toBuffer();
let reliefImage = Buffer.alloc(0);

if (near) {
  const half = size / 2;
  const [height, occlusion] = await Promise.all([
    hasHeight ? raw(map('Displacement'), half, true) : heightFromNormal(map('Normal'), half), raw(map('AO'), half, true)]);
  let lo = 255, hi = 0;
  for (const value of height) { lo = Math.min(lo, value); hi = Math.max(hi, value); }
  const hao = Buffer.alloc(half * half * 3);
  for (let i = 0; i < half * half; i++) {
    hao[i * 3] = Math.round((height[i] - lo) * 255 / Math.max(1, hi - lo));
    hao[i * 3 + 1] = occlusion[i];
  }
  reliefImage = await sharp(hao, { raw: { width: half, height: half, channels: 3 } }).webp({ quality: 86, effort: 6 })
    .toBuffer();
}

const head = Buffer.alloc(16);
head.write('DSG1', 0, 'latin1');
[colorImage, detailImage, reliefImage].forEach((image, i) => head.writeUInt32LE(image.length, 4 + i * 4));
const bundle = Buffer.concat([head, colorImage, detailImage, reliefImage]);
// named by content, so a changed layer is never served from a stale cache
const file = `${layer}.${createHash('sha1').update(bundle).digest('hex').slice(0, 8)}.scan`;
for (const old of await readdir(out)) {
  if (old.startsWith(`${layer}.`) || old.startsWith(`${layer}_`)) await rm(path.join(out, old));
}
await writeFile(path.join(out, file), bundle);

const manifestFile = path.join(out, 'manifest.json');
const manifest = JSON.parse(await readFile(manifestFile, 'utf8').catch(() => '{"layers":{}}'));
// The surface's own json says how much ground it covers: lay it at that size
// (as a whole number of repeats of the base tile), not stretched.
const about = files.find((name) => /\.json$/i.test(name));
const metres = about ? Number(/"physicalSize":\s*"([\d.]+)x/.exec(await readFile(path.join(source, about), 'utf8'))?.[1]) : NaN;
const entry = { file, source: path.basename(source), url, converted: new Date().toISOString().slice(0, 10) };
if (near && metres > 0) entry.tile = Math.max(1, Math.round(NEAR_TILE / metres));
if (near && Number(reliefArg) > 0) entry.relief = Number(reliefArg);
if (near && Number(bumpArg) > 0) entry.bump = Number(bumpArg);
manifest.layers[layer] = entry;
await writeFile(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
console.log(`✓ ${layer} ← ${path.basename(source)} (${flipGreen ? 'DirectX normal, green flipped' : 'OpenGL normal'}${hasHeight ? '' : ', height integrated from the normal map'})`);
