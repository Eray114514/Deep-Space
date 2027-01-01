// The stores of A01 as one walks them out of the lift: a floor under every step while the flight
// deck is not drawn, loads one can go right up to and not into, and no way to see past the door of
// the lift. The package as it ships, without a browser.   node tools/storestest.js
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DoubleSide, Mesh, MeshBasicMaterial, Raycaster, Vector2, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { A01 } from '../src/station/port.js';
import { Departure } from '../src/station/departure.js';
import { liftReveal, partHousing } from '../src/station/tianque-hall.js';

const raw = readFileSync(new URL('../assets/station/interior.glb', import.meta.url));
const { scene } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength), '');
const mesh = (name) => scene.getObjectByName(name), gate = mesh('Gate').geometry, whole = gate.index.count, part = partHousing(gate);
assert.equal(part.index.count + gate.index.count, whole); assert.ok(part.index.count > 0 && part.index.count < whole * .02, `${part.index.count / 3} faces of the housing`);

// ---- where there is a floor, and what stands on it between shin and head, in cells of 5 cm
const X0 = -17.5, Z0 = -221, H = .05, W = 700, D = 840, floor = new Uint8Array(W * D), solid = new Uint8Array(W * D), a = new Vector3(), b = new Vector3(), c = new Vector3();
for (const name of ['Gate', 'Stores']) {
  const g = mesh(name).geometry, p = g.attributes.position, I = g.index.array;
  for (let i = 0; i < I.length; i += 3) {
    a.fromBufferAttribute(p, I[i]); b.fromBufferAttribute(p, I[i + 1]); c.fromBufferAttribute(p, I[i + 2]); const low = Math.min(a.y, b.y, c.y), high = Math.max(a.y, b.y, c.y); if (high < -22.05 || low > -20.1) continue;
    const ground = high < -21.95, n = Math.ceil(Math.max(a.distanceTo(b), a.distanceTo(c), b.distanceTo(c)) / .035);
    for (let u = 0; u <= n; u++) for (let v = 0; v <= n - u; v++) {
      const s = u / n, t = v / n, y = a.y + (b.y - a.y) * s + (c.y - a.y) * t; if (!ground && (y < -21.85 || y > -20.1)) continue;
      const k = Math.floor((a.x + (b.x - a.x) * s + (c.x - a.x) * t - X0) / H), j = Math.floor((a.z + (b.z - a.z) * s + (c.z - a.z) * t - Z0) / H); if (k >= 0 && j >= 0 && k < W && j < D) (ground ? floor : solid)[j * W + k] = 1;
    }
  }
}
const any = (map, x, z, r) => { const n = Math.ceil(r / H), k = Math.floor((x - X0) / H), j = Math.floor((z - Z0) / H); for (let v = -n; v <= n; v++) for (let u = -n; u <= n; u++) if (Math.hypot(u, v) * H <= r && map[(j + v) * W + k + u]) return true; return false; };

// ---- the walk itself, in the steps of the game
const stay = { car: 'a01', doors: { landing: 1 } }, crew = { bay: A01, port: { stay }, eye: new Vector3() }, next = new Vector2();
const go = (x, z) => { Departure.prototype.confine.call(crew, next.set(x, z)); const moved = Math.hypot(next.x - crew.eye.x, next.y - crew.eye.z); crew.eye.x = next.x; crew.eye.z = next.y; return moved; };
const walk = (x, z) => { for (let i = 0; i < 2000; i++) { const dx = x - crew.eye.x, dz = z - crew.eye.z, far = Math.hypot(dx, dz); if (far < .03) return 0; const k = Math.min(1, .03 / far); if (go(crew.eye.x + dx * k, crew.eye.z + dz * k) < 1e-5) return far; } return Math.hypot(x - crew.eye.x, z - crew.eye.z); };
const out = () => crew.eye.set(9.55, 0, -184.6);
out(); assert.ok(walk(9.55, -188.8) < .05, 'straight out of the lift'); assert.ok(walk(12.9, -188.8) < .05, 'and along the wall'); assert.ok(walk(6.5, -188.8) < .05); assert.ok(walk(0, -200) < .05, 'to the lane');
// right up to the load before the lift, and no further
out(); walk(9.55, -189); { const left = walk(10.9, -191); assert.ok(left > 0 && crew.eye.z < -189.4 && crew.eye.z > -189.6, `before the case: ${crew.eye.z.toFixed(2)}`); }
for (const [x, z, what] of [[7.2, -198.5, 'beside the carrier'], [12.5, -198.5, 'behind it'], [-7.3, -204.6, 'at a case'], [-12.8, -204.6, 'at the racks'], [12.5, -211, 'at the far racks'], [0, -218, 'at the tunnel']]) { crew.eye.set(0, 0, z); if (Math.abs(x) > 10) { const free = { '-198.5': -195.9, '-204.6': -202.2, '-211': -208.35 }[z]; walk(0, free); walk(x, free); } assert.ok(walk(x, z) < .05, `${what}: ${crew.eye.x.toFixed(2)}, ${crew.eye.z.toFixed(2)}`); }
// anywhere at all: a floor below, nothing within a hand of the body, and never stuck
let seed = 7; const random = () => (seed = seed * 16807 % 2147483647) / 2147483647; let steps = 0, held = 0, turn = 0; out(); const been = new Set();
for (let i = 0; i < 400000; i++) {
  if (i % 90 === 0) turn = random() * Math.PI * 2; const moved = go(crew.eye.x + Math.sin(turn) * .04, crew.eye.z + Math.cos(turn) * .04); held = moved < 1e-6 ? held + 1 : 0; assert.ok(held < 1500, `stuck at ${crew.eye.x}, ${crew.eye.z}`);
  const { x, z } = crew.eye; if (z > -184.9) { if (z > -183) out(); continue; } const cell = `${Math.round(x * 4)},${Math.round(z * 4)}`; if (been.has(cell)) continue; been.add(cell); steps++;
  assert.ok(any(floor, x, z, .15), `no floor at ${x.toFixed(2)}, ${z.toFixed(2)}`); assert.ok(!any(solid, x, z, z > -187.8 && Math.abs(x) < 5 ? .05 : .2), `inside something at ${x.toFixed(2)}, ${z.toFixed(2)}`);
}
assert.ok(steps > 3000, `${steps} places reached`);

// ---- the door of L1: a line from the stores past the edge of a leaf ends on something close behind it
const skin = new MeshBasicMaterial({ side: DoubleSide }), door = [gate, mesh('Stores').geometry, mesh('LiftUp').geometry, mesh('LiftLow').geometry, liftReveal()].map((g) => { const near = []; const p = g.attributes.position, I = g.index.array; for (let i = 0; i < I.length; i += 3) if ([0, 1, 2].some((k) => Math.abs(p.getX(I[i + k]) - 9.55) < 1.3 && p.getZ(I[i + k]) > -184.8)) near.push(I[i], I[i + 1], I[i + 2]); const cut = g.clone(); cut.setIndex(near); return new Mesh(cut, skin); });
const ray = new Raycaster(), from = new Vector3(), at = new Vector3(); let looks = 0;
for (const ex of [-2.6, -1.4, -.7, -.3, .3, .7, 1.4, 2.6]) for (const ez of [-184.95, -185.4, -186.6, -188.5]) for (const side of [-1, 1]) for (let y = -21.9; y < -19.75; y += .17) for (const off of [.628, .645, .66, .672, .68]) {
  from.set(9.55 + ex, -20.34, ez); at.set(9.55 + side * off, y, -184.4); ray.set(from, at.clone().sub(from).normalize()); looks++;
  const hit = ray.intersectObjects(door, false)[0]; assert.ok(hit && hit.point.z < -184.29, `one sees past the door from ${ex}, ${ez} at ${side * off}, ${(y + 22).toFixed(2)}`);
}
console.log(`stores: ok   (${steps} places walked, ${looks} looks at the door, ${part.index.count / 3} faces of the gate set apart)`);
