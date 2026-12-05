// Upload the converted Megascans layers (assets/fab/scan/, written by
// tools/import-megascans-scan.mjs) and rocks (assets/fab/rock/, written by
// tools/import-megascans-rock.mjs) to the asset site the published game reads
// them from: a Cloudflare Pages project fed by direct upload, separate from the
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
  publishedRocks.rocks[id] = { file: entry.file, role: entry.role };
}
await writeFile(path.join(stage, 'rock', 'manifest.json'), JSON.stringify(publishedRocks) + '\n');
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
`);
await writeFile(path.join(stage, 'index.html'), '<!doctype html><title>assets</title>\n');
console.log(`${(await readdir(path.join(stage, 'scan'))).length - 1} layers, ${Object.keys(publishedRocks.rocks).length} rocks, ${(bytes / 1048576).toFixed(1)} MiB staged in ${path.relative(root, stage)}`);

if (!process.argv.includes('--dry')) {
  execSync(`npx wrangler pages deploy "${stage}" --project-name ${PROJECT} --branch main --commit-dirty=true`,
    { stdio: 'inherit' });
}
