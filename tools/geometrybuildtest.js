// Run after npm run build:pages. Exercise the generated import map, versioned
// worker and independently cached file parts, with no HTTP range support.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { launchWebGPUHardwareBrowser } from './browser.js';

const dist = new URL('../dist/',import.meta.url);
const html = await readFile(new URL('index.html',dist),'utf8');
const map = html.match(/<script type="importmap">[\s\S]*?<\/script>/)[0];
const version = html.match(/src\/main\.js(\?v=[^"]+)"/)[1];
const browser = await launchWebGPUHardwareBrowser({headless:true});
const log = [];
try {
  const page = await browser.newPage();
  const url = 'http://127.0.0.1:8000/';
  let corrupt;
  await page.route('**/*',async route => {
    const path = new URL(route.request().url()).pathname.slice(1);
    log.push(path);
    if (!path) return route.fulfill({ contentType:'text/html', body:map });
    const file = new URL(path,dist);
    if (!file.href.startsWith(dist.href)) return route.abort();
    const body = await readFile(file);
    if (path === corrupt) body[0] ^= 1;
    return route.fulfill({ body, contentType:path.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' });
  });
  await page.goto(url + '?vgpages=1');
  for (const id of ['station/a01','halcyon/halcyon']) {
    log.length = 0;
    const source = '/assets/' + id + '.glb';
    const result = await page.evaluate(async ([source,version]) => {
      const { geometryAsset, GeometryPages } = await import('/src/geometry-pages.js'+version);
      const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
      const { MeshoptDecoder } = await import('three/addons/libs/meshopt_decoder.module.js');
      const asset = await geometryAsset(source);
      if (!asset.report) throw new Error('Production root missing ' + source);
      const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
        .register(() => ({ name:'geometry-only', loadTexture:() => Promise.resolve(null) }));
      const { scene } = await loader.parseAsync(asset.bytes,'');
      const cache = new GeometryPages();
      scene.traverse(m => { if (m.isMesh) cache.bind(m,asset); });
      const [entry] = cache.pages.values();
      await cache.request(entry);
      if (!entry.ready || cache.stats.errors) throw new Error('Missing production detail ' + cache.stats.lastError);
      return { file:asset.report.rootFile, pages:cache.pages.size, grid:!!asset.grid,
        contacts:asset.proxies.size, bytes:asset.bytes.byteLength, enabled:asset.report.enabled };
    },[source,version]);
    assert.ok(result.pages > 0 && result.bytes > 0);
    assert.ok(result.grid || result.contacts > 0);
    assert.ok(!log.some(path => path.startsWith(source.slice(1))), 'Original downloaded with root');
    if (id === 'station/a01') assert.ok(log.filter(p => p.includes(result.file)).length >= 2);
    console.log(id,result);
    corrupt = log.find(p => p.includes(result.file));
    assert.ok(corrupt);
    const fallback = await page.evaluate(async ([source,version]) => {
      const { geometryAsset } = await import('/src/geometry-pages.js'+version);
      const file = await geometryAsset(source);
      if (file.report) throw new Error('Corrupt file was accepted');
      return file.bytes.byteLength;
    },[source,version]);
    assert.equal(fallback,(await readFile(new URL('..'+source,import.meta.url))).length);
    corrupt = null;
  }
  console.log('Production manifest, worker, split roots and recovery OK');
} finally {
  await browser.close();
}
