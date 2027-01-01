// The living ring and the lift as they ship, without a browser:
//   node tools/habitattest.js [--moving]     (--moving also sweeps every moving part, a minute or two)
// Budgets and streams, tables that two languages share, ways to walk, moving parts over
// their whole travel, things that must not float, the clock of the ride, and room for
// the car behind the door of L1 in A01.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { FINISH } from '../src/station/habitat/finish-wgsl.js';
import { PLACES } from '../src/station/habitat/page.js';
import * as ride from '../src/station/habitat/ride.js';
import { free } from '../src/station/habitat/walk.js';

const root = new URL('../', import.meta.url), at = (p) => new URL(p, root), read = (p) => readFileSync(at(p), 'utf8'), MB = 2 ** 20;
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const failures = [], check = (ok, text) => { if (!ok) { failures.push(text); console.log('  FAIL', text); } };

/** Triangles of a package in its own frame: { name: { p: Float32Array of corners, fin } }. */
async function open(file) {
  const raw = readFileSync(at(file)), gltf = await loader.parseAsync(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength), ''); gltf.scene.updateMatrixWorld(true);
  const meshes = {}; let triangles = 0;
  for (const mesh of gltf.scene.children.filter((o) => o.isMesh)) {
    const { position, _info, color } = mesh.geometry.attributes, index = mesh.geometry.index, n = index.count, p = new Float32Array(n * 3), fin = new Uint8Array(n / 3), v = new Vector3();
    for (let i = 0; i < n; i++) { const k = index.getX(i); v.fromBufferAttribute(position, k).applyMatrix4(mesh.matrixWorld); p[i * 3] = v.x; p[i * 3 + 1] = v.y; p[i * 3 + 2] = v.z; if (i % 3 === 0) fin[i / 3] = _info ? Math.round(_info.getX(k) * 255) : Math.round(color.getW(k) * 255) >> 4; }
    meshes[mesh.name] = { p, fin, geometry: mesh.geometry }; triangles += n / 3;
  }
  return { meshes, triangles, data: gltf.scene.userData, bytes: raw.byteLength };
}

/** Triangles in cells, to ask for those in a box. */
class Cells {
  constructor(size = .12) { this.size = size; this.map = new Map(); this.list = []; }
  add(p, skip) { for (let i = 0; i < p.length; i += 9) { if (skip?.(i / 9)) continue; const t = p.subarray(i, i + 9), id = this.list.length; this.list.push(t); this.each(...bounds(t), (key) => { const c = this.map.get(key); if (c) c.push(id); else this.map.set(key, [id]); }); } return this; }
  each(lo, hi, f) { const s = this.size; for (let x = Math.floor(lo[0] / s); x <= Math.floor(hi[0] / s); x++) for (let y = Math.floor(lo[1] / s); y <= Math.floor(hi[1] / s); y++) for (let z = Math.floor(lo[2] / s); z <= Math.floor(hi[2] / s); z++) f(((x + 512) * 1024 + y + 512) * 1024 + z + 512); }
  near(lo, hi) { const found = new Set(); this.each(lo, hi, (key) => { for (const id of this.map.get(key) ?? []) found.add(id); }); return [...found].map((id) => this.list[id]).filter((t) => { const [a, b] = bounds(t); return a[0] <= hi[0] && b[0] >= lo[0] && a[1] <= hi[1] && b[1] >= lo[1] && a[2] <= hi[2] && b[2] >= lo[2]; }); }
}
const bounds = (t) => [[Math.min(t[0], t[3], t[6]), Math.min(t[1], t[4], t[7]), Math.min(t[2], t[5], t[8])], [Math.max(t[0], t[3], t[6]), Math.max(t[1], t[4], t[7]), Math.max(t[2], t[5], t[8])]];
/** Where the segment a-b goes through a triangle, 0..1, or -1. */
function pierce(a, b, t) {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e = [t[3] - t[0], t[4] - t[1], t[5] - t[2]], f = [t[6] - t[0], t[7] - t[1], t[8] - t[2]];
  const h = [d[1] * f[2] - d[2] * f[1], d[2] * f[0] - d[0] * f[2], d[0] * f[1] - d[1] * f[0]], det = e[0] * h[0] + e[1] * h[1] + e[2] * h[2]; if (Math.abs(det) < 1e-12) return -1;
  const s = [a[0] - t[0], a[1] - t[1], a[2] - t[2]], u = (s[0] * h[0] + s[1] * h[1] + s[2] * h[2]) / det; if (u < 0 || u > 1) return -1;
  const q = [s[1] * e[2] - s[2] * e[1], s[2] * e[0] - s[0] * e[2], s[0] * e[1] - s[1] * e[0]], v = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) / det; if (v < 0 || u + v > 1) return -1;
  const w = (f[0] * q[0] + f[1] * q[1] + f[2] * q[2]) / det; return w >= 0 && w <= 1 ? w : -1;
}
const corners = (t) => [[t[0], t[1], t[2]], [t[3], t[4], t[5]], [t[6], t[7], t[8]]];
const crossed = (a, b) => { const p = corners(a), q = corners(b); for (let i = 0; i < 3; i++) { if (pierce(p[i], p[(i + 1) % 3], b) >= 0) return p[i]; if (pierce(q[i], q[(i + 1) % 3], a) >= 0) return q[i]; } return null; };
/** Does a triangle reach into a box? Cut it by the six faces. */
function reaches(t, lo, hi) {
  let poly = corners(t);
  for (let a = 0; a < 3; a++) for (const [s, m] of [[1, lo[a]], [-1, -hi[a]]]) { const out = []; for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length], x = s * p[a] - m, y = s * q[a] - m; if (x >= 0) out.push(p); if (x * y < 0) { const k = x / (x - y); out.push([0, 1, 2].map((c) => p[c] + (q[c] - p[c]) * k)); } } poly = out; if (poly.length < 3) return false; }
  return true;
}
/** Two triangles in one plane (coordinates u, w): do they share ground, by more than a millimetre? */
function overlap(s, t, u, w) {
  for (const [a, b] of [[s, t], [t, s]]) for (let i = 0; i < 3; i++) { const j = (i + 1) % 3, x = a[i * 3 + u], y = a[i * 3 + w]; let nx = a[j * 3 + w] - y, ny = x - a[j * 3 + u]; const l = Math.hypot(nx, ny) || 1; nx /= l; ny /= l;
    const d = (q) => [0, 1, 2].map((k) => (q[k * 3 + u] - x) * nx + (q[k * 3 + w] - y) * ny), A = d(a), B = d(b); if (Math.min(Math.max(...A), Math.max(...B)) - Math.max(Math.min(...A), Math.min(...B)) < .001) return false; }
  return true;
}
const round = (p) => p.map((v) => +v.toFixed(3)).join(', ');

// ---- budgets, streams
const from = process.env.HABITAT ?? 'assets/station';                // HABITAT=<folder>: a package that is not installed yet
const home = await open(`${from}/habitat.glb`), lift = await open(`${from}/lift.glb`);
console.log('habitat.glb', (home.bytes / MB).toFixed(2), 'MiB', home.triangles, 'triangles · lift.glb', (lift.bytes / MB).toFixed(2), 'MiB', lift.triangles, 'triangles');
check(home.bytes <= 18 * MB, 'habitat.glb over 18 MiB'); check(lift.bytes <= 5 * MB, 'lift.glb over 5 MiB');
const size = (names, pack) => names.reduce((s, n) => s + (pack.meshes[n]?.p.length ?? 0) / 9 + (pack.meshes[n + 'Glass']?.p.length ?? 0) / 9, 0);
const cabinParts = ['Cabin', 'CabinDoor', 'Shade', 'LockerDoor', 'Chair', 'QuiltOff'], hallParts = ['Hall', 'CabinDoorOut', 'Outside', 'LandingUp', 'LandingLow'], carParts = ['Car', 'CarDoorUp', 'CarDoorLow'];
for (const [names, pack, most, text] of [[cabinParts, home, 520e3, 'cabin'], [hallParts, home, 530e3, 'corridor and lookout'], [carParts, lift, 120e3, 'car'], [['ShaftShut'], lift, 98e3, 'shut shaft'], [['ShaftDoor'], lift, 104e3, 'shaft with a landing'], [['ShaftOpen'], lift, 46e3, 'open shaft']]) {
  if (names[0] === 'ShaftDoor' && !lift.meshes.ShaftDoor) { console.log('  no landings in the shaft of this package'); continue; }
  const n = size(names, pack); console.log(' ', text, n, 'triangles'); check(n > 0 && n <= most, `${text}: ${n} triangles, at most ${most}`);
}
const added = ['habitat-probe.jpg', 'habitat-photo.jpg'].reduce((s, f) => s + statSync(at('assets/station/' + f)).size, 0); check(added < 6 * MB, 'new pictures over 6 MiB');
for (const pack of [home, lift]) for (const [name, { geometry: g }] of Object.entries(pack.meshes)) {
  const zone = Object.entries({ Cabin: cabinParts, Hall: hallParts, Car: carParts, Shaft: ['ShaftShut', 'ShaftDoor', 'ShaftOpen'] }).find(([, list]) => list.includes(name.replace(/Glass$/, '')))?.[0];
  check(zone, 'unknown node ' + name); if (!zone) continue;
  for (let i = 0; i < pack.data.groups[zone].length; i++) check(g.attributes['_light' + i]?.count === g.attributes.position.count, `${name}: no light ${i}`);
  check(pack.data.ranges[name], name + ' has no ranges'); check(g.attributes._sheet && g.attributes._info && g.attributes.color, name + ' lacks a stream');
}

// ---- tables that Python and the game share
const names = read('tools/blender/tianque/habitat/surfaces.py').match(/^NAMES = \(([\s\S]*?)\)/m)[1].match(/'(\w+)'/g).map((s) => s.slice(1, -1));
assert.deepEqual(Object.keys(FINISH), names, 'finishes of surfaces.py and finish-wgsl.js');
const table = read('tools/blender/tianque/habitat/habplan.py').match(/^PAGE = \{([\s\S]*?)^\}/m)[1], places = Object.fromEntries([...table.matchAll(/'([\w.]+)': \(([\d, ]+)\)/g)].map((m) => [m[1], m[2].split(',').map(Number)]));
assert.deepEqual(Object.fromEntries(Object.entries(PLACES).sort()), Object.fromEntries(Object.entries(places).sort()), 'places on the page');
for (const [a, [x, y, w, h]] of Object.entries(places)) for (const [b, [X, Y, W, H]] of Object.entries(places)) if (a < b) check(x + w <= X || X + W <= x || y + h <= Y || Y + H <= y, `places ${a} and ${b} overlap`);
for (const dir of ['src/station/habitat', 'tools/blender/tianque/habitat']) for (const f of readdirSync(at(dir))) if (/\.(js|py|mjs)$/.test(f)) check(!/Math\.random|[A-Z]:\\\\?Users|random\.random\(\)|time\.time\(\)/.test(read(dir + '/' + f)), `${f}: chance or a private path`);

// ---- anchors and moving parts by name
const anchors = { ...home.data.anchors, ...lift.data.anchors }, moves = { ...home.data.moves, ...lift.data.moves };
for (const name of ['wrist.cradle', 'screen', 'photo.old', 'helmet', 'plate.cabin', 'plate.next', 'plate.left', 'plate.lift', 'landing.call', 'car.screen', 'car.button.ring', 'car.button.a01', 'wake.eye', 'bed.sit', 'bed.stand', ...Array.from({ length: 12 }, (_, i) => 'photo.' + i), ...Array.from({ length: 8 }, (_, i) => 'shelf.' + i)]) check(anchors[name]?.at?.length === 3, 'no anchor ' + name);
for (const name of ['LandingUp', 'LandingLow', 'CarDoorUp', 'CarDoorLow', 'CabinDoor', 'Shade', 'LockerDoor', 'QuiltOff', 'Chair']) { check(moves[name], 'no travel for ' + name); check((home.meshes[name] ?? lift.meshes[name]), 'no part ' + name); }

// ---- ways to walk: free from the ankle to over the head
const still = new Cells(.25); for (const [name, m] of Object.entries(home.meshes)) if (!moves[name] && name !== 'Outside') still.add(m.p);
const blocks = Object.values(home.data.blocks), covered = (x, z) => blocks.some((b) => x > b[0] - .02 && x < b[2] + .02 && z > b[1] - .02 && z < b[3] + .02);
let stopped = 0;
for (const [zone, list] of Object.entries(home.data.walk)) for (const [x0, z0, x1, z1] of list) for (let x = x0 + .1; x < x1 - .05; x += .2) for (let z = z0 + .1; z < z1 - .05; z += .2) {
  if (covered(x, z) || zone === 'landing') continue; const lo = [x - .1, .06, z - .1], hi = [x + .1, 1.98, z + .1], hit = still.near(lo, hi).find((t) => reaches(t, lo, hi)); if (hit && stopped++ < 6) check(false, `${zone} way blocked near ${round([x, 1, z])} by ${round(corners(hit)[0])}`);
}
const floor = (cells, x, z, y = .5) => { let best = Infinity; for (const t of cells.near([x - .001, y - 1, z - .001], [x + .001, y, z + .001])) { const k = pierce([x, y, z], [x, y - 1, z], t); if (k >= 0) best = Math.min(best, k); } return y - best; };
for (const [zone, list] of Object.entries(home.data.walk)) for (const [x0, z0, x1, z1] of list) for (let x = x0; x <= x1; x += .31) for (let z = z0; z <= z1; z += .31) { if (covered(x, z) || zone === 'landing') continue; const y = floor(still, x, z); check(Math.abs(y) < .045, `${zone}: floor at ${round([x, y, z])}`); }

// from the bed to the lift, as one walks: fifteen steps at most
const plan = { walk: { ...home.data.walk, ...lift.data.walk }, blocks: home.data.blocks, bent: home.data.bent }, open_ = { cabin: 1, landing: 1, car: 1 };
{ const cell = .1, key = (i, j) => i * 4096 + j, start = home.data.anchors['bed.stand'].at, goal = [0, 1.0], from = [Math.round(start[0] / cell), Math.round(start[2] / cell)], far = new Map([[key(...from), 0]]), queue = [[0, ...from]]; let long = Infinity;
  while (queue.length) { queue.sort((a, b) => a[0] - b[0]); const [d, i, j] = queue.shift(); if (d > far.get(key(i, j))) continue; if (Math.hypot(i * cell - goal[0], j * cell - goal[1]) < .12) { long = d; break; } for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) { if (!a && !b) continue; const e = d + cell * Math.hypot(a, b), k = key(i + a, j + b); if (e < (far.get(k) ?? Infinity) && free(plan, (i + a) * cell, (j + b) * cell, open_)) { far.set(k, e); queue.push([e, i + a, j + b]); } } }
  console.log('  from the bed into the car', long.toFixed(1), 'm,', Math.ceil(long / .72), 'steps'); check(long / .72 <= 15.5, `${long.toFixed(1)} m from bed to lift`); check(!free(plan, 4.4, -2.5, { ...open_, cabin: 0 }), 'one walks through the shut door'); }

// ---- things that stand must stand
const whole = new Cells(.12); for (const [name, m] of Object.entries(home.meshes)) if (name !== 'Outside') whole.add(m.p);
// (what carries a thing faces up; the underside of the thing itself faces down)
const faceUp = (t) => (t[5] - t[2]) * (t[6] - t[0]) - (t[3] - t[0]) * (t[8] - t[2]) > 0;
for (const [name, [x, y, z]] of Object.entries(home.data.rests ?? {})) {
  let gap = Infinity; for (const t of whole.near([x - .001, y - .3, z - .001], [x + .001, y + .004, z + .001])) { const k = pierce([x, y + .004, z], [x, y - .3, z], t); if (k >= 0 && faceUp(t)) gap = Math.min(gap, Math.abs(y - (y + .004 - .304 * k))); }
  check(gap <= .0016, `${name} floats ${(gap * 1000).toFixed(1)} mm`);
}

// ---- the ride
{ const { gone, speedAt, LENGTH, TIMES, MODULE, daylight, leaf, shaftAt } = ride; let last = 0, bright = 0, worst = 0, before = 0;
  for (let t = 0; t <= TIMES.ride + 1e-9; t += .01) { const m = gone(t); check(m >= last - 1e-9, 'the car goes back at ' + t.toFixed(2)); last = m; if (daylight(m) > .5) bright += .01; const v = speedAt(t); worst = Math.max(worst, Math.abs(v - before) / .01); before = v; }
  check(Math.abs(gone(0)) < 1e-9 && Math.abs(gone(TIMES.ride) - LENGTH) < 1e-6, 'the ride does not end at the landing'); check(LENGTH % MODULE === 0, 'landings out of step with the shaft'); check(Math.abs(bright - 3) < .7, `daylight for ${bright.toFixed(1)} s`); check(worst < 4.6, `speeds up by ${worst.toFixed(1)} m/s2`);
  check(leaf(0, 1) === 0 && Math.abs(leaf(1, 1) - 1) < 1e-9, 'a leaf does not reach its ends'); for (const m of [0, 11.4, 30, LENGTH]) { const rows = shaftAt(m); check(Math.min(...rows.map((r) => r.y)) < -5 && Math.max(...rows.map((r) => r.y)) + MODULE > 7, 'the shaft ends in view at ' + m); }
  for (const m of [0, LENGTH]) check(shaftAt(m).find((r) => r.y <= 0 && r.y + MODULE > 0).kind === 'door', 'no landing across the shaft where the car stops at ' + m);
  console.log('  ride', TIMES.ride, 's,', LENGTH, 'm, top speed', ride.SPEED.toFixed(2), 'm/s, daylight', bright.toFixed(1), 's'); }

// ---- A01: the way to L1, and room for the car behind its door
{ const stores = await open('assets/station/interior.glb'), deck = await open('assets/station/hangar.glb'), g = new Cells(.4), v = (x, y, z) => [x, y - 22, z];
  for (const [name, m] of Object.entries(stores.meshes)) if (!name.startsWith('Lift')) g.add(m.p); for (const m of Object.values(deck.meshes)) g.add(m.p, (i) => m.p[i * 9 + 2] > -174);
  check(stores.meshes.LiftUp && stores.meshes.LiftLow, 'the leaves of L1 are not parts of their own');
  const clear = (label, lo, hi) => { const hit = g.near(lo, hi).find((t) => reaches(t, lo, hi)); check(!hit, `${label} blocked near ${hit && round(corners(hit)[0])}`); };
  clear('way to L1', v(6.2, .06, -189.75), v(10.4, 2.0, -187.75)); clear('before L1', v(8.85, .06, -187.8), v(10.25, 2.0, -184.62)); clear('through the door of L1', v(8.93, .03, -184.7), v(10.17, 1.95, -184.2)); clear('the top of that door', v(9.15, 1.95, -184.7), v(9.95, 2.18, -184.2));      // (its upper corners are cut off)
  // the car stands in the wall of the stores. The shaft is larger and lies where the flight deck and the lock are: home.js hides those from inside the car
  let wide = 0, deep = 0; for (const [name, m] of Object.entries(lift.meshes)) if (name.startsWith('Car')) for (let i = 0; i < m.p.length; i += 3) { wide = Math.max(wide, Math.abs(m.p[i])); deep = Math.max(deep, m.p[i + 2]); }
  console.log('  the car reaches', wide.toFixed(2), 'm to the side,', deep.toFixed(2), 'm back'); const only = new Cells(.4); for (const [name, m] of Object.entries(stores.meshes)) if (!name.startsWith('Lift')) only.add(m.p);
  const lo = v(9.55 - wide, -.3, -184.5 + .235), hi = v(9.55 + wide, 2.9, -184.5 + deep), hit = only.near(lo, hi).find((t) => reaches(t, lo, hi)); check(!hit, `room for the car blocked near ${hit && round(corners(hit)[0])}`); }

// ---- the shaft goes by at seven metres a second: no two colours in one plane, they flicker
for (const name of ['ShaftShut', 'ShaftDoor', 'ShaftOpen'].filter((n) => lift.meshes[n])) for (const axis of [0, 1, 2]) {
  const { p } = lift.meshes[name], color = lift.meshes[name].geometry.attributes.color, index = lift.meshes[name].geometry.index, [u, w] = [0, 1, 2].filter((i) => i !== axis), planes = new Map(); let hits = 0, where = '';
  for (let i = 0; i < p.length; i += 9) { const d = [p[i + axis], p[i + 3 + axis], p[i + 6 + axis]]; if (Math.max(...d) - Math.min(...d) > .0006) continue;
    const e = (q, r) => p[i + 3 * q + r] - p[i + r], side = Math.sign(e(1, u) * e(2, w) - e(1, w) * e(2, u)), c = index ? index.getX(i / 3) : i / 3, span = (q) => [Math.min(p[i + q], p[i + 3 + q], p[i + 6 + q]), Math.max(p[i + q], p[i + 3 + q], p[i + 6 + q])];
    const key = Math.round(d[0] / .0008) + '|' + side, face = { at: d[0], u: span(u), w: span(w), c: [color.getX(c), color.getY(c), color.getZ(c)].map((q) => q.toFixed(2)).join(), t: p.slice(i, i + 9) };
    for (const o of planes.get(key) ?? []) { if (o.c === face.c) continue; const a = Math.min(o.u[1], face.u[1]) - Math.max(o.u[0], face.u[0]), b = Math.min(o.w[1], face.w[1]) - Math.max(o.w[0], face.w[0]); if (a < .01 || b < .01 || !overlap(o.t, face.t, u, w)) continue; hits++; where ||= `${'xyz'[axis]} ${face.at.toFixed(3)}, ${'xyz'[u]} ${Math.max(o.u[0], face.u[0]).toFixed(2)}, ${'xyz'[w]} ${Math.max(o.w[0], face.w[0]).toFixed(2)}`; }
    if (!planes.has(key)) planes.set(key, []); planes.get(key).push(face); }
  check(!hits, `${name}: ${hits} pairs of faces share a plane, first at ${where}`);
}

// ---- moving parts over their whole travel
if (process.argv.includes('--moving')) {
  const STILL = new Set(['LockerDoor', 'Chair']), UNDER = -.05;      // what the game never moves; and where the car's floor hides the slot its lower door sinks into
  const soft = new Set([FINISH.seal, FINISH.felt, FINISH.glass]), all = { ...home.meshes, ...lift.meshes }, set = { Cabin: new Cells(.06), Lift: new Cells(.06) };
  for (const [name, m] of Object.entries(home.meshes)) if (!moves[name]) for (const c of Object.values(set)) c.add(m.p, (i) => soft.has(m.fin[i]));
  for (const [name, m] of Object.entries(lift.meshes)) if (!moves[name] && name.startsWith('Car')) set.Lift.add(m.p, (i) => soft.has(m.fin[i]));
  for (const [name, move] of Object.entries(moves)) { if (!move.slide && !move.turn || STILL.has(name)) continue; const m = all[name], cells = name.startsWith('Car') || name.startsWith('Landing') ? set.Lift : set.Cabin, pivot = new Vector3(...move.pivot);
    // a millimetre of play: draw the part in towards the middle of each of its triangles' own thickness
    const poses = move.slide && !move.turn ? 9 : 13; let worst = 0, where = null;
    for (let k = 0; k <= poses; k++) { const s = k / poses, M = new Matrix4(), off = move.slide ? new Vector3(...move.slide).multiplyScalar(name === 'Chair' ? 1 : s) : new Vector3(), q = new Quaternion(); if (move.turn) q.setFromAxisAngle(new Vector3(...move.turn[0]), move.turn[1] * s * Math.PI / 180);
      M.makeTranslation(...off).multiply(new Matrix4().makeTranslation(...pivot)).multiply(new Matrix4().makeRotationFromQuaternion(q)).multiply(new Matrix4().makeTranslation(...pivot.clone().negate()));
      let hits = 0; const a = new Vector3(), t = new Float32Array(9);
      for (let i = 0; i < m.p.length; i += 9) { if (soft.has(m.fin[i / 9]) || m.fin[i / 9] === FINISH.plastic && name !== 'Chair') continue; for (let c = 0; c < 9; c += 3) { a.set(m.p[i + c], m.p[i + c + 1], m.p[i + c + 2]).applyMatrix4(M); t[c] = a.x; t[c + 1] = a.y; t[c + 2] = a.z; } const [lo, hi] = bounds(t); for (const o of cells.near(lo, hi)) { const p = crossed(t, o); if (p && !(name === 'CarDoorLow' && p[1] < UNDER)) { hits++; where ??= [s, p]; break; } } }
      worst = Math.max(worst, hits); }
    console.log('  sweep', name.padEnd(11), worst ? `${worst} triangles touch, first at ${where[0].toFixed(2)} near ${round(where[1])}` : 'free'); check(!worst, `${name} touches something`); }
}
if (failures.length) { console.error(failures.length, 'failures'); process.exit(1); }
console.log('PASS habitat and lift');
