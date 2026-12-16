// Rigid glTF compiler. Run after packing (metres, names, paint and baked
// light are final), before any destructive reduction. See bake-virtual-geometry.js.
// primitive.extras.virtualGeometry = false protects ports, lights, etc.
// 'parts' selects intact disconnected assemblies. 'surface' locks open edges.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { NodeIO, VertexLayout } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { MeshoptEncoder, MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer';

const version = 1;
const hash = data => createHash('sha256').update(data).digest('hex').slice(0, 32);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder })
  .setVertexLayout(VertexLayout.SEPARATE);
const attribute = { POSITION: 'position', NORMAL: 'normal', TANGENT: 'tangent',
  TEXCOORD_0: 'uv', TEXCOORD_1: 'uv1', TEXCOORD_2: 'uv2', TEXCOORD_3: 'uv3', COLOR_0: 'color' };

// Weld only for connectivity. Never weld a UV, paint or hard normal when
// writing the actual stream. A railing spanning several cells stays intact.
function assemblies(pos, index, limit, target) {
  const parent = new Uint32Array(pos.length / 3);
  const ids = new Map();
  const root = i => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  for (let i = 0; i < parent.length; i++) {
    const k = pos[3*i] + ',' + pos[3*i+1] + ',' + pos[3*i+2];
    let id = ids.get(k);
    if (id === undefined) ids.set(k, id = i);
    parent[i] = id;
  }
  ids.clear();
  for (let i = 0; i < index.length; i += 3) {
    const a = root(index[i]);
    parent[root(index[i+1])] = a;
    parent[root(index[i+2])] = a;
  }
  const groups = new Map();
  for (let i = 0; i < parent.length; i++) {
    const id = root(i);
    let g = groups.get(id);
    if (!g) {
      g = { lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity], indices: [] };
      groups.set(id, g);
    }
    for (let j = 0; j < 3; j++) {
      g.lo[j] = Math.min(g.lo[j], pos[3*i+j]);
      g.hi[j] = Math.max(g.hi[j], pos[3*i+j]);
    }
  }
  for (const g of groups.values()) g.size = Math.hypot(...g.hi.map((v, j) => v - g.lo[j]));
  const resident = [];
  for (let i = 0; i < index.length; i += 3) {
    const g = groups.get(root(index[i]));
    (g.size > limit ? resident : g.indices).push(index[i], index[i+1], index[i+2]);
  }
  const pages = [];
  // Preserve spatial locality and avoid promoting all the small parts
  // together. The largest diagonal is a conservative deletion bound.
  const sorted = [...groups.values()].filter(g => g.indices.length).sort((a,b) =>
    Math.floor(a.lo[0]/75) - Math.floor(b.lo[0]/75) || Math.floor(a.lo[2]/50) - Math.floor(b.lo[2]/50)
      || a.lo[1] - b.lo[1]);
  let page;
  for (const g of sorted) {
    if (!page || page.indices.length + g.indices.length > target*3) {
      pages.push(page = { indices: [], error: 0 });
    }
    page.error = Math.max(g.size, page.error);
    for (const i of g.indices) page.indices.push(i);
  }
  return { cut: Uint32Array.from(resident), pages };
}

function compact(count, index) {
  const map = new Uint32Array(count);
  for (const i of index) map[i] = 1;
  const kept = [], missing = [];
  for (let i = 0; i < count; i++) {
    if (map[i]) {
      map[i] = kept.length;
      kept.push(i);
    } else missing.push(i);
  }
  const Index = kept.length > 65535 ? Uint32Array : Uint16Array;
  return { kept, missing, index: Index.from(index, i => map[i]) };
}

function gather(array, size, ids) {
  const out = new array.constructor(size * ids.length);
  for (let i = 0; i < ids.length; i++) {
    for (let k = 0; k < size; k++) out[size*i+k] = array[size*ids[i]+k];
  }
  return out;
}

// Lock indexed boundaries too. The position-only simplifier can otherwise
// weld a split UV chart internally, dropping a vertex needed by its neighbour.
export function boundaryLocks(indices,count) {
  const edges = new Set();
  for (let i=0; i<indices.length; i+=3) {
    for (let j=0; j<3; j++) {
      const a = indices[i+j], b = indices[i+(j+1)%3];
      const key = Math.min(a,b)*count + Math.max(a,b);
      if (!edges.delete(key)) edges.add(key);
    }
  }
  const locked = new Uint8Array(count);
  for (const key of edges) {
    locked[Math.floor(key/count)] = 1;
    locked[key%count] = 1;
  }
  return locked;
}

function stride(name, size, array) {
  if (name === '_irradiance') return 12;
  if (name === '_coat' || name === '_axis') return 4*size;
  return (size*array.BYTES_PER_ELEMENT+3)&~3;
}

// Partition the full mesh before simplifying. Both sides of a cut retain
// their boundary vertices (LockBorder), including paint and UV duplicates.
// Put the new primitives on the original mesh so every instance keeps its
// local frame and pivots. Never split the disconnected moving-parts path.
function bisect(prim, pos, ix, before) {
  const count = ix.length/3;
  if (count < 2) throw new Error('Insufficient budget for one triangle');
  const lo = [Infinity,Infinity,Infinity], hi = [-Infinity,-Infinity,-Infinity];
  const centers = new Float64Array(ix.length);
  for (let i=0; i<ix.length; i+=3) {
    for (let k=0; k<3; k++) {
      const c = pos[3*ix[i]+k] + pos[3*ix[i+1]+k] + pos[3*ix[i+2]+k];
      centers[i+k] = c;
      lo[k] = Math.min(lo[k],c);
      hi[k] = Math.max(hi[k],c);
    }
  }
  const span = hi.map((n,k) => n-lo[k]);
  const axis = span.indexOf(Math.max(...span));
  const order = Uint32Array.from({ length:count }, (_,i) => i);
  order.sort((a,b) => centers[3*a+axis]-centers[3*b+axis] || a-b);
  const mid = Math.floor(count/2);
  return [order.subarray(0,mid), order.subarray(mid)].map(tris => {
    const indices = new Uint32Array(tris.length*3);
    for (const [j,tri] of tris.entries()) {
      for (let k=0; k<3; k++) indices[j*3+k] = ix[tri*3+k];
    }
    const { kept, index } = compact(pos.length/3,indices);
    const part = prim.clone();
    const attributes = new Map();
    for (const key of prim.listSemantics()) {
      const old = prim.getAttribute(key);
      if (!attributes.has(old)) {
        const a = old.clone().setArray(gather(old.getArray(),old.getElementSize(),kept));
        before.add(a);
        attributes.set(old,a);
      }
      part.setAttribute(key,attributes.get(old));
    }
    const ids = prim.getIndices().clone().setArray(index);
    before.add(ids);
    return part.setIndices(ids);
  });
}

function pack(fields) {
  const slices = [], layout = [];
  for (const { name, array, size, normalized } of fields) {
    const width = array.BYTES_PER_ELEMENT * size;
    const stride = (width + 3) & ~3;
    const count = array.length / size;
    const src = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
    const bytes = stride === width ? src : new Uint8Array(stride * count);
    if (src !== bytes) {
      for (let i = 0; i < count; i++) bytes.set(src.subarray(i*width, i*width + width), i*stride);
    }
    const chunk = name === 'index' ? MeshoptEncoder.encodeIndexSequence(src, count, width)
      : MeshoptEncoder.encodeVertexBuffer(bytes, count, stride);
    slices.push(chunk);
    layout.push({ name, type: array.constructor.name, size, count, normalized, length: chunk.length });
  }
  return { bytes: Buffer.concat(slices), layout };
}

function bounds(pos) {
  const lo = [Infinity,Infinity,Infinity], hi = [-Infinity,-Infinity,-Infinity];
  for (let i = 0; i < pos.length; i++) {
    lo[i%3] = Math.min(lo[i%3], pos[i]);
    hi[i%3] = Math.max(hi[i%3], pos[i]);
  }
  return [...lo.map((x, i) => (x + hi[i]) / 2), .5 * Math.hypot(...hi.map((x,i) => x - lo[i]))];
}

// Independent of residency, retain the exact vertices needed for collision
// and the shadow depth pass. UV/normal splits are redundant in these passes.
function contact(pos, pages) {
  const map = new Map(), points = [], indices = [];
  for (const { indices: list } of pages) for (const i of list) {
    const x = pos[i*3], y = pos[i*3+1], z = pos[i*3+2], key = x + ',' + y + ',' + z;
    let id = map.get(key);
    if (id === undefined) {
      map.set(key, id = points.length / 3);
      points.push(x, y, z);
    }
    indices.push(id);
  }
  return pack([{ name: 'position', size: 3, array: Float32Array.from(points) },
    { name: 'index', size: 1, array: Uint32Array.from(indices) }]);
}

export async function packGeometry(source, out, options = {}) {
  const { minimum = 25000, ratio = .34, tolerance = .012, pageTriangles = 36000,
    models = null, mode = 'surface', keepContact = false, maxUpload = 16*1024*1024 } = options;
  if (!Number.isSafeInteger(maxUpload) || maxUpload < 4096) throw new Error('Invalid upload budget');
  const bytes = await readFile(source);
  const dependency = hash(Buffer.concat([bytes, await readFile(new URL(import.meta.url)),
    Buffer.from(JSON.stringify({version, options}))]));
  const cache = new URL(dependency + '.json', out);
  try {
    const report = JSON.parse(await readFile(cache, 'utf8'));
    if (report.dependency !== dependency || report.version !== version) throw new Error('partial bake');
    for (const file of report.files) {
      const bytes = await readFile(new URL(file.name, out));
      if (bytes.length !== file.size || hash(bytes) !== file.name.split('.')[0]) throw new Error('partial bake');
    }
    return report;
  } catch (error) {
    if (error.code !== 'ENOENT' && error.message !== 'partial bake' && !(error instanceof SyntaxError)) throw error;
  }
  await mkdir(out, { recursive: true });
  await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready, MeshoptSimplifier.ready]);
  const doc = await io.readBinary(bytes);
  const root = doc.getRoot(), files = [], groups = [], skipped = {};
  async function save(data, suffix = '.bin') {
    const name = hash(data) + suffix;
    await writeFile(new URL(name, out), data);
    files.push({ name, size: data.length });
    return name;
  }
  const before = new Set(root.listAccessors());
  let triangles = 0, coarse = 0, residentBytes = 0;
  const work = root.listMeshes().flatMap(model => model.listPrimitives().map(prim => ({model,prim})));
  for (const {model,prim} of work) {
    const name = model.getName(), material = prim.getMaterial();
    const nodes = model.listParents().filter(p => p.propertyType === 'Node');
    const protect = nodes.some(n => n.getExtras().virtualGeometry === false) ||
      model.getExtras().virtualGeometry === false || material?.getExtras().virtualGeometry === false;
    const hint = protect ? false : prim.getExtras().virtualGeometry ?? model.getExtras().virtualGeometry;
    const pos = prim.getAttribute('POSITION')?.getArray(), ix = prim.getIndices()?.getArray();
    const count = ix?.length / 3 || (pos?.length || 0) / 9;
    const reason = hint === false || models && !models.includes(name) ? 'protected'
      : !ix || prim.getMode() !== 4 || !(pos instanceof Float32Array) ? 'unsupported layout'
      : prim.listTargets().length || prim.getAttribute('JOINTS_0') ? 'deforming'
      : material && (material.getAlphaMode() !== 'OPAQUE' || material.getExtension('KHR_materials_transmission')
          || material.getEmissiveFactor().some(x => x > 0) || /glass|screen|lamp|strobe/i.test(material.getName())) ? 'optical'
      : count < minimum ? 'small' : null;
    const additive = (hint || mode) === 'parts';
    if (!reason && !additive) {
      const vertexBytes = prim.listSemantics().reduce((n,s) => {
        const attr = prim.getAttribute(s);
        return n + stride(attribute[s] ?? s.toLowerCase(),attr.getElementSize(),attr.getArray());
      },0);
      if (vertexBytes * (pos.length/3) + ix.length*4 > maxUpload) {
        for (const part of bisect(prim,pos,ix,before)) {
          model.addPrimitive(part);
          work.push({ model, prim:part });
        }
        prim.dispose();
        continue;
      }
    }
    triangles += count;
    coarse += count;
    if (reason) { skipped[reason] = (skipped[reason] || 0) + 1; continue; }
    if (keepContact && !additive) throw new Error('Provide an independent collider for ' + name);
    let cut, pages;
    if (additive) {
      ({ cut, pages } = assemblies(pos, ix, tolerance, pageTriangles));
    } else {
      const [reduced, error] = MeshoptSimplifier.simplifyWithAttributes(ix, pos, 3,
        new Float32Array(0), 0, [], boundaryLocks(ix,pos.length/3),
        3 * Math.floor(count * ratio), tolerance, ['LockBorder', 'ErrorAbsolute']);
      cut = reduced;
      pages = [{ indices: ix, error: Math.max(error * 2, tolerance * .25) }];
    }
    if (!cut.length || cut.length > ix.length * .94) {
      skipped.limited = (skipped.limited || 0) + 1;
      continue;
    }
    const base = compact(pos.length/3, cut);
    if (!additive && !base.missing.length) { skipped.shared = (skipped.shared || 0) + 1; continue; }
    const id = groups.length;
    const fields = prim.listSemantics().map(s => {
      const a = prim.getAttribute(s);
      return { key: s, name: attribute[s] ?? s.toLowerCase(), size: a.getElementSize(),
        normalized: a.getNormalized(), array: a.getArray() };
    });
    const details = [];
    for (const page of pages) {
      const extra = additive ? compact(pos.length/3, page.indices) : null;
      const subset = extra?.kept ?? base.missing;
      const streams = fields.map(({ name, size, array, normalized }) =>
        ({ name, size, normalized, array: gather(array, size, subset) }));
      if (!additive) streams.push({ name: 'missing', size: 1, array: Uint32Array.from(base.missing) });
      streams.push({ name: 'index', size: 1, array: extra?.index ?? ix });
      const { bytes, layout } = pack(streams);
      const volume = bounds(additive ? streams.find(s => s.name === 'position').array : pos);
      // Budget four-byte-aligned GPU attributes, including promoted paint
      // and axis streams. A page must fit a single publication.
      const upload = fields.reduce((n,a) =>
        n + (extra ? subset.length : pos.length/3) * stride(a.name,a.size,a.array), page.indices.length * 4);
      if (upload > maxUpload) throw new Error('Oversized connected part: ' + name);
      details.push({ file: await save(bytes), size: bytes.length, layout, volume, error: page.error, upload });
    }
    let proxy;
    if (keepContact && additive) {
      const { bytes, layout } = contact(pos, pages);
      proxy = { file: await save(bytes), layout, size: bytes.length };
      residentBytes += bytes.length;
    }
    groups.push({ id, name, material: material?.getName(), additive, details, proxy,
      triangles: count, coarse: cut.length / 3 });
    prim.setExtras({ ...prim.getExtras(), geometryPage: id });
    const changed = new Map();
    for (const field of fields) {
      const old = prim.getAttribute(field.key);
      if (!changed.has(old)) changed.set(old, old.clone().setArray(gather(field.array, field.size, base.kept)));
      prim.setAttribute(field.key, changed.get(old));
    }
    prim.setIndices(prim.getIndices().clone().setArray(base.index));
    coarse += cut.length / 3 - count;
  }
  if (!groups.length) return { version, dependency, triangles, coarse, skipped, files, groups };
  for (const a of before) {
    if (!a.listParents().some(p => p !== root)) a.dispose();
  }
  doc.createExtension(EXTMeshoptCompression).setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  const result = await io.writeBinary(doc);
  const rootFile = await save(result, '.glb');
  const report = { version, dependency, rootFile, groups, triangles, coarse, skipped,
    originalBytes: bytes.length, residentBytes: residentBytes + result.length,
    totalBytes: files.reduce((s, f) => s + f.size, 0), files };
  const json = JSON.stringify(report);
  await writeFile(cache, json);
  return JSON.parse(json);
}
