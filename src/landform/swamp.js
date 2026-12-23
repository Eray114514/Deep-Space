// The ground of a marsh: how high it stands over the water, and where trees stand in it.
//
// Two countries share it, half and half, each of them a mile or two across. In the
// open one the land is sedge, and whole meadows of it and whole lakes lie side by
// side: between them the flood has drawn the ground out into long islands and long
// pools that lie the way it runs, and in places a bend that the river has left is a
// lake like a sickle, with the bars it built inside of it. In the other a wood stands
// in the water, which is hardly anywhere deeper than a man's thigh there, and boats
// would find a way through by winding lanes.
//
// One rule in two tongues (JS for the processor, WGSL for the graphics card).
import { hash3 } from './lattice.js';

export const SWAMP = {
  // Open country: what is wet and what is dry, by waves of so many metres, so much each;
  // what frays its shores; and how high it stands over the water by and large
  open: { over: 0.16, waves: [[2900, 1.05], [980, 0.42]], fray: [[210, 0.15], [74, 0.10], [27, 0.06], [10, 0.035]] },
  // The wood: where it stands, by waves likewise, and from where to where it closes; how deep
  // it stands, how uneven its floor is
  wood: { waves: [[3600, 0.62], [1250, 0.42], [270, 0.13], [90, 0.05]], from: -0.13, to: -0.01, over: -0.27, floor: [[340, 0.20], [112, 0.17], [41, 0.17], [15, 0.13], [5.5, 0.08]] },
  // What the flood has drawn out: one to a cell of so many metres, so long and so wide
  // either way of its middle, as shares of that, and so high, or as deep
  drawn: [{ cell: 760, long: 0.72, wide: 0.17, high: 0.72 }, { cell: 310, long: 0.72, wide: 0.16, high: 0.40 }],
  // Bends that are left: to so many of the cells of so many metres one, whose middle line is a
  // circle of so much of the cell, so many metres to either side of it and so deep, with bars inside
  left: { cell: 1500, often: 0.5, round: [0.13, 0.23], half: [13, 27], deep: 1.7, bars: 0.16, apart: 46 },
  // Lanes that the water has kept open, which are where such a wave goes through zero: so
  // wide, as a share of its length, and so deep
  lanes: [[1250, 0.026, 1.0], [470, 0.030, 0.6]],
  // a top is flat and so is the floor of a pool: past `soft` metres each comes to an end, at `high` and at `deep`
  soft: [0.45, 0.42], high: 0.55, deep: 0.95,
};

const clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const admit = (f, max) => { if (max <= f) return 0; if (max >= 2 * f) return 1; const t = Math.log2(max / f); return t * t * (3 - 2 * t); };
const TAU = Math.PI * 2, byte = (h, k) => (h >>> k & 255) / 255;

// What of the ground follows the way of the flood, at a place on the unit sphere where that is f
function drawn(R, salt, x, y, z, fx, fy, fz, see) {
  const ax = y * fz - z * fy, ay = z * fx - x * fz, az = x * fy - y * fx; let sum = 0;
  for (let k = 0; k < SWAMP.drawn.length; k++) {
    const D = SWAMP.drawn[k], f = R / D.cell, lod = admit(f / D.wide * 0.5, see); if (!lod) break;
    const px = x * f, py = y * f, pz = z * f, i0 = Math.floor(px - 0.5), j0 = Math.floor(py - 0.5), k0 = Math.floor(pz - 0.5);
    for (let n = 0; n < 8; n++) {
      const i = i0 + (n & 1), j = j0 + (n >> 1 & 1), l = k0 + (n >> 2), h = hash3(i, j, Math.imul(l, 31) + salt + k);
      const ox = px - i - 0.25 - 0.5 * byte(h, 0), oy = py - j - 0.25 - 0.5 * byte(h, 8), oz = pz - l - 0.25 - 0.5 * byte(h, 16), off = Math.abs(ox * x + oy * y + oz * z); if (off >= 0.5) continue;
      const own = byte(h, 24), u = (ox * fx + oy * fy + oz * fz) / (D.long * (0.6 + 0.4 * own)), v = (ox * ax + oy * ay + oz * az) / (D.wide * (0.62 + 0.38 * byte(h, 4)) * (1 - 0.35 * u)), q = u * u + v * v; if (q >= 1) continue;
      sum += lod * D.high * (h & 1 ? -1 : 1) * (1 - q) * (1 - q) * (1.25 - 0.5 * own) * (1 - smooth(0.36, 0.5, off));
    }
  }
  return sum;
}
// How deep a bend that the river has left is there, and how high the bars are that it built inside: [low, up]
const _bend = [0, 0];
function bends(R, salt, x, y, z, see, warp) {
  const { cell, often, round, half, deep, bars, apart } = SWAMP.left, f = R / cell, lod = admit(R / (3 * half[1]), see); _bend[0] = _bend[1] = 0; if (!lod) return _bend;
  const px = x * f, py = y * f, pz = z * f, i0 = Math.floor(px - 0.5), j0 = Math.floor(py - 0.5), k0 = Math.floor(pz - 0.5);
  for (let n = 0; n < 8; n++) {
    const i = i0 + (n & 1), j = j0 + (n >> 1 & 1), l = k0 + (n >> 2), h = hash3(i, j, Math.imul(l, 31) + salt + 7); if ((h & 1023) > often * 1023) continue;
    const ox = px - i - 0.25 - 0.5 * byte(h, 10), oy = py - j - 0.25 - 0.5 * byte(h, 14), oz = pz - l - 0.25 - 0.5 * byte(h, 18), off = ox * x + oy * y + oz * z; if (Math.abs(off) >= 0.5) continue;
    const tx = ox - off * x, ty = oy - off * y, tz = oz - off * z, far = Math.sqrt(tx * tx + ty * ty + tz * tz), r0 = mix(round[0], round[1], byte(h, 22)) * (1 + 0.16 * warp); if (far > r0 * 1.6 || far < 1e-4) continue;
    // which way it is open: some direction of its own, laid down on the ground
    const g = hash3(h, l, 5), qx = byte(g, 0) - 0.5, qy = byte(g, 8) - 0.5, qz = byte(g, 16) - 0.5, up = qx * x + qy * y + qz * z, wx = qx - up * x, wy = qy - up * y, wz = qz - up * z, turn = (tx * wx + ty * wy + tz * wz) / (far * Math.sqrt(wx * wx + wy * wy + wz * wz) + 1e-6);
    const near = 1 - smooth(0.4, 0.5, Math.abs(off)), w = mix(half[0], half[1], byte(g, 24)) * smooth(-0.5, 0.35, turn), d = Math.abs(far - r0) * cell;
    if (w > 1) _bend[0] = Math.max(_bend[0], near * lod * deep * (1 - smooth(0.45 * w, 1.15 * w, d)));
    if (far < r0) _bend[1] += near * admit(R / apart, see) * bars * Math.cos(TAU * d / apart) * smooth(-0.2, 0.5, turn) * smooth(0.25 * r0, 0.6 * r0, far) * smooth(0.8 * w, 2 * w, d);
  }
  return _bend;
}

/**
 * How high the ground stands over the water of the marsh, in metres, and into `out.carr` how
 * much of a wood it is there, from 0 to 1.
 * @param N      the noise of the world, `salt` its number, R its radius
 * @param see    waves shorter than R over this are left out
 * @param bog    metres inside of the marsh, `rim` how many from its edge there is nothing left of it
 * @param edge   metres from the edge of its river
 * @param f      which way the flood runs, a unit vector along the ground
 */
export function swampGround(N, salt, R, x, y, z, see, bog, rim, edge, fx, fy, fz, dam, out) {
  const { open, wood, lanes, soft, high, deep } = SWAMP;
  const waves = (list, a, b, c) => { let sum = 0; for (let i = 0; i < list.length; i++) { const f = R / list[i][0], lod = admit(f, see); if (!lod) break; sum += list[i][1] * lod * N.noise(x * f + a, y * f + b + 13 * i, z * f + c); } return sum; };
  // (it closes round the marsh as well, and stands on what little rises out of its lakes)
  const told = admit(R / wood.waves[0][0], see), grove = waves(wood.waves, 41, -8, 23), carr = mix(0.6, Math.max(smooth(wood.from, wood.to, grove), 1 - smooth(-20, 210, bog + 420 * grove)), told); out.carr = Math.max(carr, 0.7 * smooth(0.1, 0.5, dam));
  const shore = 1.1 * (1 - smooth(-0.3 * rim, 0.35 * rim, bog)) + 0.22 * (1 - smooth(4, 34, edge)), inner = smooth(-0.15 * rim, 0.4 * rim, bog);
  const along = drawn(R, salt, x, y, z, fx, fy, fz, see), frays = waves(open.fray, 0, 3, 31), bend = bends(R, salt, x, y, z, see, 2 * frays);
  let up = mix(open.over + waves(open.waves, 0, 0, 31) + along + frays, wood.over + 0.34 * along + waves(wood.floor, 5, 0, 17), carr) + shore + inner * bend[1], low = 0;
  for (let i = 0; i < lanes.length; i++) { const w = lanes[i], f = R / w[0], lod = admit(f / w[1] * 0.25, see); if (!lod) break; low = Math.max(low, lod * w[2] * (1 - smooth(0.35 * w[1], 1.6 * w[1], Math.abs(N.noise(x * f + 61, y * f - 7 * i, z * f + 19))))); }
  up += dam; up -= Math.max(low * inner, bend[0] * inner) * (1 - Math.min(1, dam / 0.4));
  return up < 0 ? -deep * (1 - Math.exp(up / soft[1])) : high * (1 - Math.exp(-up / soft[0])) + 0.3 * up;
}

const f = (x) => { const v = String(+x); return /[.e]/.test(v) ? v : v + '.0'; };
const list = (rows) => `array<vec2f, ${rows.length}>(${rows.map((r) => `vec2f(${r.map(f).join(', ')})`).join(', ')})`;
const waves = (name, rows, a, b, c) => `
const ${name} = ${list(rows)};
fn ${name.toLowerCase()}(d: vec3f, see: f32) -> f32 {
  var sum = 0.0; for (var i = 0; i < ${rows.length}; i++) { let e = world.R / ${name}[i].x; let lod = admit(e, see); if (lod == 0.0) { break; } sum += ${name}[i].y * lod * noise(0u, d * e + vec3f(${f(a)}, ${f(b)} + 13.0 * f32(i), ${f(c)})); } return sum;
}`;
// (wants world, admit, hash3 and noise)
export const SWAMP_WGSL = /* wgsl */`
fn byteOf(h: u32, k: u32) -> f32 { return f32((h >> k) & 255u) / 255.0; }${waves('MEADOWS', SWAMP.open.waves, 0, 0, 31)}${waves('FRAYED', SWAMP.open.fray, 0, 3, 31)}${waves('GROVES', SWAMP.wood.waves, 41, -8, 23)}${waves('FLOORS', SWAMP.wood.floor, 5, 0, 17)}
const DRAWN = array<vec4f, ${SWAMP.drawn.length}>(${SWAMP.drawn.map((D) => `vec4f(${[D.cell, D.long, D.wide, D.high].map(f).join(', ')})`).join(', ')});
fn drawnOut(d: vec3f, way: vec3f, see: f32) -> f32 {
  let across_ = cross(d, way); var sum = 0.0;
  for (var k = 0; k < ${SWAMP.drawn.length}; k++) {
    let D = DRAWN[k]; let e = world.R / D.x; let lod = admit(e / D.z * 0.5, see); if (lod == 0.0) { break; } let p = d * e; let first = vec3i(floor(p - 0.5));
    for (var n = 0; n < 8; n++) {
      let c = first + vec3i(n & 1, (n >> 1u) & 1, n >> 2u); let h = hash3(u32(c.x), u32(c.y), u32(c.z * 31) + world.salt + u32(k));
      let o = p - vec3f(c) - 0.25 - 0.5 * vec3f(byteOf(h, 0u), byteOf(h, 8u), byteOf(h, 16u)); let off = abs(dot(o, d)); if (off >= 0.5) { continue; }
      let own = byteOf(h, 24u); let u = dot(o, way) / (D.y * (0.6 + 0.4 * own)); let v = dot(o, across_) / (D.z * (0.62 + 0.38 * byteOf(h, 4u)) * (1.0 - 0.35 * u)); let q = u * u + v * v; if (q >= 1.0) { continue; }
      sum += lod * D.w * select(1.0, -1.0, (h & 1u) == 1u) * (1.0 - q) * (1.0 - q) * (1.25 - 0.5 * own) * (1.0 - smoothstep(0.36, 0.5, off));
    }
  }
  return sum;
}
fn bendsLeft(d: vec3f, warp: f32, see: f32) -> vec2f {
  let e = world.R / ${f(SWAMP.left.cell)}; let lod = admit(world.R / ${f(3 * SWAMP.left.half[1])}, see); var out = vec2f(0.0); if (lod == 0.0) { return out; } let ribs = admit(world.R / ${f(SWAMP.left.apart)}, see); let p = d * e; let first = vec3i(floor(p - 0.5));
  for (var n = 0; n < 8; n++) {
    let c = first + vec3i(n & 1, (n >> 1u) & 1, n >> 2u); let h = hash3(u32(c.x), u32(c.y), u32(c.z * 31) + world.salt + 7u); if (f32(h & 1023u) > ${f(SWAMP.left.often * 1023)}) { continue; }
    let o = p - vec3f(c) - 0.25 - 0.5 * vec3f(byteOf(h, 10u), byteOf(h, 14u), byteOf(h, 18u)); let off = dot(o, d); if (abs(off) >= 0.5) { continue; }
    let t = o - off * d; let far = length(t); let r0 = mix(${SWAMP.left.round.map(f).join(', ')}, byteOf(h, 22u)) * (1.0 + 0.16 * warp); if (far > r0 * 1.6 || far < 1e-4) { continue; }
    let g = hash3(h, u32(c.z), 5u); let q = vec3f(byteOf(g, 0u), byteOf(g, 8u), byteOf(g, 16u)) - 0.5; let w_ = q - dot(q, d) * d; let turn = dot(t, w_) / (far * length(w_) + 1e-6);
    let near = 1.0 - smoothstep(0.4, 0.5, abs(off)); let w = mix(${SWAMP.left.half.map(f).join(', ')}, byteOf(g, 24u)) * smoothstep(-0.5, 0.35, turn); let away = abs(far - r0) * ${f(SWAMP.left.cell)};
    if (w > 1.0) { out.x = max(out.x, near * lod * ${f(SWAMP.left.deep)} * (1.0 - smoothstep(0.45 * w, 1.15 * w, away))); }
    if (far < r0) { out.y += near * ribs * ${f(SWAMP.left.bars)} * cos(6.2831853 * away / ${f(SWAMP.left.apart)}) * smoothstep(-0.2, 0.5, turn) * smoothstep(0.25 * r0, 0.6 * r0, far) * smoothstep(0.8 * w, 2.0 * w, away); }
  }
  return out;
}
const LANES_KEPT = array<vec3f, ${SWAMP.lanes.length}>(${SWAMP.lanes.map((w) => `vec3f(${w.map(f).join(', ')})`).join(', ')});
// How high the ground stands over the water, and how much of a wood it is: swampGround in swamp.js
fn swampGround(d: vec3f, bog: f32, rim: f32, edge: f32, way: vec3f, dam: f32, see: f32) -> vec2f {
  let R = world.R; let told = admit(R / ${f(SWAMP.wood.waves[0][0])}, see); let grove = groves(d, see); let carr = mix(0.6, max(smoothstep(${f(SWAMP.wood.from)}, ${f(SWAMP.wood.to)}, grove), 1.0 - smoothstep(-20.0, 210.0, bog + 420.0 * grove)), told);
  let shore = 1.1 * (1.0 - smoothstep(-0.3 * rim, 0.35 * rim, bog)) + 0.22 * (1.0 - smoothstep(4.0, 34.0, edge)); let inner = smoothstep(-0.15 * rim, 0.4 * rim, bog);
  let along = drawnOut(d, way, see); let frays = frayed(d, see); let bend = bendsLeft(d, 2.0 * frays, see);
  var up = mix(${f(SWAMP.open.over)} + meadows(d, see) + along + frays, ${f(SWAMP.wood.over)} + 0.34 * along + floors(d, see), carr) + shore + inner * bend.y; var low = 0.0;
  for (var i = 0; i < ${SWAMP.lanes.length}; i++) { let w = LANES_KEPT[i]; let e = R / w.x; let lod = admit(e / w.y * 0.25, see); if (lod == 0.0) { break; } low = max(low, lod * w.z * (1.0 - smoothstep(0.35 * w.y, 1.6 * w.y, abs(noise(0u, d * e + vec3f(61.0, -7.0 * f32(i), 19.0)))))); }
  up += dam; up -= max(low, bend.x) * inner * (1.0 - min(1.0, dam / 0.4));
  return vec2f(select(${f(SWAMP.high)} * (1.0 - exp(-up / ${f(SWAMP.soft[0])})) + 0.3 * up, -${f(SWAMP.deep)} * (1.0 - exp(up / ${f(SWAMP.soft[1])})), up < 0.0), max(carr, 0.7 * smoothstep(0.1, 0.5, dam)));
}`;
