// 1/8-resolution conservative cloud-tile bounds pre-pass.
// Computes per-8x8-march-tile [tEntry, tExit] intervals using tOcclusionDepth
// (terrain max cut) and the 3D Chebyshev clearance fields in tThermalBounds
// (horizon 512m + mid 100m), followed by a 3x3 conservative reduction so thin
// wisps, turrets, and mountain silhouettes are never clipped.
import { computeUniformLayout, packUniforms } from '../wgsl-pass.js';
import { depthHelpersWGSL, wgslStructFromLayout } from '../common/depth-wgsl.js';
import { kernel } from './cloud-kernel.js';
import { horizonPitch, leapSide, midLeapFirst } from './thermal-volume.js';

export const cloudCoarseUniformLayout = [
  ['uInvProjection', 'mat4x4f'],
  ['uCameraWorld', 'mat4x4f'],
  ['uWorldToLocal', 'mat4x4f'],
  ['uCloudMat', 'mat3x3f'],
  ['uCameraLocal', 'vec3f'],
  ['uCameraFar', 'f32'],
  ['uLightOrigin', 'vec4f'],
  ['uGroundR', 'f32'],
  ['uShellBase', 'f32'],
  ['uShellTop', 'f32'],
  ['uShellDepth', 'f32'],
  ['uMarchTexel', 'vec2f'],
  ['uSceneJitterUv', 'vec2f'],
  ['uHasOcclusion', 'f32'],
  ['uTilesX', 'u32'],
  ['uTilesY', 'u32'],
  ['uSceneDimsX', 'u32'],
  ['uSceneDimsY', 'u32'],
  ['uPad0', 'u32'],
  ['uPad1', 'u32'],
  ['uPad2', 'u32'],
];

const packedCoarseLayout = computeUniformLayout(cloudCoarseUniformLayout);

function makeCoarseMarchWGSL({ middlePitch, midSide, useLogDepth }) {
  const midLeapSide = midSide / 4;
  return /* wgsl */`
${wgslStructFromLayout('CloudCoarseUniforms', cloudCoarseUniformLayout)}

@group(0) @binding(0) var<uniform> U: CloudCoarseUniforms;
@group(0) @binding(1) var tOcclusionDepth: texture_2d<f32>;
@group(0) @binding(2) var<storage, read> tThermalBounds: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> rawBounds: array<vec2f>;

${depthHelpersWGSL.replace('override USE_LOG_DEPTH: bool = false;', `const USE_LOG_DEPTH: bool = ${useLogDepth ? 'true' : 'false'};`)}

fn sphereHits(origin: vec3f, radius: f32, direction: vec3f) -> vec2f {
  let b = dot(origin, direction);
  let closest = length(origin - direction * b);
  let disc = (radius - closest) * (radius + closest);
  if (disc < 0.0) { return vec2f(-1.0); }
  let root = sqrt(disc);
  return vec2f(-b - root, -b + root);
}

fn rayDirAt(uv: vec2f, outForward: ptr<function, f32>) -> vec3f {
  let view = U.uInvProjection * vec4f(uvToNdc(uv), 1.0, 1.0);
  let dv = normalize(view.xyz / max(abs(view.w), 1e-6));
  *outForward = max(-dv.z, 0.0005);
  let dw = normalize((U.uCameraWorld * vec4f(dv, 0.0)).xyz);
  return normalize((U.uWorldToLocal * vec4f(dw, 0.0)).xyz);
}

// Conservative 3D Chebyshev ball clearance around q from both horizon (512m) and mid (100m) tables.
fn ballClearance(q: vec3f, t: f32, scale: f32) -> f32 {
  var best = 0.0;
  let size = ${2 * horizonPitch}.0 * scale;
  if (t <= ${0.44 * leapSide} * size) {
    let at = floor(q / size);
    let block = (vec3i(at) % ${leapSide} + ${leapSide}) % ${leapSide};
    let slot = (block.z * ${leapSide} + block.y) * ${leapSide} + block.x;
    let known = u32(tThermalBounds[slot / 4][slot % 4]);
    if (known > 1u && known < 16u) {
      best = max(best, size * f32(known - 1u));
    }
  }
  let mSize = ${4 * middlePitch}.0 * scale;
  if (t > 120.0 * scale && t < ${0.42 * midLeapSide} * mSize) {
    let mAt = floor(q / mSize);
    let mBlock = (vec3i(mAt) % ${midLeapSide} + ${midLeapSide}) % ${midLeapSide};
    let mSlot = (mBlock.z * ${midLeapSide} + mBlock.y) * ${midLeapSide} + mBlock.x;
    let mKnown = u32(tThermalBounds[${midLeapFirst}u + u32(mSlot) / 4u][u32(mSlot) % 4u]);
    if (mKnown > 1u && mKnown < 16u) {
      best = max(best, mSize * f32(mKnown - 1u));
    }
  }
  return best;
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= U.uTilesX || gid.y >= U.uTilesY) { return; }
  let tileIdx = gid.y * U.uTilesX + gid.x;
  let scale = U.uLightOrigin.w;
  if (scale <= 0.0) {
    rawBounds[tileIdx] = vec2f(0.0, 1.0e12);
    return;
  }

  let uvMin = vec2f(gid.xy) * 8.0 * U.uMarchTexel;
  let uvMax = min(vec2f(1.0), (vec2f(gid.xy) + 1.0) * 8.0 * U.uMarchTexel);
  let uvCenter = 0.5 * (uvMin + uvMax);

  var fwdC = 1.0;
  let rdC = rayDirAt(uvCenter, &fwdC);
  var minFwd = fwdC;
  var coneSin = 0.0;
  let ro = U.uCameraLocal;
  let r0 = length(ro);
  let compact = min(1.0, U.uShellDepth / 7000.0);

  // Conservative shell entry/exit across center + 4 tile corners.
  var t0 = 1.0e12;
  var t1 = -1.0;
  var anyFarBank = false;
  let corners = array<vec2f, 5>(
    uvCenter,
    vec2f(uvMin.x, uvMin.y),
    vec2f(uvMax.x, uvMin.y),
    vec2f(uvMin.x, uvMax.y),
    vec2f(uvMax.x, uvMax.y),
  );
  for (var c = 0; c < 5; c++) {
    var fwd = 1.0;
    let rd = select(rayDirAt(corners[c], &fwd), rdC, c == 0);
    if (c == 0) { fwd = fwdC; }
    minFwd = min(minFwd, fwd);
    let sinA = sqrt(max(0.0, 1.0 - clamp(dot(rdC, rd), -1.0, 1.0) * clamp(dot(rdC, rd), -1.0, 1.0)));
    coneSin = max(coneSin, sinA);

    let outer = sphereHits(ro, U.uShellTop, rd);
    let inner = sphereHits(ro, U.uShellBase, rd);
    let groundHit = sphereHits(ro, U.uGroundR - 3000.0, rd);
    let ground = groundHit.x > 0.0;
    var rt0 = -1.0;
    var rt1 = -1.0;
    if (r0 > U.uShellTop) {
      if (outer.y > 0.0) { rt0 = max(outer.x, 0.0); rt1 = select(outer.y, inner.x, inner.x > 0.0); }
    } else if (r0 > U.uShellBase) {
      rt0 = 0.0; rt1 = select(outer.y, inner.x, inner.x > 0.0);
    } else if (!ground) {
      rt0 = inner.y; rt1 = outer.y;
    }
    if (rt1 > rt0) {
      let capped = min(rt1, rt0 + 900000.0);
      t0 = min(t0, rt0);
      t1 = max(t1, capped);
      if (inner.x > 0.0 && !ground && inner.y < rt0 + 900000.0) {
        anyFarBank = true;
        t1 = max(t1, min(outer.y, rt0 + 900000.0));
      }
    }
  }
  if (t1 <= t0) {
    rawBounds[tileIdx] = vec2f(1.0e12, -1.0);
    return;
  }

  // Conservative terrain max cut across the 8x8 march tile + 1-texel halo in tOcclusionDepth.
  var tileMaxCut = 1.0e12;
  if (U.uHasOcclusion > 0.5) {
    let sceneDims = vec2f(f32(U.uSceneDimsX), f32(U.uSceneDimsY));
    let occDims = vec2i(textureDimensions(tOcclusionDepth));
    let pad = 2.0 * U.uMarchTexel * sceneDims + 2.0;
    let pLo = (uvMin + U.uSceneJitterUv) * sceneDims - pad;
    let pHi = (uvMax + U.uSceneJitterUv) * sceneDims + pad;
    let oLo = max(vec2i(0), vec2i(floor(pLo / 8.0)));
    let oHi = min(occDims - vec2i(1), vec2i(floor(pHi / 8.0)));
    var minZ = 1.0;
    for (var y = oLo.y; y <= oHi.y; y++) {
      for (var x = oLo.x; x <= oHi.x; x++) {
        minZ = min(minZ, textureLoad(tOcclusionDepth, vec2i(x, y), 0).x);
      }
    }
    if (minZ > 0.0) {
      let zFar = decodeLinearDepth(minZ, U.uInvProjection, U.uCameraFar);
      let maxD = unliftedDistance(ro, rdC, zFar / max(minFwd, 0.0005), U.uGroundR);
      tileMaxCut = maxD * 1.03 + 80.0;
    }
  }
  if (tileMaxCut < t1) {
    // Solid terrain hides everything behind tileMaxCut (and disables farBank).
    t1 = tileMaxCut;
    anyFarBank = false;
  }
  if (t1 <= t0) {
    rawBounds[tileIdx] = vec2f(1.0e12, -1.0);
    return;
  }

  // Advance t conservatively using 3D Chebyshev ball clearance minus tile cone radius.
  let coneSlope = coneSin * 1.2;
  let course = U.uCloudMat * rdC;
  let eyeQ = U.uCloudMat * ro;
  var t = t0;
  for (var i = 0; i < 32 && t < t1; i++) {
    let q = eyeQ + course * t;
    let clearR = ballClearance(q, t, scale);
    let coneR = t * coneSlope + 260.0 * compact;
    if (clearR <= coneR + 40.0) { break; }
    t += clearR - coneR;
  }

  if (t >= t1 && !anyFarBank) {
    rawBounds[tileIdx] = vec2f(1.0e12, -1.0);
    return;
  }
  let entry = max(t0, t - 160.0 * compact);
  rawBounds[tileIdx] = vec2f(entry, select(t1, 1.0e12, anyFarBank));
}
`;
}

const coarseReduceWGSL = /* wgsl */`
struct ReduceParams {
  tilesX: u32,
  tilesY: u32,
  pad0: u32,
  pad1: u32,
}
@group(0) @binding(0) var<uniform> P: ReduceParams;
@group(0) @binding(1) var<storage, read> rawBounds: array<vec2f>;
@group(0) @binding(2) var<storage, read_write> tileBounds: array<vec2f>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= P.tilesX || gid.y >= P.tilesY) { return; }
  let maxC = vec2i(i32(P.tilesX) - 1, i32(P.tilesY) - 1);
  let c = vec2i(i32(gid.x), i32(gid.y));
  var lo = 1.0e12;
  var hi = -1.0;
  for (var oy = -1; oy <= 1; oy++) {
    for (var ox = -1; ox <= 1; ox++) {
      let n = clamp(c + vec2i(ox, oy), vec2i(0), maxC);
      let b = rawBounds[u32(n.y) * P.tilesX + u32(n.x)];
      if (b.y > b.x) {
        lo = min(lo, b.x);
        hi = max(hi, b.y);
      }
    }
  }
  tileBounds[gid.y * P.tilesX + gid.x] = vec2f(lo, hi);
}
`;

export class CloudCoarse {
  constructor(device, { middlePitch = 100, midSide = 224, useLogDepth = false } = {}) {
    this.device = device;
    this.tilesX = 0;
    this.tilesY = 0;
    this.rawBoundsBuf = null;
    this.tileBoundsBuf = null;
    this.dummyOccTex = null;
    this.marchUniformBuf = device.createBuffer({
      label: 'cloud.coarse.u',
      size: packedCoarseLayout.byteSize,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.reduceUniformBuf = device.createBuffer({
      label: 'cloud.coarse.reduce.u',
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.passes = {
      march: kernel(device, 'CloudCoarseMarch', makeCoarseMarchWGSL({ middlePitch, midSide, useLogDepth })),
      reduce: kernel(device, 'CloudCoarseReduce', coarseReduceWGSL),
    };
  }

  async checkCompilation() {
    await Promise.all(Object.values(this.passes).map((p) => p.checkCompilation()));
  }

  prewarm() {
    return Promise.all(Object.values(this.passes).map((p) => p.ready));
  }

  _ensureSize(tilesX, tilesY) {
    if (this.tilesX === tilesX && this.tilesY === tilesY && this.tileBoundsBuf) return;
    this.releaseTargets();
    this.tilesX = tilesX;
    this.tilesY = tilesY;
    const size = Math.max(16, tilesX * tilesY * 8);
    this.rawBoundsBuf = this.device.createBuffer({ label: 'cloud.coarse.raw', size, usage: GPUBufferUsage.STORAGE });
    this.tileBoundsBuf = this.device.createBuffer({ label: 'cloud.coarse.bounds', size, usage: GPUBufferUsage.STORAGE });
  }

  render(encoder, { width, height, sceneW, sceneH, u, occTex, boundsBuf }) {
    const tilesX = Math.max(1, Math.ceil(width / 8));
    const tilesY = Math.max(1, Math.ceil(height / 8));
    this._ensureSize(tilesX, tilesY);
    const { device } = this;
    const hasOcc = Boolean(occTex);
    if (!hasOcc) {
      this.dummyOccTex ??= device.createTexture({ label: 'cloud.coarse.dummyOcc', size: [1, 1], format: 'r32float', usage: GPUTextureUsage.TEXTURE_BINDING });
    }
    const occView = (hasOcc ? occTex : this.dummyOccTex).createView();
    const params = {
      uInvProjection: u.uInvProjection,
      uCameraWorld: u.uCameraWorld,
      uWorldToLocal: u.uWorldToLocal,
      uCloudMat: u.uCloudMat,
      uCameraLocal: u.uCameraLocal,
      uCameraFar: u.uCameraFar,
      uLightOrigin: u.uLightOrigin,
      uGroundR: u.uGroundR,
      uShellBase: u.uShellBase,
      uShellTop: u.uShellTop,
      uShellDepth: u.uShellDepth,
      uMarchTexel: u.uMarchTexel,
      uSceneJitterUv: u.uSceneJitterUv,
      uHasOcclusion: { value: hasOcc ? 1 : 0 },
      uTilesX: { value: tilesX },
      uTilesY: { value: tilesY },
      uSceneDimsX: { value: Math.max(1, sceneW) },
      uSceneDimsY: { value: Math.max(1, sceneH) },
      uPad0: { value: 0 },
      uPad1: { value: 0 },
      uPad2: { value: 0 },
    };
    device.queue.writeBuffer(this.marchUniformBuf, 0, packUniforms(packedCoarseLayout, params));
    device.queue.writeBuffer(this.reduceUniformBuf, 0, new Uint32Array([tilesX, tilesY, 0, 0]));

    {
      const pass = encoder.beginComputePass({ label: 'Cloud coarse' });
      const pipe = this.passes.march.pipeline;
      pass.setPipeline(pipe);
      pass.setBindGroup(0, device.createBindGroup({
        label: 'CloudCoarseMarch.bg',
        layout: pipe.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: this.marchUniformBuf } },
          { binding: 1, resource: occView },
          { binding: 2, resource: { buffer: boundsBuf } },
          { binding: 3, resource: { buffer: this.rawBoundsBuf } },
        ],
      }));
      pass.dispatchWorkgroups(Math.ceil(tilesX / 8), Math.ceil(tilesY / 8), 1);
      pass.end();
    }
    {
      const pass = encoder.beginComputePass({ label: 'Cloud coarse reduce' });
      const pipe = this.passes.reduce.pipeline;
      pass.setPipeline(pipe);
      pass.setBindGroup(0, device.createBindGroup({
        label: 'CloudCoarseReduce.bg',
        layout: pipe.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: this.reduceUniformBuf } },
          { binding: 1, resource: { buffer: this.rawBoundsBuf } },
          { binding: 2, resource: { buffer: this.tileBoundsBuf } },
        ],
      }));
      pass.dispatchWorkgroups(Math.ceil(tilesX / 8), Math.ceil(tilesY / 8), 1);
      pass.end();
    }
    return { buf: this.tileBoundsBuf, tilesX, tilesY };
  }

  releaseTargets() {
    this.rawBoundsBuf?.destroy(); this.rawBoundsBuf = null;
    this.tileBoundsBuf?.destroy(); this.tileBoundsBuf = null;
    this.tilesX = this.tilesY = 0;
  }

  dispose() {
    this.releaseTargets();
    this.marchUniformBuf?.destroy(); this.marchUniformBuf = null;
    this.reduceUniformBuf?.destroy(); this.reduceUniformBuf = null;
    this.dummyOccTex?.destroy(); this.dummyOccTex = null;
  }
}
