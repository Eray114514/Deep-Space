// Materials own their wetness and tint. Geometry variants of one rock
// family share all three detail textures until the last material retires.
import * as THREE from 'three';
import { bakeRockTile, roughnessLevels } from './rock-tile.js';

const families = new Map();
const owners = new WeakMap();

function texture(name, size, bytes, format = THREE.RGBAFormat) {
  const map = new THREE.DataTexture(bytes, size, size, format);
  map.name = name;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2, 2);
  map.generateMipmaps = true;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.anisotropy = 4;
  map.needsUpdate = true;
  return map;
}

function createFamily(bedded, tile) {
  const count = tile?.size ** 2;
  if (tile?.bedded !== bedded || !count || tile.tone?.length !== 4 * count
      || tile.normals?.length !== 4 * count || tile.rough?.length !== 2 * count) {
    tile = bakeRockTile(bedded);
  }
  const { size, tone, normals, rough } = tile;
  const name = bedded ? 'sandstone' : 'basalt';
  const roughnessMap = texture(name + ' weathering', size, rough, THREE.RGFormat);
  if (THREE.MathUtils.isPowerOfTwo(size)) {
    roughnessMap.mipmaps = tile.roughMips ?? roughnessLevels(rough, size);
    roughnessMap.generateMipmaps = false;
  }
  return { bedded, users: 0,
    map: texture(name + ' grain', size, tone),
    normalMap: texture(name + ' relief', size, normals),
    roughnessMap };
}

function release({ target }) {
  const family = owners.get(target);
  target.removeEventListener('dispose', release);
  owners.delete(target);
  if (--family.users) return;
  families.delete(family.bedded);
  family.map.dispose();
  family.normalMap.dispose();
  family.roughnessMap.dispose();
}

export function buildRockMaterial(asset, bedded, tile) {
  const key = Boolean(bedded);
  let family = families.get(key);
  if (!family) {
    family = createFamily(key, tile);
    families.set(key, family);
  }
  const material = new THREE.MeshStandardMaterial({
    color: asset.mean, vertexColors: true, roughness: 1, metalness: 0,
    map: family.map, normalMap: family.normalMap, roughnessMap: family.roughnessMap,
  });
  family.users++;
  owners.set(material, family);
  material.addEventListener('dispose', release);
  return material;
}

export function disposeRockMaterial(material) {
  if (owners.has(material)) material.dispose();
}
