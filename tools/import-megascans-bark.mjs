// Convert the bark scans of src/vegetation/bark-catalog.js into the bundles the
// tree field loads: Megascans surfaces, downloaded from Fab into
// assets-src/megascans/bark/, and the CC0 ones of Poly Haven, whose maps are
// fetched into assets-src/polyhaven/bark/.
//
//   node tools/import-megascans-bark.mjs            every bark in the catalogue
//   node tools/import-megascans-bark.mjs <id> ...   only these
//
// Megascans go to assets/fab/bark/, which is not in the repository: they may not
// be redistributed on their own. CC0 scans go to assets/surfaces/bark/, which is
// (sources in SOURCES.md there). Each bark is one bundle in the game's own packing ('DSB1', three byte lengths, then albedo, normal + roughness and
// height + occlusion as WebP, BARK_SIZE square whatever the scan's own shape),
// listed in manifest.json there with its mean colour.
// tools/publish-megascans.mjs uploads assets/fab/ to the asset site.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { BARKS, BARK_SIZE } from '../src/vegetation/bark-catalog.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wanted = process.argv.slice(2);
const size = BARK_SIZE;

const linear = (v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };

// The five maps of a Poly Haven scan, one texel of the bundle to a texel of theirs.
async function fetchOpen(id, source) {
  await mkdir(source, { recursive: true });
  for (const map of ['diff', 'nor_gl', 'rough', 'ao', 'disp']) {
    const name = `${id}_${map}_1k.jpg`, response = await fetch(`https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/${id}/${name}`);
    if (!response.ok) throw new Error(`${name}: ${response.status}`);
    await writeFile(path.join(source, name), Buffer.from(await response.arrayBuffer()));
  }
}

async function convert(bark, { source, out, manifest }) {
  const files = await readdir(source);
  const find = (suffix) => files.find((name) => new RegExp(`_${suffix}(_1k)?\\.(jpg|png)$`, 'i').test(name));
  const map = (...suffixes) => {
    const file = suffixes.map(find).find(Boolean);
    if (!file) throw new Error(`${source}: no *_${suffixes[0]} map`);
    return path.join(source, file);
  };
  const raw = (file, w, h, grey) => sharp(file).resize(w, h, { kernel: 'lanczos3', fit: 'fill' })
    .toColourspace(grey ? 'b-w' : 'srgb').removeAlpha().raw().toBuffer();

  // The game wants OpenGL normals (green = up the image). Which way this map's
  // green points is read off its height map rather than assumed.
  const probe = 256;
  const [n, h] = await Promise.all([raw(map('Normal', 'nor_gl'), probe, probe, false), raw(map('Displacement', 'Bump', 'disp'), probe, probe, true)]);
  let agree = 0;
  for (let y = 1; y < probe - 1; y++) for (let x = 0; x < probe; x++) {
    agree += (n[(y * probe + x) * 3 + 1] - 127.5) * (h[(y + 1) * probe + x] - h[(y - 1) * probe + x]);
  }
  const flipGreen = agree < 0;

  const [colour, normal, rough, height, occlusion] = await Promise.all([
    raw(map('BaseColor', 'diff'), size, size, false), raw(map('Normal', 'nor_gl'), size, size, false), raw(map('Roughness', 'rough'), size, size, true),
    // a scan without a height map has its bump; one without occlusion, its cavity
    raw(map('Displacement', 'Bump', 'disp'), size, size, true), raw(map('AO', 'Cavity'), size, size, true)]);
  const mean = [0, 0, 0];
  for (let i = 0; i < size * size; i++) for (let k = 0; k < 3; k++) mean[k] += linear(colour[i * 3 + k]);
  const detail = Buffer.alloc(size * size * 3), relief = Buffer.alloc(size * size * 3);
  let lo = 255, hi = 0;
  for (const value of height) { lo = Math.min(lo, value); hi = Math.max(hi, value); }
  for (let i = 0; i < size * size; i++) {
    detail[i * 3] = normal[i * 3];
    detail[i * 3 + 1] = flipGreen ? 255 - normal[i * 3 + 1] : normal[i * 3 + 1];
    detail[i * 3 + 2] = rough[i];
    relief[i * 3] = Math.round((height[i] - lo) * 255 / Math.max(1, hi - lo));
    relief[i * 3 + 1] = occlusion[i];
  }
  const webp = (data, quality) => sharp(data, { raw: { width: size, height: size, channels: 3 } }).webp({ quality, effort: 6 }).toBuffer();
  const images = await Promise.all([webp(colour, 90), webp(detail, 92), webp(relief, 86)]);
  const head = Buffer.alloc(16);
  head.write('DSB1', 0, 'latin1');
  images.forEach((image, i) => head.writeUInt32LE(image.length, 4 + i * 4));
  const bundle = Buffer.concat([head, ...images]);
  // named by content, so a changed bark is never served from a stale cache
  const file = `${bark.id}.${createHash('sha1').update(bundle).digest('hex').slice(0, 8)}.bark`;
  for (const old of await readdir(out)) if (old.startsWith(`${bark.id}.`)) await rm(path.join(out, old));
  await writeFile(path.join(out, file), bundle);
  manifest.barks[bark.id] = { file, mean: mean.map((v) => +(v / (size * size)).toFixed(4)),
    source: bark.source, name: bark.name, url: bark.url, converted: new Date().toISOString().slice(0, 10) };
  console.log(`✓ ${bark.id.padEnd(8)} ← ${bark.source} (${flipGreen ? 'DirectX normal, green flipped' : 'OpenGL normal'}${find('Displacement') || find('disp') ? '' : ', height from bump'}${find('AO') ? '' : ', occlusion from cavity'}) ${(bundle.length / 1048576).toFixed(2)} MiB`);
}

for (const [cc0, from, to] of [[false, 'megascans', 'fab'], [true, 'polyhaven', 'surfaces']]) {
  const out = path.join(root, 'assets', to, 'bark'), manifestFile = path.join(out, 'manifest.json');
  const barks = BARKS.filter((bark) => !bark.grown && Boolean(bark.cc0) === cc0), chosen = barks.filter((bark) => !wanted.length || wanted.includes(bark.id));
  if (!chosen.length) continue;
  await mkdir(out, { recursive: true });
  const manifest = JSON.parse(await readFile(manifestFile, 'utf8').catch(() => '{"barks":{}}'));
  for (const bark of chosen) {
    const source = path.join(root, 'assets-src', from, 'bark', bark.source);
    if (cc0 && !existsSync(source)) await fetchOpen(bark.source, source);
    if (!existsSync(source)) { console.log(`- ${bark.id}: ${bark.source} is not downloaded`); continue; }
    await convert(bark, { source, out, manifest });
  }
  for (const id of Object.keys(manifest.barks)) if (!barks.some((bark) => bark.id === id)) delete manifest.barks[id];
  await writeFile(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
}
