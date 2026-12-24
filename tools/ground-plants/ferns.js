// Ferns grown pinna by pinna. A frond is a rachis that rises, arches and goes
// down with age; what it carries are combs of small segments, each comb a bent
// strip of its own with its own tilt, cut out by a picture drawn here from how
// that fern's segments are shaped. Lady fern carries the combs straight on the
// rachis (twice divided); bracken and leather fern carry them on side ribs
// (three times), with the blade held out flat on a tall stalk.
import { clamp, mix, mix3, noise2, smooth } from './sheet.js';
import { add, along, arc, madd, norm, rotate, scale, Shape } from './shape.js';

const turn = Math.PI / 180;
const table = (points) => (x) => {
  for (let i = 1; i < points.length; i++) if (x <= points[i][0]) return mix(points[i - 1][1], points[i][1], smooth(points[i - 1][0], points[i][0], x));
  return points.at(-1)[1];
};

// ---- the picture of one comb ----
// box: where in the atlas, texels, its foot at the left. Returns how much of
// the picture's height it fills along its length.
// (`per`: how many texels to one of the sheets the grain was measured on)
export function paintComb(sheet, box, spec, rng, look, per = 1) {
  const { w } = box, cy = box.y + box.h / 2, between = (a, b) => a + rng() * (b - a), grain = noise2(rng), noise = (x, y) => grain(x / per, y / per);
  const bow = between(-1, 1) * 0.012 * w, line = (a) => cy + bow * Math.sin(Math.PI * a);
  const segments = [], reach = (a) => spec.reach(a) * w;
  for (const side of [-1, 1]) {
    let a = spec.first + (side > 0 ? spec.offset * (1 - spec.first) / spec.pairs : 0), i = 0;
    while (a < 0.975) {
      const gap = (1 - spec.first) / spec.pairs * mix(1.22, 0.55, a ** 1.2);
      const gone = look.gone && rng() < look.gone;
      if (!gone) segments.push({ side, a, i, length: reach(a) * between(0.93, 1.05), half: gap * w * 0.5 * spec.fill * (look.thin ?? 1), lean: (mix(spec.lean[0], spec.lean[1], a) + between(-1, 1) * (look.ruffle ?? 2.5)) * turn,
        bent: spec.bent * between(0.6, 1.4) + (look.curl ?? 0) * between(-1, 1), light: between(0.82, 1.13), warm: between(-0.06, 0.12),
        // some are bitten off, some brown at the end
        cut: rng() < (look.bitten ?? 0.04) ? between(0.45, 0.8) : 2, brown: rng() < (look.singed ?? 0.05) ? between(0.45, 0.85) : 2 });
      a += gap; i++;
    }
  }
  const { lobes = 0, depth = 0, teeth = 0 } = spec;
  for (const g of segments) {
    const fx = box.x + g.a * w, fy = line(g.a), dx = Math.sin(g.lean), dy = g.side * Math.cos(g.lean);
    const x0 = Math.min(fx, fx + dx * g.length) - g.half * 1.6, x1 = Math.max(fx, fx + dx * g.length) + g.half * 1.6 + Math.abs(g.bent) * g.length;
    const y0 = Math.min(fy, fy + dy * g.length) - g.half, y1 = Math.max(fy, fy + dy * g.length) + g.half;
    const k = Math.max(2, Math.round(lobes * Math.min(1, g.length / reach(0.25) + 0.15)));
    sheet.paint(x0, Math.max(box.y, y0), Math.min(box.x + w, x1), Math.min(box.y + box.h, y1), (x, y, out) => {
      const px = x - fx, py = y - fy, s = (px * dx + py * dy) / g.length;
      if (s < -0.03 || s > 1) return false;
      const t = ((px * dy * g.side - py * dx * g.side) - g.bent * g.length * s * s) / g.half, m = Math.abs(t);
      let h = Math.sqrt(Math.max(0, 1 - Math.max(0, s) ** spec.blunt)) * mix(1, spec.taper, s) * mix(spec.foot, 1, smooth(-0.03, 0.16, s)), vein = 0, quilt = 0.5;
      if (lobes) {
        const q = s * k + spec.slant * m + 0.12, f = q - Math.floor(q), notch = smooth(0, 0.3, f) * (1 - smooth(0.66, 1, f)), d = depth * (1 - 0.65 * s);
        const u = q * 3, fine = Math.abs(2 * (u - Math.floor(u)) - 1);
        h *= 1 - d * (1 - notch) - teeth * fine;
        vein = 1 - smooth(0.02, 0.1, Math.abs(f - 0.5)) - 0.5 * (1 - smooth(0.02, 0.12, Math.min(f, 1 - f)));
        // (each lobe has veins of its own, out to its teeth)
        const v = f * 4 + 0.9 * m * Math.sign(f - 0.5), near = Math.abs(v - Math.round(v)); vein = Math.max(vein, 0.5 * (1 - smooth(0.06, 0.2, near)) * smooth(0.15, 0.4, m)); quilt = smooth(0.06, 0.45, near);
      } else {
        const q = s * 7 + m * 0.8, f = q - Math.floor(q);
        vein = 0.6 * (1 - smooth(0.05, 0.22, Math.abs(f - 0.5))); quilt = smooth(0.05, 0.4, Math.abs(f - 0.5));
      }
      if (m > h || s > g.cut + 0.06 * noise(x * 0.4, y * 0.4)) return false;
      const rib = 1 - smooth(0.05, 0.05 + 0.13 * (1 - 0.6 * s), m), swell = 1 - (m / h) ** 2;
      const spot = noise(x * 0.05 + 7 * per, y * 0.05) * 0.5 + noise(x * 0.17, y * 0.17 + 9 * per) * 0.35 + noise(x * 0.6 + 3 * per, y * 0.6) * 0.15;
      // (between two veins a leaf stands up, and falls away to its margin; on the side turned from the light it is darker)
      const light = g.light * (0.66 + 0.30 * swell + 0.14 * quilt - 0.10 * Math.sign(t) * (1 - rib) + 0.36 * vein * (1 - rib) + 0.2 * spot) * mix(0.84, 1.08, s);
      let c = [0, 1, 2].map((j) => look.leaf[j] * light);
      c = mix3(c, look.rib.map((v) => v * light), rib * 0.7);
      c[0] *= 1 + g.warm + 0.12 * spot;
      const dead = Math.max(smooth(g.brown - 0.12, g.brown + 0.1, s + 0.08 * spot), look.spots ? smooth(1 - look.spots, 1.02 - look.spots * 0.5, 0.5 + 0.5 * spot + 0.25 * s) : 0);
      if (dead > 0) c = mix3(c, look.dead.map((v) => v * (0.85 + 0.4 * swell)), dead);
      out[0] = c[0]; out[1] = c[1]; out[2] = c[2];
      return true;
    });
  }
  // the rib the segments stand on, and the last of the blade where they run together
  const tip = 0.9;
  sheet.paint(box.x, cy - box.h * 0.2, box.x + w, cy + box.h * 0.2, (x, y, out) => {
    const a = (x - box.x) / w, m = Math.abs(y - line(a)), half = w * spec.rib * (1 - 0.8 * a) + 0.35;
    const blade = a > tip ? reach(tip) * 0.42 * Math.sqrt(1 - ((a - tip) / (1 - tip)) ** 2) : 0;
    if (m > Math.max(half, blade)) return false;
    const c = m < half ? look.rib : look.leaf, v = m < half ? 1.12 - 0.35 * (m / half) ** 2 : 1;
    out[0] = c[0] * v; out[1] = c[1] * v; out[2] = c[2] * v;
    return true;
  });
  const most = box.h / 2;
  return (a) => clamp((Math.max(reach(Math.max(spec.first, a)), reach(a)) + Math.abs(bow) + w * 0.006) / most, 0.08, 1);
}

// A stalk's skin: streaks along it, one side greener than the other.
export function paintBark(sheet, box, from, to, rng, scales = null, per = 1) {
  const grain = noise2(rng), noise = (x, y) => grain(x / per, y / per);
  sheet.paint(box.x, box.y, box.x + box.w, box.y + box.h, (x, y, out) => {
    const a = (x - box.x) / box.w, v = (y - box.y) / box.h, streak = noise(x * 0.03, y * 1.1) * 0.5 + noise(x * 0.12 + 5 * per, y * 2.3) * 0.3;
    let c = mix3(from, to, smooth(0.02, 0.4, a + 0.12 * streak + 0.1 * Math.sin(v * 6.28)));
    if (scales && noise(x * 0.5, y * 0.9 + 40 * per) > 0.25 + a * 2.2) c = scales;
    const light = 0.95 + 0.3 * streak;
    for (let k = 0; k < 3; k++) out[k] = c[k] * light;
    return true;
  });
}

// ---- a frond ----
const rectOf = (sheet, box) => ({ x: box.x / sheet.width, y: box.y / sheet.height, w: box.w / sheet.width, h: box.h / sheet.height });

// One comb set on a rib. `droop`: how far its end has turned down, radians.
function comb(shape, art, foot, dir, up, length, droop, tint, detail) {
  const steps = length > detail.long ? 3 : length > detail.short ? 2 : 1, rows = [], side = norm([up[1] * dir[2] - up[2] * dir[1], up[2] * dir[0] - up[0] * dir[2], up[0] * dir[1] - up[1] * dir[0]]);
  let at = foot;
  for (let i = 0; i <= steps; i++) {
    const s = i / steps, a = droop * s ** 1.2, d = add(scale(dir, Math.cos(a)), scale(up, -Math.sin(a))), n = add(scale(up, Math.cos(a)), scale(dir, Math.sin(a)));
    if (i) at = madd(at, d, length / steps);
    rows.push({ at, side, up: n, half: length * art.aspect * art.open(s), along: s, open: art.open(s), tint: tint.map((v) => v * (0.92 + 0.14 * s)) });
  }
  const wide = steps > 2 && detail.columns;
  shape.sheet(rows, art.rect, wide ? 2 : 1, wide ? 0.2 : 0);
}

/**
 * Grow one frond into `shape`.
 *   F  { from, azimuth, length, tilt: [at the foot, at the tip], power, swing, age (0 young, 1 old), flat }
 * Combs are taken from kind.art by its age.
 */
export function growFrond(shape, kind, F, rng) {
  const between = (a, b) => a + rng() * (b - a), B = kind.blade, flat = F.flat;
  const rows = arc(F.from, F.azimuth, F.length, flat ? 6 : 15, flat ? () => Math.PI / 2 : (s) => mix(F.tilt[0], F.tilt[1], clamp(s) ** F.power) + F.wave * Math.sin(s * 7 + F.azimuth), flat ? undefined : (s) => F.swing * s * s);
  // it lies on the ground where it comes down to it
  for (let i = 1; i < rows.length && !flat; i++) if (rows[i].at[1] < 0.012) { rows[i].at[1] = 0.012 + 0.004 * Math.sin(i); rows[i].up = norm(add(rows[i].up, [0, 1, 0])); }
  const art = kind.art, old = F.age > 0.86, pick = () => {
    const list = F.dead ? art.dead : old ? (rng() < 0.6 ? art.old : art.leaf) : F.age < 0.16 ? art.young : art.leaf;
    return list[Math.floor(rng() * list.length)];
  };
  const warm = F.dead ? [1, 1, 1] : [1 + 0.3 * smooth(0.6, 1, F.age), 1 + 0.06 * smooth(0.6, 1, F.age), 1 - 0.12 * smooth(0.6, 1, F.age)];
  const own = between(0.84, 1.12), tintOf = () => { const v = own * between(0.86, 1.12); return warm.map((c) => c * v); };
  const thick = F.length * kind.stalk;
  shape.stem(rows.filter((_, i) => flat || i % 2 === 0 || i === rows.length - 1).map((r) => r.at), thick, thick * 0.16, art.bark, F.dead ? [0.8, 0.6, 0.5] : [1, 1, 1], flat ? 2 : 3);
  const pairs = B.pairs, lost = F.dead ? 0.35 : 0.02 + 0.1 * smooth(0.7, 1, F.age);
  for (let i = 0; i < pairs; i++) for (const side of [-1, 1]) {
    const u = (i + (side > 0 ? B.offset : 0)) / (pairs - 1 + B.offset), s = B.foot + (1 - B.foot) * (1 - (1 - Math.min(1, u)) ** B.crowd);
    if (rng() < lost) continue;
    const at = along(rows, Math.min(0.995, s)), length = F.length * (1 - B.foot) * B.wide * B.profile(u) * between(0.94, 1.06);
    if (length < 0.004) continue;
    const forward = mix(B.angle[0], B.angle[1], u ** 1.5) * turn + (flat ? 0 : between(-1, 1) * 5 * turn);
    // across the frond, swept toward its tip, then rolled about its own length
    let dir = norm(add(scale(at.side, side * Math.cos(forward)), scale(at.along, Math.sin(forward))));
    const lift = flat ? 0 : (B.lift + between(-1, 1) * B.loose) * turn - 0.5 * smooth(0.7, 1, F.age);
    dir = norm(add(scale(dir, Math.cos(lift)), scale(at.up, Math.sin(lift))));
    let up = norm(madd(at.up, dir, -(at.up[0] * dir[0] + at.up[1] * dir[1] + at.up[2] * dir[2])));
    if (!flat) up = rotate(up, dir, (between(-1, 1) * B.roll + side * B.turn) * turn);
    const droop = flat ? 0 : B.droop * between(0.6, 1.5) * (0.6 + 0.9 * F.age) * (F.dead ? 2 : 1);
    if (!B.side) { comb(shape, pick(), at.at, dir, up, length, droop, tintOf(), kind.detail); continue; }
    // a side rib of its own, carrying the combs
    const S = B.side, steps = length > 0.16 ? 4 : length > 0.07 ? 3 : 2, ribs = [], across = norm([up[1] * dir[2] - up[2] * dir[1], up[2] * dir[0] - up[0] * dir[2], up[0] * dir[1] - up[1] * dir[0]]);
    let p = at.at;
    for (let k = 0; k <= steps; k++) {
      const a = droop * (k / steps) ** 1.3, d = add(scale(dir, Math.cos(a)), scale(up, -Math.sin(a))), n = add(scale(up, Math.cos(a)), scale(dir, Math.sin(a)));
      if (k) p = madd(p, d, length / steps);
      ribs.push({ at: p, along: d, up: n, side: across, s: k / steps });
    }
    const tint = tintOf(), art0 = pick(), half = thick * 0.34 * (0.4 + 0.6 * length / (F.length * (1 - B.foot) * B.wide));
    shape.sheet(ribs.map((r) => ({ at: r.at, side: r.side, up: r.up, half: half * (1 - 0.7 * r.s), along: 0.3 + 0.7 * r.s, tint: warm })), art.bark, 1);
    // the end of the side rib is a comb itself
    const end = along(ribs, S.end);
    comb(shape, art0, end.at, end.along, end.up, length * (1 - S.end) * 1.02, droop * 0.4, tint, kind.detail);
    const n = Math.max(2, Math.round(length * S.end / S.gap));
    for (let j = 0; j < n; j++) for (const hand of [-1, 1]) {
      const v = (j + 0.35 + (hand > 0 ? S.offset : 0)) / n;
      if (v > 1 || rng() < lost) continue;
      const q = along(ribs, S.end * v), l = length * S.wide * S.profile(v) * between(0.92, 1.08) * (hand * side < 0 ? S.lower : 1);
      if (l < 0.006) continue;
      const f = mix(S.angle[0], S.angle[1], v) * turn + (flat ? 0 : between(-1, 1) * 5 * turn);
      let d = norm(add(scale(q.side, hand * Math.cos(f)), scale(q.along, Math.sin(f))));
      const rise = flat ? 0 : between(-1, 1) * S.loose * turn;
      d = norm(add(scale(d, Math.cos(rise)), scale(q.up, Math.sin(rise))));
      let n2 = norm(madd(q.up, d, -(q.up[0] * d[0] + q.up[1] * d[1] + q.up[2] * d[2])));
      if (!flat) n2 = rotate(n2, d, between(-1, 1) * S.roll * turn);
      comb(shape, rng() < 0.75 ? art0 : pick(), q.at, d, n2, l, flat ? 0 : S.droop * between(0.4, 1.6), tint.map((c) => c * between(0.95, 1.05)), kind.detail);
    }
  }
  return rows;
}

// The frond as one bent sheet that wears a picture of itself.
export function frondSheet(shape, kind, F, rows, rng, columns) {
  const B = kind.blade, picture = F.dead ? kind.flat.old : F.age > 0.86 ? kind.flat.old : kind.flat.leaf[Math.floor(rng() * kind.flat.leaf.length)];
  const steps = kind.flat.rows, sheet = [], own = rng() * 0.12 + 0.94, tint = F.dead ? [own * 0.95, own * 0.75, own * 0.7] : [own, own, own];
  for (let i = 0; i <= steps; i++) {
    const v = i / steps, at = along(rows, B.foot * picture.from + (1 - B.foot * picture.from) * v), open = picture.open(v);
    sheet.push({ at: at.at, side: at.side, up: at.up, half: F.length * picture.half * open, along: v, open, tint });
  }
  shape.sheet(sheet, picture.rect, columns, kind.flat.fold * (0.6 + 0.8 * F.age));
  const stalk = [0, 1].map((s) => along(rows, Math.max(0.04, B.foot * picture.from + 0.03) * s).at), thick = F.length * kind.stalk;
  shape.stem(stalk, thick, thick * 0.8, kind.art.bark, [1, 1, 1], 3);
}

// A frond that has not opened: a scaly stalk rolled in at the end.
export function growCrozier(shape, kind, from, azimuth, height, rng, fine) {
  const points = [], out = [Math.cos(azimuth), 0, Math.sin(azimuth)], step = height / 9;
  let at = from.slice(), tilt = 0.06 + rng() * 0.12, length = step;
  for (let i = 0; i < 24; i++) {
    points.push(at);
    if (i > 7) { tilt += 0.42 + (i - 7) * 0.02; length *= 0.86; }
    at = add(at, scale(add(scale(out, Math.sin(tilt)), [0, Math.cos(tilt), 0]), length));
  }
  const thick = height * 0.011 + 0.0016;
  if (!fine) { shape.stem([0, 8, 11, 14, 18].map((i) => points[i]), thick, thick * 0.8, kind.art.wool, [1, 1, 1], 2); return; }
  shape.stem(points.slice(0, 9), thick, thick * 0.9, kind.art.wool, [1, 1, 1], 4);
  shape.stem(points.slice(8), thick * 1.15, thick * 0.5, kind.art.wool, [1.1, 1.12, 1], 4);
}

export { rectOf, table, turn };
