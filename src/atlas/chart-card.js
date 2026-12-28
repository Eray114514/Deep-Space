// Maps of worlds with a solved landform, drawn by the graphics card: the pages of ground that
// the land itself is shown by (ground-pages.js), laid under a map and looked at from above. A
// thread takes fifty microseconds to a point; the card does the whole of a screen in a blink.
import { landPalette, OWN } from '../landform/palette.js';
import { BATCH, GroundPages, PAGE_BYTES, axes, groundAtlas } from '../webgpu/world/ground-pages.js';
import { PAGE, RIM } from '../webgpu/world/ground-pages-wgsl.js';
import { CHART_PASS, LOOK_WORDS, SHEET_WORDS } from './chart-card-wgsl.js';

const HALF_PI = Math.PI / 2, SHEET_BYTES = 256, TILE = 112, LEAST = 28, ROOM = PAGE + 2 * RIM - 2;
const PASSES = ['rivers', 'springs', 'tributaries', 'confluences', 'heads', 'ravines', 'points', 'gather', 'lands'];
const kits = new WeakMap(), KEPT = 3;

function kitOf(device) {
  let kit = kits.get(device); if (kit) return kit;
  const atlas = groundAtlas(device), visibility = GPUShaderStage.COMPUTE, storage = { type: 'storage' };
  const layout = device.createBindGroupLayout({ label: 'charts', entries: [
    { binding: 0, visibility, buffer: { hasDynamicOffset: true, minBindingSize: SHEET_WORDS * 4 } }, { binding: 1, visibility, buffer: {} },
    { binding: 2, visibility, buffer: storage }, { binding: 3, visibility, buffer: storage },
  ] });
  const module = device.createShaderModule({ label: 'charts', code: CHART_PASS });
  module.getCompilationInfo().then((info) => { for (const m of info.messages) if (m.type === 'error') console.error(`charts ${m.lineNum}:${m.linePos} ${m.message}`); });
  kits.set(device, kit = { atlas, layout, pipeline: null, failed: false, grounds: new Map() });
  kit.ready = Promise.all([atlas.ready, device.createComputePipelineAsync({ label: 'charts', layout: device.createPipelineLayout({ bindGroupLayouts: [atlas.layout, layout] }), compute: { module, entryPoint: 'paint' } })])
    .then(([, pipeline]) => { kit.pipeline = pipeline; }).catch((error) => { kit.failed = true; console.error('charts:', error.message); });
  return kit;
}

const sideOf = ([x, y, z]) => { const a = Math.abs(x), b = Math.abs(y), c = Math.abs(z); return a >= b && a >= c ? (x > 0 ? 0 : 1) : b >= c ? (y > 0 ? 2 : 3) : z > 0 ? 4 : 5; };
const along = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// The pages that lie under a sheet: { face, x, y, n } and the pixels each is to paint. A page
// is as fine as the pixels are there, and holds no more of them than it has room for.
export function layPages({ here, east, north, half, n, rows }) {
  const out = [], pixel = 2 * half / n, at = (i, j) => {
    const u = (i - n / 2) * pixel, v = (rows / 2 - j) * pixel, d = [0, 1, 2].map((k) => here[k] + u * east[k] + v * north[k]), l = Math.hypot(...d); return d.map((c) => c / l);
  };
  const chartOf = (face, d) => { const [a, b, c] = axes[face], w = along(d, c); return [Math.atan(along(d, a) / w) / HALF_PI + 0.5, Math.atan(along(d, b) / w) / HALF_PI + 0.5]; };
  const visit = (x, y, w, h) => {
    const boxes = new Map(), middle = at(x + w / 2, y + h / 2), beside = at(x + w / 2 + 1, y + h / 2), below = at(x + w / 2, y + h / 2 + 1);
    const fine = Math.min(Math.acos(Math.min(1, along(middle, beside))) || 1, Math.acos(Math.min(1, along(middle, below))) || 1), most = HALF_PI / PAGE / Math.max(fine, 1e-7);
    // (every face that has a part in it, as wide as that part is and a step more)
    const STEPS = 8; for (let j = 0; j <= STEPS; j++) for (let i = 0; i <= STEPS; i++) {
      const d = at(x + w * i / STEPS, y + h * j / STEPS), face = sideOf(d), [s, t] = chartOf(face, d), box = boxes.get(face);
      if (!box) boxes.set(face, [s, t, s, t]); else { box[0] = Math.min(box[0], s); box[1] = Math.min(box[1], t); box[2] = Math.max(box[2], s); box[3] = Math.max(box[3], t); }
    }
    const step = boxes.size > 1 ? Math.max(w, h) * fine * 1.6 / STEPS / HALF_PI : 0, laid = [];
    for (const [face, box] of boxes) {
      const lo = [0, 1].map((k) => Math.max(0, box[k] - step)), hi = [2, 3].map((k) => Math.min(1, box[k] + step)), wide = Math.max(hi[0] - lo[0], hi[1] - lo[1]);
      const fits = ROOM / PAGE / Math.max(wide, 1e-9);
      if (fits < 0.86 * most && Math.max(w, h) > LEAST) {
        if (w >= h) { const k = Math.ceil(w / 2); visit(x, y, k, h); visit(x + k, y, w - k, h); } else { const k = Math.ceil(h / 2); visit(x, y, w, k); visit(x, y + k, w, h - k); }
        return;
      }
      const m = Math.max(0.5, Math.min(fits, most)), whole = (v) => Math.round((v * m - 0.5) * PAGE) / PAGE;   // (whole texels, as its first is counted)
      laid.push({ page: { face, x: whole((lo[0] + hi[0]) / 2), y: whole((lo[1] + hi[1]) / 2), n: m }, first: [x, y], size: [w, h] });
    }
    out.push(...laid);
  };
  for (let y = 0; y < rows; y += TILE) for (let x = 0; x < n; x += TILE) visit(x, y, Math.min(TILE, n - x), Math.min(TILE, rows - y));
  // from the middle outwards, where the eye is
  const far = ({ first: [x, y], size: [w, h] }) => Math.hypot(x + w / 2 - n / 2, y + h / 2 - rows / 2);
  return out.sort((a, b) => far(a) - far(b));
}

/** The sheet that one face of a cube is, as graphics cards have it. */
export const faceSheet = (face, n) => ({ here: axes[face][2], east: axes[face][0], north: axes[face][1], half: 1, n, rows: n });

const beat = () => new Promise((done) => { let once = () => { once = () => {}; done(); }; globalThis.requestAnimationFrame?.(() => once()); setTimeout(() => once(), 60); });

export class ChartCard {
  // device(): the renderer's, or null while there is none
  constructor(device) { this.device = device; this.pace = 12; }

  /** Whether the card can draw this world. */
  takes(planet) { return !!planet?.landform && !planet.bare && !!planet.landform.map && !!this.device(); }

  /** Pipelines ahead of the first map. */
  prewarm() { const device = this.device(); return device ? kitOf(device).ready : null; }

  // The ground of a world: that which is under one's feet if it is there, else its own.
  #ground(kit, device, planet) {
    const live = planet.terrainMaterial?.userData.wgslWorld?.ground; if (live?.group && live.device === device) return live;
    let ground = kit.grounds.get(planet);
    if (ground) kit.grounds.delete(planet); else { ground = new GroundPages(planet); ground.attach(device); }
    kit.grounds.set(planet, ground);
    if (kit.grounds.size > KEPT) { const [[old, pages]] = kit.grounds; kit.grounds.delete(old); pages.dispose(); }
    return ground;
  }

  /** { height, colour } of a sheet, or null where `on()` has said no or the card has failed.
      sheet: { here, east, north, half, n, rows }, unit vectors as arrays. */
  async draw(planet, sheet, on = () => true) {
    const device = this.device(); if (!device) return null;
    const kit = kitOf(device); await kit.ready; if (kit.failed || !on()) return null;
    const ground = this.#ground(kit, device, planet), { atlas } = kit, { n, rows } = sheet, count = n * rows, usage = GPUBufferUsage, made = [];
    const buffer = (label, size, use) => { const b = device.createBuffer({ label, size, usage: use }); made.push(b); return b; };
    try {
      const colours = buffer('chart colours', count * 4, usage.STORAGE | usage.COPY_SRC), heights = buffer('chart heights', count * 4, usage.STORAGE | usage.COPY_SRC);
      const looks = buffer('chart look', LOOK_WORDS * 4, usage.UNIFORM | usage.COPY_DST), places = buffer('chart places', BATCH * SHEET_BYTES, usage.UNIFORM | usage.COPY_DST);
      device.queue.writeBuffer(looks, 0, this.#look(planet));
      const group = device.createBindGroup({ label: 'charts', layout: kit.layout, entries: [{ binding: 0, resource: { buffer: places, size: SHEET_WORDS * 4 } }, { binding: 1, resource: { buffer: looks } }, { binding: 2, resource: { buffer: colours } }, { binding: 3, resource: { buffer: heights } }] });
      const pages = layPages(sheet), words = new ArrayBuffer(BATCH * SHEET_BYTES), F = new Float32Array(words), I = new Int32Array(words);
      for (let from = 0; from < pages.length; from += this.pace) {
        if (from) { await beat(); if (!on() || this.device() !== device) return null; }
        const part = pages.slice(from, from + this.pace); atlas.ints.fill(0);
        const jobs = part.map(({ page, first, size }, i) => {
          const o = i * SHEET_BYTES / 4; F.set(sheet.here, o); F[o + 3] = sheet.half; F.set(sheet.east, o + 4); F.set(sheet.north, o + 8); I.set(first, o + 12); I.set(size, o + 14); I[o + 16] = n; I[o + 17] = rows;
          return ground.lay(page, 0, i);
        });
        device.queue.writeBuffer(atlas.pages, 0, atlas.scratch, 0, jobs.length * PAGE_BYTES); device.queue.writeBuffer(places, 0, words, 0, jobs.length * SHEET_BYTES);
        const encoder = device.createCommandEncoder({ label: 'charts' }), pass = encoder.beginComputePass({ label: 'charts' });
        jobs.forEach((job, i) => {
          pass.setBindGroup(0, ground.group, [i * PAGE_BYTES]);
          for (const name of PASSES) if (job[name]) { pass.setPipeline(atlas.pipelines[name]); pass.dispatchWorkgroups(...job[name]); }
          pass.setPipeline(kit.pipeline); pass.setBindGroup(1, group, [i * SHEET_BYTES]); pass.dispatchWorkgroups(Math.ceil(part[i].size[0] / 8), Math.ceil(part[i].size[1] / 8));
        });
        pass.end(); device.queue.submit([encoder.finish()]);
      }
      const read = buffer('chart read', count * 8, usage.MAP_READ | usage.COPY_DST), encoder = device.createCommandEncoder({ label: 'charts' });
      encoder.copyBufferToBuffer(colours, 0, read, 0, count * 4); encoder.copyBufferToBuffer(heights, 0, read, count * 4, count * 4); device.queue.submit([encoder.finish()]);
      await read.mapAsync(GPUMapMode.READ); const all = read.getMappedRange(), told = { colour: new Uint8Array(all.slice(0, count * 4)), height: new Float32Array(all.slice(count * 4)) }; read.unmap();
      return on() ? told : null;
    } catch (error) { console.warn('charts:', error.message); return null; } finally { for (const b of made) b.destroy(); }
  }

  #look(planet) {
    const { pal } = planet, out = new Float32Array(LOOK_WORDS), plain = (c) => [c.r, c.g, c.b], sea = pal.sea?.map((s) => plain(s.c));
    landPalette(pal).forEach((c, i) => out.set(c, 4 * i));
    out.set(sea ? sea[0] : [0.004, 0.02, 0.05], 40); out[43] = planet.hasLiquid ? planet.seaLevel : -1e9; out.set(sea ? sea.at(-1) : [0.05, 0.14, 0.15], 44); out[47] = pal.mineral ? 1 : 0;
    out[48] = pal.capLat ?? 9; out[49] = planet.hAmp * 0.1; out[50] = pal.snow && pal.snowLine < 1e8 ? 1 : 0;
    OWN.forEach((k, i) => { const v = Math.fround(Math.fround(planet.R) * Math.fround(k)); out[52 + i] = (v - Math.floor(v)) * 40; });
    return out;
  }
}
