// Selective temporal ray tracing, remote lighting, and shading via GPU stream compaction.
// Classifies each march-resolution pixel every frame: stable/reprojectable pixels copy
// crisp full-res radiance from tHistory and depth/shafts from the previous frame, while
// scheduled tiles, disocclusions, high-parallax clouds, edges, and terrain cuts compact
// into coherent 64-thread workgroups dispatched indirectly.
import * as THREE from 'three';
import { AirBindings, uniformViews } from '../air-bindings.js';
import { computeUniformLayout, packUniforms, resolveGpuTexture } from '../wgsl-pass.js';
import { depthHelpersWGSL, wgslStructFromLayout } from '../common/depth-wgsl.js';
import { kernel } from './cloud-kernel.js';
import { reliefTextures } from './cloud-relief-wgsl.js';
import { thermalBudget } from './thermal-budget.js';
import { makeCloudMarchWGSL, thermalMarchLayout, thermalMarchTextures } from './lite-cloud-wgsl.js';
import { CloudCoarse } from './cloud-coarse.js';

const INIT_INDIRECT = new Uint32Array([0, 1, 1, 0]);
// After a cut the grids of vapour and light round the eye take a while to fill, and
// the weather of another hour a second or two to come in. What was drawn until then
// fades with every frame that is traced: for so many of them all rays are, or the
// clouds of before would show through for several seconds.
const ARRIVE = 120;

export const cloudClassifyUniformLayout = [
  ['uInvProjection', 'mat4x4f'],
  ['uCameraWorld', 'mat4x4f'],
  ['uWorldToLocal', 'mat4x4f'],
  ['uPrevProjection', 'mat4x4f'],
  ['uPrevLocalToView', 'mat3x3f'],
  ['uDeckDelta', 'mat3x3f'],
  ['uCameraDelta', 'vec3f'],
  ['uHistoryValid', 'f32'],
  ['uDeckCameraDelta', 'vec3f'],
  ['uPixelAngle', 'f32'],
  ['uCameraLocal', 'vec3f'],
  ['uCameraFar', 'f32'],
  ['uSunDirection0', 'vec3f'],
  ['uGroundR', 'f32'],
  ['uShellBase', 'f32'],
  ['uShellTop', 'f32'],
  ['uShellDepth', 'f32'],
  ['uLiftMax', 'f32'],
  ['uSubpixel', 'vec2f'],
  ['uPrevSubpixel', 'vec2f'],
  ['uMarchTexel', 'vec2f'],
  ['uHistTexel', 'vec2f'],
  ['uHistSize', 'vec2f'],
  ['uSceneJitterUv', 'vec2f'],
  ['uOcclusionDepth', 'f32'],
  ['uShadowOn', 'f32'],
  ['uRainActive', 'f32'],
  ['uSparsePhase', 'u32'],
  ['uMaxPeriod', 'u32'],
  ['uDimsX', 'u32'],
  ['uDimsY', 'u32'],
  ['uPad0', 'u32'],
];

const packedClassifyLayout = computeUniformLayout(cloudClassifyUniformLayout);
const packedMarchLayout = computeUniformLayout(thermalMarchLayout);

const cloudClassifyWGSL = /* wgsl */`
${wgslStructFromLayout('CloudClassifyUniforms', cloudClassifyUniformLayout)}

@group(0) @binding(0) var<uniform> U: CloudClassifyUniforms;
@group(0) @binding(1) var tSceneDepth: texture_depth_2d;
@group(0) @binding(2) var tHistory: texture_2d<f32>;
@group(0) @binding(3) var sLinear: sampler;
@group(0) @binding(4) var tPrevAux: texture_2d<f32>;
@group(0) @binding(5) var tPrevShaft: texture_2d<f32>;
@group(0) @binding(6) var tOcclusionDepth: texture_2d<f32>;
@group(0) @binding(10) var outRad: texture_storage_2d<rgba16float, write>;
@group(0) @binding(11) var outAux: texture_storage_2d<rgba32float, write>;
@group(0) @binding(12) var outShaft: texture_storage_2d<rgba16float, write>;
@group(0) @binding(13) var outRayNodes: texture_storage_2d_array<rgba32float, write>;
@group(0) @binding(14) var<storage, read> prevState: array<u32>;
@group(0) @binding(15) var<storage, read_write> currState: array<u32>;
@group(0) @binding(16) var<storage, read_write> activeList: array<u32>;
@group(0) @binding(17) var<storage, read_write> indirectArgs: array<atomic<u32>>;

${depthHelpersWGSL}

fn sphereHits(origin: vec3f, radius: f32, direction: vec3f) -> vec2f {
  let b = dot(origin, direction);
  let closest = length(origin - direction * b);
  let disc = (radius - closest) * (radius + closest);
  if (disc < 0.0) { return vec2f(-1.0); }
  let root = sqrt(disc);
  return vec2f(-b - root, -b + root);
}

fn behindSurface(uv: vec2f, rd: vec3f, forward: f32, r0: f32) -> bool {
  let dims = vec2f(textureDimensions(tSceneDepth));
  let radius = 5.0 * U.uMarchTexel * dims + 2.0;
  let p = (uv + U.uSceneJitterUv) * dims;
  let lo = max(vec2i(0), vec2i(floor((p - radius) / 8.0)));
  let hi = min(vec2i(textureDimensions(tOcclusionDepth)) - 1, vec2i(floor((p + radius) / 8.0)));
  var minDepth = 1.0;
  for (var y = lo.y; y <= hi.y; y++) {
    for (var x = lo.x; x <= hi.x; x++) {
      let z = textureLoad(tOcclusionDepth, vec2i(x, y), 0).x;
      if (z <= 0.0) { return false; }
      minDepth = min(minDepth, z);
    }
  }
  if (minDepth > U.uOcclusionDepth) { return true; }
  let slope = vec2f(U.uInvProjection[0][0], U.uInvProjection[1][1]);
  let spread = 2.0 * length((radius + 2.0) / dims * slope) + 0.0001;
  if (forward <= spread) { return false; }
  let zFar = decodeLinearDepth(minDepth, U.uInvProjection, U.uCameraFar);
  let t = zFar / (forward - spread);
  let radial = dot(U.uCameraLocal / r0, rd) + spread;
  let gap = U.uShellBase - r0;
  return t * (radial + 0.5 * t / r0) < gap - max(4.0, 0.02 * gap);
}

// 5-tap clamped Catmull-Rom keeps reprojected cloud silhouettes razor-sharp during camera turns.
fn sampleHistorySharp(uv: vec2f) -> vec4f {
  let pos = uv * U.uHistSize;
  let center = floor(pos - 0.5) + 0.5;
  let f = pos - center;
  let f2 = f * f;
  let f3 = f2 * f;
  let w0 = f2 - 0.5 * (f3 + f);
  let w1 = 1.5 * f3 - 2.5 * f2 + 1.0;
  let w3 = 0.5 * (f3 - f2);
  let w2 = 1.0 - w0 - w1 - w3;
  let w12 = w1 + w2;
  let tc0 = (center - 1.0) * U.uHistTexel;
  let tc3 = (center + 2.0) * U.uHistTexel;
  let tc12 = (center + w2 / max(w12, vec2f(1e-5))) * U.uHistTexel;
  let s0 = w12.x * w0.y;
  let s1 = w0.x * w12.y;
  let s2 = w12.x * w12.y;
  let s3 = w3.x * w12.y;
  let s4 = w12.x * w3.y;
  let t0 = textureSampleLevel(tHistory, sLinear, clamp(vec2f(tc12.x, tc0.y), vec2f(0.0), vec2f(1.0)), 0.0);
  let t1 = textureSampleLevel(tHistory, sLinear, clamp(vec2f(tc0.x, tc12.y), vec2f(0.0), vec2f(1.0)), 0.0);
  let t2 = textureSampleLevel(tHistory, sLinear, clamp(vec2f(tc12.x, tc12.y), vec2f(0.0), vec2f(1.0)), 0.0);
  let t3 = textureSampleLevel(tHistory, sLinear, clamp(vec2f(tc3.x, tc12.y), vec2f(0.0), vec2f(1.0)), 0.0);
  let t4 = textureSampleLevel(tHistory, sLinear, clamp(vec2f(tc12.x, tc3.y), vec2f(0.0), vec2f(1.0)), 0.0);
  let tapMin = min(min(min(t0, t1), min(t2, t3)), t4);
  if (tapMin.a < -0.01) { return vec4f(-1.0); }
  let tapMax = max(max(max(t0, t1), max(t2, t3)), t4);
  let res = (t0 * s0 + t1 * s1 + t2 * s2 + t3 * s3 + t4 * s4) / max(s0 + s1 + s2 + s3 + s4, 1e-5);
  let clamped = clamp(res, tapMin, tapMax);
  return vec4f(max(clamped.rgb, vec3f(0.0)), clamp(clamped.a, 0.0, 1.0));
}

fn projectDeck(rd: vec3f, dist: f32) -> vec3f {
  let pv = U.uPrevLocalToView * (U.uDeckCameraDelta + U.uDeckDelta * (rd * dist));
  let clip = U.uPrevProjection * vec4f(pv, 1.0);
  if (clip.w <= 1e-6) { return vec3f(-1.0, -1.0, -1.0); }
  return vec3f(ndcToUv(clip.xy / clip.w), clip.w);
}

// Keep neighbouring rays together through the long cloud march. Atomic
// allocation per pixel interleaves rows with unrelated blocks of sky.
var<workgroup> rays: array<atomic<u32>, 8>;
var<workgroup> offsets: array<u32, 8>;
@compute @workgroup_size(256)
fn main(
  @builtin(workgroup_id) block: vec3u,
  @builtin(local_invocation_index) lid: u32,
) {
  let row = lid >> 5u;
  let bit = 1u << (lid & 31u);
  let tile = vec2u((row & 1u) * 8u, (row >> 1u) * 4u);
  let gid = block.xy * 16u + tile + vec2u(lid & 7u, (lid >> 3u) & 3u);
  let inBounds = gid.x < U.uDimsX && gid.y < U.uDimsY;
  var mustTrace = false;
  let pix = vec2i(i32(gid.x), i32(gid.y));
  let dims = vec2f(f32(U.uDimsX), f32(U.uDimsY));
  // Aux and age belong to the previous jittered grid. Resolve half-cell
  // ties toward the containing cell, as in the full-resolution resolve.
  let maxCoord = vec2i(i32(U.uDimsX) - 1, i32(U.uDimsY) - 1);

  if (inBounds) {
    let idx = gid.y * U.uDimsX + gid.x;
    let vUv = (vec2f(gid.xy) + 0.5) * U.uMarchTexel;
    let sub = vec2f(U.uSubpixel.x, -U.uSubpixel.y);
    let prevSub = vec2f(U.uPrevSubpixel.x, -U.uPrevSubpixel.y);
    let rayUv = vUv + sub * U.uMarchTexel;
    let view = U.uInvProjection * vec4f(uvToNdc(rayUv), 1.0, 1.0);
    let dirView = normalize(view.xyz / max(abs(view.w), 1e-6));
    let dirWorld = normalize((U.uCameraWorld * vec4f(dirView, 0.0)).xyz);
    let rd = normalize((U.uWorldToLocal * vec4f(dirWorld, 0.0)).xyz);
    let ro = U.uCameraLocal;
    let r0 = length(ro);
    let forward = max(-dirView.z, 0.0005);

    let hidden = U.uOcclusionDepth > 0.0 && behindSurface(rayUv, rd, forward, r0);
    // Shafts still render on hidden pixels if shafts/rain are active below clouds.
    let shaftFade = 1.0 - smoothstep(0.32, 0.76, (r0 - U.uShellBase - U.uLiftMax) / max(U.uShellDepth, 1.0));
    let needShaft = (U.uShadowOn > 0.5 && dot(ro / max(r0, 1.0), normalize(U.uSunDirection0)) > -0.16 && shaftFade > 0.0)
      || (U.uRainActive > 0.5 && shaftFade > 0.0);

    if (U.uHistoryValid < 0.5) {
      if (hidden && !needShaft) {
        textureStore(outRad, pix, vec4f(0.0, 0.0, 0.0, 1.0));
        textureStore(outAux, pix, vec4f(6e4, 6e4, 0.0, -1.0));
        textureStore(outShaft, pix, vec4f(0.0));
        textureStore(outRayNodes, pix, 0, vec4f(-1.0, 0.0, 1.0, -1.0));
        currState[idx] = 0u;
      } else {
        mustTrace = true;
        currState[idx] = 0u;
      }
    } else {
      // Mid-shell fallback distance when no prior cloud depth exists along this ray.
      let midR = 0.5 * (U.uShellBase + U.uShellTop);
      let midHit = sphereHits(ro, midR, rd);
      var shellD = 60000.0;
      if (midHit.y > 0.0) {
        shellD = select(midHit.y, midHit.x, r0 > midR && midHit.x > 0.0);
      }

      // Pass 1: rotation-exact projection to locate prior cloud depth cleanly across fast turns.
      let rotView = U.uPrevLocalToView * (U.uDeckDelta * rd);
      let rotClip = U.uPrevProjection * vec4f(rotView, 0.0);
      var estD = shellD;
      var validProj = rotClip.w > 1e-6;
      if (validProj) {
        let rotUv = ndcToUv(rotClip.xy / rotClip.w);
        if (all(rotUv >= vec2f(0.0)) && all(rotUv <= vec2f(1.0))) {
          let rc = clamp(vec2i(floor(rotUv * dims - prevSub * 0.998)), vec2i(0), maxCoord);
          let aux0 = textureLoad(tPrevAux, rc, 0);
          if (aux0.w > 0.0 && aux0.z > 0.0) {
            estD = aux0.w * 1000.0;
          }
        }
      }

      // Pass 2 & 3: parallax-aware cloud deck reprojection.
      var proj = projectDeck(rd, estD);
      validProj = proj.z > 0.0 && all(proj.xy > 1.5 * U.uMarchTexel) && all(proj.xy < vec2f(1.0) - 1.5 * U.uMarchTexel);
      var prevCoord = vec2i(0);
      var prevAux = vec4f(6e4, 6e4, 0.0, 1.0);
      if (validProj) {
        prevCoord = clamp(vec2i(floor(proj.xy * dims - prevSub * 0.998)), vec2i(0), maxCoord);
        prevAux = textureLoad(tPrevAux, prevCoord, 0);
        if (prevAux.w > 0.0 && prevAux.z > 0.0 && abs(prevAux.w * 1000.0 - estD) > max(150.0, 0.15 * estD)) {
          estD = prevAux.w * 1000.0;
          proj = projectDeck(rd, estD);
          validProj = proj.z > 0.0 && all(proj.xy > 1.5 * U.uMarchTexel) && all(proj.xy < vec2f(1.0) - 1.5 * U.uMarchTexel);
          if (validProj) {
            prevCoord = clamp(vec2i(floor(proj.xy * dims - prevSub * 0.998)), vec2i(0), maxCoord);
            prevAux = textureLoad(tPrevAux, prevCoord, 0);
          }
        }
      }

      let prevHidden = prevAux.w < 0.0;
      if (hidden && !needShaft) {
        textureStore(outRad, pix, vec4f(0.0, 0.0, 0.0, 1.0));
        textureStore(outAux, pix, vec4f(6e4, 6e4, 0.0, -1.0));
        textureStore(outShaft, pix, vec4f(0.0));
        textureStore(outRayNodes, pix, 0, vec4f(-1.0, 0.0, 1.0, -1.0));
        currState[idx] = 0u;
      } else if (!validProj || prevHidden != hidden) {
        mustTrace = true;
        currState[idx] = 0u;
      } else {
        let prevUv = proj.xy;
        let rad = sampleHistorySharp(prevUv);
        if (rad.a < -0.01) {
          mustTrace = true;
          currState[idx] = 0u;
        } else {
          // Inspect 3x3 prior aux neighborhood for cloud edges, layer depth jumps, and disocclusions.
          let hasCloud = prevAux.z > 0.0 || rad.a < 0.998;
          var neighCloud = hasCloud;
          var minD = select(1e9, prevAux.w * 1000.0, prevAux.z > 0.0 && prevAux.w > 0.0);
          var maxD = select(0.0, prevAux.w * 1000.0, prevAux.z > 0.0 && prevAux.w > 0.0);
          var anyEmpty = !hasCloud;
          var anyHidden = false;
          for (var oy = -1; oy <= 1; oy++) {
            for (var ox = -1; ox <= 1; ox++) {
              if (ox == 0 && oy == 0) { continue; }
              let nc = clamp(prevCoord + vec2i(ox, oy), vec2i(0), maxCoord);
              let na = textureLoad(tPrevAux, nc, 0);
              if (na.w < 0.0) { anyHidden = true; continue; }
              if (na.z > 0.0 && na.w > 0.0) {
                neighCloud = true;
                let nd = na.w * 1000.0;
                minD = min(minD, nd);
                maxD = max(maxD, nd);
              } else {
                anyEmpty = true;
              }
            }
          }

          let depthJump = neighCloud && (anyEmpty || maxD > minD * 1.35 + 220.0);
          let translucent = rad.a > 0.035 && rad.a < 0.965;
          let camMove = length(U.uDeckCameraDelta);
          let screenMove = length((prevUv - rayUv) * dims);
          let cloudD = select(estD, minD, minD < 1e8);
          let prevDir = U.uDeckDelta * rd;
          let parallaxPx = length(cross(U.uDeckCameraDelta, prevDir)) / max(cloudD, 40.0) / max(U.uPixelAngle, 1e-6);
          let radialRatio = camMove / max(cloudD, 40.0);

          // Check scene terrain cut & ridge/canopy silhouette discontinuities.
          let sceneRaw = sampleDepthNearest(tSceneDepth, rayUv + U.uSceneJitterUv);
          let currSky = isSkyDepth(sceneRaw);
          var sceneDist = 1e12;
          if (!currSky) {
            sceneDist = unliftedDistance(ro, rd, decodeLinearDepth(sceneRaw, U.uInvProjection, U.uCameraFar) / forward, U.uGroundR);
          }
          let prevWasCut = prevAux.y < 0.0;
          var terrainEdge = false;
          // Mountain cutting the cloud shell when camera or mountain reaches cloud base.
          let nearShellCut = r0 >= U.uShellBase - 300.0 || (!currSky && length(ro + rd * sceneDist) >= U.uShellBase - 400.0);
          if (nearShellCut && (prevWasCut != (!currSky && sceneDist < 1e11))) {
            terrainEdge = true;
          }
          if (!terrainEdge && (nearShellCut || (needShaft && (currSky || sceneDist > 45.0))) && (screenMove > 0.12 || camMove > 0.15)) {
            let stepUv = 1.5 * U.uMarchTexel;
            let sL = sampleDepthNearest(tSceneDepth, rayUv + U.uSceneJitterUv - vec2f(stepUv.x, 0.0));
            let sR = sampleDepthNearest(tSceneDepth, rayUv + U.uSceneJitterUv + vec2f(stepUv.x, 0.0));
            let sU = sampleDepthNearest(tSceneDepth, rayUv + U.uSceneJitterUv - vec2f(0.0, stepUv.y));
            let sD = sampleDepthNearest(tSceneDepth, rayUv + U.uSceneJitterUv + vec2f(0.0, stepUv.y));
            let skyDiff = (isSkyDepth(sL) != currSky) || (isSkyDepth(sR) != currSky)
              || (isSkyDepth(sU) != currSky) || (isSkyDepth(sD) != currSky);
            if (skyDiff) {
              terrainEdge = true;
            } else if (!currSky) {
              let ownZ = decodeLinearDepth(sceneRaw, U.uInvProjection, U.uCameraFar);
              let dL = abs(decodeLinearDepth(sL, U.uInvProjection, U.uCameraFar) - ownZ);
              let dR = abs(decodeLinearDepth(sR, U.uInvProjection, U.uCameraFar) - ownZ);
              let dU = abs(decodeLinearDepth(sU, U.uInvProjection, U.uCameraFar) - ownZ);
              let dD = abs(decodeLinearDepth(sD, U.uInvProjection, U.uCameraFar) - ownZ);
              if (max(max(dL, dR), max(dU, dD)) > 0.28 * ownZ) {
                terrainEdge = true;
              }
            }
          }

          // Adaptive per-pixel refresh period (1 = every frame, 2 = checkerboard, 4 = 2x2 Bayer).
          var period = U.uMaxPeriod;
          if (anyHidden || terrainEdge) {
            period = 1u;
          } else if (neighCloud) {
            // Near/inside clouds during flight: full rate to eliminate parallax ghosting.
            if ((cloudD < 1500.0 && camMove > 0.35) || parallaxPx > 0.55 || radialRatio > 0.0045) {
              period = 1u;
            } else if ((depthJump || translucent) && (parallaxPx > 0.14 || radialRatio > 0.0015 || screenMove > 1.8)) {
              period = 1u;
            } else if ((depthJump || translucent) && (parallaxPx > 0.05 || screenMove > 0.35)) {
              period = min(period, 2u);
            } else if (parallaxPx > 0.22 || screenMove > 2.2) {
              period = min(period, 2u);
            }
          } else if (needShaft && U.uRainActive > 0.5 && camMove > 1.0) {
            period = min(period, 2u);
          }

          // 2x2 tile order where (bayer & 1) is an exact checkerboard and bPhase visits diagonals first.
          let bayer = ((gid.x ^ gid.y) & 1u) | ((gid.y & 1u) << 1u);
          let p4 = U.uSparsePhase & 3u;
          let bPhase = ((p4 & 1u) << 1u) | (p4 >> 1u);
          let prevIdx = u32(prevCoord.y) * U.uDimsX + u32(prevCoord.x);
          let prevAge = prevState[prevIdx] & 0xffu;
          let slotHit = select(
            select((bayer & 1u) == (U.uSparsePhase & 1u), true, period <= 1u),
            bayer == bPhase,
            period >= 4u,
          );
          if (slotHit || prevAge + 1u >= period) {
            mustTrace = true;
            currState[idx] = 0u;
          } else {
            // Reproject crisp full-res radiance, depth-adjusted aux, shaft, and ray0 for Cloud sight.
            textureStore(outRad, pix, rad);
            let deltaKm = -dot(U.uDeckCameraDelta, prevDir) * 0.001;
            if (prevAux.z > 0.0) {
              let nf = max(0.005, prevAux.x + deltaKm);
              let backSign = select(1.0, -1.0, prevAux.y < 0.0);
              let nb = max(nf + 0.001, abs(prevAux.y) + deltaKm) * backSign;
              let nm = max(0.005, prevAux.z + deltaKm);
              let nw = max(0.005, prevAux.w + deltaKm);
              textureStore(outAux, pix, vec4f(nf, nb, nm, nw));
              textureStore(outRayNodes, pix, 0, vec4f(nf * 1000.0, abs(nb) * 1000.0, rad.a, 1.0 - rad.a));
            } else {
              let clearKm = max(0.001, prevAux.x - camMove * 0.001);
              textureStore(outAux, pix, vec4f(clearKm, 6e4, 0.0, 1.0));
              textureStore(outRayNodes, pix, 0, vec4f(-clearKm * 1000.0, 0.0, 1.0, 0.0));
            }
            var shaftVal = vec4f(0.0);
            if (needShaft) {
              // Reproject shafts using terrain depth when looking at solid surfaces below 24 km.
              var shaftUv = prevUv;
              if (!currSky && sceneDist < 24000.0) {
                let sv = U.uPrevLocalToView * (U.uCameraDelta + rd * sceneDist);
                let sc = U.uPrevProjection * vec4f(sv, 1.0);
                if (sc.w > 1e-6) {
                  let suv = ndcToUv(sc.xy / sc.w);
                  if (all(suv >= vec2f(0.0)) && all(suv <= vec2f(1.0))) { shaftUv = suv; }
                }
              }
              shaftVal = textureSampleLevel(tPrevShaft, sLinear, clamp(shaftUv - prevSub * U.uMarchTexel, vec2f(0.0), vec2f(1.0)), 0.0);
            }
            textureStore(outShaft, pix, shaftVal);
            currState[idx] = min(prevAge + 1u, 255u);
          }
        }
      }
    }
  }

  if (mustTrace) { atomicOr(&rays[row], bit); }
  workgroupBarrier();
  if (lid == 0u) {
    var count = 0u;
    for (var i = 0u; i < 8u; i++) {
      offsets[i] = count;
      count += countOneBits(atomicLoad(&rays[i]));
    }
    if (count > 0u) {
      let begin = atomicAdd(&indirectArgs[3], count);
      atomicMax(&indirectArgs[0], (begin + count + 63u) / 64u);
      for (var i = 0u; i < 8u; i++) { offsets[i] += begin; }
    }
  }
  workgroupBarrier();
  if (mustTrace) {
    let wgBase = offsets[row];
    let slot = countOneBits(atomicLoad(&rays[row]) & (bit - 1u));
    activeList[wgBase + slot] = (gid.y << 16u) | gid.x;
  }
}
`;

function bindList(indices) {
  return indices.map((b) => [b, thermalMarchTextures[b]]);
}

const traceInputs = bindList([1, 6, 12, 14, 15, 17, 19, 20, 22, 23]);
const deckInputs = [...bindList([1, 2, 4, 12, 22]), [27, reliefTextures[27]], [29, reliefTextures[29]]];
const remoteInputs = [...bindList([1, 2, 4, 6, 12, 17, 22]), ...Object.entries(reliefTextures).map(([b, spec]) => [Number(b), spec])];
const shadeInputs = bindList([1, 2, 4, 6, 9, 10, 12, 15, 17, 18, 19, 20, 21, 22, 25]);
const asArray = { dimension: '2d-array' };

export class CloudSparse {
  constructor(renderer, uniforms, { steps = 96, layers = 6, useLogDepth = false } = {}) {
    this.renderer = renderer;
    this.device = renderer.backend.device;
    this.uniforms = uniforms;
    this.steps = steps;
    this.layers = layers;
    this.useLogDepth = Boolean(useLogDepth);

    this.width = 0;
    this.height = 0;
    this.slot = 0;
    this.valid = false;
    this.sparsePhase = 0;
    this.maxPeriod = 4;
    this.arrived = 0;
    this.prevSubpixel = new THREE.Vector2();

    this.rad = null;
    this.aux = [null, null];
    this.shaft = [null, null];
    this.radView = null;
    this.auxViews = [null, null];
    this.shaftViews = [null, null];
    this.stateBuf = [null, null];
    this.activeList = null;
    this.remoteList = null;
    this.remoteOutBuf = null;
    this.traceIndirectBuf = null;
    this.remoteIndirectBuf = null;
    this.classifyUniformBuf = null;
    this.marchUniformBuf = null;
    this.samplerLinear = null;
    this.dummyBuf = null;
    this.classifyViews = uniformViews(packedClassifyLayout);
    this.marchViews = uniformViews(packedMarchLayout);
    this.classifyGroups = [0, 1].map(() => new AirBindings(this.device, 'CloudClassify.bg'));
    this.traceGroup = new AirBindings(this.device, 'CloudTraceCompute.bg');
    this.deckGroup = new AirBindings(this.device, 'CloudDeckCompute.bg');
    this.deckView = { dimension: '2d', baseArrayLayer: layers + 1, arrayLayerCount: 1 };
    this.remoteGroup = new AirBindings(this.device, 'RemoteCloudsCompute.bg');
    this.shadeGroups = [0, 1].map(() => new AirBindings(this.device, 'CloudShadeCompute.bg'));
    this.rayView = { dimension: '2d-array', arrayLayerCount: layers + 1 };
    this.outputs = [{}, {}];
    this.samplers = new Map();

    const specialize = (code, union) => code
      .replace('override USE_LOG_DEPTH: bool = false;', `const USE_LOG_DEPTH: bool = ${this.useLogDepth ? 'true' : 'false'};`)
      .replace('override TRACE_CLOUD_SHADOW: bool = false;', 'const TRACE_CLOUD_SHADOW: bool = false;')
      .replace('override STELLAR_UNION_OCCLUSION: bool = true;', `const STELLAR_UNION_OCCLUSION: bool = ${union ? 'true' : 'false'};`);

    const makeStage = (stage) => makeCloudMarchWGSL({ steps, stage, compute: true });
    this.passes = {
      classify: kernel(this.device, 'CloudClassify', specialize(cloudClassifyWGSL, false)),
      trace: kernel(this.device, 'CloudTraceCompute', specialize(makeStage('trace'), false)),
      deck: kernel(this.device, 'CloudDeckCompute', specialize(makeStage('deck'), false)),
      remote: kernel(this.device, 'RemoteCloudsCompute', specialize(makeStage('far'), false)),
      shade: kernel(this.device, 'CloudShadeCompute', specialize(makeStage('shade'), false)),
    };
    const budget = thermalBudget(steps);
    this.coarse = new CloudCoarse(this.device, {
      middlePitch: budget.pitches[1],
      midSide: budget.sizes[1],
      useLogDepth: this.useLogDepth,
    });
    this.unionPasses = null;
    this._createStatic();
  }

  _createStatic() {
    const { device } = this;
    this.resetArgs = device.createBuffer({
      label: 'cloud.sparse.reset', size: 16, usage: GPUBufferUsage.COPY_SRC, mappedAtCreation: true,
    });
    new Uint32Array(this.resetArgs.getMappedRange()).set(INIT_INDIRECT);
    this.resetArgs.unmap();
    this.traceIndirectBuf = device.createBuffer({
      label: 'cloud.sparse.traceIndirect',
      size: 16,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.INDIRECT | GPUBufferUsage.COPY_DST,
    });
    this.remoteIndirectBuf = device.createBuffer({
      label: 'cloud.sparse.remoteIndirect',
      size: 16,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.INDIRECT | GPUBufferUsage.COPY_DST,
    });
    this.classifyUniformBuf = device.createBuffer({
      label: 'cloud.sparse.classify.u',
      size: packedClassifyLayout.byteSize,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.marchUniformBuf = device.createBuffer({
      label: 'cloud.sparse.march.u',
      size: packedMarchLayout.byteSize,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.samplerLinear = device.createSampler({
      addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge',
      magFilter: 'linear', minFilter: 'linear',
    });
  }

  _getUnionPasses() {
    if (!this.unionPasses) {
      const specialize = (code) => code
        .replace('override USE_LOG_DEPTH: bool = false;', `const USE_LOG_DEPTH: bool = ${this.useLogDepth ? 'true' : 'false'};`)
        .replace('override TRACE_CLOUD_SHADOW: bool = false;', 'const TRACE_CLOUD_SHADOW: bool = false;');
      this.unionPasses = {
        deck: kernel(this.device, 'CloudDeckComputeUnion', specialize(makeCloudMarchWGSL({ steps: this.steps, stage: 'deck', compute: true }))),
        remote: kernel(this.device, 'RemoteCloudsComputeUnion', specialize(makeCloudMarchWGSL({ steps: this.steps, stage: 'far', compute: true }))),
        shade: kernel(this.device, 'CloudShadeComputeUnion', specialize(makeCloudMarchWGSL({ steps: this.steps, stage: 'shade', compute: true }))),
      };
    }
    return this.unionPasses;
  }

  async checkCompilation() {
    await Promise.all([
      ...Object.values(this.passes).map((p) => p.checkCompilation()),
      this.coarse.checkCompilation(),
    ]);
  }

  prewarm() {
    return Promise.all([
      ...Object.values(this.passes).map((p) => p.ready),
      this.coarse.prewarm(),
    ]);
  }

  _ensureSize(width, height) {
    if (this.width === width && this.height === height && this.rad) return;
    this.releaseTargets();
    this.width = width;
    this.height = height;
    const { device } = this;
    const texUsage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT;
    // Reprojection samples the full-resolution history, not the last
    // march colour. Only depth and light shafts need two march targets.
    this.rad = device.createTexture({ label: 'cloud.sparse.rad', size: [width, height], format: 'rgba16float', usage: texUsage });
    this.radView = this.rad.createView();
    for (let i = 0; i < 2; i++) {
      this.aux[i] = device.createTexture({ label: `cloud.sparse.aux.${i}`, size: [width, height], format: 'rgba32float', usage: texUsage });
      this.shaft[i] = device.createTexture({ label: `cloud.sparse.shaft.${i}`, size: [width, height], format: 'rgba16float', usage: texUsage });
      this.outputs[i] = { rad: this.rad, aux: this.aux[i], shaft: this.shaft[i] };
      this.auxViews[i] = this.aux[i].createView();
      this.shaftViews[i] = this.shaft[i].createView();
      this.stateBuf[i] = device.createBuffer({
        label: `cloud.sparse.state.${i}`,
        size: Math.max(4, width * height * 4),
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
    }
    const pixels = Math.max(1, width * height);
    this.activeList = device.createBuffer({ label: 'cloud.sparse.active', size: pixels * 4, usage: GPUBufferUsage.STORAGE });
    this.remoteList = device.createBuffer({ label: 'cloud.sparse.remote', size: pixels * 4, usage: GPUBufferUsage.STORAGE });
    this.remoteOutBuf = device.createBuffer({ label: 'cloud.sparse.remoteOut', size: pixels * 16, usage: GPUBufferUsage.STORAGE });
    this.valid = false;
  }

  _samplerFor(tex) {
    const wrapU = tex?.wrapS === THREE.RepeatWrapping ? 'repeat' : 'clamp-to-edge';
    const wrapV = tex?.wrapT === THREE.RepeatWrapping ? 'repeat' : 'clamp-to-edge';
    const wrapW = tex?.wrapR === THREE.RepeatWrapping ? 'repeat' : 'clamp-to-edge';
    const linear = tex?.magFilter !== THREE.NearestFilter;
    const key = (wrapU === 'repeat' ? 1 : 0) + (wrapV === 'repeat' ? 2 : 0)
      + (wrapW === 'repeat' ? 4 : 0) + (linear ? 8 : 0);
    let s = this.samplers.get(key);
    if (!s) {
      s = this.device.createSampler({
        addressModeU: wrapU, addressModeV: wrapV, addressModeW: wrapW,
        magFilter: linear ? 'linear' : 'nearest',
        minFilter: linear ? 'linear' : 'nearest',
        mipmapFilter: linear ? 'linear' : 'nearest',
      });
      this.samplers.set(key, s);
    }
    return s;
  }

  _buffer(input) {
    if (input) return input;
    return this.dummyBuf ??= this.device.createBuffer({
      label: 'cloud.sparse.dummyBuf', size: 256, usage: GPUBufferUsage.STORAGE,
    });
  }

  _inputs(group, specs, syncPass) {
    group.buffer(0, this.marchUniformBuf);
    for (let i = 0; i < specs.length; i++) {
      const binding = specs[i][0], spec = specs[i][1];
      const input = this.uniforms[spec.uniform]?.value;
      if (spec.kind === 'buffer') {
        group.buffer(binding, this._buffer(input));
        continue;
      }
      const tex = resolveGpuTexture(this.renderer, this.device, input, spec.kind);
      const array = spec.uniform === 'tForecast' || spec.uniform.startsWith('tRelief');
      group.texture(binding, tex, array ? asArray : undefined);
      if (spec.sampler) group.set(binding + 1, this._samplerFor(input));
      // The public weather probe reads the actual surface upload via the march pass.
      if (syncPass && spec.uniform === 'uSurfaceTex' && this.surface !== tex) {
        this.surface = tex;
        const index = syncPass._bindingSpecs.findIndex(item => item.uniform === 'uSurfaceTex');
        if (index >= 0) {
          syncPass._bindingSpecs[index].boundTexture = tex;
          syncPass._bindEntries[index + 1].resource = group.slots[binding].resource;
          syncPass._cachedBindGroup = null;
        }
      }
    }
  }

  render(encoder, {
    width, height, rayNodes, historyTex, resolveUniforms, continuous, arriving, phase,
    syncPass = null, sceneW = width, sceneH = height, coarseOccTex = null,
  }) {
    this._ensureSize(width, height);
    const { device } = this;
    const u = this.uniforms;
    const r = resolveUniforms;
    const prev = this.slot;
    const curr = 1 - this.slot;
    const canReuse = this.valid && continuous && historyTex && !(u.uFlash.value.w > 0);
    if (!continuous || arriving) this.arrived = 0;
    const period = ++this.arrived > ARRIVE ? this.maxPeriod : 1;

    // 0. 1/8-res conservative tile bounds (terrain max cut + 3D Chebyshev ball clearance).
    const boundsBuf = this._buffer(u.tThermalBounds.value);
    const coarse = this.coarse.render(encoder, {
      width, height, sceneW, sceneH, u, occTex: coarseOccTex, boundsBuf,
    });

    // Reset indirect dispatch args before classification.
    // Encode the resets in order, even when two views share a submission.
    encoder.copyBufferToBuffer(this.resetArgs, 0, this.traceIndirectBuf, 0, 16);
    encoder.copyBufferToBuffer(this.resetArgs, 0, this.remoteIndirectBuf, 0, 16);

    // Pack classify uniforms and main march uniforms once for all compute passes.
    const classifyU = this.classifyU ??= {
      uInvProjection: u.uInvProjection,
      uCameraWorld: u.uCameraWorld,
      uWorldToLocal: u.uWorldToLocal,
      uPrevProjection: r.uPrevProjection,
      uPrevLocalToView: r.uPrevLocalToView,
      uDeckDelta: r.uDeckDelta,
      uCameraDelta: r.uCameraDelta,
      uHistoryValid: { value: canReuse ? 1 : 0 },
      uDeckCameraDelta: r.uDeckCameraDelta,
      uPixelAngle: u.uPixelAngle,
      uCameraLocal: u.uCameraLocal,
      uCameraFar: u.uCameraFar,
      uSunDirection0: u.uSunDirection0,
      uGroundR: u.uGroundR,
      uShellBase: u.uShellBase,
      uShellTop: u.uShellTop,
      uShellDepth: u.uShellDepth,
      uLiftMax: u.uLiftMax,
      uSubpixel: u.uSubpixel,
      uPrevSubpixel: { value: this.prevSubpixel },
      uMarchTexel: u.uMarchTexel,
      uHistTexel: r.uHistTexel,
      uHistSize: r.uHistSize,
      uSceneJitterUv: u.uSceneJitterUv,
      uOcclusionDepth: u.uOcclusionDepth,
      uShadowOn: u.uShadowOn,
      uRainActive: { value: (u.uRainClimate.value.z > 0.5 || u.uFilm.value.y > 0.01) ? 1 : 0 },
      uSparsePhase: { value: phase },
      uMaxPeriod: { value: period },
      uDimsX: { value: width },
      uDimsY: { value: height },
      uPad0: { value: 0 },
    };
    classifyU.uHistoryValid.value = canReuse ? 1 : 0;
    classifyU.uRainActive.value = u.uRainClimate.value.z > 0.5 || u.uFilm.value.y > 0.01 ? 1 : 0;
    classifyU.uSparsePhase.value = phase;
    classifyU.uMaxPeriod.value = period;
    classifyU.uDimsX.value = width;
    classifyU.uDimsY.value = height;
    device.queue.writeBuffer(this.classifyUniformBuf, 0, packUniforms(packedClassifyLayout, classifyU, this.classifyViews));
    device.queue.writeBuffer(this.marchUniformBuf, 0, packUniforms(packedMarchLayout, u, this.marchViews));

    const classify = this.classifyGroups[curr];
    classify.buffer(0, this.classifyUniformBuf);
    classify.texture(1, resolveGpuTexture(this.renderer, device, u.tSceneDepth.value, 'depth'));
    classify.texture(2, resolveGpuTexture(this.renderer, device, historyTex, '2d'));
    classify.set(3, this.samplerLinear);
    classify.set(4, this.auxViews[prev]);
    classify.set(5, this.shaftViews[prev]);
    classify.texture(6, resolveGpuTexture(this.renderer, device, u.tOcclusionDepth.value, '2d'));
    classify.set(10, this.radView);
    classify.set(11, this.auxViews[curr]);
    classify.set(12, this.shaftViews[curr]);
    classify.texture(13, rayNodes, this.rayView);
    classify.buffer(14, this.stateBuf[prev]);
    classify.buffer(15, this.stateBuf[curr]);
    classify.buffer(16, this.activeList);
    classify.buffer(17, this.traceIndirectBuf);
    let pass = encoder.beginComputePass({ label: 'Cloud classify' });
    classify.bind(pass, this.passes.classify.pipeline);
    pass.dispatchWorkgroups(Math.ceil(width / 16), Math.ceil(height / 16));
    pass.end();

    const trace = this.traceGroup;
    this._inputs(trace, traceInputs);
    trace.texture(24, rayNodes, this.rayView);
    trace.buffer(26, this.activeList);
    trace.buffer(27, this.remoteList);
    trace.buffer(28, this.traceIndirectBuf);
    trace.buffer(29, this.remoteIndirectBuf);
    trace.buffer(30, this.remoteOutBuf);
    trace.buffer(31, coarse);
    pass = encoder.beginComputePass({ label: 'Cloud trace' });
    trace.bind(pass, this.passes.trace.pipeline);
    pass.dispatchWorkgroupsIndirect(this.traceIndirectBuf, 0);
    pass.end();

    const lighting = u.uLocalOccluderCount?.value > 1 ? this._getUnionPasses() : this.passes;
    // farShare is zero inside the shell. Allow for f32 rounding of the
    // radius in the shader. Below this point no deck texel can be read.
    if (u.uCameraLocal.value.length() >= u.uShellTop.value * 0.99999) {
      const deck = this.deckGroup;
      this._inputs(deck, deckInputs);
      deck.set(7, this._samplerFor(u.uNoise.value));
      deck.texture(24, rayNodes, this.rayView);
      deck.buffer(31, this.remoteList);
      deck.buffer(32, this.remoteIndirectBuf);
      deck.buffer(33, this.remoteOutBuf);
      deck.texture(34, rayNodes, this.deckView);
      pass = encoder.beginComputePass({ label: 'Cloud deck' });
      deck.bind(pass, lighting.deck.pipeline);
      pass.dispatchWorkgroupsIndirect(this.remoteIndirectBuf, 0);
      pass.end();
    }
    const remote = this.remoteGroup;
    this._inputs(remote, remoteInputs);
    remote.texture(24, rayNodes, asArray);
    remote.buffer(31, this.remoteList);
    remote.buffer(32, this.remoteIndirectBuf);
    remote.buffer(33, this.remoteOutBuf);
    pass = encoder.beginComputePass({ label: 'Remote clouds' });
    remote.bind(pass, lighting.remote.pipeline);
    pass.dispatchWorkgroupsIndirect(this.remoteIndirectBuf, 0);
    pass.end();

    const shade = this.shadeGroups[curr];
    this._inputs(shade, shadeInputs, syncPass);
    shade.texture(24, rayNodes, this.rayView);
    shade.buffer(31, this._buffer(u.tHillShade.value));
    shade.buffer(32, this._buffer(u.tAirFrustumBuf.value));
    shade.buffer(33, this.activeList);
    shade.buffer(34, this.traceIndirectBuf);
    shade.buffer(35, this.remoteOutBuf);
    shade.set(36, this.radView);
    shade.set(37, this.auxViews[curr]);
    shade.set(38, this.shaftViews[curr]);
    pass = encoder.beginComputePass({ label: `LiteCloudMarchWebGPU(${this.steps})` });
    shade.bind(pass, lighting.shade.pipeline);
    pass.dispatchWorkgroupsIndirect(this.traceIndirectBuf, 0);
    pass.end();

    this.slot = curr;
    this.valid = true;
    this.prevSubpixel.copy(u.uSubpixel.value);
    return this.outputs[curr];
  }

  invalidate() {
    this.valid = false;
  }

  releaseTargets() {
    for (let i = 0; i < 2; i++) {
      this.classifyGroups[i].clear();
      this.shadeGroups[i].clear();
      this.outputs[i] = null;
      this.aux[i]?.destroy(); this.aux[i] = this.auxViews[i] = null;
      this.shaft[i]?.destroy(); this.shaft[i] = this.shaftViews[i] = null;
      this.stateBuf[i]?.destroy(); this.stateBuf[i] = null;
    }
    this.rad?.destroy(); this.rad = this.radView = null;
    this.traceGroup.clear();
    this.deckGroup.clear();
    this.remoteGroup.clear();
    this.surface = null;
    this.activeList?.destroy(); this.activeList = null;
    this.remoteList?.destroy(); this.remoteList = null;
    this.remoteOutBuf?.destroy(); this.remoteOutBuf = null;
    this.width = this.height = 0;
    this.valid = false;
    this.coarse?.releaseTargets();
  }

  dispose() {
    this.releaseTargets();
    this.coarse?.dispose();
    this.resetArgs?.destroy(); this.resetArgs = null;
    this.traceIndirectBuf?.destroy(); this.traceIndirectBuf = null;
    this.remoteIndirectBuf?.destroy(); this.remoteIndirectBuf = null;
    this.classifyUniformBuf?.destroy(); this.classifyUniformBuf = null;
    this.marchUniformBuf?.destroy(); this.marchUniformBuf = null;
    this.dummyBuf?.destroy(); this.dummyBuf = null;
    this.samplers.clear();
  }
}
