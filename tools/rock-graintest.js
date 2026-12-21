// CPU data and material bindings only. No renderer or scan library required.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { bakeRockTile } from '../src/rock-tile.js';
import { buildRockMaterial, disposeRockMaterial } from '../src/rock-grain.js';
import { portStandardMaterial, standardPortable } from '../src/webgpu/world/standard-wgsl.js';

function transferredTile(bedded) {
  const tile = bakeRockTile(bedded);
  const copy = structuredClone(tile, { transfer: [tile.tone.buffer, tile.normals.buffer, tile.rough.buffer] });
  assert.equal(tile.tone.byteLength, 0);
  return copy;
}

// A wrapped boundary is one more texel step. Compare both edges against
// ordinary neighbours instead of requiring duplicate rows at the seam.
function measure(size, sample) {
  let total = 0, squares = 0, alongX = 0, alongY = 0, seamX = 0, seamY = 0;
  for (let i = 0; i < size * size; i++) {
    const v = sample(i);
    total += v;
    squares += v * v;
    if (i % size) alongX += Math.abs(v - sample(i - 1));
    else seamX += Math.abs(v - sample(i + size - 1));
    if (i >= size) alongY += Math.abs(v - sample(i - size));
    else seamY += Math.abs(v - sample(i + size * (size - 1)));
  }
  for (const ratio of [seamX * (size - 1) / alongX, seamY * (size - 1) / alongY]) {
    assert.ok(ratio > .5 && ratio < 1.6, 'abnormal texture boundary: ' + ratio);
  }
  const mean = total / (size * size);
  return { mean, sd: Math.sqrt(squares / (size * size) - mean * mean) };
}

function inspect({ size, tone, normals, rough }) {
  assert.equal(tone.length, 4 * size * size);
  assert.equal(normals.length, tone.length);
  assert.equal(rough.length, 2 * size * size);
  const light = measure(size, i => tone[4*i] / 255);
  const grit = measure(size, i => rough[2*i+1] / 255);
  // Fine flaws and oxidised cement should still read on a directly lit
  // face, where the normal map has almost no effect on brightness.
  assert.ok(light.mean > .90 && light.sd > .065 && light.sd < .11);
  const oxide = measure(size, i => (tone[4*i] - tone[4*i+2]) / 255);
  assert.ok(oxide.sd > .017 && oxide.mean > .02 && oxide.mean < .09);
  assert.ok(grit.mean > .8 && grit.sd > .015);
  const component = j => i => normals[4*i+j] / 127.5 - 1;
  const x = component(0), y = component(1), z = component(2);
  const u = measure(size, x), v = measure(size, y);
  assert.ok(Math.abs(u.mean) < .005 && Math.abs(v.mean) < .005);
  assert.ok(u.sd > .06 && v.sd > .06 && u.sd < .22 && v.sd < .22);
  assert.ok(u.sd / v.sd > .5 && u.sd / v.sd < 2);
  for (let i = 0; i < size * size; i++) {
    assert.ok(z(i) > .5 && Math.abs(x(i)**2 + y(i)**2 + z(i)**2 - 1) < .015);
    assert.ok(rough[2*i+1] >= 180);
  }
  return { light: light.mean, roughness: grit.mean, bytes: tone.length + normals.length + rough.length };
}

const slots = { map: 'tone', normalMap: 'normals', roughnessMap: 'rough' };
const asset = { mean: new THREE.Color(.203, .185, .16) };
const sand = transferredTile(true), lava = transferredTile(false);
const sandstone = inspect(sand), basalt = inspect(lava);
assert.ok(sandstone.roughness > basalt.roughness);
assert.notDeepEqual(sand.normals, lava.normals);
const other = buildRockMaterial(asset, false, lava);
const first = buildRockMaterial(asset, true, sand);
const second = buildRockMaterial(asset, true);
assert.ok(first.isMeshStandardMaterial && first.vertexColors && standardPortable(first));
assert.ok(first.color.equals(asset.mean));
assert.equal(first.metalness, 0);
assert.equal(first.roughnessMap.format, THREE.RGFormat);
portStandardMaterial(first, true);
const port = first.userData.wgslWorld;
assert.ok(port.attributes.some(([name]) => name === 'uv'));
let releases = 0;
for (const [slot, field] of Object.entries(slots)) {
  const map = first[slot];
  assert.equal(map.image.data, sand[field]);
  assert.equal(map, second[slot]);
  assert.notEqual(map, other[slot]);
  assert.equal(port.uniforms[slot].value, map);
  assert.equal(map.wrapS, THREE.RepeatWrapping);
  assert.equal(map.wrapT, THREE.RepeatWrapping);
  assert.equal(map.colorSpace, THREE.NoColorSpace);
  assert.ok(map.generateMipmaps && map.minFilter === THREE.LinearMipmapLinearFilter);
  map.addEventListener('dispose', () => releases++);
}
first.color.multiplyScalar(.76);
first.roughness *= .53;
assert.ok(second.color.equals(asset.mean) && !first.color.equals(asset.mean));
assert.equal(port.uniforms.roughness.value, .53 * second.roughness);
disposeRockMaterial(first);
disposeRockMaterial(first);
assert.equal(releases, 0);
second.dispose();
assert.equal(releases, 3);
const rebuilt = buildRockMaterial(asset, true);
for (const [slot, field] of Object.entries(slots)) {
  assert.notEqual(rebuilt[slot], first[slot]);
  assert.deepEqual(rebuilt[slot].image.data, sand[field]);
  assert.equal(other[slot].image.data, lava[field]);
}
disposeRockMaterial(rebuilt);
disposeRockMaterial(other);
console.log({ sandstone, basalt, releases });
