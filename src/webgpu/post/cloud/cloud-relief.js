// Charts of the clouds round the place below the eye, for all that sees them from
// afar: how high they stand and how far the shadows reach that they cast. Baked
// from the same field as the clouds close by, so both are the same clouds.
import * as THREE from 'three';
import { computeUniformLayout, packUniforms } from '../wgsl-pass.js';
import { fullscreenVsWGSL, wgslStructFromLayout } from '../common/depth-wgsl.js';
import { cloudFieldBindingsWGSL, cloudFieldUniformLayout } from './cloud-field-wgsl.js';
import { thermalFieldWGSL, thermalLayout } from './thermal-field-wgsl.js';
import { iceFieldWGSL } from './thermal-ice-wgsl.js';
import {
  reachBlock, reachLevels, reliefCeiling, reliefCell, reliefEdge, reliefFrameWGSL, reliefRings, reliefSide,
} from './cloud-relief-wgsl.js';
import { dispatch, kernel, print, printer } from './cloud-kernel.js';

// The light and the veils are drawn with texels two cells wide.
const chartLayout = [
  ['uEast', 'vec3f'], ['uCell', 'f32'], ['uNorth', 'vec3f'], ['uCount', 'f32'], ['uUp', 'vec3f'], ['uRing', 'f32'],
  ['uFirst', 'vec2f'], ['uSide', 'f32'],
];
const layout = [...cloudFieldUniformLayout, ...thermalLayout, ...chartLayout, ['uExtinction', 'f32']];
const packed = computeUniformLayout(layout);
const sunLayout = [
  ...chartLayout, ['uSun', 'vec3f'], ['uShellBase', 'f32'], ['uSun1', 'vec3f'], ['uStep', 'f32'], ['uBlur', 'f32'],
];
const packedSun = computeUniformLayout(sunLayout);
const chartWGSL = /* wgsl */`
${reliefFrameWGSL('U.uSide')}
fn chartHere() -> ReliefChart {
  return ReliefChart(U.uEast, 0.0, U.uNorth, U.uCell, U.uUp, 1.0, U.uFirst, vec2f(0.0));
}
`;
const fieldHeader = /* wgsl */`
${wgslStructFromLayout('ReliefUniforms', layout)}
@group(0) @binding(0) var<uniform> U: ReliefUniforms;
${cloudFieldBindingsWGSL}
@group(0) @binding(8) var tForecast: texture_2d_array<f32>;
${fullscreenVsWGSL}
${thermalFieldWGSL}
${chartWGSL}
`;

// Metres above the shell base to the top of the low clouds and towers, and metres
// from the middle of the cloud there to its outline, below zero in the clear.
const topsCode = /* wgsl */`
${fieldHeader}
fn columnAt(u: vec3f, width: f32) -> vec2f {
  var w = thermalWeather(u);
  let tropo = U.uShellDepth / 11000.0;
  let level = U.uShellBase + w.bounds.x;
  let foot = 184.0 + 225.0 * w.bounds.y;
  w.layers.z = -3000.0;
  var h = columnTop(w);
  var best = -1200.0;
  var at = foot + 300.0;
  if (h > foot) {
    // The field falls off about as fast as one climbs out of a cloud.
    var top = 0.0;
    var before = vec2f(h + 200.0, -200.0);
    for (var i = 0; i < 32 && h > foot; i++) {
      let d = thermalShape(u * (level + h * tropo), w, width);
      if (d > best) { best = d; at = h; }
      if (d > 0.0) {
        top = mix(h, before.x, d / (d - before.y));
        break;
      }
      before = vec2f(h, d);
      h -= clamp(-0.55 * d, max(110.0, 0.08 * h), 900.0);
    }
    if (top > 0.0) {
      at = top;
      for (var i = 1; i < 4; i++) {
        let y = mix(top, foot + 120.0, 0.28 * f32(i));
        best = max(best, thermalShape(u * (level + y * tropo), w, width));
      }
      // The folds that wear its skin do not go through a closed deck, thin as it is.
      let paved = pavedShare(w);
      if (paved > 0.0) { best = max(best, pavedSide(pavingAt(u, paved, width))); }
    }
  }
  return vec2f(w.bounds.x + at * tropo, best);
}

@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let chart = chartHere();
  let cell = chartCell(chart, floor(in.pos.xy), 1.0);
  let count = i32(U.uCount);
  var sum = vec2f(0.0);
  var weight = 0.0;
  for (var i = 0; i < count * count; i++) {
    let part = (vec2f(f32(i % count), f32(i / count)) + 0.5) / U.uCount;
    let column = columnAt(chartDirection(chart, cell + part), U.uCell / U.uCount);
    let inside = clamp(column.y, -${reliefEdge}.0, ${reliefEdge}.0);
    let solid = clamp(0.5 + 0.5 * inside / ${reliefEdge}.0, 0.02, 1.0);
    sum += vec2f(column.x * solid, inside);
    weight += solid;
  }
  return vec4f(sum.x / weight, sum.y / f32(count * count), 0.0, 1.0);
}
`;

// What floats above them: optical depth of the raised sheet and the height of its face, that of
// the ice, and the level at which the clouds below begin.
const veilCode = /* wgsl */`
${fieldHeader}
${iceFieldWGSL}
@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let chart = chartHere();
  let u = chartDirection(chart, chartCell(chart, floor(in.pos.xy), 2.0) + 1.0);
  let width = 2.0 * U.uCell;
  let w = thermalWeather(u);
  let tropo = U.uShellDepth / 11000.0;
  let level = U.uShellBase + w.bounds.x;
  var sheet = 0.0;
  var face = w.layers.w;
  let storm = stormShare(w);
  if (w.layers.z > RAISED_LEAST && storm < 1.0) {
    var calm = w;
    calm.storm = 0.0;
    var high = calm;
    high.bounds.z = -6000.0;
    high.layers.x = -6000.0;
    for (var i = -3; i < 4; i++) {
      let q = u * (level + (w.layers.w + 290.0 * f32(i)) * tropo);
      sheet += vapourInColumn(q, encodeParcel(thermalShape(q, high, width)), width, calm);
    }
    sheet *= 290.0 * tropo * U.uExtinction;
  }
  if (storm > 0.0) {
    let form = shieldAt(u * (level + face * tropo), w, width);
    sheet = mix(sheet, form.tau, storm);
    face += storm * form.crest;
  }
  var ice = 0.0;
  let humid = smoothstep(0.10, 0.81, w.layers.y);
  if (humid > 0.001) {
    for (var i = 0; i < 5; i++) {
      let y = 0.2 * (f32(i) + 0.5);
      ice += 0.2 * iceDensity(u * (U.uShellTop + U.uShellDepth * (0.085 + 0.34 * y)), y, width, humid, 0.031);
    }
  }
  return vec4f(sheet, w.bounds.x + face * tropo, ice, w.bounds.x + (184.0 + 225.0 * w.bounds.y) * tropo);
}
`;

// How far round a block of cells the clouds are that may still lean over it, in cells.
const lean = 6;
// The highest cloud of each block of cells, with all that touches it. Folds too
// fine for a cell may stand out from what the chart shows.
const reachCode = first => /* wgsl */`
${fullscreenVsWGSL}
@group(0) @binding(1) var source: texture_2d<f32>;
@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let size = vec2i(textureDimensions(source));
  var most = -10000.0;
  for (var i = 0; i < ${first ? (reachBlock + 2 * lean) ** 2 : 4}; i++) {
    let part = ${first ? `vec2i(i % ${reachBlock + 2 * lean}, i / ${reachBlock + 2 * lean}) - ${lean}` : 'vec2i(i & 1, i >> 1u)'};
    let there = textureLoad(source, (vec2i(in.pos.xy) * ${first ? reachBlock : 2} + part + size) % size, 0);
    most = max(most, ${first ? `select(-10000.0, there.x, there.y > -${reliefEdge - 1}.0)` : 'there.x'});
  }
  return vec4f(most, 0.0, 0.0, 0.0);
}
`;

// Which blocks of a side need to be looked at again after a run of cells has
// changed. A chart goes on at its other edge.
function touched(from, count, side) {
  const first = Math.floor((from - lean) / reachBlock), last = Math.ceil((from + count + lean) / reachBlock);
  if (last - first >= side) return [[0, side]];
  const runs = [[Math.max(0, first), Math.min(side, last)]];
  if (first < 0) runs.push([side + first, side]);
  if (last > side) runs.push([0, last - side]);
  return runs;
}

const sunHeader = /* wgsl */`
${wgslStructFromLayout('ReliefSunUniforms', sunLayout)}
@group(0) @binding(0) var<uniform> U: ReliefSunUniforms;
@group(0) @binding(1) var source: texture_2d<f32>;
@group(0) @binding(2) var linear: sampler;
@group(0) @binding(10) var result: texture_storage_2d<rgba16float, write>;
${chartWGSL}

// The way a chart is crossed towards a star, in cells per metre, and its height
// over the horizon, as a slope.
fn towards(chart: ReliefChart, u: vec3f, star: vec3f) -> vec3f {
  let up = dot(u, star);
  let level = star - up * u;
  let run = max(length(level), 0.0001);
  return vec3f(chartCourse(chart, u, level / run), clamp(up / run, -1.0, 50.0));
}
// How far a ray rises above the ground on this many metres.
fn climb(slope: f32, metres: f32) -> f32 { return metres * (slope + metres / (2.0 * U.uShellBase)); }
`;

// The lowest height above each cell that a star still lights. A cloud farther on
// casts its shadow as high as the ray over its top passes here. Each round looks
// twice as far as the last did, so eight see over 512 cells. The first ones also
// average how high everything stands round about.
const shadowCode = start => /* wgsl */`
${sunHeader}
fn stored(chart: ReliefChart, cells: vec2f) -> vec4f {
  if (chartRoom(chart, cells) < 1.0) { return vec4f(-10000.0, -10000.0, 0.0, 0.0); }
  let there = textureSampleLevel(source, linear, cells / U.uSide, 0.0);
  ${start ? /* wgsl */`let edge = mix(-10000.0, there.x, smoothstep(-190.0, 10.0, there.y));
  let solid = smoothstep(-200.0, 200.0, there.y);
  return vec4f(edge, edge, there.x * solid, solid);` : 'return there;'}
}
@compute @workgroup_size(8,8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let chart = chartHere();
  let cells = chartCell(chart, vec2f(id.xy), 2.0) + 1.0;
  let u = chartDirection(chart, cells);
  let metres = 2.0 * U.uStep * U.uCell;
  let a = towards(chart, u, U.uSun);
  let b = towards(chart, u, U.uSun1);
  let here = stored(chart, cells);
  var round = here.zw;
  if (U.uBlur > 0.0) {
    var sum = 2.0 * here.zw;
    var count = 2.0;
    for (var i = 0; i < 4; i++) {
      let at = cells + (vec2f(f32(i & 1), f32(i >> 1u)) * 2.0 - 1.0) * (2.0 * U.uStep);
      if (chartRoom(chart, at) < 1.0) { continue; }
      sum += stored(chart, at).zw;
      count += 1.0;
    }
    round = sum / count;
  }
  textureStore(result, vec2i(id.xy), vec4f(
    max(here.x, stored(chart, cells + a.xy * metres).x - climb(a.z, metres)),
    max(here.y, stored(chart, cells + b.xy * metres).y - climb(b.z, metres)), round));
}
`;

// What lies beyond the border of the chart, or farther than the rounds have seen,
// is on the next wider one.
const joinCode = /* wgsl */`
${sunHeader}
@group(0) @binding(3) var wider: texture_2d<f32>;
@group(0) @binding(4) var<storage, read> charts: array<ReliefChart, ${reliefRings}>;
fn beyond(u: vec3f, cells: vec2f, star: vec3f) -> vec2f {
  let ring = i32(U.uRing) + 1;
  if (ring >= ${reliefRings} || charts[min(ring, ${reliefRings - 1})].ready == 0.0) { return vec2f(-10000.0); }
  let chart = charts[ring];
  let here = chartHere();
  let way = towards(here, u, star);
  let ahead = select(cells - here.first, here.first + U.uSide - cells, way.xy > vec2f(0.0));
  let room = (ahead - 2.0) / max(abs(way.xy), vec2f(0.000001));
  let metres = clamp(min(room.x, room.y), 0.0, 2.0 * U.uStep * U.uCell);
  let level = star - dot(u, star) * u;
  let place = chartPlace(chart, normalize(u + level * (metres / (U.uShellBase * max(length(level), 0.0001)))));
  if (chartRoom(chart, place) < 1.0) { return vec2f(-10000.0); }
  return textureSampleLevel(wider, linear, place / U.uSide, 0.0).xy - climb(way.z, metres);
}
@compute @workgroup_size(8,8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let chart = chartHere();
  let cells = chartCell(chart, vec2f(id.xy), 2.0) + 1.0;
  let u = chartDirection(chart, cells);
  let near = textureLoad(source, vec2i(id.xy), 0);
  let far = vec2f(beyond(u, cells, U.uSun).x, beyond(u, cells, U.uSun1).y);
  textureStore(result, vec2i(id.xy), vec4f(max(near.xy, far), near.zw));
}
`;

const layers = reliefRings + 1;
const frameBytes = 64;
const paramBytes = 256 * Math.ceil(packedSun.byteSize / 256);
const paramSlots = 32; // all four charts can be lit in one frame: 8 + 7 + 6 + 5 rounds and a join each
const fieldBytes = 256 * Math.ceil(packed.byteSize / 256);
const fieldSlots = 8;
// Cells by which a chart scrolls at a time. Whole blocks of the coarsest reach
// would be too far apart. A block that holds both ends keeps the higher top.
const stride = 32;
// Rows of cells that are renewed in a frame: all of it every few seconds.
const pace = 48;
// A chart is drawn afresh round a new middle when the eye has gone this far from it.
const leash = 1.1e6;
const _place = new THREE.Vector3();

export class CloudRelief {
  constructor(renderer, side = reliefSide) {
    this.side = side;
    const device = this.device = renderer.backend.device;
    this.passes = {
      tops: printer(device, 'CloudReliefTops', topsCode, 'rg16float'),
      veil: printer(device, 'CloudReliefVeil', veilCode, 'rgba16float'),
      reach: printer(device, 'CloudReliefReach', reachCode(true), 'r32float'),
      widen: printer(device, 'CloudReliefWiden', reachCode(false), 'r32float'),
      start: kernel(device, 'CloudReliefShadow', shadowCode(true)),
      double: kernel(device, 'CloudReliefShadowOn', shadowCode(false)),
      join: kernel(device, 'CloudReliefJoin', joinCode),
    };
    this.charts = [];
    // Counts the charts that have been drawn afresh.
    this.edition = 0;
  }

  #create() {
    const { device } = this;
    const { TEXTURE_BINDING, STORAGE_BINDING, RENDER_ATTACHMENT } = GPUTextureUsage;
    const sheet = (label, side, count, format, use, mipLevelCount = 1) => device.createTexture({
      label, size: [side, side, count], format, usage: TEXTURE_BINDING | use, mipLevelCount,
    });
    const view = (texture, layer, level = 0) => texture.createView({
      dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1, baseMipLevel: level, mipLevelCount: 1,
    });
    this.tops = sheet('cloud.relief', this.side, layers, 'rg16float', RENDER_ATTACHMENT);
    this.veil = sheet('cloud.relief.veil', this.side / 2, layers, 'rgba16float', RENDER_ATTACHMENT);
    this.sun = sheet('cloud.relief.sun', this.side / 2, layers, 'rgba16float', STORAGE_BINDING);
    this.reach = sheet('cloud.relief.reach', this.side / reachBlock, layers, 'r32float', RENDER_ATTACHMENT, reachLevels);
    this.scratch = sheet('cloud.relief.scratch', this.side / 2, 2, 'rgba16float', STORAGE_BINDING);
    this.scratchViews = [0, 1].map(i => view(this.scratch, i));
    this.spare = Array.from({ length: layers }, (_, i) => ({
      layer: i, tops: view(this.tops, i), veil: view(this.veil, i), sun: view(this.sun, i),
      reach: Array.from({ length: reachLevels }, (_, level) => view(this.reach, i, level)),
    }));
    this.sampler ??= device.createSampler({ addressModeU: 'repeat', addressModeV: 'repeat', magFilter: 'linear', minFilter: 'linear' });
    const buffer = (label, size, usage) => device.createBuffer({ label, size, usage: usage | GPUBufferUsage.COPY_DST });
    this.frames = buffer('cloud.relief.frames', frameBytes * reliefRings, GPUBufferUsage.STORAGE);
    this.frameData = new Float32Array(frameBytes / 4 * reliefRings);
    this.params = buffer('cloud.relief.params', paramBytes * paramSlots, GPUBufferUsage.UNIFORM);
    this.fields = buffer('cloud.relief.fields', fieldBytes * fieldSlots, GPUBufferUsage.UNIFORM);
    this.charts = Array.from({ length: reliefRings }, (_, ring) => ({
      ring, cell: reliefCell * 2 ** ring, now: null, next: null, row: 0, due: 0, sun: new THREE.Vector3(), sun1: new THREE.Vector3(),
    }));
    this.turn = 0;
  }

  // The part of a chart round the eye, on a sheet and in a frame of its own.
  #open(eye) {
    const up = eye.clone().normalize();
    const east = new THREE.Vector3(-up.z, 0, up.x);
    if (east.lengthSq() < 0.01) east.set(0, up.z, -up.y);
    east.normalize();
    return {
      sheet: this.spare.pop(), up, east, north: new THREE.Vector3().crossVectors(up, east),
      first: new THREE.Vector2(-this.side / 2, -this.side / 2),
    };
  }

  #chartUniforms({ ring, cell }, part) {
    return {
      uEast: { value: part.east }, uNorth: { value: part.north }, uUp: { value: part.up }, uFirst: { value: part.first },
      uSide: { value: this.side }, uCell: { value: cell }, uCount: { value: ring < 2 ? 1 : 2 }, uRing: { value: ring },
    };
  }

  // rects: which cells to draw, as columns and rows of the texture.
  #draw(encoder, chart, part, rects) {
    const { device, passes, inputs, uniforms } = this;
    const offset = fieldBytes * (this.field++ % fieldSlots);
    device.queue.writeBuffer(this.fields, offset, packUniforms(packed, { ...uniforms, ...this.#chartUniforms(chart, part) }));
    const field = { buffer: this.fields, offset, size: packed.byteSize };
    print(device, encoder, passes.tops, field, inputs.slice(0, 8), part.sheet.tops, 'Cloud relief ' + chart.cell, rects);
    print(device, encoder, passes.veil, field, inputs.slice(0, 8), part.sheet.veil, 'Cloud veils ' + chart.cell,
      rects.map(rect => rect.map(x => x / 2)));
    let from = part.sheet.tops;
    let blocks = rects.flatMap(([x, y, width, height]) => touched(x, width, this.side / reachBlock)
      .flatMap(([x0, x1]) => touched(y, height, this.side / reachBlock).map(([y0, y1]) => [x0, y0, x1, y1])));
    part.sheet.reach.forEach((to, level) => {
      if (level) blocks = blocks.map(([x0, y0, x1, y1]) => [x0 >> 1, y0 >> 1, (x1 + 1) >> 1, (y1 + 1) >> 1]);
      print(device, encoder, level ? passes.widen : passes.reach, null, [from], to, 'Cloud relief reach',
        blocks.map(([x0, y0, x1, y1]) => [x0, y0, x1 - x0, y1 - y0]));
      from = to;
    });
  }

  #shine(encoder, chart, part) {
    const { device, passes, uniforms, sampler } = this;
    const run = (pass, inputs, output, step, blur = 0) => {
      const offset = paramBytes * (this.slot++ % paramSlots);
      device.queue.writeBuffer(this.params, offset, packUniforms(packedSun, {
        ...this.#chartUniforms(chart, part), uShellBase: uniforms.uShellBase,
        uSun: { value: this.star }, uSun1: { value: this.star1 }, uStep: { value: step }, uBlur: { value: blur },
      }));
      dispatch(device, encoder, pass, { buffer: this.params, offset, size: packedSun.byteSize }, inputs, output,
        'Cloud relief light', [this.side / 16, this.side / 16, 1]);
    };
    const rounds = 8 - chart.ring;
    let from = part.sheet.tops;
    for (let k = 0; k < rounds; k++) {
      const to = this.scratchViews[k & 1];
      run(k ? passes.double : passes.start, [from, sampler], to, 2 ** k, Number(k < 4 - chart.ring));
      from = to;
    }
    const wider = this.charts[chart.ring + 1]?.now?.sheet.sun || this.scratchViews[rounds & 1];
    run(passes.join, [from, sampler, wider, { buffer: this.frames }], part.sheet.sun, 2 ** rounds);
    chart.sun.copy(this.star);
    chart.sun1.copy(this.star1);
  }

  #writeFrames() {
    const data = this.frameData;
    this.charts.forEach(({ ring, cell, now }) => {
      const at = ring * frameBytes / 4;
      if (!now) { data.fill(0, at, at + frameBytes / 4); return; }
      now.east.toArray(data, at);
      now.north.toArray(data, at + 4);
      now.up.toArray(data, at + 8);
      now.first.toArray(data, at + 12);
      data[at + 3] = now.sheet.layer;
      data[at + 7] = cell;
      data[at + 11] = 1;
    });
    this.device.queue.writeBuffer(this.frames, 0, data);
  }

  // Follow the eye. What scrolls out at one side makes room for what comes in at the
  // other, and only that is drawn. Returns whether anything was.
  #scroll(encoder, chart, eye) {
    const part = chart.now, u = _place.copy(eye).normalize();
    const scale = 2 * this.uniforms.uShellBase.value / (chart.cell * (1 + u.dot(part.up)));
    const rects = [];
    const old = part.first.clone();
    const to = ['x', 'y'].map((axis, i) => stride * Math.round((u.dot(i ? part.north : part.east) * scale - this.side / 2) / stride));
    if (to[0] === old.x && to[1] === old.y) return false;
    const strip = (from, count, across) => {
      const at = ((from % this.side) + this.side) % this.side, first = Math.min(count, this.side - at);
      rects.push(across ? [at, 0, first, this.side] : [0, at, this.side, first]);
      if (count > first) rects.push(across ? [0, 0, count - first, this.side] : [0, 0, this.side, count - first]);
    };
    for (const [i, axis] of ['x', 'y'].entries()) {
      const moved = to[i] - old[axis];
      if (moved) strip(moved > 0 ? old[axis] + this.side : to[i], Math.min(this.side, Math.abs(moved)), !i);
    }
    part.first.set(...to);
    this.#draw(encoder, chart, part, rects);
    return true;
  }

  // Lend the charts to all that read them, empty as they may still be.
  open(uniforms) {
    if (!this.tops) this.#create();
    uniforms.tRelief.value = this.tops;
    uniforms.tReliefSun.value = this.sun;
    uniforms.tReliefReach.value = this.reach;
    uniforms.tReliefVeil.value = this.veil;
    uniforms.tReliefCharts.value = this.frames;
  }

  // eye: the camera in the frame of the wind. inputs: what the field is read from.
  update(encoder, { eye, key, inputs, uniforms }) {
    this.open(uniforms);
    const base = uniforms.uShellBase.value;
    // From this high up they are not looked at.
    if (eye.length() - base > Math.min(reliefCeiling, 1.1 * base)) { this.#putAway(); return; }
    // After a jump the old charts show some other place. New ones are drawn faster
    // where there are none.
    if (this.charts.some(({ now }) => now && eye.angleTo(now.up) * base > 2 * leash)) this.#putAway();
    Object.assign(this, { inputs, uniforms, slot: 0, field: 0 });
    const star = this.star = new THREE.Vector3().copy(uniforms.uSunDirection0.value).applyMatrix3(uniforms.uCloudMat.value).normalize();
    const star1 = this.star1 = new THREE.Vector3().copy(uniforms.uSunDirection1.value).applyMatrix3(uniforms.uCloudMat.value).normalize();
    if (this.key !== key) {
      this.key = key;
      for (const chart of this.charts) chart.due = this.side;
    }
    const lit = new Set();
    // The widest first: the light of the others goes on from there.
    for (const chart of this.charts.toReversed()) {
      if (chart.now && !chart.next && eye.angleTo(chart.now.up) * base < leash && this.#scroll(encoder, chart, eye)) lit.add(chart);
    }
    // Then a few rows of one chart, of the finer ones more often.
    const chart = this.#choose(eye, base);
    if (chart) {
      const part = chart.next || chart.now;
      const rows = Math.min(chart.now ? pace : 8 * pace, this.side - chart.row);
      this.#draw(encoder, chart, part, [[0, chart.row, this.side, rows]]);
      chart.due -= rows;
      chart.row = (chart.row + rows) % this.side;
      if (!chart.row && chart.next) {
        if (chart.now) this.spare.push(chart.now.sheet);
        chart.now = chart.next;
        chart.next = null;
        this.edition++;
      }
      // The shadows need not follow every few rows.
      if (!chart.next && !(chart.row % (4 * pace))) lit.add(chart);
    }
    // The stars go on, too.
    const turned = this.charts.filter(c => c.now && Math.max(c.sun.distanceTo(star), c.sun1.distanceTo(star1)) > 0.0006);
    if (!lit.size && turned.length) lit.add(turned[this.turn++ % turned.length]);
    if (lit.size) this.#writeFrames();
    for (const chart of [...lit].sort((a, b) => b.ring - a.ring)) if (chart.now) this.#shine(encoder, chart, chart.now);
  }

  // There is one sheet to spare, so a chart that is being drawn afresh comes first. If
  // the eye has left its place, too, it starts over.
  #choose(eye, base) {
    const left = part => eye.angleTo(part.up) * base >= leash;
    const chart = this.charts.find(c => c.next) || this.charts.findLast(c => !c.now || left(c.now));
    if (chart) {
      if (chart.next && !left(chart.next)) return chart;
      if (chart.next) this.spare.push(chart.next.sheet);
      chart.next = this.#open(eye);
      chart.row = 0;
      chart.due = this.side;
      return chart;
    }
    const due = this.charts.filter(chart => chart.due > 0);
    return due.length ? due[this.turn++ % due.length] : null;
  }

  #putAway() {
    if (!this.charts.some(chart => chart.now || chart.next)) return;
    for (const chart of this.charts) {
      for (const part of [chart.now, chart.next]) if (part) this.spare.push(part.sheet);
      chart.now = chart.next = null;
    }
    this.edition++;
    this.#writeFrames();
  }

  releaseTargets(uniforms) {
    for (const name of ['tRelief', 'tReliefSun', 'tReliefReach', 'tReliefVeil', 'tReliefCharts']) uniforms[name].value = null;
    for (const thing of [this.tops, this.veil, this.sun, this.reach, this.scratch, this.frames, this.params, this.fields]) thing?.destroy();
    this.tops = this.veil = this.sun = this.reach = this.scratch = this.frames = this.params = this.fields = null;
    this.charts = [];
    this.key = null;
  }
}
