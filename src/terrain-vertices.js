import { groundBlocks } from './ground-blocks.js';
// One vertex builder for synchronous roots, incremental fallback and workers.
// Keep double positions until rebasing. Only numeric arrays cross the thread
// boundary. The module worker has no import map, so use the shared core.
import * as THREE from '../vendor/three.core.js';
import { cubeFaces as FACE_FN, foldGap, sampleNormal, rimOffset } from './terrain-grid.js';

const _p0 = new THREE.Vector3();
const _p1 = new THREE.Vector3();
const _p2 = new THREE.Vector3();
const _n = new THREE.Vector3();
const _dirV = new THREE.Vector3();
const _cP = new THREE.Vector3();
const _cN = new THREE.Vector3();
const _edgeD1 = new THREE.Vector3();
const _ex = new THREE.Vector4();

// position/normal of the surface at one LOD cutoff; height and slope are
// left in _ss for the caller (colors are the fragment shader's job now)
const _ss = { h: 0, slope: 0 };

export function skirtDropForMorph(maxMorphHeightDelta) {
  // The skirt only seals the actual parent/fine height delta. A fixed six
  // metre minimum turned centimetre-scale high-LOD seams into visible black
  // canyon walls, most obviously through shallow water and at the limb.
  return Math.max(0.08, Math.max(0, maxMorphHeightDelta) * 1.12 + 0.04);
}
function sampleSurface(p, dir, maxFreq, eps, outPos, outNrm) {
  const h = p.height(dir, maxFreq);
  outPos.copy(dir).multiplyScalar(p.R + h);
  sampleNormal(p, dir, maxFreq, eps, outNrm);
  _ss.h = h;
  _ss.slope = Math.max(0, 1 - outNrm.dot(dir));
}

// Adjacent tiles on a cube face have bit-identical boundary directions at
// the same subdivision. Share height, normal and signed landform, never
// interpolate between levels. Doubles preserve slope before GPU packing.
const EDGE_STRIDE = 5; // radius offset, normal xyz, signed landform
function boundarySamples(cache, node, n, frequency) {
  const prefix = [node.face, node.level, n, frequency].join('/') + '/';
  const edge = (axis, x, y, end) => {
    const key = prefix + axis + x + '/' + y + '/' + end;
    let data = cache.get(key);
    if (!data) {
      // The next sibling normally arrives within three builds. Keep this
      // small even when many distant planets are resident.
      if (cache.size >= 64) cache.delete(cache.keys().next().value);
      data = new Float64Array((n + 1) * EDGE_STRIDE).fill(NaN);
      cache.set(key, data);
    }
    return data;
  };
  const { u0, v0, u1, v1 } = node;
  return [edge('u', u0, v0, u1), edge('u', u0, v1, u1), edge('v', u0, v0, v1), edge('v', u1, v0, v1)];
}

// Copy in short stripes. Hoist the attribute, stride and source array out
// of the inner loop instead of walking a definition list for each vertex.
function packStripe(packed, stride, active, start, end) {
  let offset = 0;
  for (const { array, itemSize } of active) {
    let source = start * itemSize;
    for (let dst = start*stride + offset; dst < end*stride; dst += stride) {
      packed[dst] = array[source++];
      if (itemSize >= 2) packed[dst+1] = array[source++];
      if (itemSize >= 3) packed[dst+2] = array[source++];
      if (itemSize >= 4) packed[dst+3] = array[source++];
    }
    offset += itemSize;
  }
}

function* packAttributes(count, definitions) {
  const active = definitions.filter((definition) => definition.array);
  const stride = active.reduce((sum, definition) => sum + definition.itemSize, 0);
  const packed = new Float32Array(count * stride);
  for (let vertex = 0; vertex < count; vertex += 256) {
    packStripe(packed, stride, active, vertex, Math.min(count, vertex + 256));
    yield;
  }
  return { packed, stride, layout: active.map(({ name, itemSize }) => ({ name, itemSize })) };
}

// A saddle has two possible piecewise-linear surfaces. Probe the actual
// height only when the two diagonals disagree enough to affect a ridge.
// Preserve the parent's crease through every child it traverses. Otherwise
// even a child fully morphed to its parent would cut across that crease.
function* ridgeDiagonals(p, node, n, parent, heights, frequency, relief, middles) {
  const size = node.size / n;
  const inherited = parent?.diagonals;
  const gap = foldGap(size);
  const probe = gap > 0 && relief > size * 2;
  if (!heights || !parent || (!inherited && !probe)) return null;
  const ratio = 2 * n / parent.cells;
  if (!Number.isInteger(ratio)) return null;
  const project = FACE_FN[node.face];
  let diagonals = null;
  for (let j = 0; j < n; j++) {
    const y = node.childY * n + j, py = Math.floor(y / ratio);
    for (let i = 0; i < n; i++) {
      const x = node.childX * n + i, px = Math.floor(x / ratio);
      const flip = inherited?.[py * parent.cells + px];
      const onCrease = flip ? x % ratio === y % ratio : x % ratio + y % ratio === ratio - 1;
      if (!onCrease) {
        if (!probe) continue;
        const a = 2 * (j * (n + 1) + i), c = a + 2 * (n + 1);
        const bc = (heights[a + 2] + heights[c]) * .5;
        const ad = (heights[a] + heights[c + 2]) * .5;
        if (Math.abs(ad - bc) < gap) continue;
        // The card has told of most of them along with the corners
        let h = middles ? middles[j * n + i] : NaN;
        if (h !== h) {
          project(node.u0 + (node.u1 - node.u0) * ((i + .5) / n),
            node.v0 + (node.v1 - node.v0) * ((j + .5) / n), _dirV).normalize();
          h = p.height(_dirV, frequency);
        }
        if (Math.abs(h - ad) >= Math.abs(h - bc)) continue;
      } else if (!flip) continue;
      diagonals ??= new Uint8Array(n * n);
      diagonals[j * n + i] = 1;
    }
    if ((j & 3) === 3) yield;
  }
  return diagonals;
}

// The heights along the four sides of a tile, one row of n + 1 after another, that
// it shares with those beside it: a height that one of them has already stands.
export function settleRim(rims, i, j, n, h) {
  const at = [j === 0 ? i : -1, j === n ? n + 1 + i : -1, i === 0 ? 2 * (n + 1) + j : -1, i === n ? 3 * (n + 1) + j : -1];
  for (const k of at) if (k >= 0 && !Number.isNaN(rims[k])) { h = rims[k]; break; }
  for (const k of at) if (k >= 0) rims[k] = h;
  return h;
}

export function* buildVertices(p, node, N, parent, grid, boundaries, rims = null) {
  const parentN = parent?.cells ?? 0;
  const parentWidth = parent?.width ?? parentN + 1;
  const parentStart = (parent?.y ?? 0)*parentWidth + (parent?.x ?? 0);
  const cellAngle = (Math.PI / 2) / (N * (1 << node.level));
  const maxFreq = p.freqAtLevel(node.level);
  const eps = cellAngle * 0.5;
  // Non-root chunks carry parent-minus-child deltas in fixed vertex
  // attributes, so LOD transitions can relax without native morph targets.
  const supportsMorph = !p.noMorph;
  const hasMorph = node.level > 0 && supportsMorph;
  const parentFreq = node.level > 0 ? p.freqAtLevel(node.level - 1) : 0;
  const coarseFreq = hasMorph ? parentFreq : 0;
  // The rendered parent is its Float32 relative position plus its double
  // precision mesh centre. aLocal is a shader-only large-coordinate copy
  // and has already lost sub-metre precision on terrestrial-size planets.
  const parentPositionAttribute = hasMorph
    ? parent?.attributes?.position : null;
  const parentCenter = hasMorph ? parent?.center : null;
  const parentNormalAttribute = hasMorph
    ? parent?.attributes?.normal : null;

  const gridVerts = (N + 1) * (N + 1);
  // A spherical level surface can still crack at mixed quadtree levels:
  // the coarse edge is a longer chord while the fine edge follows the arc.
  // Water therefore uses short, radial skirts rather than skipping them.
  // Parent-edge constraints remove T-junction disagreement; a tightly
  // fitted skirt remains as a conservative seal for arbitrary neighbour
  // level differences while the asynchronous tree refines. Limiting skirts
  // to levels < 3 left the moving fine/coarse frontier visibly unsealed.
  const faceSpan = 1 << node.level;
  const skirtEdgeIds = [];
  const basinUp = p.coastalDrainage?.up;
  const valleyEdge = basinUp && node.level >= 4 && node.centerDir.dot(_edgeD1.fromArray(basinUp))
    > Math.cos((42000 + node.size) / p.R);
  const sealEdges = !p.noSkirt || valleyEdge;
  if (sealEdges || (p.faceBoundarySkirts && node.iy === 0)) skirtEdgeIds.push(0);
  if (sealEdges || (p.faceBoundarySkirts && node.iy === faceSpan - 1)) skirtEdgeIds.push(1);
  if (sealEdges || (p.faceBoundarySkirts && node.ix === 0)) skirtEdgeIds.push(2);
  if (sealEdges || (p.faceBoundarySkirts && node.ix === faceSpan - 1)) skirtEdgeIds.push(3);
  const skirtVerts = skirtEdgeIds.length * (N + 1);
  const total = gridVerts + skirtVerts;
  // Retain doubles through sampling, skirts and rebasing. Casting BEFORE
  // subtracting the centre irreversibly rounds 6 Mm positions to 0.5 m.
  const positions = new Float64Array(total * 3);
  const normals = new Float32Array(total * 3);
  // per-vertex material weights: x = rockiness, y = signed lowland relief,
  // z = baked ray-marched sun visibility (long mountain shadows)
  const aMat = p.pal ? new Float32Array(total * 3) : null;
  // Palette height is a scalar content attribute, not the radius of an
  // interpolated triangle chord. Keep its morph target on the parent's
  // scalar triangle as well, independent of rendered geometry curvature.
  const aSurfaceHeight = p.pal ? new Float32Array(total * 2) : null;
  if (aMat) aMat.fill(1);
  // low-frequency tint masks (forest/blotch/stripe/extra) — the actual
  // palette is evaluated per-pixel in the fragment shader
  const aExtra = p.extrasAt ? new Float32Array(total * 4) : null;
  // Terrain material semantics must follow the same parent-triangle morph
  // as geometry. Root arrays remain zero; child arrays store parent-minus-
  // child deltas consumed by the shared NodeMaterial.
  const dMat = aMat ? new Float32Array(total * 3) : null;
  const dExtra = aExtra ? new Float32Array(total * 4) : null;
  // water depth beneath each sea-surface vertex (Beer–Lambert absorption)
  const aDepth = p.bakeDepth ? new Float32Array(total) : null;
  const dDepth = aDepth ? new Float32Array(total) : null;
  // Keep every chunk sharing this material on one vertex layout. Three's
  // native morph path uploads per-chunk position/normal targets as WebGPU
  // storage textures; custom attributes remain ordinary vertex buffers.
  // Root chunks carry zero deltas, so refinement never changes topology.
  const dPos = supportsMorph ? new Float32Array(total * 3) : null;
  const dNrm = supportsMorph ? new Float32Array(total * 3) : null;
  const parentMatAttribute = hasMorph
    ? parent?.attributes?.aMat : null;
  const parentExtraAttribute = hasMorph
    ? parent?.attributes?.aExtra : null;
  const parentDepthAttribute = hasMorph
    ? parent?.attributes?.aDepth : null;
  const sharedDepth = p.levelIndependentDepth && p.sharesDepth?.(node.level) !== false && parentDepthAttribute && parentN === N && N >= 2 && !(N & (N - 1));
  const depthStart = sharedDepth ? (node.childY * parentWidth + node.childX) * (N / 2) - parentStart : 0;
  const parentSurfaceHeightAttribute = hasMorph
    ? parent?.attributes?.aSurfaceHeight : null;

  const faceFn = FACE_FN[node.face];
  let maxMorphHeightDelta = 0;
  let maxMorphDeltaSq = 0;
  let maxBakedDepth = -Infinity;
  let minHeight = Infinity, maxHeight = -Infinity;
  // Pass-1 evaluates a single height sample per vertex (~0.08 ms per 16
  // vertices), so 16-vertex batches stay well within interactive frame
  // grants while cutting generator yield/clock overhead by 4x.
  const batchMask = 15;
  const samples = grid?.heights;
  if (aExtra && grid?.extra) aExtra.set(grid.extra);
  const material = (p.lowlandAmp || p.type === 'barren') && aMat && !samples
    ? { lowland: 0, ejecta: 0, floor: 0 } : null;
  const borders = boundaries && (p.pal || p.hAmp > 2)
    ? boundarySamples(boundaries, node, N, maxFreq) : null;

  // Pass 1: evaluate height/extras/depth once per grid vertex (reduces
  // terrain noise calls by ~2.7x compared to 3-tap finite differences at
  // every interior vertex while keeping border normals seam-exact).
  for (let j = 0; j <= N; j++) {
    const v = node.v0 + (node.v1 - node.v0) * (j / N);
    for (let i = 0; i <= N; i++) {
      const u = node.u0 + (node.u1 - node.u0) * (i / N);
      const idx = j * (N + 1) + i;
      faceFn(u, v, _dirV).normalize();
      const row = j === 0 || j === N;
      const border = borders && (row ? borders[Number(j === N)]
        : i === 0 ? borders[2] : i === N ? borders[3] : null);
      const slot = (row ? i : j) * EDGE_STRIDE;
      const shared = border && !Number.isNaN(border[slot]);
      let h = samples && !aDepth ? samples[idx]
        : shared ? border[slot] : p.height(_dirV, maxFreq, material);
      if (rims && (row || i === 0 || i === N)) h = settleRim(rims, i, j, N, h);
      if (aMat) {
        // The global lowlandTint cannot reconstruct a projected survey
        // or its blend apron. Reuse the exact sample that gave this height.
        aMat[idx * 3 + 1] = material && p.lowlandAmp
          ? (shared ? border[slot + 4] : material.lowland)
          : grid?.lowland?.[idx] ?? 0;
        if (border) border[slot + 4] = aMat[idx * 3 + 1];
      }
      if (border) border[slot] = h;
      minHeight = Math.min(minHeight, h);
      maxHeight = Math.max(maxHeight, h);
      const r = p.R + h;
      positions[idx * 3] = _dirV.x * r;
      positions[idx * 3 + 1] = _dirV.y * r;
      positions[idx * 3 + 2] = _dirV.z * r;
      if (aSurfaceHeight) aSurfaceHeight[idx * 2] = h;
      if (aExtra && !grid?.extra) {
        p.extrasAt(_dirV, h, maxFreq, _ex, shared ? null : material);
        aExtra[idx * 4] = _ex.x; aExtra[idx * 4 + 1] = _ex.y;
        aExtra[idx * 4 + 2] = _ex.z; aExtra[idx * 4 + 3] = _ex.w;
      }
      if (aDepth) {
        // On an equal dyadic grid, even/even samples have exactly the
        // parent direction. Never interpolate bathymetry at a shoreline.
        const bakedDepth = sharedDepth && !((i | j) & 1)
          ? parentDepthAttribute.getX(depthStart + (j >> 1) * parentWidth + (i >> 1))
          : samples ? samples[idx] : p.bakeDepth(_dirV, maxFreq, node.level);
        aDepth[idx] = bakedDepth;
        if (bakedDepth > maxBakedDepth) maxBakedDepth = bakedDepth;
      }
      if (i === N || (!samples && (i & batchMask) === batchMask)) yield;
    }
  }

  // Pass 2: central-difference normals for interior vertices (zero extra
  // noise evaluations), exact intrinsic tangent normals along the 4 edges,
  // and parent-triangle morph deltas.
  // Keep hot per-vertex arithmetic out of the resumable generator. On a
  // worker hit even a full row has no height/noise or normal probes.
  const buildRow = (j, first, last) => {
    const v = node.v0 + (node.v1 - node.v0) * (j / N);
    for (let i = first; i <= last; i++) {
      const u = node.u0 + (node.u1 - node.u0) * (i / N);
      const idx = j * (N + 1) + i;
      _p0.set(positions[idx * 3], positions[idx * 3 + 1], positions[idx * 3 + 2]);
      faceFn(u, v, _dirV).normalize();

      if (!p.pal && p.hAmp <= 2) {
        _n.copy(_dirV);
      } else if (i > 0 && i < N && j > 0 && j < N) {
        const idxL = idx - 1, idxR = idx + 1;
        const idxD = idx - (N + 1), idxU = idx + (N + 1);
        _p1.set(
          positions[idxR * 3] - positions[idxL * 3],
          positions[idxR * 3 + 1] - positions[idxL * 3 + 1],
          positions[idxR * 3 + 2] - positions[idxL * 3 + 2],
        );
        _p2.set(
          positions[idxU * 3] - positions[idxD * 3],
          positions[idxU * 3 + 1] - positions[idxD * 3 + 1],
          positions[idxU * 3 + 2] - positions[idxD * 3 + 2],
        );
        _n.crossVectors(_p1, _p2).normalize();
        if (_n.dot(_dirV) < 0) _n.negate();
      } else {
        const row = j === 0 || j === N;
        const border = borders && borders[row ? Number(j === N) : 2 + Number(i === N)];
        const slot = (row ? i : j) * EDGE_STRIDE + 1;
        if (border && !Number.isNaN(border[slot])) _n.fromArray(border, slot);
        else {
          if (grid?.rim) _n.fromArray(grid.rim, rimOffset(i, j, N));
          else sampleNormal(p, _dirV, maxFreq, cellAngle, _n);
          if (border) _n.toArray(border, slot);
        }
      }
      normals[idx * 3] = _n.x; normals[idx * 3 + 1] = _n.y; normals[idx * 3 + 2] = _n.z;
      const slope = Math.max(0, 1 - _n.dot(_dirV));

      if (aMat) {
        const sl = (slope - p.pal.slopeLo) / (p.pal.slopeHi - p.pal.slopeLo);
        aMat[idx * 3] = Math.min(1, Math.max(0, sl));
        aMat[idx * 3 + 2] = 1;
      }

      if (hasMorph) {
        if (parentPositionAttribute && parentCenter && parentNormalAttribute && parentN > 0) {
          const gx = (node.childX + i / N) * parentN * 0.5;
          const gy = (node.childY + j / N) * parentN * 0.5;
          const x0 = Math.min(parentN - 1, Math.floor(gx));
          const y0 = Math.min(parentN - 1, Math.floor(gy));
          const tx = gx - x0;
          const ty = gy - y0;
          const a = y0 * parentWidth + x0 - parentStart;
          const b = a + 1;
          const c = a + parentWidth;
          const d = c + 1;
          let i0, i1, i2, w0, w1, w2;
          if (parent.diagonals?.[y0 * parentN + x0]) {
            i0 = a; i1 = tx > ty ? b : c; i2 = d;
            w0 = 1 - Math.max(tx, ty); w1 = Math.abs(tx - ty); w2 = Math.min(tx, ty);
          } else if (tx + ty <= 1) {
            i0 = a; i1 = b; i2 = c;
            w0 = 1 - tx - ty; w1 = tx; w2 = ty;
          } else {
            i0 = b; i1 = d; i2 = c;
            w0 = 1 - ty; w1 = tx + ty - 1; w2 = 1 - tx;
          }
          _cP.set(
            parentPositionAttribute.getX(i0) * w0
              + parentPositionAttribute.getX(i1) * w1
              + parentPositionAttribute.getX(i2) * w2 + parentCenter.x,
            parentPositionAttribute.getY(i0) * w0
              + parentPositionAttribute.getY(i1) * w1
              + parentPositionAttribute.getY(i2) * w2 + parentCenter.y,
            parentPositionAttribute.getZ(i0) * w0
              + parentPositionAttribute.getZ(i1) * w1
              + parentPositionAttribute.getZ(i2) * w2 + parentCenter.z,
          );
          _cN.set(
            parentNormalAttribute.getX(i0) * w0
              + parentNormalAttribute.getX(i1) * w1
              + parentNormalAttribute.getX(i2) * w2,
            parentNormalAttribute.getY(i0) * w0
              + parentNormalAttribute.getY(i1) * w1
              + parentNormalAttribute.getY(i2) * w2,
            parentNormalAttribute.getZ(i0) * w0
              + parentNormalAttribute.getZ(i1) * w1
              + parentNormalAttribute.getZ(i2) * w2,
          ).normalize();
          if (dMat && parentMatAttribute) {
            dMat[idx * 3] = parentMatAttribute.getX(i0) * w0
              + parentMatAttribute.getX(i1) * w1
              + parentMatAttribute.getX(i2) * w2 - aMat[idx * 3];
            dMat[idx * 3 + 1] = parentMatAttribute.getY(i0) * w0
              + parentMatAttribute.getY(i1) * w1
              + parentMatAttribute.getY(i2) * w2 - aMat[idx * 3 + 1];
            dMat[idx * 3 + 2] = parentMatAttribute.getZ(i0) * w0
              + parentMatAttribute.getZ(i1) * w1
              + parentMatAttribute.getZ(i2) * w2 - aMat[idx * 3 + 2];
          }
          if (dExtra && parentExtraAttribute) {
            dExtra[idx * 4] = parentExtraAttribute.getX(i0) * w0
              + parentExtraAttribute.getX(i1) * w1
              + parentExtraAttribute.getX(i2) * w2 - aExtra[idx * 4];
            dExtra[idx * 4 + 1] = parentExtraAttribute.getY(i0) * w0
              + parentExtraAttribute.getY(i1) * w1
              + parentExtraAttribute.getY(i2) * w2 - aExtra[idx * 4 + 1];
            dExtra[idx * 4 + 2] = parentExtraAttribute.getZ(i0) * w0
              + parentExtraAttribute.getZ(i1) * w1
              + parentExtraAttribute.getZ(i2) * w2 - aExtra[idx * 4 + 2];
            dExtra[idx * 4 + 3] = parentExtraAttribute.getW(i0) * w0
              + parentExtraAttribute.getW(i1) * w1
              + parentExtraAttribute.getW(i2) * w2 - aExtra[idx * 4 + 3];
          }
          if (dDepth && parentDepthAttribute) {
            dDepth[idx] = parentDepthAttribute.getX(i0) * w0
              + parentDepthAttribute.getX(i1) * w1
              + parentDepthAttribute.getX(i2) * w2 - aDepth[idx];
          }
          if (aSurfaceHeight && parentSurfaceHeightAttribute) {
            aSurfaceHeight[idx * 2 + 1] = parentSurfaceHeightAttribute.getX(i0) * w0
              + parentSurfaceHeightAttribute.getX(i1) * w1
              + parentSurfaceHeightAttribute.getX(i2) * w2 - aSurfaceHeight[idx * 2];
          } else if (aSurfaceHeight) {
            aSurfaceHeight[idx * 2 + 1] = p.height(_dirV, coarseFreq) - aSurfaceHeight[idx * 2];
          }
        } else {
          sampleSurface(p, _dirV, coarseFreq, eps * 2, _cP, _cN);
          if (aSurfaceHeight) aSurfaceHeight[idx * 2 + 1] = _ss.h - aSurfaceHeight[idx * 2];
        }
        dPos[idx * 3] = _cP.x - _p0.x;
        dPos[idx * 3 + 1] = _cP.y - _p0.y;
        dPos[idx * 3 + 2] = _cP.z - _p0.z;
        dNrm[idx * 3] = _cN.x - _n.x;
        dNrm[idx * 3 + 1] = _cN.y - _n.y;
        dNrm[idx * 3 + 2] = _cN.z - _n.z;
        maxMorphHeightDelta = Math.max(maxMorphHeightDelta,
          Math.abs(_cP.length() - _p0.length()));
        // These are finite f32 offsets in metres. Rank in f64 and take
        // a single square root per mesh rather than a hypot per vertex.
        const dx = dPos[idx * 3], dy = dPos[idx * 3 + 1], dz = dPos[idx * 3 + 2];
        maxMorphDeltaSq = Math.max(maxMorphDeltaSq, dx * dx + dy * dy + dz * dz);
      }
    }
  };
  const batch = grid?.rim ? N + 1 : 32;
  for (let j = 0; j <= N; j++) {
    for (let i = 0; i <= N; i += batch) {
      buildRow(j, i, Math.min(i + batch - 1, N));
      yield;
    }
  }

  // Optional static worlds may still provide a baked visibility function.
  // Rotating planets deliberately omit it so moving sunlight never leaves
  // stale mountain shadows in rebuilt chunks.
  if (aMat && p.sunVis && p.sunDirLocal) {
    const SN = N / 2;
    const sub = new Float32Array((SN + 1) * (SN + 1));
    for (let sj = 0; sj <= SN; sj++) {
      const v = node.v0 + (node.v1 - node.v0) * ((sj * 2) / N);
      for (let si = 0; si <= SN; si++) {
        const u = node.u0 + (node.u1 - node.u0) * ((si * 2) / N);
        faceFn(u, v, _dirV).normalize();
        const idx = (sj * 2) * (N + 1) + si * 2;
        const hh = Math.hypot(positions[idx * 3], positions[idx * 3 + 1], positions[idx * 3 + 2]) - p.R;
        sub[sj * (SN + 1) + si] = p.sunVis(_dirV, hh);
        if ((si & 15) === 15 || si === SN) yield;
      }
    }
    for (let j = 0; j <= N; j++) {
      const fj = j / 2, j0 = Math.min(SN - 1, fj | 0), tj = fj - j0;
      for (let i = 0; i <= N; i++) {
        const fi = i / 2, i0 = Math.min(SN - 1, fi | 0), ti = fi - i0;
        const a = sub[j0 * (SN + 1) + i0], b = sub[j0 * (SN + 1) + i0 + 1];
        const c = sub[(j0 + 1) * (SN + 1) + i0], d = sub[(j0 + 1) * (SN + 1) + i0 + 1];
        aMat[(j * (N + 1) + i) * 3 + 2] = (a * (1 - ti) + b * ti) * (1 - tj) + (c * (1 - ti) + d * ti) * tj;
      }
      yield;
    }
  }

  // skirt vertices: copies of the border ring, pulled toward planet center
  // A skirt only has to cover the radial gap to the neighbouring parent LOD.
  // The former radius×cellAngle formula was 14–22× oversized near the
  // surface, bloating bounds and exposing dark walls at grazing angles.
  let skirtDrop = Number.isFinite(p.skirtDrop)
    ? Math.max(0.05, p.skirtDrop)
    : skirtDropForMorph(maxMorphHeightDelta);
  const edges = [];
  for (const edgeId of skirtEdgeIds) {
    if (edgeId === 0) for (let i = 0; i <= N; i++) edges.push(i);
    else if (edgeId === 1) for (let i = 0; i <= N; i++) edges.push(N * (N + 1) + i);
    else if (edgeId === 2) for (let j = 0; j <= N; j++) edges.push(j * (N + 1));
    else for (let j = 0; j <= N; j++) edges.push(j * (N + 1) + N);
  }

  for (let s = 0; s < edges.length; s++) {
    const src = edges[s], dst = gridVerts + s;
    const px = positions[src * 3], py = positions[src * 3 + 1], pz = positions[src * 3 + 2];
    const len = Math.hypot(px, py, pz);
    // Seal exposed canyon walls during mixed LOD, keeping skirts out of
    // transparent shallow water and off the flat intertidal bench.
    const drop = valleyEdge ? Math.min(skirtDrop, Math.max(0, len - p.seaRadius - 15)) : skirtDrop;
    const k = (len - drop) / len;
    positions[dst * 3] = px * k; positions[dst * 3 + 1] = py * k; positions[dst * 3 + 2] = pz * k;
    if (aSurfaceHeight) {
      const actualDrop = len - Math.hypot(positions[dst * 3], positions[dst * 3 + 1], positions[dst * 3 + 2]);
      aSurfaceHeight[dst * 2] = aSurfaceHeight[src * 2] - actualDrop;
      // The geometric skirt copies its top's morph displacement; its scalar
      // endpoint likewise remains the parent's top attribute minus this drop.
      aSurfaceHeight[dst * 2 + 1] = aSurfaceHeight[src * 2 + 1];
    }
    normals[dst * 3] = normals[src * 3]; normals[dst * 3 + 1] = normals[src * 3 + 1]; normals[dst * 3 + 2] = normals[src * 3 + 2];
    if (aMat) {
      aMat[dst * 3] = aMat[src * 3];
      aMat[dst * 3 + 1] = aMat[src * 3 + 1];
      aMat[dst * 3 + 2] = aMat[src * 3 + 2];
    }
    if (aExtra) {
      aExtra[dst * 4] = aExtra[src * 4]; aExtra[dst * 4 + 1] = aExtra[src * 4 + 1];
      aExtra[dst * 4 + 2] = aExtra[src * 4 + 2]; aExtra[dst * 4 + 3] = aExtra[src * 4 + 3];
    }
    if (dMat) {
      dMat[dst * 3] = dMat[src * 3];
      dMat[dst * 3 + 1] = dMat[src * 3 + 1];
      dMat[dst * 3 + 2] = dMat[src * 3 + 2];
    }
    if (dExtra) {
      dExtra[dst * 4] = dExtra[src * 4];
      dExtra[dst * 4 + 1] = dExtra[src * 4 + 1];
      dExtra[dst * 4 + 2] = dExtra[src * 4 + 2];
      dExtra[dst * 4 + 3] = dExtra[src * 4 + 3];
    }
    if (aDepth) aDepth[dst] = aDepth[src];
    if (dDepth) dDepth[dst] = dDepth[src];
    if (supportsMorph) {
      dPos[dst * 3] = dPos[src * 3]; dPos[dst * 3 + 1] = dPos[src * 3 + 1]; dPos[dst * 3 + 2] = dPos[src * 3 + 2];
      dNrm[dst * 3] = dNrm[src * 3]; dNrm[dst * 3 + 1] = dNrm[src * 3 + 1]; dNrm[dst * 3 + 2] = dNrm[src * 3 + 2];
    }
    yield;
  }

  // store vertices relative to the chunk's own center: on 100 km planets
  // the f32 GPU subtraction (planet offset + huge local vertex) would
  // otherwise lose centimetres and make geometry shimmer near the camera.
  // aLocal keeps the ORIGINAL planet-local position: the detail shaders
  // need coordinates that don't move with camera-relative rebasing.
  // Pack the shader's immutable large-coordinate copy directly from the
  // double builder. The separate render attribute is cast only after CPU
  // rebasing below; no Float64 buffers are uploaded or retained by the mesh.
  // Yield during both passes to keep asynchronous build ownership intact.
  // A single sun cascade can see dozens of tiles behind the camera.
  // Keep the two shadow inputs together, so those tiles never upload
  // surface colour, normals and their morph deltas just to cast a shadow.
  const shape = [
    { name: 'aLocal', array: positions, itemSize: 3 },
    { name: 'aPositionDelta', array: dPos, itemSize: 3 },
  ];
  const shadow = aMat ? yield* packAttributes(total, shape) : null;
  const attributes = yield* packAttributes(total, [
    ...(shadow ? [] : shape),
    { name: 'aMat', array: aMat, itemSize: 3 },
    { name: 'aSurfaceHeight', array: aSurfaceHeight, itemSize: 2 },
    { name: 'aExtra', array: aExtra, itemSize: 4 },
    { name: 'aNormalDelta', array: dNrm, itemSize: 3 },
    { name: 'aMatDelta', array: dMat, itemSize: 3 },
    { name: 'aExtraDelta', array: dExtra, itemSize: 4 },
    { name: 'aDepth', array: aDepth, itemSize: 1 },
    { name: 'aDepthDelta', array: dDepth, itemSize: 1 },
  ]);
  const ax = node.centerPos.x, ay = node.centerPos.y, az = node.centerPos.z;
  const relativePositions = new Float32Array(total * 3);
  for (let i = 0; i < total; i++) {
    relativePositions[i * 3] = positions[i * 3] - ax;
    relativePositions[i * 3 + 1] = positions[i * 3 + 1] - ay;
    relativePositions[i * 3 + 2] = positions[i * 3 + 2] - az;
    if ((i & 127) === 127) yield;
  }

  const diagonals = yield* ridgeDiagonals(p, node, N, parent, aSurfaceHeight, maxFreq, maxHeight - minHeight, grid?.middles);
  return { ...attributes, shadow, relativePositions, normals, edges, skirtEdgeIds, diagonals,
    maxMorphHeightDelta, maxMorphDelta: Math.sqrt(maxMorphDeltaSq), minHeight, maxHeight, maxBakedDepth };
}

// A render position has already had the tile origin subtracted in
// double precision. Adding it back usually reproduces aLocal exactly.
// Store the original word wherever the two float casts round differently,
// including at a cube seam or on a coarse tile far from its origin.
function compactShape(mesh, center) {
  const shape = mesh.shadow || mesh;
  const { packed, stride, layout } = shape;
  const points = mesh.relativePositions;
  if (packed.length < 4096 || layout[0].name !== 'aLocal') return;
  const origin = [center.x, center.y, center.z];
  const src = new Uint32Array(packed.buffer, packed.byteOffset, packed.length);
  const patches = [];
  for (let i = 0, j = 0; i < points.length; i += 3, j += stride) {
    for (let k = 0; k < 3; k++) {
      if (!Object.is(Math.fround(points[i+k] + origin[k]), packed[j+k])) {
        patches.push(j+k, src[j+k]);
      }
    }
    if (patches.length >= points.length / 2) return;
  }
  const compact = new Uint32Array(packed.length - points.length + patches.length);
  let at = 0;
  for (let j = 0; j < src.length; j += stride) {
    for (let k = 3; k < stride; k++) compact[at++] = src[j+k];
  }
  compact.set(patches, at);
  shape.packed = new Float32Array(compact.buffer);
  shape.origin = origin;
  // The worker transfers the same backing store once.
  shape.relativePositions = points;
}

// On many tiles half the material channels are constant, including the
// parent deltas. Keep one word for those channels. Compare the bits so
// negative zero and NaN payloads survive a round trip too.
export function compactSurface(mesh, center) {
  if (center) compactShape(mesh, center);
  const { packed, stride, shadow } = mesh;
  if (!shadow || stride > 31 || packed.length < 4096) return;
  const words = new Uint32Array(packed.buffer, packed.byteOffset, packed.length);
  let mask = 0, fixed = 0;
  for (let c = 0; c < stride; c++) {
    let i = c + stride;
    while (i < words.length && words[i] === words[c]) i += stride;
    if (i >= words.length) {
      mask |= 1 << c;
      fixed++;
    }
  }
  if (fixed < 3) return;
  const count = packed.length / stride;
  const columns = new Uint32Array((stride - fixed) * count + fixed);
  let k = 0;
  for (let c = 0; c < stride; c++) {
    if (mask & (1 << c)) columns[k++] = words[c];
    else for (let i = c; i < words.length; i += stride) columns[k++] = words[i];
  }
  mesh.constantMask = mask;
  mesh.packed = new Float32Array(columns.buffer);
}

// A child samples a rectangle of its parent's grid. Reading that rectangle
// must not inflate the whole parent each time a tile splits.
class SurfaceField extends THREE.InterleavedBufferAttribute {
  getX(i) { return this.data.read(i, this.offset); }
  getY(i) { return this.data.read(i, this.offset + 1); }
  getZ(i) { return this.data.read(i, this.offset + 2); }
  getW(i) { return this.data.read(i, this.offset + 3); }
}

// Restore into reusable staging space for WebGPU writes. For WebGL or
// explicit array access keep a stable ordinary buffer from then on.
export class SurfaceStream extends THREE.InterleavedBuffer {
  constructor({ packed, stride, constantMask, relativePositions }) {
    super(undefined, stride);
    this.count = relativePositions.length / 3;
    this.surfaceColumns = packed;
    this.constantMask = constantMask;
    this.starts = new Uint32Array(stride);
    for (let c = 0, k = 0; c < stride; c++) {
      this.starts[c] = k;
      k += constantMask & (1 << c) ? 1 : this.count;
    }
  }

  read(i, c) {
    if (!this.surfaceColumns) return this.mirror[i * this.stride + c];
    return this.surfaceColumns[this.starts[c] + (this.constantMask & (1 << c) ? 0 : i)];
  }

  field(size, offset) {
    // Three inspects the component type in the attribute constructor.
    // Supply that type without materializing the full stream.
    const field = new SurfaceField({ array: this.surfaceColumns }, size, offset, false);
    field.data = this;
    return field;
  }

  expand(words) {
    const { stride, constantMask, surfaceColumns, starts, count } = this;
    const src = new Uint32Array(surfaceColumns.buffer, surfaceColumns.byteOffset, surfaceColumns.length);
    // Finish a small stripe while its interleaved rows are still hot.
    // A turn can bring hundreds of cold tiles into the same upload.
    for (let base = 0; base < count; base += 256) {
      const end = Math.min(count, base + 256) * stride;
      for (let c = 0; c < stride; c++) {
        let k = starts[c];
        if (constantMask & (1 << c)) {
          const word = src[k];
          for (let i = base * stride + c; i < end; i += stride) words[i] = word;
        } else {
          k += base;
          for (let i = base * stride + c; i < end; i += stride) words[i] = src[k++];
        }
      }
    }
    return words;
  }

  set array(value) {
    this.surfaceColumns = null;
    this.mirror = value;
  }

  get array() {
    if (this.surfaceColumns) {
      const words = this.expand(new Uint32Array(this.count * this.stride));
      this.array = new Float32Array(words.buffer);
    }
    return this.mirror;
  }
}

// The GPU still sees the original interleaved layout. A child only
// needs the depth channel of a water tile, which can be read in place.
export class ShapeStream extends SurfaceStream {
  constructor(shape) {
    super(shape);
    this.origin = shape.origin;
    this.points = shape.relativePositions;
  }

  read(i, c) {
    if (!this.surfaceColumns || c < 3) return this.array[i * this.stride + c];
    return this.surfaceColumns[i * (this.stride - 3) + c - 3];
  }

  expand(words) {
    const { points, origin, surfaceColumns, stride } = this;
    const dest = new Float32Array(words.buffer, words.byteOffset, words.length);
    const src = new Uint32Array(surfaceColumns.buffer, surfaceColumns.byteOffset, surfaceColumns.length);
    let at = 0;
    for (let i = 0, j = 0; i < points.length; i += 3, j += stride) {
      dest[j] = points[i] + origin[0];
      dest[j+1] = points[i+1] + origin[1];
      dest[j+2] = points[i+2] + origin[2];
      for (let k = 3; k < stride; k++) words[j+k] = src[at++];
    }
    for (; at < src.length; at += 2) words[src[at]] = src[at+1];
    return words;
  }
}

// Transfer only the immutable parent triangle samples a child can touch.
// Include the extra row/column for zero-weight corners on the midlines.
// At 64 cells this is 60-65 KiB instead of cloning ~510 KiB per child.
export function vertexRequest(node) {
  const mesh = node.parent?.mesh;
  const p = node.lod.planet;
  if (!mesh || !node.parent.gridCells || p.noMorph || p.sunVis) return null;
  const { position, normal, aMat, aSurfaceHeight, aExtra, aDepth } = mesh.geometry.attributes;
  const water = !!p.depthField;
  if (water ? !p.levelIndependentDepth || !p.bakeDepth || !aDepth
    : !p.pal || !p.createGridSnapshot || !aExtra || !aMat || !aSurfaceHeight || p.bakeDepth) return null;
  const { level, ix, iy, childX, childY, size, centerDir, centerPos } = node;
  const cells = node.parent.gridCells;
  const x = Math.floor(childX*cells/2), y = Math.floor(childY*cells/2);
  const width = Math.min(cells+1, Math.floor((childX+1)*cells/2)+2) - x;
  const height = Math.min(cells+1, Math.floor((childY+1)*cells/2)+2) - y;
  const stride = water ? 7 : 14;
  const packed = new Float32Array(width*height*stride);
  let dst = 0;
  for (let j = y; j < y+height; j++) for (let i = x; i < x+width; i++) {
    const k = j*(cells+1)+i;
    packed[dst++] = position.getX(k);
    packed[dst++] = position.getY(k);
    packed[dst++] = position.getZ(k);
    packed[dst++] = normal.getX(k);
    packed[dst++] = normal.getY(k);
    packed[dst++] = normal.getZ(k);
    if (water) { packed[dst++] = aDepth.getX(k); continue; }
    packed[dst++] = aMat.getX(k);
    packed[dst++] = aMat.getY(k);
    packed[dst++] = aMat.getZ(k);
    packed[dst++] = aSurfaceHeight.getX(k);
    packed[dst++] = aExtra.getX(k);
    packed[dst++] = aExtra.getY(k);
    packed[dst++] = aExtra.getZ(k);
    packed[dst++] = aExtra.getW(k);
  }
  return {
    node: { level, ix, iy, childX, childY, size, centerDir, centerPos },
    parent: { cells, x, y, width, center: mesh.position, packed, stride, diagonals: mesh.geometry.ridgeDiagonals },
    options: { noSkirt: p.noSkirt, faceBoundarySkirts: p.faceBoundarySkirts, skirtDrop: p.skirtDrop },
    slopeLo: p.pal?.slopeLo, slopeHi: p.pal?.slopeHi,
    water: water ? { R: p.R, hAmp: p.hAmp } : null,
    shared: water && p.sharesDepth?.(level) !== false,
  };
}

export function prepareVertices(field, request, grid) {
  const { node, parent, options, slopeLo, slopeHi } = request.vertices;
  const { face, u0, v0, u1, v1, cells, frequency } = request;
  Object.assign(node, { face, u0, v0, u1, v1, centerDir: new THREE.Vector3().copy(node.centerDir) });
  const pack = new THREE.InterleavedBuffer(parent.packed, parent.stride);
  const attributes = {
    position: new THREE.InterleavedBufferAttribute(pack, 3, 0),
    normal: new THREE.InterleavedBufferAttribute(pack, 3, 3),
  };
  if (request.depth) attributes.aDepth = new THREE.InterleavedBufferAttribute(pack, 1, 6);
  else Object.assign(attributes, {
    aMat: new THREE.InterleavedBufferAttribute(pack, 3, 6),
    aSurfaceHeight: new THREE.InterleavedBufferAttribute(pack, 1, 9),
    aExtra: new THREE.InterleavedBufferAttribute(pack, 4, 10),
  });
  // Parent samples are already present, so the coarse cutoff is never
  // evaluated here. The exact height field isn't mutated by mesh options.
  // Sea vertices lie on the water sphere, not the terrain field. Only
  // signed depth varies, including dry samples on crossing triangles.
  const body = request.depth
    ? { ...request.vertices.water, ...options, levelIndependentDepth: request.vertices.shared,
      height: () => 0, freqAtLevel: () => frequency, bakeDepth: dir => field.seaLevel - field.height(dir, frequency) }
    : Object.assign(Object.create(field), options,
      { pal: { slopeLo, slopeHi }, freqAtLevel: () => frequency });
  const task = buildVertices(body, node, cells, { ...parent, attributes }, grid);
  let step;
  do step = task.next(); while (!step.done);
  // Match BufferGeometry.computeBoundingSphere on the final Float32
  // positions. Avoid two full vertex walks during main-thread publication.
  const mesh = step.value;
  const points = mesh.relativePositions;
  const center = new THREE.Box3().setFromArray(points).getCenter(_p0);
  let radius2 = 0;
  for (let i = 0; i < points.length; i += 3) {
    radius2 = Math.max(radius2, center.distanceToSquared(_p1.fromArray(points, i)));
  }
  mesh.bounds = [center.x, center.y, center.z, Math.sqrt(radius2)];
  if (cells === 64 && mesh.shadow && mesh.stride === 19) {
    mesh.groundBlocks = groundBlocks(mesh.relativePositions, mesh.shadow.packed, mesh.packed, mesh.diagonals, node.centerPos);
  }
  return mesh;
}
