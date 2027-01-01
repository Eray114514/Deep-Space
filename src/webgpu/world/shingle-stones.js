import { download } from '../../binary-asset.js';
// The stones of river bars and shingle beaches round about the eye, each drawn
// as a thing. Which there are and where is the ground's own business
// (shingle-bed.js): the picture that it shows further off and under the water is
// of these very stones, so that one comes out of it in its place and goes back.
//
// Here the ground is looked at, tile by tile: how high it is drawn and how it
// leans, and how it lies to the river. The graphics card does the rest
// (shingle-stones-wgsl.js).
//
// Both have to be of one mind on where there are stones: the ground leaves out
// of its picture those that are to stand on it, and shows only the shade under
// them. Whether a beach is of stones hangs on how steep it is, so that this is
// read off the very mesh that is drawn, as its shader does.
import * as THREE from 'three';
import { domeOf, GRAVEL, SHINGLE_DIRECTORY, SHINGLE_SHOWN, SHINGLE_TILE, shingleBed, stonyBeach, unpackStones } from '../../shingle-bed.js';
import { HEAD, HEAP, HEAP_SIDE, heapWord, HEAPS, NODES, PLACE, RUN, STONES_SHOWN, TILES as SLOTS } from './shingle-stones-wgsl.js';
import { barHeaps } from '../../ground-feet.js';
import { looseAt } from '../../ground-heaps.js';
import { snowThere } from '../../rock-paint.js';
import { floodLine } from '../../landform/channel.js';
import { shingleMaterial } from './materials/shingle-wgsl.js';
import { landColours } from './materials/land-cover-wgsl.js';
import { LAND } from '../../landform/palette.js';
import { terrainScanChart, SCAN_SCALES } from '../../terrain-detail-frame.js';
import { fieldFootprints } from '../../vegetation/plant-footprints.js';
import { directionToCubeFaceUV } from '../../quadtree.js';

const REACH = 30, ABOVE = 45;    // metres about the eye; metres over the ground
const AHEAD = 42;                // ground is looked at from so far off, in what time is left, so that no stone comes up before one's feet
const BURIED = 0.6;              // where so much of the ground is under snow, all its stones are
const CLEAR = 3.5;               // and none lie on what stands so far over the floods, away from the water
const REBASE = 60, LOOK_AGAIN = 0.8;
// From how wide on the retina a stone has the finer meshes: half its width over its distance
const FINE = [0.030, 0.0095], DOMES = [[22, 6, 3], [12, 4, 2], [7, 2, 1]];
const CORNER = SHINGLE_TILE * Math.SQRT1_2 + 0.15;

let stones = null, missing = false;
async function load(owner) {
  if (stones || missing) return;
  const { signal } = owner.downloads;
  try {
    const bytes = await download(SHINGLE_DIRECTORY + 'stones.bin', {
      signal, show: view => owner.nearBank && view.planet === owner.planet && view.altitude < ABOVE,
    });
    if (!signal.aborted) stones = unpackStones(new Uint16Array(bytes));
  } catch (error) {
    if (signal.aborted) return;
    missing = true;
    console.warn('shingle:', error.message);
  }
}

// What all worlds of a device share
const kits = new WeakMap();
function kitOf(device) {
  let kit = kits.get(device); if (kit) return kit;
  kits.set(device, kit = {}); const module = device.createShaderModule({ label: 'stones shown', code: STONES_SHOWN });
  module.getCompilationInfo().then((info) => { for (const m of info.messages) if (m.type === 'error') console.error(`stones shown ${m.lineNum}:${m.linePos} ${m.message}`); });
  device.createComputePipelineAsync({ label: 'stones shown', layout: 'auto', compute: { module, entryPoint: 'main' } }).then((pipeline) => { kit.show = pipeline; }, (error) => console.error('stones shown:', error.message));
  kit.pool = device.createBuffer({ label: 'stones', size: stones.words.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(kit.pool, 0, stones.words);
  return kit;
}

const _p = new THREE.Vector3(), _phases = SCAN_SCALES.map(() => new THREE.Vector4()), _frame = new THREE.Matrix3();
// the first of a falling row that is no more than `least`
function from(widths, least) { let a = 0, b = widths.length; while (a < b) { const m = (a + b) >> 1; if (widths[m] > least) a = m + 1; else b = m; } return a; }

// The ground as it is drawn in a direction, after its height there has been
// asked for with `_seen`: how steep, and how high by its own account, as the
// shader has the two of the three points about it.
// (what is far too low and too warm for any need not be asked twenty questions)
const snowOn = (planet, up, h) => {
  const lat = planet.beltAt(up), line = planet.snowLineAt(lat), high = h - planet.seaLevel;
  return high - line < -0.25 * planet.hAmp && lat + 0.05 + 0.1 * high / line < planet.pal.capLat - 0.02 ? 0 : snowThere(planet, _snow.copy(up));
};
const _snow = new THREE.Vector3();
// What is low and flat behind a coast counts as so high over the sea (land-cover-wgsl.js)
const shoreOf = (g, seaLevel) => (g.h > seaLevel ? g.shore : -1e3);
const _seen = { track: true, node: null }, _face = {}, _lie = { tilt: 0, high: 0 };
export function drawnLie(dir, node, out) {
  const { ridgeDiagonals, attributes: { normal, aNormalDelta, aSurfaceHeight, aLodMorph } } = node.mesh.geometry, n = node.gridCells, { u, v } = directionToCubeFaceUV(dir, _face);
  const x = Math.min(n, Math.max(0, (u - node.u0) / (node.u1 - node.u0) * n)), y = Math.min(n, Math.max(0, (v - node.v0) / (node.v1 - node.v0) * n)), i = Math.min(n - 1, Math.floor(x)), j = Math.min(n - 1, Math.floor(y)), s = x - i, t = y - j, a = j * (n + 1) + i, d = a + n + 2;
  let X = 0, Y = 0, Z = 0; out.high = 0;
  const point = (k, share) => {
    const m = aLodMorph ? aLodMorph.getX(k) : 0, p = normal.getX(k) + (m && aNormalDelta ? aNormalDelta.getX(k) * m : 0), q = normal.getY(k) + (m && aNormalDelta ? aNormalDelta.getY(k) * m : 0), r = normal.getZ(k) + (m && aNormalDelta ? aNormalDelta.getZ(k) * m : 0), l = share / Math.hypot(p, q, r);
    X += p * l; Y += q * l; Z += r * l; out.high += share * (aSurfaceHeight.getX(k) + aSurfaceHeight.getY(k) * m);
  };
  if (ridgeDiagonals?.[j * n + i]) { point(a, 1 - Math.max(s, t)); point(s > t ? a + 1 : d - 1, Math.abs(s - t)); point(d, Math.min(s, t)); }
  else if (s + t <= 1) { point(a, 1 - s - t); point(a + 1, s); point(d - 1, t); } else { point(a + 1, 1 - t); point(d, s + t - 1); point(d - 1, 1 - s); }
  const level = Math.max(0.05, (X * dir.x + Y * dir.y + Z * dir.z) / Math.hypot(X, Y, Z)); out.tilt = Math.sqrt(Math.max(0, 1 - level * level)) / level; return out;
}

export class ShingleStones {
  static suits(planet) { return Boolean(planet?.landform && planet.hasLiquid && !planet.pal?.mineral && (planet.type === 'lush' || planet.type === 'ocean')); }

  constructor(planet) {
    this.planet = planet; this.tiles = new Map(); this.shown = []; this.about = []; this.free = Array.from({ length: SLOTS }, (_, i) => SLOTS - 1 - i);
    this.heaps = new Map(); this.heapSlots = Array.from({ length: HEAPS }, (_, i) => HEAPS - 1 - i); this.heaped = 0;
    this.places = new Float32Array(4 * (HEAD + SLOTS * PLACE + HEAPS * HEAP)); this.runs = new Uint32Array(4 * 1024); this.origin = null; this.epoch = performance.now(); this.born = -1e3;
    // what vegetation-visibility.js asks of one who shows plants
    this.cut = 0; this.full = 1; this.power = 1; this.fade = 0; this.end = REACH; this.spans = DOMES.map(() => ({ first: 0, runs: 0, trees: 0 }));
    this.field = { planet, radius: REACH, origin: new THREE.Vector3(), revision: 0, contactReach: 0 };
    const land = landColours(planet.pal ?? {}), of = (name) => land[LAND.findIndex(([n]) => n === name)], tone = of('dark').clone().lerp(of('pale'), 0.6), light = Math.max(0.01, 0.2126 * tone.x + 0.7152 * tone.y + 0.0722 * tone.z);
    this.chart = { uFrame: { value: new THREE.Matrix3() }, uPlot: { value: new THREE.Vector3() }, uCamL: { value: new THREE.Vector3() }, uTint: { value: tone.multiplyScalar(0.35 / light).addScalar(0.65) } };
    const material = this.material = shingleMaterial(this.chart);
    this.meshes = DOMES.map((rings, tier) => {
      const { points, index } = domeOf(...rings), geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(points, 3)).setIndex(new THREE.BufferAttribute(index, 1));
      geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1); const mesh = new THREE.InstancedMesh(geometry, material, 1);
      mesh.name = 'shingle:' + tier; mesh.visible = mesh.frustumCulled = mesh.castShadow = false; mesh.receiveShadow = true;
      Object.assign(mesh.userData, { vegetationKind: 'stone', distant: this, treePick: tier, stageScale: [1, 1, 1, 1] }); planet.group.add(mesh); return mesh;
    });
    this.downloads = new AbortController();
    load(this);
  }

  open() {
    if (this.device) return Boolean(this.kit.show);
    const { device } = this.planet.terrainMaterial?.userData.wgslWorld?.ground ?? {}; if (!device || !stones) return false;
    this.kit = kitOf(device); this.device = device; this.pool = this.kit.pool;
    this.placed = device.createBuffer({ label: 'tiles of shingle', size: this.places.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    return false;
  }

  hide() { for (const mesh of this.meshes) mesh.visible = false; }

  /** eye: from the middle of the planet; budget: milliseconds for looking at new ground */
  update(eye, alt, budget = 1.5, spare = 0.5) {
    // A meadow on a world with rivers doesn't need a beach warning. Use
    // the same bank and shoreline tests as the tiles while the file is due.
    if (!stones && !missing && alt <= ABOVE && (!this.checked || this.checked.distanceToSquared(eye) > 100)) {
      (this.checked ??= new THREE.Vector3()).copy(eye);
      const g = this.planet.groundAt(_p.copy(eye).normalize()), sea = this.planet.seaLevel;
      this.nearBank = g.marsh <= 0.2 && ((g.river < 60 + REACH && g.rel > -2 && g.rel < 4)
        || Math.abs(Math.max(g.h - sea, shoreOf(g, sea)) - 2.5) <= 4.5);
    }
    if (alt > ABOVE || !this.planet.lod?.renderedRadiusAt || !this.open()) { this.hide(); return; }
    const { chart, tiles } = this; terrainScanChart(eye, _frame, _phases, null); const e = _frame.elements;
    if (!this.axes || Math.abs(this.axes[8] - e[8]) + Math.abs(this.axes[7] - e[7]) + Math.abs(this.axes[6] - e[6]) > 1e-7) { this.axes = [...e]; this.origin = null; for (const tile of tiles.values()) this.drop(tile); tiles.clear(); }
    if (!this.origin || this.origin.distanceTo(eye) > REBASE) this.rebase(eye);
    chart.uCamL.value.copy(eye).sub(this.origin);
    const [tx, ty, tz, bx, by, bz] = this.axes, u = eye.x * tx + eye.y * ty + eye.z * tz, v = eye.x * bx + eye.y * by + eye.z * bz;
    if (!this.at || Math.hypot(u - this.at[0], v - this.at[1]) > LOOK_AGAIN) this.look(u, v);
    // What has not been looked at yet, or where the ground is drawn in another way
    // since, finer or coarser as one goes: the nearest first
    if (this.heaped !== barHeaps.version) this.heapUp();
    const start = performance.now();
    for (const tile of this.about) if (!this.holds(tile) && (!this.build(tile) || performance.now() - start > (tile.away < REACH ? budget : spare))) break;
    // Those of a tile that is new rise out of their picture
    if (this.now() - this.born < 1) { this.places[7] = this.now(); this.device.queue.writeBuffer(this.placed, 16, this.places, 4, 4); }
    this.field.origin.copy(this.origin); fieldFootprints(this.field);
    for (const mesh of this.meshes) { mesh.position.copy(this.origin); mesh.count = 1; mesh.visible = this.shown.length > 0; }
  }

  now() { return (performance.now() - this.epoch) / 1000; }

  rebase(eye) {
    const { places, chart } = this, [tx, ty, tz, bx, by, bz, nx, ny, nz] = this.axes; const o = this.origin = eye.clone(); this.field.revision++;
    this.base = [o.x * tx + o.y * ty + o.z * tz, o.x * bx + o.y * by + o.z * bz, o.x * nx + o.y * ny + o.z * nz];
    const wrap = (metres) => { const t = metres / SHINGLE_TILE; return t - 1024 * Math.floor(t / 1024); }, plot = this.base.map(wrap);
    places.set([tx, ty, tz, this.planet.R, bx, by, bz, this.now(), nx, ny, nz, 0, ...plot, 0]); chart.uFrame.value.fromArray(this.axes); chart.uPlot.value.fromArray(plot);
    this.device.queue.writeBuffer(this.placed, 0, places, 0, 4 * HEAD); for (const [heap, slot] of this.heaps) this.sendHeap(heap, slot); for (const tile of this.shown) this.send(tile);
  }

  // What is heaped against the great stones (ground-heaps.js), for those that lie on it
  heapUp() {
    const { heaps, heapSlots } = this; this.heaped = barHeaps.version;
    for (const [heap, slot] of heaps) if (barHeaps.held.get(heap.rock) !== heap) { heapSlots.push(slot); heaps.delete(heap); }
    for (const heap of barHeaps.held.values()) if (!heaps.has(heap) && heapSlots.length) { const slot = heapSlots.pop(); heaps.set(heap, slot); this.sendHeap(heap, slot); }
    for (const tile of this.tiles.values()) { const { on } = tile; if (tile.slot < 0) { tile.on = null; continue; } this.heapsOn(tile); if (on?.some((slot, k) => slot !== tile.on[k])) this.send(tile); }
  }

  // The heaps that a tile has a part of, the four nearest to it
  heapsOn(tile) {
    const { axes: [tx, ty, tz, bx, by, bz] } = this, S = SHINGLE_TILE, near = [];
    for (const [{ foot, u, v, from, cell, na, nb }, slot] of this.heaps) {
      _p.copy(foot).addScaledVector(u, from[0] + (na - 1) * cell / 2).addScaledVector(v, from[1] + (nb - 1) * cell / 2); const s = _p.x * tx + _p.y * ty + _p.z * tz - tile.x * S, t = _p.x * bx + _p.y * by + _p.z * bz - tile.y * S;
      const gap = Math.hypot(Math.max(0, -s, s - S), Math.max(0, -t, t - S)); if (gap < Math.hypot(na - 1, nb - 1) * cell / 2) near.push([gap, slot + 1]);
    }
    near.sort((a, b) => a[0] - b[0]); tile.on = [0, 1, 2, 3].map((k) => near[k]?.[1] ?? 0);
  }

  sendHeap(heap, slot) {
    const { places, origin } = this, first = 4 * (HEAD + SLOTS * PLACE + slot * HEAP), { foot, u, v, from, cell, na, nb, high } = heap, last = HEAP_SIDE - 1; _p.copy(foot).addScaledVector(u, from[0]).addScaledVector(v, from[1]).sub(origin);
    places.set([_p.x, _p.y, _p.z, last / (na - 1) / cell, u.x, u.y, u.z, last / (nb - 1) / cell, v.x, v.y, v.z, 0], first);
    for (let j = 0, k = first + 12; j <= last; j++) for (let i = 0; i <= last; i++, k++) {
      const x = i / last * (na - 1), y = j / last * (nb - 1), p = Math.min(na - 2, Math.floor(x)), q = Math.min(nb - 2, Math.floor(y)), s = x - p, t = y - q, n = q * na + p;
      places[k] = heapWord((high[n] * (1 - s) + high[n + 1] * s) * (1 - t) + (high[n + na] * (1 - s) + high[n + na + 1] * s) * t, looseAt(heap, n) - 5);
    }
    this.device.queue.writeBuffer(this.placed, 4 * first, places, first, 4 * HEAP);
  }

  // Which tiles lie about the eye, the nearest first, and those one looks at before the others
  look(u, v) {
    const { tiles } = this, S = SHINGLE_TILE, X = Math.floor(u / S), Y = Math.floor(v / S), n = Math.ceil(AHEAD / S), stamp = this.stamp = (this.stamp ?? 0) + 1, about = this.about = []; this.at = [u, v];
    const { x: fx = 0, y: fy = 0, z: fz = 0 } = this.planet.lod.viewForward ?? {}, [tx, ty, tz, bx, by, bz] = this.axes, fu = 0.5 * (fx * tx + fy * ty + fz * tz), fv = 0.5 * (fx * bx + fy * by + fz * bz);
    for (let y = Y - n; y <= Y + n; y++) for (let x = X - n; x <= X + n; x++) {
      const away = Math.hypot((x + 0.5) * S - u, (y + 0.5) * S - v); if (away > AHEAD) continue;
      const key = x * 4194304 + y; let tile = tiles.get(key); if (!tile) tiles.set(key, tile = { key, x, y, bed: shingleBed(x, y), slot: -1, over: [], ground: null });
      tile.away = away; tile.due = Math.max(0, away - REACH) * 100 + away - fu * ((x + 0.5) * S - u) - fv * ((y + 0.5) * S - v); tile.seen = stamp; about.push(tile);
    }
    for (const tile of tiles.values()) if (tile.seen !== stamp && Math.hypot((tile.x + 0.5) * S - u, (tile.y + 0.5) * S - v) > AHEAD + 2 * S) { this.drop(tile); tiles.delete(tile.key); }
    about.sort((a, b) => a.due - b.due);
  }

  // Whether the ground it was looked at on is still the one that is drawn
  holds({ over }) {
    for (let k = 0; k < over.length; k += 2) { const { mesh } = over[k]; if (!mesh?.visible || mesh.geometry.attributes.aLodMorph?.version !== over[k + 1]) return false; }
    return over.length > 0;
  }

  drop(tile) { if (tile.slot < 0) return; this.free.push(tile.slot); tile.slot = -1; this.shown.splice(this.shown.indexOf(tile), 1); }

  // A place of the chart on the ground as it is drawn: how high along the chart's axis; _p becomes the way there, _seen what is drawn
  high(u, v, w) {
    const { planet } = this, [tx, ty, tz, bx, by, bz, nx, ny, nz] = this.axes;
    for (let k = 0; k < 2; k++) {
      _p.set(u * tx + v * bx + w * nx, u * ty + v * by + w * ny, u * tz + v * bz + w * nz).normalize();
      _seen.node = null; const r = planet.lod.renderedRadiusAt(_p, _seen) ?? planet.R + Math.max(planet.height(_p, planet.fullMaxFreq), planet.seaLevel); w = Math.sqrt(Math.max(0, r * r - u * u - v * v));
    }
    return w;
  }

  // Whether there are stones on it, and how they stand. No answer where no ground is drawn yet.
  build(tile) {
    const { planet } = this, { seaLevel } = planet, S = SHINGLE_TILE, last = NODES - 1, u = tile.x * S, v = tile.y * S, over = tile.over; over.length = 0;
    const drawn = () => { const { node } = _seen; if (!node) { over.length = 0; return false; } if (!over.includes(node)) over.push(node, node.mesh.geometry.attributes.aLodMorph?.version); return true; };
    let w = this.high(u + S / 2, v + S / 2, tile.w ?? this.base[2]); if (!drawn()) return false;
    // (one question tells that neither a river nor the sea is anywhere near. While the
    // ground is drawn far too high or too low, seen along the chart that is another place.)
    if (!(Math.abs(w - tile.w) < 0.25)) { const g = planet.groundAt(_p); tile.w = w; tile.beach = g.river > 62; tile.dry = g.marsh > 0.2 || (!tile.beach && g.river > 2.5 * SHINGLE_TILE && g.rel > floodLine(g.river) + CLEAR) || (tile.beach && Math.abs(Math.max(g.h - seaLevel, shoreOf(g, seaLevel)) - 2.5) > 4.5); tile.ground = tile.shores = null; tile.snow = tile.dry ? 0 : snowOn(planet, _p, g.h); tile.dry ||= tile.snow > BURIED; }
    const { beach } = tile, asked = !beach && tile.ground, ground = tile.ground ?? new Float64Array(4 * NODES * NODES), falls = asked ? tile.falls : []; let some = false, sea = asked ? tile.sea : 0;
    if (!tile.dry) for (let j = 0, o = 0; j <= last; j++) for (let i = 0; i <= last; i++, o += 4) {
      w = this.high(u + S * i / last, v + S * j / last, w); if (!drawn()) return false;
      const { tilt, high } = drawnLie(_p, _seen.node, _lie), corner = i % last === 0 && j % last === 0; ground[o] = w; ground[o + 3] = tilt;
      if (beach) {
        const shores = tile.shores ??= new Float64Array(NODES * NODES).fill(NaN); if (Number.isNaN(shores[o / 4])) shores[o / 4] = shoreOf(planet.groundAt(_p), seaLevel);
        const h = Math.max(high - seaLevel, shores[o / 4]); ground[o + 1] = h; ground[o + 2] = 0.5 * h / Math.max(tilt, 0.03); sea += h / (NODES * NODES); if (corner) falls.push(0);
        some ||= h > -1.6 && tilt < 0.46 && stonyBeach(planet, _p.x * planet.R, _p.y * planet.R, _p.z * planet.R, h, tilt) > 0.06;
        continue;
      }
      if (!asked) { const g = planet.groundAt(_p); ground[o + 1] = g.rel; ground[o + 2] = g.marsh > 0.2 ? 99 : g.river; sea += (g.h - seaLevel) / (NODES * NODES); if (corner) falls.push(g.fall ?? 0); }
      const rel = ground[o + 1], river = ground[o + 2]; some ||= river < 60 && rel > -0.16 && rel < 0.86 + 0.018 * Math.min(45, Math.max(0, river)) && tilt < 0.40;
    }
    tile.ground = ground; tile.falls = falls; tile.sea = sea;
    if (!some || (!beach && sea < 0.3)) { this.drop(tile); return true; }
    if (tile.slot < 0) { if (!this.free.length) return true; tile.slot = this.free.pop(); this.shown.push(tile); tile.born = this.born = this.now(); }
    this.send(tile); return true;
  }

  send(tile) {
    if (!tile.on) this.heapsOn(tile);
    const { places, base } = this, S = SHINGLE_TILE, first = 4 * (HEAD + tile.slot * PLACE), nodes = first + 16, { ground } = tile, wrap = (t) => ((t % 1024) + 1024) % 1024;
    places.set([tile.x * S - base[0], tile.y * S - base[1], wrap(tile.x), wrap(tile.y), tile.snow, tile.sea, tile.beach ? 1 : 0, tile.born, ...tile.falls, ...tile.on], first); let low = Infinity, high = -Infinity;
    for (let o = 0; o < ground.length; o += 4) { const w = ground[o] - base[2]; places[nodes + o] = w; for (let k = 1; k < 4; k++) places[nodes + o + k] = ground[o + k]; low = Math.min(low, w); high = Math.max(high, w); }
    tile.middle = (low + high) / 2; tile.radius = Math.hypot(CORNER, (high - low) / 2 + 0.1);
    this.device.queue.writeBuffer(this.placed, 4 * first, places, first, 4 * PLACE);
  }

  // The runs of stones of each mesh that a camera may see: of every tile the
  // widest first, down to those that are too small there to stand for themselves
  gather(clip, wide, origin, eye) {
    const { spans, axes, base } = this, S = SHINGLE_TILE, [tx, ty, tz, bx, by, bz, nx, ny, nz] = axes, lists = this.lists ??= spans.map(() => []); let count = 0;
    for (const list of lists) list.length = 0; spans.forEach((span) => { span.trees = 0; });
    for (const tile of this.shown) {
      const u = (tile.x + 0.5) * S - base[0], v = (tile.y + 0.5) * S - base[1], w = tile.middle, r = tile.radius, x = u * tx + v * bx + w * nx, y = u * ty + v * by + w * ny, z = u * tz + v * bz + w * nz;
      const away = Math.hypot(x - eye[0], y - eye[1], z - eye[2]), cw = clip[3] * x + clip[7] * y + clip[11] * z + clip[15] + wide[3] * r;
      if (Math.abs(clip[0] * x + clip[4] * y + clip[8] * z + clip[12]) > cw + wide[0] * r || Math.abs(clip[1] * x + clip[5] * y + clip[9] * z + clip[13]) > cw + wide[1] * r) continue;
      if (clip[2] * x + clip[6] * y + clip[10] * z + clip[14] < -wide[2] * r) continue;
      for (let gravel = 0; gravel < 2; gravel++) {
        const { first, widths } = stones.beds[gravel ? GRAVEL : tile.bed], end = from(widths, SHINGLE_SHOWN * Math.max(0, away - r)); let at = 0;
        for (let tier = 0; tier < spans.length && at < end; tier++) {
          const to = tier < FINE.length ? Math.min(end, from(widths, FINE[tier] * away)) : end; spans[tier].trees += to - at;
          for (; at < to; at += RUN) lists[tier].push(first + at, Math.min(RUN, to - at), tile.slot, gravel); at = to;
        }
      }
    }
    for (let tier = 0; tier < spans.length; tier++) {
      const span = spans[tier], list = lists[tier]; span.first = count; span.runs = list.length / 4;
      if (4 * count + list.length > this.runs.length) { const more = new Uint32Array(2 * (4 * count + list.length)); more.set(this.runs); this.runs = more; }
      this.runs.set(list, 4 * count); count += span.runs;
    }
    if (count) {
      if (!this.listed || this.listed.size < this.runs.byteLength) { this.listed?.destroy(); this.listed = this.device.createBuffer({ label: 'stones in view', size: this.runs.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }); }
      this.device.queue.writeBuffer(this.listed, 0, this.runs, 0, 4 * count);
    }
    return spans;
  }

  dispose() {
    this.downloads.abort();
    for (const mesh of this.meshes) { mesh.removeFromParent(); mesh.geometry.dispose(); mesh.dispose(); }
    this.material.dispose(); this.placed?.destroy(); this.listed?.destroy(); this.placed = this.listed = this.device = null; this.tiles.clear(); this.shown.length = 0;
  }
}
