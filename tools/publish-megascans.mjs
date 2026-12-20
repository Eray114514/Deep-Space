// Upload the converted Megascans layers (assets/fab/scan/, written by
// tools/import-megascans-scan.mjs), rocks (assets/fab/rock/, written by
// tools/import-megascans-rock.mjs) and every other directory of assets/fab/
// that has a manifest.json (bark, plants) to the asset site the published game
// reads them from: a Cloudflare Pages project fed by direct upload, separate from the
// game's own site so that nothing of Megascans enters this repository.
//
//   node tools/publish-megascans.mjs            upload
//   node tools/publish-megascans.mjs --dry      stage only, print what would go
//
// Needs `wrangler login` once. The address the game uses is
// SCAN_OVERRIDES_PUBLISHED in src/terrain-scan-manifest.js and ROCKS_PUBLISHED
// in src/rock-catalog.js.
import { execSync } from 'node:child_process';
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PROJECT = 'deep-space-assets';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'assets', 'fab', 'scan');
const stage = path.join(root, 'assets-src', '_publish');     // assets-src is not in the repository

const manifest = JSON.parse(await readFile(path.join(source, 'manifest.json'), 'utf8'));
await rm(stage, { recursive: true, force: true });
await mkdir(path.join(stage, 'scan'), { recursive: true });
// only what the manifest names: stray files in the directory stay on this machine
const published = { layers: {} };
let bytes = 0;
for (const [layer, entry] of Object.entries(manifest.layers)) {
  await cp(path.join(source, entry.file), path.join(stage, 'scan', entry.file));
  bytes += (await stat(path.join(source, entry.file))).size;
  published.layers[layer] = { file: entry.file, tile: entry.tile, relief: entry.relief, bump: entry.bump };
}
await writeFile(path.join(stage, 'scan', 'manifest.json'), JSON.stringify(published) + '\n');
// rocks, the same way
const rockSource = path.join(root, 'assets', 'fab', 'rock');
const rocks = JSON.parse(await readFile(path.join(rockSource, 'manifest.json'), 'utf8').catch(() => '{"rocks":{}}'));
await mkdir(path.join(stage, 'rock'), { recursive: true });
const publishedRocks = { rocks: {} };
for (const [id, entry] of Object.entries(rocks.rocks)) {
  await cp(path.join(rockSource, entry.file), path.join(stage, 'rock', entry.file));
  bytes += (await stat(path.join(rockSource, entry.file))).size;
  const { file, role, size, mean } = entry;
  if (![size, mean].every(v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite))) {
    throw new Error('Missing rock placement metadata for ' + id);
  }
  publishedRocks.rocks[id] = { file, role, size, mean };
}
await writeFile(path.join(stage, 'rock', 'manifest.json'), JSON.stringify(publishedRocks) + '\n');
// Every other kind of asset: a directory whose manifest.json holds one table of
// entries, each naming its bundle in `file` (and any others in `files`). What
// says where a scan came from stays on this machine.
const PRIVATE = new Set(['source', 'name', 'url', 'converted']);
const others = [];
for (const dir of (await readdir(path.join(root, 'assets', 'fab'), { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name)) {
  if (dir === 'scan' || dir === 'rock') continue;
  const from = path.join(root, 'assets', 'fab', dir);
  const listed = JSON.parse(await readFile(path.join(from, 'manifest.json'), 'utf8').catch(() => 'null'));
  if (!listed) continue;
  await mkdir(path.join(stage, dir), { recursive: true });
  const extensions = new Set();
  let count = 0;
  const strip = (value) => {
    if (Array.isArray(value)) return value.map(strip);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).filter(([key]) => !PRIVATE.has(key)).map(([key, inner]) => [key, strip(inner)]));
  };
  const collect = async (value) => {
    if (!value || typeof value !== 'object') return;
    for (const name of [value.file, ...(Array.isArray(value.files) ? value.files : [])]) {
      if (typeof name !== 'string') continue;
      await cp(path.join(from, name), path.join(stage, dir, name));
      bytes += (await stat(path.join(from, name))).size;
      extensions.add(path.extname(name).slice(1));
      count++;
    }
    for (const inner of Object.values(value)) await collect(inner);
  };
  await collect(listed);
  await writeFile(path.join(stage, dir, 'manifest.json'), JSON.stringify(strip(listed)) + '\n');
  others.push({ dir, count, extensions: [...extensions] });
}
// The game is on another origin and reads these with fetch. Bundles are named
// by content and never change; the manifest is always revalidated.
await writeFile(path.join(stage, '_headers'), `/*
  Access-Control-Allow-Origin: *
  X-Robots-Tag: noindex
/scan/*.scan
  Cache-Control: public, max-age=31536000, immutable
/scan/manifest.json
  Cache-Control: no-cache
/rock/*.glb
  Cache-Control: public, max-age=31536000, immutable
/rock/manifest.json
  Cache-Control: no-cache
${others.map(({ dir, extensions }) => `${extensions.map((ext) => `/${dir}/*.${ext}
  Cache-Control: public, max-age=31536000, immutable
`).join('')}/${dir}/manifest.json
  Cache-Control: no-cache
`).join('')}`);
await writeFile(path.join(stage, 'index.html'), '<!doctype html><title>assets</title>\n');
console.log(`${(await readdir(path.join(stage, 'scan'))).length - 1} layers, ${Object.keys(publishedRocks.rocks).length} rocks, ${others.map(({ dir, count }) => `${count} ${dir}, `).join('')}${(bytes / 1048576).toFixed(1)} MiB staged in ${path.relative(root, stage)}`);

if (!process.argv.includes('--dry')) {
  execSync(`npx wrangler pages deploy "${stage}" --project-name ${PROJECT} --branch main --commit-dirty=true`,
    { stdio: 'inherit' });
}
