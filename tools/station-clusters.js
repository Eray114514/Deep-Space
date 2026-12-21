// node tools/station-clusters.js [--metric] [--render]
// Offline comparison only. Swap fixed index cuts in an isolated test page,
// retaining the original vertex attributes. Never publish generated assets.
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { BufferAttribute } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { CHUNK_STRIDE, MESHLET_SIZE, createMeshlets, ready } from 'three/addons/utils/MeshletGeometryUtils.js';
import { clusterCandidate, unpackClusters } from '../src/geometry-clusters.js';
import { bakeClusters } from './bake-virtual-geometry.js';

await Promise.all([ready, MeshoptDecoder.ready]);
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const samples = [];
const render = process.argv.includes('--render');
const images = new Map();
const limits = [10, 50, 100];

// Inspect complete DAG cuts at constant world-error limits. Bands are
// scheduling buckets, not independently drawable levels. _coat.w is a
// categorical channel, e.g. glass vs hull, which must not interpolate.
function inspectCut(dag, tolerance) {
  const { chunkArray: bounds, indexArray: index, vertexArray, stride } = dag;
  const channel = dag.attributeLayout.get('_coat').offset * 4 + 3;
  const coat = i => vertexArray[index[i] * stride * 4 + channel];
  const capture = render && limits.includes(tolerance);
  const indices = capture ? new Uint32Array(dag.geometry.index.count) : null;
  const id = dag.attributeLayout.get('sourceId')?.offset * 4;
  let triangles = 0, mixed = 0, clusters = 0;
  for (let i = 0; i < dag.chunkCount; i++) {
    const base = i * CHUNK_STRIDE * 4;
    if (bounds[base+16] > tolerance || bounds[base+17] <= tolerance) continue;
    clusters++;
    for (let t = 0; t < MESHLET_SIZE; t++) {
      const j = (i * MESHLET_SIZE + t) * 3;
      if (index[j] === index[j+1] || index[j+1] === index[j+2] || index[j+2] === index[j]) continue;
      if (capture) for (let k = 0; k < 3; k++) {
        indices[triangles*3+k] = vertexArray[index[j+k] * stride * 4 + id];
      }
      triangles++;
      if (coat(j) !== coat(j+1) || coat(j) !== coat(j+2)) mixed++;
    }
  }
  if (capture) {
    assert.ok(triangles <= indices.length / 3 && triangles > 0);
    images.set(dag.geometry.name + '-' + tolerance, Buffer.from(indices.buffer, 0, triangles * 12));
  }
  return { tolerance, clusters, triangles, mixed };
}
for (const part of ['crown', 'orbital']) {
  const file = await readFile(new URL('../assets/station/' + part + '.glb', import.meta.url));
  const { scene } = await loader.parseAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.length), '');
  for (const mesh of scene.children) {
    if (!clusterCandidate(mesh)) continue;
    const g = mesh.geometry;
    g.name = mesh.name;
    // UVs on the station are in metres, not normalized texture units.
    // Scale a private copy for the simplifier only. Never change shading.
    if (process.argv.includes('--metric')) {
      g.computeBoundingSphere();
      const uv = g.attributes.uv.clone();
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, uv.getX(i) / g.boundingSphere.radius, uv.getY(i) / g.boundingSphere.radius);
      }
      g.setAttribute('uv', uv);
    }
    const original = g.index.array.slice();
    const start = performance.now();
    const cut = await bakeClusters(g);
    const decode = performance.now();
    const page = unpackClusters(Uint8Array.from(cut.bytes).buffer, g, MeshoptDecoder);
    // Keep an exact inverse for the optional in-game preview. The
    // extra field prevents welding coincident but distinct source indices.
    if (render) g.setAttribute('sourceId', new BufferAttribute(
      Float32Array.from({ length: g.attributes.position.count }, (_, i) => i), 1));
    const build = performance.now();
    const dag = createMeshlets(g, null, { hierarchy: true });
    const end = performance.now();
    assert.ok(!render || dag.hierarchy, 'Cannot preview a non-hierarchical fallback');
    assert.deepEqual(g.index.array, original);
    // Both branches include the full cut. Exclude the zero-area padding
    // in the official chain when counting actual triangles per level.
    let first = 0;
    const bands = dag.lodTriangleEnds.map(last => {
      let n = 0;
      for (let t = first; t < last; t++) {
        const k = t * 3, a = dag.indexArray;
        if (a[k] !== a[k+1] && a[k] !== a[k+2] && a[k+1] !== a[k+2]) n++;
      }
      first = last;
      return n;
    });
    samples.push({
      mesh: mesh.name, triangles: cut.triangles,
      fixedBoundsBytes: Math.ceil(cut.triangles / 64) * 48,
      locked: { coarse: cut.coarse, encoded: cut.bytes.length,
        bytes: page.records.byteLength + page.indices.byteLength,
        buildMs: decode - start, decodeMs: build - decode },
      three: { hierarchy: dag.hierarchy, bands, clusters: dag.chunkCount,
        cuts: dag.hierarchy ? [0, 1, 10, 50, 100, 250, 500, 1000].map(limit => inspectCut(dag, limit)) : [],
        firstError: dag.hierarchy ? dag.chunkArray.reduce((best, x, i) =>
          i % (CHUNK_STRIDE * 4) === 17 ? Math.min(best, x) : best, Infinity) : null,
        vertexBytes: dag.vertexArray.byteLength, indexBytes: dag.indexArray.byteLength,
        clusterBytes: dag.chunkArray.byteLength, buildMs: end - build },
    });
  }
}
assert.ok(samples.length);
console.log(JSON.stringify(samples, null, 2));
if (render) {
  const { launchWebGPUHardwareBrowser } = await import('./browser.js');
  const { startServer } = await import('./server.js');
  const { TITLE_HOURS } = await import('../src/station/arrival.js');
  const output = process.env.SHOT_OUT || 'test-results/station-cuts';
  await mkdir(output, { recursive: true });
  const browser = await launchWebGPUHardwareBrowser({ headless: true });
  const { server, port } = await startServer(0);
  const errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 810 } });
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.route('**/preview/*', route => route.fulfill({
      body: images.get(route.request().url().split('/').pop()), contentType: 'application/octet-stream',
    }));
    await page.goto('http://127.0.0.1:' + port +
      '/?renderer=webgpu&quality=ultra&fsr=native&vg=0&nohero=1&scene=station&time=0&freeze=1&nolock=1');
    await page.waitForFunction(() => window.NMS?.booted, null, { timeout: 240000 });
    await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
    await page.evaluate(async hours => {
      const { universe } = NMS._internals;
      await universe.system.homePort.ready;
      NMS.setAdaptiveQualityLocked(true);
      NMS.resetAdaptiveQuality();
      NMS.setTimeFrozen(true);
      NMS.setTime(hours);
      NMS.stationView([94500,87412.5,-94106.25], [0,-1800,0], -.735);
      NMS.shipVisible(false);
    }, TITLE_HOURS);
    for (const limit of [0, ...limits, 'return']) {
      await page.evaluate(async ([limit, names]) => {
        const { homePort } = NMS._internals.universe.system;
        const T = NMS._THREE;
        for (const name of names) {
          const mesh = homePort.structure.root.getObjectByName(name);
          const source = mesh.userData.source ??= mesh.geometry;
          if (limit === 'return') mesh.geometry = source;
          else if (limit) {
            const result = await fetch('/preview/' + name + '-' + limit);
            if (!result.ok) throw Error('Missing cut for ' + name);
            const g = new T.BufferGeometry();
            for (const [k, attr] of Object.entries(source.attributes)) g.setAttribute(k, attr);
            g.setIndex(new T.BufferAttribute(new Uint32Array(await result.arrayBuffer()), 1));
            mesh.geometry = g;
          }
        }
        NMS.resetPerformanceStats();
      }, [limit, samples.map(s => s.mesh)]);
      await page.waitForFunction(() => NMS.stats().performanceFrames > 32, null, { timeout: 60000 });
      await page.evaluate(() => NMS._internals.nodePipeline.framePacer.queue.onSubmittedWorkDone());
      await page.screenshot({ path: output + '/' + limit + '.png' });
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    server.close();
  }
}
