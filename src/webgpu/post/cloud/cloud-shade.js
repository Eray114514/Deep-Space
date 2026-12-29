// The shadows of the clouds on the land and the sea. Charts of the light that comes
// through, fixed to the clouds they belong to (cloud-shade-wgsl.js). A few rows are
// drawn in every frame, one chart after the other, as the star will stand by the time
// they are seen. The two latest versions of a chart flow into each other, so nothing
// jumps when a new one is ready.
import * as THREE from 'three';
import { computeUniformLayout, packUniforms } from '../wgsl-pass.js';
import { fullscreenVsWGSL, wgslStructFromLayout } from '../common/depth-wgsl.js';
import { cloudFieldBindingsWGSL, cloudFieldUniformLayout } from './cloud-field-wgsl.js';
import { thermalFieldWGSL, thermalLayout } from './thermal-field-wgsl.js';
import { shadeCell, shadeLoss, shadeSide, shadeSlots } from './cloud-shade-wgsl.js';
import { print, printer } from './cloud-kernel.js';

const layout = [
  ...cloudFieldUniformLayout, ...thermalLayout,
  ['uEast', 'vec3f'], ['uCell', 'f32'], ['uNorth', 'vec3f'], ['uWidth', 'f32'], ['uUp', 'vec3f'], ['uShell', 'f32'],
  ['uStar', 'vec3f'], ['uStep', 'f32'], ['uFirst', 'vec2f'], ['uExtinction', 'f32'],
];
const packed = computeUniformLayout(layout);

export const shadeDrawWGSL = /* wgsl */`
${wgslStructFromLayout('CloudShadeUniforms', layout)}
@group(0) @binding(0) var<uniform> U: CloudShadeUniforms;
${cloudFieldBindingsWGSL}
@group(0) @binding(8) var tForecast: texture_2d_array<f32>;
${fullscreenVsWGSL}
${thermalFieldWGSL}

// From the place so many cells from the middle of the chart, on the shell that it shows.
fn placeOf(cells: vec2f) -> vec3f {
  let xy = cells * (0.5 * U.uCell / U.uShell);
  let s = dot(xy, xy);
  return normalize((1.0 - s) * U.uUp + 2.0 * (xy.x * U.uEast + xy.y * U.uNorth)) * U.uShell;
}

// Optical depth of all the clouds that the light through this place has to pass.
fn depthThrough(origin: vec3f) -> f32 {
  let star = U.uStar;
  let b = dot(origin, star);
  if (b < -0.05 * U.uShell) { return 0.0; }
  let tropo = U.uShellDepth / 11000.0;
  // It is followed down from the top of the clouds to where they begin.
  let low = sqrt(max(0.0, b * b + (U.uShellBase - U.uShell) * (U.uShellBase + U.uShell))) - b;
  var s = sqrt(max(0.0, b * b + (U.uShellTop - U.uShell) * (U.uShellTop + U.uShell))) - b;
  let width = U.uWidth;
  // (a low star shines through a long stretch of them)
  let pace = max(U.uStep, (s - low) / 220.0);
  // A wide cell holds gaps as well as thick cores.
  let loss = U.uExtinction * pace / (1.0 + min(0.25 * width, 345.0) * U.uExtinction);
  var deep = 0.0;
  var asked = 1.0e9;
  var w: Column;
  for (var i = 0; i < 160 && s > low && deep < 16.0; i++) {
    let q = origin + star * s;
    if (asked - s > 1500.0) { w = thermalWeather(q); asked = s; }
    let r = length(q);
    let steep = dot(q, star) / r;
    let gap = layerGap(r - U.uShellBase - w.bounds.x, w);
    if (gap >= 475.0) {
      s -= max(pace, max(0.525 * gap, clearRun(q, -steep)));
      continue;
    }
    let field = thermalShape(q, w, width);
    let far = max(0.0, -gParent - 425.0);
    let aloft = gRaised * tropo;
    let inside = encodeParcel(field);
    let water = vapourInColumn(q, inside, width, w);
    if (water > 0.00015) {
      deep += water * loss;
      s -= pace;
      continue;
    }
    // How far there is no cloud for certain, as the march of the eye reckons it.
    let fair = fairShare(w);
    let thick = min(0.69, mix(w.bounds.y, fairStretch(w), fair)) * tropo;
    let rate = thick / max(thick, abs(steep) + 0.15);
    let away = max(0.0, (0.5 - inside) * 1344.0 - 208.0 - min(143.0, 0.64 * width));
    s -= max(pace, max(0.525 * gap, max(0.245 * away * rate, min(far * (0.2 + 0.2 * fair) * rate, 0.6 * aloft))));
  }
  return deep;
}

@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  return vec4f(exp(-${shadeLoss} * depthThrough(placeOf(U.uFirst + in.pos.xy))), 0.0, 0.0, 1.0);
}
`;

// The disc of a star is half a degree wide, so no edge is sharper than some tens of
// metres. It also keeps the cells from showing where they are seen from close by.
const softenCode = /* wgsl */`
${fullscreenVsWGSL}
@group(0) @binding(1) var drawn: texture_2d<f32>;
@group(0) @binding(2) var linear: sampler;
@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let at = in.pos.xy / f32(textureDimensions(drawn).x);
  let d = 0.5 / f32(textureDimensions(drawn).x);
  return vec4f(0.25 * (textureSampleLevel(drawn, linear, at + vec2f(-d, -d), 0.0).r + textureSampleLevel(drawn, linear, at + vec2f(d, -d), 0.0).r
    + textureSampleLevel(drawn, linear, at + vec2f(-d, d), 0.0).r + textureSampleLevel(drawn, linear, at + vec2f(d, d), 0.0).r), 0.0, 0.0, 1.0);
}
`;

const copyCode = /* wgsl */`
${fullscreenVsWGSL}
@group(0) @binding(1) var whole: texture_2d<f32>;
@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  return vec4f(textureLoad(whole, vec2i(in.pos.xy), 0).r, 0.0, 0.0, 1.0);
}
`;

// How many charts there are at a time.
const wanted = 6;
// Rows in a frame where there is none yet, and where one or two are missing.
const rush = 384, hurry = 160;
// Seconds in which a chart comes in or goes.
const fade = 0.6;
// Metres above the ground at which the finest chart gives way to the next one.
const foot = 15500;
// How far the eye may go from the middle of a chart, as a share of its side, before
// it is no use to wait for the next version; and from the middle of its frame, radians.
const leash = 0.3, bend = 0.22;
// Clouds from this high up are other ones (reliefHeights).
export const shadeCeiling = [190000, 260000];

const _eye = new THREE.Vector3(), _sun = new THREE.Vector3(), _middle = new THREE.Vector3(), _ahead = new THREE.Vector3();
const _back = new THREE.Matrix3(), _corner = new THREE.Vector2();
const { clamp, smoothstep } = THREE.MathUtils;

export class CloudShade {
  constructor(renderer, side = shadeSide) {
    this.side = side;
    const device = this.device = renderer.backend.device;
    this.passes = {
      draw: printer(device, 'CloudShadeDraw', shadeDrawWGSL, 'r8unorm'),
      soften: printer(device, 'CloudShadeSoften', softenCode, 'r8unorm'),
      copy: printer(device, 'CloudShadeWhole', copyCode, 'r8unorm'),
    };
    this.charts = [];
    this.job = null;
    this.data = new Float32Array(20 * shadeSlots);
    // The map as the materials of the world take it.
    this.lent = { isCloudVolume: true, texture: null,
      wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping, wrapR: THREE.ClampToEdgeWrapping,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, anisotropy: 1 };
    this.uniforms = {
      tShade: { value: null }, uShadeCharts: { value: this.data }, uShadeShell: { value: 0 },
      uShadeWideX: { value: new THREE.Vector3() }, uShadeWideY: { value: new THREE.Vector3() }, uShadeWide: { value: new THREE.Vector3() },
    };
    this.star = new THREE.Vector3();
    this.rate = new THREE.Vector3();
    this.eye = new THREE.Vector3();
    this.course = new THREE.Vector3();
    this.now = -1;
    this.amortize = true;
    this.middle = new THREE.Vector3();
  }

  async checkCompilation() {
    await Promise.all(Object.values(this.passes).map(pass => pass.checkCompilation()));
  }

  #create() {
    const { device } = this, usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT;
    const sheets = 3 * shadeSlots + 1;
    this.map = device.createTexture({ label: 'cloud.shade', size: [this.side, this.side, sheets], format: 'r8unorm', usage });
    this.scratch = device.createTexture({ label: 'cloud.shade.drawn', size: [this.side, this.side], format: 'r8unorm', usage });
    this.scratchView = this.scratch.createView();
    this.views = Array.from({ length: sheets }, (_, i) => this.map.createView({ dimension: '2d', baseArrayLayer: i, arrayLayerCount: 1 }));
    this.spare = Array.from({ length: shadeSlots }, (_, i) => [3 * i, 3 * i + 1, 3 * i + 2]);
    this.sampler ??= device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    this.buffer ??= device.createBuffer({ label: 'cloud.shade.params', size: packed.byteSize, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.uniforms.tShade.value = this.map;
    this.lent.texture = this.map;
  }

  // Where the light passes the shell on its way to the ground below the eye.
  #middle(eye, out) {
    const { ground, shell } = this;
    out.copy(eye).setLength(ground);
    const b = Math.max(0, out.dot(this.star));
    return out.addScaledVector(this.star, Math.sqrt(b * b + shell ** 2 - ground ** 2) - b).normalize();
  }

  #open(k, middle) {
    const up = middle.clone(), east = new THREE.Vector3(-up.z, 0, up.x);
    if (east.lengthSq() < 0.01) east.set(0, up.z, -up.y);
    east.normalize();
    this.charts.push({
      k, cell: shadeCell * 2 ** k, up, east, north: new THREE.Vector3().crossVectors(up, east), sheets: this.spare.pop(),
      first: [new THREE.Vector2(), new THREE.Vector2(), new THREE.Vector2()],
      share: 0, ready: false, alone: false, drawn: false, turned: 0, span: 1,
      drawnStar: new THREE.Vector3(), drawnEvolve: -1, turns: 0,
    });
  }

  #close(chart) {
    this.charts.splice(this.charts.indexOf(chart), 1);
    this.spare.push(chart.sheets);
    if (this.job?.chart === chart) this.job = null;
  }

  // The corner of a chart with this place in the middle, in cells.
  #corner(chart, middle, out) {
    const scale = 2 * this.shell / (chart.cell * (1 + middle.dot(chart.up)));
    return out.set(Math.round(middle.dot(chart.east) * scale) - this.side / 2, Math.round(middle.dot(chart.north) * scale) - this.side / 2);
  }

  // How far the middle has gone from that of the version in use, as a share of a side.
  #strayed(chart, middle) {
    const { x, y } = this.#corner(chart, middle, _corner);
    return Math.max(Math.abs(x - chart.first[1].x), Math.abs(y - chart.first[1].y)) / this.side;
  }

  // Seconds until a version of a chart is out of date: the star has moved the shadow of
  // the highest clouds by a cell, or the eye has gone a good way across it. The weather
  // goes on as well, and has not come to rest yet when a chart has only just been opened.
  #span(chart) {
    if (!this.amortize) {
      const drift = 4000 * Math.max(this.rate.length(), 0.0005);
      return clamp(Math.min(chart.cell / drift, 0.12 * this.side * chart.cell / Math.max(1, this.course.length())), 1, 6);
    }
    const drift = 4000 * Math.max(this.rate.length(), 0.0001);
    return clamp(Math.min(chart.cell / drift, 0.12 * this.side * chart.cell / Math.max(1, this.course.length())), 1, Math.min(6, 1.5 + 1.5 * chart.turns));
  }

  // Skip redrawing ready charts whose sun direction, camera footprint, and weather have not shifted.
  #needsRedraw(chart, middle) {
    if (!this.amortize) return true;
    if (!chart.ready || chart.stale) return true;
    const starStep = Math.max(0.00025, 0.25 * chart.cell / 4000);
    if (this.star.distanceTo(chart.drawnStar) > starStep) return true;
    if (this.#strayed(chart, middle) > 0.04) return true;
    const evolve = this.field?.uEvolve?.value ?? 0;
    if (Math.abs(evolve - chart.drawnEvolve) > 0.0008) return true;
    return false;
  }

  // Draw the next few rows of the chart in work, and finish it.
  #draw(encoder, rows) {
    const { job, device, passes, inputs } = this, { chart } = job;
    if (!job.row) {
      device.queue.writeBuffer(this.buffer, 0, packUniforms(packed, {
        ...this.field, uEast: { value: chart.east }, uNorth: { value: chart.north }, uUp: { value: chart.up },
        uCell: { value: chart.cell }, uWidth: { value: Math.max(chart.cell, 40) }, uShell: { value: this.shell },
        uStep: { value: clamp(0.9 * chart.cell, 40, 330) }, uStar: { value: job.star }, uFirst: { value: chart.first[2] },
      }));
    }
    const count = Math.min(rows, this.side - job.row);
    print(device, encoder, passes.draw, this.buffer, inputs.slice(0, 8), this.scratchView, 'Cloud shade', [[0, job.row, this.side, count]]);
    job.row += count;
    if (job.row < this.side) return;
    print(device, encoder, passes.soften, null, [this.scratchView, this.sampler], this.views[chart.sheets[2]], 'Cloud shade edges', [[0, 0, this.side, this.side]]);
    chart.drawnStar.copy(job.star);
    chart.drawnEvolve = job.evolve;
    chart.drawn = true;
    this.job = null;
  }

  // The version that has been drawn is the one to go to from now on.
  #turn(chart) {
    chart.sheets.push(chart.sheets.shift());
    chart.first.push(chart.first.shift());
    chart.alone = !chart.ready;
    chart.ready = true;
    chart.drawn = false;
    chart.turned = this.now;
    chart.span = this.#span(chart);
    chart.turns++;
  }

  #begin(chart) {
    // It is seen in full only when the version after it is due.
    const due = chart.ready ? Math.max(0, chart.turned + chart.span - this.now) + this.#span(chart) : 0;
    this.#corner(chart, this.#middle(_ahead.copy(this.eye).addScaledVector(this.course, due), _middle), chart.first[2]);
    this.job = {
      chart, row: 0,
      star: this.star.clone().addScaledVector(this.rate, due).normalize(),
      evolve: this.field?.uEvolve?.value ?? 0,
    };
  }

  // All the charts are of another place, another hour or another world.
  clear() {
    for (const chart of [...this.charts]) this.#close(chart);
  }

  // The map that the clouds themselves are shaded by, for what the charts leave out.
  keep(encoder, texture, { uShadowX, uShadowY, uShadowCenter, uShadowExtent }) {
    if (!this.map) this.#create();
    print(this.device, encoder, this.passes.copy, null, [texture.createView({ baseMipLevel: 0, mipLevelCount: 1 })],
      this.views[3 * shadeSlots], 'Cloud shade whole', [[0, 0, this.side, this.side]]);
    const u = this.uniforms;
    u.uShadeWideX.value.copy(uShadowX.value);
    u.uShadeWideY.value.copy(uShadowY.value);
    u.uShadeWide.value.set(uShadowCenter.value.x, uShadowCenter.value.y, uShadowExtent.value);
  }

  // eye and star in the frame of the planet; deck: from there to the frame of the wind;
  // inputs: what the field of the clouds is read from, key: changes when that does.
  update(encoder, { eye, ground, star, deck, key, inputs, uniforms, now = performance.now() / 1000 }) {
    if (!this.map) this.#create();
    const height = eye.length() - ground, planet = key?.[0];
    this.shell = uniforms.uShellBase.value + 0.14 * uniforms.uShellDepth.value;
    this.uniforms.uShadeShell.value = this.shell;
    this.data.fill(0);
    this.ceiling = Math.min(shadeCeiling[1], 0.16 * ground);
    if (this.off || height > this.ceiling) { this.clear(); this.now = -1; return; }
    Object.assign(this, { ground, inputs, field: uniforms });
    _sun.copy(star).applyMatrix3(deck).normalize();
    _eye.copy(eye).applyMatrix3(deck);
    const past = now - this.now, step = clamp(past, 0, 0.1);
    if (planet !== this.planet || _sun.distanceTo(this.star) > 0.02) this.clear();
    if (this.now < 0 || past > 2 || !this.charts.length) {
      this.rate.setScalar(0);
      this.course.setScalar(0);
    } else if (past > 0) {
      const ease = 1 - Math.exp(-past / 0.25);
      this.rate.lerp(_ahead.copy(_sun).sub(this.star).divideScalar(past), ease);
      this.course.lerp(_ahead.copy(_eye).sub(this.eye).divideScalar(past), ease);
    }
    this.planet = planet;
    this.star.copy(_sun);
    this.eye.copy(_eye);
    this.now = now;
    // While the hours fly by a chart is out of date before it is drawn.
    if (this.rate.length() > 0.03) { this.clear(); return; }
    if (key !== this.key) {
      this.key = key;
      if (this.job) this.job.row = 0;
      for (const chart of this.charts) chart.stale = true;
    }
    const middle = this.#middle(this.eye, this.middle);

    // Finer cells than a pixel are of no use, nor is a chart that the eye runs out of
    // before it is drawn.
    const speed = Math.min(this.course.length(), 60000);
    const least = Math.max(0, Math.log2(Math.max(height, 1) / foot), Math.log2(Math.max(1, 12 * speed) / (this.side * shadeCell)));
    if (!(least <= this.finest + 0.05 && least > this.finest - 1.1)) this.finest = Math.ceil(least);

    for (const chart of [...this.charts]) {
      const later = this.charts.slice(this.charts.indexOf(chart) + 1).find(c => c.k === chart.k);
      const leaving = chart.k < this.finest || chart.k >= this.finest + wanted;
      if ((leaving && !chart.ready) || later?.share >= 1) { this.#close(chart); continue; }
      if (chart.ready) chart.share = clamp(chart.share + (leaving ? -step : step) / fade, 0, 1);
      if (leaving && chart.share <= 0) this.#close(chart);
    }
    for (let k = this.finest; k < this.finest + wanted && this.spare.length; k++) {
      const own = this.charts.filter(c => c.k === k), latest = own.at(-1);
      if (!latest || (latest.ready && own.length < 2 && (this.#strayed(latest, middle) > leash || latest.up.angleTo(middle) > bend))) this.#open(k, middle);
    }

    // A chart drawn under a still sun can have a minute left on its clock.
    // When the sun or the eye accelerates, shorten that deadline without
    // changing the current blend weight.
    if (this.amortize) for (const chart of this.charts) {
      if (!chart.ready) continue;
      const span = this.#span(chart);
      if (span < chart.span) {
        const elapsed = Math.min(1, (now - chart.turned) / chart.span);
        chart.turned = now - elapsed * span;
        chart.span = span;
      }
    }
    for (const chart of this.charts) if (chart.drawn && (!chart.ready || now >= chart.turned + chart.span - 0.5 * step)) this.#turn(chart);
    let missing = 0, demand = 0;
    for (const chart of this.charts) {
      if (!chart.ready) missing++;
      if (chart === this.job?.chart || (!chart.drawn && this.#needsRedraw(chart, middle))) {
        demand += this.side / this.#span(chart);
      }
    }
    let left = Math.max(Math.ceil(1.35 * demand * step), !missing ? 0 : missing > 2 ? rush : hurry);
    while (left > 0) {
      if (!this.job) {
        const age = c => c.stale ? 9 : (now - c.turned) / c.span;
        const next = this.charts.find(c => !c.ready && !c.drawn)
          || this.charts.filter(c => c.ready && !c.drawn && this.#needsRedraw(c, middle) && age(c) > 0.2).sort((a, b) => age(b) - age(a))[0];
        if (!next) break;
        next.stale = false;
        this.#begin(next);
      }
      const { chart, row } = this.job;
      this.#draw(encoder, left);
      left -= (this.job ? this.job.row : this.side) - row;
      if (chart.drawn && !chart.ready) this.#turn(chart);
      // (one buffer holds the settings of one chart in a frame)
      if (!this.job) break;
    }
    this.#lend(deck, height);
  }

  #lend(deck, height) {
    const { data, ceiling } = this;
    _back.copy(deck).transpose();
    const whole = 1 - smoothstep(height, ceiling * shadeCeiling[0] / shadeCeiling[1], ceiling);
    const shown = this.charts.filter(c => c.share > 0).sort((a, b) => a.k - b.k || this.charts.indexOf(b) - this.charts.indexOf(a));
    shown.forEach((chart, i) => {
      const at = 20 * i, put = (axis, o) => _ahead.copy(axis).applyMatrix3(_back).toArray(data, at + o);
      put(chart.east, 0); data[at + 3] = chart.cell;
      put(chart.north, 4); data[at + 7] = whole * smoothstep(chart.share, 0, 1);
      put(chart.up, 8); data[at + 11] = chart.alone ? 1 : clamp((this.now - chart.turned) / chart.span, 0, 1);
      chart.first[0].toArray(data, at + 12);
      chart.first[1].toArray(data, at + 14);
      data[at + 16] = chart.sheets[0];
      data[at + 17] = chart.sheets[1];
      // (nothing coarser follows the last one, so pixels of any width read it)
      data[at + 18] = i === shown.length - 1 ? 1 : 0;
    });
  }

  releaseTargets() {
    this.clear();
    this.map?.destroy();
    this.scratch?.destroy();
    this.map = this.scratch = this.scratchView = this.key = this.planet = null;
    this.uniforms.tShade.value = this.lent.texture = null;
    this.uniforms.uShadeShell.value = 0;
    this.uniforms.uShadeWide.value.setScalar(0);
    this.now = -1;
  }

  dispose() {
    this.releaseTargets();
    this.buffer?.destroy();
    this.buffer = null;
  }
}
