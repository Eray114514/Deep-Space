// Writes tools/third-person/takes.bin: how a person moved, frame by frame, said
// the way the figure is posed. node tools/third-person/learn/build.mjs [--say]
//
// The takes are those of the MotionMatching gem of the Open 3D Engine (Apache-2.0
// or MIT), brought in by learn/fbx.mjs. Every one is seen from a point that goes
// along on the ground under the body, as the player does: `roots`. Where the
// boots stood, and from when to when, is kept beside it: `stands`.
import { writeFileSync } from 'node:fs';
import * as THREE from '../../../node_modules/three/build/three.module.js';
import { kept } from './fbx.mjs';
import { smooth, rate, unwrap, take } from './bvh.mjs';
import { FLIP, SWAP } from '../motion.js';

const V = THREE.Vector3, Q = THREE.Quaternion, { hypot, atan2, sin, cos, asin, round, min, max, abs, PI } = Math, Y = new V(0, 1, 0);
const say = process.argv.includes('--say');
export const TAKES = ['Walk1', 'Walk2', 'WalkTurns1', 'WalkStopTurn1', 'WalkPivotTurn1', 'WalkStopTurnPivot1', 'TurnOnSpot1', 'Jog1', 'JogPivotTurn1', 'Run1', 'RunPivotTurn1', 'Acceleration1', 'Snake1', 'Circles1', 'MixedLocomotion1', 'FreeRoaming1', 'FreeRoaming2', 'Crouching1', 'Jumps1', 'JumpsFreeRoam1', 'OutofRange1'];
const EVERY = 2, WIDE = 68;              // 30 to the second
const LEG = .86, SOLE = .095;            // the explorer's
const log = (q) => { const w = q.w < 0 ? -1 : 1, s = hypot(q.x, q.y, q.z), k = s > 1e-9 ? 2 * atan2(s, w * q.w) / s * w : 2 * w; return [q.x * k, q.y * k, q.z * k]; };
// a blur, with what it takes off the bends put back
const slow = (x, s) => { const a = smooth(x, s), b = smooth(a, s); return a.map((v, i) => 2 * v - b[i]); };

// Walking backwards and sideways at ease, from 100STYLE (Ian Mason, CC BY 4.0):
// the other takes only have it the way a fighter does it.
const JOINT = { hips: 'Hips', chest: 'Chest3', head: 'Head' };
for (const [s, S] of [['L', 'Left'], ['R', 'Right']]) for (const [k, K] of Object.entries({ collar: 'Collar', shoulder: 'Shoulder', elbow: 'Elbow', hand: 'Wrist', hip: 'Hip', knee: 'Knee', ankle: 'Ankle', toe: 'Toe' })) JOINT[k + s] = S + K;
export const STYLE = ['BW', 'SW'];
function styled(file) {
  const t = take(file), at = {}, turn = {}, bound = { at: {}, turn: {} }, rest = {};
  t.names.forEach((n, j) => { rest[n] = t.offsets[j].clone(); });
  const parent = { Hips: null, Chest: 'Hips', Chest2: 'Chest', Chest3: 'Chest2', Chest4: 'Chest3', Neck: 'Chest4', Head: 'Neck' };
  for (const S of ['Left', 'Right']) Object.assign(parent, { [`${S}Collar`]: 'Chest4', [`${S}Shoulder`]: `${S}Collar`, [`${S}Elbow`]: `${S}Shoulder`, [`${S}Wrist`]: `${S}Elbow`, [`${S}Hip`]: 'Hips', [`${S}Knee`]: `${S}Hip`, [`${S}Ankle`]: `${S}Knee`, [`${S}Toe`]: `${S}Ankle` });
  const place = (n) => (parent[n] ? place(parent[n]).add(rest[n]) : new V());
  for (const [k, n] of Object.entries(JOINT)) { at[k] = t.at[n]; turn[k] = t.turn[n]; bound.at[k] = place(n); bound.turn[k] = new Q(); }
  // the floor is where their boots are when they stand
  const sorted = [...at.ankleL, ...at.ankleR].map((p) => p.y).sort((a, b) => a - b), ankle = sorted[round(sorted.length * .3)], toes = [...at.toeL, ...at.toeR].map((p) => p.y).sort((a, b) => a - b), toe = toes[round(toes.length * .3)];
  const ground = toe - .028, up = ankle - ground - bound.at.ankleL.y; for (const k in at) { bound.at[k].y += up; at[k] = at[k].map((p) => p.clone().setY(p.y - ground)); }
  bound.at.toeL.y = bound.at.toeR.y = toe - ground;
  return { n: t.n, dt: t.dt, at, turn, bound };
}

export function read(file) {
  const t = STYLE.includes(file) ? styled(file) : kept(file), { n, dt, at, turn, bound } = t, rel = {};
  for (const k in turn) { const back = bound.turn[k].clone().invert(); rel[k] = turn[k].map((q) => q.clone().multiply(back)); }
  const their = bound.at.hipL.distanceTo(bound.at.kneeL) + bound.at.kneeL.distanceTo(bound.at.ankleL), scale = LEG / their, flat = bound.at.ankleL.y;
  const mid = at.hipL.map((a, f) => a.clone().add(at.hipR[f]).multiplyScalar(.5));
  const x = slow(mid.map((p) => p.x), .18 / dt), z = slow(mid.map((p) => p.z), .18 / dt);
  const face = (q) => { const f = new V(0, 0, -1).applyQuaternion(q); return atan2(-f.x, -f.z); };
  const yp = unwrap(rel.hips.map(face)), yc = unwrap(rel.chest.map(face)), turns = round((yc[0] - yp[0]) / 2 / PI) * 2 * PI, yaw = slow(yp.map((a, f) => (a + yc[f] - turns) / 2), .16 / dt);
  const vx = rate(x, dt), vz = rate(z, dt);

  // Boots: down or not, by how slow and how low the heel and the ball of it are
  const stands = [], low = [[], []], foot = ['L', 'R'].map((s) => {
    const an = at[`ankle${s}`], to = at[`toe${s}`], q = rel[`ankle${s}`], heel = an.map((p, f) => new V(0, -flat, .05).applyQuaternion(q[f]).add(p));
    const pace = (p) => { const r = ['x', 'y', 'z'].map((k) => rate(smooth(p.map((v) => v[k]), 1), dt)); return p.map((_, f) => hypot(r[0][f], r[1][f], r[2][f])); };
    const vt = pace(to), vh = pace(heel), floorT = bound.at.toeL.y;
    let down = to.map((_, f) => { const lim = .55 + .28 * hypot(vx[f], vz[f]); return (vt[f] < lim && to[f].y - floorT < .05) || (vh[f] < lim && heel[f].y < .045); });
    const least = round(.07 / dt);
    for (const kind of [false, true]) for (let f = 1; f < n; f++) if (down[f] === kind && down[f - 1] !== kind) { let e = f; while (e < n && down[e] === kind) e++; if (e - f < least && e < n) for (let k = f; k < e; k++) down[k] = !kind; f = e; }
    return { an, to, q, down, heel };
  });
  foot.forEach((o, i) => {
    const back = new V().subVectors(bound.at.ankleL, bound.at.toeL);
    for (let f = 0; f < n; f++) if (o.down[f] && (!f || !o.down[f - 1])) {
      let e = f; while (e + 1 < n && o.down[e + 1]) e++;
      // where it is, by the ball of it while that is down
      let sx = 0, sz = 0, ss = 0, sc = 0, w = 0;
      for (let k = f; k <= e; k++) { const h = o.to[k].y - bound.at.toeL.y; const g = Math.exp(-((h / .012) ** 2)) + 1e-4, d = new V(0, 0, -1).applyQuaternion(o.q[k]), l = hypot(d.x, d.z) || 1; sx += o.to[k].x * g; sz += o.to[k].z * g; ss += -d.x / l * g; sc += -d.z / l * g; w += g; }
      const dir = atan2(ss, sc), b = back.clone().applyAxisAngle(Y, dir);
      stands.push([i, f / EVERY, e / EVERY, (sx / w + b.x) * scale, (sz / w + b.z) * scale, dir]);
      f = e;
    }
  });

  const count = Math.floor((n - 1) / EVERY) + 1, rows = new Float32Array(count * WIDE), roots = new Float32Array(count * 3), kind = new Uint8Array(count), inv = new Q(), cq = new Q(), v = new V(), w = new V();
  const highest = mid.map((p) => p.y), still = smooth(highest, .35 / dt);
  for (let c = 0; c < count; c++) {
    const f = c * EVERY, cs = cos(yaw[f]), sn = sin(yaw[f]); inv.setFromAxisAngle(Y, -yaw[f]);
    const into = (p) => { const a = p.x - x[f], b = p.z - z[f]; return [(a * cs - b * sn) * scale, (a * sn + b * cs) * scale]; }, body = (k) => rel[k][f].clone().premultiply(inv), chest = body('chest'); cq.copy(chest).invert();
    const [hx, hz] = into(mid[f]), row = [hx, SOLE + (mid[f].y - flat) * scale, hz, ...log(body('hips')), ...log(chest), ...log(body('head'))];
    ['L', 'R'].forEach((s, i) => {
      const o = i ? 1 : -1, way = (a, b) => v.subVectors(at[b + s][f], at[a + s][f]).normalize().applyQuaternion(inv).applyQuaternion(cq).toArray(), of = (k, ...u) => w.set(...u).applyQuaternion(body(k + s).premultiply(cq)).toArray();
      row.push(...log(body(`collar${s}`).premultiply(cq)), ...way('shoulder', 'elbow'), ...way('elbow', 'hand'), ...of('elbow', 0, 0, 1), ...of('hand', o, 0, 0), ...of('hand', 0, 1, 0));
    });
    ['L', 'R'].forEach((s, i) => {
      const a = foot[i].an[f], q = body(`ankle${s}`), d = v.set(0, 0, -1).applyQuaternion(q), pitch = asin(max(-1, min(1, d.y))), dir = hypot(d.x, d.z) > .15 ? atan2(-d.x, -d.z) : 0;
      const roll = log(new Q().setFromAxisAngle(new V(1, 0, 0), pitch).premultiply(new Q().setFromAxisAngle(Y, dir)).invert().multiply(q))[2], toe = log(rel[`ankle${s}`][f].clone().invert().multiply(rel[`toe${s}`][f]))[0];
      const [ax, az] = into(a), k = w.set(0, 0, -1).applyQuaternion(body(`hip${s}`));
      row.push(ax, az, (a.y - flat) * scale, pitch, dir, roll, toe, k.x, k.y, k.z);
      low[i].push(a.y);
    });
    rows.set(row, c * WIDE); roots.set([x[f] * scale, z[f] * scale, yaw[f]], c * 3);
    const near = highest.slice(max(0, f - 40), f + 40), v2 = hypot(vx[f], vz[f]);
    kind[c] = max(...near) > 1.0 * (bound.at.hipL.y + .11) ? 2 : still[f] < .84 * bound.at.hipL.y && v2 < 1.9 ? 1 : file === 'FreeRoaming2' ? 5 : STYLE.includes(file) ? 7 : 0;
  }
  // He was looking about him, and his bones sit another way in him: held as the others are
  if (STYLE.includes(file)) [.176, 0, 0, -.085, 0, 0, -.30, 0, 0].forEach((x, j) => { const k = 3 + j; let m = 0; for (let c = 0; c < count; c++) m += rows[c * WIDE + k] / count; for (let c = 0; c < count; c++) rows[c * WIDE + k] = x + (rows[c * WIDE + k] - m) * (j < 6 ? 1 : .3); });
  // A suit that is worn does not take the jolt of every footfall as a shirt does
  for (let k = 3; k < 48; k++) { const y = smooth(Array.from({ length: count }, (_, c) => rows[c * WIDE + k]), k < 12 ? 1.5 : .7); for (let c = 0; c < count; c++) rows[c * WIDE + k] = y[c]; }
  // running, where both boots are ever off the ground at once
  const off = Array.from({ length: count }, (_, c) => (foot[0].down[c * EVERY] || foot[1].down[c * EVERY] ? 0 : 1));
  for (let c = 0; c < count; c++) if (!kind[c]) { let s = 0; for (let k = max(0, c - 11); k < min(count, c + 12); k++) s += off[k]; if (s > 2) kind[c] = 4; }
  // on the way to a crouch or a jump, nobody just walks
  if (file === 'Crouching1' || file === 'Jumps1') for (let c = 0; c < count; c++) if (!kind[c] || kind[c] === 4) kind[c] = 6;
  return { file, count, rows, roots, kind, stands, scale };
}

// Going on and on the same way, nobody's left is quite as their right, and a take
// gone round and round shows it: it limps. So for that there are strides made of
// all the good ones there are at a pace, and of the same in the mirror half a
// stride on. Both sides of them are one.
const around = (a) => atan2(sin(a), cos(a));
export function strides(takes) {
  const all = [];
  for (const t of takes) for (const i of [0, 1]) {
    const mine = t.stands.filter((s) => s[0] === i), others = t.stands.filter((s) => s[0] !== i);
    for (let k = 0; k + 1 < mine.length; k++) {
      const a = mine[k][1], b = mine[k + 1][1], T = b - a, up = mine[k][2], o = others.filter((s) => s[1] > a && s[1] < b);
      if (T < 12 || T > 60 || o.length !== 1 || b > t.count - 2) continue;
      const at = others.indexOf(o[0]), upo = o[0][2] < b ? o[0][2] : others[at - 1]?.[2]; if (!(upo > a)) continue;
      const r = (f) => { const g = f | 0, u = f - g; return [0, 1, 2].map((c) => t.roots[g * 3 + c] * (1 - u) + t.roots[(g + 1) * 3 + c] * u); }, A = r(a), M = r((a + b) / 2), B = r(b);
      const v = hypot(B[0] - A[0], B[1] - A[1]) / T * 30, dv = (hypot(B[0] - M[0], B[1] - M[1]) - hypot(M[0] - A[0], M[1] - A[1])) / T * 60, yaw = A[2] + B[2] >> 0 ? (A[2] + B[2]) / 2 : (A[2] + B[2]) / 2;
      const s = i ? -1 : 1, g = Math.round((a + b) / 2);
      all.push({ t, i, a, b, T, up, down: o[0][1], upo, r, A, B, v, dv, yaw, turn: B[2] - A[2], way: around(atan2(A[0] - B[0], A[1] - B[1]) - yaw) * s, duty: ((up - a) / T + ((upo - o[0][1]) / T + 1) % 1) / 2, kind: t.kind[g], half: (o[0][1] - a) / T });
    }
  }
  return all;
}
const row = new Float64Array(WIDE);
function loop(name, all, { v, wide = .12, way = 0, kind, even = true, times = 7, quick = 1, slack = .3 }) {
  const good = all.filter((s) => kind.includes(s.kind) && abs(s.v - v / 1) < wide && abs(around(s.way - way)) < slack && abs(s.turn) < .22 && abs(s.dv) < .16 * max(1, s.v) && (!even || abs(s.half - .5) < .07) && s.pick !== false);
  if (good.length < 4) throw new Error(`${name}: ${good.length} strides`);
  const mean = (f) => good.reduce((s, o) => s + f(o), 0) / good.length, V0 = mean((s) => s.v), T = mean((s) => s.T) / quick, n = round(T), duty = mean((s) => s.duty), half = even ? .5 : mean((s) => s.half), M = 4 * n, C = Array.from({ length: M + 1 }, () => new Float64Array(WIDE));
  const knots = [[0, 0], [duty, 'up'], [half, 'down'], [(half + duty) % 1, 'upo'], [1, 1]].sort((p, q) => p[0] - q[0]);
  let used = 0;
  for (const s of good) {
    const at = knots.map(([p, k]) => [p, k === 0 ? s.a : k === 1 ? s.b : s[k]]);
    if (at.some((k, j) => j && k[1] <= at[j - 1][1] + .3)) continue;
    used++;
    const { t, i } = s, cs = cos(s.yaw), sn = sin(s.yaw);
    for (let c = 0; c <= M; c++) {
      const p = c / M; let j = 1; while (at[j][0] < p) j++;
      const f = at[j - 1][1] + (at[j][1] - at[j - 1][1]) * (p - at[j - 1][0]) / (at[j][0] - at[j - 1][0]), g = f | 0, u = f - g, e = (f - s.a) / s.T, R = s.r(f), d = R[2] - s.yaw;
      for (let k = 0; k < WIDE; k++) row[k] = t.rows[g * WIDE + k] * (1 - u) + t.rows[(g + 1) * WIDE + k] * u;
      // seen from a point that goes evenly along, and does not turn
      const X = R[0] - s.A[0] - (s.B[0] - s.A[0]) * e, Z = R[1] - s.A[1] - (s.B[1] - s.A[1]) * e, ox = X * cs - Z * sn, oz = X * sn + Z * cs, cd = cos(d), sd = sin(d);
      for (const [x, z] of [[0, 2], [48, 49], [58, 59]]) { const a = row[x], b = row[z]; row[x] = ox + a * cd + b * sd; row[z] = oz - a * sd + b * cd; }
      for (const k of [4, 7, 10, 52, 62]) row[k] += d;
      for (const k of [55, 65]) { const a = row[k], b = row[k + 2]; row[k] = a * cd + b * sd; row[k + 2] = -a * sd + b * cd; }
      for (let k = 0; k < WIDE; k++) C[c][k] += i ? row[SWAP[k]] * FLIP[k] : row[k];
    }
  }
  for (const c of C) for (let k = 0; k < WIDE; k++) c[k] /= used;
  // They were getting faster or slower, a little, and the end of a stride was not
  // quite its beginning: what is between the two is spread over the whole of it
  const seam = C.pop().map((x, k) => x - C[0][k]);
  for (let c = 0; c < M; c++) for (let k = 0; k < WIDE; k++) C[c][k] -= seam[k] * (c / M - .5);
  const D = even ? C.map((c, q) => c.map((x, k) => (x + C[(q + M / 2) % M][SWAP[k]] * FLIP[k]) / 2)) : C;
  // as long as there are frames in it, and at the pace it is for
  const pace = v, wx = -sin(way), wz = -cos(way), far = pace * n / 30, more = far / (V0 * mean((s) => s.T) / 30), count = n * times, rows = new Float32Array(count * WIDE), roots = new Float32Array(count * 3), stands = [];
  for (let c = 0; c < count; c++) {
    const q = D[(c % n) * 4]; rows.set(q, c * WIDE); roots.set([wx * far * c / n, wz * far * c / n, 0], c * 3);
    // the longer the step, the more of it either way
    for (const [x, z] of [[48, 49], [58, 59]]) { const a = (q[x] * wx + q[z] * wz) * (more - 1); rows[c * WIDE + x] += wx * a; rows[c * WIDE + z] += wz * a; }
  }
  for (let e = -1; e < times; e++) for (const i of [0, 1]) {
    const from = (e + (i ? half : 0)) * n, to = from + duty * n; if (to < 1 || from > count - 2) continue;
    const m = clampf((from + to) / 2, 0, count - 1), g = round(m), k = g * WIDE + 48 + i * 10;
    stands.push([i, max(0, from), min(count - 1, to), roots[g * 3] + rows[k], roots[g * 3 + 1] + rows[k + 1], rows[k + 4]]);
  }
  if (say) console.log(name.padEnd(20), count, `from ${used} strides at ${V0.toFixed(2)} for ${v}, ${(60 / n).toFixed(2)} steps/s, duty ${duty.toFixed(2)}, half ${half.toFixed(2)}, longer ${more.toFixed(2)}, hips ${(mean(() => 0) + D.reduce((s, r) => s + r[1], 0) / M).toFixed(3)} +-${((max(...D.map((r) => r[1])) - min(...D.map((r) => r[1]))) * 50).toFixed(1)} cm`);
  return { file: name, count, rows, roots, kind: new Uint8Array(count).fill(kind[0]), stands, scale: 1, even: 1 };
}
const clampf = (x, a, b) => max(a, min(b, x));

if (process.argv[1]?.endsWith('build.mjs')) {
  const takes = [...TAKES, ...STYLE].map(read), all = strides(takes);
  const LOOPS = [
    ['walk .85', { v: .85, wide: .16, kind: [0] }], ['walk 1.15', { v: 1.15, wide: .1, kind: [0] }], ['walk 1.35', { v: 1.35, wide: .1, kind: [0] }], ['walk 1.5', { v: 1.5, wide: .1, kind: [0] }],
    ['jog 2', { v: 2, wide: .16, kind: [4] }], ['run 2.5', { v: 2.5, wide: .25, kind: [4] }], ['run 3', { v: 3, wide: .2, kind: [4] }], ['run 3.8', { v: 3.8, wide: .25, kind: [4] }],
    ['low 1', { v: 1, wide: .25, kind: [1] }],
    ['back 1.5', { v: 1.5, wide: .4, way: PI, kind: [5] }], ['back 2.1', { v: 2.1, wide: .4, way: PI, kind: [5] }],
    ['back .8', { v: .8, wide: .25, way: PI, kind: [7], quick: 1.1 }], ['back 1.15', { v: 1.15, wide: 1, way: PI, kind: [7], quick: 1.28 }],
    ['step .65', { v: .65, wide: .25, way: PI / 2, kind: [7], even: false, quick: 1.05 }], ['step .85', { v: .85, wide: 1, way: PI / 2, kind: [7], even: false, quick: 1.3 }],
    ['side 1.5', { v: 1.5, wide: .5, way: -PI / 2, kind: [5], even: false }], ['fore 1.6', { v: 1.6, wide: .5, way: -PI / 4, kind: [5], even: false }], ['aft 1.6', { v: 1.7, wide: .5, way: -PI * .75, kind: [5], even: false }],
  ];
  for (const [name, o] of LOOPS) takes.push(loop(name, all, o));
  // faster than they ran: the fastest, in longer strides
  { const o = loop('run 3.8', all, { v: 3.8, wide: .25, kind: [4] }), by = 4.6 / 3.8; for (let c = 0; c < o.count; c++) { o.roots[c * 3 + 1] *= by; for (const z of [49, 59]) o.rows[c * WIDE + z] *= by; } for (const s of o.stands) s[4] *= by; o.file = 'run 4.6'; takes.push(o); }
  const N = takes.reduce((s, t) => s + t.count, 0), top = new Float32Array(WIDE);
  for (const t of takes) for (let k = 0; k < t.rows.length; k++) top[k % WIDE] = max(top[k % WIDE], abs(t.rows[k]));
  const rows = new Int16Array(N * WIDE), roots = new Float32Array(N * 3), kind = new Uint8Array(N), list = []; let at = 0;
  for (const t of takes) {
    for (let k = 0; k < t.rows.length; k++) rows[at * WIDE + k] = round(t.rows[k] / top[k % WIDE] * 32767);
    roots.set(t.roots, at * 3); kind.set(t.kind, at);
    list.push({ name: t.file, even: t.even, from: at, count: t.count, stands: t.stands.map((s) => s.map((v) => Number(v.toFixed(4)))) }); at += t.count;
    if (say) console.log(t.file.padEnd(20), t.count, 'stands', t.stands.length, 'scale', t.scale.toFixed(3), 'low', t.kind.reduce((s, k) => s + (k === 1), 0), 'jump', t.kind.reduce((s, k) => s + (k === 2), 0), 'duty', (t.stands.reduce((s, r) => s + r[2] - r[1], 0) / t.count / 2).toFixed(2));
  }
  let head = JSON.stringify({ about: 'From the MotionMatching gem of the Open 3D Engine, github.com/o3de/o3de, Apache-2.0 OR MIT; walking backwards and sideways (BW, SW) from the 100STYLE dataset by Ian Mason, CC BY 4.0, retargeted', rate: 60 / EVERY, wide: WIDE, count: N, top: Array.from(top, (v) => Number(v.toFixed(6))), takes: list }); head += ' '.repeat((4 - (Buffer.byteLength(head) + 4) % 4) % 4);
  const size = Buffer.alloc(4); size.writeUInt32LE(Buffer.byteLength(head));
  writeFileSync('tools/third-person/takes.bin', Buffer.concat([size, Buffer.from(head), Buffer.from(roots.buffer), Buffer.from(rows.buffer), Buffer.from(kind.buffer)]));
  console.log(N, 'frames', (N / 30 / 60).toFixed(1), 'min');
}
