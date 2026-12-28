// What the body does, taken from people who did it. There are 27 minutes of
// them (learn/build.mjs), and as many again seen in a mirror. The player is
// always somewhere in there, going on frame by frame; ten times a second it is
// asked whether another place fits better where they are going to be in the next
// second, with the feet and hips as they are now, and if so it goes on from
// there. What the two places differ by dies away in a fifth of a second.
import { clamp, smoothstep, wrap } from './mover.js';

const { hypot, sin, cos, sqrt, abs, min, max, exp, PI } = Math;
const AHEAD = [.22, .48, .90], F = 28;
export const WIDE = 68, ARM = [12, 30], FOOT = [48, 58];

// How a pose is seen in a mirror: what changes sides, and what changes sign.
export const FLIP = new Int8Array(WIDE), SWAP = new Int8Array(WIDE);
{
  const vec = [-1, 1, 1], turn = [1, -1, -1], rows = [...vec, ...turn, ...turn, ...turn]; // hips, and three turns
  const arm = [...turn, ...vec, ...vec, ...vec, ...vec, ...vec], leg = [-1, 1, 1, 1, -1, -1, 1, -1, 1, 1];
  [...rows, ...arm, ...arm, ...leg, ...leg].forEach((s, k) => { FLIP[k] = s; SWAP[k] = k < 12 ? k : k < 48 ? 12 + (k - 12 + 18) % 36 : 48 + (k - 48 + 10) % 20; });
}

export class Takes {
  constructor(buffer) {
    const size = new Uint32Array(buffer, 0, 1)[0], head = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, size))), N = head.count;
    this.rate = head.rate; this.N = N; this.takes = head.takes;
    this.scale = Float32Array.from(head.top, (t) => t / 32767);
    let at = 4 + size; this.roots = new Float32Array(buffer, at, N * 3); at += N * 12;
    this.rows = new Int16Array(buffer, at, N * WIDE); at += N * WIDE * 2; this.kind = new Uint8Array(buffer.slice(at, at + N));
    this.takeOf = new Uint8Array(N); this.near = [new Int32Array(N), new Int32Array(N)]; this.stands = []; this.even = new Uint8Array(N);
    this.takes.forEach((t, k) => {
      this.takeOf.fill(k, t.from, t.from + t.count); if (t.even) this.even.fill(1, t.from, t.from + t.count);
      for (const i of [0, 1]) {
        const mine = t.stands.filter((s) => s[0] === i).map(([, a, b, x, z, dir]) => ({ from: a + t.from, to: b + t.from, x, z, dir })), first = this.stands.length;
        mine.forEach((o, n) => { o.next = mine[n + 1] || o; }); this.stands.push(...mine);
        // the one it is in, or else the next
        for (let g = t.from, j = 0; g < t.from + t.count; g++) { while (j < mine.length && mine[j].to < g) j++; this.near[i][g] = j < mine.length ? first + j : -1; }
      }
    });
    this.learn();
  }

  value(g, k) { return this.rows[g * WIDE + k] * this.scale[k]; }
  /** The pose at a place between two frames, as it is or in the mirror. */
  pose(f, m, out, from = 0, to = WIDE) {
    // through the frames on a curve: thirty a second in straight lines can be seen
    const g = clamp(f, 0, this.N - 1) | 0, u = f - g, t = this.takes[this.takeOf[g]], end = t.from + t.count - 1, u2 = u * u, u3 = u2 * u, { rows, scale } = this;
    const a = g * WIDE, b = min(g + 1, end) * WIDE, z = max(g - 1, t.from) * WIDE, c = min(g + 2, end) * WIDE, wz = -.5 * u + u2 - .5 * u3, wa = 1 - 2.5 * u2 + 1.5 * u3, wb = .5 * u + 2 * u2 - 1.5 * u3, wc = -.5 * u2 + .5 * u3;
    for (let k = from; k < to; k++) { const j = m ? SWAP[k] : k; out[k] = (rows[z + j] * wz + rows[a + j] * wa + rows[b + j] * wb + rows[c + j] * wc) * scale[j] * (m ? FLIP[k] : 1); }
    return out;
  }
  root(f, out) {
    const g = clamp(f, 0, this.N - 1.001) | 0, u = clamp(f - g, 0, 1), r = this.roots, a = g * 3, b = a + 3;
    out.x = r[a] + (r[b] - r[a]) * u; out.z = r[a + 1] + (r[b + 1] - r[a + 1]) * u; out.yaw = r[a + 2] + (r[b + 2] - r[a + 2]) * u;
    return out;
  }
  /** A place on the ground of a take, from the body as it is at `f`. */
  rel(f, m, x, z, dir, out) {
    const { x: rx, z: rz, yaw } = this.root(f, _r), a = x - rx, b = z - rz, s = m ? -1 : 1;
    out.x = (a * cos(yaw) - b * sin(yaw)) * s; out.z = a * sin(yaw) + b * cos(yaw); out.dir = wrap(dir - yaw) * s;
    return out;
  }

  // What each frame is found by: where it goes from there, and how the feet and
  // the hips are. In the same measure for all, times how much it matters.
  learn() {
    const { N, rate, roots, takeOf, takes, kind } = this, all = this.found = new Float32Array(N * F), fit = this.fit = new Uint8Array(N).fill(9), row = new Float32Array(F), p = {};
    for (let g = 0; g < N; g++) {
      const t = takes[takeOf[g]], end = t.from + t.count - 1, here = this.root(g, { x: 0, z: 0, yaw: 0 }), { x, z, yaw } = here, cs = cos(yaw), sn = sin(yaw);
      AHEAD.forEach((s, k) => { this.root(min(end, g + s * rate), p); const a = p.x - x, b = p.z - z, d = p.yaw - yaw; row[k * 2] = a * cs - b * sn; row[k * 2 + 1] = a * sn + b * cs; row[6 + k * 2] = sin(d); row[7 + k * 2] = cos(d); });
      const g0 = max(t.from, g - 1), g1 = min(end, g + 1), dt = (g1 - g0) / rate;
      const world = (q, i) => { const r = q * 3, c = cos(roots[r + 2]), s = sin(roots[r + 2]), lx = this.value(q, i), lz = this.value(q, i === 0 ? 2 : i + 1); return [roots[r] + lx * c + lz * s, roots[r + 1] - lx * s + lz * c, this.value(q, i === 0 ? 1 : i + 2)]; };
      const flow = (i, to) => { const a = world(g0, i), b = world(g1, i), vx = (b[0] - a[0]) / dt, vz = (b[1] - a[1]) / dt; row[to] = vx * cs - vz * sn; row[to + 1] = vx * sn + vz * cs; row[to + 2] = (b[2] - a[2]) / dt; };
      for (const i of [0, 1]) { const k = FOOT[i]; row[12 + i * 3] = this.value(g, k); row[13 + i * 3] = this.value(g, k + 1); row[14 + i * 3] = this.value(g, k + 2); flow(k, 18 + i * 3); }
      flow(0, 24); row[27] = this.value(g, 1);
      all.set(row, g * F);
      // nobody goes about with the arms straight out: that is before the take begins
      const out = this.value(g, 16) > -.35 && this.value(g, 34) > -.35;
      if (out) for (let q = max(t.from, g - 20); q <= min(end, g + 20); q++) kind[q] = 3;
    }
    for (let g = 0; g < N; g++) { const t = takes[takeOf[g]]; if (g > t.from + 10 && g < t.from + t.count - 1 - AHEAD[2] * rate) fit[g] = kind[g]; }
    // what is soon going to be something else is gone through, but not gone to
    for (let g = 0; g < N; g++) if (fit[g] < 9 && (kind[min(N - 1, g + 14)] !== kind[g] || kind[min(N - 1, g + 7)] !== kind[g])) fit[g] = 9;
    const groups = [[0, 6, 1.0], [6, 12, 1.5], [12, 18, .75], [18, 24, 1.0], [24, 27, 1.0], [27, 28, .5]], mean = this.mean = new Float32Array(F), by = this.by = new Float32Array(F);
    for (const [a, b, weight] of groups) {
      let spread = 0;
      for (let k = a; k < b; k++) { let s = 0, q = 0; for (let g = 0; g < N; g++) { const v = all[g * F + k]; s += v; q += v * v; } mean[k] = s / N; spread += sqrt(max(0, q / N - mean[k] ** 2)) / (b - a); }
      for (let k = a; k < b; k++) by[k] = weight / spread;
    }
    for (let g = 0; g < N; g++) for (let k = 0; k < F; k++) all[g * F + k] = (all[g * F + k] - mean[k]) * by[k];
    // the same in the mirror: only what is asked for is turned round, and asked again
    this.turned = Array.from({ length: F }, (_, k) => (k < 6 ? [k, k % 2 ? 1 : -1] : k < 12 ? [k, k % 2 ? 1 : -1] : k < 24 ? [(k - 12) % 6 < 3 ? k + 3 : k - 3, (k - 12) % 3 ? 1 : -1] : [k, k === 24 ? -1 : 1]));
  }
  row(g, m, out) { // as it was measured, not weighed
    const { found, mean, by, turned } = this;
    for (let k = 0; k < F; k++) { const [j, s] = m ? turned[k] : [k, 1]; out[k] = (found[g * F + j] / by[j] + mean[j]) * s; }
    return out;
  }
  /** The nearest to `ask`, if there is one nearer than `cost`: [frame, mirrored, cost]. Strides made to go on and on are nearer by `even`. */
  search(ask, kind, cost, even) {
    const { found, fit, N, mean, by, turned, even: made } = this; let best = -1, side = 0;
    for (const m of [0, 1]) {
      for (let k = 0; k < F; k++) { const [j, s] = m ? turned[k] : [k, 1]; _ask[j] = (ask[k] * s - mean[j]) * by[j]; }
      for (let g = 0, at = 0; g < N; g++, at += F) {
        if (!(kind >> fit[g] & 1)) continue;
        let c = made[g] ? -even : 0;
        for (let k = 0; k < F;) { let d = _ask[k] - found[at + k]; c += d * d; k++; d = _ask[k] - found[at + k]; c += d * d; k++; d = _ask[k] - found[at + k]; c += d * d; k++; d = _ask[k] - found[at + k]; c += d * d; k++; if (c >= cost) break; }
        if (c < cost) { cost = c; best = g; side = m; }
      }
    }
    return [best, side, cost];
  }
  cost(ask, g, m, even) {
    const { found, mean, by, turned } = this; let c = this.even[g] ? -even : 0;
    for (let k = 0; k < F; k++) { const [j, s] = m ? turned[k] : [k, 1], d = (ask[k] * s - mean[j]) * by[j] - found[g * F + j]; c += d * d; }
    return c;
  }
}
const _r = {}, _ask = new Float32Array(F), _row = new Float32Array(F);

/** One body's way through the takes. */
export class Motion {
  constructor(takes) {
    this.takes = takes; this.raw = new Float64Array(WIDE); this.pose = new Float64Array(WIDE); this.off = new Float64Array(WIDE); this.vel = new Float64Array(WIDE); this.last = new Float64Array(WIDE); this.speed = new Float64Array(WIDE);
    this.ask = new Float32Array(F);
    this.reset();
  }
  reset() { this.f = -1; this.m = 0; this.rate = this.quick = 1; this.since = 9; this.leapt = false; this.leaps = 0; this.off.fill(0); this.vel.fill(0); this.was = { x: 0, z: 0, aim: 0, kind: 0 }; }

  // Where the player will be, seen from where they are, and the feet as they
  // are in the frame that is on.
  query(mover, kind, height, boots) {
    const { ask, takes } = this, { s } = mover, cs = cos(s.yaw), sn = sin(s.yaw), p = _r;
    if (this.f >= 0) takes.row(Math.round(this.f), this.m, ask); else ask.fill(0);
    AHEAD.forEach((t, k) => { mover.at(t, _p); const a = _p.x - s.x, b = _p.z - s.z, d = _p.yaw - s.yaw; ask[k * 2] = a * cs - b * sn; ask[k * 2 + 1] = a * sn + b * cs; ask[6 + k * 2] = sin(d); ask[7 + k * 2] = cos(d); });
    if (boots) for (const b of boots) { // as they really are
      const k = b.i * 3, x = b.ankle.x - s.x, z = b.ankle.z - s.z, q = b.swing ? 1 : 0;
      ask[12 + k] = x * cs - z * sn; ask[13 + k] = x * sn + z * cs; ask[14 + k] = max(0, b.ankle.y - mover.y - .095);
      ask[18 + k] = (b.vel.x * cs - b.vel.z * sn) * q; ask[19 + k] = (b.vel.x * sn + b.vel.z * cs) * q; ask[20 + k] = b.vel.y * q;
      ask[24] = s.vx * cs - s.vz * sn; ask[25] = s.vx * sn + s.vz * cs; ask[26] = 0;
    }
    ask[27] = height;
    return ask;
  }

  update(dt, mover, crouch, { urge = false, boots = null, haste = 1 } = {}) {
    // Low, with the eyes held on something, running, or walking: each from its own
    const { takes } = this, kind = crouch ? 2 : mover.ask.aim ? this.held(mover) : mover.ask.run && mover.ask.on || mover.speed > 2.1 ? 17 : 1, a = mover.ask, { was } = this, first = this.f < 0;
    this.since += dt; this.leapt = false;
    this.quick = this.rate * haste; // frames go by this much faster than they were taken
    if (!first) this.f += dt * takes.rate * this.quick;
    const changed = hypot(a.x - was.x, a.z - was.z) > .9 || kind !== was.kind || urge || abs(wrap((a.aim ? a.aimYaw : 0) - was.aim)) > .5;
    const still = mover.speed < .1 && !a.on && abs(mover.s.spin) < .1;
    const g = min(takes.N - 1, Math.round(max(0, this.f))), is = takes.kind[g], T = takes.takes[takes.takeOf[g]];
    // where it cannot go on, and where it had better not
    const out = first || is === 3 || is === 2 || (is === 1) !== crouch || g > T.from + T.count - 9, amiss = !(kind >> is & 1);
    if (first || out || changed || this.since > (still ? .5 : .1)) {
      const ask = this.query(mover, kind, crouch ? .72 : .955, first || urge ? boots : null);
      // to stay costs a little less than to go
      mover.at(.8, _p); const v = hypot(_p.vx, _p.vz), even = a.on ? 2.2 * (1 - smoothstep(abs(v - mover.speed) / max(1, v), .08, .35)) * (1 - smoothstep(abs(_p.yaw - mover.s.yaw), .12, .5)) : 0;
      const stay = out ? 1e9 : takes.cost(ask, g, this.m, even) - (changed ? .02 : still ? 1.2 : .25) + (amiss ? 1 : 0);
      const [to, m, cost] = takes.search(ask, kind, stay, even); this.stay = stay;
      this.price = to < 0 ? stay : cost;
      if (to >= 0 && !(m === this.m && abs(to - this.f) < 6 && !first)) this.leap(to, m, first);
      this.since = 0; Object.assign(was, { x: a.x, z: a.z, aim: a.aim ? a.aimYaw : 0, kind });
    }
    // As quick as the player is going, within reason: the rest is longer steps
    const p = takes.root(this.f - 2, {}), q = takes.root(this.f + 2, {}), pace = hypot(q.x - p.x, q.z - p.z) * takes.rate / 4, v = mover.speed;
    this.pace = pace;
    const want = pace > .45 && v > .45 ? clamp((v / pace) ** .65, .86, 1.28) : 1;
    this.rate += (want - this.rate) * (1 - exp(-9 * dt));

    takes.pose(this.f, this.m, this.raw);
    const y = 4 * Math.LN2 / .17 / 2, e = exp(-y * dt), { off, vel, pose, raw, last, speed } = this;
    for (let k = 0; k < WIDE; k++) {
      const j1 = vel[k] + off[k] * y; off[k] = e * (off[k] + j1 * dt); vel[k] = e * (vel[k] - j1 * y * dt);
      pose[k] = raw[k] + off[k];
      if (dt > 0) speed[k] = this.leaps ? (pose[k] - last[k]) / dt : 0;
      last[k] = pose[k];
    }
    this.leaps++;
  }

  // With the eyes held on something: ahead as anyone walks, back and to the side
  // at ease, and in a hurry on the toes, as a fighter does
  held({ ask, s, speed }) {
    const x = ask.on ? ask.x : s.vx, z = ask.on ? ask.z : s.vz, d = hypot(x, z); if (d < .3) return 1;
    if ((-x * sin(s.yaw) - z * cos(s.yaw)) / d > .72) return ask.run ? 17 : 1;
    return ask.on ? (ask.run ? 32 : 128) : speed > 1.4 ? 161 : 129;
  }

  // On from another place, from the pose there is, as fast as it was changing.
  leap(to, m, first) {
    const { takes, off, vel, pose, speed } = this;
    this.f = to; this.m = m; this.leapt = true; this.jumps = (this.jumps || 0) + 1;
    if (first) { off.fill(0); vel.fill(0); return; }
    takes.pose(to, m, _a); takes.pose(min(takes.N - 1, to + 1), m, _b);
    for (let k = 0; k < WIDE; k++) { off[k] = pose[k] - _a[k]; vel[k] = clamp(speed[k] - (_b[k] - _a[k]) * takes.rate * this.quick, -14, 14); }
  }

  /** Of a boot, in the take: whether it is down, where, and where next. */
  foot(i) {
    const { takes, f, m } = this, g = min(takes.N - 1, Math.floor(f)), j = m ? 1 - i : i, k = takes.near[j][g], stand = k >= 0 ? takes.stands[k] : null, o = _foot[i];
    o.stand = stand; o.down = !!stand && f >= stand.from && f <= stand.to;
    o.left = stand ? max(0, stand.from - f) / takes.rate / this.rate : .3; o.stays = stand ? (stand.to - max(f, stand.from)) / takes.rate / this.rate : .3;
    return o;
  }
  /** A leg at some frame, by name; at the one that is on, with what is left of the last leap in it. */
  leg(i, f, out = _leg[i]) {
    const k = FOOT[i], p = f === this.f ? this.pose : this.takes.pose(clamp(f, 0, this.takes.N - 1), this.m, _a, k, k + 10);
    out.x = p[k]; out.z = p[k + 1]; out.h = p[k + 2]; out.pitch = p[k + 3]; out.dir = p[k + 4]; out.roll = p[k + 5]; out.toe = p[k + 6];
    return out;
  }
  tall(f) { return this.takes.value(clamp(f, 0, this.takes.N - 1) | 0, 1); }
  pitch(i, f) { return this.leg(i, f, _other).pitch; }
  lands(i, stand) { return this.leg(i, stand.from, _other); }
  /** Where a boot is on the ground of its take, how high and how it hangs, just as it was. */
  place(i, f, out) {
    const { takes, m } = this, j = m ? 1 - i : i, k = FOOT[j], g = clamp(f, 0, takes.N - 1.001) | 0, u = clamp(f - g, 0, 1), v = (c) => takes.value(g, k + c) * (1 - u) + takes.value(g + 1, k + c) * u;
    const { x, z, yaw } = takes.root(f, _r), a = v(0), b = v(1);
    out.x = x + a * cos(yaw) + b * sin(yaw); out.z = z - a * sin(yaw) + b * cos(yaw); out.h = v(2); out.pitch = v(3);
    const s = takes.near[j][g], stand = s >= 0 ? takes.stands[s] : null; out.down = !!stand && f >= stand.from;
    return out;
  }
  rel(f, stand, out) { return this.takes.rel(f, this.m, stand.x, stand.z, stand.dir, out); }
}
const _p = {}, _a = new Float64Array(WIDE), _b = new Float64Array(WIDE), _foot = [{}, {}], _leg = [{}, {}], _other = {};
export const loadTakes = async (url = '/tools/third-person/takes.bin') => new Takes(await (await fetch(url)).arrayBuffer());
