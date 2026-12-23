// Pictures for the plants that are grown rather than scanned: an atlas painted
// in linear reflectance, and a small orthographic renderer that draws a plant's
// own mesh into such an atlas (its fronds laid flat, its picture for the
// distance) and tells how much sky each point of it sees. No GPU: the same
// numbers on every machine.
import sharp from 'sharp';

export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const mix = (a, b, t) => a + (b - a) * t;
export const mix3 = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const toSrgb = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
export const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

// Smooth value noise on the plane, its lattice drawn once from a plant's RNG.
export function noise2(rng) {
  const N = 64, g = Float32Array.from({ length: N * N }, () => rng() * 2 - 1);
  return (x, y) => {
    const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), at = (i, j) => g[((j % N + N) % N) * N + (i % N + N) % N];
    return mix(mix(at(ix, iy), at(ix + 1, iy), u), mix(at(ix, iy + 1), at(ix + 1, iy + 1), u), v);
  };
}

export class Sheet {
  constructor(width, height, ss = 3) {
    Object.assign(this, { width, height, ss, w: width * ss, h: height * ss });
    this.rgb = new Float32Array(this.w * this.h * 3);
    this.on = new Uint8Array(this.w * this.h);
  }

  // shade(x, y, out) in texels: false where there is nothing.
  paint(x0, y0, x1, y1, shade) {
    const S = this.ss, out = [0, 0, 0];
    const i0 = Math.max(0, Math.floor(x0 * S)), i1 = Math.min(this.w - 1, Math.ceil(x1 * S));
    const j0 = Math.max(0, Math.floor(y0 * S)), j1 = Math.min(this.h - 1, Math.ceil(y1 * S));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      if (!shade((i + 0.5) / S, (j + 0.5) / S, out)) continue;
      const o = j * this.w + i;
      this.on[o] = 1;
      this.rgb[o * 3] = out[0]; this.rgb[o * 3 + 1] = out[1]; this.rgb[o * 3 + 2] = out[2];
    }
  }

  clear(x0, y0, x1, y1, test) {
    const S = this.ss;
    for (let j = Math.max(0, Math.floor(y0 * S)); j < Math.min(this.h, y1 * S); j++) for (let i = Math.max(0, Math.floor(x0 * S)); i < Math.min(this.w, x1 * S); i++) {
      if (test((i + 0.5) / S, (j + 0.5) / S)) this.on[j * this.w + i] = 0;
    }
  }

  // Put a rendered picture (picture() below) down with its corner at (x, y).
  place(shot, x, y) {
    const S = this.ss;
    for (let j = 0; j < shot.h * S; j++) for (let i = 0; i < shot.w * S; i++) {
      const s = Math.min(shot.sh - 1, Math.floor(j * shot.ss / S)) * shot.sw + Math.min(shot.sw - 1, Math.floor(i * shot.ss / S));
      const o = (y * S + j) * this.w + x * S + i;
      if (!shot.on[s] || o >= this.on.length) continue;
      this.on[o] = 1;
      for (let c = 0; c < 3; c++) this.rgb[o * 3 + c] = shot.rgb[s * 3 + c];
    }
  }

  // Filtered down to its texels: colour with the cover beside it, and the mips the renderer reads.
  /**
   * The atlas as it is worn, and its smaller copies. leaves: its greens are drawn to
   * what foliage measures. A leaf gives back nearly two thirds as much red as green
   * (.63 on the foliage patch of a colour chart), and a green mixed by eye is always purer.
   */
  finish(leaves = false) {
    const { width: W, height: H, ss: S } = this, px = new Float32Array(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4; let n = 0;
      for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
        const s = (y * S + j) * this.w + x * S + i;
        if (!this.on[s]) continue;
        n++; for (let c = 0; c < 3; c++) px[o + c] += this.rgb[s * 3 + c];
      }
      px[o + 3] = n / (S * S);
      for (let c = 0; c < 3; c++) px[o + c] /= S * S;     // times its cover
      if (leaves && px[o + 1] > px[o]) { px[o] += 0.2 * (px[o + 1] - px[o]); px[o + 2] += 0.012 * (px[o + 1] - px[o + 2]); }
    }
    const levels = [{ px, w: W, h: H }];
    while (Math.min(levels.at(-1).w, levels.at(-1).h) > 1) {
      const from = levels.at(-1), w = from.w >> 1, h = from.h >> 1, next = new Float32Array(w * h * 4);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) {
        const a = (y * 2 * from.w + x * 2) * 4 + c, b = a + from.w * 4;
        next[(y * w + x) * 4 + c] = (from.px[a] + from.px[a + 4] + from.px[b] + from.px[b + 4]) / 4;
      }
      levels.push({ px: next, w, h });
    }
    this.levels = levels;
    return levels;
  }

  // The colour beside an edge is what the smaller mips are made of: empty
  // texels take that of the nearest leaf, from the coarser levels outward.
  async encode(quality = 88) {
    const levels = this.levels || this.finish(), { w, h, px } = levels[0], out = Buffer.alloc(w * h * 4);
    const mean = [0, 0, 0]; let count = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4, a = px[o + 3];
      let c = a > 0.02 ? [px[o] / a, px[o + 1] / a, px[o + 2] / a] : null;
      for (let l = 1; !c && l < levels.length; l++) {
        const L = levels[l], k = (Math.min(L.h - 1, y >> l) * L.w + Math.min(L.w - 1, x >> l)) * 4;
        if (L.px[k + 3] > 0.004) c = [L.px[k] / L.px[k + 3], L.px[k + 1] / L.px[k + 3], L.px[k + 2] / L.px[k + 3]];
      }
      c ||= [0.04, 0.06, 0.02];
      for (let k = 0; k < 3; k++) out[o + k] = Math.round(clamp(toSrgb(c[k])) * 255);
      out[o + 3] = Math.max(1, Math.round(a * 255));
      if (a > 0.5) { count++; for (let k = 0; k < 3; k++) mean[k] += c[k]; }
    }
    const image = await sharp(out, { raw: { width: w, height: h, channels: 4 } }).webp({ quality, alphaQuality: 92, effort: 6 }).toBuffer();
    return { image, mean: mean.map((v) => v / Math.max(1, count)), cover: count / (w * h), rgba: out };
  }
}

function sampleAt(level, u, v, out) {
  const { w, h, px } = level, x = clamp(u * w - 0.5, 0, w - 1.001), y = clamp(v * h - 0.5, 0, h - 1.001), i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j;
  const o = (j * w + i) * 4, p = o + (i + 1 < w ? 4 : 0), q = o + (j + 1 < h ? w * 4 : 0), r = q + (i + 1 < w ? 4 : 0);
  for (let c = 0; c < 4; c++) out[c] = mix(mix(px[o + c], px[p + c], fx), mix(px[q + c], px[r + c], fx), fy);
}

/**
 * Draw a mesh as it is seen from far away.
 *   view  { right, up, forward (toward the eye), centre, scale (texels a metre) }
 * Colour is the sheet's times the vertex colour. `shot.z` keeps the depth.
 */
export function picture(mesh, sheet, view, w, h, ss = 3, cut = 0.4, colours = true) {
  const sw = w * ss, sh = h * ss, z = new Float32Array(sw * sh).fill(-1e9), on = new Uint8Array(sw * sh), rgb = colours ? new Float32Array(sw * sh * 3) : null;
  const { right, up, forward, centre } = view, scale = view.scale * ss, texel = [0, 0, 0, 0], levels = sheet.levels;
  const seat = (p, i) => {
    const x = p[i * 3] - centre[0], y = p[i * 3 + 1] - centre[1], d = p[i * 3 + 2] - centre[2];
    return [sw / 2 + (x * right[0] + y * right[1] + d * right[2]) * scale, sh / 2 - (x * up[0] + y * up[1] + d * up[2]) * scale, x * forward[0] + y * forward[1] + d * forward[2]];
  };
  const project = (i) => seat(mesh.p, i);
  for (let t = 0; t < mesh.i.length; t += 3) {
    const ia = mesh.i[t], ib = mesh.i[t + 1], ic = mesh.i[t + 2], a = project(ia), b = project(ib), c = project(ic);
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(area) < 1e-7) continue;
    const U = (i) => mesh.uv[i * 2], V = (i) => mesh.uv[i * 2 + 1];
    const texels = Math.abs((U(ib) - U(ia)) * (V(ic) - V(ia)) - (V(ib) - V(ia)) * (U(ic) - U(ia))) * levels[0].w * levels[0].h;
    const level = levels[clamp(Math.round(0.5 * Math.log2(Math.max(1e-6, texels / Math.abs(area)))), 0, levels.length - 3)];
    const x0 = Math.max(0, Math.ceil(Math.min(a[0], b[0], c[0]) - 0.5)), x1 = Math.min(sw - 1, Math.floor(Math.max(a[0], b[0], c[0]) - 0.5));
    const y0 = Math.max(0, Math.ceil(Math.min(a[1], b[1], c[1]) - 0.5)), y1 = Math.min(sh - 1, Math.floor(Math.max(a[1], b[1], c[1]) - 0.5));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5;
      const wa = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) / area, wb = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) / area, wc = 1 - wa - wb;
      if (wa < 0 || wb < 0 || wc < 0) continue;
      const depth = wa * a[2] + wb * b[2] + wc * c[2], o = y * sw + x;
      if (depth <= z[o]) continue;
      sampleAt(level, wa * U(ia) + wb * U(ib) + wc * U(ic), wa * V(ia) + wb * V(ib) + wc * V(ic), texel);
      if (texel[3] < cut) continue;
      z[o] = depth; on[o] = 1;
      if (colours) for (let k = 0; k < 3; k++) rgb[o * 3 + k] = texel[k] / texel[3] * (wa * mesh.c[ia * 3 + k] + wb * mesh.c[ib * 3 + k] + wc * mesh.c[ic * 3 + k]);
    }
  }
  return { w, h, ss, sw, sh, z, on, rgb, seat };
}

const unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
export function viewFrom(direction, centre, scale) {
  const forward = unit(direction), ref = Math.abs(forward[1]) > 0.95 ? [0, 0, -1] : [0, 1, 0];
  const right = unit([ref[1] * forward[2] - ref[2] * forward[1], ref[2] * forward[0] - ref[0] * forward[2], ref[0] * forward[1] - ref[1] * forward[0]]);
  const up = [forward[1] * right[2] - forward[2] * right[1], forward[2] * right[0] - forward[0] * right[2], forward[0] * right[1] - forward[1] * right[0]];
  return { right, up, forward, centre, scale };
}

/** How much of the sky each vertex of `mesh` sees past `among`, 0 to 1. */
export function skySeen(mesh, among, sheet, { directions = 42, size = 170, bias = 0.008 } = {}) {
  let reach = 0, top = 0;
  for (let i = 0; i < among.p.length; i += 3) { reach = Math.max(reach, Math.hypot(among.p[i], among.p[i + 2])); top = Math.max(top, among.p[i + 1]); }
  const count = mesh.p.length / 3, seen = new Float32Array(count), centre = [0, top / 2, 0], scale = size / (2.1 * Math.hypot(reach, top / 2));
  let all = 0;
  for (let k = 0; k < directions; k++) {
    const y = 0.12 + 0.88 * (k + 0.5) / directions, r = Math.sqrt(1 - y * y), a = k * 2.399963, weight = 0.35 + 0.65 * y;
    const shot = picture(among, sheet, viewFrom([r * Math.cos(a), y, r * Math.sin(a)], centre, scale), size, size, 1, 0.3, false);
    all += weight;
    for (let i = 0; i < count; i++) {
      const at = shot.seat(mesh.p, i), px = clamp(Math.floor(at[0]), 0, size - 1), py = clamp(Math.floor(at[1]), 0, size - 1);
      if (shot.z[py * size + px] < at[2] + bias) seen[i] += weight;
    }
  }
  for (let i = 0; i < count; i++) seen[i] /= all;
  return seen;
}
