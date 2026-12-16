import { cp, glob, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse as parseJs } from 'acorn';
import { simple as walk } from 'acorn-walk';
import { bakeModels, bakePages } from './bake-virtual-geometry.js';

const ROOT = dirname(fileURLToPath(new URL('../package.json', import.meta.url)));
const OUT = resolve(ROOT, 'dist');
if (relative(ROOT, OUT) !== 'dist') throw new Error(`Refusing to replace unexpected output path: ${OUT}`);

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

for (const file of ['index.html', 'style.css']) {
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

// Pages accepts up to 25 MiB per file. Split only assets with a loader
// that understands the manifest. Fail here on a new unsupported oversize file.
const assetParts = {};
const partSize = 20 * 1024 * 1024;
for await (const name of glob('assets/**/*', { cwd: OUT })) {
  const file = join(OUT, name);
  const { size } = await stat(file);
  if (size <= 25 * 1024 * 1024) continue;
  const url = '/' + name.replaceAll('\\', '/');
  if (!/^\/assets\/(station\/[^/]+\.glb|halcyon\/halcyon\.glb|virtual-geometry\/[a-f0-9]{32}\.glb)$/.test(url)) {
    throw new Error('No split asset loader for ' + url);
  }
  const data = await readFile(file);
  const parts = assetParts[url] = [];
  for (let offset = 0; offset < size; offset += partSize) {
    const part = data.subarray(offset, offset + partSize);
    const digest = createHash('sha256').update(part).digest('hex').slice(0, 16);
    const suffix = '.' + digest + '.bin';
    await writeFile(file + suffix, part);
    parts.push({ url: url + suffix, offset, size: part.length });
  }
  await rm(file);
}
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

// These are the public addon entry points imported by runtime source. Exact
// import-map entries let the built site version those URLs as well as their
// transitive relative imports. A prefix mapping cannot safely carry a query
// string because import-map prefix substitution must keep the trailing slash.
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

// The source import map points into node_modules for local dev. The built
// output vendors the needed addons under vendor/three-addons/ so static hosts
// that honour .gitignore still upload them. Version every exact Three entry so
// direct imports and addon imports resolve to one module identity in production.
// The WebGPU build shares vendor/three.core.js with the WebGL build; loading it
// under two URLs (versioned and not) would split the class graph again.
const indexHtmlPath = join(OUT, 'index.html');
let indexHtml = await readFile(indexHtmlPath, 'utf8');
const importMapMatch = indexHtml.match(/<script type="importmap">\s*([\s\S]*?)\s*<\/script>/);
if (!importMapMatch) throw new Error('Build failed: index.html import map is missing.');
const importMap = JSON.parse(importMapMatch[1]);
const imports = importMap.imports || (importMap.imports = {});
for (const [specifier, target] of [
  ['three', './vendor/three.module.js'],
  ['three/webgpu', './vendor/three.webgpu.js'],
  ['three/tsl', './vendor/three.tsl.js'],
]) {
  imports[specifier] = `${target}?v=${BUILD_VERSION}`;
}
for (const entry of ADDON_ENTRIES) {
  imports[`three/addons/${entry}`] = `./vendor/three-addons/${entry}?v=${BUILD_VERSION}`;
}
imports['three/addons/'] = './vendor/three-addons/';
const formattedImportMap = JSON.stringify(importMap, null, 2)
  .split('\n')
  .map((line) => `    ${line}`)
  .join('\n');
indexHtml = indexHtml.replace(
  importMapMatch[0],
  `<script type="importmap">\n${formattedImportMap}\n  </script>`,
);
// the entry module and the style sheets are named in index.html with the release number
indexHtml = indexHtml.replaceAll(`?v=${pkg.version}"`, `?v=${BUILD_VERSION}"`);
if (!indexHtml.includes(`src/main.js?v=${BUILD_VERSION}"`)) throw new Error('Build failed: the entry module is not versioned in index.html.');
await writeFile(indexHtmlPath, indexHtml, 'utf8');

// Cloudflare Pages / browsers cache JS modules by URL. When we fix a file
// such as sysview.js, unchanged parent importers keep serving the cached
// module unless the request URL changes. Append the release version to every
// relative ES module import so each deployment invalidates the module graph.
function rewriteRelativeImports(text) {
  // Side-effect imports install material ports into the current registry.
  // A stale installer would silently populate a different module instance.
  const tree = parseJs(text, { ecmaVersion: 'latest', sourceType: 'module' });
  const edits = [];
  const collect = ({ source }) => {
    if (source?.type !== 'Literal' || typeof source.value !== 'string') return;
    const path = source.value;
    if (!path.startsWith('./') && !path.startsWith('../')) return;
    const url = new URL(path, 'https://build.invalid/');
    url.searchParams.set('v', BUILD_VERSION);
    edits.push({ ...source, replacement: JSON.stringify(path.split(/[?#]/)[0] + url.search + url.hash) });
  };
  walk(tree, {
    ImportDeclaration: collect,
    ExportNamedDeclaration: collect,
    ExportAllDeclaration: collect,
    ImportExpression: collect,
  });
  for (const { start, end, replacement } of edits.sort((a, b) => b.start - a.start)) {
    text = text.slice(0, start) + replacement + text.slice(end);
  }
  return text;
}

async function versionModuleImports(dir) {
  for await (const file of glob(join(dir, '**/*.js'))) {
    const original = await readFile(file, 'utf8');
    const updated = rewriteRelativeImports(original);
    if (updated !== original) {
      try {
        parseJs(updated, { ecmaVersion: 'latest', sourceType: 'module' });
      } catch (err) {
        throw new Error(`Build failed: rewritten module has invalid syntax (${relative(OUT, file)}): ${err.message}`);
      }
      await writeFile(file, updated, 'utf8');
    }
  }
}


// Copying the entire jsm tree drags in ~14 MB of unused decoders (rhino3dm, draco,
// ammo, basis, lottie, ...). Instead, expand the explicit entry list into the full
// transitive closure of relative-path imports so runtime-only dependencies such
// as GLTFLoader -> SkeletonUtils are never left behind. We place the addons under
// `vendor/` instead of `node_modules/` so static hosts that honour .gitignore
// (Cloudflare Pages, etc.) still upload the files.
const JSM_SRC = join(ROOT, 'node_modules', 'three', 'examples', 'jsm');
const JSM_DST = join(OUT, 'vendor', 'three-addons');

const relativeImportRe = /import\s+(?:[^'"]*\{|[^'"]*\}\s+from\s+)?['"](\.+\/[^'"]+)['"];?/g;
const addonsNeeded = new Set();

function resolveAddon(rel, importedBy) {
  const baseDir = dirname(join(JSM_SRC, importedBy));
  const resolved = resolve(baseDir, rel);
  if (!resolved.startsWith(JSM_SRC + '\\') && !resolved.startsWith(JSM_SRC + '/')) return null;
  return relative(JSM_SRC, resolved).replace(/\\/g, '/');
}

async function collectAddons() {
  const queue = [...ADDON_ENTRIES];
  for (const rel of queue) addonsNeeded.add(rel);
  while (queue.length) {
    const current = queue.pop();
    const text = await readFile(join(JSM_SRC, current), 'utf8').catch(() => '');
    for (const match of text.matchAll(relativeImportRe)) {
      const dep = resolveAddon(match[1], current);
      if (dep && !addonsNeeded.has(dep)) {
        addonsNeeded.add(dep);
        queue.push(dep);
      }
    }
  }
}

await collectAddons();
for (const rel of addonsNeeded) {
  await mkdir(dirname(join(JSM_DST, rel)), { recursive: true });
  await cp(join(JSM_SRC, rel), join(JSM_DST, rel));
}

// Append version query strings to every relative ES module import so each
// deployment invalidates the browser's cached module graph (Cloudflare Pages
// and browsers cache modules by URL, not by content hash).
await versionModuleImports(join(OUT, 'src'));
await versionModuleImports(join(OUT, 'vendor'));

// Keep the side-effect installer and both registry imports on one release.
for (const [file, dependency] of [
  ['index.js', './materials/index.js'],
  ['index.js', '../registry.js'],
  ['materials/index.js', '../../registry.js'],
]) {
  const source = await readFile(join(OUT, 'src/webgpu/world', file), 'utf8');
  const { body } = parseJs(source, { ecmaVersion: 'latest', sourceType: 'module' });
  if (!body.some(node => node.type === 'ImportDeclaration' && node.source.value === `${dependency}?v=${BUILD_VERSION}`)) {
    throw new Error(`Build failed: WebGPU world/${file} must import ${dependency} at ${BUILD_VERSION}`);
  }
}

// Fail the deployment build if a runtime addon entry can still pull an
// unversioned Three graph. This is intentionally checked in the build
// itself because both Vercel and Pages run this file as their final packager.
const builtIndexHtml = await readFile(indexHtmlPath, 'utf8');
const builtImportMapMatch = builtIndexHtml.match(/<script type="importmap">\s*([\s\S]*?)\s*<\/script>/);
const builtImports = JSON.parse(builtImportMapMatch?.[1] || '{}').imports || {};
for (const specifier of ['three', 'three/webgpu', 'three/tsl']) {
  if (!builtImports[specifier]?.endsWith(`?v=${BUILD_VERSION}`)) {
    throw new Error(`Build failed: ${specifier} is not versioned in the import map.`);
  }
}
for (const entry of ADDON_ENTRIES) {
  const specifier = `three/addons/${entry}`;
  if (builtImports[specifier] !== `./vendor/three-addons/${entry}?v=${BUILD_VERSION}`) {
    throw new Error(`Build failed: ${specifier} does not resolve to its versioned vendor entry.`);
  }
}

await writeFile(join(OUT, 'build.json'), `${JSON.stringify({ version: BUILD_VERSION }, null, 2)}\n`);
console.log(`Built static game ${BUILD_VERSION} → ${OUT} (${addonsNeeded.size} addon files)`);
