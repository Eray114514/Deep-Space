// The drainage graph lives on the whole sphere. Regional terrain and workers
// need only its compact reaches, never a solve per tile or a camera-local seed.
import { clamp, frequencyBlend, smoothstep } from './noise.js';
import { cubeFaces } from './terrain-grid.js';

export const REACH_STRIDE = 13;
const flowRate = area => Math.min(1, Math.log2(area) * 0.175);
const lattices = new Map();

// Weld the integer cube before normalizing. Edges and corners have a single
// elevation, tributary count and outlet even when their faces stream apart.
function lattice(n) {
  if (lattices.has(n)) return lattices.get(n);
  const points = [], links = [], ids = new Map();
  const side = n + 1;
  const face = new Int32Array(side * side);
  const vertex = { set(x, y, z) {
    const key = ((x * n + n) * (2*n+1) + y * n + n) * (2*n+1) + z * n + n;
    if (ids.has(key)) return ids.get(key);
    const i = points.length, inv = 1 / Math.sqrt(x*x + y*y + z*z);
    points.push({ x: x*inv, y: y*inv, z: z*inv });
    links.push([]);
    ids.set(key, i);
    return i;
  } };
  for (const project of cubeFaces) {
    for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) {
      face[x + side*y] = project(2*x/n-1, 2*y/n-1, vertex);
    }
    for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) {
      const neighbours = links[face[x + side*y]];
      for (let j = Math.max(y-1,0); j <= Math.min(y+1,n); j++) {
        for (let i = Math.max(x-1,0); i <= Math.min(x+1,n); i++) {
          const other = face[i + side*j];
          if ((i !== x || j !== y) && !neighbours.includes(other)) neighbours.push(other);
        }
      }
    }
  }
  const graph = { points, links };
  lattices.set(n, graph);
  return graph;
}

// Priority flood from the sea. Inland depressions spill at the lowest pass.
// In dry climates allow local minima to terminate their own closed basins.
export function routeRunoff(links, heights, dry) {
  const count = heights.length, order = new Int32Array(count);
  const parent = new Int32Array(count).fill(-2);
  const spill = heights.slice(), heap = [];
  function push(v, outlet) {
    parent[v] = outlet;
    let k = heap.length;
    while (k > 0) {
      const p = (k-1) >> 1;
      if (spill[heap[p]] <= spill[v]) break;
      heap[k] = heap[p];
      k = p;
    }
    heap[k] = v;
  }
  let lowest = 0;
  for (let i = 0; i < count; i++) {
    if (heights[i] < heights[lowest]) lowest = i;
    if (dry ? links[i].every(j => heights[j] >= heights[i]) : heights[i] <= 0) push(i, -1);
  }
  if (!heap.length) push(lowest, -1);
  let next = 0;
  while (heap.length) {
    const i = heap[0], last = heap.pop();
    order[next++] = i;
    if (heap.length) {
      let k = 0;
      while (2*k+1 < heap.length) {
        let c = 2*k+1;
        if (c+1 < heap.length && spill[heap[c+1]] < spill[heap[c]]) c++;
        if (spill[last] <= spill[heap[c]]) break;
        heap[k] = heap[c];
        k = c;
      }
      heap[k] = last;
    }
    for (const j of links[i]) {
      if (parent[j] !== -2) continue;
      spill[j] = Math.max(heights[j], spill[i] + 0.01);
      push(j, i);
    }
  }
  const area = new Uint32Array(count).fill(1);
  const load = new Float32Array(count), deposit = new Float32Array(count);
  for (let k = count-1; k >= 0; k--) {
    const i = order[k], j = parent[i];
    if (j < 0) continue;
    area[j] += area[i];
    const drop = Math.max(0, heights[i] - (dry ? heights[j] : Math.max(0, heights[j])));
    const capacity = Math.sqrt(area[i]) * drop;
    // Breaks of slope leave fans below the steep source reaches.
    deposit[i] = Math.max(0, load[i] - capacity) * 0.65;
    load[j] += load[i] - deposit[i] + Math.min(800, drop) * 0.4;
  }
  return { parent, spill, area, deposit };
}

const bin = (x, n) => clamp(Math.floor((x+1)*n*0.5), 0, n-1);

export function buildDrainage(field) {
  const dry = !field.hasLiquid;
  const n = field.R >= 800000 ? 64 : field.R >= 180000 ? 32 : 16;
  const { points, links } = lattice(n);
  const step = 1.5 / n;
  const datum = dry ? field.landDatum : field.seaLevel;
  const heights = new Float64Array(points.length);
  // Called before installing the network, coastal survey and local bake.
  for (let i = 0; i < points.length; i++) heights[i] = field.height(points[i], n*2) - datum;
  const { parent, spill, area, deposit } = routeRunoff(links, heights, dry);
  // Match each reach's head to the strongest entering arm. A confluence
  // should widen downstream, and a spring should fade to a point.
  const upstream = new Uint32Array(points.length).fill(1);
  for (let i = 0; i < points.length; i++) {
    const j = parent[i];
    if (j >= 0) upstream[j] = Math.max(upstream[j], area[i]);
  }
  // Packed segment: origin xyz, chord xyz, inverse squared length, width,
  // discharge, fan, two spill elevations and discharge above the junction.
  // Entries address floats directly so sampling does not multiply by stride.
  const size = n/2, bins = new Array(size**3), reaches = [];
  const scale = field.R * step;
  const depth = Math.min((field.canyonAmp || field.hAmp*0.4) * 0.105, scale * 0.038);
  for (let i = 0; i < points.length; i++) {
    const j = parent[i];
    if (j < 0 || area[i] < 2) continue;
    const a = points[i], b = points[j];
    const dx = b.x-a.x, dy = b.y-a.y, dz = b.z-a.z;
    const discharge = flowRate(area[i]);
    const width = step * (0.15 + 0.24 * discharge);
    const fan = smoothstep(0.06, 0.75, deposit[i] / depth);
    const index = reaches.length;
    reaches.push(a.x, a.y, a.z, dx, dy, dz, 1/(dx*dx + dy*dy + dz*dz),
      width, discharge, fan, spill[i], Math.max(-depth, spill[j]), flowRate(upstream[i]));
    // Include all possible positions of the bent channel and its outer apron.
    const pad = width + step * 0.35;
    for (let z = bin(Math.min(a.z,b.z)-pad,size); z <= bin(Math.max(a.z,b.z)+pad,size); z++)
      for (let y = bin(Math.min(a.y,b.y)-pad,size); y <= bin(Math.max(a.y,b.y)+pad,size); y++)
        for (let x = bin(Math.min(a.x,b.x)-pad,size); x <= bin(Math.max(a.x,b.x)+pad,size); x++)
          (bins[x+size*(y+size*z)] ??= []).push(index);
  }
  const offsets = new Uint32Array(bins.length+1), entries = [];
  for (let i = 0; i < bins.length; i++) {
    if (bins[i]) entries.push(...bins[i]);
    offsets[i+1] = entries.length;
  }
  return { size, step, depth, offsets, entries: new Uint32Array(entries), reaches: new Float32Array(reaches) };
}

// Samples are in planet space, independent of cube face and grid level.
// The same bend moves all arms of a junction. Merge cuts by maximum depth
// so two tributaries cannot double the incision where they meet.
export function channelAt(field, dir) {
  const out = field._channel;
  if (out.x === dir.x && out.y === dir.y && out.z === dir.z && out.source === field.drainage) return out;
  if (out.source !== field.drainage) out.cell = -1;
  out.source = field.drainage;
  out.x = dir.x; out.y = dir.y; out.z = dir.z;
  const { size, step, offsets, entries, reaches } = field.drainage;
  out.valley = out.bed = out.fan = out.mouth = 0;
  const cell = bin(dir.x,size) + size*(bin(dir.y,size) + size*bin(dir.z,size));
  const start = offsets[cell], end = offsets[cell+1];
  if (start === end) return out;
  let x = dir.x, y = dir.y, z = dir.z;
  // A grid normally samples thousands of nearby points in the same bin.
  // Cache its local candidates. Reserve the entire warp (<= 0.35 step)
  // plus the cache radius so eviction/order can never alter an elevation.
  const local = out.local ??= [];
  if (cell !== out.cell || (x-out.cx)**2 + (y-out.cy)**2 + (z-out.cz)**2 > (step*0.09)**2) {
    out.cell = cell;
    out.cx = x; out.cy = y; out.cz = z;
    local.length = 0;
    for (let k = start; k < end; k++) {
      const i = entries[k];
      const margin = reaches[i+7] + step*0.44;
      const ax = x-reaches[i], ay = y-reaches[i+1], az = z-reaches[i+2];
      const dx = reaches[i+3], dy = reaches[i+4], dz = reaches[i+5];
      const t = clamp((ax*dx+ay*dy+az*dz)*reaches[i+6], 0, 1);
      const d2 = (ax-t*dx)**2 + (ay-t*dy)**2 + (az-t*dz)**2;
      if (d2 < margin*margin) local.push(i);
    }
  }
  if (!local.length) return out;
  const f = 1.15 / step;
  const sway = field.nA.noise(x*f, y*f+23, z*f) * 0.135;
  const bend = field.nD.noise(x*f*3.1+17, y*f*3.1, z*f*3.1) * 0.061;
  const twist = field.nB.noise(x*f-39, y*f, z*f) * 0.125;
  const a = sway+bend, b = twist-bend, c = (twist-sway+bend)*0.7;
  const warp = step * (0.32 / Math.sqrt(Math.max(0.32**2, a*a+b*b+c*c)));
  x += warp*a;
  y += warp*b;
  z += warp*c;
  const inv = 1 / Math.sqrt(x*x+y*y+z*z);
  x *= inv; y *= inv; z *= inv;
  for (let k = 0; k < local.length; k++) {
    const i = local[k];
    const ax = x-reaches[i], ay = y-reaches[i+1], az = z-reaches[i+2];
    const dx = reaches[i+3], dy = reaches[i+4], dz = reaches[i+5];
    const t = clamp((ax*dx+ay*dy+az*dz)*reaches[i+6], 0, 1);
    const width = reaches[i+7], flow = reaches[i+8];
    const d2 = (ax-t*dx)**2 + (ay-t*dy)**2 + (az-t*dz)**2;
    if (d2 >= width*width) continue;
    const d = Math.sqrt(d2) / width;
    const bank = 1 - smoothstep(0, 1, d);
    // Ice occupies a broad trough with a level floor and steep sides.
    const core = field.type === 'ice' ? 1 - smoothstep(0.13, 0.44+0.18*flow, d)
      : 1 - smoothstep(0, 0.13+0.16*flow, d);
    out.valley = Math.max(out.valley, bank * (0.27+0.73*flow));
    out.bed = Math.max(out.bed, core * (0.34+0.66*flow));
    out.fan = Math.max(out.fan, bank * (1-core) * reaches[i+9] * (1-t));
    // Continue a low outlet at every LOD. Constrain the upper end by
    // spill height and the incoming catchment, not local bank undulations.
    if (flow > 0.2 && field.hasLiquid) {
      const level = reaches[i+10]*(1-t) + reaches[i+11]*t;
      const flux = reaches[i+12]*(1-t) + flow*t;
      const taper = (1 - smoothstep(0.25, 0.74, level / field.drainage.depth))
        * smoothstep(0.175, 0.36, flux);
      if (taper <= 0) continue;
      const bar = field.nB.noise(x*f*7.1, y*f*7.1+3.4, z*f*7.1);
      const radius = step * (0.023 + 0.129*flux) * (1 + 0.39*bar) * taper;
      if (d2 < radius*radius) {
        const tidal = 1 - smoothstep(0.18, 1, d*width/radius);
        out.mouth = Math.max(out.mouth, tidal * smoothstep(0, 0.37, taper));
      }
    }
  }
  return out;
}

export function carveDrainage(field, dir, h, cap) {
  const { depth, step } = field.drainage;
  const delta = h - field.seaLevel;
  if (field.hasLiquid && delta < -depth) return h;
  const sample = channelAt(field, dir);
  if (!sample.valley) return h;
  const apron = frequencyBlend(2/step, cap);
  const incision = frequencyBlend(6/step, cap);
  const dry = !field.hasLiquid;
  let cut = depth * (apron * (0.47*sample.valley - 0.16*sample.fan) + incision * 0.65*sample.bed);
  if (field.crust?.living) {
    const upland = smoothstep(40, 1000, delta);
    const runoff = .65 + .85 * field.crust.rain;
    const floodplain = smoothstep(.03, .4, sample.valley) * (1 - smoothstep(.42, .92, sample.valley));
    const terrace = smoothstep(.05, .38, sample.bed) + smoothstep(.55, .82, sample.bed);
    cut += runoff * (upland * (depth*.6 + 190) * sample.valley * apron
      + (23 + 75*upland) * terrace * incision + floodplain * 24*apron);
  }
  if (dry) return h - cut * 1.9;
  // The planet has one liquid equipotential. High valleys remain land.
  // Only low reaches connected to an outlet can breach the shore.
  const upland = Math.max(0, delta);
  const trench = cut * upland / (upland + cut + 1e-6);
  return h - trench - sample.mouth * Math.max(0, delta - trench + depth*0.24)
    * (1-smoothstep(depth*0.69,depth*1.6,delta));
}
