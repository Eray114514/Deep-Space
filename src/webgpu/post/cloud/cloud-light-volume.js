// A cube fixed to the moving deck. Pack its slices in an eight-column
// atlas so the ordinary fullscreen passes can build it on the GPU.
import * as THREE from 'three';
import { WgslPass } from '../wgsl-pass.js';
import { fullscreenVsWGSL, wgslStructFromLayout } from '../common/depth-wgsl.js';
import {
  cloudFieldBindingsWGSL, cloudFieldTextures, cloudFieldUniformLayout, cloudFieldWGSL,
} from './cloud-field-wgsl.js';

export function gridSize(steps) {
  return steps >= 96 ? 160 : 48;
}

// Leave room for gathering, the solar path and interpolation.
function gridReach(size) {
  return size / 2 - 10;
}

function gridWGSL(size) {
  const width = size * 8;
  const height = size * (size / 8);
  // Keep nine cells beyond the fade for the gather (4), light path
  // (4.25) and interpolation. Allow half a cell for origin snapping.
  const reach = gridReach(size);
  const bounceReach = 14;
  // Snapping and trilinear filtering extend the sphere by at most
  // 1.5 * sqrt(3) cells. Incident light needs four more for the gather.
  const gatherRadius = reach + 3;
  const incidentRadius = gatherRadius + 4;
  return /* wgsl */`
const LIGHT_REACH = ${reach}.0;
const BOUNCE_REACH = ${bounceReach}.0;
const GATHER_RADIUS = ${gatherRadius}.0;
const INCIDENT_RADIUS = ${incidentRadius}.0;
const SIDE = ${size};
const CENTER = vec3f(${size / 2 - 0.5});

fn cellIndex(pixel: vec2i) -> vec3i {
  let tile = pixel / SIDE;
  return vec3i(pixel % SIDE, tile.x + 8 * tile.y);
}

fn atlasPixel(cell: vec3i) -> vec2i {
  return cell.xy + SIDE * vec2i(cell.z % 8, cell.z / 8);
}

// Interpolate within each tile, then between slices. Never filter
// across a tile border, even when building the unused outer apron.
fn sampleGrid(tex: texture_2d<f32>, smp: sampler, coord: vec3f) -> vec4f {
  let p = clamp(coord, vec3f(0.0), vec3f(f32(SIDE - 1)));
  let lo = vec3i(p);
  let hi = vec3i(lo.xy, min(lo.z + 1, SIDE - 1));
  let offset = fract(p.xy) + 0.5;
  let dims = vec2f(${width}.0, ${height}.0);
  let a = textureSampleLevel(tex, smp, (vec2f(atlasPixel(lo)) + offset) / dims, 0.0);
  let b = textureSampleLevel(tex, smp, (vec2f(atlasPixel(hi)) + offset) / dims, 0.0);
  return mix(a, b, fract(p.z));
}
`;
}

export function cloudLightLookupWGSL(steps) {
  const size = gridSize(steps);
  return /* wgsl */`
${gridWGSL(size)}

fn sampleCloudLight(p: vec3f, displaced: vec3f) -> vec3f {
  let q = (U.uCloudMat * p - U.uLightOrigin.xyz) / U.uLightOrigin.w + CENTER;
  return sampleGrid(tCloudLight, sCloudLight, q + displaced).rgb;
}
`;
}

const densityLayout = [...cloudFieldUniformLayout, ['uLightOrigin', 'vec4f'], ['uExtinction', 'f32']];
const densityWGSL = size => /* wgsl */`
${wgslStructFromLayout('DensityUniforms', densityLayout)}
@group(0) @binding(0) var<uniform> U: DensityUniforms;
${cloudFieldBindingsWGSL}
${fullscreenVsWGSL}
${cloudFieldWGSL}
${gridWGSL(size)}

@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let step = U.uLightOrigin.w;
  let q = U.uLightOrigin.xyz + (vec3f(cellIndex(vec2i(in.pos.xy))) - CENTER) * step;
  let p = transpose(U.uCloudMat) * q;
  let radius = length(p);
  if (radius < U.uShellBase || radius > U.uShellTop) { return vec4f(0.0); }
  let weather = weatherSampleAt(p);
  applyCloudWeather(weather);
  gFootprint = step * select(0.35, 0.10, SIDE > 48);
  gStepFilter = step * select(0.5, 0.25, SIDE > 48);
  let d = cloudDensity(p, weather.cov, 1, 1.0, weather.lift);
  return vec4f(min(d * step * U.uExtinction * 0.25, 1.0), gCrown, gHollow, gTurret);
}
`;

const lightLayout = [['uLightOrigin', 'vec4f'], ['uCloudMat', 'mat3x3f'], ['uSunDirection0', 'vec3f']];
const lightWGSL = size => /* wgsl */`
${wgslStructFromLayout('LightUniforms', lightLayout)}
@group(0) @binding(0) var<uniform> U: LightUniforms;
@group(0) @binding(1) var density: texture_2d<f32>;
@group(0) @binding(2) var linearSampler: sampler;
${fullscreenVsWGSL}
${gridWGSL(size)}

fn depthToSky(q: vec3f, dir: vec3f) -> f32 {
  return 4.0 * (sampleGrid(density, linearSampler, q + dir).r
    + 1.5 * sampleGrid(density, linearSampler, q + 2.25 * dir).r
    + 2.5 * sampleGrid(density, linearSampler, q + 4.25 * dir).r);
}

@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let cell = cellIndex(vec2i(in.pos.xy));
  let q = vec3f(cell);
  if (distance(q, CENTER) > INCIDENT_RADIUS) { return vec4f(0.0); }
  let up = normalize(U.uLightOrigin.xyz + (q - CENTER) * U.uLightOrigin.w);
  let tau = 4.0 * textureLoad(density, vec2i(in.pos.xy), 0).r;
  let sunlight = depthToSky(q, normalize(U.uCloudMat * U.uSunDirection0));
  let sky = exp(-0.45 * (0.5 * tau + depthToSky(q, up)));
  let transmission = exp(-tau);
  let reflected = (1.0 - transmission) * exp(-0.64 * sunlight);
  // Store optical depth, not transmittance. Dark probes still carry
  // distinct higher scattering orders after trilinear reconstruction.
  return vec4f(sky, reflected, transmission, min(1.0, sunlight / 16.0));
}
`;

const gatherWGSL = size => /* wgsl */`
@group(0) @binding(1) var light: texture_2d<f32>;
${fullscreenVsWGSL}
${gridWGSL(size)}

fn incident(cell: vec3i) -> vec3f {
  return textureLoad(light, atlasPixel(clamp(cell, vec3i(0), vec3i(SIDE - 1))), 0).rgb;
}

// More distant lit material only contributes through the intervening
// air. Keep open sky separate from occupied, sunlit cloud for tinting.
fn gather(cell: vec3i, dir: vec3i) -> vec2f {
  let a = incident(cell + dir);
  let b = incident(cell + 2 * dir);
  let c = incident(cell + 4 * dir);
  return vec2f(0.6 * a.r + 0.4 * b.r, a.g + a.b * (b.g + b.b * c.g));
}

// Shorter stencil along the longer diagonals. These pick up bright
// openings between the axial rays, especially at a bend in a valley.
fn corner(cell: vec3i, dir: vec3i) -> f32 {
  let a = incident(cell + dir);
  let b = incident(cell + 2 * dir);
  return a.g + a.b * a.b * b.g;
}

@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let cell = cellIndex(vec2i(in.pos.xy));
  if (distance(vec3f(cell), CENTER) > GATHER_RADIUS) { return vec4f(0.0); }
  let opticalDepth = textureLoad(light, vec2i(in.pos.xy), 0).a;
  // Expand occupied cells along the diagonals. The marcher can use a
  // longer stride in open air without jumping over the leading edge.
  var occupied = 0.0;
  if (SIDE > 48) {
    for (var i = 0; i < 8; i++) {
      let sign = vec3i(i & 1, (i >> 1) & 1, i >> 2) * 2 - 1;
      occupied = max(occupied, 1.0 - incident(cell + sign).b);
    }
    occupied = max(occupied, 1.0 - incident(cell).b);
  }
  if (distance(vec3f(cell), CENTER) > BOUNCE_REACH + 3.0) {
    return vec4f(0.0, 0.0, opticalDepth, occupied);
  }
  let x = vec3i(1, 0, 0);
  let y = vec3i(0, 1, 0);
  let z = vec3i(0, 0, 1);
  let around = (gather(cell, x) + gather(cell, -x) + gather(cell, y)
    + gather(cell, -y) + gather(cell, z) + gather(cell, -z)) / 6.0;
  let diagonal = (corner(cell, x + y + z) + corner(cell, x + y - z)
    + corner(cell, x - y + z) + corner(cell, x - y - z)
    + corner(cell, -x + y + z) + corner(cell, -x + y - z)
    + corner(cell, -x - y + z) + corner(cell, -x - y - z)) / 8.0;
  let here = incident(cell);
  let bounce = mix(around.g, diagonal, 0.42) * sqrt(here.b);
  return vec4f(mix(around.r, here.r, 0.28), bounce, opticalDepth, occupied);
}
`;

export class CloudLightVolume {
  constructor(renderer, uniforms, steps) {
    const size = gridSize(steps);
    this.size = size;
    const width = size * 8;
    const height = size * (size / 8);
    this.uniforms = uniforms;
    this.center = new THREE.Vector3();
    this.targets = [];
    this.passes = [];
    this.nextPipeline = 0;
    const stage = (label, code, layout, textures) => {
      const target = new THREE.RenderTarget(width, height, { depthBuffer: false });
      target.texture.name = label;
      this.targets.push(target);
      this.passes.push(new WgslPass(renderer, { label, code, layout, textures, uniforms }));
      return target.texture;
    };
    this.density = stage('CloudDensityGrid', densityWGSL(size), densityLayout, cloudFieldTextures);
    const light = stage('CloudIncidentGrid', lightWGSL(size), lightLayout, { 1: { texture: this.density, kind: '2d', sampler: true } });
    this.result = stage('CloudBounceGrid', gatherWGSL(size), [], { 1: { texture: light, kind: '2d' } });
  }

  render(encoder) {
    const u = this.uniforms;
    const eye = u.uCameraLocal.value;
    const step = Math.min(this.size > 48 ? 192 : 416, u.uShellDepth.value / 24);
    const r = eye.length();
    const range = gridReach(this.size) * step;
    const sun = u.uSunDirection0.value;
    const dark = eye.dot(sun) < -(0.14 * r + range) * sun.length();
    // Refresh from this frame's weather and sun. Snapping to a cell
    // preserves all overlapping probes as the camera moves.
    if (dark || r > u.uShellTop.value + range || r < u.uShellBase.value - range) {
      // Start one immutable pipeline per approach frame. Don't allocate
      // grid textures in orbit or wait for compilation on a camera cut.
      // WgslPass keeps the synchronous first draw as a fallback.
      if (!dark && r > u.uShellTop.value + range && r < u.uShellTop.value + range + 80000
          && this.nextPipeline < this.passes.length) {
        this.passes[this.nextPipeline++].prewarmAsync('rgba8unorm').catch(() => {});
      }
      u.uLightOrigin.value.setScalar(0);
      u.tCloudLight.value = null;
      u.tCloudField.value = null;
      return;
    }
    this.nextPipeline = this.passes.length;
    const center = this.center.copy(eye).applyMatrix3(u.uCloudMat.value).divideScalar(step).round().multiplyScalar(step);
    u.uLightOrigin.value.set(center.x, center.y, center.z, step);
    for (let i = 0; i < this.passes.length; i++) this.passes[i].render(this.targets[i], { encoder });
    u.tCloudLight.value = this.result;
    u.tCloudField.value = this.density;
  }

  releaseTargets() {
    this.uniforms.tCloudLight.value = null;
    this.uniforms.tCloudField.value = null;
    for (const target of this.targets) target.dispose();
  }

  dispose() {
    for (const pass of this.passes) pass.dispose();
  }
}
