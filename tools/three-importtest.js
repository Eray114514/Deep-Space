import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { glob, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  IMPORT_MAP_RE, THREE_VENDOR_FILES, collectModuleEdges, groupEdges, isRelativeSpecifier, replaceEdges, stripQuery,
  withVersion,
} from './three-module-edges.js';

const ROOT = dirname(fileURLToPath(new URL('../package.json', import.meta.url)));
const DIST = resolve(ROOT, 'dist');

function sha256(buf) {
  return createHash('sha256').update(buf.toString('utf8').replaceAll('\r\n', '\n')).digest('hex');
}

function versionOf(specifier) {
  return new URL(specifier, 'https://example.test/').searchParams.get('v');
}

function parseHtmlImportMap(html, label) {
  const match = html.match(IMPORT_MAP_RE);
  assert(match, `${label}: missing <script type="importmap">`);
  const parsed = JSON.parse(match[1]);
  assert(parsed?.imports && typeof parsed.imports === 'object', `${label}: missing imports object`);
  return parsed.imports;
}

function isUrlLike(specifier) {
  return specifier.startsWith('./')
    || specifier.startsWith('../')
    || specifier.startsWith('/')
    || /^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(specifier);
}

// WHATWG HTML import-map resolver (normalized keys sorted longest-first).
function createImportMapResolver(rawImports, baseUrl) {
  const normalized = Object.entries(rawImports)
    .map(([key, value]) => {
      const normKey = isUrlLike(key) ? new URL(key, baseUrl).href : key;
      const normValue = new URL(value, baseUrl).href;
      return [normKey, normValue];
    })
    .sort((a, b) => b[0].length - a[0].length);

  return function resolveSpecifier(specifier, importerUrl) {
    const asUrl = isUrlLike(specifier) ? new URL(specifier, importerUrl) : null;
    const normalizedSpec = asUrl ? asUrl.href : specifier;
    for (const [key, target] of normalized) {
      if (normalizedSpec === key) return new URL(target);
      if (key.endsWith('/') && normalizedSpec.startsWith(key)) {
        const resolved = new URL(normalizedSpec.slice(key.length), target);
        assert(resolved.href.startsWith(target), `Import map prefix "${key}" backtracks: ${specifier}`);
        return resolved;
      }
    }
    if (asUrl) return asUrl;
    throw new Error(`Unmapped bare specifier "${specifier}" imported by ${importerUrl.href}`);
  };
}

// Pin expected edges independently of the shared build transform.
function selfCheck() {
  const fixture = [
    "// import { gone } from './commented.js';",
    "/* export * from './block-comment.js'; */",
    "import a from './a.js';",
    "import './side.js?x=1#h';",
    "export { b } from '../b.js';",
    "export * from 'three';",
    "export * as ns from './ns.js';",
    'export const local = 1;',
    "const lazy = () => import('./lazy.js');",
    'const byName = (n) => import(n);',
    'const byPath = (n) => import(`./${n}.js`);',
    'const tpl = () => import(`./tpl.js`);',
    "const bare = import.meta.resolve('three/addons/libs/x.js');",
    "const rel = import.meta.resolve('./r.js');",
    "const w = new Worker(new URL('./w.js', import.meta.url), { type: 'module' });",
    "const shader = new URL('./data.wgsl', import.meta.url);",
    "const page = new URL('./page.js', location.href);",
    "const text = \"not a module: from './string.js'\";",
  ].join('\n');
  const edges = collectModuleEdges(fixture);
  assert.deepEqual(edges.map(({ kind, value }) => [kind, value]), [
    ['static', './a.js'],
    ['static', './side.js?x=1#h'],
    ['static', '../b.js'],
    ['static', 'three'],
    ['static', './ns.js'],
    ['dynamic', './lazy.js'],
    ['dynamic', './tpl.js'],
    ['resolve', 'three/addons/libs/x.js'],
    ['resolve', './r.js'],
    ['worker', './w.js'],
  ], 'self-check: module edge kinds');
  assert.equal(withVersion('./side.js?x=1#h', 'V'), './side.js?x=1&v=V#h', 'self-check: query and hash kept');
  assert.equal(withVersion('../b.js?v=old', 'V'), '../b.js?v=V', 'self-check: stale version replaced');

  const rewritten = replaceEdges(
    fixture,
    edges.filter(edge => isRelativeSpecifier(edge.value)).map(edge => ({ ...edge, value: withVersion(edge.value, 'V') })),
  );
  const after = collectModuleEdges(rewritten);
  assert.deepEqual(after.map(edge => edge.kind), edges.map(edge => edge.kind), 'self-check: rewrite kept every edge');
  for (const edge of after) {
    if (isRelativeSpecifier(edge.value)) assert.equal(versionOf(edge.value), 'V', `self-check: ${edge.value} rewrite`);
    else assert(!edge.value.includes('v=V'), `self-check: bare ${edge.value} must stay as written`);
  }
  assert(rewritten.includes("from './commented.js'") && rewritten.includes("'./string.js'"),
    'self-check: comments and plain strings untouched');

  const base = new URL('https://example.test/app/');
  const resolveSpec = createImportMapResolver({
    three: './vendor/three.module.js?v=V',
    'three/addons/a/B.js': './vendor/three-addons/a/B.js?v=V',
    'three/addons/': './vendor/three-addons/',
    './vendor/three.core.js': './vendor/three.core.js?v=V',
  }, base);
  const importer = new URL('src/x/y.js?v=V', base);
  assert.equal(resolveSpec('three', importer).href, 'https://example.test/app/vendor/three.module.js?v=V');
  assert.equal(resolveSpec('three/addons/a/B.js', importer).href, 'https://example.test/app/vendor/three-addons/a/B.js?v=V');
  assert.equal(resolveSpec('three/addons/a/C.js', importer).href, 'https://example.test/app/vendor/three-addons/a/C.js');
  assert.equal(resolveSpec('../../vendor/three.core.js', importer).href, 'https://example.test/app/vendor/three.core.js?v=V');
  assert.equal(resolveSpec('../../vendor/three.core.js?v=V', importer).href, 'https://example.test/app/vendor/three.core.js?v=V');
  assert.throws(() => resolveSpec('three/nodes', importer), /Unmapped bare specifier/);
}

function urlToLocalPath(url, rootDir, baseUrl) {
  const basePath = baseUrl.pathname.endsWith('/')
    ? baseUrl.pathname
    : baseUrl.pathname.slice(0, baseUrl.pathname.lastIndexOf('/') + 1);
  assert.equal(url.origin, baseUrl.origin, `Unexpected cross-origin URL: ${url.href}`);
  assert(url.pathname.startsWith(basePath), `URL escaped base subpath (${basePath}): ${url.href}`);
  const rel = decodeURIComponent(url.pathname.slice(basePath.length));
  const full = resolve(rootDir, rel);
  assert(existsSync(full), `Resolved module does not exist on disk: ${url.href} -> ${full}`);
  return { rel, full };
}

const parsedCache = new Map();
async function getEdges(fullPath) {
  if (!parsedCache.has(fullPath)) {
    const edges = collectModuleEdges(await readFile(fullPath, 'utf8'));
    parsedCache.set(fullPath, groupEdges(edges));
  }
  return parsedCache.get(fullPath);
}

async function verifySiteGraph({ label, rootDir, baseUrlStr, expectVersion }) {
  const baseUrl = new URL(baseUrlStr);
  const html = await readFile(join(rootDir, 'index.html'), 'utf8');
  const rawImports = parseHtmlImportMap(html, label);

  // Subpath safety: no root-absolute targets in import map or HTML tags.
  for (const [key, value] of Object.entries(rawImports)) {
    assert(!value.startsWith('/'), `${label}: root-absolute import map target "${key}" -> "${value}"`);
    if (expectVersion) {
      assert(!value.includes('node_modules/'), `${label}: dist import map references node_modules ("${key}" -> "${value}")`);
    }
  }

  // Every ?v= in the page names one release: package.json in dev (the build
  // swaps exactly that string), the build key in dist.
  const pageVersion = expectVersion ?? pagePackageVersion;
  const pageVersions = [...html.matchAll(/[?&]v=([^"&#]+)/g)].map(match => match[1]);
  assert(pageVersions.length, `${label}: index.html carries no ?v= release`);
  for (const version of pageVersions) {
    assert.equal(version, pageVersion, `${label}: index.html mixes releases (?v=${version})`);
  }

  // The page may start other small modules before the game's own (src/i18n/boot.js).
  const entryUrls = [...html.matchAll(/<script type="module" src="([^"]+)"><\/script>/g)].map(([, src]) => {
    assert(!src.startsWith('/'), `${label}: entry module src must be relative (${src})`);
    const url = new URL(src, baseUrl);
    assert.equal(url.searchParams.get('v'), pageVersion, `${label}: entry module not versioned (${src})`);
    return url;
  });
  const entryUrl = entryUrls.find(url => url.pathname.endsWith('/src/main.js'));
  assert(entryUrl, `${label}: missing entry <script type="module" src="src/main.js">`);
  for (const m of html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)) {
    const cssUrl = new URL(m[1], baseUrl);
    assert(!m[1].startsWith('/'), `${label}: stylesheet href must be relative (${m[1]})`);
    assert.equal(cssUrl.searchParams.get('v'), pageVersion, `${label}: stylesheet not versioned (${m[1]})`);
  }

  const resolveSpec = createImportMapResolver(rawImports, baseUrl);

  async function walkGraph(startUrls, { followDynamic }) {
    const visitedUrls = new Set();
    const fileToUrls = new Map();
    const queue = [...startUrls];
    while (queue.length) {
      const url = queue.pop();
      if (visitedUrls.has(url.href)) continue;
      visitedUrls.add(url.href);
      const { rel, full } = urlToLocalPath(url, rootDir, baseUrl);
      let urls = fileToUrls.get(rel);
      if (!urls) fileToUrls.set(rel, urls = new Set());
      urls.add(url.href);
      if (expectVersion) {
        assert.equal(
          url.searchParams.get('v'),
          expectVersion,
          `${label}: unversioned module URL in dist graph: ${url.href}`,
        );
      }
      const edges = await getEdges(full);
      const nextSpecs = followDynamic
        ? [...edges.static, ...edges.dynamic, ...edges.resolve]
        : edges.static;
      for (const spec of nextSpecs) {
        const nextUrl = resolveSpec(spec, url);
        if (!visitedUrls.has(nextUrl.href)) queue.push(nextUrl);
      }
    }
    return { visitedUrls, fileToUrls };
  }

  // 1. WebGL static boot graph must never force-load WebGPU, TSL, or three.nodes.js.
  const webglGraph = await walkGraph(entryUrls, { followDynamic: false });
  assert(webglGraph.fileToUrls.has('vendor/three.module.js'), `${label}: WebGL graph missing vendor/three.module.js`);
  assert(webglGraph.fileToUrls.has('vendor/three.core.js'), `${label}: WebGL graph missing vendor/three.core.js`);
  for (const forbidden of [
    'vendor/three.webgpu.js',
    'vendor/three.tsl.js',
    'vendor/three.nodes.js',
    'src/webgpu/world/index.js',
  ]) {
    assert(
      !webglGraph.fileToUrls.has(forbidden),
      `${label}: WebGL static graph must not load ${forbidden}`,
    );
  }
  const runtimeEdges = await getEdges(join(rootDir, 'src/renderer-runtime.js'));
  assert(!runtimeEdges.static.includes('three/webgpu'), `${label}: renderer-runtime.js statically imports three/webgpu`);
  assert(runtimeEdges.dynamic.includes('three/webgpu'), `${label}: renderer-runtime.js missing dynamic three/webgpu import`);
  assert(
    runtimeEdges.dynamic.some((s) => stripQuery(s) === './webgpu/world/index.js'),
    `${label}: renderer-runtime.js missing dynamic ./webgpu/world/index.js import`,
  );

  // 2. Full WebGPU + TSL + WebGL + addons graph: single identity across all modules.
  const fullGraph = await walkGraph(entryUrls, { followDynamic: true });
  for (const name of THREE_VENDOR_FILES) {
    assert(fullGraph.fileToUrls.has(`vendor/${name}`), `${label}: full graph did not reach vendor/${name}`);
  }
  assert(fullGraph.fileToUrls.has('src/webgpu/registry.js'), `${label}: full graph missing src/webgpu/registry.js`);
  assert(fullGraph.fileToUrls.has('src/webgpu/world/index.js'), `${label}: full graph missing src/webgpu/world/index.js`);

  for (const [rel, urls] of fullGraph.fileToUrls.entries()) {
    assert.equal(
      urls.size,
      1,
      `${label}: duplicate module identity for ${rel}: ${[...urls].join(', ')}`,
    );
  }
  const identity = (rel) => [...fullGraph.fileToUrls.get(rel)][0];

  // 3. In dist, unversioned vendor URLs and every vendored addon must remap to the
  //    exact same single versioned identity.
  if (expectVersion) {
    for (const name of THREE_VENDOR_FILES) {
      const fromUnversioned = resolveSpec(`./vendor/${name}`, baseUrl);
      assert.equal(
        fromUnversioned.href,
        identity(`vendor/${name}`),
        `${label}: unversioned ./vendor/${name} did not remap to single versioned identity`,
      );
    }
    for await (const addonFile of glob('vendor/three-addons/**/*.js', { cwd: rootDir })) {
      const rel = addonFile.replace(/\\/g, '/').slice('vendor/three-addons/'.length);
      const resolved = resolveSpec(`three/addons/${rel}`, entryUrl);
      assert.equal(
        resolved.searchParams.get('v'),
        expectVersion,
        `${label}: vendored addon three/addons/${rel} resolved without version (${resolved.href})`,
      );
      const canonical = `vendor/three-addons/${rel}`;
      if (fullGraph.fileToUrls.has(canonical)) {
        assert.equal(resolved.href, identity(canonical), `${label}: addon ${rel} bare vs relative identity mismatch`);
      }
    }
  }

  // 4. Standalone module workers (no document import map). A worker URL is
  //    resolved against its spawner's real document-graph URL when reachable.
  const expectedCoreHref = identity('vendor/three.core.js');
  let workerCount = 0;
  for await (const srcRel of glob('src/**/*.js', { cwd: rootDir })) {
    const edges = await getEdges(join(rootDir, srcRel));
    if (!edges.worker.length) continue;
    const spawnerRel = srcRel.replace(/\\/g, '/');
    const spawnerUrl = fullGraph.fileToUrls.has(spawnerRel)
      ? new URL(identity(spawnerRel))
      : new URL(spawnerRel + (expectVersion ? `?v=${expectVersion}` : ''), baseUrl);
    for (const workerSpec of edges.worker) {
      workerCount++;
      const workerUrl = new URL(workerSpec, spawnerUrl);
      if (expectVersion) {
        assert.equal(
          workerUrl.searchParams.get('v'),
          expectVersion,
          `${label}: worker URL spawned by ${spawnerRel} is not versioned (${workerSpec})`,
        );
      }
      const wVisited = new Set();
      const wQueue = [workerUrl];
      while (wQueue.length) {
        const curUrl = wQueue.pop();
        if (wVisited.has(curUrl.href)) continue;
        wVisited.add(curUrl.href);
        const { rel, full } = urlToLocalPath(curUrl, rootDir, baseUrl);
        if (expectVersion) {
          assert.equal(
            curUrl.searchParams.get('v'),
            expectVersion,
            `${label}: worker dependency is not versioned: ${curUrl.href}`,
          );
        }
        if (rel === 'vendor/three.core.js') {
          assert.equal(
            curUrl.href,
            expectedCoreHref,
            `${label}: worker three.core.js URL (${curUrl.href}) differs from document (${expectedCoreHref})`,
          );
        }
        const wEdges = await getEdges(full);
        for (const spec of [...wEdges.static, ...wEdges.dynamic, ...wEdges.resolve]) {
          assert(
            isRelativeSpecifier(spec),
            `${label}: module worker graph (${rel}) must not use bare specifier "${spec}"`,
          );
          const next = new URL(spec, curUrl);
          if (!wVisited.has(next.href)) wQueue.push(next);
        }
      }
    }
  }
  assert(workerCount >= 12, `${label}: expected >= 12 module workers, found ${workerCount}`);

  // Also cover modules outside the page graph. Avoid interpreting shader strings as imports.
  if (expectVersion) {
    for (const [dir, workers] of [['src', true], ['vendor', false]]) {
      for await (const name of glob('**/*.js', { cwd: join(rootDir, dir) })) {
        const edges = await getEdges(join(rootDir, dir, name));
        const urls = [...edges.static, ...edges.dynamic, ...edges.resolve];
        if (workers) urls.push(...edges.worker);
        const misses = urls.filter(url => isRelativeSpecifier(url) && versionOf(url) !== expectVersion);
        assert.deepEqual(misses, [], `${label}: ${dir}/${name.replace(/\\/g, '/')} has unversioned module URLs`);
      }
    }
  }
  return { webglFiles: webglGraph.fileToUrls.size, fullFiles: fullGraph.fileToUrls.size, workerCount };
}

async function verifyNodeRuntimeIdentity(vendorDir, query = '') {
  const load = (name) => import(pathToFileURL(join(vendorDir, name)).href + query);
  const [core, mod, nodes, tsl, webgpu] = await Promise.all([
    load('three.core.js'),
    load('three.module.js'),
    load('three.nodes.js'),
    load('three.tsl.js'),
    load('three.webgpu.js'),
  ]);
  assert.equal(core.REVISION, expectedRevision);
  assert.equal(mod.REVISION, expectedRevision);
  assert.equal(webgpu.REVISION, expectedRevision);
  assert.equal(mod.Vector3, core.Vector3);
  assert.equal(webgpu.Vector3, core.Vector3);
  assert.equal(mod.BufferGeometry, core.BufferGeometry);
  assert.equal(webgpu.BufferGeometry, core.BufferGeometry);
  assert.equal(mod.MeshStandardMaterial, core.MeshStandardMaterial);
  assert.equal(webgpu.MeshStandardMaterial, core.MeshStandardMaterial);
  assert.equal(webgpu.Node, nodes.Node);
  assert.equal(webgpu.NodeMaterial, nodes.NodeMaterial);
  assert.equal(webgpu.UniformNode, nodes.UniformNode);
  assert.equal(tsl.float, nodes.float);
  assert.equal(tsl.uniform, nodes.uniform);
  assert.equal(tsl.Fn, nodes.Fn);
  assert(tsl.uniform(1) instanceof webgpu.Node, 'TSL node instance must share Node class with three/webgpu');
  assert.equal(mod.WebGPURenderer, undefined, 'three.module.js must not expose WebGPURenderer');
  assert.equal(mod.NodeMaterial, undefined, 'three.module.js must not expose NodeMaterial');
}

selfCheck();

// 1. Verify vendor/ five files match installed node_modules/three r188 and dependency graph.
const threePkg = JSON.parse(await readFile(join(ROOT, 'node_modules/three/package.json'), 'utf8'));
const expectedRevision = threePkg.version.split('.')[1];
assert.equal(expectedRevision, '188', `Expected Three r188, found ${threePkg.version}`);
const pagePackageVersion = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8')).version;

const expectedSourceDeps = {
  'three.core.js': [],
  'three.module.js': ['./three.core.js'],
  'three.nodes.js': ['./three.core.js'],
  'three.tsl.js': ['./three.core.js', './three.nodes.js'],
  'three.webgpu.js': ['./three.core.js', './three.nodes.js'],
};
for (const name of THREE_VENDOR_FILES) {
  const vendorBuf = await readFile(join(ROOT, 'vendor', name));
  const npmBuf = await readFile(join(ROOT, 'node_modules/three/build', name));
  assert.equal(sha256(vendorBuf), sha256(npmBuf), `vendor/${name} differs from node_modules/three/build/${name}`);
  const { static: staticSpecs, dynamic, resolve: resolved, worker } = await getEdges(join(ROOT, 'vendor', name));
  const actual = [...new Set([...staticSpecs, ...dynamic, ...resolved, ...worker])].sort();
  assert.deepEqual(actual, expectedSourceDeps[name], `Unexpected imports in vendor/${name}`);
}

// 2. Verify dev (workspace root) at both root and nested subpath.
const devRoot = await verifySiteGraph({
  label: 'dev(root)',
  rootDir: ROOT,
  baseUrlStr: 'https://example.test/',
  expectVersion: null,
});
await verifySiteGraph({
  label: 'dev(subpath)',
  rootDir: ROOT,
  baseUrlStr: 'https://example.test/deep-space/preview/',
  expectVersion: null,
});

// 3. Verify static dist/ (if built; build must be run beforehand).
assert(existsSync(join(DIST, 'build.json')), 'Missing dist/build.json; run `node tools/build.js` first.');
const { version: buildVersion } = JSON.parse(await readFile(join(DIST, 'build.json'), 'utf8'));
assert(buildVersion && buildVersion.includes('-'), `Unexpected dist/build.json version: ${buildVersion}`);

const distRoot = await verifySiteGraph({
  label: 'dist(root)',
  rootDir: DIST,
  baseUrlStr: 'https://example.test/',
  expectVersion: buildVersion,
});
await verifySiteGraph({
  label: 'dist(subpath)',
  rootDir: DIST,
  baseUrlStr: 'https://example.test/deep-space/preview/',
  expectVersion: buildVersion,
});

// 4. Verify real Node ESM class identity across source vendor/ and versioned dist/vendor/.
await verifyNodeRuntimeIdentity(join(ROOT, 'vendor'));
await verifyNodeRuntimeIdentity(join(DIST, 'vendor'), `?v=${buildVersion}`);

console.log(
  `three-importtest PASS (r${expectedRevision}, build=${buildVersion}, `
  + `dev=${devRoot.webglFiles}/${devRoot.fullFiles} modules, `
  + `dist=${distRoot.webglFiles}/${distRoot.fullFiles} modules, `
  + `workers=${distRoot.workerCount})`,
);
