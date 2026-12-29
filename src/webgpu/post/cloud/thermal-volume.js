import { thermalBudget } from './thermal-budget.js';
// Three nested, toroidally addressed grids. Voxels are fixed to the wind
// frame, not the eye. Every view of a location reads the same eight cells.
import * as THREE from 'three';
import { computeUniformLayout, packUniforms, resolveGpuTexture } from '../wgsl-pass.js';
import { wgslStructFromLayout } from '../common/depth-wgsl.js';
import { cloudFieldBindingsWGSL, cloudFieldUniformLayout } from './cloud-field-wgsl.js';
import { gatheredForecastWGSL, thermalFieldWGSL, thermalLayout } from './thermal-field-wgsl.js';
import { thermalTexture } from './thermal-forms.js';
import { dispatch as run, kernel } from './cloud-kernel.js';
import { CloudRelief } from './cloud-relief.js';

export const thermalSize = 160;
const layout = [
  ...cloudFieldUniformLayout, ...thermalLayout,
  ['uSolarFrame', 'mat3x3f'], ['uSolarOrigin', 'vec4f'],
  ['uGrid', 'vec4f'], ['uPrevious', 'vec4f'],
  ['uSunDirection0', 'vec3f'], ['uExtinction', 'f32'],
  ['uSunDirection1', 'vec3f'], ['uSunEnergy1', 'f32'],
  ['uReuse', 'vec4f'], ['uCameraLocal', 'vec3f'],
  ['uInvProjection', 'mat4x4f'], ['uCameraWorld', 'mat4x4f'], ['uWorldToLocal', 'mat4x4f'],
  ['uBefore', 'mat4x4f'], ['uMoved', 'vec4f'],
];
const packed = computeUniformLayout(layout);
const turn = new THREE.Matrix3();
const shift = new THREE.Vector3();

const header = /* wgsl */`
${wgslStructFromLayout('ThermalUniforms', layout)}
@group(0) @binding(0) var<uniform> U: ThermalUniforms;
@group(0) @binding(10) var result: texture_storage_3d<rgba8unorm, write>;
fn side() -> i32 { return i32(textureDimensions(result).x); }
fn cellAt(id: vec3u) -> vec3i {
  return vec3i(id) + vec3i(U.uGrid.xyz) - side() / 2;
}
fn wrapped(cell: vec3i) -> vec3i {
  return (cell % side() + side()) % side();
}
`;

// The storm envelope must be evaluated at the same geographical point
// as its stored column, including the coarse cells outside the window.
const forecastPosition = /* wgsl */`
fn forecastPosition(index: vec2u, resolution: vec2u) -> vec3f {
  var size = resolution;
  var cell = index;
  let window = U.uForecastWindow;
  if (window.z > 0.0) {
    size = vec2u(window.z * vec2f(1.0, 0.5));
    let at = vec2i(index) - vec2i(0, i32(window.y / 3.0));
    let fine = clamp(at, vec2i(0), vec2i(window.w * vec2f(1.0, 0.5)));
    let globalCell = vec2i(window.xy) + fine + 3 * (at - fine);
    cell = vec2u(globalCell) % size;
  }
  let lon = ((f32(cell.x) + 0.5) / f32(size.x) - 0.5) * 6.28318530718;
  let angle = f32(cell.y) / f32(size.y - 1u) * 3.14159265359;
  let r = select(sin(angle), 0.0, cell.y == 0u || cell.y == size.y - 1u);
  return vec3f(-r * cos(lon), cos(angle), -r * sin(lon)) * U.uShellBase;
}
`;

const forecastCode = /* wgsl */`
${wgslStructFromLayout('ThermalUniforms', layout)}
@group(0) @binding(0) var<uniform> U: ThermalUniforms;
${cloudFieldBindingsWGSL}
@group(0) @binding(10) var result: texture_storage_2d_array<rgba16float, write>;
${gatheredForecastWGSL}
${forecastPosition}
@compute @workgroup_size(8,8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let index = vec2i(id.xy);
  let q = forecastPosition(id.xy, textureDimensions(result));
  let whole = forecastAt(q);
  let column = gathered(q, whole);
  textureStore(result, index, 0, column.bounds);
  textureStore(result, index, 1, column.drift);
  textureStore(result, index, 2, column.layers);
  textureStore(result, index, 4, vec4f(whole.bounds.yzw, whole.layers.x));
  textureStore(result, index, 5, vec4f(column.carried / 64.0, whole.storm + 1.0));
  textureStore(result, index, 6, gStorms);
}
`;

// How high the clouds of each patch of the forecast reach and how low they hang.
// A column between two others mixes theirs, and clouds grow with each of its
// numbers: the largest of each together bound them all.
const patchCode = /* wgsl */`
${wgslStructFromLayout('ThermalUniforms', layout)}
@group(0) @binding(0) var<uniform> U: ThermalUniforms;
${cloudFieldBindingsWGSL}
@group(0) @binding(8) var tForecast: texture_2d_array<f32>;
@group(0) @binding(10) var<storage, read_write> chart: array<vec2f>;
${thermalFieldWGSL}
${forecastPosition}
@compute @workgroup_size(8,8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = vec2i(U.uGrid.xy);
  if (any(vec2i(id.xy) >= size)) { return; }
  var most = Column(vec4f(-100000.0), vec4f(0.0), vec4f(-100000.0), vec3f(0.0), -1.0, 0.0, NO_STORM, NO_STORM);
  var least = 100000.0;
  var clearest = 1.0;
  for (var i = 0; i < 16; i++) {
    let at = 2 * vec2i(id.xy) + vec2i(i & 3, i >> 2u) - 1;
    let texel = vec2i((at.x + 2 * size.x) % (2 * size.x), clamp(at.y, 0, 2 * size.y - 1));
    let bounds = textureLoad(tForecast, texel, 0, 0);
    most.bounds = max(most.bounds, bounds);
    most.layers = max(most.layers, textureLoad(tForecast, texel, 2, 0));
    most.drift.w = max(most.drift.w, textureLoad(tForecast, texel, 1, 0).w);
    if (textureLoad(tForecast, texel, 5, 0).w > 0.0) {
      // (a storm may be stronger between two columns than in either)
      let place = forecastPosition(vec2u(texel), vec2u(2 * size));
      most.storm = max(most.storm, stormAt(place, textureLoad(tForecast, texel, 6, 0)).level + 0.6);
    }
    least = min(least, bounds.x);
    clearest = min(clearest, bounds.w);
  }
  var top = columnTop(most);
  if (clearest < 0.68) { top = max(top, fairTop(most)); }
  if (most.layers.z > RAISED_LEAST || most.storm > 0.0) { top = max(top, most.layers.w + raisedReach(most).y); }
  chart[vec2i(id.xy).y * size.x + vec2i(id.xy).x] = vec2f(most.bounds.x + top * U.uShellDepth / 11000.0, -least);
}
`;

// Each round takes in the neighbours three times as far away as the last did.
const widenCode = (round) => /* wgsl */`
${wgslStructFromLayout('ThermalUniforms', layout)}
@group(0) @binding(0) var<uniform> U: ThermalUniforms;
@group(0) @binding(${round < 2 ? 10 : 9}) var<storage, read_write> chart: array<vec2f>;
${round < 2 ? '' : '@group(0) @binding(10) var result: texture_storage_2d_array<rgba16float, write>;'}
@compute @workgroup_size(8,8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = vec2i(U.uGrid.xy);
  let here = vec2i(id.xy);
  if (any(here >= size)) { return; }
  let count = size.x * size.y;
  var most = vec2f(-100000.0);
  for (var i = 0; i < 9; i++) {
    let at = here + ${3 ** round} * (vec2i(i % 3, i / 3) - 1);
    most = max(most, chart[${round} * count + clamp(at.y, 0, size.y - 1) * size.x + (at.x + size.x) % size.x]);
  }
  let index = here.y * size.x + here.x;
  ${round < 2 ? `chart[${round + 1} * count + index] = most;` : `let near = chart[count + index];
  let wide = chart[2 * count + index];
  textureStore(result, here, 3, vec4f(near.x, wide.x, most.x, -wide.y));`}
}
`;

export const horizonPitch = 512;
const densityCode = /* wgsl */`
${header}
${cloudFieldBindingsWGSL}
@group(0) @binding(8) var tForecast: texture_2d_array<f32>;
${thermalFieldWGSL}
@compute @workgroup_size(4,4,4)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let cell = cellAt(id);
  if (all(abs(vec3f(cell) + 0.5 - U.uPrevious.xyz) < vec3f(U.uPrevious.w))) { return; }
  let q = (vec3f(cell) + 0.5) * U.uGrid.w;
  let index = wrapped(cell);
  var output = vec4f(0.0);
  let r = length(q);
  if (r >= U.uShellBase && r <= U.uShellTop) {
    let weather = thermalWeather(q);
    let fw = min(62.0, 0.58 * U.uGrid.w);
    let field = encodeParcel(thermalShape(q, weather, fw));
    let extinction = vapourInColumn(q, field, fw, weather)
      * lightLoss((r - U.uShellBase - weather.bounds.x) * 11000.0 / U.uShellDepth, weather);
    output = vec4f(field, 0.0, extinction, 1.0);
  }
  textureStore(result, index, output);
}
`;

// The last part of the solar ray can pass through a narrow gap in a
// separate bank. Integrating down the sun axis avoids filtering the
// gap shut at each handoff between the three view-centred grids.
export const solarWidth = columns => 112 * 208 / columns;
export const solarStep = 185;
const solarCode = width => /* wgsl */`
${header}
${cloudFieldBindingsWGSL}
@group(0) @binding(8) var tForecast: texture_2d_array<f32>;
${thermalFieldWGSL}

var<workgroup> prefix: array<f32, 256>;

fn solarMass(cell: vec3f) -> f32 {
  let pitch = vec3f(${width}, ${width}, ${solarStep}.0) * U.uSolarOrigin.w;
  let q = U.uSolarFrame * ((cell + 0.5) * pitch);
  let r = length(q);
  if (r < U.uShellBase || r >= U.uShellTop) { return 0.0; }
  let w = thermalWeather(q);
  let offset = r - U.uShellBase - w.bounds.x;
  if (layerGap(offset, w) > 460.0) { return 0.0; }
  let field = thermalShape(q, w, 43.0 * U.uSolarOrigin.w);
  let d = vapourInColumn(q, encodeParcel(field), 43.0 * U.uSolarOrigin.w, w) * lightLoss(offset * 11000.0 / U.uShellDepth, w);
  return pitch.z * U.uExtinction * d;
}

@compute @workgroup_size(128)
fn main(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) k: u32) {
  let size = textureDimensions(result);
  let cell = U.uSolarOrigin.xyz + vec3f(vec3u(group.xy, k)) - vec3f(size) * 0.5;
  let mass = solarMass(cell);
  var a = mass;
  var b = 0.0;
  if (k + 128u < size.z + 92u) { b = solarMass(cell + vec3f(0.0, 0.0, 128.0)); }
  // Inclusive scan of the preceding 128 cells. The extra 92 cells
  // give every output the same 17 km of shadow, even at the edge
  // of the box. Slots beyond 127 need two partial sums.
  prefix[k] = a;
  prefix[k + 128u] = b;
  workgroupBarrier();
  for (var stride = 1u; stride < 128u; stride *= 2u) {
    if (k >= stride) { a += prefix[k - stride]; }
    b += prefix[k + 128u - stride];
    workgroupBarrier();
    prefix[k] = a;
    prefix[k + 128u] = b;
    workgroupBarrier();
  }
  if (k < size.z) {
    let tail = k + 92u;
    var total = prefix[tail];
    if (tail >= 128u) { total += prefix[tail - 128u]; }
    let tau = max(0.0, total - a + 0.5 * mass);
    textureStore(result, vec3i(vec2i(group.xy), i32(k)), vec4f(0.0, 1.0 / (1.0 + 0.25 * tau), 0.0, 1.0));
  }
}
`;

const lightCode = (pitch, compact) => /* wgsl */`
${header}
@group(0) @binding(1) var field: texture_3d<f32>;
@group(0) @binding(2) var linearRepeat: sampler;
@group(0) @binding(3) var parent: texture_3d<f32>;

fn mass(uv: vec3f) -> f32 {
  return textureSampleLevel(field, linearRepeat, uv, 0).b;
}

// The last density ring extends the light rays past the shaded
// volumes. At low sun a separate cloud bank can cast across the gap.
fn horizon(uv: vec3f, s: vec3f, thickness: f32) -> f32 {
  let k = ${pitch}.0 / ${horizonPitch}.0;
  let stretch = f32(side()) / f32(textureDimensions(parent).x);
  let start = (uv + 18.0 * s) * k * stretch;
  // A low sun sees a long path through the same horizontal sheet.
  // Allow for correlated holes along that path. The correction vanishes
  // as the ray rises through separate layers.
  let zenith = normalize(uv);
  let vertical = smoothstep(0.08, 0.79, abs(dot(zenith, s)) * f32(side()));
  let spread = mix(30.0, 7.5, vertical);
  var tau = 0.0;
  for (var i = 0; i < 25; i++) {
    let point = start + s * stretch * (0.50 + f32(i));
    let v = textureSampleLevel(parent, linearRepeat, point, 0.0);
    let t = thickness * v.b / k;
    tau += t * (0.005 + 0.73 * t / (spread + t));
    // A ray entering from below can start in empty air and encounter
    // a bank farther on. Only exit past the outer edge of the shell.
    if (tau > 54.0) { break; }
    if (v.a < 0.006 && length(point) * (f32(textureDimensions(parent).x) * U.uGrid.w / k) > U.uShellTop) { break; }
  }
  return tau;
}

fn beam(uv: vec3f, s: vec3f, atCell: f32) -> f32 {
  return 0.5 * atCell + mass(uv + s) + mass(uv + 2.0 * s)
    + 1.5 * mass(uv + 3.25 * s) + 2.0 * mass(uv + 5.0 * s)
    + 3.0 * mass(uv + 7.5 * s) + 4.0 * mass(uv + 11.0 * s)
    + 5.0 * mass(uv + 15.5 * s);
}

@compute @workgroup_size(4,4,4)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let cell = cellAt(id);
  let index = wrapped(cell);
  // The halo is wider than the longest ray above. Previously valid
  // probes are unchanged when just the ring buffer scrolls.
  if (all(abs(vec3f(cell) + 0.5 - U.uReuse.xyz) < vec3f(U.uReuse.w))) { return; }
  let here = textureLoad(field, index, 0);
  let offset = vec3f(id) + 0.5 - f32(side() / 2);
  if (any(abs(offset) > vec3f(f32(side() / 2 - 20)))) {
    ${compact ? /* wgsl */`// The density is valid through the guard band even where the
    // lighting stencil would run off the grid. Keep that channel.
    if (U.uPrevious.x == 1.0) { textureStore(result, index, vec4f(here.r, 0.0, 0.0, 0.0)); }` : ''}
    return;
  }
  let coord = vec3f(cell) + 0.5;
  let uv = coord / f32(side());
  let s = normalize(U.uCloudMat * U.uSunDirection0) / f32(side());
  let up = normalize(coord) / f32(side());
  let thickness = U.uGrid.w * U.uExtinction;
  var tau = beam(uv, s, here.b) * thickness;
  let s2 = U.uCloudMat * U.uSunDirection1 / f32(side());
  var tau2 = 0.0;
  if (U.uSunEnergy1 > 0.001) { tau2 = beam(uv, s2, here.b) * thickness; }
  let zenith = 0.5 * here.b + 1.5 * mass(uv + 1.25 * up) + 3.0 * mass(uv + 3.5 * up)
    + 5.0 * mass(uv + 7.5 * up) + 8.0 * mass(uv + 14.0 * up);
  var sky = exp(-0.33 * zenith * thickness);
  if (U.uPrevious.w > 0.0) {
    let ratio = (U.uGrid.w * f32(side())) / (U.uPrevious.w * f32(textureDimensions(parent).x));
    let beyond = textureSampleLevel(parent, linearRepeat, (uv + 18.0 * s) * ratio, 0);
    let above = textureSampleLevel(parent, linearRepeat, (uv + 18.0 * up) * ratio, 0);
    tau += 4.0 * (1.0 / max(beyond.b, 0.032) - 1.0);
    if (U.uSunEnergy1 > 0.001) {
      let other = textureSampleLevel(parent, linearRepeat, (uv + 18.0 * s2) * ratio, 0);
      tau2 += 4.0 * (1.0 / max(other.g, 0.032) - 1.0);
    }
    sky *= above.a;
  } else {
    if (tau < 42.0) { tau += horizon(uv, s, thickness); }
    if (U.uSunEnergy1 > 0.001 && tau2 < 42.0) { tau2 += horizon(uv, s2, thickness); }
    if (sky > 0.01) { sky *= exp(-0.33 * horizon(uv, up, thickness)); }
  }
  textureStore(result, index, vec4f(here.r, 1.0 / (1.0 + 0.25 * vec2f(tau2, tau)), sky));
}
`;

// Integrate an angular neighbourhood after all direct visibility is
// available. Half-rate probes are fixed to pairs of cells. Their outer
// six-cell stencil remains inside the visibility guard band. The three
// levels share one texture. Unlike the rolling primary fields these small
// volumes are addressed relative to the snapped centre, with a border.
const fillCode = fillSize => /* wgsl */`
${header}
@group(0) @binding(1) var lightGrid: texture_3d<f32>;
@group(0) @binding(3) var densityGrid: texture_3d<f32>;
@group(0) @binding(2) var linearRepeat: sampler;

fn gather(origin: vec3f, dir: vec3f) -> vec3f {
  var incident = vec3f(0.0);
  var through = 1.0;
  let stride = vec3f(1.7, 3.9, 6.8);
  let sampleAt = vec3f(0.85, 3.50, 9.0);
  for (var j = 0; j < 3; j++) {
    let uv = origin + dir * (sampleAt[j] / f32(textureDimensions(lightGrid).x));
    let v = textureSampleLevel(lightGrid, linearRepeat, uv, 0);
    let density = textureSampleLevel(densityGrid, linearRepeat, uv, 0).b;
    // Estimate the occupied fraction of this cone. Radiation reflected
    // by a sunlit wall and open sky have different colours at sunset.
    let radius = max(55.0, U.uGrid.w * 0.65 * stride[j]);
    let interior = (v.r - 0.5) * 1344.0 - 20.0;
    let covered = smoothstep(-radius, radius, interior);
    let fill = mix(density, covered, 0.04 + 0.13 * f32(j));
    let loss = 1.0 - exp(-0.32 * U.uExtinction * U.uGrid.w * stride[j] * fill);
    let lit = select(v.b, mix(v.b, v.g, U.uSunEnergy1), U.uSunEnergy1 > 0.001);
    incident.y += through * loss * lit * (0.46 + 0.54 * lit);
    incident.z += through * loss * v.a;
    through *= 1.0 - loss;
  }
  incident.x = through;
  return incident;
}

@compute @workgroup_size(4,4,4)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let index = vec3i(id);
  let centre = floor(U.uGrid.xyz * 0.5) * 2.0;
  let cell = centre + 2.0 * vec3f(id) - ${fillSize - 1}.0;
  let uv = cell / f32(textureDimensions(lightGrid).x);
  let up = normalize(cell);
  var sky = 0.0;
  var sun = 0.0;
  var diffuse = 0.0;
  var open = 0.0;
  // Antipodal quadrature. Rotate away from the axes of the data grid.
  for (var i = 0u; i < 8u; i++) {
    let f = vec3f(vec3u(i, i >> 1u, i >> 2u) & vec3u(1u)) - 0.5;
    let direction = vec3f(dot(f, vec3f(0.8, -0.48, 0.36)), dot(f, vec3f(0.6, 0.64, -0.48)),
      dot(f, vec3f(0.0, 0.6, 0.8))) * 1.15470054;
    let probe = gather(uv, direction);
    let weight = 1.0 + dot(up, direction);
    sky += weight * probe.x;
    sun += probe.y;
    diffuse += probe.z;
    open += probe.x;
  }
  textureStore(result, index, 0.125 * vec4f(sky, sun, diffuse, open));
}
`;


// Short random walks in dense water redistribute light falling on the
// exposed tops and neighbouring walls. Diffuse the incident flux, not
// the line-of-sight opacity or the sharp single-scattering visibility.
// Both shells are inside the two-probe margin at the grid handoff.
const diffusionCode = fillSize => /* wgsl */`
${header}
@group(0) @binding(1) var source: texture_3d<f32>;
@group(0) @binding(2) var linearRepeat: sampler;

fn average(uv: vec3f, radius: f32) -> vec4f {
  var sum = vec4f(0.0);
  for (var i = 0u; i < 8u; i++) {
    let sign = vec3f(vec3u(i, i >> 1u, i >> 2u) & vec3u(1u)) - 0.5;
    sum += textureSampleLevel(source, linearRepeat, uv + sign * (radius * 2.0 / ${fillSize}.0), 0);
  }
  return sum * 0.125;
}

@compute @workgroup_size(4,4,4)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let index = vec3i(id);
  let uv = (vec3f(id) + 0.5) / ${fillSize}.0;
  let local = textureLoad(source, index, 0);
  let spread = 0.55 * average(uv, 0.78) + 0.45 * average(uv, 1.65);
  let sky = 0.6 * local.z + 0.4 * spread.z + 0.35 * spread.x;
  let sun = 0.49 * local.y + 0.78 * spread.y;
  let layer = i32(U.uPrevious.x) * ${fillSize};
  textureStore(result, index + vec3i(0, 0, layer), vec4f(local.x, sun, sky, local.a));
}
`;

// Where the outermost grid may hold cloud, for blocks of two voxels a side. One
// that is empty says how far around it so are the others: 0, 1, 3 or 7 blocks,
// plus one. Any other has a bit for each voxel, from 16 up. Whole numbers, kept
// as floats at the head of the buffer.
export const leapSide = thermalSize / 2;
const leapHeader = /* wgsl */`
${wgslStructFromLayout('ThermalUniforms', layout)}
@group(0) @binding(0) var<uniform> U: ThermalUniforms;
@group(0) @binding(10) var<storage, read_write> leap: array<atomic<u32>>;
fn blockAt(id: vec3u) -> vec3i { return vec3i(id) + (vec3i(U.uGrid.xyz) >> vec3u(1u)) - ${leapSide / 2}; }
fn slot(block: vec3i) -> i32 {
  let at = (block % ${leapSide} + ${leapSide}) % ${leapSide};
  return (at.z * ${leapSide} + at.y) * ${leapSide} + at.x;
}
// Whether all there is so many blocks around was known before the grid moved.
fn settled(block: vec3i, around: i32) -> bool {
  let middle = vec3i(U.uPrevious.xyz);
  return U.uPrevious.w > 0.0 && all(2 * (block - around) - 1 >= middle - ${leapSide})
    && all(2 * (block + around) + 2 < middle + ${leapSide});
}
`;
const blockCode = /* wgsl */`
${leapHeader}
@group(0) @binding(1) var source: texture_3d<f32>;
@compute @workgroup_size(4,4,4)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let middle = vec3i(U.uGrid.xyz);
  let block = blockAt(id);
  if (settled(block, 0)) { return; }
  // Bits of the voxels that touch the first to the fourth place along each axis.
  let across = array<u32, 4>(0x55u, 0xffu, 0xffu, 0xaau);
  let along = array<u32, 4>(0x33u, 0xffu, 0xffu, 0xccu);
  let up = array<u32, 4>(0x0fu, 0xffu, 0xffu, 0xf0u);
  var bits = 0u;
  for (var i = 0; i < 64; i++) {
    let at = vec3i(i & 3, (i >> 2u) & 3, i >> 4u);
    let voxel = 2 * block + at - 1;
    // What scrolls in next is not known yet.
    if (any(voxel < middle - ${leapSide}) || any(voxel >= middle + ${leapSide})) { bits = 0xffu; break; }
    // Half a voxel's diagonal from cloud the field is up to 450 m below it.
    if (textureLoad(source, (voxel % ${thermalSize} + ${thermalSize}) % ${thermalSize}, 0).r > 0.16) {
      bits |= across[at.x] & along[at.y] & up[at.z];
    }
  }
  atomicStore(&leap[slot(block)], bitcast<u32>(select(1.0, 16.0 * f32(bits), bits > 0u)));
}
`;
const clearCode = (round) => /* wgsl */`
${leapHeader}
@compute @workgroup_size(4,4,4)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let block = blockAt(id);
  if (settled(block, 7) || bitcast<f32>(atomicLoad(&leap[slot(block)])) > 15.0) { return; }
  for (var i = 0; i < 27; i++) {
    let step = ${2 ** round} * (vec3i(i % 3, (i / 3) % 3, i / 9) - 1);
    let at = vec3i(id) + step;
    if (any(at < vec3i(0)) || any(at >= vec3i(${leapSide}))) { return; }
    let there = bitcast<f32>(atomicLoad(&leap[slot(block + step)]));
    if (there < ${2 ** round}.0 || there > 15.0) { return; }
  }
  atomicStore(&leap[slot(block)], bitcast<u32>(${2 ** (round + 1)}.0));
}
`;

// From where to where the last frame has seen no cloud, for small blocks of the
// screen. They lie behind the horizon blocks in the same buffer, two to an entry,
// followed by the mid-grid (100 m) clearance blocks.
export const sightColumns = 320;
export const sightRows = 180;
export const sightFirst = leapSide ** 3 / 4;
export const midLeapFirst = sightFirst + sightColumns * sightRows / 2;

const midLeapHeader = (midSide) => {
  const side = midSide / 4;
  return /* wgsl */`
${wgslStructFromLayout('ThermalUniforms', layout)}
@group(0) @binding(0) var<uniform> U: ThermalUniforms;
@group(0) @binding(10) var<storage, read_write> leap: array<atomic<u32>>;
fn blockAt(id: vec3u) -> vec3i { return vec3i(id) + (vec3i(U.uGrid.xyz) >> vec3u(2u)) - ${side / 2}; }
fn slot(block: vec3i) -> i32 {
  let at = (block % ${side} + ${side}) % ${side};
  return ${4 * midLeapFirst} + (at.z * ${side} + at.y) * ${side} + at.x;
}
fn settled(block: vec3i, around: i32) -> bool {
  let middle = vec3i(U.uPrevious.xyz);
  return U.uPrevious.w > 0.0 && all(4 * (block - around) - 1 >= middle - ${midSide / 2})
    && all(4 * (block + around) + 4 < middle + ${midSide / 2});
}
`;
};

const midBlockCode = (midSide) => /* wgsl */`
${midLeapHeader(midSide)}
@group(0) @binding(1) var source: texture_3d<f32>;
@compute @workgroup_size(4,4,4)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let middle = vec3i(U.uGrid.xyz);
  let block = blockAt(id);
  if (settled(block, 0)) { return; }
  // Conservative 1-voxel (100 m) guard ring around each 4x4x4 (400 m) block.
  let across = array<u32, 6>(0x55u, 0x55u, 0xffu, 0xffu, 0xaau, 0xaau);
  let along = array<u32, 6>(0x33u, 0x33u, 0xffu, 0xffu, 0xccu, 0xccu);
  let up = array<u32, 6>(0x0fu, 0x0fu, 0xffu, 0xffu, 0xf0u, 0xf0u);
  var bits = 0u;
  for (var z = 0; z < 6; z++) {
    let vz = 4 * block.z + z - 1;
    if (vz < middle.z - ${midSide / 2} || vz >= middle.z + ${midSide / 2}) { bits = 0xffu; break; }
    let wz = (vz % ${midSide} + ${midSide}) % ${midSide};
    for (var y = 0; y < 6; y++) {
      let vy = 4 * block.y + y - 1;
      if (vy < middle.y - ${midSide / 2} || vy >= middle.y + ${midSide / 2}) { bits = 0xffu; break; }
      let wy = (vy % ${midSide} + ${midSide}) % ${midSide};
      let yzMask = along[y] & up[z];
      for (var x = 0; x < 6; x++) {
        let vx = 4 * block.x + x - 1;
        if (vx < middle.x - ${midSide / 2} || vx >= middle.x + ${midSide / 2}) { bits = 0xffu; break; }
        let wx = (vx % ${midSide} + ${midSide}) % ${midSide};
        if (textureLoad(source, vec3i(wx, wy, wz), 0).r > 0.14) {
          bits |= across[x] & yzMask;
        }
      }
      if (bits == 0xffu) { break; }
    }
    if (bits == 0xffu) { break; }
  }
  atomicStore(&leap[slot(block)], bitcast<u32>(select(1.0, 16.0 * f32(bits), bits > 0u)));
}
`;

const midClearCode = (midSide, round) => {
  const side = midSide / 4;
  return /* wgsl */`
${midLeapHeader(midSide)}
@compute @workgroup_size(4,4,4)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let block = blockAt(id);
  if (settled(block, 7) || bitcast<f32>(atomicLoad(&leap[slot(block)])) > 15.0) { return; }
  for (var i = 0; i < 27; i++) {
    let step = ${2 ** round} * (vec3i(i % 3, (i / 3) % 3, i / 9) - 1);
    let at = vec3i(id) + step;
    if (any(at < vec3i(0)) || any(at >= vec3i(${side}))) { return; }
    let there = bitcast<f32>(atomicLoad(&leap[slot(block + step)]));
    if (there < ${2 ** round}.0 || there > 15.0) { return; }
  }
  atomicStore(&leap[slot(block)], bitcast<u32>(${2 ** (round + 1)}.0));
}
`;
};

const sightCode = /* wgsl */`
${wgslStructFromLayout('ThermalUniforms', layout)}
@group(0) @binding(0) var<uniform> U: ThermalUniforms;
@group(0) @binding(1) var rays: texture_2d<f32>;
@group(0) @binding(10) var<storage, read_write> sight: array<vec2f>;

// The nearest cloud on all rays of the last frame that passed through what the
// block shows from this distance on.
fn clearTo(id: vec2u, start: f32) -> f32 {
  let dims = vec2f(textureDimensions(rays));
  var low = vec2f(1.0e6);
  var high = vec2f(-1.0e6);
  for (var i = 0u; i < 8u; i++) {
    let corner = vec2f(id + (vec2u(i, i >> 1u) & vec2u(1u)));
    let ndc = (corner / vec2f(${sightColumns}.0, ${sightRows}.0) - 0.5) * vec2f(2.0, -2.0);
    let view = U.uInvProjection * vec4f(ndc, 1.0, 1.0);
    let rd = normalize((U.uWorldToLocal * (U.uCameraWorld * vec4f(view.xyz, 0.0))).xyz);
    let clip = U.uBefore * vec4f(rd * select(start, 1.0e6, i > 3u), 1.0);
    if (clip.w <= 0.0) { return 0.0; }
    let at = (clip.xy / clip.w * vec2f(0.5, -0.5) + 0.5) * dims;
    low = min(low, at);
    high = max(high, at);
  }
  if (any(low < vec2f(-1.0)) || any(high > dims + 1.0) || any(high - low > vec2f(24.0))) { return 0.0; }
  let first = max(vec2i(floor(low)) - 2, vec2i(0));
  let end = min(vec2i(ceil(high)) + 2, vec2i(dims));
  var nearest = 1.0e6;
  for (var y = first.y; y < end.y; y++) {
    for (var x = first.x; x < end.x; x++) {
      let ray = textureLoad(rays, vec2i(x, y), 0);
      nearest = min(nearest, select(abs(ray.x), 0.0, ray.w < 0.0));
    }
  }
  return nearest - min(0.02 * nearest, 1200.0) - 60.0 - U.uMoved.x;
}

@compute @workgroup_size(8,4)
fn main(@builtin(global_invocation_id) id: vec3u) {
  // Closer by, the way that the eye has gone shows other places in this direction.
  let start = max(1.0, 160.0 * U.uMoved.x);
  // Every block takes its turn to look for itself, lest a miss lasts.
  let due = (id.x + 5u * id.y + u32(U.uMoved.z)) % select(16u, 64u, U.uMoved.w > 0.0) == 0u;
  var run = vec2f(0.0);
  if (U.uMoved.y > 0.0 && !due) { run = vec2f(start, clearTo(id.xy, start)); }
  sight[${2 * sightFirst}u + id.y * ${sightColumns}u + id.x] = select(vec2f(0.0), run, run.y > run.x);
}
`;

function voxelTexture(device, label, n = thermalSize, depth = n) {
  return device.createTexture({
    label, dimension: '3d', size: [n, n, depth],
    format: 'rgba8unorm',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC,
  });
}

function dispatch(device, encoder, pass, buffer, bindings, output, label, n = thermalSize) {
  run(device, encoder, pass, buffer, bindings, output, label, Array.isArray(n) ? n : [n / 4, n / 4, n / 4]);
}

function gridTargets({ sizes, solar, fill }) {
  return [
    ['thermal.horizon'],
    ...sizes.flatMap((n, i) => [['thermal.field.' + i, n], ['thermal.probes.' + i, n]]),
    ['thermal.sun', solar, 128],
    ['thermal.scattering', fill, fill * 3], ['thermal.incident', fill, fill],
  ];
}

// Where the key of the forecast counts how often its two maps have been written.
export const forecastVersions = [4, 6];

export class ThermalVolume {
  constructor(renderer, uniforms, budget = thermalBudget(96)) {
    this.budget = budget;
    // Keep the sunward extent fixed as the sampling grid changes.
    const width = solarWidth(budget.solar);
    this.targets = gridTargets(budget);
    this.uniforms = uniforms;
    this.renderer = renderer;
    const device = renderer.backend.device;
    this.size = budget.sizes[0];
    this.midSide = budget.sizes[1];
    this.midLeapSide = this.midSide / 4;
    this.midLeapEnabled = true;
    this._midLeapReady = false;
    this.passes = [kernel(device, 'ThermalDensity', densityCode), kernel(device, 'ThermalVisibility', lightCode(budget.pitches[0], budget.packed)),
      kernel(device, 'ThermalScattering', fillCode(budget.fill)), kernel(device, 'ThermalForecast', forecastCode),
      kernel(device, 'ThermalDiffusion', diffusionCode(budget.fill)), kernel(device, 'ThermalSolar', solarCode(width)),
      kernel(device, 'ThermalPatches', patchCode),
      ...[0, 1, 2].map(round => kernel(device, 'ThermalReach' + round, widenCode(round))),
      kernel(device, 'ThermalBlocks', blockCode),
      ...[0, 1, 2].map(round => kernel(device, 'ThermalClear' + round, clearCode(round))),
      kernel(device, 'ThermalSight', sightCode),
      kernel(device, 'ThermalMidBlocks', midBlockCode(this.midSide)),
      ...[0, 1, 2].map(round => kernel(device, 'ThermalMidClear' + round, midClearCode(this.midSide, round)))];
    this.relief = new CloudRelief(renderer, budget.relief);
    this.sampler = device.createSampler({
      addressModeU: 'repeat', addressModeV: 'repeat', addressModeW: 'repeat',
      magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear',
    });
    this.grids = [];
    this.eye = new THREE.Vector3();
    uniforms.tRelief = { value: null };
    uniforms.tReliefSun = { value: null };
    uniforms.tReliefReach = { value: null };
    uniforms.tReliefVeil = { value: null };
    uniforms.tReliefCharts = { value: null };
    uniforms.uSolarOrigin = { value: new THREE.Vector4(0, 0, 0, 0) };
    uniforms.uSolarFrame = { value: new THREE.Matrix3() };
    uniforms.tSolarBeam = { value: null };
    this.solarSun = new THREE.Vector3();
    this.solarPitch = new THREE.Vector3(width, width, solarStep);
    this.solarDirection = new THREE.Vector3();
    this.solarX = new THREE.Vector3();
    this.solarY = new THREE.Vector3();
    this.sun = new THREE.Vector3();
    this.nextSun = new THREE.Vector3();
    this.sun2 = new THREE.Vector3();
    this.nextSun2 = new THREE.Vector3();
    this.reuse = new THREE.Vector4();
    uniforms.uReuse = { value: this.reuse };
    uniforms.uBefore = { value: new THREE.Matrix4() };
    uniforms.uMoved = { value: new THREE.Vector4() };
    this.last = { deck: new THREE.Matrix3(), eye: new THREE.Vector3(), view: new THREE.Matrix4(), projection: new THREE.Matrix4(), key: null };
    // Share snapped, integral cell coordinates with the eye. Rounding
    // the float32 eye again in the shader can shift a volume by two
    // cells for one frame when the camera crosses a half-cell boundary.
    uniforms.uFillOrigins = { value: new THREE.Matrix3() };
  }

  study({ seed, up, fw, radius, reference }) {
    const u = this.uniforms;
    u.uReference.value = Number(reference);
    if (this.fixture) {
      this.fixture.dispose();
      this.fixture = null;
    }
    u.uIsolated.value = Number(seed !== null);
    if (seed === null) {
      u.uCells.value = thermalTexture();
      return;
    }
    this.fixture = thermalTexture(seed);
    u.uCells.value = this.fixture;
    u.uStudyAxis.value.copy(up).addScaledVector(fw, 6000 / radius).normalize().applyMatrix3(u.uCloudMat.value);
  }

  // Rebuild on publication or when the compact forecast has to recenter.
  // Advect them with the same deck frame as the 3D hierarchy between those
  // updates. Re-entering the planet must not pick a different wind phase.
  prepare(planet) {
    if (this.water !== planet.liquidMat) {
      this.detachWater();
      this.water = planet.liquidMat;
    }
    const device = this.renderer.backend.device;
    const u = this.uniforms;
    this.relief.open(u);
    const low = u.uCloudTex.value;
    const high = u.uSurfaceTex.value;
    const columns = Math.min(2048, Math.max(512, 16 * Math.ceil(planet.R * 0.000182)));
    const width = Math.min(columns, this.budget.forecast);
    const window = u.uForecastWindow.value;
    if (width < columns) {
      // Keep native samples round the observer, with longitude wrapped.
      // Moving a window by multiples of three leaves the outer lattice
      // still too. Recenter only after crossing half the inner radius.
      const span = (3 * width - columns) / 2;
      const { x, y, z } = this.eye.copy(u.uCameraLocal.value).applyMatrix3(u.uCloudMat.value);
      const lon = columns * (0.5 + Math.atan2(-z, -x) / (2 * Math.PI)) - 0.5;
      const lat = (columns / 2 - 1) * Math.atan2(Math.hypot(x, z), y) / Math.PI;
      const start = lon - span / 2;
      const top = THREE.MathUtils.clamp(lat - span / 4, 0, (columns - span) / 2);
      let dx = start - window.x;
      dx -= columns * Math.round(dx / columns);
      if (window.z !== columns || Math.abs(dx) > span / 4 || Math.abs(top - window.y) > span / 8) {
        const first = 3 * Math.round(start / 3);
        window.set((first + columns) % columns, 3 * Math.round(top / 3), columns, span);
      }
    } else window.setScalar(0);
    const key = [planet, window.x, window.y, low, low.version, high, high.version, u.uShellBase.value, u.uLiftOn.value,
      u.uIsolated.value, u.uReference.value, u.uCells.value];
    if (this.forecastKey && key.every((v, i) => v === this.forecastKey[i])) return;
    this.forecastKey = key;
    const height = width / 2;
    if (this.forecast?.width !== width) {
      this.forecast?.destroy();
      this.forecast = device.createTexture({
        label: 'thermal.forecast', size: [width, height, 7], format: 'rgba16float',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC,
      });
      this.forecastView = this.forecast.createView();
      u.tForecast.value = this.forecast;
      this.chart?.destroy();
      this.chart = device.createBuffer({
        label: 'thermal.reach', size: width / 2 * height / 2 * 8 * 3, usage: GPUBufferUsage.STORAGE,
      });
    }
    const view = (texture, kind) => resolveGpuTexture(this.renderer, device, texture, kind).createView();
    this.inputs = [
      view(u.uNoise.value, '3d'), this.sampler, view(low, '2d'), view(high, '2d'),
      view(u.uDetailNoise.value, '3d'), this.sampler, view(u.uCells.value, '3d'), this.forecastView,
    ];
    const forecastInputs = this.inputs.slice(0, 6);
    this.inputs[2] = this.inputs[3] = null;
    if (u.uIsolated.value > 0) return;
    this.forecastBuffer ??= device.createBuffer({ size: packed.byteSize, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const hours = low.userData?.weatherAtlas?.hours;
    let settings = u;
    if (Number.isFinite(hours) && Number.isFinite(planet.cloudSpinBase)) {
      const angle = planet.cloudSpinBase + hours * (planet.weatherField?.windRadiansPerHour ?? 0.05);
      const c = Math.cos(angle), s = Math.sin(angle);
      const deck = new THREE.Matrix3().set(c, 0, -s, 0, 1, 0, s, 0, c);
      settings = { ...u, uCloudMat: { value: deck }, uEvolve: { value: (hours / 14) % 1024 } };
    }
    settings = { ...settings, uGrid: { value: new THREE.Vector4(width / 2, height / 2, 0, 0) } };
    device.queue.writeBuffer(this.forecastBuffer, 0, packUniforms(packed, settings));
    const encoder = device.createCommandEncoder();
    dispatch(device, encoder, this.passes[3], this.forecastBuffer, forecastInputs,
      this.forecastView, 'Cloud forecast', [width / 8, height / 8, 1]);
    const chart = { buffer: this.chart };
    const patches = [Math.ceil(width / 16), Math.ceil(height / 16), 1];
    const neighbours = [null, null, null, null, null, null, null, this.forecastView];
    dispatch(device, encoder, this.passes[6], this.forecastBuffer, neighbours, chart, 'Cloud patches', patches);
    dispatch(device, encoder, this.passes[7], this.forecastBuffer, [], chart, 'Cloud reach 1', patches);
    dispatch(device, encoder, this.passes[8], this.forecastBuffer, [], chart, 'Cloud reach 4', patches);
    dispatch(device, encoder, this.passes[9], this.forecastBuffer, [null, null, null, null, null, null, null, null, chart],
      this.forecastView, 'Cloud reach 13', patches);
    device.queue.submit([encoder.finish()]);
  }

  // D3D can defer allocating and clearing 3D textures until their first
  // use. Touch a single texel on the GPU, without mapping it or waiting
  // for the queue. Never expose a partial set to a cloud draw.
  stageGrid() {
    if (this.grids.length) return false;
    const device = this.renderer.backend.device;
    const pending = this.pendingGrids ??= new Map();
    const spec = this.targets[pending.size];
    if (!spec) return false;
    const texture = voxelTexture(device, ...spec);
    pending.set(spec[0], texture);
    this.touchBuffer ??= device.createBuffer({ size: 4, usage: GPUBufferUsage.COPY_DST });
    const encoder = device.createCommandEncoder({ label: 'Cloud volume residency' });
    encoder.copyTextureToBuffer({ texture }, { buffer: this.touchBuffer }, [1, 1, 1]);
    device.queue.submit([encoder.finish()]);
    return true;
  }

  takeGrid(label) {
    const texture = this.pendingGrids?.get(label);
    if (!texture) return voxelTexture(this.renderer.backend.device, ...this.targets.find(spec => spec[0] === label));
    this.pendingGrids.delete(label);
    return texture;
  }

  createGrids() {
    const device = this.renderer.backend.device;
    const buffer = () => device.createBuffer({ size: packed.byteSize, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.fill = this.takeGrid('thermal.scattering');
    this.fillView = this.fill.createView();
    this.incident = this.takeGrid('thermal.incident');
    this.incidentView = this.incident.createView();
    const outer = this.takeGrid('thermal.horizon');
    this.horizon = {
      field: outer, fieldView: outer.createView(), densityBuffer: buffer(),
      previous: new THREE.Vector4(), center: new THREE.Vector3(), pitch: horizonPitch,
    };
    for (const [i, pitch] of this.budget.pitches.entries()) {
      const field = this.takeGrid('thermal.field.' + i);
      const light = this.takeGrid('thermal.probes.' + i);
      this.grids.push({
        pitch, layer: i, field, light, densityBuffer: buffer(), lightBuffer: buffer(),
        fieldView: field.createView(), lightView: light.createView(),
        previous: new THREE.Vector4(), center: new THREE.Vector3(),
      });
    }
  }

  updateSolar(encoder, sun, range, dirty) {
    const u = this.uniforms;
    const device = this.renderer.backend.device;
    if (!this.solar) {
      this.solar = this.takeGrid('thermal.sun');
      u.tSolarBeam.value = this.solar;
      this.solarView = this.solar.createView();
      this.solarBuffer = device.createBuffer({ size: packed.byteSize, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    }
    const axis = this.solarDirection.copy(sun).normalize();
    const x = Math.abs(axis.y) < 0.95 ? this.solarX.set(0, 1, 0) : this.solarX.set(0, 0, 1);
    x.cross(axis).normalize();
    const y = this.solarY.crossVectors(axis, x);
    const pitch = this.solarPitch.x * range, step = this.solarPitch.z * range;
    const sx = Math.round(this.eye.dot(x) / pitch), sy = Math.round(this.eye.dot(y) / pitch);
    const sz = Math.round(this.eye.dot(axis) / step);
    const cached = u.uSolarOrigin.value;
    if (dirty || cached.w === 0 || Math.abs(cached.x - sx) > 4 || Math.abs(cached.y - sy) > 4
        || Math.abs(cached.z - sz) > 3 || this.solarSun.distanceToSquared(axis) > 2.5e-7) {
      this.solarSun.copy(axis);
      cached.set(sx, sy, sz, range);
      const frame = u.uSolarFrame.value;
      frame.set(x.x, y.x, axis.x, x.y, y.y, axis.y, x.z, y.z, axis.z);
      device.queue.writeBuffer(this.solarBuffer, 0, packUniforms(packed, u));
      dispatch(device, encoder, this.passes[5], this.solarBuffer, this.inputs, this.solarView, 'Cloud sun columns', [this.budget.solar, this.budget.solar, 1]);
    }
  }

  render(encoder) {
    const u = this.uniforms;
    const camera = u.uCameraLocal.value;
    const range = Math.min(1, u.uShellDepth.value / 7000);
    const r = camera.length();
    this.eye.copy(camera).applyMatrix3(u.uCloudMat.value);
    this.relief.update(encoder, { eye: this.eye, key: this.forecastKey, inputs: this.inputs, uniforms: u });
    // The full reference and the two real-time draws share this layout.
    // Keep what is known to be clear in a buffer to leave the last sampled
    // texture binding available for the solar volume.
    const device = this.renderer.backend.device;
    this.bounds ??= device.createBuffer({
      label: 'thermal.bounds', size: midLeapFirst * 16 + this.midLeapSide ** 3 * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    u.tThermalBounds.value = this.bounds;
    u.uLightOrigin.value.setScalar(0);
    if (this.water) this.water.userData.reflectionGrid = null;
    if (r > u.uShellTop.value + 15900 * range) return;
    if (!this.grids.length) this.createGrids();
    const [far, mid, near] = this.grids;
    u.uLightOrigin.value.set(this.eye.x, this.eye.y, this.eye.z, range);
    u.tCloudField.value = near.light;
    u.tCloudLight.value = mid.light;
    u.tThermalFar.value = far.light;
    // The sea renders before the sky. Lend it the last complete scrolling
    // volume, with the origin used to fill it, for its next draw.
    if (this.water) {
      const probe = far.water ??= { isCloudVolume: true, texture: far.light,
        wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, wrapR: THREE.RepeatWrapping,
        minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, anisotropy: 1,
        origin: new THREE.Vector4(), shell: new THREE.Vector2() };
      probe.origin.copy(u.uLightOrigin.value);
      probe.origin.w *= far.pitch / 288;
      probe.shell.set(u.uShellBase.value,u.uShellDepth.value);
      this.water.userData.reflectionGrid = probe;
    }
    u.tThermalFill.value = this.fill;
    const inputs = this.inputs;
    const gridKey = this.forecastKey;
    const dirty = gridKey !== this.filled;
    const sun = this.nextSun.copy(u.uSunDirection0.value).applyMatrix3(u.uCloudMat.value);
    const sun2 = this.nextSun2.copy(u.uSunDirection1.value).applyMatrix3(u.uCloudMat.value);
    const sunChanged = dirty || this.sun.distanceToSquared(sun) > 2.5e-8
      || (u.uSunEnergy1.value > 0.001 && this.sun2.distanceToSquared(sun2) > 2.5e-8);
    if (sunChanged) {
      this.sun.copy(sun);
      this.sun2.copy(sun2);
    }
    if (!u.uReference.value) this.updateSolar(encoder, sun, range, dirty);
    this.filled = gridKey;
    let parent;
    for (const g of [this.horizon, ...this.grids]) {
      const width = g.pitch * range;
      const center = g.center.copy(this.eye).divideScalar(width).round();
      if (g !== this.horizon) center.toArray(u.uFillOrigins.value.elements, 3 * g.layer);
      const p = g.previous;
      this.reuse.copy(p);
      this.reuse.w = sunChanged ? 0 : g.field.width / 2 - 20;
      if (dirty || p.x !== center.x || p.y !== center.y || p.z !== center.z) {
        const grid = { value: new THREE.Vector4(center.x, center.y, center.z, width) };
        if (dirty) p.w = 0;
        device.queue.writeBuffer(g.densityBuffer, 0, packUniforms(packed, { ...u, uGrid: grid, uPrevious: { value: p } }));
        dispatch(device, encoder, this.passes[0], g.densityBuffer, inputs, g.fieldView, 'Cloud mass ' + g.pitch, g.field.width);
        p.set(center.x, center.y, center.z, g.field.width / 2);
        if (g === this.horizon) {
          for (let k = 10; k < 14; k++) {
            dispatch(device, encoder, this.passes[k], g.densityBuffer, k === 10 ? [g.fieldView] : [], { buffer: this.bounds },
              'Cloud clearance ' + (k - 10), leapSide);
          }
        } else if (g === mid) {
          if (this.midLeapEnabled) {
            for (let k = 15; k < 19; k++) {
              dispatch(device, encoder, this.passes[k], g.densityBuffer, k === 15 ? [g.fieldView] : [], { buffer: this.bounds },
                'Cloud mid clearance ' + (k - 15), this.midLeapSide);
            }
            this._midLeapReady = true;
          } else if (this._midLeapReady || dirty) {
            encoder.clearBuffer(this.bounds, midLeapFirst * 16);
            this._midLeapReady = false;
          }
        }
      } else {
        if (g === mid) {
          if (!this.midLeapEnabled && this._midLeapReady) {
            encoder.clearBuffer(this.bounds, midLeapFirst * 16);
            this._midLeapReady = false;
          } else if (this.midLeapEnabled && !this._midLeapReady) {
            const grid = { value: new THREE.Vector4(center.x, center.y, center.z, width) };
            const prevZero = { value: new THREE.Vector4(center.x, center.y, center.z, 0) };
            device.queue.writeBuffer(g.densityBuffer, 0, packUniforms(packed, { ...u, uGrid: grid, uPrevious: prevZero }));
            for (let k = 15; k < 19; k++) {
              dispatch(device, encoder, this.passes[k], g.densityBuffer, k === 15 ? [g.fieldView] : [], { buffer: this.bounds },
                'Cloud mid clearance ' + (k - 15), this.midLeapSide);
            }
            this._midLeapReady = true;
          }
        }
        if (!sunChanged) {
          if (g !== this.horizon) parent = g;
          continue;
        }
      }
      if (g === this.horizon) continue;
      const grid = { value: new THREE.Vector4(center.x, center.y, center.z, width) };
      const previous = { value: new THREE.Vector4(g.layer, 0, 0, (parent?.pitch || 0) * range) };
      device.queue.writeBuffer(g.lightBuffer, 0, packUniforms(packed, { ...u, uGrid: grid, uPrevious: previous }));
      dispatch(device, encoder, this.passes[1], g.lightBuffer,
        [g.fieldView, this.sampler, parent?.lightView || this.horizon.fieldView], g.lightView, 'Cloud lighting ' + g.pitch, g.field.width);
      dispatch(device, encoder, this.passes[2], g.lightBuffer,
        [g.lightView, this.sampler, g.fieldView], this.incidentView, 'Cloud scattering ' + g.pitch, this.budget.fill);
      dispatch(device, encoder, this.passes[4], g.lightBuffer,
        [this.incidentView, this.sampler], this.fillView, 'Cloud diffusion ' + g.pitch, this.budget.fill);
      parent = g;
    }
  }

  // Tell the coming march how far the last one, whose rays these are, saw clear air.
  recall(encoder, rays) {
    const u = this.uniforms, { last } = this, device = this.renderer.backend.device;
    const deck = u.uCloudMat.value, eye = u.uCameraLocal.value;
    turn.copy(last.deck).transpose().multiply(deck);
    shift.copy(eye).applyMatrix3(turn).sub(last.eye);
    u.uBefore.value.setFromMatrix3(turn).setPosition(shift).premultiply(last.view).premultiply(last.projection);
    const known = rays && last.key === this.forecastKey && u.uReference.value === 0;
    u.uMoved.value.set(shift.length(), known ? 1 : 0, (u.uMoved.value.z + 1) % (this.midLeapEnabled ? 64 : 16), this.midLeapEnabled ? 1 : 0);
    last.key = this.forecastKey;
    last.deck.copy(deck);
    last.eye.copy(eye);
    last.view.multiplyMatrices(u.uWorldToLocal.value, u.uCameraWorld.value).setPosition(0, 0, 0).transpose();
    last.projection.copy(u.uInvProjection.value).invert();
    if (!this.bounds) return;
    if (this.sightOf !== rays) {
      this.sightOf = rays;
      this.sightView = rays?.createView({ dimension: '2d', arrayLayerCount: 1 });
    }
    if (!rays) {
      encoder.clearBuffer(this.bounds, sightFirst * 16, sightColumns * sightRows * 8);
      return;
    }
    this.sightBuffer ??= device.createBuffer({ size: packed.byteSize, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.sightBuffer, 0, packUniforms(packed, u));
    dispatch(device, encoder, this.passes[14], this.sightBuffer, [this.sightView], { buffer: this.bounds },
      'Cloud sight', [sightColumns / 8, sightRows / 4, 1]);
  }

  detachWater() {
    if (this.water && this.water.userData.reflectionGrid === this.grids[0]?.water) {
      this.water.userData.reflectionGrid = null;
    }
    this.water = null;
  }

  releaseTargets() {
    this.detachWater();
    for (const texture of this.pendingGrids?.values() || []) texture.destroy();
    this.pendingGrids?.clear();
    this.touchBuffer?.destroy();
    this.touchBuffer = null;
    const u = this.uniforms;
    u.tCloudLight.value = null;
    u.tCloudField.value = null;
    u.tThermalFar.value = null;
    u.tThermalFill.value = null;
    u.tSolarBeam.value = null;
    this.relief.releaseTargets(u);
    this.solar?.destroy();
    this.solarBuffer?.destroy();
    this.solar = this.solarView = this.solarBuffer = null;
    u.uSolarOrigin.value.w = 0;
    u.tForecast.value = null;
    this.bounds?.destroy();
    this.sightBuffer?.destroy();
    u.tThermalBounds.value = null;
    this.bounds = this.sightBuffer = this.sightOf = this.sightView = null;
    this.forecast?.destroy();
    this.forecastBuffer?.destroy();
    this.chart?.destroy();
    this.forecast = this.forecastView = this.forecastBuffer = this.chart = null;
    this.inputs = null;
    this.forecastKey = null;
    this.incident?.destroy();
    this.incident = this.incidentView = null;
    this.fill?.destroy();
    this.fill = this.fillView = null;
    this.horizon?.field.destroy();
    this.horizon?.densityBuffer.destroy();
    this.horizon = null;
    for (const g of this.grids) {
      g.field.destroy();
      g.light.destroy();
      g.densityBuffer.destroy();
      g.lightBuffer.destroy();
    }
    this.grids.length = 0;
    this.filled = this.last.key = null;
    this._midLeapReady = false;
  }

  dispose() {
    this.releaseTargets();
    this.fixture?.dispose();
  }
}
