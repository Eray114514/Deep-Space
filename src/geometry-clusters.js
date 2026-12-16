import { Triangle } from 'three';

// Optional, additive index data. A stale page must never address a new GLB.
export const clusterMagic = 0x56470003; // indexed chart boundaries are locked
export const clusterWords = 12;
const options = new URLSearchParams(globalThis.location?.search);
export const clusterMode = options.get('vg') !== '0';
export const clusterStats = options.has('vgstats') || options.get('vg') === '1';
export const clusterOcclusion = options.get('vg') === '1';
export const clusterSources = new WeakSet();
export const fixedSources = new WeakSet();
export const clusterInputs = new WeakSet();

// Keep a connected panel together when a diagonal splits it into a large
// and a thin triangle. The station exporter splits vertices on hard edges,
// material and chart boundaries. Only use this on such rigid templates.
export function panelMetrics(geometry) {
  const index = geometry.index.array;
  const { position } = geometry.attributes;
  const parent = new Uint32Array(position.count);
  const area = new Float64Array(position.count);
  const top = new Float32Array(position.count).fill(-Infinity);
  for (let i = 0; i < parent.length; i++) parent[i] = i;
  function root(i) {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  }
  for (let i = 0; i < index.length; i += 3) {
    const a = root(index[i]);
    parent[root(index[i+1])] = a;
    parent[root(index[i+2])] = a;
  }
  const panels = new Uint32Array(index.length/3);
  const face = new Triangle();
  for (let i = 0; i < index.length; i += 3) {
    face.setFromAttributeAndIndices(position,index[i],index[i+1],index[i+2]);
    const id = root(index[i]);
    panels[i/3] = id;
    area[id] += face.getArea();
    top[id] = Math.max(top[id],face.a.y,face.b.y,face.c.y);
  }
  return { panels, area, top };
}

export function registerRigidMesh(mesh, fixed = false) {
  if (!clusterMode || !clusterCandidate(mesh)) return;
  const g = mesh.geometry;
  if (fixed) {
    if (!(g.index.array instanceof Uint32Array)) return;
    fixedSources.add(g);
    clusterInputs.add(g.attributes.position);
    clusterInputs.add(g.index);
  }
  clusterSources.add(g);
}

export async function clusterKey(geometry) {
  const hash = async array => {
    const bytes = await crypto.subtle.digest('SHA-256', array);
    return Array.from(new Uint8Array(bytes, 0, 12), n => n.toString(16).padStart(2, '0')).join('');
  };
  const [positions, indices] = await Promise.all([hash(geometry.attributes.position.array), hash(geometry.index.array)]);
  return clusterMagic.toString(16) + '-' + positions + indices;
}

export function clusterCandidate(mesh) {
  const g = mesh.geometry;
  return mesh.isMesh && !mesh.isSkinnedMesh && !mesh.isInstancedMesh && !mesh.morphTargetInfluences
    && !g.groups.length && g.index?.count >= 3 * 45000 && g.index.count <= 3 * 1000000
    && g.attributes.position.isBufferAttribute && g.attributes.position.array instanceof Float32Array
    && g.attributes.position.itemSize === 3 && !g.attributes.position.normalized;
}

export function unpackClusters(buffer, geometry, decoder) {
  const [magic, full, count, length] = new Uint32Array(buffer, 0, 4);
  if (magic !== clusterMagic || full !== geometry.index.count || !count || count > 65535
      || length < full || length > full * 3) throw new Error('Invalid geometry header');
  const records = new Uint32Array(buffer, 16, count * clusterWords);
  const values = new Float32Array(buffer, 16, records.length);
  const indices = new Uint32Array(length);
  decoder.decodeIndexSequence(new Uint8Array(indices.buffer), length, 4, new Uint8Array(buffer, 16 + records.byteLength));
  let total = 0, cursor = 0;
  for (let k = 0; k < records.length; k += clusterWords) {
    const n = records[k + 5], coarse = records[k + 6], far = records[k + 8];
    if (records[k + 4] !== cursor || !n || n > 384 || n % 3 || coarse > n || coarse % 3
        || !Number.isFinite(values[k] + values[k+1] + values[k+2] + values[k+3] + values[k+7])
        || values[k+3] < 0 || values[k+7] < 0 || far % 3 || far > (coarse || n)
        || !Number.isFinite(values[k+9]) || (far && values[k+9] < values[k+7])) throw new Error('Invalid cluster bounds or range');
    total += n;
    cursor += n + coarse + far;
  }
  if (total !== full || cursor !== length) throw new Error('Invalid geometry indices');
  const vertices = geometry.attributes.position.count;
  for (let i = 0; i < length; i++) if (indices[i] >= vertices) throw new Error('Invalid vertex reference');
  return { records, indices, count, full };
}
