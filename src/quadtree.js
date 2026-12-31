// Chunked quadtree LOD on a cube-sphere. Six root faces subdivide toward the
// camera; every chunk at every level samples the planet's height/color
// functions (with a frequency cap matched to its grid spacing), so each level
// is a faithful, coarser view of the exact same world.

import * as THREE from 'three';
import { cubeFaces as FACE_FN } from './terrain-grid.js';
import { groundOrder } from './ground-blocks.js';
import { buildVertices, ShapeStream, SurfaceStream } from './terrain-vertices.js';
import { TerrainMorphAttribute, expandMorph } from './terrain-morph.js';
export { skirtDropForMorph } from './terrain-vertices.js';
import { rapidApproach, splitPriority, streamDistance } from './surface-motion.js';
import { blocksGround, TerrainPrefetch } from './terrain-prefetch.js';

export let GRID_CELLS = 24;            // quads per chunk edge
export function setGridCells(n) { GRID_CELLS = n; }   // quality presets
let compactDistantGrid = false;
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
export function setTerrainScreenError(error = 1, compact = false) {
  compactDistantGrid = compact;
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
const _camDir = new THREE.Vector3();
const _visibilityProbe = {
  face: 0, level: 0, ix: 0, iy: 0, size: 0, centerDir: new THREE.Vector3(),
};

export function directionToCubeFaceUV(dir, out = {}) {
  const ax = Math.abs(dir.x), ay = Math.abs(dir.y), az = Math.abs(dir.z);
  if (ax >= ay && ax >= az) {
    const inv = 1 / Math.max(ax, 1e-12);
    out.face = dir.x >= 0 ? 0 : 1;
    out.u = (dir.x >= 0 ? -dir.z : dir.z) * inv;
    out.v = dir.y * inv;
  } else if (ay >= ax && ay >= az) {
    const inv = 1 / Math.max(ay, 1e-12);
    out.face = dir.y >= 0 ? 2 : 3;
    out.u = dir.x * inv;
    out.v = (dir.y >= 0 ? -dir.z : dir.z) * inv;
  } else {
    const inv = 1 / Math.max(az, 1e-12);
    out.face = dir.z >= 0 ? 4 : 5;
    out.u = (dir.z >= 0 ? dir.x : -dir.x) * inv;
    out.v = dir.y * inv;
  }
  return out;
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

function setInterleavedAttributes(geometry, stream) {
  const { packed, stride, layout: active, constantMask } = stream;
  const interleaved = stream.origin ? new ShapeStream(stream)
    : constantMask ? new SurfaceStream(stream) : new THREE.InterleavedBuffer(packed, stride);
  let attributeOffset = 0;
  for (const definition of active) {
    geometry.setAttribute(definition.name, constantMask || stream.origin
      ? interleaved.field(definition.itemSize, attributeOffset)
      : new THREE.InterleavedBufferAttribute(interleaved, definition.itemSize, attributeOffset, false));
    attributeOffset += definition.itemSize;
  }
}

// ---- global build scheduler -------------------------------------------------
const buildQueue = [];
const prefetch = new TerrainPrefetch();
// Fewer simultaneous workers retain fewer private copies of a planet's height field.
let distantRefreshSeconds = 0;
export function configureTerrainStreaming(maximum, distantRefresh = 0) {
  distantRefreshSeconds = distantRefresh;
  prefetch.limit = Math.min(prefetch.limit, maximum);
  prefetch.flightLimit = Math.min(prefetch.flightLimit, maximum);
}
let activeBuildJob = null;
let pausedBuildJob = null;
let preferredBuildParent = null;
let priorityEpoch = 0;

function buildPriority(node) {
  const { lod, level } = node;
  const r = lod.focused ? lod.camLocal.length() : 0;
  // At ground level several coarse patches have overlapping bounds.
  // Break ties using angular distance to the column under the camera.
  const angle = r > 1 ? 100 * Math.acos(THREE.MathUtils.clamp(
    lod.camLocal.dot(node.centerDir) / r, -1, 1)) : 0;
  if (node.urgent) return -1e6 + level * 1000 + angle;
  const focus = lod.focused && !lod.startupPriority ? -2000 : 0;
  const explicit = Number.isFinite(lod.buildPriority) ? lod.buildPriority : 0;
  return focus + explicit + (lod.startupPriority ? level * 1000 : 0)
    + angle + streamDistance(node) * (lod.focused ? 0.18 : 1);
}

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
  prefetch.restore(node);
  buildQueue.push(node);
  node.lod.pendingBuilds++;
}

function releaseBuild(node) {
  prefetch.cancel(node);
  if (preferredBuildParent === node) preferredBuildParent = null;
  if (activeBuildJob?.node === node) activeBuildJob = null;
  if (pausedBuildJob?.node === node) pausedBuildJob = null;
  node.building = false;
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
export function flushChunkQueue(budgetMs = 7, opening = false) {
  if(budgetMs<=0)return 0;
  if (buildQueue.length === 0 && !activeBuildJob) return 0;
  const t0 = performance.now();
  const deadline = t0 + budgetMs;
  // Start workers before the foreground builder claims a grid. If the
  // winner is in flight, commit ready siblings first, then other ready work
  // on the same body. Never spin or recompute a whole grid during a frame.
  priorityEpoch++;
  // Ground that has fallen far behind the eye is worth a longer frame or two
  const behind = buildQueue.some(({ lod }) => lod.focused && (lod.startupPriority || lod.groundLodDeficit > 2));
  prefetch.behind = behind;
  // Before the first frame all planets need their roots and ocean depths.
  prefetch.opening = opening;
  prefetch.survey(buildQueue, behind ? 8 : 2);
  prefetch.pump(buildQueue, activeBuildJob?.node ?? pausedBuildJob?.node);
  // A slow synchronous tile can span many frames. Let at most one
  // worker mesh pass it per flush, then resume the exact generator.
  // Never interrupt the ground column for a distant result.
  if (activeBuildJob && !pausedBuildJob && !activeBuildJob.prepared && budgetMs <= 8) {
    const current = activeBuildJob.node;
    let first, priority = Infinity;
    for (const [node, task] of prefetch.jobs) {
      if (!task.values?.vertices || node.building || !node.lod.focused) continue;
      node.urgent = blocksGround(node);
      if (!node.urgent && (node.lod !== current.lod || blocksGround(current))) continue;
      const score = buildPriority(node) - (node.parent === preferredBuildParent ? (node.urgent ? 400 : 1e5) : 0);
      if (score < priority) { first = node; priority = score; }
    }
    if (first) {
      pausedBuildJob = activeBuildJob;
      activeBuildJob = first.lod.createBuildJob(first);
      first.building = true;
      activeBuildJob.prepared = true;
    }
  }
  let prepared = 0;
  let preparedBytes = 0;
  const draining = buildQueue.length >= 48 && budgetMs <= 8 && prefetch.jobs.size >= 16
    && buildQueue.some(n => n.lod.focused && !n.lod.startupPriority && rapidApproach(n.lod.motion));
  // To publish what a worker has meshed takes a tenth of a millisecond or two: as many
  // as the uploads allow, whatever has become of the budget
  const most = behind ? 40 : draining || buildQueue.length >= 200 ? 10 : 6;
  const meshed = (node) => !!node && !!prefetch.jobs.get(node)?.values?.vertices;
  let built = 0, begun = false;
  while (buildQueue.length) {
    // A full sort of 1–2k moving priorities every frame cost more than the
    // one or two chunks we normally build. Select only the best entry needed
    // this frame; focused terrain wins over background worlds.
    if (!activeBuildJob && pausedBuildJob) {
      activeBuildJob = pausedBuildJob;
      pausedBuildJob = null;
    }
    if (!activeBuildJob) {
      let bestIndex = -1;
      let bestPriority = Infinity;
      let ready = null, readyPriority = Infinity;
      for (let i = 0; i < buildQueue.length; i++) {
        const e = buildQueue[i];
        // Only the sibling boost can change during this synchronous flush.
        // Entries move by swap/pop, so cache on the node, not its index.
        if (e.priorityEpoch !== priorityEpoch) {
          e.priorityEpoch = priorityEpoch;
          e.urgent = blocksGround(e);
          e.priority = buildPriority(e);
          e.ready = prefetch.ready(e);
          e.foreseen = !!e.parent && !e.parent.mesh && prefetch.told(e);
        }
        if (e.foreseen) continue;
        const prio = e.priority - (e.parent === preferredBuildParent ? (e.urgent ? 400 : 1e5) : 0);
        if (prio < readyPriority && e.ready) {
          readyPriority = prio;
          ready = e;
        }
        if (prio < bestPriority) {
          bestPriority = prio;
          bestIndex = i;
        }
      }
      if (bestIndex < 0) break;
      let node = buildQueue[bestIndex];
      const task = prefetch.jobs.get(node), told = prefetch.told(node);
      if (opening && !prefetch.ready(node) && prefetch.waiting(node, false)) {
        if (!ready) break;
        node = ready;
      } else if (!prefetch.ready(node) && node.lod.focused && (told || !node.lod.startupPriority)) {
        // Land and water have separate LOD objects but share the same
        // motion on the focused body. Never let a paired surface jump
        // ahead of a ground blocker.
        const paired = draining && node.lod.motion && ready?.lod.focused
          && ready.lod.motion === node.lod.motion && !ready.lod.startupPriority;
        if (told && meshed(ready)) node = ready;
        else if ((ready?.lod === node.lod || paired) && (!node.urgent || ready.urgent)) node = ready;
        else if (Number.isFinite(budgetMs) && prefetch.waiting(node, node.urgent)) {
          // The blocker is still running in a worker. Release completed
          // vertex payloads from this tree instead of filling the pool.
          // No synchronous sampling, cross-tree work or extended timeout.
          if (!node.urgent || ready?.lod !== node.lod || !prefetch.jobs.get(ready)?.values?.vertices) break;
          node = ready;
        }
        // If workers are actively supplying this LOD, avoid starting
        // another many-frame noise job just before their next delivery.
        // A ground blocker or a stalled pool always gets a fallback.
        else if (!task && Number.isFinite(budgetMs) && (told || (node.lod.parallelSampling && !blocksGround(node)
          && (built || prefetch.delivering(node.lod))))) break;
      }
      if (begun && performance.now() >= deadline && !meshed(node)) break;
      // Bound the publication burst by vertex footprint as well as tile
      // count. A fine land grid is much larger than an orbital water grid.
      const vertices = prefetch.jobs.get(node)?.values?.vertices;
      if (draining && vertices) {
        const bytes = vertices.relativePositions.length / 3 * (vertices.stride + (vertices.shadow?.stride || 0)) * 4;
        if (prepared && preparedBytes + bytes > 4 * 1024 * 1024) break;
        preparedBytes += bytes;
      }
      activeBuildJob = node.lod.createBuildJob(node);
      node.building = true;
      activeBuildJob.prepared = !!prefetch.jobs.get(node)?.values?.vertices;
    }

    // If the original worker won the race, abandon only the private
    // partial generator. The replacement consumes the validated payload
    // through take(), so cancellation and parent ownership still apply.
    if (!activeBuildJob.prepared && prefetch.jobs.get(activeBuildJob.node)?.values?.vertices) {
      const node = activeBuildJob.node;
      activeBuildJob = node.lod.createBuildJob(node);
      activeBuildJob.prepared = true;
    }
    const job = activeBuildJob;
    begun = true;
    // Amortize the GPU upload burst too. The ready meshes can otherwise
    // exhaust an entire frame of staging buffers in a single CPU slice.
    if (job.prepared) prepared++;
    // During fast passes, a speculative synchronous noise grid can
    // monopolise a series of frames even as workers supply useful tiles.
    // Yield the foreground generator sooner only while the pool is live.
    const lod = job.node.lod;
    const racing = !job.prepared && budgetMs <= 8 && rapidApproach(lod.motion)
      && lod.parallelSampling && prefetch.delivering(lod);
    const slice = racing ? Math.min(deadline, t0 + (blocksGround(job.node) ? 2.4 : 1.2)) : deadline;
    if (job.node.lod.stepBuildJob(job, slice)) {
      preferredBuildParent = job.node.parent;
      job.node.lod.finishBuildJob(job);
      releaseBuild(job.node);
      built++;
    }
    // A partial chunk consumed this frame's budget. Keeping it active avoids
    // throwing away sampled vertices, while the next frame resumes exactly
    // where this one stopped.
    if (activeBuildJob || (budgetMs <= 8 && prepared >= most) || (performance.now() >= deadline && !job.prepared)) break;
  }
  // The parts of what has just been built can go to the workers at once
  if (built) prefetch.pump(buildQueue, activeBuildJob?.node ?? pausedBuildJob?.node);
  return built;
}

function makeNode(lod, face, level, ix, iy, source = null) {
  const span = 2 / (1 << level);
  const u0 = -1 + ix * span, v0 = -1 + iy * span;
  const node = {
    lod, face, level, ix, iy,
    priorityEpoch: -1, priority: 0, splitPriority: 0, ready: false, urgent: false, building: false,
    u0, v0, u1: u0 + span, v1: v0 + span,
    size: (Math.PI / 2) * lod.planet.R / (1 << level),
    centerDir: new THREE.Vector3(),
    centerPos: new THREE.Vector3(),
    parent: null, childX: 0, childY: 0, parentPeak: 0, childPeak: null,
    children: null, mesh: null, queueIndex: -1, dead: false, hiddenTime: 0,
    // geomorph state: 1 = parent's shape, 0 = own full detail
    // born settled at the parent's shape; the split path explicitly starts
    // the 1→0 relax when (and only when) the node is actually displayed —
    // prefetched-but-undisplayed children must not read as pending morphs
    morph: 1, morphTo: 1, splitActive: false, mergePending: false,
  };
  FACE_FN[face]((u0 + node.u1) / 2, (v0 + node.v1) / 2, node.centerDir);
  node.centerDir.normalize();
  // While a tile is in the queue an ancestor already has a close estimate at
  // its centre. The tile's own grid will supply the anchor before meshing.
  while (source && !source.mesh && level - source.level < 3) source = source.parent;
  const heights = source?.mesh?.geometry.attributes.aSurfaceHeight;
  const divisions = heights ? 1 << (level - source.level) : 1;
  const half = heights ? source.gridCells / (2 * divisions) : 0;
  node.waitingForCenter = half > 0 && Number.isInteger(half);
  let height;
  if (node.waitingForCenter) {
    const x = (2 * (ix % divisions) + 1) * half, y = (2 * (iy % divisions) + 1) * half;
    height = heights.getX(y * (source.gridCells + 1) + x);
  } else {
    height = lod.planet.height(node.centerDir, lod.planet.freqAtLevel?.(level) ?? 24);
  }
  node.centerPos.copy(node.centerDir).multiplyScalar(lod.planet.R + height);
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
    this.edgeChanges = new Set();
    // Keep per-walk scratch storage across frames. Even deep inside a
    // giant, every distant terrain and ocean tree still tracks the camera.
    const levels = Math.max(32, (planet.maxLevel || 0) + 1);
    this.levelCells = new Float64Array(levels);
    this.levelScales = new Float64Array(levels);
    this.camLocal = new THREE.Vector3(1e9, 0, 0);
    this.viewForward = new THREE.Vector3();
    this.focalPx = 0;
    this.opticalZoom = 0;
    this.reliefSplits = 0;
    this.horizonEye = new THREE.Vector3();
    this.horizonCos = new Float64Array(levels);
    this.cameraAddress = { face: 0, u: 0, v: 0 };
    this.roots = [];
    this._frame = 0;
    this._camCell = null;
    this.foresight = 0;
    this.groundLodDeficit = 0;
    this.pendingBuilds = 0;
    this.sampleHits = 0;
    this.sampleMisses = 0;
    this.sampleReuses = 0;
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
    if (walking && this.horizonCos[node.level] <= 1) {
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
    // At twelve radii a small stable disc has no new tiles to select.
    // Celestial motion and weather advance outside this mesh traversal.
    if (distantRefreshSeconds) {
      const far = !this.focused && !this.startupPriority && this.visible && !this.pendingBuilds
        && camLocal.lengthSq() > (12 * this.planet.R) ** 2;
      if (far && this.distantStable && this.camLocal.distanceToSquared(camLocal) < (0.002 * this.planet.R) ** 2) {
        this.distantElapsed += dt;
        if (this.distantElapsed < distantRefreshSeconds) return;
        dt = this.distantElapsed;
      }
      this.distantStable = far;
      this.distantElapsed = 0;
    }
    this.reliefSplits = 0;
    this.coldBudget = 2;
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
      ? directionToCubeFaceUV(_camDir.copy(camLocal).multiplyScalar(1 / camR), this.cameraAddress)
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
    this.descentLevel = Infinity;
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
      // The final orbital rung used to expose several hundred requests
      // at once. Open concentric patches on the next two rungs before
      // that handoff. Normal projected error, balance and morphs still
      // decide which of these candidates actually split.
      if (this.focused && !this.startupPriority && (this.planet.pal || this.planet.depthField)) {
        const last = thresholds[thresholds.length - 1];
        const start = Math.min(thresholds[thresholds.length - 2] || last, last + .032);
        if (last > 1.018 && radiusRatio < start) {
          this.descentLevel = this.planet.orbitLevelCap + thresholds.length;
          if (radiusRatio >= last && this.approachLevel < 0) {
            this.approachLevel = this.descentLevel - 1;
            this.approachProgress = 0;
          }
          this.descentProgress = (start - radiusRatio) / (start - 1.018);
          this._levelCap = Math.min(this.planet.maxLevel, this.descentLevel + 2);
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
    this.horizonCos.fill(Infinity); // -Infinity accepts the entire level.
    this.levelCells.fill(0);
    this.levelScales.fill(0);
    this._deferMorphUpload = true;
    // Tiles that this walk may ask for before their parents are built
    this.foresight = this.focused ? (this.startupPriority ? 240 : 96) : 0;
    try {
      this.reachDown();
      for (const root of this.roots) this.process(root);
    } finally {
      this._deferMorphUpload = false;
    }
    if (!this.visible) {
      this.groundLodDeficit = 0;
      for (const root of this.roots) this.hideSubtree(root);
      this.edgeChanges.clear();
    } else {
      // Camera motion alone cannot change a shared edge. Reconcile all
      // neighbours on the same tick as any visibility, split or morph change.
      if (!this.planet.noMorph && this.edgeChanges.size) {
        this.syncVisibleEdgeMorphs();
        this.edgeChanges.clear();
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
      // and the rungs foreseen below it
      for (let node = groundNode; node.children && node.level < targetLevel - 1;) {
        node = node.children[2 * (this._camCell.v >= (node.v0 + node.v1) * 0.5) + (this._camCell.u >= (node.u0 + node.u1) * 0.5)];
        this.markBlockingDeps(node);
      }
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

  // The ladder of tiles under the eye, all of it at once: what the card samples
  // needs no parent, so that not every rung has to wait for the one above it.
  reachDown() {
    const cell = this._camCell;
    if (!cell || this.foresight <= 0) return;
    const height = this._cameraClearance - (this.descentLead || 0);
    for (let node = this.roots[cell.face]; node.level < this._levelCap;) {
      const scale = this.planet.lodDistanceScaleAtLevel
        ? this.planet.lodDistanceScaleAtLevel(node.level) : this.planet.lodDistanceScale || 1;
      if (height >= node.size * Math.max(1.25, SPLIT * scale)) return;
      if (!node.children) {
        if (this.foresight <= 0 || !prefetch.foretells(node)) return;
        this.createChildren(node);
      }
      if (!node.splitActive) this.synchronizeBalancePeers(node);
      node = node.children[2 * (cell.v >= (node.v0 + node.v1) * 0.5) + (cell.u >= (node.u0 + node.u1) * 0.5)];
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
    if (geo.ridgeDiagonals?.[y0 * N + x0]) {
      i0 = a; i1 = tx > ty ? b : c; i2 = d;
      w0 = 1 - Math.max(tx, ty); w1 = Math.abs(tx - ty); w2 = Math.min(tx, ty);
    } else if (tx + ty <= 1) {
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
    if (!this.planet.noMorph) this.edgeChanges.add(node);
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

  // `ahead`: a tile that is not on show yet, looked at for what it is to be broken up into
  process(node, ahead = false) {
    if (!ahead) node.processedFrame = this._frame;
    const d = this.nodeDistance(node);
    const px = (node.size / Math.max(d, 1)) * PX_PER_RAD;   // apparent size
    const nodeGridCells = this.levelCells[node.level] ||= this.planet.gridCellsAtLevel
      ? this.planet.gridCellsAtLevel(node.level)
      : this.planet.gridCells || GRID_CELLS;
    const cellPx = px / Math.max(1, nodeGridCells);
    node.pxBoost = Math.min(12, Math.max(1, 24 / Math.max(px, 0.01)));
    const beyond = this.beyondHorizon(node);
    const distanceScale = this.levelScales[node.level] ||= this.planet.lodDistanceScaleAtLevel
      ? this.planet.lodDistanceScaleAtLevel(node.level)
      : this.planet.lodDistanceScale || 1;
    // A half-resolution frame needs fewer cells across distant tiles. Keep
    // the foot grid, measured ridge error, disk outline and seam rules intact.
    let range = distanceScale;
    let pixelScale = 1;
    if (compactDistantGrid && node.size > 128) {
      const blend = THREE.MathUtils.smoothstep(node.size, 128, 1200);
      range *= 1 - 0.30 * blend;
      pixelScale -= 0.38 * blend;
    }
    const splitDistance = SPLIT * range;
    const mergeDistance = MERGE * range;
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
    let screenCellPx = cellPx * screenInfluence * pixelScale;
    // The projected-error refinement is additional to the omnidirectional
    // flight ladder. It used to build the entire *rear* hemisphere at the
    // lens resolution on descent and retain it through the merge band.
    // Pad the diagonal cone by the tile bounds and a turn/retention margin.
    // Keep parent coverage, distance, ground, balance and seam rules intact.
    if (screenCellPx > this.maxCellPixels * .75 && this.focused && this.viewCone > 0
        && !this.startupPriority && node.level >= 4 && d > node.size * splitDistance) {
      const z = this.viewForward.dot(node.centerPos) - this.viewForward.dot(this.camLocal);
      if (z + node.size < (d + .75 * node.size) * (this.viewCone - (node.splitActive ? .55 : .36))) {
        screenCellPx = 0;
      }
    }
    // Only a resolved wall in the view cone may reach beyond the normal
    // retention band. Keep the foothills and sea on their usual ladder.
    const wall = node.crest && node.level <= 10;
    // At 50 km a single 200 m cell can still span several pixels. A
    // mountain range can rise kilometres without meeting the local cliff
    // slope threshold. Target these coarse, grazing views by physical
    // spacing, not a fixed depth in the tree of one particular planet.
    const skyline = node.rangeRidge && this.focused && !this.startupPriority && !beyond
      && d > node.size * splitDistance && d < node.size * 4.1
      && Math.abs(node.centerDir.dot(this.camLocal) - node.centerPos.dot(node.centerDir)) < (node.splitActive ? .34 : .28) * d;
    const regular = node.size * splitDistance * ((wall ? 1.66 : 1.14) + this.opticalZoom * .76);
    const reach = skyline ? Math.max(regular, node.size * 3.6) : regular;
    const residual = this.focalPx && this.focused && !this.startupPriority &&
      (skyline || (node.level >= 5 && node.level <= 11)) && !beyond && d < reach * 1.13 && d >= node.size * splitDistance
      ? terrainResidualPixels(node, this.camLocal, this.viewForward,
        skyline && node.splitActive ? this.viewCone - .10 : this.viewCone, this.focalPx, d) : 0;
    const outer = wall && d > node.size * splitDistance * (1.14 + this.opticalZoom * .76);
    const refineRelief = residual > (skyline ? .95 : outer ? 2.35 : 1.3) && d < reach;
    const screenWantSplit = (node.level <= 10 && screenCellPx > this.maxCellPixels) || refineRelief;
    const screenRetainSplit = (node.level <= 10 && screenCellPx > this.maxCellPixels * 0.75)
      || residual > (skyline ? .65 : outer ? 1.55 : .88);
    const containsCam = this._camCell !== null && node.face === this._camCell.face
      && this._camCell.u >= node.u0 && this._camCell.u <= node.u1
      && this._camCell.v >= node.v0 && this._camCell.v <= node.v1;
    const groundWantSplit = containsCam && cameraAltitude - (this.descentLead || 0) < node.size * 1.25;
    // At the outer edge only advance tiles crossing the sea or spanning
    // a large relief. Let inland plains follow, with a retention margin
    // for turns. Cross-face and balance dependencies bypass this gate.
    const approach = node.level === this.approachLevel;
    const lead = approach ? this.approachProgress * (node.landmark ? 1 : 0.56) : 0;
    let outsideLead = false;
    if (approach || node.level >= this.descentLevel) {
      let radius = lead * 3.2;
      if (this.descentLevel !== Infinity) {
        const rung = node.level - this.descentLevel;
        radius = Math.max(radius, (this.descentProgress - .35 * rung) * 5.2);
      }
      outsideLead = node.centerDir.distanceToSquared(this.horizonEye)
        > ((radius + (node.splitActive ? .21 : 0)) * node.size / this.planet.R) ** 2;
    }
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

    if (!node.mesh || ahead) {
      enqueueBuild(node);
      if (wantSplit && this.foresight > 0 && node.level < this._levelCap && (node.children || prefetch.foretells(node))) {
        if (!node.children) this.createChildren(node);
        for (const c of node.children) this.process(c, true);
      }
      return;
    }
    if (!node.children && !beyond && node.level < this._levelCap && (!outsideLead || forcedAcrossFace)) {
      // A quality preset may request splits beyond the fixed warm-up ring
      // (ultra: 5 / .72 > 5.8). Speculation must never gate a real split.
      // Warm only the approaching part of the retention band. Keep the
      // current eye authoritative for activation, balance and collision.
      const warm = !this.planet.noMorph && d < node.size * (this.focused ? 5.8 * distanceScale : prefetchDistance);
      const predicted = !wantSplit && !warm && !this.planet.noMorph && d < node.size * prefetchDistance
        && this.focused && !this.startupPriority && this.motion?.splitEye
        && (this.motion.speed > 12 || this.motion.descent > 12)
        && node.centerPos.distanceToSquared(this.motion.splitEye) < (node.size * (splitDistance + .75)) ** 2;
      if (wantSplit || warm || predicted) {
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

    if (this.onSplitWait && naturalWantSplit && !node.children) this.onSplitWait(node, false);
    if (node.children) {
      let ready = true;
      for (const c of node.children) if (!c.mesh) { ready = false; break; }
      if (!ready) node.splitPriority = splitPriority(node, wantSplit);

      // The DISPLAYED level owns the hysteresis: once children are on screen
      // (splitActive) they stay on screen until a true merge — swapping
      // levels anywhere inside the SPLIT..MERGE band is an instant pop.
      // Cross-face and 2:1 balance readiness are activation barriers, not
      // conditions for retaining children that are already displayed.
      const boundaryReady = node.splitActive || !wantSplit
        || (this.faceBoundaryPeersReady(node) && this.balancePeersReady(node));
      // Optional flight diagnostics. Count the displayed parent only once,
      // not four queued children, invisible prefetch or forced balance work.
      if (this.onSplitWait && naturalWantSplit && !node.splitActive && (!ready || !boundaryReady)) {
        this.onSplitWait(node, ready);
      }
      if (ready && boundaryReady && keepSplit) {
        if (node.mergePending) {            // re-approached mid-merge: refine again
          node.mergePending = false;
          for (const c of node.children) c.morphTo = 0;
        }
        if (!node.splitActive) {
          node.splitActive = true;
          if (!this.planet.noMorph) this.edgeChanges.add(node);
          // children appear in the parent's exact shape, then relax into detail
          for (const c of node.children) {
            this.setMorph(c, 1, !!this._deferMorphUpload);
            c.morphTo = 0;
          }
        }
        this.setMeshVisible(node, false);
        // A grandparent's CPU geometry is still the exact morph source.
        // Release only its native streams after a sustained split. Keep
        // the immediate fallback warm for reversals, with bounded work.
        if (node.hiddenTime >= 0 && node.level >= 2 && !this.startupPriority) {
          node.hiddenTime += Math.min(this._dt, .1);
          if (node.hiddenTime > 2 && this.coldBudget && node.children.every(c => c.splitActive)) {
            node.hiddenTime = -1;
            this.coldBudget--;
            node.mesh.geometry.dispatchEvent({ type: 'grid-cold' });
          }
        }
        for (const c of node.children) this.process(c);
        return;
      }
      if (wantSplit && !node.splitActive && this.foresight > 0) for (const c of node.children) this.process(c, true);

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
        && (beyond || node.level >= this._levelCap
          || d > node.size * (prefetchDistance + 0.4 * distanceScale))) {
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
    if (visible) {
      node._appliedMorph = null;
      node.hiddenTime = 0;
    }
    if (!this.planet.noMorph) this.edgeChanges.add(node);
  }

  hideSubtree(node) {
    this.setMeshVisible(node, false);
    if (node.children) for (const c of node.children) this.hideSubtree(c);
  }

  createChildren(node) {
    this.foresight -= 4;
    node.children = [];
    const source = !this.planet.depthField && prefetch.foretells(node) ? node : null;
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) {
        const c = makeNode(this, node.face, node.level + 1, node.ix * 2 + dx, node.iy * 2 + dy, source);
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
  balanceNeighbours(node) {
    // At most three different parent addresses in an eight-neighbour
    // ring. They never move, but their live owners can be retired.
    if (node.balance) return node.balance;
    const peers = node.balance = [];
    const { face, level, ix, iy } = node;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const a = dx === 0 ? cardinalNeighbourAddress(face, dy < 0 ? 0 : 1, level, ix, iy)
          : dy === 0 ? cardinalNeighbourAddress(face, dx < 0 ? 2 : 3, level, ix, iy)
          : this.diagonalNeighbourAddress(face, level, ix, iy, dx, dy);
        if (!a) continue;
        const x = a.ix >> 1, y = a.iy >> 1;
        if (a.face === face && x === (ix >> 1) && y === (iy >> 1)) continue;
        if (!peers.some(p => p.face === a.face && p.x === x && p.y === y)) {
          peers.push({ face: a.face, x, y, tile: null });
        }
      }
    }
    return peers;
  }

  synchronizeBalancePeers(node) {
    if (node.level < 1) return;
    const level = node.level-1;
    for (const a of this.balanceNeighbours(node)) {
      let parent = a.tile;
      if (!parent || parent.dead) {
        parent = this.findNode(a.face, level, a.x, a.y, false);
        if (!parent && !this.beyondHorizonForAddress(a.face, level, a.x, a.y)) {
          parent = this.findNode(a.face, level, a.x, a.y, true);
        }
        a.tile = parent;
      }
      if (!parent || this.beyondHorizon(parent)) continue;
      const until = this._frame + 2;
      for (let owner = parent; owner && !(owner.forceSplitUntil >= until); owner = owner.parent) {
        owner.forceSplitUntil = until;
      }
      if (!parent.children && parent.level < this._levelCap) this.createChildren(parent);
    }
  }

  balancePeersReady(node) {
    if (node.level < 1) return true;
    const level = node.level-1;
    for (const a of this.balanceNeighbours(node)) {
      let parent = a.tile;
      if (!parent || parent.dead) parent = a.tile = this.findNode(a.face, level, a.x, a.y, false);
      if (parent ? this.beyondHorizon(parent) : this.beyondHorizonForAddress(a.face,level,a.x,a.y)) continue;
      if (!parent?.splitActive) return false;
    }
    return true;
  }

  // Lock chunk perimeter vertices to match coarser (L-1) or morphing
  // neighbours along shared edges and corners so mixed-LOD boundaries are
  // watertight without vertical skirts.
  syncVisibleEdgeMorphs() {
    // At a given level only the eight adjacent tiles can observe a change.
    // Re-resolve dead links after merges, including changes on cube seams.
    const epoch = this.edgeEpoch = (this.edgeEpoch ?? 0) + 1;
    const peer = (node,i) => {
      const peers = node.edgePeers ??= new Array(8);
      let nb = peers[i];
      if (!nb || nb.dead) {
        const addr = i < 4 ? cardinalNeighbourAddress(node.face, i, node.level, node.ix, node.iy)
          : this.diagonalNeighbourAddress(node.face, node.level, node.ix, node.iy, i & 1 ? 1 : -1, i & 2 ? 1 : -1);
        if (!addr) return null;
        nb = this.findNode(addr.face, node.level, addr.ix, addr.iy, false);
        if (!node.dead) peers[i] = nb;
      }
      return nb;
    };
    const applyNode = (node) => {
      if (!node || node.edgeEpoch === epoch) return;
      node.edgeEpoch = epoch;
      if (node.mesh?.visible && node.level > 0) {
        const attribute = node.mesh.geometry?.getAttribute('aLodMorph');
        if (attribute) {
          const base = node.morph;
          // Keep the address resolution, never the state. Splits, fades and
          // reappearing neighbours must still affect this very frame.
          const neighbourState = (i) => {
            const nb = peer(node,i);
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

          const geometry = node.mesh.geometry;
          if (geometry.groundEdges) {
            // Different levels, a moving corner, or an unresolved neighbour
            // still need the skirt. A fixed shared edge does not.
            const changing = (s0 || c00 || c10 ? 1 : 0) | (s1 || c01 || c11 ? 2 : 0)
              | (s2 || c00 || c01 ? 4 : 0) | (s3 || c10 || c11 ? 8 : 0);
            let mask = 0;
            for (let i = 0; i < geometry.groundEdges.length; i++) {
              if (changing & (1 << geometry.groundEdges[i])) mask |= 1 << i;
            }
            geometry.groundSkirts = mask;
          }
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
            if (attribute.isTerrainMorph) attribute.setShape(node._appliedMorph);
            else expandMorph(attribute.array, N, node.skirtSrc, node._appliedMorph);
            attribute.needsUpdate = true;
          }
        }
      }
    };
    for (const node of this.edgeChanges) {
      if (node.level === 0) continue;
      applyNode(node);
      for (let i=0; i<8; i++) applyNode(peer(node,i));
      if (node.dead) node.edgePeers = null;
    }
  }

  disposeChildren(node) {
    if (node.splitActive && !this.planet.noMorph) this.edgeChanges.add(node);
    for (const c of node.children) {
      if (c.mesh?.visible && !this.planet.noMorph) this.edgeChanges.add(c);
      c.balance = null;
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

  get parallelSampling() {
    return !prefetch.failed && prefetch.slots.length >= 4 && this.sampleHits > 0;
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
    const N = p.gridCellsAtLevel ? p.gridCellsAtLevel(node.level) : p.gridCells || GRID_CELLS;
    const hasMorph = node.level > 0 && !p.noMorph;
    const parent = node.parent?.mesh && {
      cells: node.parent.gridCells, center: node.parent.mesh.position,
      attributes: node.parent.mesh.geometry.attributes, diagonals: node.parent.mesh.geometry.ridgeDiagonals,
    };
    const grid = prefetch.take(node);
    if (!grid && node.level > 0 && node.lod) this.sampleMisses++;
    const payload = grid?.vertices ?? (yield* buildVertices(p, node, N, parent, grid, this.boundaries, grid ? null : prefetch.rims(node, N)));
    const { relativePositions, normals, edges, skirtEdgeIds, maxMorphHeightDelta, maxMorphDelta,
      minHeight, maxHeight, maxBakedDepth } = payload;
    const total = relativePositions.length / 3;
    const topology = yield* gridTopology(N, skirtEdgeIds);
    const geo = new THREE.BufferGeometry();
    if (payload.shadow) setInterleavedAttributes(geo, payload.shadow);
    setInterleavedAttributes(geo, payload);
    geo.setAttribute('position', new THREE.BufferAttribute(relativePositions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    const bands = (payload.shadow || p.bakeDepth) && N >= 16;
    const lodMorphAttribute = bands ? new TerrainMorphAttribute(total, N, edges, node.morph)
      : new THREE.BufferAttribute(new Float32Array(total).fill(node.morph), 1);
    lodMorphAttribute.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aLodMorph', lodMorphAttribute);
    if (p.bakeDepth) {
      // Ocean grids at the same resolution and level have identical immutable
      // shell flags and spacing. Keep the WebGL handles local to each VAO.
      const flags = this.shellFlags ??= new Map();
      const spacing = this.shellSpacing ??= new Map();
      if (!flags.has(total)) flags.set(total, new Float32Array(total));
      geo.setAttribute('aNearPatchPass', new THREE.BufferAttribute(flags.get(total), 1));
      const waterCellMetres = (Math.PI / 2) * p.R / (N * 2 ** node.level);
      const key = total + '/' + waterCellMetres;
      if (!spacing.has(key)) spacing.set(key, new Float32Array(total).fill(waterCellMetres));
      geo.setAttribute('aWaterCell', new THREE.BufferAttribute(spacing.get(key), 1));
    }
    // Three owns its wrapper per geometry (WebGL disposes it with the VAO).
    // The native renderer can share the immutable index across all tiles.
    if (payload.diagonals) {
      const indices = topology.array.slice();
      geo.ridgeDiagonals = payload.diagonals;
      for (let i = 0; i < payload.diagonals.length; i++) {
        if (!payload.diagonals[i]) continue;
        // abc, bdc -> abd, adc. All four edges and skirts are unchanged.
        indices[i * 6 + 2] = indices[i * 6 + 4];
        indices[i * 6 + 3] = indices[i * 6];
      }
      geo.setIndex(new THREE.BufferAttribute(indices, 1));
    } else {
      geo.setIndex(new THREE.BufferAttribute(topology.array, 1));
      geo.index.gridTopology = topology;
    }
    if (payload.groundBlocks && bands) {
      geo.groundBlocks = payload.groundBlocks;
      geo.groundSkirts = (1 << skirtEdgeIds.length) - 1;
      if (skirtEdgeIds.length) geo.groundEdges = skirtEdgeIds;
      // Preserve the topology used for parent interpolation. The immutable
      // index is shared, except where a tile has chosen its own diagonals.
      if (payload.diagonals) geo.index.array = groundOrder(geo.index.array);
      else {
        const ordered = topology.ordered ??= new THREE.BufferAttribute(groundOrder(topology.array), 1);
        geo.index.array = ordered.array;
        geo.index.gridTopology = ordered;
      }
    }
    geo.isStreamedGrid = true;
    if (bands) geo.gridMorph = { topology, cells: N, skirt: edges };
    if (payload.bounds) {
      geo.boundingSphere = new THREE.Sphere(new THREE.Vector3().fromArray(payload.bounds), payload.bounds[3]);
    } else geo.computeBoundingSphere();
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
    if (!p.depthField) mesh.userData.lodPeak = maxMorphHeightDelta;
    node.crest = !!p.alpineStrength && maxHeight - p.landDatum > p.ridgeAmp*.32
      && maxHeight - minHeight > node.size*.33;
    node.rangeRidge = !!p.alpineStrength && node.size / N >= 85 && node.size / N <= 400
      && maxHeight - p.landDatum > p.ridgeAmp * .44 && maxHeight - minHeight > node.size * .12;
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
    prefetch.forget(this);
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
    this.edgeChanges.clear();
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
      reused: this.sampleReuses,
      synchronous: this.sampleMisses,
      levels,
      visibleLevels,
    };
  }
}
