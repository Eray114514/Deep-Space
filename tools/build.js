import { existsSync } from 'node:fs';
import { cp, glob, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { bakeModels, bakePages } from './bake-virtual-geometry.js';
import { packStationColumns } from './pack-station-columns.js';
import {
  IMPORT_MAP_RE, THREE_VENDOR_FILES, collectModuleEdges, isRelativeSpecifier, replaceEdges, stripQuery, withVersion,
} from './three-module-edges.js';

const ROOT = dirname(fileURLToPath(new URL('../package.json', import.meta.url)));
const OUT = resolve(ROOT, 'dist');
if (relative(ROOT, OUT) !== 'dist') throw new Error(`Refusing to replace unexpected output path: ${OUT}`);

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

for (const file of ['index.html', 'style.css', 'LICENSE', 'THIRD_PARTY_NOTICES.md']) {
  await cp(join(ROOT, file), join(OUT, file));
}
// assets/fab holds locally converted Megascans. They are not in the repository
// and are not part of a build: how they may be distributed is not settled.
const localOnly = join(ROOT, 'assets', 'fab');
const devClusters = join(ROOT, 'assets', 'virtual-geometry');
for (const folder of ['src', 'vendor', 'assets', 'worlds']) {
  await cp(join(ROOT, folder), join(OUT, folder), { recursive: true,
    filter: source => !source.startsWith(localOnly) && source !== devClusters });
}
const geometryOut = new URL('assets/virtual-geometry/', pathToFileURL(join(OUT, 'index.html')));
const geometryContacts = await bakeModels(geometryOut);
await writeFile(join(OUT, 'src/geometry-catalog.js'),
  await bakePages(geometryOut, geometryContacts, new URL('../assets/virtual-geometry/', import.meta.url)));

// Pages accepts up to 25 MiB per file and sends models without compression,
// where gzip halves most of them. Split and pack the assets with a loader that
// understands the manifest. Fail here on a new unsupported oversize file.
const assetParts = {}, meshParts = {};
const assemblies = /^\/assets\/station\/(crown|orbital|commercial|residential|interchange|industrial|terminals|b01|kit|districts|hangar|hangar-store)\.glb$/;
// Small enough that a cut line loses little, and that the parts arrive side by side.
const partSize = 4 * 1024 * 1024;
for await (const name of glob('assets/**/*', { cwd: OUT })) {
  const file = join(OUT, name);
  const { size } = await stat(file);
  const url = '/' + name.replaceAll('\\', '/');
  const large = size > 25 * 1024 * 1024;
  if (!/^\/assets\/((station\/[^/]+|zhenhai\/zhenhai-[^/]+)\.(glb|bin)|halcyon\/(halcyon\.glb|probe-[a-z]+\.hdr)|explorer\/explorer\.glb|rover\/[^/]+\.glb|virtual-geometry\/[a-f0-9]{32}\.glb)$/.test(url)) {
    if (large) throw new Error('No split asset loader for ' + url);
    continue;
  }
  const data = await readFile(file);
  const parts = assetParts[url] = [];
  for (let offset = 0; offset < size; offset += partSize) {
    const raw = data.subarray(offset, offset + partSize);
    const packed = gzipSync(raw, { level: 9 });
    const gzip = packed.length < raw.length * .92;
    const part = gzip ? packed : raw;
    const digest = createHash('sha256').update(part).digest('hex').slice(0, 16);
    const suffix = '.' + digest + '.bin';
    await writeFile(file + suffix, part);
    parts.push({ url: url + suffix, offset, size: raw.length, sent: part.length, ...(gzip && { gzip }) });
  }
  // Keep the ordinary parts for browsers without workers and interrupted
  // upgrades. A fast path must be smaller and obey the same retry boundary.
  if (assemblies.test(url)) {
    const packet = await packStationColumns(data);
    if (packet && packet.length < parts.reduce((n, p) => n + p.sent, 0)) {
      const blocks = meshParts[url] = [];
      for (let offset = 0; offset < packet.length; offset += partSize) {
        const part = packet.subarray(offset, offset + partSize);
        const suffix = '.' + createHash('sha256').update(part).digest('hex').slice(0, 16) + '.mesh';
        await writeFile(file + suffix, part);
        blocks.push({ url: url + suffix, offset, size: part.length, sent: part.length });
      }
    }
  }
  await rm(file);
}
await writeFile(join(OUT, 'src/station/mesh-parts.js'), `export const meshParts = ${JSON.stringify(meshParts)};\n`);
await writeFile(join(OUT, 'src/asset-parts.js'), `export const assetParts = ${JSON.stringify(assetParts)};\n`);

const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
// Every module URL carries this key, and browsers keep a module for hours by
// its URL. The release number alone is not enough: a push that forgets to
// raise it would leave players running yesterday's modules, or a mix of both.
// So the key also names the commit being built.
function commitKey() {
  const fromHost = process.env.CF_PAGES_COMMIT_SHA || process.env.VERCEL_GIT_COMMIT_SHA;
  if (fromHost) return fromHost.slice(0, 8);
  try {
    return execFileSync('git', ['rev-parse', '--short=8', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    return Date.now().toString(36);
  }
}
const BUILD_VERSION = `${pkg.version}-${commitKey()}`;

// Keep vendor/ and node_modules/three locked to the same revision so vendored
// addons and bundles never mix releases.
const THREE_BARE_ENTRIES = [
  ['three', './vendor/three.module.js'],
  ['three/webgpu', './vendor/three.webgpu.js'],
  ['three/tsl', './vendor/three.tsl.js'],
];
const threePkg = JSON.parse(await readFile(join(ROOT, 'node_modules', 'three', 'package.json'), 'utf8'));
const expectedThreeRevision = threePkg.version.split('.')[1];
for (const name of THREE_VENDOR_FILES) {
  if (!existsSync(join(OUT, 'vendor', name))) {
    throw new Error(`Build failed: missing vendored Three bundle vendor/${name}.`);
  }
}
const coreSource = await readFile(join(OUT, 'vendor', 'three.core.js'), 'utf8');
const revisionMatch = coreSource.match(/const REVISION = '([^']+)';/);
if (revisionMatch?.[1] !== expectedThreeRevision) {
  throw new Error(
    `Build failed: vendor/three.core.js revision (${revisionMatch?.[1] ?? 'missing'}) does not match three@${threePkg.version}.`,
  );
}

// Cloudflare Pages / browsers cache JS modules by URL. When we fix a file
// such as sysview.js, unchanged parent importers keep serving the cached
// module unless the request URL changes. Append the release version to every
// relative module URL (import/export, import(), import.meta.resolve and, under
// src/, module worker entries) so each deployment invalidates the full graph.
// Returns the edges of the original text so callers can walk the graph from
// the same single parse.
function versionModule(text, file, { workers = false } = {}) {
  const edges = collectModuleEdges(text);
  const rewrites = (edge) => isRelativeSpecifier(edge.value) && (edge.kind !== 'worker' || workers);
  const edits = [];
  for (const edge of edges) {
    if (!rewrites(edge)) continue;
    if (edge.kind === 'worker') {
      const target = resolve(dirname(file), stripQuery(edge.value));
      if (!target.startsWith(OUT + sep) || !existsSync(target)) {
        throw new Error(`Build failed: ${relative(OUT, file)} starts a missing module worker (${edge.value}).`);
      }
    }
    edits.push({ ...edge, value: withVersion(edge.value, BUILD_VERSION) });
  }
  if (!edits.length) return { text, edges };
  const updated = replaceEdges(text, edits);
  let after;
  try {
    after = collectModuleEdges(updated).filter(rewrites);
  } catch (err) {
    throw new Error(`Build failed: rewritten module has invalid syntax (${relative(OUT, file)}): ${err.message}`);
  }
  const stale = after.find(edge => new URL(edge.value, 'https://build.invalid/').searchParams.get('v') !== BUILD_VERSION);
  if (after.length !== edits.length || stale) {
    throw new Error(`Build failed: ${relative(OUT, file)} kept an unversioned module URL (${stale?.value ?? 'edge count changed'}).`);
  }
  return { text: updated, edges };
}

// These are the public addon entry points imported by runtime source. Runtime
// code is also scanned so newly added three/addons/* imports are never missed.
// Exact import-map entries let the built site version every copied addon URL
// as well as its transitive relative imports. A prefix mapping cannot safely
// carry a query string because import-map prefix substitution must keep the
// trailing slash.
const ADDON_ENTRIES = [
  'utils/BufferGeometryUtils.js',
  'postprocessing/SMAAPass.js',
  'controls/OrbitControls.js',
  'geometries/RoundedBoxGeometry.js',
  'loaders/GLTFLoader.js',
  'loaders/HDRLoader.js',
  'loaders/KTX2Loader.js',
  'libs/meshopt_decoder.module.js',
];
const ADDON_PREFIX = 'three/addons/';
const isModuleUrl = ({ kind }) => kind !== 'worker';

// One pass over the shipped src/ and vendor/: version relative URLs in place
// and collect every three/addons/* entry the runtime can reach.
const runtimeAddons = new Set(ADDON_ENTRIES);
const shippedEdges = new Map();
for (const [dir, workers] of [['src', true], ['vendor', false]]) {
  for await (const name of glob('**/*.js', { cwd: join(OUT, dir) })) {
    const file = join(OUT, dir, name);
    const original = await readFile(file, 'utf8');
    const { text, edges } = versionModule(original, file, { workers });
    if (text !== original) await writeFile(file, text, 'utf8');
    shippedEdges.set(file, edges);
    for (const { value } of edges.filter(isModuleUrl)) {
      if (value.startsWith(ADDON_PREFIX)) runtimeAddons.add(stripQuery(value.slice(ADDON_PREFIX.length)));
    }
  }
}

// Copying the entire jsm tree drags in ~14 MB of unused decoders (rhino3dm, draco,
// ammo, basis, lottie, ...). Instead, expand runtime and explicit addon entries
// into the full AST transitive closure of relative and three/addons/* imports so
// runtime-only dependencies such as GLTFLoader -> SkeletonUtils are never left
// behind. We place the addons under `vendor/` instead of `node_modules/` so
// static hosts that honour .gitignore (Cloudflare Pages, etc.) still upload them.
const JSM_SRC = join(ROOT, 'node_modules', 'three', 'examples', 'jsm');
const JSM_DST = join(OUT, 'vendor', 'three-addons');
const ALLOWED_ADDON_BARE = new Set(['three', 'three/webgpu', 'three/tsl']);

function resolveAddon(rel, importedBy) {
  const resolved = resolve(dirname(join(JSM_SRC, importedBy)), stripQuery(rel));
  if (!resolved.startsWith(JSM_SRC + sep)) return null;
  return relative(JSM_SRC, resolved).replace(/\\/g, '/');
}

const addonsNeeded = new Set(runtimeAddons);
const addonQueue = [...runtimeAddons];
while (addonQueue.length) {
  const current = addonQueue.pop();
  const source = join(JSM_SRC, current);
  if (!existsSync(source)) {
    throw new Error(`Build failed: missing Three addon source node_modules/three/examples/jsm/${current}.`);
  }
  const target = join(JSM_DST, current);
  const { text, edges } = versionModule(await readFile(source, 'utf8'), target);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, text, 'utf8');
  shippedEdges.set(target, edges);
  for (const { value } of edges.filter(isModuleUrl)) {
    let dep = null;
    if (isRelativeSpecifier(value)) {
      dep = resolveAddon(value, current);
      if (!dep) throw new Error(`Build failed: addon ${current} imports path outside jsm (${value}).`);
    } else if (value.startsWith(ADDON_PREFIX)) {
      dep = stripQuery(value.slice(ADDON_PREFIX.length));
    } else if (!ALLOWED_ADDON_BARE.has(value)) {
      throw new Error(`Build failed: addon ${current} imports unmapped bare specifier "${value}".`);
    }
    if (dep && !addonsNeeded.has(dep)) {
      addonsNeeded.add(dep);
      addonQueue.push(dep);
    }
  }
}
const sortedAddons = [...addonsNeeded].sort();

// The source import map points into node_modules for local dev. The built
// output vendors the needed addons under vendor/three-addons/ so static hosts
// that honour .gitignore still upload them. Version every exact Three entry,
// every vendored Three bundle URL, and every copied addon (direct + transitive)
// with relative ./vendor/... URLs so subpath deployments and direct/addon/TSL/
// WebGPU/WebGL imports all resolve to one versioned module identity.
const indexHtmlPath = join(OUT, 'index.html');
let indexHtml = await readFile(indexHtmlPath, 'utf8');
const importMapMatch = indexHtml.match(IMPORT_MAP_RE);
if (!importMapMatch) throw new Error('Build failed: index.html import map is missing.');
const importMap = JSON.parse(importMapMatch[1]);
const imports = importMap.imports || (importMap.imports = {});
for (const [specifier, target] of THREE_BARE_ENTRIES) {
  imports[specifier] = `${target}?v=${BUILD_VERSION}`;
}
for (const name of THREE_VENDOR_FILES) {
  imports[`./vendor/${name}`] = `./vendor/${name}?v=${BUILD_VERSION}`;
}
for (const rel of sortedAddons) {
  imports[`${ADDON_PREFIX}${rel}`] = `./vendor/three-addons/${rel}?v=${BUILD_VERSION}`;
}
imports[ADDON_PREFIX] = './vendor/three-addons/';
// What every script has to be, to the byte. For some minutes after a release a
// few of the host's servers still answer with the file before it, under the new
// address, and a browser keeps that for hours: two releases in one game, with
// two copies of what they share. With this it refuses such a file, and the
// loading card fetches the right one.
importMap.integrity = {};
for (const file of [...shippedEdges.keys()].sort()) {
  const sum = createHash('sha256').update(await readFile(file)).digest('base64');
  importMap.integrity[`./${relative(OUT, file).replaceAll('\\', '/')}?v=${BUILD_VERSION}`] = `sha256-${sum}`;
}
const formattedImportMap = JSON.stringify(importMap, null, 2)
  .split('\n')
  .map((line) => `    ${line}`)
  .join('\n');
// The loading card asks for all of these at once and counts them in.
const openingModules = new Set(['src/i18n/boot.js', 'src/main.js']);
// So it does for the scripts of the threads, a few small files: one that is lost while the ground is being made
// leaves the player before land that hardly ever comes.
for (const [file, edges] of shippedEdges) {
  if (!file.startsWith(join(OUT, 'src') + sep)) continue;
  for (const { kind, value } of edges) if (kind === 'worker') openingModules.add(relative(OUT, resolve(dirname(file), stripQuery(value))).replaceAll('\\', '/'));
}
for (const name of openingModules) {
  const file = join(OUT, name), edges = shippedEdges.get(file);
  if (!edges) throw new Error(`Build failed: ${name} is imported at the start but was not built.`);
  for (const { kind, value } of edges) {
    // (what is imported a moment later is asked for with the rest: everybody needs it, and here a wrong copy is noticed)
    if (kind === 'worker' || !isRelativeSpecifier(value) && !imports[value] && !value.startsWith(ADDON_PREFIX)) continue;
    const target = isRelativeSpecifier(value)
      ? relative(OUT, resolve(dirname(file), stripQuery(value)))
      : stripQuery(imports[value] ?? imports[ADDON_PREFIX] + value.slice(ADDON_PREFIX.length)).slice(2);
    openingModules.add(target.replaceAll('\\', '/'));
  }
}
// The port decoders are tiny. If first requested behind the mesh files
// they can miss the worker deadline and force a second, full download.
// These are optional hints, outside the loading card's required module set.
const decoders = ['geometry-page-worker', 'station/mesh-worker', 'station/mesh-columns']
  .map(name => `./src/${name}.js?v=${BUILD_VERSION}`)
  .map(url => `<link rel="modulepreload" integrity="${importMap.integrity[url]}" href="${url}">`)
  .join('\n  ');
indexHtml = indexHtml.replace(
  importMapMatch[0],
  `<script type="importmap">\n${formattedImportMap}\n  </script>\n  ${decoders}`,
);
const moduleSlot = 'const modules = [];';
if (indexHtml.split(moduleSlot).length !== 2) throw new Error('Build failed: the loading card has no place for the list of modules.');
indexHtml = indexHtml.replace(moduleSlot,
  () => `const modules = ${JSON.stringify([...openingModules])}.map(name => name + "?v=${BUILD_VERSION}");`);
// the entry module and the style sheets are named in index.html with the release number
indexHtml = indexHtml.replaceAll(`?v=${pkg.version}"`, `?v=${BUILD_VERSION}"`);
if (!indexHtml.includes(`src/main.js?v=${BUILD_VERSION}"`)) throw new Error('Build failed: the entry module is not versioned in index.html.');
await writeFile(indexHtmlPath, indexHtml, 'utf8');

// Side-effect imports install material ports into the current registry.
// A stale installer would silently populate a different module instance,
// so keep the installer and both registry imports on one release.
for (const [file, dependency] of [
  ['index.js', './materials/index.js'],
  ['index.js', '../registry.js'],
  ['materials/index.js', '../../registry.js'],
]) {
  const edges = collectModuleEdges(await readFile(join(OUT, 'src/webgpu/world', file), 'utf8'));
  if (!edges.some(edge => edge.kind === 'static' && edge.value === `${dependency}?v=${BUILD_VERSION}`)) {
    throw new Error(`Build failed: WebGPU world/${file} must import ${dependency} at ${BUILD_VERSION}`);
  }
}

// Without this page the host answers a missing file with index.html and 200.
await writeFile(join(OUT, '404.html'), '<!doctype html><meta charset="utf-8"><title>404</title><p>404 · <a href="/">Deep Space</a></p>\n');
await writeFile(join(OUT, 'build.json'), `${JSON.stringify({ version: BUILD_VERSION }, null, 2)}\n`);
// Verify the actual output, including workers, nested deployments and class identity.
await import('./three-importtest.js');
console.log(`Built static game ${BUILD_VERSION} → ${OUT} (${sortedAddons.length} addon files)`);
