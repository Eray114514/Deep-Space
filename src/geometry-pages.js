// Independent glTF roots, immutable refinement pages and a shared frame
// budget. Static contact meshes never read the residency/visibility state.
//
// Add a public, self-contained GLB (metres) to bakePages in
// tools/bake-virtual-geometry.js, then npm run bake:geometry. The static
// build does this automatically. Keep licensed scans outside that catalogue.
// Load with geometryAsset(path), parse asset.bytes with GLTFLoader + meshopt,
// call geometryPages.bind(mesh, asset, prepareAttributes) *before* mutating
// the root attributes. Prepare both the root and future detail in the same
// way. Keep the root's disposal lifetime tied to the asset. Contact, docking
// and interaction must use stable proxies, never mesh.geometry after binding.
// vgpages=0 selects source GLBs, 1 opts in all entries, root holds the bases.
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { binaryAsset, download } from './binary-asset.js';
import { geometryCatalog } from './geometry-catalog.js';
import { clusterMode } from './geometry-clusters.js';
import { decodeGeometryPage } from './geometry-page-codec.js';

const query = new URLSearchParams(globalThis.location?.search);
const selection = query.get('vgpages');
const baseURL = '/assets/virtual-geometry/';
const canStream = clusterMode && selection !== '0' && !globalThis.navigator?.connection?.saveData;
const contact = new WeakMap();
export const contactGeometry = mesh => contact.get(mesh) ?? mesh.geometry;

export function makePageGeometry(fields) {
  const g = new THREE.BufferGeometry();
  for (const [name, { array, step, size, normalized }] of Object.entries(fields)) {
    if (name === 'index') g.setIndex(new THREE.BufferAttribute(array, 1));
    else g.setAttribute(name, size === step
      ? new THREE.BufferAttribute(array, size, normalized)
      : new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(array, step), size, 0, normalized));
  }
  g.computeBoundingSphere();
  return g;
}

async function verified(bytes, file) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const key = Array.from(hash.subarray(0, 16), n => n.toString(16).padStart(2, '0')).join('');
  if (file.split('.')[0] !== key) throw new Error('Stale or corrupt geometry ' + file);
  return bytes;
}

let worker, workerQueue = Promise.resolve(), idleTimer;
async function decode(bytes, layout, base) {
  if (typeof Worker === 'undefined') {
    await MeshoptDecoder.ready;
    return decodeGeometryPage(bytes, layout, MeshoptDecoder, base);
  }
  const task = workerQueue.then(() => new Promise((resolve, reject) => {
    clearTimeout(idleTimer);
    const url = new URL('./geometry-page-worker.js', import.meta.url);
    url.search = new URL(import.meta.url).search;
    worker ??= new Worker(url, { type: 'module' });
    const current = worker;
    const close = () => {
      current.terminate();
      if (worker === current) worker = null;
    };
    const fail = event => {
      clearTimeout(deadline);
      close();
      reject(new Error(event?.message || 'Geometry decoder unavailable'));
    };
    // A stalled worker must not block other models or the full-GLB fallback.
    const deadline = setTimeout(fail, 30000);
    worker.onmessage = ({ data }) => {
      clearTimeout(deadline);
      idleTimer = setTimeout(close, 15000);
      if (data.error) reject(new Error(data.error));
      else resolve(data.fields);
    };
    worker.onerror = worker.onmessageerror = fail;
    try {
      worker.postMessage({ bytes, layout, base,
        decoder: import.meta.resolve('three/addons/libs/meshopt_decoder.module.js') }, [bytes]);
    } catch (error) {
      fail(error);
    }
  }));
  workerQueue = task.catch(() => {});
  return task;
}

export function restoreGrid(bytes, { grid, size }) {
  const count = grid.nx * grid.nz;
  if (bytes.byteLength !== size || count * 8 !== size) throw new Error('Invalid contact grid');
  return { ...grid, minY: new Float32Array(bytes, 0, count), maxY: new Float32Array(bytes, count * 4, count) };
}

export async function geometryAsset(path, options) {
  const report = geometryCatalog[path];
  if (canStream && report?.version === 1 && (report.enabled || selection === '1' || selection === 'root')) {
    try {
      const read = async file => verified(await binaryAsset(baseURL + file, undefined, options), file);
      const proxies = new Map();
      const [bytes, grid] = await Promise.all([read(report.rootFile),
        report.collision && read(report.collision.file).then(data => restoreGrid(data, report.collision)),
        ...report.groups.map(async group => {
          if (!group.proxy) return;
          const { file, layout } = group.proxy;
          proxies.set(group.id, makePageGeometry(await decode(await read(file), layout)));
        })]);
      return { bytes, report, proxies, grid };
    } catch (error) {
      options?.signal?.throwIfAborted();
      console.warn('Using full asset', path, String(error));
    }
  }
  return { bytes: await binaryAsset(path, undefined, options) };
}

// Include deferred, disconnected parts in the authoritative position/index
// stream. Shadow and collision queries see the same triangles on every frame.
function combine(base, extra) {
  const a = base.attributes.position, b = extra.attributes.position;
  const pos = new Float32Array((a.count + b.count) * 3);
  pos.set(a.array);
  pos.set(b.array, a.count * 3);
  const ix = new Uint32Array(base.index.count + extra.index.count);
  ix.set(base.index.array);
  for (let i = 0; i < extra.index.count; i++) ix[base.index.count+i] = extra.index.array[i] + a.count;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(ix, 1));
  g.computeBoundingBox();
  return g;
}

const focus = new THREE.Vector3();
const projection = new THREE.Matrix4();
const frustum = new THREE.Frustum();
const sphere = new THREE.Sphere();
const direction = new THREE.Vector3();

export class GeometryPages {
  constructor({ limit = 128*1024*1024, fetchPage = fetch, upload = 16*1024*1024 } = {}) {
    this.limit = limit;
    this.upload = upload;
    this.fetchPage = fetchPage.bind(globalThis);
    this.pages = new Map();
    this.pending = 0;
    this.lastDir = new THREE.Vector3();
    this.bytes = 0;
    this.stats = { loaded: 0, evictions: 0, errors: 0, downloaded: 0, peak: 0, peakUpload: 0,
      demand: 0, missing: 0, waitMs: 0, decodeMs: 0, maxDecodeMs: 0 };
  }

  bind(mesh, asset, prepare = null) {
    const root = mesh.geometry;
    const group = asset?.report?.groups[root.userData.geometryPage];
    if (!group) return false;
    const proxy = asset.proxies?.get(group.id);
    if (proxy) contact.set(mesh, combine(root, proxy));
    const base = group.additive ? null : Object.fromEntries(
      Object.entries(root.attributes).map(([name, a]) => [name, a.array]));
    const owners = [];
    for (const info of group.details) {
      const key = asset.report.dependency + '/' + group.id + '/' + info.file;
      if (info.upload > this.upload || info.upload > this.limit) continue;
      let page = this.pages.get(key);
      if (!page) {
        const [x,y,z,r] = info.volume;
        page = { key, info, base, prepare, instances: new Set(), additive: group.additive,
          sphere: new THREE.Sphere(new THREE.Vector3(x,y,z), r), retry: 0, wanted: 0 };
        this.pages.set(key, page);
      }
      const node = { mesh, root, previous: null };
      page.instances.add(node);
      owners.push([page, node]);
      if (page.geometry) this.show(page, node);
    }
    if (!owners.length) return false;
    const release = () => {
      root.removeEventListener('dispose', release);
      for (const [page, node] of owners) {
        this.hide(node);
        page.instances.delete(node);
        if (!page.instances.size) {
          this.evict(page);
          this.pages.delete(page.key);
        }
      }
      contact.get(mesh)?.dispose();
      contact.delete(mesh);
    };
    root.addEventListener('dispose', release);
    return true;
  }

  show(page, node) {
    if (!page.additive) node.mesh.geometry = page.geometry;
    else {
      const child = new THREE.Mesh(page.geometry, node.mesh.material);
      child.name = node.mesh.name + '/detail';
      child.castShadow = node.mesh.castShadow;
      child.receiveShadow = node.mesh.receiveShadow;
      child.layers.mask = node.mesh.layers.mask;
      child.renderOrder = node.mesh.renderOrder;
      child.frustumCulled = node.mesh.frustumCulled;
      node.mesh.add(node.child = child);
    }
  }

  hide(node) {
    if (node.child) node.child.removeFromParent();
    node.child = null;
    node.mesh.geometry = node.root;
  }

  evict(page) {
    page.request?.abort();
    page.ready = null;
    if (!page.geometry) return;
    for (const node of page.instances) this.hide(node);
    page.geometry.dispose();
    page.geometry = null;
    this.bytes -= page.info.upload;
    this.stats.evictions++;
  }

  async request(page) {
    const { info } = page;
    const controller = page.request = new AbortController();
    this.pending++;
    try {
      const bytes = await verified(await download(baseURL + info.file, {
        signal: controller.signal, priority: page.demand ? 'high' : 'low',
        request: this.fetchPage, show: () => page.demand,
      }), info.file);
      this.stats.downloaded += bytes.byteLength;
      if (controller.signal.aborted) return;
      const start = performance.now();
      const fields = await decode(bytes, info.layout, page.base);
      const cost = performance.now() - start;
      this.stats.decodeMs += cost;
      this.stats.maxDecodeMs = Math.max(this.stats.maxDecodeMs, cost);
      if (!controller.signal.aborted && this.pages.get(page.key) === page) page.ready = fields;
    } catch (error) {
      if (!controller.signal.aborted) {
        this.stats.errors++;
        this.stats.lastError = String(error);
        page.retry = error.final ? Infinity : performance.now() + 15000;
        console.warn('Retaining geometry root', info.file, String(error));
      }
    } finally {
      this.pending--;
      page.request = null;
    }
  }

  // A scripted journey knows its destination before the eye turns toward it.
  // Expire the hint even when a journey is interrupted or skips a cut.
  prime(root, until) {
    if (!root || !this.pages.size) return;
    for (const page of this.pages.values()) {
      for (const {mesh} of page.instances) {
        for (let p = mesh; p; p = p.parent) {
          if (p === root) page.primeUntil = Math.max(page.primeUntil ?? 0, until);
        }
      }
    }
  }

  update(camera, height, now = performance.now()) {
    if (!this.pages.size || selection === 'root') return;
    camera.updateWorldMatrix(true, false);
    projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projection, camera.coordinateSystem);
    direction.set(0,0,-1).transformDirection(camera.matrixWorld);
    const dt = Math.max(.001, (now - (this.last ?? now)) * .001);
    const turn = Math.min(1, direction.distanceTo(this.lastDir) / dt);
    this.last = now;
    this.lastDir.copy(direction);
    const focal = .5 * height * camera.projectionMatrix.elements[5];
    focus.setFromMatrixPosition(camera.matrixWorld);
    const wanted = [], cold = [];
    let staged = 0, reserved = 0;
    this.stats.missing = this.stats.demand = 0;
    for (const page of this.pages.values()) {
      page.score = now < page.primeUntil ? 500 : 0;
      page.demand = false;
      for (const node of page.instances) {
        const { mesh } = node;
        // Hold hidden zones at their root. Doors and gates may be hidden
        // locally until the final approach, so lead those by one tier.
        let visibleBranch = true;
        for (let p = mesh; p; p = p.parent) {
          if (!p.visible && !(p === mesh && page.additive)) {
            visibleBranch = false;
            break;
          }
        }
        if (!visibleBranch) { node.previous = null; continue; }
        mesh.updateWorldMatrix(true, false);
        sphere.copy(page.sphere).applyMatrix4(mesh.matrixWorld);
        const scale = mesh.matrixWorld.getMaxScaleOnAxis();
        const distance = focus.distanceTo(sphere.center) - sphere.radius;
        const approach = Math.min(20000, Math.max(0, ((node.previous ?? distance) - distance) / dt));
        node.previous = distance;
        const visible = frustum.intersectsSphere(sphere);
        const projected = page.info.error * scale * focal;
        const pixels = projected / Math.max(distance, .025);
        // Keep the near field resident during a camera reversal. At the
        // destination also prime the hidden side of a moving assembly.
        const future = projected / Math.max(.1, distance - approach * 2.5);
        const near = pixels > .48 || distance < 35;
        const priority = visible ? 1 : .28 + turn*.42;
        const demand = visible && mesh.visible && (pixels > .65 || distance < 12);
        if (demand) page.demand = true;
        if (near || future * priority > .095) {
          page.score = Math.max(page.score, (demand ? 10000 : 0) + priority * Math.min(1000, future) +
            (near ? 5 : 0));
        }
      }
      if (page.demand) {
        this.stats.demand++;
        if (!page.geometry) {
          this.stats.missing++;
          page.missingSince ??= now;
          this.stats.waitMs = Math.max(this.stats.waitMs, now - page.missingSince);
        }
      } else page.missingSince = null;
      if (page.score) {
        page.wanted = now;
        reserved += page.info.upload;
        if (!page.geometry) wanted.push(page);
      } else if (page.geometry) cold.push(page);
      else if (now - page.wanted > 3000) this.evict(page);
      if (page.ready) staged++;
    }
    // A turn can promote a new visible surface while all resident pages
    // are still inside the prefetch band. A pure distance LRU would never
    // evict any of them. Reserve space in priority order only under pressure.
    this.stats.deferred = 0;
    if (reserved > this.limit) {
      let budget = this.limit;
      const rank = p => p.score + (p.geometry ? .05 : 0);
      const competing = [...this.pages.values()].filter(p => p.score);
      competing.sort((a,b) => rank(b)-rank(a));
      for (const page of competing) {
        if (page.info.upload <= budget) {
          budget -= page.info.upload;
          continue;
        }
        page.score = 0;
        this.stats.deferred++;
        if (page.geometry) cold.push(page);
        else {
          if (page.ready) staged--;
          this.evict(page);
        }
      }
    }
    cold.sort((a,b) => a.wanted - b.wanted);
    wanted.sort((a,b) => b.score - a.score);
    let uploaded = 0;
    for (const page of wanted) {
      if (!page.score || page.request || page.retry > now) continue;
      if (!page.ready) {
        if (this.pending + staged < 3 && this.pending < 2) this.request(page);
        continue;
      }
      const bytes = page.info.upload;
      while (this.bytes + bytes > this.limit && cold.length) this.evict(cold.shift());
      if (this.bytes + bytes > this.limit) continue;
      const g = makePageGeometry(page.ready);
      page.ready = null;
      try {
        page.prepare?.(g);
      } catch (error) {
        g.dispose();
        this.stats.errors++;
        page.retry = now + 15000;
        console.warn('Page material unavailable', String(error));
        continue;
      }
      page.geometry = g;
      page.missingSince = null;
      for (const node of page.instances) this.show(page, node);
      this.stats.loaded++;
      this.bytes += bytes;
      uploaded += bytes;
      // Let the renderer publish at most one new vertex layout per frame.
      break;
    }
    this.stats.peakUpload = Math.max(this.stats.peakUpload, uploaded);
    this.stats.peak = Math.max(this.stats.peak, this.bytes);
    for (const page of cold) if (now - page.wanted > 30000) this.evict(page);
  }

  snapshot() {
    const pages = [];
    for (const page of this.pages.values()) {
      pages.push({ file: page.info.file, error: page.info.error, volume: page.info.volume,
        demand: page.demand, instances: page.instances.size,
        state: page.geometry ? 'fine' : page.ready ? 'ready' : page.request ? 'loading' : 'root' });
    }
    return { ...this.stats, pending: this.pending, bytes: this.bytes, pages };
  }
}

export const geometryPages = new GeometryPages();
