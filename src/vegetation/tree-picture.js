// Whole trees as pictures, for the distance at which a tree is a few dozen
// pixels or fewer.
//
// A tree is drawn from 49 directions spread over the upper hemisphere (an
// octahedron unfolded to a square, IMPOSTOR_GRID views a side), each view
// straight on at IMPOSTOR_FRAME texels, each the mean of FINE x FINE samples
// of the tree's middle mesh: one sample of a coarse mesh to a texel gave
// crowns cut out of paper. Two textures hold the views of every tree of a
// planet:
//
//   color    rgb = albedo (sRGB), a = cover
//   detail   rg = the normal in the tree's own frame (octahedral), b = height
//            as a share of the tree's, a = 1 on leaves and 0 on wood
//
// so the tree field lights a picture as it lights a mesh. Each texture carries
// its own mip levels, made view by view: none bleeds into its neighbour, and
// each keeps the share of a view the tree covers, so a tree does not thin
// away as it shrinks.
//
// The arithmetic of directions and views here is repeated in the shader
// (webgpu/world/materials/farflora-wgsl.js).
export const IMPOSTOR_GRID = 7;
export const IMPOSTOR_FRAME = 80;
const GUARD = 3;                       // empty texels round the tree in a view
export const IMPOSTOR_SPAN = 0.5 - GUARD / IMPOSTOR_FRAME;   // the pictured sphere's radius, as a share of a view
const LEVELS = 4;                      // 80, 40, 20 and 10 texels a view
const FINE = 2;                        // samples along the side of a texel
const SET = IMPOSTOR_GRID * IMPOSTOR_FRAME;
const COLUMNS = 6;                     // trees across the texture
const TALLEST = 8192;                  // what every graphics card takes
const LEAFY = 0.2;                     // a block with this share of leaf is drawn as leaf

const toLinear = new Float32Array(256);
for (let i = 0; i < 256; i++) { const c = i / 255; toLinear[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
const toSrgb = (v) => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(Math.min(1, v), 1 / 2.4) - 0.055));

// The direction view (i, j) of the grid looks from; u and v run 0..1.
export function hemiDirection(u, v, out = [0, 0, 0]) {
  const px = u * 2 - 1, py = v * 2 - 1;
  const x = (px + py) * 0.5, z = (px - py) * 0.5, y = 1 - Math.abs(x) - Math.abs(z);
  const inv = 1 / Math.hypot(x, y, z);
  out[0] = x * inv; out[1] = y * inv; out[2] = z * inv;
  return out;
}
// A view's own right and up, across its direction.
export function viewFrame(dir, right, up) {
  if (Math.abs(dir[1]) > 0.999) { right[0] = 1; right[1] = 0; right[2] = 0; } else {
    const inv = 1 / Math.hypot(dir[2], dir[0]);
    right[0] = dir[2] * inv; right[1] = 0; right[2] = -dir[0] * inv;
  }
  up[0] = dir[1] * right[2] - dir[2] * right[1];
  up[1] = dir[2] * right[0] - dir[0] * right[2];
  up[2] = dir[0] * right[1] - dir[1] * right[0];
}

function octEncode(nx, ny, nz, out, at) {
  const inv = 1 / Math.max(1e-8, Math.abs(nx) + Math.abs(ny) + Math.abs(nz));
  let x = nx * inv, y = ny * inv;
  if (nz < 0) { const ox = x; x = (1 - Math.abs(y)) * (ox >= 0 ? 1 : -1); y = (1 - Math.abs(ox)) * (y >= 0 ? 1 : -1); }
  out[at] = Math.round((x * 0.5 + 0.5) * 255); out[at + 1] = Math.round((y * 0.5 + 0.5) * 255);
}
function octDecode(data, at, out) {
  const x = data[at] / 255 * 2 - 1, y = data[at + 1] / 255 * 2 - 1;
  const z = 1 - Math.abs(x) - Math.abs(y), t = Math.max(-z, 0);
  out[0] = x + (x >= 0 ? -t : t); out[1] = y + (y >= 0 ? -t : t); out[2] = z;
}

// Use the nearest visible sprigs to recover the broad shape of a clump
// before the atlas is filtered. Tilt the leaf normals away from protruding
// neighbours in tree space. Leave wood, isolated tips and alpha untouched.
function bendCrown({ depth, normal, wood }, scale, right, up) {
  const n = IMPOSTOR_FRAME * FINE, away = GUARD * FINE;
  const slope = z => Number.isFinite(z) ? Math.min(1, Math.max(-1, z * scale / GUARD)) : 0;
  for (let y = away; y < n - away; y++) for (let x = away; x < n - away; x++) {
    const k = y * n + x, z = depth[k], at = k * 3;
    if (z === -Infinity || wood[k]) continue;
    const dx = slope(depth[k - away] - z) - slope(depth[k + away] - z);
    const dy = slope(depth[k - n*away] - z) - slope(depth[k + n*away] - z);
    for (let c = 0; c < 3; c++) normal[at + c] += .24 * (dx*right[c] + dy*up[c]);
  }
}

// One view as it goes into the textures: each texel the mean of its samples.
function settle({ depth, tint, normal, height, wood }, color, detail, start, width) {
  const F = IMPOSTOR_FRAME, n = F * FINE;
  for (let y = 0; y < F; y++) for (let x = 0; x < F; x++) {
    let r = 0, g = 0, b = 0, nx = 0, ny = 0, nz = 0, high = 0, leaf = 0, count = 0;
    for (let j = 0; j < FINE; j++) for (let i = 0; i < FINE; i++) {
      const k = (y * FINE + j) * n + x * FINE + i, at = k * 3;
      if (depth[k] === -Infinity) continue;
      r += tint[at]; g += tint[at + 1]; b += tint[at + 2];
      nx += normal[at]; ny += normal[at + 1]; nz += normal[at + 2];
      high += height[k]; leaf += 1 - wood[k]; count++;
    }
    if (!count) continue;
    const at = (start + y * width + x) * 4;
    color[at] = toSrgb(r / count); color[at + 1] = toSrgb(g / count); color[at + 2] = toSrgb(b / count);
    // (a stem thinner than a texel must not break up into dashes)
    color[at + 3] = Math.round(255 * Math.min(1, (2 * count - leaf) / (FINE * FINE)));
    octEncode(nx, ny, nz, detail, at);
    detail[at + 2] = Math.round(255 * Math.min(1, Math.max(0, high / count)));
    detail[at + 3] = Math.round(255 * leaf / count);
  }
}

// The sphere a tree's views are taken round, `ball`: the height of its
// middle, its radius, and how far the tree reaches from its stem as a share of
// that; then how far the middle of its leaves is over the middle of the
// sphere, how tall the tree is, and how many texels go to a metre.
export function pictureFrame({ position, uv }) {
  const vertices = position.length / 3;
  let top = 0, low = 0;
  for (let i = 0; i < vertices; i++) { top = Math.max(top, position[i * 3 + 1]); low = Math.min(low, position[i * 3 + 1]); }
  const centre = (top + low) * 0.5;
  let radius = 0, wide = 0, leafY = 0, leaves = 0;
  for (let i = 0; i < vertices; i++) {
    if (uv[i * 2] >= 0) { leafY += position[i * 3 + 1]; leaves++; }
    radius = Math.max(radius, Math.hypot(position[i * 3], position[i * 3 + 1] - centre, position[i * 3 + 2]));
    wide = Math.max(wide, Math.hypot(position[i * 3], position[i * 3 + 2]));
  }
  return { centre, top, scale: IMPOSTOR_SPAN * IMPOSTOR_FRAME / radius, ball: [centre, radius, wide / radius], crownOffset: leaves ? leafY / leaves - centre : 0 };
}

// Draw one tree's views into the two textures at (x0, y0).
function bakeSet(mesh, sprigs, color, detail, width, light, x0, y0) {
  const { position, normal, uv, color: tint, index } = mesh, vertices = position.length / 3;
  const frame = pictureFrame(mesh), { centre, top } = frame, scale = frame.scale * FINE, F = IMPOSTOR_FRAME * FINE;
  const depth = new Float32Array(F * F);
  const view = { depth, tint: new Float32Array(F * F * 3), normal: new Float32Array(F * F * 3), height: new Float32Array(F * F), wood: new Uint8Array(F * F) };
  const px = new Float32Array(vertices), py = new Float32Array(vertices), pz = new Float32Array(vertices);
  const dir = [0, 0, 0], right = [0, 0, 0], up = [0, 0, 0];
  for (let fj = 0; fj < IMPOSTOR_GRID; fj++) for (let fi = 0; fi < IMPOSTOR_GRID; fi++) {
    hemiDirection(fi / (IMPOSTOR_GRID - 1), fj / (IMPOSTOR_GRID - 1), dir);
    viewFrame(dir, right, up);
    for (let i = 0; i < vertices; i++) {
      const x = position[i * 3], y = position[i * 3 + 1] - centre, z = position[i * 3 + 2];
      px[i] = F * 0.5 + (x * right[0] + y * right[1] + z * right[2]) * scale;
      py[i] = F * 0.5 + (x * up[0] + y * up[1] + z * up[2]) * scale;
      pz[i] = x * dir[0] + y * dir[1] + z * dir[2];
    }
    depth.fill(-Infinity);
    for (let t = 0; t < index.length; t += 3) {
      const a = index[t], b = index[t + 1], c = index[t + 2];
      const ax = px[a], ay = py[a], bx = px[b], by = py[b], cx = px[c], cy = py[c];
      const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (Math.abs(area) < 1e-6) continue;
      const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx))), maxX = Math.min(F - 1, Math.ceil(Math.max(ax, bx, cx)));
      const minY = Math.max(0, Math.floor(Math.min(ay, by, cy))), maxY = Math.min(F - 1, Math.ceil(Math.max(ay, by, cy)));
      const leaf = uv[a * 2] >= 0, inv = 1 / area;
      for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
        const sx = x + 0.5, sy = y + 0.5;
        const wa = ((bx - sx) * (cy - sy) - (by - sy) * (cx - sx)) * inv;
        const wb = ((cx - sx) * (ay - sy) - (cy - sy) * (ax - sx)) * inv;
        const wc = 1 - wa - wb;
        if (wa < 0 || wb < 0 || wc < 0) continue;
        const z = wa * pz[a] + wb * pz[b] + wc * pz[c];
        const k = y * F + x;
        if (z <= depth[k]) continue;
        let r = wa * tint[a * 3] + wb * tint[b * 3] + wc * tint[c * 3];
        let g = wa * tint[a * 3 + 1] + wb * tint[b * 3 + 1] + wc * tint[c * 3 + 1];
        let bl = wa * tint[a * 3 + 2] + wb * tint[b * 3 + 2] + wc * tint[c * 3 + 2];
        if (leaf) {
          const u = wa * uv[a * 2] + wb * uv[b * 2] + wc * uv[c * 2], v = wa * uv[a * 2 + 1] + wb * uv[b * 2 + 1] + wc * uv[c * 2 + 1];
          const o = (Math.min(sprigs.m - 1, Math.max(0, Math.floor(v * sprigs.m))) * sprigs.n
            + Math.min(sprigs.n - 1, Math.max(0, Math.floor(u * sprigs.n)))) * 4;
          // a card is cut to its sprig
          if (sprigs.data[o + 3] < LEAFY) continue;
          r *= sprigs.data[o] * light; g *= sprigs.data[o + 1] * light; bl *= sprigs.data[o + 2] * light;
        }
        depth[k] = z;
        const at = k * 3;
        view.tint[at] = r; view.tint[at + 1] = g; view.tint[at + 2] = bl;
        const nx = wa * normal[a * 3] + wb * normal[b * 3] + wc * normal[c * 3];
        const ny = wa * normal[a * 3 + 1] + wb * normal[b * 3 + 1] + wc * normal[c * 3 + 1];
        const nz = wa * normal[a * 3 + 2] + wb * normal[b * 3 + 2] + wc * normal[c * 3 + 2];
        const one = 1 / Math.max(1e-6, Math.hypot(nx, ny, nz));
        view.normal[at] = nx * one; view.normal[at + 1] = ny * one; view.normal[at + 2] = nz * one;
        view.height[k] = (wa * position[a * 3 + 1] + wb * position[b * 3 + 1] + wc * position[c * 3 + 1]) / Math.max(1e-3, top);
        view.wood[k] = leaf ? 0 : 1;
      }
    }
    bendCrown(view, frame.scale, right, up);
    settle(view, color, detail, (y0 + fj * IMPOSTOR_FRAME) * width + x0 + fi * IMPOSTOR_FRAME, width);
  }
}

// The next level down: every texel the mean of four, weighted by their cover.
function halve(color, detail, width, height) {
  const w = width >> 1, h = height >> 1;
  const c = new Uint8Array(w * h * 4), d = new Uint8Array(w * h * 4);
  const n = [0, 0, 0];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0, a = 0, nx = 0, ny = 0, nz = 0, ht = 0, leaf = 0;
    for (let k = 0; k < 4; k++) {
      const at = ((y * 2 + (k >> 1)) * width + x * 2 + (k & 1)) * 4, wgt = color[at + 3];
      if (!wgt) continue;
      r += toLinear[color[at]] * wgt; g += toLinear[color[at + 1]] * wgt; b += toLinear[color[at + 2]] * wgt; a += wgt;
      octDecode(detail, at, n);
      const inv = wgt / Math.max(1e-6, Math.hypot(n[0], n[1], n[2]));
      nx += n[0] * inv; ny += n[1] * inv; nz += n[2] * inv;
      ht += detail[at + 2] * wgt; leaf += detail[at + 3] * wgt;
    }
    if (!a) continue;
    const o = (y * w + x) * 4;
    c[o] = toSrgb(r / a); c[o + 1] = toSrgb(g / a); c[o + 2] = toSrgb(b / a); c[o + 3] = Math.round(a / 4);
    octEncode(nx, ny, nz, d, o);
    d[o + 2] = Math.round(ht / a); d[o + 3] = Math.round(leaf / a);
  }
  return [c, d];
}

// Fit each view separately. The alpha test sees bilinear samples, not
// texel centres. At the last mip a crown may span only three texels and
// one shared histogram for all views can erase a narrow overhead crown.
function keepCover(levels, width, x0, y0) {
  const histogram = new Uint16Array(256);
  for (let y = y0; y < y0 + SET; y += IMPOSTOR_FRAME) for (let x = x0; x < x0 + SET; x += IMPOSTOR_FRAME) {
    let pixels = 0;
    for (let j = y; j < y + IMPOSTOR_FRAME; j++) for (let i = x; i < x + IMPOSTOR_FRAME; i++) pixels += levels[0][0][(j * width + i) * 4 + 3];
    pixels /= 255;
    for (let level = 0; level < levels.length; level++) {
      const data = levels[level][0], w = width >> level, n = IMPOSTOR_FRAME >> level;
      const start = ((y >> level) * w + (x >> level)) * 4 + 3;
      histogram.fill(0);
      for (let j = -1; j < n; j++) for (let i = -1; i < n; i++) {
        const k = start + (j * w + i) * 4;
        const a = i >= 0 && j >= 0 ? data[k] : 0;
        const b = i+1 < n && j >= 0 ? data[k+4] : 0;
        const c = i >= 0 && j+1 < n ? data[k+w*4] : 0;
        const d = i+1 < n && j+1 < n ? data[k+w*4+4] : 0;
        if (!(a | b | c | d)) continue;
        histogram[(9*a + 3*b + 3*c + d + 8) >> 4]++;
        histogram[(3*a + 9*b + c + 3*d + 8) >> 4]++;
        histogram[(3*a + b + 9*c + 3*d + 8) >> 4]++;
        histogram[(a + 3*b + 3*c + 9*d + 8) >> 4]++;
      }
      const target = pixels * 4 / (1 << (level * 2));
      let cut = 255, above = 0;
      while (cut > 76 && above + histogram[cut] < target) above += histogram[cut--];
      const gain = 128 / Math.min(156, cut);
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const at = start + (j * w + i) * 4;
        data[at] = Math.min(255, Math.round(data[at] * gain));
      }
    }
  }
}

// Empty texels take the colour of what is near them, so that filtering
// across the edge of a tree brings in no black.
function fillEmpty(levels, width, height) {
  for (let level = levels.length - 1; level >= 0; level--) {
    const [c, d] = levels[level], w = width >> level, h = height >> level;
    const parent = levels[level + 1];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const at = (y * w + x) * 4;
      if (c[at + 3]) continue;
      if (parent) {
        const from = ((y >> 1) * (w >> 1) + (x >> 1)) * 4;
        c[at] = parent[0][from]; c[at + 1] = parent[0][from + 1]; c[at + 2] = parent[0][from + 2];
        d[at] = parent[1][from]; d[at + 1] = parent[1][from + 1]; d[at + 2] = parent[1][from + 2]; d[at + 3] = parent[1][from + 3];
      } else {
        // the coarsest level: the nearest filled texel of its row, or a leaf green
        let found = -1;
        for (let k = 1; k < 8 && found < 0; k++) {
          for (const sx of [x - k, x + k]) if (sx >= 0 && sx < w && c[(y * w + sx) * 4 + 3]) { found = (y * w + sx) * 4; break; }
        }
        if (found >= 0) { c[at] = c[found]; c[at + 1] = c[found + 1]; c[at + 2] = c[found + 2]; d.copyWithin(at, found, found + 4); } else {
          c[at] = 60; c[at + 1] = 80; c[at + 2] = 40; d[at] = 128; d[at + 1] = 128; d[at + 2] = 128; d[at + 3] = 255;
        }
      }
    }
  }
}

// Where the views of tree `k` of `count` go, and how large the textures are.
// (A world of many woods grows ninety and more, and no texture may be taller
// than TALLEST: it is made wider then.)
export function pictureSheet(count) {
  const columns = Math.max(Math.min(COLUMNS, count), Math.ceil(count / Math.floor(TALLEST / SET))), rows = Math.ceil(count / columns);
  return { width: columns * SET, height: rows * SET, corner: (k) => [(k % columns) * SET, Math.floor(k / columns) * SET], size: SET };
}

// The pictures of `meshes` (plain arrays), their leaves `light` times as
// bright, read off `small` (tree-impostor.js):
// the levels of the two textures, the larger first, as [colour, detail].
export function bakePictures({ meshes, small, light = 1 }) {
  const { width, height, corner } = pictureSheet(meshes.length);
  const color = new Uint8Array(width * height * 4), detail = new Uint8Array(width * height * 4);
  meshes.forEach((mesh, k) => bakeSet(mesh, small, color, detail, width, light, ...corner(k)));
  const levels = [[color, detail]];
  for (let level = 1; level < LEVELS; level++) {
    levels.push(halve(levels[level - 1][0], levels[level - 1][1], width >> (level - 1), height >> (level - 1)));
  }
  meshes.forEach((_, k) => keepCover(levels, width, ...corner(k)));
  fillEmpty(levels, width, height);
  return levels;
}
