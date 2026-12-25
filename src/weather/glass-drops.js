// Rain standing and running on the canopy, without any rendering.
//
// The pilot sits two to six metres from the glass, where a real drop would be
// a pixel wide. Sizes here are millimetres on a windscreen at arm's length
// (REACH); each place on the canopy scales them by how far it is from the seat.
//
// A bead keeps to its site, one of a fixed scatter over the panes, and grows
// with what lands on it. Where its weight and the air outweigh the hold of the
// glass it lets go: it becomes a runner, takes up the beads in its way and
// leaves a wet track and small beads behind. Steps are of a fixed length and
// all chance comes from the seed, so the same weather gives the same glass.
export const REACH = 0.6;
const PITCH = 0.0115;           // between sites, in radians seen from the seat
const SIDE = 350, SPAN = 4.06, CELL = SPAN / SIDE;
const STEP = 1 / 60;
const HOLD = 16.5;              // a bead of sqrt(HOLD) mm lets go on an upright pane
const PUSH = 0.0019;            // the air against that hold, per (m/s)^2 and mm
export const RUNNERS = 760, TRACKS = 5200, MOVERS = TRACKS + 2 * RUNNERS;

export function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const len = (x, y, z) => Math.sqrt(x * x + y * y + z * z), cube = (x) => x * x * x;
const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

export class GlassDrops {
  // pane: { position, normal, seal, index } in the ship's own metres, seal being the way to the
  // nearest gasket; eye: where the pilot's head is.
  // Laying out the sites takes a tenth of a second: with `later`, call prepare() until it is true.
  constructor(pane, eye, seed = 1, later = false) {
    this.eye = eye;
    this.seed = seed;
    this.count = 0;
    this.wet = false;
    this.running = 0;
    this.plan = this.scatter(pane, mulberry(seed ^ 0x51ce));
    if (!later) this.prepare(Infinity);
  }

  prepare(ms) {
    if (!this.plan) return true;
    const start = performance.now();
    do { if (this.plan.next().done) { this.plan = null; this.fill(); return true; } } while (performance.now() - start < ms);
    return false;
  }

  fill() {
    const n = this.count;
    this.radius = new Float32Array(n);
    this.bead = new Float32Array(n * 4);       // place, radius in metres: what is drawn
    this.runner = new Float64Array(RUNNERS * 16);
    this.running = 0;
    this.track = new Float32Array(TRACKS * 10); // from, to, normal, width; see `ages`
    this.ages = new Float32Array(TRACKS * 2);   // seconds left, seconds in all
    this.reset();
  }

  reset() {
    this.rand = mulberry(this.seed);
    this.radius.fill(0);
    this.ages.fill(0);
    for (let i = 0; i < this.count; i++) {
      this.bead[i * 4] = this.home[i * 3];
      this.bead[i * 4 + 1] = this.home[i * 3 + 1];
      this.bead[i * 4 + 2] = this.home[i * 3 + 2];
      this.bead[i * 4 + 3] = 0;
    }
    this.running = 0;
    this.nextTrack = 0;
    this.sweep = 0;
    this.left = 0;
    this.water = 0;
    this.wet = false;
  }

  // The panes stand round the seat, so the direction from it is a chart without a fold.
  // Equal areas keep the cells alike; its one bad point is dead astern, where there is no glass.
  cell(x, y, z) {
    const s = 1 / len(x, y, z), k = Math.sqrt(2 / Math.max(1e-4, 1 - z * s)) * s;
    const u = Math.floor((x * k + SPAN / 2) / CELL), v = Math.floor((y * k + SPAN / 2) / CELL);
    return u < 1 || v < 1 || u > SIDE - 2 || v > SIDE - 2 ? -1 : v * SIDE + u;
  }

  * scatter({ position: P, normal: N, seal: S, index: I }, rand) {
    const [ex, ey, ez] = this.eye, places = [], normals = [], scales = [], cells = [], grid = new Map();
    for (let t = 0; t < I.length; t += 3) {
      if (t % 1500 === 0) yield;
      const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
      const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      const area = len(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
      const dx = P[a] - ex, dy = P[a + 1] - ey, dz = P[a + 2] - ez, away = len(dx, dy, dz);
      let tries = area / (away * PITCH) ** 2 * 1.2;
      tries = Math.floor(tries) + (rand() < tries % 1 ? 1 : 0);
      while (tries-- > 0) {
        let p = rand(), q = rand();
        if (p + q > 1) { p = 1 - p; q = 1 - q; }
        const o = 1 - p - q;
        const x = P[a] * o + P[b] * p + P[c] * q, y = P[a + 1] * o + P[b + 1] * p + P[c + 1] * q, z = P[a + 2] * o + P[b + 2] * p + P[c + 2] * q;
        let nx = N[a] * o + N[b] * p + N[c] * q, ny = N[a + 1] * o + N[b + 1] * p + N[c + 1] * q, nz = N[a + 2] * o + N[b + 2] * p + N[c + 2] * q;
        const l = 1 / len(nx, ny, nz); nx *= l; ny *= l; nz *= l;
        const rx = x - ex, ry = y - ey, rz = z - ez, d = len(rx, ry, rz);
        const seal = S[I[t]] * o + S[I[t + 1]] * p + S[I[t + 2]] * q;
        if (seal < 0.006 * d || nx * rx + ny * ry + nz * rz < 0.05 * d) continue;
        const cell = this.cell(rx, ry, rz);
        if (cell < 0) continue;
        let near = false;
        for (let k = 0; k < 9 && !near; k++) for (const j of grid.get(cell + k % 3 - 1 + (Math.floor(k / 3) - 1) * SIDE) ?? []) {
          if (len(places[j * 3] - x, places[j * 3 + 1] - y, places[j * 3 + 2] - z) < d * PITCH * 0.45) { near = true; break; }
        }
        if (near) continue;
        const i = scales.length;
        places.push(x, y, z); normals.push(nx, ny, nz); scales.push(clamp(d, 1.4, 7) / REACH / 1000); cells.push(cell);
        if (!grid.has(cell)) grid.set(cell, []);
        grid.get(cell).push(i);
      }
    }
    yield;
    const n = this.count = scales.length;
    this.home = new Float32Array(places);
    this.normal = new Float32Array(normals);
    this.scale = new Float32Array(scales);      // metres on the pane for a millimetre at arm's length
    this.hold = new Float32Array(n);
    for (let i = 0; i < n; i++) this.hold[i] = 0.72 + 0.62 * rand();
    // some places gather water and others hardly do: beads of one age are of every size
    this.gather = new Float32Array(n);
    for (let i = 0; i < n; i++) this.gather[i] = 0.16 + 1.75 * rand() ** 3.2;
    this.start = new Int32Array(SIDE * SIDE + 1);
    for (const c of cells) this.start[c + 1]++;
    for (let c = 0; c < SIDE * SIDE; c++) this.start[c + 1] += this.start[c];
    this.items = new Int32Array(n);
    const at = this.start.slice();
    for (let i = 0; i < n; i++) this.items[at[cells[i]]++] = i;
  }

  // weather: { rain 0..1, mist 0..1, down: [x, y, z], air: [x, y, z] }, both in the ship's own axes:
  // which way is down, and the wind that blows on the hull in m/s.
  advance(dt, weather) {
    this.left = Math.min(this.left + dt, 0.1);
    while (this.left >= STEP) { this.left -= STEP; this.step(weather); }
    return this.wet;
  }

  step({ rain = 0, mist = 0, down, air }) {
    this.speed = len(air[0], air[1], air[2]);
    this.down = down; this.air = air;
    if (rain > 0.004 || mist > 0.02) this.wet = true;
    if (!this.wet) return;
    this.fall(rain, mist);
    this.settle();
    this.run();
    for (let i = 0; i < TRACKS; i++) if (this.ages[i * 2] > 0) this.ages[i * 2] -= STEP;
    if (rain <= 0.004 && mist <= 0.02 && !this.running && !this.water) {
      let any = false;
      for (let i = 0; i < this.count && !any; i++) any = this.radius[i] > 0;
      if (!any) this.wet = false;
    }
  }

  // how hard weight and air pull a bead of r mm along the pane, against HOLD
  pull(nx, ny, nz, r, out) {
    const g = this.down, w = this.air;
    const gn = g[0] * nx + g[1] * ny + g[2] * nz, wn = w[0] * nx + w[1] * ny + w[2] * nz;
    const ax = w[0] - wn * nx, ay = w[1] - wn * ny, az = w[2] - wn * nz, va = len(ax, ay, az);
    const weight = r * r, push = PUSH * va * r;
    out[0] = (g[0] - gn * nx) * weight + ax * push;
    out[1] = (g[1] - gn * ny) * weight + ay * push;
    out[2] = (g[2] - gn * nz) * weight + az * push;
    out[3] = va;
    return len(out[0], out[1], out[2]);
  }

  fall(rain, mist) {
    const { rand, normal, radius, count } = this, g = this.down, w = this.air;
    // rain comes down at some eight metres a second, and the ship flies into it
    const vx = g[0] * 8 + w[0], vy = g[1] * 8 + w[1], vz = g[2] * 8 + w[2];
    const most = clamp(len(vx, vy, vz) / 8, 1, 3), rate = 2.3 * rain ** 1.2;
    let hits = count * STEP * rate * most;
    hits = Math.floor(hits) + (rand() < hits % 1 ? 1 : 0);
    while (hits-- > 0) {
      const i = Math.floor(rand() * count), chance = rand(), size = rand();
      const facing = -(vx * normal[i * 3] + vy * normal[i * 3 + 1] + vz * normal[i * 3 + 2]) / 8;
      if (chance * most > Math.max(facing, 0.1)) continue;
      this.wetSite(i, (0.5 + 2.1 * size * size * size * size * (0.5 + 0.5 * rain)) * this.gather[i]);
    }
    // a cloud only leaves the finest beads
    let dew = mist > 0.02 ? count * STEP * 0.7 * mist : 0;
    dew = Math.floor(dew) + (rand() < dew % 1 ? 1 : 0);
    while (dew-- > 0) { const i = Math.floor(rand() * count); if (radius[i] < 0.75) this.wetSite(i, 0.42); }
  }

  wetSite(i, r) {
    const { radius } = this;
    radius[i] = Math.cbrt(cube(radius[i]) + cube(r));
    if (radius[i] > 1.1) this.join(i);
    this.draw(i);
    this.test(i);
  }

  draw(i) { this.bead[i * 4 + 3] = this.radius[i] * this.scale[i]; }

  // a bead that has grown into its neighbours takes them in
  join(i) {
    const { radius, bead, scale, start, items } = this, [ex, ey, ez] = this.eye;
    const x = bead[i * 4], y = bead[i * 4 + 1], z = bead[i * 4 + 2], cell = this.cell(x - ex, y - ey, z - ez);
    if (cell < 0) return;
    for (let v = -SIDE; v <= SIDE; v += SIDE) for (let k = start[cell + v - 1]; k < start[cell + v + 2]; k++) {
      const j = items[k];
      if (j === i || radius[j] <= 0 || radius[j] > radius[i]) continue;
      const gap = len(bead[j * 4] - x, bead[j * 4 + 1] - y, bead[j * 4 + 2] - z) / scale[i];
      if (gap > (radius[i] + radius[j]) * 0.96) continue;
      const a = cube(radius[i]), b = cube(radius[j]), t = Math.min(b / (a + b), 0.3);
      for (let c = 0; c < 3; c++) bead[i * 4 + c] += (bead[j * 4 + c] - bead[i * 4 + c]) * t;
      radius[i] = Math.cbrt(a + b);
      radius[j] = 0;
      this.draw(j);
    }
  }

  test(i) {
    const { normal, radius } = this, r = radius[i];
    if (r < 0.55) return;
    const f = this.pull(normal[i * 3], normal[i * 3 + 1], normal[i * 3 + 2], r, FORCE);
    if (f < HOLD * this.hold[i] && r < 5.2) return;
    if (this.running >= RUNNERS / (1 + FORCE[3] / 170) || (r >= 5.2 && f < 2)) { radius[i] = FORCE[3] > 25 && f >= 2 ? r * 0.72 : Math.min(r, 5.2); this.draw(i); return; } // (what the air tears off is gone)
    const o = this.running++ * 16, R = this.runner, { bead } = this;
    R[o] = bead[i * 4]; R[o + 1] = bead[i * 4 + 1]; R[o + 2] = bead[i * 4 + 2];
    R[o + 3] = R[o + 4] = R[o + 5] = 0;
    R[o + 6] = r; R[o + 7] = this.rand() * 100;        // size, its own number
    R[o + 8] = 0; R[o + 9] = i;                        // way since the last bead it left, nearest site
    R[o + 10] = R[o]; R[o + 11] = R[o + 1]; R[o + 12] = R[o + 2]; R[o + 13] = 0; // where its track was last laid
    R[o + 14] = 0; R[o + 15] = 0;                      // seconds at rest, way in all
    radius[i] = 0;
    this.draw(i);
  }

  // drying, and beads that a change of speed or attitude lets go; a sixteenth of the glass a step
  settle() {
    const { radius, count } = this, dry = STEP * 16 * (0.028 + 0.0011 * Math.min(this.speed, 120));
    let water = 0;
    for (let i = this.sweep; i < count; i += 16) {
      if (radius[i] <= 0) continue;
      radius[i] -= dry * (0.7 + 0.5 * this.hold[i]);
      if (radius[i] < 0.2) radius[i] = 0;
      else water = 1;
      this.draw(i);
      this.test(i);
    }
    this.sweep = (this.sweep + 1) % 16;
    this.water = water;
  }

  nearest(x, y, z) {
    const { home, start, items } = this, [ex, ey, ez] = this.eye, cell = this.cell(x - ex, y - ey, z - ez);
    let best = -1, least = Infinity;
    if (cell < 0) return best;
    for (let v = -SIDE; v <= SIDE; v += SIDE) for (let k = start[cell + v - 1]; k < start[cell + v + 2]; k++) {
      const j = items[k], d = (home[j * 3] - x) ** 2 + (home[j * 3 + 1] - y) ** 2 + (home[j * 3 + 2] - z) ** 2;
      if (d < least) { least = d; best = j; }
    }
    this.away = Math.sqrt(least);
    return best;
  }

  run() {
    const R = this.runner, { radius, bead, scale, normal, home, start, items, rand } = this, [ex, ey, ez] = this.eye;
    for (let k = this.running - 1; k >= 0; k--) {
      const o = k * 16;
      let gone = false, left = STEP;
      while (left > 1e-6 && !gone) {
        const s = R[o + 9], nx = normal[s * 3], ny = normal[s * 3 + 1], nz = normal[s * 3 + 2], S = scale[s], r = R[o + 6];
        const f = this.pull(nx, ny, nz, r, FORCE), va = FORCE[3];
        // the glass holds here more and there less, and a small drop stops at the next hold
        const calm = 1 / (1 + (va / 24) ** 2), grip = HOLD * (0.42 + 0.5 * calm * Math.sin(R[o + 7] + R[o + 15] * 0.21) * Math.sin(R[o + 7] * 3 + R[o + 15] * 0.077));
        const pace = f > grip ? Math.min((f - grip) * (5.2 + 0.24 * va), 2600) : 0;
        let dx = FORCE[0] / (f || 1), dy = FORCE[1] / (f || 1), dz = FORCE[2] / (f || 1);
        // it wanders as it goes down, and flies straight
        const turn = calm * (0.34 * Math.sin(R[o + 15] * 0.062 + R[o + 7] * 7) + 0.20 * Math.sin(R[o + 15] * 0.143 + R[o + 7] * 13));
        const cx = ny * dz - nz * dy, cy = nz * dx - nx * dz, cz = nx * dy - ny * dx;
        dx += cx * turn; dy += cy * turn; dz += cz * turn;
        const ease = 1 - Math.exp(-left * 11);
        R[o + 3] += (dx * pace - R[o + 3]) * ease; R[o + 4] += (dy * pace - R[o + 4]) * ease; R[o + 5] += (dz * pace - R[o + 5]) * ease;
        const v = len(R[o + 3], R[o + 4], R[o + 5]);
        const dt = Math.min(left, (v < 700 ? 6 : 13) / Math.max(v, 1));
        left -= dt;
        if (v < 2) { R[o + 14] += dt; if (R[o + 14] > 0.25) { this.rest(o, s); gone = true; } if (left < 1e-6 || gone) break; continue; }
        R[o + 14] = 0;
        let x = R[o] + R[o + 3] * S * dt, y = R[o + 1] + R[o + 4] * S * dt, z = R[o + 2] + R[o + 5] * S * dt;
        const cell = this.cell(x - ex, y - ey, z - ez);
        let next = -1, least = Infinity, size = r;
        if (cell >= 0) for (let b = -SIDE; b <= SIDE; b += SIDE) for (let q = start[cell + b - 1], end = start[cell + b + 2]; q < end; q++) {
          const j = items[q], hx = home[j * 3] - x, hy = home[j * 3 + 1] - y, hz = home[j * 3 + 2] - z, d = hx * hx + hy * hy + hz * hz;
          if (d < least) { least = d; next = j; }
          if (radius[j] <= 0) continue;
          const reach = (size + radius[j] * 0.85) * S;
          if ((bead[j * 4] - x) ** 2 + (bead[j * 4 + 1] - y) ** 2 + (bead[j * 4 + 2] - z) ** 2 > reach * reach) continue;
          size = Math.cbrt(cube(size) + cube(radius[j]));
          radius[j] = 0;
          this.draw(j);
        }
        this.away = Math.sqrt(least);
        if (next < 0 || this.away > scale[next] * 1000 * REACH * PITCH * 2.1) { gone = true; break; }   // into the gasket
        // back onto the pane: the plane of the nearest site, along the line from the seat
        const qx = normal[next * 3], qy = normal[next * 3 + 1], qz = normal[next * 3 + 2];
        const t = ((home[next * 3] - ex) * qx + (home[next * 3 + 1] - ey) * qy + (home[next * 3 + 2] - ez) * qz)
          / ((x - ex) * qx + (y - ey) * qy + (z - ez) * qz);
        x = ex + (x - ex) * t; y = ey + (y - ey) * t; z = ez + (z - ez) * t;
        R[o] = x; R[o + 1] = y; R[o + 2] = z; R[o + 9] = next;
        const way = v * dt;
        R[o + 8] += way; R[o + 13] += way; R[o + 15] += way;
        // the track takes its share, the faster the thinner
        const thin = 1 + va / 20;
        size = Math.cbrt(Math.max(0, cube(size) - way * 0.05 * size * size / thin));
        if (size > 6.4) size = 6.4;
        if (R[o + 13] > 5.4 + (1 - calm) * (9 + v * 0.035)) this.lay(o, S, qx, qy, qz, size, va);
        const every = (3.5 + 9 * rand()) * (0.6 + size * 0.28) * (1 + va / 60);
        if (R[o + 8] > every && size > 0.8) {
          R[o + 8] = 0;
          const j = this.nearest(x - (R[o + 3] / v) * size * 1.5 * S, y - (R[o + 4] / v) * size * 1.5 * S, z - (R[o + 5] / v) * size * 1.5 * S);
          if (j >= 0 && radius[j] <= 0) {
            const drop = size * (0.16 + 0.26 * rand()), slip = (rand() - 0.5) * size * 0.7 * S, back = size * (1.25 + rand()) * S / v;
            bead[j * 4] = x - R[o + 3] * back + cx * slip; bead[j * 4 + 1] = y - R[o + 4] * back + cy * slip; bead[j * 4 + 2] = z - R[o + 5] * back + cz * slip;
            radius[j] = drop;
            this.draw(j);
            size = Math.cbrt(Math.max(0, cube(size) - cube(drop)));
          }
        }
        R[o + 6] = size;
        if (size < 0.5) { this.rest(o, next); gone = true; }
      }
      if (gone) { this.running--; if (k !== this.running) R.copyWithin(o, this.running * 16, this.running * 16 + 16); }
    }
  }

  // a runner come to rest is a bead again
  rest(o, s) {
    const R = this.runner, { radius, bead } = this;
    radius[s] = Math.cbrt(cube(radius[s]) + cube(R[o + 6]));
    bead[s * 4] = R[o]; bead[s * 4 + 1] = R[o + 1]; bead[s * 4 + 2] = R[o + 2];
    this.draw(s);
  }

  lay(o, S, nx, ny, nz, size, va) {
    const R = this.runner, i = this.nextTrack, T = this.track, a = i * 10;
    this.nextTrack = (i + 1) % TRACKS;
    T[a] = R[o + 10]; T[a + 1] = R[o + 11]; T[a + 2] = R[o + 12];
    T[a + 3] = R[o]; T[a + 4] = R[o + 1]; T[a + 5] = R[o + 2];
    T[a + 6] = nx; T[a + 7] = ny; T[a + 8] = nz;
    T[a + 9] = this.width(size, va) * S;
    this.ages[i * 2] = this.ages[i * 2 + 1] = 0.42 + 2.4 / (1 + va / 16);
    R[o + 10] = R[o]; R[o + 11] = R[o + 1]; R[o + 12] = R[o + 2]; R[o + 13] = 0;
  }

  width(size, va) { return Math.max(0.72, Math.min(size * 0.62, 0.9 + size * 0.3) / (1 + va / 190)); }

  // Live tracks, then runners, each with the track it has not laid down yet, as the instances the shader takes:
  // place and radius; normal and number (a track: strength); lengthwise vector and kind.
  movers(place, face, tail) {
    const R = this.runner, T = this.track;
    let n = 0;
    for (let i = 0; i < TRACKS; i++) {
      const left = this.ages[i * 2];
      if (left <= 0) continue;
      const a = i * 10, o = n++ * 4, t = left / this.ages[i * 2 + 1];
      place[o] = T[a]; place[o + 1] = T[a + 1]; place[o + 2] = T[a + 2]; place[o + 3] = T[a + 9] * (0.45 + 0.55 * t);
      face[o] = T[a + 6]; face[o + 1] = T[a + 7]; face[o + 2] = T[a + 8]; face[o + 3] = t;
      tail[o] = T[a + 3] - T[a]; tail[o + 1] = T[a + 4] - T[a + 1]; tail[o + 2] = T[a + 5] - T[a + 2]; tail[o + 3] = 2;
    }
    for (let k = 0; k < this.running; k++) {
      const b = k * 16, o = n++ * 4, s = R[b + 9], S = this.scale[s], v = len(R[b + 3], R[b + 4], R[b + 5]);
      const long = v < 1 ? 0 : (Math.min(0.7, v / 110) * R[b + 6] + Math.min(v * 0.011, 34)) * S / v;
      place[o] = R[b]; place[o + 1] = R[b + 1]; place[o + 2] = R[b + 2]; place[o + 3] = R[b + 6] * S * (0.42 + 0.58 / (1 + v / 420));
      face[o] = this.normal[s * 3]; face[o + 1] = this.normal[s * 3 + 1]; face[o + 2] = this.normal[s * 3 + 2]; face[o + 3] = R[b + 7] / 100;
      tail[o] = R[b + 3] * long; tail[o + 1] = R[b + 4] * long; tail[o + 2] = R[b + 5] * long; tail[o + 3] = 1;
      if (R[b + 13] < 0.5) continue;
      const p = n++ * 4;
      place[p] = R[b + 10]; place[p + 1] = R[b + 11]; place[p + 2] = R[b + 12]; place[p + 3] = this.width(R[b + 6], this.speed) * S;
      face[p] = face[o]; face[p + 1] = face[o + 1]; face[p + 2] = face[o + 2]; face[p + 3] = 1;
      tail[p] = R[b] - R[b + 10]; tail[p + 1] = R[b + 1] - R[b + 11]; tail[p + 2] = R[b + 2] - R[b + 12]; tail[p + 3] = 2;
    }
    return n;
  }
}
const FORCE = [0, 0, 0, 0];
