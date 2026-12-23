// The scanned stones (src/rock-catalog.js) read straight from their files, for the
// tools and tests that ask only for their shapes and need no page for that. They are
// not in the repository: where they are missing the list is empty.
import { existsSync, readFileSync } from 'node:fs';
import * as THREE from 'three';

const HOME = new URL('../assets/fab/rock/', import.meta.url), WOOD = new Set(['log', 'stump', 'snag', 'stick']);
const TYPES = { 5126: [4, 'getFloat32', Float32Array], 5125: [4, 'getUint32', Uint32Array], 5123: [2, 'getUint16', Uint16Array] }, MANY = { SCALAR: 1, VEC2: 2, VEC3: 3 };

function shapesOf(file) {
  const bytes = readFileSync(file), long = bytes.readUInt32LE(12), json = JSON.parse(bytes.toString('utf8', 20, 20 + long)), view = new DataView(bytes.buffer, bytes.byteOffset + 28 + long);
  const read = (n) => {
    const { bufferView, componentType, type, count, byteOffset = 0 } = json.accessors[n], [size, get, List] = TYPES[componentType], many = MANY[type], pack = json.bufferViews[bufferView], step = pack.byteStride ?? size * many, from = (pack.byteOffset ?? 0) + byteOffset;
    return new THREE.BufferAttribute(List.from({ length: count * many }, (_, i) => view[get](from + Math.floor(i / many) * step + i % many * size, true)), many);
  };
  return json.meshes.flatMap((mesh) => mesh.primitives).map(({ attributes, indices }) => new THREE.BufferGeometry().setAttribute('position', read(attributes.POSITION)).setIndex(read(indices)));
}

/** Those that lie loose or stand out of the ground, as `rock-field.js` holds them: no walls and no litter. */
export function scannedStones() {
  if (!existsSync(new URL('manifest.json', HOME))) return [];
  const { rocks } = JSON.parse(readFileSync(new URL('manifest.json', HOME), 'utf8'));
  return Object.entries(rocks).filter(([, { role, file }]) => role !== 'wall' && role !== 'scatter' && existsSync(new URL(file, HOME))).map(([id, { role, size, file }]) => (
    { id, role, about: { size }, geometries: shapesOf(new URL(file, HOME)), longest: Math.max(...size), footprint: Math.max(size[0], size[2]) / 2, flat: role === 'stick', wood: WOOD.has(role) }));
}
