// npm run bake:geometry. Build optional index pages against the actual packed
// vertex order. Never overwrite source meshes, collision data or materials.
import { createHash } from 'node:crypto';
import { buildHeightGrid } from '../src/ship-collision.js';
import { boundaryLocks, packGeometry } from './pack-geometry.js';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { MeshoptClusterizer as clusters, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { clusterCandidate, clusterKey, clusterMagic, clusterWords } from '../src/geometry-clusters.js';

export async function bakeClusters(geometry) {
  await Promise.all([clusters.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
  // Geometry-only surveys also accept the interleaved scan layout.
  const source = geometry.attributes.position;
  const pos = source.isInterleavedBufferAttribute
    ? Float32Array.from({ length: source.count * 3 }, (_, i) => source.getComponent(Math.floor(i/3), i%3))
    : source.array;
  const full = geometry.index.count;
  const parts = clusters.buildMeshletsSpatial(geometry.index.array, pos, 3, 255, 48, 128, 0.4);
  const bounds = clusters.computeMeshletBounds(parts, pos, 3);
  const records = new Uint32Array(parts.meshletCount * clusterWords);
  const floats = new Float32Array(records.buffer);
  const stream = new Uint32Array(full * 3);
  let cursor = 0, reduced = 0;
  for (let i = 0; i < parts.meshletCount; i++) {
    const { vertices, triangles } = clusters.extractMeshlet(parts, i);
    const { centerX, centerY, centerZ, radius } = bounds[i];
    const k = i * clusterWords;
    floats.set([centerX, centerY, centerZ, radius + 0.001], k);
    records[k+4] = cursor;
    records[k+5] = triangles.length;
    for (const index of triangles) stream[cursor++] = vertices[index];

    // Independent cuts. Lock open boundaries so adjacent groups
    // can refine separately. Only reference original, fully shaded vertices.
    const xyz = new Float32Array(vertices.length * 3);
    for (let j = 0; j < vertices.length; j++) {
      const start = vertices[j] * 3;
      xyz.set(pos.subarray(start, start + 3), 3 * j);
    }
    const locks = boundaryLocks(triangles, vertices.length);
    let previous = triangles.length;
    // Both cuts start at the original mesh to avoid accumulating error.
    for (const [slot, share, limit, floor] of [[6, 0.55, 0.04, 0.015], [8, 0.22, 0.15, 0.055]]) {
      const [cut, error] = MeshoptSimplifier.simplifyWithAttributes(Uint32Array.from(triangles), xyz, 3,
        new Float32Array(0), 0, [], locks,
        Math.floor(triangles.length * share / 3) * 3, radius * limit, ['LockBorder', 'ErrorAbsolute']);
      if (!cut.length || cut.length >= 0.94 * previous) continue;
      records[k+slot] = cut.length;
      floats[k+slot+1] = Math.max(error * 2, radius * floor, 0.0001, floats[k+7] * 1.65);
      for (const index of cut) stream[cursor++] = vertices[index];
      reduced += previous - cut.length;
      previous = cut.length;
    }
  }
  const header = new Uint32Array([clusterMagic, full, parts.meshletCount, cursor]);
  const packed = MeshoptEncoder.encodeIndexSequence(new Uint8Array(stream.buffer, 0, cursor * 4), cursor, 4);
  return { bytes: Buffer.concat([new Uint8Array(header.buffer), new Uint8Array(records.buffer), packed]),
    clusters: parts.meshletCount, triangles: full / 3, coarse: (full - reduced) / 3 };
}

// Walking collision must be identical before and after a detail swap.
export async function bakeHullGrid(scene, out) {
  const hull = scene.getObjectByName('exterior');
  const { minY, maxY, ...grid } = buildHeightGrid(hull, { relativeTo: hull.parent });
  const data = Buffer.concat([Buffer.from(minY.buffer), Buffer.from(maxY.buffer)]);
  const file = createHash('sha256').update(data).digest('hex').slice(0, 32) + '.bin';
  await writeFile(new URL(file, out), data);
  return { file, size: data.length, grid };
}

export async function bakeModels(out) {
  const contacts = {};
  await mkdir(out, { recursive: true });
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
    .register(() => ({ name: 'geometry-only', loadTexture: () => Promise.resolve(null) }));
  for (const id of ['halcyon/halcyon']) {
    const file = await readFile(new URL('../assets/' + id + '.glb', import.meta.url));
    const { scene } = await loader.parseAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.length), '');
    contacts[id] = await bakeHullGrid(scene, out);
    const meshes = [];
    scene.traverse(mesh => {
      if (clusterCandidate(mesh) && mesh.parent.name === 'exterior') meshes.push(mesh);
    });
    if (!meshes.length) throw new Error('No rigid geometry in ' + id);
    for (const mesh of meshes) {
      const key = await clusterKey(mesh.geometry);
      const { bytes, ...report } = await bakeClusters(mesh.geometry);
      await writeFile(new URL(key + '.bin', out), bytes);
      console.log(id, mesh.name, { ...report, bytes: bytes.length });
    }
  }
  return contacts;
}

// Exporters keep full-resolution GLBs as the fallback. The build hashes
// those files and compiler options, never derives a new cut from an old cut.
export async function bakePages(out, contacts, cache = out) {
  const catalogue = {};
  const models = [
    ['halcyon/halcyon', { models: ['exterior', 'interior', 'cockpit'] }],
    ['station/a01', { mode: 'parts', keepContact: true, tolerance: 4 }],
  ];
  await mkdir(out, { recursive: true });
  for (const [id, options] of models) {
    const file = new URL('../assets/' + id + '.glb', import.meta.url);
    const report = await packGeometry(file, cache, options);
    if (!report.rootFile) throw new Error('No geometry pages for ' + id);
    if (cache.href !== out.href) {
      for (const item of report.files) await copyFile(new URL(item.name, cache), new URL(item.name, out));
    }
    const { dependency, rootFile, groups, version } = report;
    const collision = contacts[id];
    catalogue['/assets/' + id + '.glb'] = { version, dependency, rootFile, groups, collision, enabled: id === 'station/a01' };
    const { triangles, coarse, originalBytes, skipped } = report;
    const residentBytes = report.residentBytes + (collision?.size ?? 0);
    const totalBytes = report.totalBytes + (collision?.size ?? 0);
    console.log(id, { triangles, coarse, originalBytes, residentBytes, totalBytes, skipped });
  }
  const module = 'export const geometryCatalog = ' + JSON.stringify(catalogue) + ';\n';
  if (out.href === cache.href) await writeFile(new URL('catalog.js', out), module);
  return module;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const out = new URL('../assets/virtual-geometry/', import.meta.url);
  await bakePages(out, await bakeModels(out));
}
