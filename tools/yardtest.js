// Geometry contracts of Zhenhai, on the packed files the game loads: whole
// meshes, an empty berth, a clear way out and leaves that clear the portal.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { D04 } from '../src/station/port.js';
import { ZhenhaiYard, decodeYard, yardShell, yardTrim } from '../src/station/zhenhai.js';
import { stationTrim } from '../src/station/tianque.js';
import { decodeAssemblies } from '../src/station/exterior.js';
import { Districts } from '../src/station/districts.js';
import { Fittings } from '../src/station/fittings.js';
import { FarLamps, farLit } from '../src/station/far-lamps.js';
import { portPulseRange } from '../src/station/contact.js';

const v = (...a) => new THREE.Vector3(...a);
const read = async path => { const f = await readFile(new URL('../assets/' + path, import.meta.url)); return f.buffer.slice(f.byteOffset, f.byteOffset + f.length); };
const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
const files = await Promise.all([...yardShell, ...yardTrim].map(name => read('zhenhai/zhenhai-' + name + '.glb')));
const layers = await decodeYard(files, material);
const meshes = layers.flatMap(({ root }) => root.children);
const find = name => meshes.find(m => m.name === name);
const gate = find('Gate_Trim').position.clone(), leaves = [find('DoorUpper_Trim'), find('DoorLower_Trim')];
assert.equal(stationTrim.includes('districts'), false, 'the catalogue is loaded once for both ports');

// Whole meshes, and a list of their triangles near the berth and its fairway.
const planet = { posUniv: v(), R: 1, frameOrientation: new THREE.Quaternion(), localPositionToWorld: (p, out) => out.copy(p) };
const yard = new ZhenhaiYard(planet, 0);
const { position, quaternion } = yard.gatePose('D04');
assert.ok(position.equals(gate) && quaternion.angleTo(new THREE.Quaternion()) < 1e-9);
const berth = new THREE.Matrix4().makeTranslation(...gate.toArray().map(x => -x));
let triangles = 0;
const span = new THREE.Box3(), a = v(), b = v(), c = v();
for (const mesh of meshes) {
  const { attributes, index } = mesh.geometry;
  // The sheet each corner lies on, for the seams of the finish.
  const axis = attributes.aAxis;
  assert.ok(axis.itemSize === 4 && axis.normalized && axis.array.every((value, i) => i % 4 !== 3 || (value >= -4 && value <= 5)), mesh.name);
  if (/_Shell$|^Door/.test(mesh.name)) assert.equal(axis.array.some((value, i) => i % 4 === 3 && value), !mesh.name.startsWith('Door'), mesh.name);
  for (const attr of Object.values(attributes)) assert.ok(attr.array.every(Number.isFinite), mesh.name + ' has a non-finite vertex');
  mesh.updateMatrixWorld();
  mesh.geometry.computeBoundingBox();
  span.union(mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld));
  triangles += index.count / 3;
}
assert.ok(span.min.length() < yard.reach && span.max.length() < yard.reach + 30000, 'the yard outgrew its reach');
const far = Math.max(...meshes.map(({ geometry, position: at }) => { const p = geometry.attributes.position; let m = 0; for (let i = 0; i < p.count; i++) m = Math.max(m, a.fromBufferAttribute(p, i).add(at).length()); return m; }));
console.log('Yard', { triangles, span: span.getSize(v()).toArray().map(Math.round), far: Math.round(far) });
assert.ok(far < yard.reach - 1000);

// Volumes in berth axes that must hold nothing: [label, min, max, parts left out].
const { min, max } = D04.reserve, cone = z => Math.min(380, .58 * z) * .72;
const door = /^Door/;
const volumes = [
  ['reserve', min, max, door],
  ['portal', [-49.9, -15.9, -1.2], [49.9, 15.9, 0], door],
  ['way out', [-46, -13, 4], [46, 15, 210]],
  ['fairway', [-60, -34, 230], [60, 40, 8600]],
  ...[320, 380, 440, 520, 640].map(z => ['capture cone', [-.36 * z, -30, z], [.36 * z, cone(z), z + 60]]),
];
const box = new THREE.Box3(), part = new THREE.Box3(), triangle = new THREE.Triangle(), m = new THREE.Matrix4();
function* inside(mesh) {
  m.multiplyMatrices(berth, mesh.matrixWorld);
  part.copy(mesh.geometry.boundingBox).applyMatrix4(m);
  const near = volumes.filter(([, lo, hi, but]) => !but?.test(mesh.name) && box.set(v(...lo), v(...hi)).intersectsBox(part));
  if (!near.length) return;
  const boxes = near.map(([label, lo, hi]) => [label, new THREE.Box3(v(...lo), v(...hi))]);
  const { attributes: { position: pos }, index: { array: ix } } = mesh.geometry;
  for (let i = 0; i < ix.length; i += 3) {
    triangle.setFromAttributeAndIndices(pos, ix[i], ix[i + 1], ix[i + 2]);
    for (const p of [triangle.a, triangle.b, triangle.c]) p.applyMatrix4(m);
    for (const [label, volume] of boxes) if (volume.intersectsTriangle(triangle)) yield [label, triangle.getMidpoint(v()).toArray().map(Math.round)];
  }
}
for (const mesh of meshes) for (const [label, at] of inside(mesh)) assert.fail(`${label} blocked by ${mesh.name} at ${at}`);

// The leaves meet, and leave the whole aperture when they have run.
{
  const [upper, lower] = leaves.map(leaf => leaf.geometry.boundingBox);
  assert.ok(upper.min.y < .5 && lower.max.y > -.5 && upper.min.y > -1.5, 'the leaves meet on the centre line');
  assert.ok(upper.min.x < -49.9 && upper.max.x > 49.9);
  assert.ok(upper.min.y + 16.3 > 15.4 && lower.max.y - 16.3 < -15.4, 'open leaves clear the portal');
}

// What is repeated over the yard keeps the same ways clear.
const catalogue = await Promise.all(['districts', 'kit'].map(name => read('station/' + name + '.glb')));
const templates = (await decodeAssemblies(catalogue, material, 'Catalogue')).flatMap(layer => layer.templates);
const districts = new Districts(templates, await read('zhenhai/zhenhai-districts.bin'));
const fittings = new Fittings(templates, await read('zhenhai/zhenhai-kit.bin'));
const kept = volumes.map(([label, lo, hi]) => [label, new THREE.Box3(v(...lo), v(...hi))]);
let bays = 0;
for (const cells of districts.cells) for (const cell of cells.values()) for (const { offset, matrix } of cell.parts) {
  bays++;
  if (a.setFromMatrixPosition(matrix).distanceToSquared(gate) > 14000 ** 2) continue;
  for (let j = 0; j < 3; j++) {
    const g = districts.contactGeometry[offset + j];
    if (!g.boundingBox) g.computeBoundingBox();
    part.copy(g.boundingBox).applyMatrix4(m.multiplyMatrices(berth, matrix));
    for (const [label, volume] of kept) assert.ok(!part.intersectsBox(volume), `${label} blocked by ${districts.batches[offset + j].name} at ${part.getCenter(b).toArray().map(Math.round)}`);
  }
}
const placed = new THREE.Matrix4();
for (let i = 0; i < fittings.kind.length; i++) {
  placed.fromArray(fittings.matrices, i * 16);
  for (const j of [3, 7, 11]) placed.elements[j] = 0;
  placed.elements[15] = 1;
  const { batches, shape } = fittings.kinds[fittings.kind[i]];
  part.copy((shape ?? batches[1].geometry).boundingBox).applyMatrix4(m.multiplyMatrices(berth, placed));
  for (const [label, volume] of kept) assert.ok(!part.intersectsBox(volume), `${label} blocked by ${batches[1].name} at ${part.getCenter(b).toArray().map(Math.round)}`);
}
console.log('Repeated', { bays, fittings: fittings.kind.length });
assert.ok(bays > 20000 && fittings.kind.length > 3000);

// Points of light stand in for the lamps from afar, and hold just their light.
{
  const lamps = new FarLamps(await read('zhenhai/zhenhai-lamps.bin'), { uniforms: {} });
  const held = lamps.frames.reduce((sum, { geometry: { attributes: { aLamp } } }) => { for (let i = 0; i < aLamp.count; i++) sum += aLamp.getW(i); return sum; }, 0);
  let lit = 0;
  for (const { name, geometry: { attributes: { position: pos, aCoat }, index } } of layers[1].root.children) for (let i = 0; i < index.count; i += 3) {
    const w = aCoat.getW(index.getX(i));
    if (w < -.5 && w > -11.4) assert.ok(!farLit.test(name), name);
    if (w > -40) continue;
    [a, b, c].forEach((p, k) => p.fromBufferAttribute(pos, index.getX(i + k)));
    lit += b.sub(a).cross(c.sub(a)).length() / 2;
  }
  assert.ok(Math.abs(held / lit - 1) < .01, 'run tools/blender/zhenhai/pack.mjs lamps: ' + held + ' of ' + lit);
}

// The proximity estimate: near walls it is small, on the fairway it is not
// zero, and nothing of the outline stands outside its boxes.
yard.bounds = new Float32Array(await read('zhenhai/zhenhai-bounds.bin'));
const clear = p => yard.clearance(p.clone().applyQuaternion(yard.group.quaternion).add(yard.posUniv));
assert.ok(clear(v(0, 0, 0)) < 10 && clear(v(60000, 0, 0)) > 15000);
for (const mesh of layers[0].root.children) {
  const p = mesh.geometry.attributes.position;
  for (let i = 0; i < p.count; i += 997) assert.ok(clear(a.fromBufferAttribute(p, i)) < 3, mesh.name);
}
let least = Infinity;
const legs = D04.fairway.map(({ pos }) => v(...pos).add(gate));
const ray = new THREE.Raycaster();
for (let i = 1; i < legs.length; i++) {
  ray.set(legs[i - 1], b.copy(legs[i]).sub(legs[i - 1]).normalize());
  ray.far = legs[i].distanceTo(legs[i - 1]);
  const [hit] = ray.intersectObjects(meshes, false);
  assert.ok(!hit, `the arrival flies into ${hit?.object.name} at ${hit?.point.toArray().map(Math.round)}`);
  if (i > 2) continue;
  for (let k = 0; k <= 40; k++) least = Math.min(least, clear(a.lerpVectors(legs[i - 1], legs[i], k / 40)));
}
console.log('Arrival keeps', Math.round(least), 'm from the yard');

// A voyage picked right off the gate needs a straight way past all of it.
{
  Object.assign(yard, { structure: layers[0], services: layers[1], districts, fittings, elapsed: 0 });
  const nav = { pos: v(), vel: v(), quat: new THREE.Quaternion().setFromAxisAngle(v(0, 1, 0), Math.PI).premultiply(yard.group.quaternion) };
  const length = yard.reach * 1.4;
  for (const [x, y, z] of [[0, 0, 330], [-60, 25, 450], [70, 35, 620], [0, 0, 1000], [0, 0, 8000], [0, 0, 24000]]) {
    nav.pos.set(x, y, z).add(gate).applyQuaternion(yard.group.quaternion).add(yard.posUniv);
    const open = D04.exits.some(way => portPulseRange(yard, nav, v(...way).normalize().applyQuaternion(yard.group.quaternion), length, false, 'step') >= length);
    assert.ok(open, 'no way out for a voyage from ' + [x, y, z]);
  }
}
console.log('Zhenhai geometry OK');
