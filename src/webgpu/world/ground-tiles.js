// The samples of the land's mesh, worked out by the card. They take a worker
// fifty milliseconds a tile and the mesh made of them four, so that a country
// come upon suddenly stood in coarse triangles for ten seconds and more. The
// card does the four tiles that a coarser one is broken up into at once. It is
// the landform of the pages (landform-wgsl.js), which is the CPU's own to a
// centimetre; what stands on the ground goes on asking the CPU.
import { cubeFaces, foldGap, rimOffset } from '../../terrain-grid.js';
import { BATCH, PAGE_BYTES, groundAtlas, groundView } from './ground-pages.js';
import { PAGE, RIM } from './ground-pages-wgsl.js';
import { SIDE, TILE_PASS, WORDS } from './ground-tiles-wgsl.js';

const HALF_PI = Math.PI / 2, SQUARE_BYTES = 256, SQUARE_WORDS = SIDE * SIDE * WORDS;
// Squares to one trip to the card, and trips on their way
export const SQUARES = Math.min(8, BATCH), TRIPS = 3;

const kits = new WeakMap();
function kitOf(device) {
  let kit = kits.get(device); if (kit) return kit;
  const atlas = groundAtlas(device), visibility = GPUShaderStage.COMPUTE;
  const layout = device.createBindGroupLayout({ label: 'ground tiles', entries: [
    { binding: 0, visibility, buffer: { hasDynamicOffset: true, minBindingSize: 32 } }, { binding: 1, visibility, buffer: {} }, { binding: 2, visibility, buffer: { type: 'storage' } },
  ] });
  const module = device.createShaderModule({ label: 'ground tiles', code: TILE_PASS });
  module.getCompilationInfo().then((info) => { for (const m of info.messages) if (m.type === 'error') console.error(`ground tiles ${m.lineNum}:${m.linePos} ${m.message}`); });
  kits.set(device, kit = { atlas, layout, pipeline: null, between: null, failed: false });
  const both = device.createPipelineLayout({ bindGroupLayouts: [atlas.layout, layout] });
  const pass = (label, entryPoint) => device.createComputePipelineAsync({ label, layout: both, compute: { module, entryPoint } });
  kit.ready = Promise.all([atlas.ready, pass('ground corners', 'corner'), pass('ground between', 'between')])
    .then(([, corner, between]) => { kit.between = between; kit.pipeline = corner; })
    .catch((error) => { kit.failed = true; console.error('ground tiles:', error.message); });
  return kit;
}

// The pages to a face that have such an angle within their own rim, to either side
const pagesTo = (angle) => (PAGE / 2 + RIM - 1) * HALF_PI / angle / PAGE;
const dir = { x: 0, y: 0, z: 0, set(x, y, z) { const inv = 1 / Math.sqrt(x * x + y * y + z * z); this.x = x * inv; this.y = y * inv; this.z = z * inv; } };
const around = new Float64Array(12);

// One tile of what the card has told of a square, as sampleGrid gives it. The
// slope along its rim is taken as it is inside, from the corners to either
// side: those past the rim are the next tile's own, which so has the same.
// Under a sea at the height `bed` nothing is asked but how deep it is.
export function tileOf(corners, at, { side, cells, face, u0, v0, cell, R, bed, fold }, x, y) {
  const n = cells, heights = new Float64Array((n + 1) ** 2);
  if (bed != null) {
    for (let j = 0, k = 0; j <= n; j++) for (let i = 0, o = at + WORDS * ((y * n + 1 + j) * side + x * n + 1); i <= n; i++, k++, o += WORDS) heights[k] = bed - corners[o];
    return { heights, lowland: null, extra: null, rim: null };
  }
  const lowland = new Float32Array(heights.length), extra = new Float32Array(heights.length * 4), rim = new Float64Array(12 * n);
  const first = at + WORDS * ((y * n + 1) * side + x * n + 1), row = WORDS * side, project = cubeFaces[face];
  for (let j = 0, k = 0; j <= n; j++) for (let i = 0, o = first + j * row; i <= n; i++, k++, o += WORDS) {
    heights[k] = corners[o]; lowland[k] = corners[o + 1]; const e = 4 * k; extra[e] = corners[o + 2]; extra[e + 1] = corners[o + 3]; extra[e + 2] = corners[o + 4]; extra[e + 3] = corners[o + 5];
  }
  // and the middles of the cells that may be folded either way
  let middles = null;
  if (fold) for (let j = 0, k = 0; j < n; j++) for (let i = 0, o = first + j * row; i < n; i++, k++, o += WORDS) if (corners[o + 7]) (middles ??= new Float32Array(n * n).fill(NaN))[k] = corners[o + 6];
  const corner = (i, j, to) => { project(u0 + cell * i, v0 + cell * j, dir); const r = R + corners[at + WORDS * ((j + 1) * side + i + 1)]; around[to] = dir.x * r; around[to + 1] = dir.y * r; around[to + 2] = dir.z * r; };
  const slope = (i, j) => {
    const I = x * n + i, J = y * n + j; corner(I - 1, J, 0); corner(I + 1, J, 3); corner(I, J - 1, 6); corner(I, J + 1, 9); project(u0 + cell * I, v0 + cell * J, dir);
    const ax = around[3] - around[0], ay = around[4] - around[1], az = around[5] - around[2], bx = around[9] - around[6], by = around[10] - around[7], bz = around[11] - around[8];
    const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx, l = (nx * dir.x + ny * dir.y + nz * dir.z < 0 ? -1 : 1) / Math.sqrt(nx * nx + ny * ny + nz * nz), r = rimOffset(i, j, n);
    rim[r] = nx * l; rim[r + 1] = ny * l; rim[r + 2] = nz * l;
  };
  for (let i = 0; i <= n; i++) { slope(i, 0); slope(i, n); }
  for (let j = 1; j < n; j++) { slope(0, j); slope(n, j); }
  return { heights, lowland, extra, rim, middles };
}

export class GroundTiles {
  // `pages` are the GroundPages of the same world
  constructor(pages) { this.pages = pages; this.planet = pages.planet; this.trips = 0; this.told = 0; }

  // Worlds whose ground the material's four channels are told of in the pass
  static fits(planet) { return !!planet.landform && !planet.bare && (planet.type === 'lush' || planet.type === 'ocean') && !planet.pal?.blotch && !planet.pal?.stripes && !planet.pal?.crevasse && !planet.pal?.strata && planet.liquid !== 'lava'; }

  attach() {
    const { device, atlas } = this.pages; if (!device || this.device === device) return;
    this.device = device; const kit = this.kit = kitOf(device), usage = GPUBufferUsage, buffer = (label, size, use) => device.createBuffer({ label, size, usage: use });
    this.corners = buffer('ground corners', SQUARES * SQUARE_WORDS * 4, usage.STORAGE | usage.COPY_SRC); this.squares = buffer('ground squares', SQUARES * SQUARE_BYTES, usage.UNIFORM | usage.COPY_DST); this.cover = buffer('ground cover', 32, usage.UNIFORM | usage.COPY_DST);
    const p = this.planet, t0 = p.palU ? p.palU.t0 : p.hasLiquid ? p.seaLevel : -p.contAmp * 0.85, { pal } = p;
    device.queue.writeBuffer(this.cover, 0, new Float32Array([t0, 1 / (p.hAmp * 1.15 - t0), p.landTCurve, p.hasLiquid ? p.seaLevel : -1e9, pal.capLat ?? 9, p.hAmp * 0.1, pal.snow && pal.snowLine < 1e8 ? 1 : 0, pal.forest ? 1 : 0]));
    this.group = device.createBindGroup({ label: 'ground tiles', layout: kit.layout, entries: [{ binding: 0, resource: { buffer: this.squares, size: 32 } }, { binding: 1, resource: { buffer: this.cover } }, { binding: 2, resource: { buffer: this.corners } }] });
    this.words = new ArrayBuffer(SQUARES * SQUARE_BYTES); this.F = new Float32Array(this.words); this.I = new Uint32Array(this.words); this.free = []; void atlas;
  }

  get ready() { return !!this.device && !!this.kit.pipeline && !!this.kit.atlas.open && !this.kit.failed; }
  get squareLimit() { return Math.min(SQUARES, groundView.frameLimit ?? Infinity); }
  get open() { return this.ready && this.trips < Math.min(TRIPS, this.squareLimit); }

  // Whether the passes have room for tiles of this level seen to that frequency. The
  // bed of a sea is asked of so finely, for the sake of its shores, that those of the
  // coarser levels have none. The widest are those in the middle of a face.
  takes(level, cells, frequency) {
    const n = pagesTo(Math.atan((1 + 1 / cells) / 2 ** (level - 1)));
    return cells <= (SIDE - 3) / 2 && !!this.pages.lay({ face: 0, x: 0.5 * n - 0.5, y: 0.5 * n - 0.5, n, told: frequency }, 0, 0);
  }

  // `squares`: { face, u0, v0, u1, v1, cells, frequency, bed } of the tile that is to
  // be broken up, with the cells and the finest frequency of its four parts.
  // `tell(square, tiles)` is called for each once the card has answered, and with
  // none if it never will.
  ask(squares, tell) {
    const { device, pages, planet, F, I } = this, count = Math.min(squares.length, SQUARES), asked = squares.slice(0, count), laid = [];
    const jobs = asked.map(({ face, u0, v0, u1, v1, cells, frequency, bed = null }, k) => {
      const cell = (u1 - u0) / (2 * cells), side = 2 * cells + 3, u = (u0 + u1) / 2, v = (v0 + v1) / 2, half = (cells + 1) * cell, o = k * SQUARE_BYTES / 4;
      const far = Math.max(Math.atan(u + half) - Math.atan(u), Math.atan(u) - Math.atan(u - half), Math.atan(v + half) - Math.atan(v), Math.atan(v) - Math.atan(v - half));
      const n = pagesTo(far), s = Math.atan(u) / HALF_PI + 0.5, t = Math.atan(v) / HALF_PI + 0.5;
      F[o] = cell; F[o + 1] = cells + 1; I[o + 2] = side; I[o + 3] = k * SQUARE_WORDS / 4; F[o + 4] = s; F[o + 5] = t;
      // (a little sooner than the mesh asks, which has its rows along the rims from the next square)
      const fold = bed == null ? 0.96 * foldGap(HALF_PI / 2 * planet.R * cell) : 0; F[o + 6] = fold; laid.push({ side, cells, face, u0, v0, cell, R: planet.R, bed, fold });
      return { face, x: s * n - 0.5, y: t * n - 0.5, n, told: frequency };
    });
    device.queue.writeBuffer(this.squares, 0, this.words, 0, count * SQUARE_BYTES);
    const encoder = pages.survey(jobs, null, (pass, k) => { pass.setPipeline(this.kit.pipeline); pass.setBindGroup(1, this.group, [k * SQUARE_BYTES]); const groups = Math.ceil(laid[k].side / 8); pass.dispatchWorkgroups(groups, groups);
      if (laid[k].fold) { pass.setPipeline(this.kit.between); pass.dispatchWorkgroups(groups, groups); } });
    const bytes = count * SQUARE_WORDS * 4, read = this.free.pop() ?? device.createBuffer({ label: 'ground corners read', size: SQUARES * SQUARE_WORDS * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    encoder.copyBufferToBuffer(this.corners, 0, read, 0, bytes); device.queue.submit([encoder.finish()]); this.trips++;
    return read.mapAsync(GPUMapMode.READ, 0, bytes).then(() => {
      if (this.device !== device) { read.destroy(); return null; }
      const corners = new Float32Array(read.getMappedRange(0, bytes));
      const told = laid.map((square, k) => [0, 1, 2, 3].map((q) => tileOf(corners, k * SQUARE_WORDS, square, q & 1, q >> 1)));
      read.unmap(); this.free.push(read);
      const amiss = this.#amiss(told, laid, asked);
      if (amiss) { this.kit.failed = true; console.error('ground tiles: the card is wrong about the ground, the processor takes over:', amiss); return null; }
      this.told += count; return told;
    }).catch((error) => { if (this.device === device) { this.kit.failed = true; console.warn('ground tiles:', error.message); } return null; })
      .then((told) => { this.trips--; asked.forEach((square, k) => tell(square, told ? told[k] : null)); });
  }

  // What the card tells becomes the ground, and where a driver gets the program wrong there
  // is none at all, or one far from where everything stands. So the middles of tiles are
  // asked of the processor as well: of every square to begin with, then of one each trip.
  #amiss(told, laid, asked) {
    const { planet } = this, all = this.told < 64, one = this.told % told.length;
    for (let k = 0; k < told.length; k++) for (let q = 0; q < 4; q++) {
      const { heights } = told[k][q], { face, u0, v0, cell, cells: n, bed } = laid[k], half = n >> 1, at = heights[half * (n + 1) + half];
      if (!Number.isFinite(at + heights[0] + heights[n] + heights[heights.length - 1])) return `${at} for a height`;
      if (q !== k % 4 || !all && k !== one) continue;
      cubeFaces[face](u0 + cell * ((q & 1) * n + half), v0 + cell * ((q >> 1) * n + half), dir);
      const gap = Math.abs((bed == null ? at : bed - at) - planet.height(dir, asked[k].frequency)); this.gap = Math.max(this.gap ?? 0, gap);
      if (gap > Math.max(4, 0.02 * planet.hAmp)) return `${gap.toFixed(1)} m off at ${[dir.x, dir.y, dir.z].map((x) => x.toFixed(4))}`;
    }
    return null;
  }

  dispose() { for (const b of [this.corners, this.squares, this.cover, ...(this.free ?? [])]) b?.destroy(); this.device = null; }
}
