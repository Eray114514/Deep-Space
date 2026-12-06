// Download the ground scans named in src/terrain-scan-manifest.js (CC0, from
// Poly Haven, or ambientCG where the manifest says so) and convert them to
// what the game ships.
//
//   node tools/fetch-ground-scans.mjs [--force]
//
// Originals (2K JPEG) are kept in assets-src/polyhaven/ and assets-src/ambientcg/
// (gitignored). Shipped per scan, in assets/surfaces/scan/:
//   <id>_color.webp   albedo, sRGB
//   <id>_nrm.webp     R, G = tangent-space normal (OpenGL), B = roughness
//   <id>_hao.webp     R = height, G = ambient occlusion (near scans only, half size)
import { execFile } from 'node:child_process';
import { mkdir, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { NEAR_SCANS, AERIAL_SCANS, NEAR_SIZE, AERIAL_SIZE } from '../src/terrain-scan-manifest.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const originals = path.join(root, 'assets-src');
const shipped = path.join(root, 'assets', 'surfaces', 'scan');
const force = process.argv.includes('--force');
const headers = { 'User-Agent': 'texture-fetch/1.0' };
const exists = (file) => access(file).then(() => true, () => false);

async function download(url, file) {
  if (!force && await exists(file)) return file;
  const response = await fetch(url, { headers });
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, Buffer.from(await response.arrayBuffer()));
  return file;
}

// Each source gives the same thing: the map files, which channel of which file
// holds roughness and occlusion, and the row for SOURCES.md.
async function fromPolyHaven(scan, near) {
  const listing = await (await fetch(`https://api.polyhaven.com/files/${scan.id}`, { headers })).json();
  const info = await (await fetch(`https://api.polyhaven.com/info/${scan.id}`, { headers })).json();
  const get = (map, key) => {
    const url = listing[key]?.['2k']?.jpg?.url;
    if (!url) throw new Error(`${scan.id}: Poly Haven lists no 2K JPEG for ${key}`);
    return download(url, path.join(originals, 'polyhaven', `${scan.id}_${map}_2k.jpg`));
  };
  const arm = await get('arm', 'arm');
  const metres = info.dimensions ? (info.dimensions[0] / 1000).toFixed(1) : '?';
  return {
    color: await get('diff', 'Diffuse'),
    normal: await get('nor_gl', 'nor_gl'),
    roughness: [arm, 1],
    occlusion: [arm, 0],
    height: near ? await get('disp', 'Displacement') : null,
    metres,
    row: `| \`${scan.id}_*\` | [${info.name || scan.id}](https://polyhaven.com/a/${scan.id}) | ${Object.keys(info.authors || {}).join(', ') || 'Poly Haven'} | ${metres} m | ${scan.use} |`,
  };
}

async function fromAmbientCG(scan, near) {
  const asset = scan.ambientcg;
  const directory = path.join(originals, 'ambientcg', asset);
  const map = (name) => path.join(directory, `${asset}_2K-JPG_${name}.jpg`);
  if (force || !await exists(map('Color'))) {
    const archive = await download(`https://ambientcg.com/get?file=${asset}_2K-JPG.zip`, path.join(directory, `${asset}.zip`));
    await promisify(execFile)('tar', ['-xf', archive, '-C', directory]);   // bsdtar reads zip
  }
  return {
    color: map('Color'),
    normal: map('NormalGL'),
    roughness: [map('Roughness'), 0],
    occlusion: [map('AmbientOcclusion'), 0],
    height: near ? map('Displacement') : null,
    metres: '?',
    row: `| \`${scan.id}_*\` | [${asset}](https://ambientcg.com/view?id=${asset}) | ambientCG (Lennart Demes) | not stated | ${scan.use} |`,
  };
}

const raw = (file, size) => sharp(file).resize(size, size, { kernel: 'lanczos3' })
  .toColourspace('srgb').removeAlpha().raw().toBuffer();

async function convert(scan, size, near) {
  const maps = await (scan.ambientcg ? fromAmbientCG : fromPolyHaven)(scan, near);

  await sharp(maps.color).resize(size, size, { kernel: 'lanczos3' }).webp({ quality: 88, effort: 6 })
    .toFile(path.join(shipped, `${scan.id}_color.webp`));

  const normal = await raw(maps.normal, size), rough = await raw(maps.roughness[0], size);
  const packed = Buffer.alloc(size * size * 3);
  for (let i = 0; i < size * size; i++) {
    packed[i * 3] = normal[i * 3];
    packed[i * 3 + 1] = normal[i * 3 + 1];
    packed[i * 3 + 2] = rough[i * 3 + maps.roughness[1]];
  }
  await sharp(packed, { raw: { width: size, height: size, channels: 3 } }).webp({ quality: 92, effort: 6 })
    .toFile(path.join(shipped, `${scan.id}_nrm.webp`));

  if (near) {
    const half = size / 2;
    const height = await raw(maps.height, half), occlusion = await raw(maps.occlusion[0], half);
    // Stretch the height to the full range: `relief` in the manifest says how deep that is.
    let lo = 255, hi = 0;
    for (let i = 0; i < height.length; i += 3) { lo = Math.min(lo, height[i]); hi = Math.max(hi, height[i]); }
    const hao = Buffer.alloc(half * half * 3);
    for (let i = 0; i < half * half; i++) {
      hao[i * 3] = Math.round((height[i * 3] - lo) * 255 / Math.max(1, hi - lo));
      hao[i * 3 + 1] = occlusion[i * 3 + maps.occlusion[1]];
    }
    await sharp(hao, { raw: { width: half, height: half, channels: 3 } }).webp({ quality: 86, effort: 6 })
      .toFile(path.join(shipped, `${scan.id}_hao.webp`));
  }
  console.log(`✓ ${scan.id} (${maps.metres} m)`);
  return maps.row;
}

await mkdir(shipped, { recursive: true });
const rows = [];
// a layer with a `fallback` has no CC0 scan of its own: it is a Megascans surface, or the scan named
for (const scan of NEAR_SCANS) if (!scan.fallback) rows.push(await convert(scan, NEAR_SIZE, true));
for (const scan of AERIAL_SCANS) rows.push(await convert(scan, AERIAL_SIZE, false));
await writeFile(path.join(shipped, 'SOURCES.md'), `# Ground scan sources

All are CC0 assets from Poly Haven and ambientCG, downloaded as 2K JPEG and
converted by \`tools/fetch-ground-scans.mjs\` (resize to ${NEAR_SIZE} px, WebP). No
pixels were repainted. The list of scans and their order is
\`src/terrain-scan-manifest.js\`.

| Shipped prefix | Asset | Author | Real size | Use |
| --- | --- | --- | --- | --- |
${rows.join('\n')}

License: [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
`);
