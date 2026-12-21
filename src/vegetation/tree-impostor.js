// Whole trees as pictures, for the distance at which a tree is a few dozen
// pixels or fewer.
//
// A tree is drawn from 64 directions spread over the upper hemisphere (an
// octahedron unfolded to a square, IMPOSTOR_GRID views a side), each view
// straight on at IMPOSTOR_FRAME texels: what it shows is the tree's own
// coarsest mesh, the one the tree field draws just before it hands over, so
// the picture and the mesh agree in outline and in colour. Two textures hold
// the views of every tree of a planet:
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
import * as THREE from 'three';
import { ATLAS_SIZE } from './tree-atlas.js';

export const IMPOSTOR_GRID = 8;
export const IMPOSTOR_FRAME = 64;
const GUARD = 3;                       // empty texels round the tree in a view
const LEVELS = 4;                      // 64, 32, 16 and 8 texels a view
const SET = IMPOSTOR_GRID * IMPOSTOR_FRAME;
const COLUMNS = 4;                     // trees across the texture
const SMALL = 32;                      // the sprig atlas is read in blocks this many texels wide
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

// The sprig cells in coarse blocks: the share of each block that passes the
// alpha test, and the mean linear colour of what does. A view is too small
// to show a leaf; it shows where a sprig is leaf and where it is gap.
function smallAtlas(atlas) {
  const cached = atlas.userData.small;
  if (cached && cached.version === atlas.version) return cached;
  const data = atlas.image.data, n = ATLAS_SIZE / SMALL;
  const small = new Float32Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    // sprigs live in the right half
    for (let x = n >> 1; x < n; x++) {
      let r = 0, g = 0, b = 0, count = 0;
      for (let dy = 0; dy < SMALL; dy++) {
        let at = ((y * SMALL + dy) * ATLAS_SIZE + x * SMALL) * 4;
        for (let dx = 0; dx < SMALL; dx++, at += 4) {
          if (data[at + 3] < 102) continue;
          r += toLinear[data[at]]; g += toLinear[data[at + 1]]; b += toLinear[data[at + 2]]; count++;
        }
      }
      const o = (y * n + x) * 4;
      if (count) { small[o] = r / count; small[o + 1] = g / count; small[o + 2] = b / count; }
      small[o + 3] = count / (SMALL * SMALL);
    }
  }
  return (atlas.userData.small = { version: atlas.version, data: small, n });
}

// Use the nearest visible sprigs to recover the broad shape of a clump
// before the atlas is filtered. Tilt the leaf normals away from protruding
// neighbours in tree space. Leave wood, isolated tips and alpha untouched.
function bendCrown(depth, detail, start, width, scale, right, up) {
  const n = IMPOSTOR_FRAME, normal = [0, 0, 0];
  const slope = z => Number.isFinite(z) ? Math.min(1, Math.max(-1, z * scale / GUARD)) : 0;
  for (let y = GUARD; y < n - GUARD; y++) for (let x = GUARD; x < n - GUARD; x++) {
    const k = y * n + x, z = depth[k];
    const at = (start + y * width + x) * 4;
    if (!detail[at + 3]) continue;
    const dx = slope(depth[k - GUARD] - z) - slope(depth[k + GUARD] - z);
    const dy = slope(depth[k - n*GUARD] - z) - slope(depth[k + n*GUARD] - z);
    octDecode(detail, at, normal);
    const strength = .24 * Math.sqrt(normal[0]**2 + normal[1]**2 + normal[2]**2);
    octEncode(normal[0] + strength * (dx*right[0] + dy*up[0]),
      normal[1] + strength * (dx*right[1] + dy*up[1]),
      normal[2] + strength * (dx*right[2] + dy*up[2]), detail, at);
  }
}

// Draw one tree's views into the two textures at (x0, y0).
function bakeSet(geometry, atlas, color, detail, width, x0, y0) {
  const position = geometry.attributes.position.array, normal = geometry.attributes.normal.array;
  const uv = geometry.attributes.uv.array, tint = geometry.attributes.color.array;
  const index = geometry.index.array, vertices = position.length / 3;
  let top = 0, low = 0;
  for (let i = 0; i < vertices; i++) { top = Math.max(top, position[i * 3 + 1]); low = Math.min(low, position[i * 3 + 1]); }
  const centre = (top + low) * 0.5;
  let radius = 0, wide = 0, leafY = 0, leaves = 0;
  for (let i = 0; i < vertices; i++) {
    if (uv[i * 2] >= 0) { leafY += position[i * 3 + 1]; leaves++; }
    radius = Math.max(radius, Math.hypot(position[i * 3], position[i * 3 + 1] - centre, position[i * 3 + 2]));
    wide = Math.max(wide, Math.hypot(position[i * 3], position[i * 3 + 2]));
  }
  const F = IMPOSTOR_FRAME, scale = (F * 0.5 - GUARD) / radius;
  const sprigs = smallAtlas(atlas);
  const depth = new Float32Array(F * F);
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
    const fx = x0 + fi * F, fy = y0 + fj * F;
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
          const o = (Math.min(sprigs.n - 1, Math.max(0, Math.floor(v * sprigs.n))) * sprigs.n
            + Math.min(sprigs.n - 1, Math.max(0, Math.floor(u * sprigs.n)))) * 4;
          // a card is cut to its sprig
          if (sprigs.data[o + 3] < LEAFY) continue;
          r *= sprigs.data[o]; g *= sprigs.data[o + 1]; bl *= sprigs.data[o + 2];
        }
        depth[k] = z;
        const at = ((fy + y) * width + fx + x) * 4;
        color[at] = toSrgb(r); color[at + 1] = toSrgb(g); color[at + 2] = toSrgb(bl); color[at + 3] = 255;
        const nx = wa * normal[a * 3] + wb * normal[b * 3] + wc * normal[c * 3];
        const ny = wa * normal[a * 3 + 1] + wb * normal[b * 3 + 1] + wc * normal[c * 3 + 1];
        const nz = wa * normal[a * 3 + 2] + wb * normal[b * 3 + 2] + wc * normal[c * 3 + 2];
        octEncode(nx, ny, nz, detail, at);
        const height = (wa * position[a * 3 + 1] + wb * position[b * 3 + 1] + wc * position[c * 3 + 1]) / Math.max(1e-3, top);
        detail[at + 2] = Math.round(255 * Math.min(1, Math.max(0, height)));
        detail[at + 3] = leaf ? 255 : 0;
      }
    }
    bendCrown(depth, detail, fy * width + fx, width, scale, right, up);
  }
  return { centre, radius, wide, scale: scale / F, crownOffset: leaves ? leafY / leaves - centre : 0 };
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
    for (let j = y; j < y + IMPOSTOR_FRAME; j++) for (let i = x; i < x + IMPOSTOR_FRAME; i++) {
      if (levels[0][0][(j * width + i) * 4 + 3]) pixels++;
    }
    for (let level = 1; level < levels.length; level++) {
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

function texture(levels, width, height, colorSpace) {
  const made = new THREE.DataTexture(levels[0], width, height, THREE.RGBAFormat);
  made.mipmaps = levels.map((data, level) => ({ data, width: width >> level, height: height >> level }));
  made.colorSpace = colorSpace;
  made.wrapS = made.wrapT = THREE.ClampToEdgeWrapping;
  made.magFilter = THREE.LinearFilter;
  made.minFilter = THREE.LinearMipmapLinearFilter;
  made.generateMipmaps = false;
  made.needsUpdate = true;
  return made;
}

// The pictures of `entries` (each with geometries.far), read off `atlas`.
// Returns the two textures and, in the order of entries, where each tree's
// views are: `rect` is its corner and size in the texture (uv), `ball` the
// height of the middle of the sphere its views were taken round, that
// sphere's radius, how much of a view one metre across it takes, and how far
// the tree reaches from its own stem as a share of that radius.
export function bakeTreeImpostors(entries, atlas) {
  const columns = Math.min(COLUMNS, entries.length), rows = Math.ceil(entries.length / columns);
  const width = columns * SET, height = rows * SET;
  const color = new Uint8Array(width * height * 4), detail = new Uint8Array(width * height * 4);
  const sets = entries.map((entry, k) => {
    const x0 = (k % columns) * SET, y0 = Math.floor(k / columns) * SET;
    const made = bakeSet(entry.geometries.far, atlas, color, detail, width, x0, y0);
    return {
      x0, y0, crownOffset: made.crownOffset,
      rect: [x0 / width, y0 / height, SET / width, SET / height],
      ball: [made.centre, made.radius, made.scale, made.wide / made.radius],
    };
  });
  const levels = [[color, detail]];
  for (let level = 1; level < LEVELS; level++) {
    levels.push(halve(levels[level - 1][0], levels[level - 1][1], width >> (level - 1), height >> (level - 1)));
  }
  for (const set of sets) keepCover(levels, width, set.x0, set.y0);
  fillEmpty(levels, width, height);
  return {
    color: texture(levels.map((l) => l[0]), width, height, THREE.SRGBColorSpace),
    detail: texture(levels.map((l) => l[1]), width, height, THREE.NoColorSpace),
    sets, width, height,
  };
}

// The pictures of a planet's trees, made once: one set of views for each
// species (its first mature tree), which the tree field scales for the rest.
export function treeImpostors(trees) {
  if (!trees.impostors) {
    const started = globalThis.performance?.now() ?? 0;
    const entries = (trees.entries || trees.species).filter((entry) => entry.impostor);
    trees.impostors = bakeTreeImpostors(entries, trees.atlas);
    trees.impostors.entries = entries;
    trees.impostors.bakeMs = (globalThis.performance?.now() ?? 0) - started;
  }
  return trees.impostors;
}

export function disposeTreeImpostors(trees) {
  trees?.impostors?.color.dispose();
  trees?.impostors?.detail.dispose();
  if (trees) trees.impostors = null;
}

// One tree's views side by side, for looking at (tools): RGBA bytes of level `level`.
export function impostorSheet(impostors, level = 0) {
  return { data: impostors.color.mipmaps[level].data, width: impostors.width >> level, height: impostors.height >> level };
}
