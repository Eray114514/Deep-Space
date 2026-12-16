// Chunked quadtree LOD on a cube-sphere. Six root faces subdivide toward the
// camera; every chunk at every level samples the planet's height/color
// functions (with a frequency cap matched to its grid spacing), so each level
// is a faithful, coarser view of the exact same world.

import * as THREE from 'three';
import { cubeFaces as FACE_FN } from './terrain-grid.js';
import { blocksGround, TerrainPrefetch } from './terrain-prefetch.js';

export let GRID_CELLS = 24;            // quads per chunk edge
export function setGridCells(n) { GRID_CELLS = n; }   // quality presets
let SPLIT = 4.0;                       // split when dist < size * SPLIT
let MERGE = 5.2;                       // merge when dist > size * MERGE
let PREFETCH = 5.0;                    // BUILD children this early — by the
                                       // time they're wanted on screen the
                                       // morph starts at once, while chunks
                                       // are still small enough not to notice
const MORPH_TIME = 0.7;                // seconds for a LOD transition to relax

// seam instrumentation: every level change that is NOT hidden behind a morph
// gets counted with its apparent size — the seam test asserts these stay
// sub-pixel. (A pop nobody can resolve is not a pop.)
export const lodStats = {
  instantCollapses: 0, worstCollapsePx: 0,
  hardSwaps: 0, worstSwapPx: 0,
};
export function lodStatsReset() {
  lodStats.instantCollapses = 0; lodStats.worstCollapsePx = 0;
  lodStats.hardSwaps = 0; lodStats.worstSwapPx = 0;
}
let PX_PER_RAD = 900;                  // set by main from the real projection
export function setPxPerRad(v) { PX_PER_RAD = v; }

// Project an actual radial displacement, rather than a whole grid cell.
// Near the horizon it moves the outline by its full length. Looking
// straight down it mostly changes depth. Keep a floor for oblique facets.
export function terrainResidualPixels(node, eye, forward, cone, focalPx, d) {
  const dx=node.centerPos.x-eye.x, dy=node.centerPos.y-eye.y, dz=node.centerPos.z-eye.z;
  const distance=d + .75*node.size;
  const z=dx*forward.x+dy*forward.y+dz*forward.z;
  if (z + node.size < distance*cone) return 0;
  const n=node.centerDir;
  const radial=(dx*n.x+dy*n.y+dz*n.z)/distance;
  const silhouette=Math.sqrt(Math.max(.12,1-radial*radial));
  // A tile without children has only its incoming octave. On a return
  // flight the measured outgoing residual survives eviction of all four.
  const peak = node.childPeak ?? .44 * node.parentPeak;
  return peak * silhouette * focalPx / d;
}
export function setTerrainScreenError(error = 1) {
  const value = Math.max(0.65, Math.min(1.5, Number(error) || 1));
  // Even performance keeps the near field at the historical highest detail;
  // the profile only changes how aggressively the middle/far field refines.
  SPLIT = Math.max(4.5, 5 / value);
  MERGE = SPLIT * 1.3;
  PREFETCH = SPLIT * 1.25;
}


// [neighbour face, neighbour edge, edge-coordinate orientation].
// Edge ids are v-, v+, u-, u+. Keeping both sides of each cube-face seam at
// the same displayed level avoids both T-junction cracks and the conspicuous
// whole-face frequency boundary produced by independently refining six trees.
const FACE_EDGE_NEIGHBOUR = [
  [[3, 3, -1], [2, 3, 1], [4, 3, 1], [5, 2, 1]],
  [[3, 2, 1], [2, 2, -1], [5, 3, 1], [4, 2, 1]],
  [[4, 1, 1], [5, 1, -1], [1, 1, -1], [0, 1, 1]],
  [[5, 0, -1], [4, 0, 1], [1, 0, 1], [0, 0, -1]],
  [[3, 1, 1], [2, 0, 1], [1, 3, 1], [0, 2, 1]],
  [[3, 0, -1], [2, 1, -1], [0, 3, 1], [1, 2, 1]],
];

export function crossFaceNeighbourAddress(face, edge, level, ix, iy) {
  const span = 1 << level;
  const along = edge < 2 ? ix : iy;
  const [neighbourFace, neighbourEdge, orientation] = FACE_EDGE_NEIGHBOUR[face][edge];
  const mapped = orientation > 0 ? along : span - 1 - along;
  let neighbourIx, neighbourIy;
  if (neighbourEdge === 0) { neighbourIx = mapped; neighbourIy = 0; }
  else if (neighbourEdge === 1) { neighbourIx = mapped; neighbourIy = span - 1; }
  else if (neighbourEdge === 2) { neighbourIx = 0; neighbourIy = mapped; }
  else { neighbourIx = span - 1; neighbourIy = mapped; }
  return {
    face: neighbourFace,
    edge: neighbourEdge,
    ix: neighbourIx,
    iy: neighbourIy,
  };
}

/**
 * Resolve the cardinal neighbor address (same-face or cross-face) at a given level.
 * Edges are 0=v-, 1=v+, 2=u-, 3=u+.
 */
export function cardinalNeighbourAddress(face, edge, level, ix, iy) {
  const span = 1 << level;
  if (edge === 0) {
    return iy > 0
      ? { face, edge: 1, ix, iy: iy - 1, crossFace: false }
      : { ...crossFaceNeighbourAddress(face, 0, level, ix, iy), crossFace: true };
  }
  if (edge === 1) {
    return iy < span - 1
      ? { face, edge: 0, ix, iy: iy + 1, crossFace: false }
      : { ...crossFaceNeighbourAddress(face, 1, level, ix, iy), crossFace: true };
  }
  if (edge === 2) {
    return ix > 0
      ? { face, edge: 3, ix: ix - 1, iy, crossFace: false }
      : { ...crossFaceNeighbourAddress(face, 2, level, ix, iy), crossFace: true };
  }
  return ix < span - 1
    ? { face, edge: 2, ix: ix + 1, iy, crossFace: false }
    : { ...crossFaceNeighbourAddress(face, 3, level, ix, iy), crossFace: true };
}

const _v = new THREE.Vector3();
const _d1 = new THREE.Vector3();
const _d2 = new THREE.Vector3();
const _t1 = new THREE.Vector3();
const _t2 = new THREE.Vector3();
const _p0 = new THREE.Vector3();
const _p1 = new THREE.Vector3();
const _p2 = new THREE.Vector3();
const _n = new THREE.Vector3();
const _dirV = new THREE.Vector3();
const _cP = new THREE.Vector3();
const _cN = new THREE.Vector3();
const _edgeP0 = new THREE.Vector3();
const _edgeP1 = new THREE.Vector3();
const _edgeN0 = new THREE.Vector3();
const _edgeN1 = new THREE.Vector3();
const _edgeD0 = new THREE.Vector3();
const _edgeD1 = new THREE.Vector3();
const _ex = new THREE.Vector4();
const _camDir = new THREE.Vector3();
const _visibilityProbe = {
  face: 0, level: 0, ix: 0, iy: 0, size: 0, centerDir: new THREE.Vector3(),
};

export function directionToCubeFaceUV(dir) {
  const ax = Math.abs(dir.x), ay = Math.abs(dir.y), az = Math.abs(dir.z);
  if (ax >= ay && ax >= az) {
    const inv = 1 / Math.max(ax, 1e-12);
    return dir.x >= 0
      ? { face: 0, u: -dir.z * inv, v: dir.y * inv }
      : { face: 1, u: dir.z * inv, v: dir.y * inv };
  }
  if (ay >= ax && ay >= az) {
    const inv = 1 / Math.max(ay, 1e-12);
    return dir.y >= 0
      ? { face: 2, u: dir.x * inv, v: -dir.z * inv }
      : { face: 3, u: dir.x * inv, v: dir.z * inv };
  }
  const inv = 1 / Math.max(az, 1e-12);
  return dir.z >= 0
    ? { face: 4, u: dir.x * inv, v: dir.y * inv }
    : { face: 5, u: -dir.x * inv, v: dir.y * inv };
}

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

function sampleNormal(p, dir, maxFreq, eps, outNrm) {
  if (Math.abs(dir.y) < 0.95) _t1.set(-dir.z, 0, dir.x).normalize();
  else _t1.set(1, 0, 0).projectOnPlane(dir).normalize();
  _t2.crossVectors(dir, _t1);
  _d1.copy(dir).addScaledVector(_t1, eps).normalize();
  _p1.copy(_d1).multiplyScalar(p.R + p.height(_d1, maxFreq));
  _d2.copy(dir).addScaledVector(_t1, -eps).normalize();
  _p1.addScaledVector(_d2, -(p.R + p.height(_d2, maxFreq)));
  _d1.copy(dir).addScaledVector(_t2, eps).normalize();
  _p2.copy(_d1).multiplyScalar(p.R + p.height(_d1, maxFreq));
  _d2.copy(dir).addScaledVector(_t2, -eps).normalize();
  _p2.addScaledVector(_d2, -(p.R + p.height(_d2, maxFreq)));
  outNrm.crossVectors(_p1, _p2).normalize();
  if (outNrm.dot(dir) < 0) outNrm.negate();
}

// Adjacent tiles on a cube face have bit-identical boundary directions at
// the same subdivision. Share their height and four tangent samples, never
// interpolate between levels. Doubles preserve the slope before GPU packing.
function boundarySamples(cache, node, n, frequency) {
  const prefix = [node.face, node.level, n, frequency].join('/') + '/';
  const edge = (axis, x, y, end) => {
    const key = prefix + axis + x + '/' + y + '/' + end;
    let data = cache.get(key);
    if (!data) {
      // The next sibling normally arrives within three builds. Keep this
      // small even when many distant planets are resident.
      if (cache.size >= 64) cache.delete(cache.keys().next().value);
      data = new Float64Array((n + 1) * 4).fill(NaN);
      cache.set(key, data);
    }
    return data;
  };
  const { u0, v0, u1, v1 } = node;
  return [edge('u', u0, v0, u1), edge('u', u0, v1, u1), edge('v', u0, v0, v1), edge('v', u1, v0, v1)];
}

// Topology only depends on grid resolution and the ordered skirt edges.
// Builders can interleave while yielding. Publish only a fully built index
// and use whichever equivalent builder reached the cache first.
const gridTopologies = new Map();

export function* gridTopology(N, skirtEdgeIds) {
  const key = N + '/' + skirtEdgeIds.join(',');
  if (gridTopologies.has(key)) return gridTopologies.get(key);
  const gridVerts = (N + 1) * (N + 1);
  const gridIndexCount = N * N * 6;
  const skirtIndexCount = skirtEdgeIds.length * N * 12;
  const indices = new Uint16Array(gridIndexCount + skirtIndexCount);
  let indexCursor = 0;
  // all six FACE_FN have du×dv pointing outward, so CCW (front) is (a,b,c)
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const a = j * (N + 1) + i, b = a + 1, c = a + (N + 1), d = c + 1;
      indices[indexCursor++] = a; indices[indexCursor++] = b;
      indices[indexCursor++] = c; indices[indexCursor++] = b;
      indices[indexCursor++] = d; indices[indexCursor++] = c;
    }
    yield;
  }
  // skirt quads (both windings; backface culling drops the wrong one)
  const skirtEdge = (offset, count, gridIdx) => {
    for (let s = 0; s < count - 1; s++) {
      const g0 = gridIdx(s), g1 = gridIdx(s + 1);
      const s0 = gridVerts + offset + s, s1 = gridVerts + offset + s + 1;
      indices[indexCursor++] = g0; indices[indexCursor++] = g1;
      indices[indexCursor++] = s0; indices[indexCursor++] = s0;
      indices[indexCursor++] = g1; indices[indexCursor++] = s1;
      indices[indexCursor++] = g0; indices[indexCursor++] = s0;
      indices[indexCursor++] = g1; indices[indexCursor++] = g1;
      indices[indexCursor++] = s0; indices[indexCursor++] = s1;
    }
  };
  for (let edgeOffset = 0; edgeOffset < skirtEdgeIds.length; edgeOffset++) {
    const edgeId = skirtEdgeIds[edgeOffset];
    const offset = edgeOffset * (N + 1);
    if (edgeId === 0) skirtEdge(offset, N + 1, (s) => s);
    else if (edgeId === 1) skirtEdge(offset, N + 1, (s) => N * (N + 1) + s);
    else if (edgeId === 2) skirtEdge(offset, N + 1, (s) => s * (N + 1));
    else skirtEdge(offset, N + 1, (s) => s * (N + 1) + N);
  }
  if (!gridTopologies.has(key)) gridTopologies.set(key, new THREE.BufferAttribute(indices, 1));
  return gridTopologies.get(key);
}

function* setInterleavedAttributes(geometry, count, definitions) {
  const active = definitions.filter((definition) => definition.array);
  const stride = active.reduce((sum, definition) => sum + definition.itemSize, 0);
  const packed = new Float32Array(count * stride);
  for (let vertex = 0; vertex < count; vertex++) {
    let targetOffset = vertex * stride;
    for (const definition of active) {
      const sourceOffset = vertex * definition.itemSize;
      for (let component = 0; component < definition.itemSize; component++) {
        packed[targetOffset++] = definition.array[sourceOffset + component];
      }
    }
    if ((vertex & 127) === 127) yield;
  }
  const interleaved = new THREE.InterleavedBuffer(packed, stride);
  let attributeOffset = 0;
  for (const definition of active) {
    geometry.setAttribute(definition.name, new THREE.InterleavedBufferAttribute(
      interleaved, definition.itemSize, attributeOffset, false,
    ));
    attributeOffset += definition.itemSize;
  }
}

// ---- global build scheduler -------------------------------------------------
const buildQueue = [];
const prefetch = new TerrainPrefetch();
let activeBuildJob = null;
let preferredBuildParent = null;

export function pendingChunks(lod = null) {
  // Gas giants and artificial sites expose a count-only LOD.
  return lod ? (lod.pendingBuilds ?? 0) : buildQueue.length;
}

// A suspended generator still owns its queue slot. Another LOD traversal
// must not enqueue it a second time. Remove evicted work immediately so
// neither a stale priority nor an iterator can retain a departed system.
function enqueueBuild(node) {
  if (node.queueIndex >= 0 || node.dead || node.mesh) return;
  node.queueIndex = buildQueue.length;
  buildQueue.push(node);
  node.lod.pendingBuilds++;
}

function releaseBuild(node) {
  prefetch.cancel(node);
  if (preferredBuildParent === node) preferredBuildParent = null;
  if (activeBuildJob?.node === node) activeBuildJob = null;
  const i = node.queueIndex;
  if (!(i >= 0)) return;
  const tail = buildQueue.pop();
  if (tail !== node) {
    buildQueue[i] = tail;
    tail.queueIndex = i;
  }
  node.queueIndex = -1;
  node.lod.pendingBuilds--;
  if (!buildQueue.length) prefetch.idle();
}

// budget is in MILLISECONDS: build as many chunks as fit, so refinement
// speed tracks the hardware instead of starving on big worlds
export function flushChunkQueue(budgetMs = 7) {
  if(budgetMs<=0)return 0;
  if (buildQueue.length === 0 && !activeBuildJob) return 0;
  const t0 = performance.now();
  const deadline = t0 + budgetMs;
  let dispatched = false;
  let built = 0;
  while (buildQueue.length) {
    // A full sort of 1–2k moving priorities every frame cost more than the
    // one or two chunks we normally build. Select only the best entry needed
    // this frame; focused terrain wins over background worlds.
    if (!activeBuildJob) {
      let bestIndex = -1;
      let bestPriority = Infinity;
      for (let i = 0; i < buildQueue.length; i++) {
        const e = buildQueue[i];
        const focusK = e.lod.focused ? 0.18 : 1.0;
        const focusBonus = e.lod.focused && !e.lod.startupPriority ? -2000 : 0;
        // During the covered startup pass complete the whole coarse shell
        // before drilling into a few central patches. The old depth-first-ish
        // ordering left half the globe coarse while isolated areas sharpened.
        const startupLevel = e.lod.startupPriority ? e.level * 1000 : 0;
        const explicitPriority = Number.isFinite(e.lod.buildPriority)
          ? e.lod.buildPriority : 0;
        // At ground level several coarse cube-sphere nodes have overlapping
        // bounding circles, so distance/size alone clamps all of them to the
        // same priority. Bias the focused body's queue toward the camera ray:
        // the complete four-child activation barrier still preserves seamless
        // ownership, while the useful centre ladder no longer waits for an
        // unrelated breadth-first sweep around the entire horizon.
        const camLength = e.lod.camLocal.length();
        const focusAngle = e.lod.focused && camLength > 1
          ? Math.acos(THREE.MathUtils.clamp(
            e.lod.camLocal.dot(e.centerDir) / camLength, -1, 1,
          )) * 100
          : 0;
        // Children only become displayable as a complete set of four. Once
        // one wins the spatial priority race, finish its three siblings before
        // sampling another activation set; otherwise the queue can contain
        // dozens of isolated, unusable children while the centre stays coarse.
        let prio;
        if (blocksGround(e)) {
          // Chunks on the active critical path blocking the camera's ground
          // column preempt distant horizon chunks and water shells. Build
          // coarser blockers first so 2:1 balance and cross-face barriers
          // unlock cleanly instead of starving behind deeper unrelated nodes.
          const siblingBoost = e.parent === preferredBuildParent ? -400 : 0;
          prio = -1e6 + e.level * 1000 + siblingBoost + focusAngle;
        } else {
          const activationSetPriority = e.parent === preferredBuildParent
            ? -1e5 : 0;
          prio = activationSetPriority + focusBonus + explicitPriority + startupLevel
            + focusAngle + (e.lod.nodeDistance(e) / e.size) * focusK;
        }
        if (prio < bestPriority) {
          bestPriority = prio;
          bestIndex = i;
        }
      }
      if (bestIndex < 0) break;
      const node = buildQueue[bestIndex];
      activeBuildJob = node.lod.createBuildJob(node);
    }

    const job = activeBuildJob;
    if (!dispatched) {
      prefetch.pump(buildQueue, job.node);
      dispatched = true;
    }
    if (job.node.lod.stepBuildJob(job, deadline)) {
      preferredBuildParent = job.node.parent;
      job.node.lod.finishBuildJob(job);
      releaseBuild(job.node);
      built++;
    }
    // A partial chunk consumed this frame's budget. Keeping it active avoids
    // throwing away sampled vertices, while the next frame resumes exactly
    // where this one stopped.
    if (activeBuildJob || performance.now() >= deadline) break;
  }
  return built;
}

function makeNode(lod, face, level, ix, iy) {
  const span = 2 / (1 << level);
  const u0 = -1 + ix * span, v0 = -1 + iy * span;
  const node = {
    lod, face, level, ix, iy,
    u0, v0, u1: u0 + span, v1: v0 + span,
    size: (Math.PI / 2) * lod.planet.R / (1 << level),
    centerDir: new THREE.Vector3(),
    centerPos: new THREE.Vector3(),
    parent: null, childX: 0, childY: 0, parentPeak: 0, childPeak: null,
    children: null, mesh: null, queueIndex: -1, dead: false,
    // geomorph state: 1 = parent's shape, 0 = own full detail
    // born settled at the parent's shape; the split path explicitly starts
    // the 1→0 relax when (and only when) the node is actually displayed —
    // prefetched-but-undisplayed children must not read as pending morphs
    morph: 1, morphTo: 1, splitActive: false, mergePending: false,
  };
  FACE_FN[face]((u0 + node.u1) / 2, (v0 + node.v1) / 2, node.centerDir);
  node.centerDir.normalize();
  const centerFreq = lod.planet.freqAtLevel ? lod.planet.freqAtLevel(level) : 24;
  node.centerPos.copy(node.centerDir)
    .multiplyScalar(lod.planet.R + lod.planet.height(node.centerDir, centerFreq));
  return node;
}

// Streamed tiles have immutable translation-only local matrices. Avoid a
// full matrix multiply per tile, and defer inactive parents / prefetched
// children until visible. Always read the current planet transform on reveal.
class TerrainTile extends THREE.Mesh {
  updateMatrixWorld(force) {
    if (!this.visible) return;
    if (!this.parent || this.matrixAutoUpdate || !this.matrixWorldAutoUpdate) {
      return super.updateMatrixWorld(force);
    }
    const e = this.matrixWorld.copy(this.parent.matrixWorld).elements;
    const t = this.matrix.elements;
    const x = t[12], y = t[13], z = t[14];
    e[12] += e[0] * x + e[4] * y + e[8] * z;
    e[13] += e[1] * x + e[5] * y + e[9] * z;
    e[14] += e[2] * x + e[6] * y + e[10] * z;
    this.matrixWorldNeedsUpdate = false;
    for (const child of this.children) child.updateMatrixWorld(true);
  }
}

export class ChunkedLOD {
  constructor(planet) {
    this.planet = planet;
    this.buildPriority = Number.isFinite(planet.buildPriority)
      ? planet.buildPriority : 0;
    this.maxCellPixels = Number.isFinite(planet.maxCellPixels)
      ? Math.max(1.25, planet.maxCellPixels) : 3.25;
    this.visible = true;
    this.edgesDirty = true;
    this.levelCells = [];
    this.levelScales = [];
    this.camLocal = new THREE.Vector3(1e9, 0, 0);
    this.viewForward = new THREE.Vector3();
    this.focalPx = 0;
    this.opticalZoom = 0;
    this.reliefSplits = 0;
    this.horizonEye = new THREE.Vector3();
    this.horizonCos = [];
    this.roots = [];
    this._frame = 0;
    this._camCell = null;
    this.groundLodDeficit = 0;
    this.pendingBuilds = 0;
    this.sampleHits = 0;
    this.boundaries = new Map();
    for (let f = 0; f < 6; f++) {
      const root = makeNode(this, f, 0, 0, 0);
      if (planet.deferRoots) {
        enqueueBuild(root);
      } else {
        this.buildNodeMesh(root);         // synchronous: planet visible immediately
      }
      this.roots.push(root);
    }
  }

  nodeDistance(node) {
    return Math.max(node.centerPos.distanceTo(this.camLocal) - node.size * 0.75, 1);
  }

  beyondHorizon(node) {
    // Only during the synchronous tree walk: tools and external callers
    // can move camLocal without running update(). All addresses of a level
    // have exactly the same angular allowance, even across cube faces.
    const walking = this._deferMorphUpload;
    if (walking && this.horizonCos[node.level] !== undefined) {
      return this.horizonEye.dot(node.centerDir) < this.horizonCos[node.level];
    }
    const p = this.planet;
    const liveCamR = this.camLocal.length();
    const camR = this._orbitCapped && this.startupPriority
      && node.level < (this.planet.orbitLevelCap ?? 0)
      && this.planet.orbitPrewarmRadiusRatio
      ? Math.max(liveCamR, p.R * this.planet.orbitPrewarmRadiusRatio)
      : liveCamR;
    const R0 = Math.min(p.R * 0.992, Math.max(p.R * 0.94, p.R - Math.max((p.hAmp || 0) * 1.6, 14000)));
    if (camR <= R0 + 1) return false;
    const horizon = Math.acos(Math.min(1, R0 / camR))
      + Math.sqrt(2 * Math.max(p.hAmp, 1) / R0)
      + (node.size / p.R) * (node.level <= 3 ? 1.4 : 0.9) + 0.08;
    const threshold = horizon < Math.PI ? Math.cos(horizon) : -Infinity;
    if (walking) this.horizonCos[node.level] = threshold;
    const direction = walking ? this.horizonEye : _camDir.copy(this.camLocal).normalize();
    return direction.dot(node.centerDir) < threshold;
  }

  update(camLocal, dt = 0.016) {
    this.reliefSplits = 0;
    this.camLocal.copy(camLocal);
    this._dt = dt;
    this._frame++;
    const camR = camLocal.length();
    let localSurfaceR = this.planet.R;
    if (camR > 1 && camR < this.planet.R * 1.15 && this.planet.height) {
      _camDir.copy(camLocal).multiplyScalar(1 / camR);
      const localH = this.planet.height(_camDir, this.planet.fullMaxFreq || 1e9);
      if (Number.isFinite(localH)) localSurfaceR = this.planet.R + localH;
    }
    if (Number.isFinite(this.planet.seaRadius) && this.planet.seaRadius > 0) {
      localSurfaceR = Math.max(localSurfaceR, this.planet.seaRadius);
    }
    const clearance = Math.max(0, camR - localSurfaceR);
    this._cameraClearance = clearance;
    this._camCell = camR > 1
      ? directionToCubeFaceUV(_camDir.copy(camLocal).multiplyScalar(1 / camR))
      : null;
    const radiusRatio = 1 + clearance / Math.max(this.planet.R, 1);
    // A 64×64 terrain chunk already resolves sub-pixel geometry at orbit.
    // Refining beyond the authored orbit cap only rebuilt imperceptible
    // frequencies while the player watched the whole globe change shape.
    // Hysteresis prevents cap churn at the atmosphere/space boundary.
    // Keep the bounded approach ladder active until the camera is genuinely
    // close to the surface. Releasing the cap at 72 km on the 900 km homeworld
    // made the quadtree request every near-ground level at once, so descent
    // spent minutes refining square patches and produced the reported long
    // frames. The final ~18 km still receives the unrestricted ground ladder.
    if (this._orbitCapped == null) this._orbitCapped = radiusRatio > 1.022;
    else if (this._orbitCapped && radiusRatio < 1.018) this._orbitCapped = false;
    else if (!this._orbitCapped && radiusRatio > 1.026) this._orbitCapped = true;
    this.approachLevel = -1;
    if (this._orbitCapped && Number.isFinite(this.planet.orbitLevelCap)) {
      // "Orbit" spans a full-disk view and a planet-filling 120 km approach;
      // one fixed cap cannot serve both. The old level-4 cap left ~2.7 km
      // triangles on the 900 km homeworld until only 72 km above terrain,
      // exactly the broad polygonal facets visible in orbital descent. Add
      // detail continuously through the approach while retaining the cheap
      // full-disk cap at long range.
      let approachLevels = 0;
      const thresholds = this.planet.orbitApproachLevelThresholds
        || [1.20, 1.08, 1.03];
      for (const threshold of thresholds) {
        if (radiusRatio < threshold) approachLevels++;
      }
      this._levelCap = Math.min(this.planet.maxLevel,
        this.planet.orbitLevelCap + approachLevels);
      // Allow one more level on a descending approach, in a growing
      // patch below the camera. Do not warm the whole hemisphere or
      // increase the startup shell. The ordinary split tests still apply.
      if (this.focused && !this.startupPriority && this.planet.pal &&
          this._levelCap < this.planet.maxLevel && approachLevels < thresholds.length) {
        const threshold = thresholds[approachLevels];
        const previous = approachLevels ? thresholds[approachLevels - 1] : 1.70;
        const lead = (previous - threshold) * 0.85;
        if (radiusRatio < threshold + lead) {
          this.approachLevel = this._levelCap;
          this._levelCap++;
          this.approachProgress = 1 - (radiusRatio - threshold) / lead;
        }
      }
    } else {
      this._levelCap = this.planet.maxLevel;
    }
    // a planet that fills the screen must never show a polygonal limb:
    // force a minimum subdivision depth from its apparent size
    const d = Math.max(clearance, 1);
    const ang = this.planet.R / d;
    // The disk-rounding floor is an orbital rule. At walking altitude R / d
    // tends to infinity even though only a narrow horizon wedge is visible;
    // forcing that whole wedge through level three made the useful centre
    // patch wait behind roughly a hundred unrelated chunks. Natural
    // screen-space error already refines the ground and horizon here, so let
    // it drive the surface ladder while retaining the authored full-disk
    // floor throughout orbit and approach.
    const baseForceLevel = this._orbitCapped
      ? (ang > 1.2 ? 3 : ang > 0.45 ? 2 : ang > 0.15 ? 1 : 0)
      : 0;
    if (this.planet.lodLevelForCanonical) {
      this._forceLevel = Math.min(this._levelCap,
        this.planet.lodLevelForCanonical(baseForceLevel));
    } else {
      const detailOffset = Math.max(0, Math.round(Math.log2(1 / (this.planet.lodDistanceScale || 1))));
      this._forceLevel = Math.min(this._levelCap,
        Math.max(0, baseForceLevel - detailOffset));
    }
    this.horizonEye.copy(camLocal).normalize();
    this.horizonCos.length = 0;
    this.levelCells.length = this.levelScales.length = 0;
    this._deferMorphUpload = true;
    try {
      for (const root of this.roots) this.process(root);
    } finally {
      this._deferMorphUpload = false;
    }
    if (!this.visible) {
      this.groundLodDeficit = 0;
      for (const root of this.roots) this.hideSubtree(root);
    } else {
      // Camera motion alone cannot change a shared edge. Reconcile all
      // neighbours on the same tick as any visibility, split or morph change.
      if (!this.planet.noMorph && this.edgesDirty) {
        this.syncVisibleEdgeMorphs();
        this.edgesDirty = false;
      }
      this.updateGroundUrgency(clearance - (this.descentLead || 0));
    }
  }

  beyondHorizonForAddress(face, level, ix, iy) {
    const span = 2 / (1 << level);
    const u = -1 + (ix + 0.5) * span;
    const v = -1 + (iy + 0.5) * span;
    _visibilityProbe.face = face;
    _visibilityProbe.level = level;
    _visibilityProbe.ix = ix;
    _visibilityProbe.iy = iy;
    _visibilityProbe.size = (Math.PI / 2) * this.planet.R / (1 << level);
    FACE_FN[face](u, v, _visibilityProbe.centerDir).normalize();
    return this.beyondHorizon(_visibilityProbe);
  }

  /**
   * Mark every queued chunk on the exact dependency DAG blocking the camera's
   * ground column so flushChunkQueue refines the terrain underfoot before
   * building distant horizon chunks or ocean shells.
   */
  updateGroundUrgency(clearance) {
    this.groundLodDeficit = 0;
    if (!this.focused || this.startupPriority || this.planet.bakeDepth || !this._camCell) return;
    let groundNode = this.roots[this._camCell.face];
    if (!groundNode) return;
    while (groundNode.splitActive && groundNode.children) {
      const midU = (groundNode.u0 + groundNode.u1) * 0.5;
      const midV = (groundNode.v0 + groundNode.v1) * 0.5;
      const cx = this._camCell.u >= midU ? 1 : 0;
      const cy = this._camCell.v >= midV ? 1 : 0;
      groundNode = groundNode.children[cy * 2 + cx];
    }
    let targetLevel = groundNode.level;
    while (targetLevel < this._levelCap) {
      const sizeL = (Math.PI / 2) * this.planet.R / (1 << targetLevel);
      const scaleL = this.planet.lodDistanceScaleAtLevel
        ? this.planet.lodDistanceScaleAtLevel(targetLevel)
        : this.planet.lodDistanceScale || 1;
      if (clearance < sizeL * Math.max(1.25, SPLIT * scaleL)) {
        targetLevel++;
      } else {
        break;
      }
    }
    if (!groundNode.mesh || groundNode.level < targetLevel) {
      this.groundLodDeficit = Math.max(1, targetLevel - groundNode.level);
      this.markBlockingDeps(groundNode);
      return;
    }
    if (clearance < 500 && groundNode.level >= 3) {
      const nearRadius = Math.max(clearance * 2.5, 140);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          let addr;
          if (dx === 0) addr = cardinalNeighbourAddress(groundNode.face, dy < 0 ? 0 : 1, groundNode.level, groundNode.ix, groundNode.iy);
          else if (dy === 0) addr = cardinalNeighbourAddress(groundNode.face, dx < 0 ? 2 : 3, groundNode.level, groundNode.ix, groundNode.iy);
          else addr = this.diagonalNeighbourAddress(groundNode.face, groundNode.level, groundNode.ix, groundNode.iy, dx, dy);
          if (!addr) continue;
          const nb = this.findVisibleCovering(addr.face, groundNode.level, addr.ix, addr.iy);
          if (!nb || this.beyondHorizon(nb)) continue;
          const nbScale = this.planet.lodDistanceScaleAtLevel
            ? this.planet.lodDistanceScaleAtLevel(nb.level)
            : this.planet.lodDistanceScale || 1;
          const nbSplitLimit = nb.size * SPLIT * nbScale * 0.9;
          if ((!nb.mesh || nb.level < targetLevel)
            && this.nodeDistance(nb) < Math.min(nearRadius, nbSplitLimit)) {
            this.groundLodDeficit = Math.max(this.groundLodDeficit, Math.max(1, targetLevel - nb.level));
            this.markBlockingDeps(nb);
          }
        }
      }
    }
  }

  findVisibleCovering(face, level, ix, iy) {
    let node = this.roots[face];
    if (!node) return null;
    for (let depth = 1; depth <= level; depth++) {
      if (!node.splitActive || !node.children) return node;
      const bit = level - depth;
      const cx = (ix >> bit) & 1;
      const cy = (iy >> bit) & 1;
      node = node.children[cy * 2 + cx];
    }
    return node;
  }

  /**
   * Exact radial distance from planet center along unit `dir` to the currently
   * displayed quadtree triangle (including per-vertex `aLodMorph` displacement).
   * Returns `null` when no visible terrain chunk covers `dir`.
   */
  renderedRadiusAt(dir, sample = null) {
    if (!this.roots?.length) return null;
    const { face, u, v } = directionToCubeFaceUV(dir);
    let node = this.roots[face];
    if (!node) return null;
    while (node.splitActive && node.children) {
      const midU = (node.u0 + node.u1) * 0.5;
      const midV = (node.v0 + node.v1) * 0.5;
      const cx = u >= midU ? 1 : 0;
      const cy = v >= midV ? 1 : 0;
      node = node.children[cy * 2 + cx];
    }
    while (node && (!node.mesh || !node.mesh.visible)) node = node.parent;
    if (!node?.mesh?.geometry || !node.gridCells) return null;
    const geo = node.mesh.geometry;
    const pos = geo.getAttribute('position');
    if (!pos) return null;
    const dPos = geo.getAttribute('aPositionDelta');
    const morph = geo.getAttribute('aLodMorph');
    const N = node.gridCells;
    if (sample) {
      sample.cellSize = node.size / N;
      // Optional, caller-owned cache for a fixed point on the soil grid.
      if (sample.track) {
        sample.node = node;
        sample.geometryId = geo.id;
        sample.version = morph?.version;
      }
    }
    const gx = THREE.MathUtils.clamp(((u - node.u0) / (node.u1 - node.u0)) * N, 0, N);
    const gy = THREE.MathUtils.clamp(((v - node.v0) / (node.v1 - node.v0)) * N, 0, N);
    const x0 = Math.min(N - 1, Math.floor(gx));
    const y0 = Math.min(N - 1, Math.floor(gy));
    const tx = gx - x0;
    const ty = gy - y0;
    const a = y0 * (N + 1) + x0;
    const b = a + 1;
    const c = a + N + 1;
    const d = c + 1;
    let i0, i1, i2, w0, w1, w2;
    if (tx + ty <= 1) {
      i0 = a; i1 = b; i2 = c;
      w0 = 1 - tx - ty; w1 = tx; w2 = ty;
    } else {
      i0 = b; i1 = d; i2 = c;
      w0 = 1 - ty; w1 = tx + ty - 1; w2 = 1 - tx;
    }
    const m0 = morph ? morph.getX(i0) : 0;
    const m1 = morph ? morph.getX(i1) : 0;
    const m2 = morph ? morph.getX(i2) : 0;
    const r0x = pos.getX(i0) + (dPos ? dPos.getX(i0) * m0 : 0);
    const r0y = pos.getY(i0) + (dPos ? dPos.getY(i0) * m0 : 0);
    const r0z = pos.getZ(i0) + (dPos ? dPos.getZ(i0) * m0 : 0);
    const r1x = pos.getX(i1) + (dPos ? dPos.getX(i1) * m1 : 0);
    const r1y = pos.getY(i1) + (dPos ? dPos.getY(i1) * m1 : 0);
    const r1z = pos.getZ(i1) + (dPos ? dPos.getZ(i1) * m1 : 0);
    const r2x = pos.getX(i2) + (dPos ? dPos.getX(i2) * m2 : 0);
    const r2y = pos.getY(i2) + (dPos ? dPos.getY(i2) * m2 : 0);
    const r2z = pos.getZ(i2) + (dPos ? dPos.getZ(i2) * m2 : 0);
    const e1x = r1x - r0x, e1y = r1y - r0y, e1z = r1z - r0z;
    const e2x = r2x - r0x, e2y = r2y - r0y, e2z = r2z - r0z;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const denom = dir.x * nx + dir.y * ny + dir.z * nz;
    if (sample?.normal) sample.normal.set(nx, ny, nz).normalize().multiplyScalar(denom < 0 ? -1 : 1);
    const cxPos = node.mesh.position.x;
    const cyPos = node.mesh.position.y;
    const czPos = node.mesh.position.z;
    if (Math.abs(denom) > 1e-9) {
      const num = (cxPos + r0x) * nx + (cyPos + r0y) * ny + (czPos + r0z) * nz;
      const t = num / denom;
      if (Number.isFinite(t) && t > 0) return t;
    }
    const px = cxPos + r0x * w0 + r1x * w1 + r2x * w2;
    const py = cyPos + r0y * w0 + r1y * w1 + r2y * w2;
    const pz = czPos + r0z * w0 + r1z * w1 + r2z * w2;
    return Math.hypot(px, py, pz);
  }

  markBlockingDeps(node) {
    if (!node || node._urgentVisit === this._frame) return;
    node._urgentVisit = this._frame;
    if (!node.mesh) node.urgentFrame = this._frame;
    if (node.level >= this._levelCap) return;
    if (node.children) {
      for (const c of node.children) {
        if (!c.mesh) c.urgentFrame = this._frame;
      }
    }
    for (const edge of this.boundaryEdges(node)) {
      const addr = this.neighbourAddress(node, edge);
      const peer = this.findNode(addr.face, node.level, addr.ix, addr.iy, false);
      if (!peer || this.beyondHorizon(peer)) continue;
      for (let owner = peer; owner; owner = owner.parent) {
        if (!owner.mesh) owner.urgentFrame = this._frame;
      }
      if (peer.children) {
        for (const c of peer.children) {
          if (!c.mesh) c.urgentFrame = this._frame;
        }
      }
      if (!peer.splitActive) this.markBlockingDeps(peer);
    }
    if (node.level >= 1) {
      const parentIx = node.ix >> 1;
      const parentIy = node.iy >> 1;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          let addr;
          if (dx === 0) addr = cardinalNeighbourAddress(node.face, dy < 0 ? 0 : 1, node.level, node.ix, node.iy);
          else if (dy === 0) addr = cardinalNeighbourAddress(node.face, dx < 0 ? 2 : 3, node.level, node.ix, node.iy);
          else addr = this.diagonalNeighbourAddress(node.face, node.level, node.ix, node.iy, dx, dy);
          if (!addr) continue;
          const pIx = addr.ix >> 1;
          const pIy = addr.iy >> 1;
          if (addr.face === node.face && pIx === parentIx && pIy === parentIy) continue;
          const peerParent = this.findNode(addr.face, node.level - 1, pIx, pIy, false);
          if (!peerParent || this.beyondHorizon(peerParent)) continue;
          for (let owner = peerParent; owner; owner = owner.parent) {
            if (!owner.mesh) owner.urgentFrame = this._frame;
          }
          if (!peerParent.splitActive) this.markBlockingDeps(peerParent);
        }
      }
    }
  }

  setVisible(visible) {
    this.visible = visible;
    if (!visible) {
      for (const root of this.roots) this.hideSubtree(root);
    }
  }

  setMorph(node, v, deferAttribute = false) {
    this.edgesDirty = true;
    node.morph = v;
    if (node.mesh) {
      node.mesh.userData.lodMorph = v;
      if (!deferAttribute) {
        node._appliedMorph = null;
        const attribute = node.mesh.geometry?.getAttribute('aLodMorph');
        if (attribute) {
          attribute.array.fill(v);
          attribute.needsUpdate = true;
        }
      }
    }
  }

  advanceMorph(node) {
    if (node.morph === node.morphTo) return;
    // small on screen → faster morph: the transition is equally invisible
    // but chunks free sooner when departing a planet
    const step = (this._dt / MORPH_TIME) * (node.pxBoost || 1);
    const m = node.morph < node.morphTo
      ? Math.min(node.morphTo, node.morph + step)
      : Math.max(node.morphTo, node.morph - step);
    this.setMorph(node, m, !!this._deferMorphUpload);
  }

  process(node) {
    node.processedFrame = this._frame;
    const d = this.nodeDistance(node);
    const px = (node.size / Math.max(d, 1)) * PX_PER_RAD;   // apparent size
    const nodeGridCells = this.levelCells[node.level] ??= this.planet.gridCellsAtLevel
      ? this.planet.gridCellsAtLevel(node.level)
      : this.planet.gridCells || GRID_CELLS;
    const cellPx = px / Math.max(1, nodeGridCells);
    node.pxBoost = Math.min(12, Math.max(1, 24 / Math.max(px, 0.01)));
    const beyond = this.beyondHorizon(node);
    const distanceScale = this.levelScales[node.level] ??= this.planet.lodDistanceScaleAtLevel
      ? this.planet.lodDistanceScaleAtLevel(node.level)
      : this.planet.lodDistanceScale || 1;
    const splitDistance = SPLIT * distanceScale;
    const mergeDistance = MERGE * distanceScale;
    const prefetchDistance = PREFETCH * distanceScale;
    // Distance-to-centre alone leaves huge off-axis parent triangles visible:
    // their centre can be far from the camera even while one corner covers
    // dozens of pixels. The projected cell footprint is the actual rendering
    // error, so it independently requests refinement anywhere in the view.
    const cameraAltitude = Number.isFinite(this._cameraClearance)
      ? this._cameraClearance
      : Math.max(0, this.camLocal.length() - this.planet.R);
    // This guard targets the orbital/approach failure. Near the surface the
    // centre-distance ladder already reaches its authored maximum; applying a
    // full-horizon pixel rule there would refine thousands of behind-camera
    // cells that cannot appear in a 62-degree chase view.
    const screenInfluence = THREE.MathUtils.smoothstep(cameraAltitude, 5000, 15000);
    const screenCellPx = cellPx * screenInfluence;
    // Stay inside the existing retention band in wide shots on every
    // profile. Only optical zoom can request a whole extra level.
    const reach = node.size * splitDistance * (1.14 + this.opticalZoom * .76);
    const residual = this.focalPx && this.focused && !this.startupPriority &&
      node.level >= 5 && node.level <= 11 && !beyond && d < reach * 1.13 && d >= node.size * splitDistance
      ? terrainResidualPixels(node, this.camLocal, this.viewForward, this.viewCone, this.focalPx, d) : 0;
    const refineRelief = residual > 1.3 && d < reach;
    const screenWantSplit = (node.level <= 10 && screenCellPx > this.maxCellPixels) || refineRelief;
    const screenRetainSplit = (node.level <= 10 && screenCellPx > this.maxCellPixels * 0.75)
      || residual > .88;
    const containsCam = this._camCell !== null && node.face === this._camCell.face
      && this._camCell.u >= node.u0 && this._camCell.u <= node.u1
      && this._camCell.v >= node.v0 && this._camCell.v <= node.v1;
    const groundWantSplit = containsCam && cameraAltitude - (this.descentLead || 0) < node.size * 1.25;
    // At the outer edge only advance tiles crossing the sea or spanning
    // a large relief. Let inland plains follow, with a retention margin
    // for turns. Cross-face and balance dependencies bypass this gate.
    const approach = node.level === this.approachLevel;
    const lead = approach ? this.approachProgress * (node.landmark ? 1 : 0.56) : 0;
    const outsideLead = approach && node.centerDir.distanceToSquared(this.horizonEye)
      > ((lead + (node.splitActive ? 0.065 : 0)) * node.size * 3.2 / this.planet.R) ** 2;
    const naturalWantSplit = !outsideLead && node.level < this._levelCap
      && (d < node.size * splitDistance || screenWantSplit
        || node.level < this._forceLevel || groundWantSplit)
      && !beyond;
    const forcedAcrossFace = node.forceSplitUntil >= this._frame && !beyond;
    const wantSplit = naturalWantSplit || forcedAcrossFace;
    if (naturalWantSplit && refineRelief && screenCellPx <= this.maxCellPixels) this.reliefSplits++;
    const wantMerge = node.level >= this._levelCap || beyond
      || (!forcedAcrossFace && (outsideLead || (!groundWantSplit && d > node.size * mergeDistance && !screenRetainSplit)));
    const keepSplit = wantSplit || (node.splitActive && !wantMerge);

    if (!node.mesh) {
      enqueueBuild(node);
      return;
    }
    if (!node.children && !beyond && node.level < this._levelCap && (!outsideLead || forcedAcrossFace)) {
      // prefetch exists to feed morphs; water (noMorph) swaps sub-pixel and
      // creates at the display threshold like before
      // Focused terrain gets a modest lead for fast descents. Going much
      // farther than this refines the whole visible cap and destroys frame
      // time before the extra geometry is actually resolvable.
      const reach = (this.planet.noMorph ? SPLIT : (this.focused ? 5.8 : PREFETCH)) * distanceScale;
      if (d < node.size * reach || screenWantSplit
        || node.level < this._forceLevel || forcedAcrossFace || groundWantSplit) {
        this.createChildren(node);
      }
    }

    // A cube face is not a parent/child boundary, so normal geomorph ownership
    // cannot protect it by itself. Keep both cross-face peers synchronized
    // throughout the split/hysteresis band, and maintain 2:1 balance across
    // same-face neighbours while children are active or relaxing to merge.
    if (keepSplit && node.level < this._levelCap) {
      this.synchronizeFaceBoundarySplit(node);
    }
    if ((keepSplit || node.splitActive) && node.level < this._levelCap) {
      this.synchronizeBalancePeers(node);
    }

    if (node.children) {
      let ready = true;
      for (const c of node.children) if (!c.mesh) { ready = false; break; }

      // The DISPLAYED level owns the hysteresis: once children are on screen
      // (splitActive) they stay on screen until a true merge — swapping
      // levels anywhere inside the SPLIT..MERGE band is an instant pop.
      // Cross-face and 2:1 balance readiness are activation barriers, not
      // conditions for retaining children that are already displayed.
      const boundaryReady = node.splitActive || !wantSplit
        || (this.faceBoundaryPeersReady(node) && this.balancePeersReady(node));
      if (ready && boundaryReady && keepSplit) {
        if (node.mergePending) {            // re-approached mid-merge: refine again
          node.mergePending = false;
          for (const c of node.children) c.morphTo = 0;
        }
        if (!node.splitActive) {
          node.splitActive = true;
          // children appear in the parent's exact shape, then relax into detail
          for (const c of node.children) {
            this.setMorph(c, 1, !!this._deferMorphUpload);
            c.morphTo = 0;
          }
        }
        this.setMeshVisible(node, false);
        for (const c of node.children) this.process(c);
        return;
      }

      if (node.splitActive && wantMerge && node.mesh) {
        // truly sub-pixel: swap at once — nobody can resolve it, and departing
        // a planet must free its thousands of chunks quickly
        if (px < 4) {
          for (const c of node.children) {
            if (c.mesh && c.mesh.visible) {
              lodStats.instantCollapses++;
              lodStats.worstCollapsePx = Math.max(lodStats.worstCollapsePx, px);
              break;
            }
          }
          this.disposeChildren(node);
        } else {
          const leavesOnly = node.children.every((c) => !c.children);
          if (leavesOnly) {
            // animate children back into the parent's shape, then swap — no pop
            if (!node.mergePending) {
              node.mergePending = true;
              for (const c of node.children) c.morphTo = 1;
            }
            const done = node.children.every((c) => !c.mesh || c.morph >= 0.999);
            if (done) {
              this.disposeChildren(node);
            } else {
              this.setMeshVisible(node, false);
              for (const c of node.children) {
                c.pxBoost = node.pxBoost;
                this.setMeshVisible(c, true);
                this.advanceMorph(c);
              }
              return;
            }
          } else {
            // grandchildren must collapse first; keep recursing
            this.setMeshVisible(node, false);
            for (const c of node.children) this.process(c);
            return;
          }
        }
      } else if (!node.splitActive && node.children && !wantSplit
        && d > node.size * (prefetchDistance + 0.4 * distanceScale)) {
        // children were built for a split that never displayed (fast flyby)
        // and we're beyond the prefetch band: dropping them changes nothing
        // on screen (inside the band they stay warm, ready for the approach)
        this.disposeChildren(node);
      }
    }

    if (!node.mesh) enqueueBuild(node);
    if (node.mesh) {
      this.setMeshVisible(node, true);
      this.advanceMorph(node);
    }
    if (node.children) {
      // any child still visible at this point is an unmorphed level swap —
      // count it so the seam test can fail loudly
      for (const c of node.children) {
        if (c.mesh && c.mesh.visible) {
          lodStats.hardSwaps++;
          lodStats.worstSwapPx = Math.max(lodStats.worstSwapPx, px);
          break;
        }
      }
      for (const c of node.children) this.hideSubtree(c);
    }
  }

  setMeshVisible(node, visible) {
    if (!node.mesh || node.mesh.visible === visible) return;
    node.mesh.visible = visible;
    if (visible) node._appliedMorph = null;
    this.edgesDirty = true;
  }

  hideSubtree(node) {
    this.setMeshVisible(node, false);
    if (node.children) for (const c of node.children) this.hideSubtree(c);
  }

  createChildren(node) {
    node.children = [];
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) {
        const c = makeNode(this, node.face, node.level + 1, node.ix * 2 + dx, node.iy * 2 + dy);
        c.parent = node;
        c.childX = dx;
        c.childY = dy;
        node.children.push(c);
        enqueueBuild(c);
      }
    }
  }

  boundaryEdges(node) {
    const span = 1 << node.level;
    const edges = [];
    if (node.iy === 0) edges.push(0);
    if (node.iy === span - 1) edges.push(1);
    if (node.ix === 0) edges.push(2);
    if (node.ix === span - 1) edges.push(3);
    return edges;
  }

  neighbourAddress(node, edge) {
    return crossFaceNeighbourAddress(
      node.face, edge, node.level, node.ix, node.iy,
    );
  }

  diagonalNeighbourAddress(face, level, ix, iy, dx, dy) {
    const span = 1 << level;
    const nx = ix + dx;
    const ny = iy + dy;
    const inX = nx >= 0 && nx < span;
    const inY = ny >= 0 && ny < span;
    if (inX && inY) return { face, ix: nx, iy: ny, crossFace: false };
    if (inX && !inY) return { ...crossFaceNeighbourAddress(face, dy < 0 ? 0 : 1, level, nx, iy), crossFace: true };
    if (!inX && inY) return { ...crossFaceNeighbourAddress(face, dx < 0 ? 2 : 3, level, ix, ny), crossFace: true };
    return null;
  }

  findNode(face, level, ix, iy, create = false) {
    let node = this.roots[face];
    for (let depth = 1; depth <= level; depth++) {
      if (!node.children) {
        if (!create || node.level >= this._levelCap) return null;
        this.createChildren(node);
      }
      const bit = level - depth;
      const childX = (ix >> bit) & 1;
      const childY = (iy >> bit) & 1;
      node = node.children[childY * 2 + childX];
    }
    return node;
  }

  synchronizeFaceBoundarySplit(node) {
    for (const edge of this.boundaryEdges(node)) {
      const address = this.neighbourAddress(node, edge);
      // Reject an occluded destination before findNode creates its ownership
      // path. Checking only afterwards queued a hidden branch every frame,
      // which its normal horizon cleanup immediately destroyed again.
      const existingPeer = this.findNode(address.face, node.level, address.ix, address.iy, false);
      if (existingPeer ? this.beyondHorizon(existingPeer)
        : this.beyondHorizonForAddress(address.face, node.level, address.ix, address.iy)) continue;
      const peer = this.findNode(address.face, node.level, address.ix, address.iy, true);
      if (!peer || this.beyondHorizon(peer)) continue;
      // The peer is only reachable through its ancestors. Keeping just this
      // leaf alive allowed a distant ancestor to discard the requested seam
      // subtree while its children were still queued, then recreate it on the
      // next request. Retain the complete ownership path through the barrier.
      for (let owner = peer; owner; owner = owner.parent) {
        owner.forceSplitUntil = Math.max(owner.forceSplitUntil || 0, this._frame + 2);
      }
      if (!peer.children && peer.level < this._levelCap) this.createChildren(peer);
    }
  }

  faceBoundaryPeersReady(node) {
    for (const edge of this.boundaryEdges(node)) {
      const address = this.neighbourAddress(node, edge);
      const peer = this.findNode(address.face, node.level, address.ix, address.iy, false);
      if (!peer || this.beyondHorizon(peer)) continue;
      if (!peer.children || !peer.children.every((child) => child.mesh)) return false;
      // If the peer already ran before this force request, wait one frame so
      // neither side can expose a finer edge on its own. Also ensure the peer
      // is not still blocked by its own 2:1 balance peers.
      if (!peer.splitActive && (peer.processedFrame === this._frame || !this.balancePeersReady(peer))) {
        return false;
      }
    }
    return true;
  }

  // Maintain an 8-connected 2:1 level balance across the quadtree: if `node`
  // at level L wants to display children at L+1, every cardinal & diagonal
  // level-L neighbour's parent (L-1) must stay split to level L.
  synchronizeBalancePeers(node) {
    if (node.level < 1) return;
    const parentIx = node.ix >> 1;
    const parentIy = node.iy >> 1;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        let addr;
        if (dx === 0) addr = cardinalNeighbourAddress(node.face, dy < 0 ? 0 : 1, node.level, node.ix, node.iy);
        else if (dy === 0) addr = cardinalNeighbourAddress(node.face, dx < 0 ? 2 : 3, node.level, node.ix, node.iy);
        else addr = this.diagonalNeighbourAddress(node.face, node.level, node.ix, node.iy, dx, dy);
        if (!addr) continue;
        const pIx = addr.ix >> 1;
        const pIy = addr.iy >> 1;
        if (addr.face === node.face && pIx === parentIx && pIy === parentIy) continue;
        const existingParent = this.findNode(addr.face, node.level - 1, pIx, pIy, false);
        if (existingParent ? this.beyondHorizon(existingParent)
          : this.beyondHorizonForAddress(addr.face, node.level - 1, pIx, pIy)) continue;
        const peerParent = this.findNode(addr.face, node.level - 1, pIx, pIy, true);
        if (!peerParent || this.beyondHorizon(peerParent)) continue;
        for (let owner = peerParent; owner; owner = owner.parent) {
          owner.forceSplitUntil = Math.max(owner.forceSplitUntil || 0, this._frame + 2);
        }
        if (!peerParent.children && peerParent.level < this._levelCap) {
          this.createChildren(peerParent);
        }
      }
    }
  }

  balancePeersReady(node) {
    if (node.level < 1) return true;
    const parentIx = node.ix >> 1;
    const parentIy = node.iy >> 1;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        let addr;
        if (dx === 0) addr = cardinalNeighbourAddress(node.face, dy < 0 ? 0 : 1, node.level, node.ix, node.iy);
        else if (dy === 0) addr = cardinalNeighbourAddress(node.face, dx < 0 ? 2 : 3, node.level, node.ix, node.iy);
        else addr = this.diagonalNeighbourAddress(node.face, node.level, node.ix, node.iy, dx, dy);
        if (!addr) continue;
        const pIx = addr.ix >> 1;
        const pIy = addr.iy >> 1;
        if (addr.face === node.face && pIx === parentIx && pIy === parentIy) continue;
        const peerParent = this.findNode(addr.face, node.level - 1, pIx, pIy, false);
        if (peerParent ? this.beyondHorizon(peerParent)
          : this.beyondHorizonForAddress(addr.face, node.level - 1, pIx, pIy)) continue;
        if (!peerParent || !peerParent.splitActive) {
          return false;
        }
      }
    }
    return true;
  }

  // Lock chunk perimeter vertices to match coarser (L-1) or morphing
  // neighbours along shared edges and corners so mixed-LOD boundaries are
  // watertight without vertical skirts.
  syncVisibleEdgeMorphs() {
    const applyNode = (node) => {
      if (node.mesh?.visible && node.level > 0) {
        const attribute = node.mesh.geometry?.getAttribute('aLodMorph');
        if (attribute) {
          const base = node.morph;
          // Keep the address resolution, never the state. Splits, fades and
          // reappearing neighbours must still affect this very frame.
          const peers = node.edgePeers ??= new Array(8);
          const neighbourState = (i) => {
            let nb = peers[i];
            if (!nb || nb.dead) {
              const addr = i < 4 ? cardinalNeighbourAddress(node.face, i, node.level, node.ix, node.iy)
                : this.diagonalNeighbourAddress(node.face, node.level, node.ix, node.iy, i & 1 ? 1 : -1, i & 2 ? 1 : -1);
              if (!addr) return null;
              nb = peers[i] = this.findNode(addr.face, node.level, addr.ix, addr.iy, false);
            }
            if (!nb || (!nb.mesh?.visible && !nb.splitActive)) return 1.0;
            if (nb.mesh?.visible) return Math.max(base, nb.morph);
            return -1.0; // finer children (L+1) are active; lock shared vertices to L (0)
          };
          const s0 = neighbourState(0), s1 = neighbourState(1), s2 = neighbourState(2), s3 = neighbourState(3);
          const sd00 = neighbourState(4), sd10 = neighbourState(5), sd01 = neighbourState(6), sd11 = neighbourState(7);

          const edgeMorph = (s) => (s < 0 ? 0 : s);
          const cornerMorph = (sa, sb, sd) => {
            if (sa === 1.0 || sb === 1.0) return 1.0;
            if (sa < 0 || sb < 0 || sd === -1.0) return 0;
            return Math.max(base, sa, sb, sd ?? 0);
          };
          const e0 = edgeMorph(s0);
          const e1 = edgeMorph(s1);
          const e2 = edgeMorph(s2);
          const e3 = edgeMorph(s3);
          const c00 = cornerMorph(s0, s2, sd00);
          const c10 = cornerMorph(s0, s3, sd10);
          const c01 = cornerMorph(s1, s2, sd01);
          const c11 = cornerMorph(s1, s3, sd11);

          const prev = node._appliedMorph;
          if (!prev
            || Math.abs(prev[0] - base) > 1e-6
            || Math.abs(prev[1] - e0) > 1e-6 || Math.abs(prev[2] - e1) > 1e-6
            || Math.abs(prev[3] - e2) > 1e-6 || Math.abs(prev[4] - e3) > 1e-6
            || Math.abs(prev[5] - c00) > 1e-6 || Math.abs(prev[6] - c10) > 1e-6
            || Math.abs(prev[7] - c01) > 1e-6 || Math.abs(prev[8] - c11) > 1e-6) {
            if (!prev) node._appliedMorph = [base, e0, e1, e2, e3, c00, c10, c01, c11];
            else {
              prev[0] = base;
              prev[1] = e0; prev[2] = e1; prev[3] = e2; prev[4] = e3;
              prev[5] = c00; prev[6] = c10; prev[7] = c01; prev[8] = c11;
            }
            const N = node.gridCells || (this.planet.gridCellsAtLevel
              ? this.planet.gridCellsAtLevel(node.level) : this.planet.gridCells || GRID_CELLS);
            const stride = N + 1;
            const arr = attribute.array;
            arr.fill(base);
            const needEdges = Math.abs(e0 - base) > 1e-6 || Math.abs(e1 - base) > 1e-6
              || Math.abs(e2 - base) > 1e-6 || Math.abs(e3 - base) > 1e-6
              || Math.abs(c00 - base) > 1e-6 || Math.abs(c10 - base) > 1e-6
              || Math.abs(c01 - base) > 1e-6 || Math.abs(c11 - base) > 1e-6;
            if (needEdges) {
              const feather = Math.min(4, Math.floor(N / 4));
              const blendInterior = (i, j, edgeVal) => {
                const idx = j * stride + i;
                if (edgeVal > base) {
                  if (edgeVal > arr[idx]) arr[idx] = edgeVal;
                } else if (edgeVal < arr[idx]) {
                  arr[idx] = edgeVal;
                }
              };
              if (Math.abs(e0 - base) > 1e-6) {
                for (let i = 1; i < N; i++) arr[i] = e0;
                for (let k = 1; k < feather && k < N; k++) {
                  const w = base + (e0 - base) * (1 - k / feather);
                  for (let i = 1; i < N; i++) blendInterior(i, k, w);
                }
              }
              if (Math.abs(e1 - base) > 1e-6) {
                for (let i = 1; i < N; i++) arr[N * stride + i] = e1;
                for (let k = 1; k < feather && k < N; k++) {
                  const w = base + (e1 - base) * (1 - k / feather);
                  for (let i = 1; i < N; i++) blendInterior(i, N - k, w);
                }
              }
              if (Math.abs(e2 - base) > 1e-6) {
                for (let j = 1; j < N; j++) arr[j * stride] = e2;
                for (let k = 1; k < feather && k < N; k++) {
                  const w = base + (e2 - base) * (1 - k / feather);
                  for (let j = 1; j < N; j++) blendInterior(k, j, w);
                }
              }
              if (Math.abs(e3 - base) > 1e-6) {
                for (let j = 1; j < N; j++) arr[j * stride + N] = e3;
                for (let k = 1; k < feather && k < N; k++) {
                  const w = base + (e3 - base) * (1 - k / feather);
                  for (let j = 1; j < N; j++) blendInterior(N - k, j, w);
                }
              }
              arr[0] = c00;
              arr[N] = c10;
              arr[N * stride] = c01;
              arr[N * stride + N] = c11;
              if (node.skirtSrc?.length) {
                const gridVerts = stride * stride;
                for (let s = 0; s < node.skirtSrc.length; s++) {
                  arr[gridVerts + s] = arr[node.skirtSrc[s]];
                }
              }
            }
            attribute.needsUpdate = true;
          }
        }
      }
      if (node.children) for (const c of node.children) applyNode(c);
    };
    for (const root of this.roots) applyNode(root);
  }

  disposeChildren(node) {
    if (node.splitActive) this.edgesDirty = true;
    for (const c of node.children) {
      c.dead = true;
      releaseBuild(c);
      c.edgePeers = null;
      if (c.children) this.disposeChildren(c);
      if (c.mesh) {
        this.planet.group.remove(c.mesh);
        c.mesh.geometry.dispose();
        c.mesh = null;
      }
    }
    node.children = null;
    node.splitActive = false;
    node.mergePending = false;
  }

  createBuildJob(node) {
    return { node, iterator: this.buildNodeMeshGenerator(node) };
  }

  stepBuildJob(job, deadline) {
    do {
      const step = job.iterator.next();
      if (step.done) return true;
    } while (performance.now() < deadline);
    return false;
  }

  finishBuildJob(job) {
    // Geometry is committed by the generator only after every attribute and
    // index is complete, so partially-built chunks never reach rendering.
    return job.node.mesh;
  }

  buildNodeMesh(node) {
    releaseBuild(node);
    const job = this.createBuildJob(node);
    while (!this.stepBuildJob(job, Infinity)) { /* synchronous root build */ }
    return this.finishBuildJob(job);
  }

  *buildNodeMeshGenerator(node) {
    const p = this.planet;
    // flat liquid surfaces don't need dense grids — p.gridCells overrides
    const N = p.gridCellsAtLevel ? p.gridCellsAtLevel(node.level) : p.gridCells || GRID_CELLS;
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
      ? node.parent?.mesh?.geometry?.getAttribute('position') : null;
    const parentCenter = hasMorph ? node.parent?.mesh?.position : null;
    const parentNormalAttribute = hasMorph
      ? node.parent?.mesh?.geometry?.getAttribute('normal') : null;
    const parentN = hasMorph && node.parent
      ? (p.gridCellsAtLevel
        ? p.gridCellsAtLevel(node.parent.level) : p.gridCells || GRID_CELLS)
      : 0;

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
    const hasSkirt = skirtEdgeIds.length > 0;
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
      ? node.parent?.mesh?.geometry?.getAttribute('aMat') : null;
    const parentExtraAttribute = hasMorph
      ? node.parent?.mesh?.geometry?.getAttribute('aExtra') : null;
    const parentDepthAttribute = hasMorph
      ? node.parent?.mesh?.geometry?.getAttribute('aDepth') : null;
    const sharedDepth = p.levelIndependentDepth && parentDepthAttribute && parentN === N && N >= 2 && !(N & (N - 1));
    const depthStart = sharedDepth ? (node.childY * (N + 1) + node.childX) * (N / 2) : 0;
    const parentSurfaceHeightAttribute = hasMorph
      ? node.parent?.mesh?.geometry?.getAttribute('aSurfaceHeight') : null;

    const faceFn = FACE_FN[node.face];
    let maxMorphHeightDelta = 0;
    let maxMorphDelta = 0;
    let maxBakedDepth = -Infinity;
    let minHeight = Infinity, maxHeight = -Infinity;
    // Pass-1 evaluates a single height sample per vertex (~0.08 ms per 16
    // vertices), so 16-vertex batches stay well within interactive frame
    // grants while cutting generator yield/clock overhead by 4x.
    const batchMask = 15;
    const grid = prefetch.take(node);
    const samples = grid?.heights;
    if (aExtra && grid?.extra) aExtra.set(grid.extra);
    const material = p.lowlandAmp && aMat && !samples ? { lowland: 0 } : null;
    const borders = this.boundaries && (p.pal || p.hAmp > 2)
      ? boundarySamples(this.boundaries, node, N, maxFreq) : null;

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
        const slot = (row ? i : j) * 4;
        const shared = border && !Number.isNaN(border[slot]);
        const h = samples && !aDepth ? samples[idx]
          : shared ? border[slot] : p.height(_dirV, maxFreq, material);
        if (aMat) {
          // Organic detail lives in aExtra.x. Reuse aMat.y for the signed
          // landform. Only a cached border without a grid lacks the field.
          aMat[idx * 3 + 1] = material
            ? (shared ? p.lowlandTint(_dirV, maxFreq, h) : material.lowland)
            : grid?.lowland?.[idx] ?? 0;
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
          p.extrasAt(_dirV, h, maxFreq, _ex);
          aExtra[idx * 4] = _ex.x; aExtra[idx * 4 + 1] = _ex.y;
          aExtra[idx * 4 + 2] = _ex.z; aExtra[idx * 4 + 3] = _ex.w;
        }
        if (aDepth) {
          // On an equal dyadic grid, even/even samples have exactly the
          // parent direction. Never interpolate bathymetry at a shoreline.
          const bakedDepth = sharedDepth && !((i | j) & 1)
            ? parentDepthAttribute.getX(depthStart + (j >> 1) * (N + 1) + (i >> 1))
            : samples ? samples[idx] : p.bakeDepth(_dirV, maxFreq, node.level);
          aDepth[idx] = bakedDepth;
          if (bakedDepth > maxBakedDepth) maxBakedDepth = bakedDepth;
        }
        if ((i & batchMask) === batchMask || i === N) yield;
      }
    }

    // Pass 2: central-difference normals for interior vertices (zero extra
    // noise evaluations), exact intrinsic tangent normals along the 4 edges,
    // and parent-triangle morph deltas.
    for (let j = 0; j <= N; j++) {
      const v = node.v0 + (node.v1 - node.v0) * (j / N);
      for (let i = 0; i <= N; i++) {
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
          const slot = (row ? i : j) * 4 + 1;
          if (border && !Number.isNaN(border[slot])) _n.fromArray(border, slot);
          else {
            sampleNormal(p, _dirV, maxFreq, cellAngle, _n);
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
            const a = y0 * (parentN + 1) + x0;
            const b = a + 1;
            const c = a + parentN + 1;
            const d = c + 1;
            let i0, i1, i2, w0, w1, w2;
            if (tx + ty <= 1) {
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
          maxMorphDelta = Math.max(maxMorphDelta,
            Math.hypot(dPos[idx * 3], dPos[idx * 3 + 1], dPos[idx * 3 + 2]));
        }
        if ((i & 31) === 31 || i === N) yield;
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

    const topology = yield* gridTopology(N, skirtEdgeIds);

    // store vertices relative to the chunk's own center: on 100 km planets
    // the f32 GPU subtraction (planet offset + huge local vertex) would
    // otherwise lose centimetres and make geometry shimmer near the camera.
    // aLocal keeps the ORIGINAL planet-local position: the detail shaders
    // need coordinates that don't move with camera-relative rebasing.
    const geo = new THREE.BufferGeometry();
    // Pack the shader's immutable large-coordinate copy directly from the
    // double builder. The separate render attribute is cast only after CPU
    // rebasing below; no Float64 buffers are uploaded or retained by the mesh.
    // Yield during both passes to keep asynchronous build ownership intact.
    yield* setInterleavedAttributes(geo, total, [
      { name: 'aLocal', array: positions, itemSize: 3 },
      { name: 'aMat', array: aMat, itemSize: 3 },
      { name: 'aSurfaceHeight', array: aSurfaceHeight, itemSize: 2 },
      { name: 'aExtra', array: aExtra, itemSize: 4 },
      { name: 'aPositionDelta', array: dPos, itemSize: 3 },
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

    geo.setAttribute('position', new THREE.BufferAttribute(relativePositions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    const lodMorphAttribute = new THREE.BufferAttribute(new Float32Array(total).fill(node.morph), 1);
    lodMorphAttribute.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aLodMorph', lodMorphAttribute);
    if (p.bakeDepth) {
      geo.setAttribute('aNearPatchPass', new THREE.BufferAttribute(new Float32Array(total), 1));
      const waterCellMetres = (Math.PI / 2) * p.R / (N * 2 ** node.level);
      geo.setAttribute('aWaterCell', new THREE.BufferAttribute(new Float32Array(total).fill(waterCellMetres), 1));
    }
    // Three owns its wrapper per geometry (WebGL disposes it with the VAO).
    // The native renderer can share the immutable index across all tiles.
    geo.setIndex(new THREE.BufferAttribute(topology.array, 1));
    geo.index.gridTopology = topology;
    geo.isStreamedGrid = true;
    geo.computeBoundingSphere();
    // Bound morph displacement by the chunk's actual parent-delta envelope
    // rather than full-planet hAmp (~8.6 km), which bloated every local ground
    // chunk's sphere across the camera and defeated camera + shadow culling.
    if (hasMorph) geo.boundingSphere.radius += maxMorphDelta + 2;
    // Water rises in the vertex shader (swell envelope ~56 m, plus a tidal
    // giant's crest carried in hAmp); its CPU heights are all zero, so the
    // morph envelope above never covers it.
    if (p.bakeDepth) geo.boundingSphere.radius += 56 + (p.hAmp || 0);

    const mesh = new TerrainTile(geo, p.terrainMaterial);
    mesh.userData.lodMorph = node.morph;
    // Morph and near-patch selection are vertex attributes, not mutable
    // MeshPhysicalMaterial uniforms. Three uploads shared material uniforms
    // only when the material/program changes; adjacent chunks reuse both and
    // otherwise inherit the first draw's values for the whole frame.
    mesh.position.copy(node.centerPos);
    // The local anchor never moves. Parent planet transforms (including
    // rebases) still propagate through the normal matrixWorld path.
    mesh.updateMatrix();
    mesh.matrixAutoUpdate = false;
    if (p.underlayMaterial) {
      const underlay = new THREE.Mesh(geo, p.underlayMaterial);
      underlay.matrixAutoUpdate = false;
      underlay.renderOrder = -10;
      underlay.castShadow = false;
      underlay.receiveShadow = false;
      mesh.add(underlay);
    }
    // Only local surface chunks (< ~30 km wide) belong in the 0.65–4.8 km
    // directional shadow frustum; macro relief shadows own continent-scale ranges.
    mesh.castShadow = !p.noShadow && node.level >= 5;
    if (mesh.castShadow && p.terrainDepthMaterial) mesh.customDepthMaterial = p.terrainDepthMaterial;
    mesh.receiveShadow = true;
    // Fine ocean chunks buried > 60 m beneath dry continental rock discard
    // every fragment; exclude them from render layers while keeping LOD node
    // readiness and debugStats visibility intact.
    if (p.bakeDepth && node.level >= 6 && maxBakedDepth < -60) {
      mesh.layers.mask = 0;
    }
    mesh.visible = false;
    node.gridCells = N;
    node.parentPeak = maxMorphHeightDelta;
    node.landmark = (p.hasLiquid && minHeight <= p.seaLevel && maxHeight >= p.seaLevel)
      || maxHeight - minHeight > p.hAmp * 0.16;
    node.skirtSrc = edges.length ? edges : null;
    node._appliedMorph = null;
    node.mesh = mesh;
    // Incomplete siblings underestimate the next band, which can cancel a
    // pending split after its first (flat) quadrant arrives.
    const siblings = node.parent?.children;
    if (siblings && node.parent.childPeak === null && siblings.every(child => child.mesh)) {
      node.parent.childPeak = Math.max(...siblings.map(child => child.parentPeak));
    }
    p.group.add(mesh);
  }

  dispose() {
    this.boundaries?.clear();
    for (const root of this.roots) {
      root.dead = true;
      releaseBuild(root);
      if (root.children) this.disposeChildren(root);
      if (root.mesh) {
        this.planet.group.remove(root.mesh);
        root.mesh.geometry.dispose();
        root.mesh = null;
      }
    }
    this.roots = [];
  }

  countChunks() {
    let n = 0;
    const walk = (node) => {
      if (node.mesh) n++;
      if (node.children) for (const c of node.children) walk(c);
    };
    for (const r of this.roots) walk(r);
    return n;
  }

  debugStats() {
    let chunks = 0, visible = 0, activeMorphs = 0;
    let visibleMinLevel = Infinity, visibleMaxLevel = -1;
    const levels = {};
    const visibleLevels = {};
    const walk = (node) => {
      if (node.mesh) {
        chunks++;
        levels[node.level] = (levels[node.level] || 0) + 1;
        if (node.mesh.visible) {
          visible++;
          visibleLevels[node.level] = (visibleLevels[node.level] || 0) + 1;
          visibleMinLevel = Math.min(visibleMinLevel, node.level);
          visibleMaxLevel = Math.max(visibleMaxLevel, node.level);
          if (Math.abs(node.morph - node.morphTo) > 1e-4) activeMorphs++;
        }
      }
      if (node.children) for (const child of node.children) walk(child);
    };
    for (const root of this.roots) walk(root);
    return {
      chunks,
      visible,
      visibleMinLevel: Number.isFinite(visibleMinLevel) ? visibleMinLevel : null,
      visibleMaxLevel: visibleMaxLevel >= 0 ? visibleMaxLevel : null,
      maxLevel: this.planet.maxLevel,
      activeMorphs,
      pending: pendingChunks(this),
      prefetched: this.sampleHits,
      levels,
      visibleLevels,
    };
  }
}
