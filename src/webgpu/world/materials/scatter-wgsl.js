import { lightIsolation } from '../../../vegetation/woodland-view.js';
import { weatherFilm } from '../../../weather/precipitation.js';
// Line-for-line WGSL translation of the near-ground scatter materials in
// src/scatter.js: MeshLambertMaterial + applyWindSway(amount > 0,
// foliageLighting = true) for the shrub (`wind-sway-v9-physical-sss-sway-card`:
// atlas map, alphaTest 0.22) and the three grass LODs (`...-sway-leaf`: vertex
// colours only), plus the shrub's customDepthMaterial (MeshDepthMaterial with
// the same patch). Source: the programs WebGL compiles at the ground view,
// preprocessed (test-results/webgpu-world/programs/wind-sway-ground-{13,14,214}.active.*).
// Reuses THREE_LIGHTING_WGSL (../three-chunks-wgsl.js) and the Lambert and
// vegetation-disturbance chunks of ./farflora-wgsl.js, which match the
// compiled scatter code verbatim. Logarithmic depth lines are dropped
// (reversed depth, see ../wgsl-mesh.js).
//
// Translation notes:
// - Every scatter mesh is a THREE.InstancedMesh with instanceColor (scatter.js
//   calls setColorAt on each). Geometry inputs: card = position, normal, uv,
//   color; leaf = position, normal, color, plus the same three attributes for
//   the next shape where a meadow level reduces. The renderer appends instanceMatrix
//   (4 x vec4f) after them and, for `vsColor`, instanceColor as the next
//   location. `vs` (no instance colour) multiplies by 1.0, i.e. the program
//   without USE_INSTANCING_COLOR.
// - The patch's normals are not bent: vNormal comes from the authored normal.
//   vFoliageTip is taken before `transformed *= uGrow` and the wind.
// - DOUBLE_SIDED: three flips the normal by faceDirection, the patch flips it
//   back; both lines are kept.
// - Shadow pass: WebGL draws customDepthMaterial (same patch, map + alphaTest
//   0.22, which r185's WebGLShadowMap.getDepthMaterial overwrites with the
//   visible material's alphaTest: also 0.22). PCFShadowMap stores hardware
//   depth, so the RGBA depth packing is unused; `vs_shadow` / `fs_shadow`
//   repeat the deformation and the alpha test. Grass does not cast
//   (castShadow = false in scatter.js). customDistanceMaterial is only used by
//   point-light shadows, and no point light casts shadows at runtime.
// - uFoliageDay is declared by the patch but never read.
import * as THREE from 'three/webgpu';
import { THREE_LIGHTING_WGSL } from '../three-chunks-wgsl.js';
import { runOnBeforeCompile } from '../patch-uniforms.js';
import { DISTURBANCE_CAP, SCAR_CAP, scarSpan } from '../../../vegetation/disturbance.js';
import { GUST_WGSL } from '../grass-wind.js';
import { SURFACE_INTERACTION_CAP } from '../../../surface-interaction.js';
import { LAMBERT_PARS_WGSL, DISTURBANCE_WGSL } from './farflora-wgsl.js';

const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

const CULL = { [THREE.FrontSide]: 'back', [THREE.BackSide]: 'front', [THREE.DoubleSide]: 'none' };

const SCATTER_LAYOUT = [
  ['uFilm', 'vec4f'],
  ['diffuse', 'vec3f'],
  ['opacity', 'f32'],
  ['emissive', 'vec3f'],
  ['alphaTest', 'f32'],
  ['fog', 'f32'],
  ['mapTransform', 'mat3x3f'],
  ['uTime', 'f32'],
  ['uGrow', 'f32'],
  ['uSway', 'f32'],
  ['uWindFlutterPhase', 'f32'],
  ['uWind', 'vec4f'],
  ['uWindAxis', 'vec3f'],
  ['uWindPhase', 'vec4f'],
  ['uScatterCam', 'vec3f'],
  ['uScatterFade', 'vec2f'],
  ['uScatterBlend', 'vec2f'],
  ['uTuftFill', 'vec4f'],
  ['uFoliageSunDir', 'vec3f'],
  ['uFernEnd', 'f32'],
  ['uFoliageSunRadiance', 'vec3f'],
  ['uFoliageSkyFill', 'vec3f'],
  ['uScarCount', 'i32'],
  ['uBendPos', `array<vec4f, ${SURFACE_INTERACTION_CAP}>`],
  ['uPressure', `array<vec4f, ${Math.ceil(SURFACE_INTERACTION_CAP / 4)}>`],
  ['uDistPos', `array<vec4f, ${DISTURBANCE_CAP}>`],
  ['uDistData', `array<vec4f, ${DISTURBANCE_CAP}>`],
  ['uDistFwd', `array<vec4f, ${DISTURBANCE_CAP}>`],
  ['uDistRight', `array<vec4f, ${DISTURBANCE_CAP}>`],
];

const PATCH_UNIFORM_KEYS = [
  'uTime', 'uGrow', 'uSway', 'uWindFlutterPhase', 'uWind', 'uWindAxis', 'uWindPhase',
  'uScatterCam', 'uScatterFade', 'uScatterBlend', 'uFoliageSunDir', 'uFoliageSunRadiance', 'uFoliageSkyFill',
  'uBendPos', 'uBendData', 'uDistPos', 'uDistData', 'uDistFwd', 'uDistRight', 'uDistTerrain',
];

const codeCache = new Map();

/** card: shrub (atlas map, alpha test, shadow caster); leaf: grass. */
export function buildScatterWGSL(card, morph = false, fern = false, patchWind = false) {
  const key = patchWind ? (morph ? 'patchMorph' : 'patch') : fern ? 'fern' : morph ? 'meadow' : card ? 'card' : 'leaf';
  const cached = codeCache.get(key);
  if (cached) return cached;

  const uvInput = card ? '\n  @location(2) uv: vec2f,' : '';
  const colorLoc = card ? 3 : 2;
  const m0 = colorLoc + 1 + (morph ? 3 : 0);
  const targets = morph ? `
  @location(3) lodPosition: vec4f,
  @location(4) lodNormal: vec4f,
  @location(5) lodColor: vec3f,` : '';
  const vertexArgs = morph
    ? 'meadowPosition(position, lodPosition, im0.w, im1), mix(normal, lodNormal.xyz, im0.w), lodNormal.w, mix(color, lodColor, im0.w)'
    : card ? 'position, normal, uv, color' : 'position, normal, color';
  const matrixInputs = [0, 1, 2, 3].map((i) => `  @location(${m0 + i}) im${i}: vec4f,`).join('\n');
  const uvParam = card ? 'uv: vec2f, ' : morph ? 'leafCode: f32, ' : '';

  const shadowCode = card ? /* wgsl */`
struct ShadowVOut {
  @builtin(position) position: vec4f,
  @location(0) vMapUv: vec2f,
}

@vertex fn vs_shadow(
  @location(0) position: vec3f,
  @location(2) uv: vec2f,
${matrixInputs}
) -> ShadowVOut {
  let instanceMatrix = mat4x4f(vec4f(im0.xyz, 0.0), vec4f(im1.xyz, 0.0), vec4f(im2.xyz, 0.0), im3);
  var out: ShadowVOut;
  out.vMapUv = (U.mapTransform * vec3f(uv, 1.0)).xy;
  var transformed = windSway(${fern ? 'fernPose(position, vec3f(0.0), instanceMatrix).p' : 'vec3f(position)'}, instanceMatrix);
  // one level of a plant casts its shadow at a time: the one that is more than half there
  let keep = scatterKeep(instanceMatrix, vec3f(im0.w, im1.w, im2.w));
  if (keep.x < 0.5 || keep.y <= 0.5 || keep.z > 0.5) { transformed = vec3f(0.0); }
  var mvPosition = vec4f(transformed, 1.0);
  mvPosition = instanceMatrix * mvPosition;
  mvPosition = object.modelViewMatrix * mvPosition;
  out.position = frame.projectionMatrix * mvPosition;
  return out;
}

@fragment fn fs_shadow(in: ShadowVOut) {
  var diffuseColor = vec4f(1.0);
  let sampledDiffuseColor = textureSample(mapTex, mapSampler, in.vMapUv);
  diffuseColor *= sampledDiffuseColor;
  if (diffuseColor.a < U.alphaTest) { discard; }
}
` : '';

  const code = THREE_LIGHTING_WGSL + LAMBERT_PARS_WGSL + /* wgsl */`
${struct('ScatterUniforms', SCATTER_LAYOUT)}
@group(2) @binding(0) var<uniform> U: ScatterUniforms;
${card ? `@group(2) @binding(1) var mapTex: texture_2d<f32>;
@group(2) @binding(2) var mapSampler: sampler;` : ''}
@group(2) @binding(3) var uDistTerrain: texture_2d<f32>;

${DISTURBANCE_WGSL}

struct ScatterDist {
  leanDir: vec3f,    // horizontal world bend direction
  angle: f32,        // bend angle (rad, slope-adjusted)
  padFlatten: f32,   // 0..1 hull/ramp contact crush (flattens flush, never scales to zero)
  rampPush: vec3f,   // gentle lateral slide off the steel ramp deck (cards only)
  liveBlast: f32,    // 0..1 live wind flutter amplitude
}

fn evalScatterDist(ip: vec3f, upW: vec3f, r: f32, baseFall: f32, isCard: bool) -> ScatterDist {
  var res: ScatterDist;
  res.leanDir = vec3f(1.0, 0.0, 0.0);
  res.angle = 0.0;
  res.padFlatten = 0.0;
  res.rampPush = vec3f(0.0);
  res.liveBlast = 0.0;

  for (var i = 0; i < U.uScarCount; i++) {
    let fell = U.uDistData[i].x;
    let blast = U.uDistData[i].y;
    let age = U.uDistData[i].z;
    if (fell <= 1e-4 && blast <= 1e-4 && age <= 1e-4) { continue; }
    let off = ip - U.uDistPos[i].xyz;
    let radius = U.uDistPos[i].w;
    let maxR = radius + 44.0;
    if (dot(off, off) > maxR * maxR) { continue; }
    let fwd = U.uDistFwd[i].xyz;
    let right = U.uDistRight[i].xyz;
    let sx = dot(off, right);
    let sz = -dot(off, fwd);
    let hasHull = U.uDistRight[i].w > 0.5;
    var fp: vec3f;
    if (hasHull) {
      fp = distShipFootprint(sx, sz, r);
    } else {
      let d2 = length(vec2f(sx, sz));
      let o2 = select(vec2f(1.0, 0.0), vec2f(sx, sz) / max(d2, 1e-4), d2 > 1e-3);
      fp = vec3f(o2.x, o2.y, d2);
    }
    let shipDist = fp.z;
    let ragged = distScarRagged(sx, sz, U.uDistData[i].w, r);
    let outerReach = radius * select(0.75, 0.68, isCard) * ragged;
    if (shipDist > outerReach + 16.0) { continue; }

    let worldDir = normalize(right * fp.x - fwd * fp.y);
    let insideHull = 1.0 - smoothstep(0.4, 2.8, shipDist);
    let inSwath = 1.0 - smoothstep(outerReach * 0.25, outerReach, max(shipDist, 0.0));
    let tStart = select(0.35 + 0.03 * max(shipDist, 0.0) + 0.35 * r, 0.15 + 0.2 * r, shipDist < 2.0);
    let pProg = smoothstep(0.0, 1.0, clamp((age - tStart) / 0.85, 0.0, 1.0));
    let prog = max(pProg, smoothstep(0.12, 0.85, fell) * 0.35);

    var targetA = mix(baseFall * inSwath, 1.48, insideHull);
    // Conform bend angle to exact CPU TerrainHeightField slope so flattened grass/ferns
    // lie parallel to 20-30 deg slopes instead of poking through or burying underground.
    if (U.uDistFwd[i].w > 0.5 && (inSwath > 0.01 || insideHull > 0.01)) {
      let tInfo = distSampleTerrain(i, sx, sz);
      let slopeAlong = tInfo.y * fp.x + tInfo.z * fp.y;
      targetA = clamp(targetA - atan(slopeAlong), 0.20, 2.18) * max(inSwath, insideHull);
    }
    let scarA = targetA * prog;
    let blastK = blast * (1.0 - smoothstep(0.0, outerReach + 16.0, max(shipDist, 0.0)));
    let ripple = 0.82 + 0.18 * sin(max(shipDist, 0.0) * 0.45 - U.uTime * 8.5 + r * 6.283);
    let blastA = blastK * ripple * select(0.95, 0.85, isCard);
    let a = max(scarA, blastA);
    if (a > res.angle) {
      res.angle = a;
      res.leanDir = worldDir;
    }
    res.liveBlast = max(res.liveBlast, blastK);
    res.padFlatten = max(res.padFlatten, insideHull * pProg);

    // Clear the steel rear ramp deck specifically (z in 13.5..22.2, |x| < 3.4) by
    // sweeping tall ferns/shrubs smoothly off to the sides of the ramp without shrinking them to zero.
    if (isCard && hasHull && sz > 13.2 && sz < 22.4 && abs(sx) < 3.6) {
      let rampMask = (1.0 - smoothstep(2.4, 3.6, abs(sx)))
        * smoothstep(13.2, 14.4, sz) * (1.0 - smoothstep(21.2, 22.4, sz));
      let sideSign = select(-1.0, 1.0, sx >= 0.0);
      let pushDist = (3.4 - abs(sx)) * rampMask * pProg;
      res.rampPush += right * (sideSign * pushDist);
      res.padFlatten = max(res.padFlatten, rampMask * pProg);
    }
  }

  // Transient hover / takeoff / low-flight downwash (recovers smoothly when ship leaves)
  let dwPush = U.uDistData[${SCAR_CAP}].y;
  if (dwPush > 1e-4) {
    var dOff = ip - U.uDistPos[${SCAR_CAP}].xyz;
    dOff -= upW * dot(dOff, upW);
    let d = length(dOff);
    let rad = max(U.uDistPos[${SCAR_CAP}].w, 1.0);
    let w = dwPush * (1.0 - smoothstep(0.0, rad, d));
    if (w > 1e-4) {
      let dDir = select(vec3f(1.0, 0.0, 0.0), dOff / max(d, 1e-4), d > 1e-3);
      let ripple = 0.78 + 0.22 * sin(d * 0.42 - U.uTime * 9.0 + r * 6.283);
      let washA = select(1.05, 0.95, isCard) * w * ripple;
      if (washA > res.angle) {
        res.angle = washA;
        res.leanDir = dDir;
      }
      res.liveBlast = max(res.liveBlast, w);
    }
  }
  return res;
}

// Apply progressive, non-vanishing disturbance bend to shrubs, scanned plants and grass.
// Normals stay as authored so flattened blades do not shade black.
fn plantBend(position: vec3f, rest: vec3f, instanceMatrix: mat4x4f, sd: ScatterDist) -> vec3f {
  if (sd.angle < 1e-4 && sd.padFlatten < 1e-4) { return position; }
  let ip = instanceMatrix[3].xyz;
  let r = fract((ip.x * 0.61 + ip.y * 0.53 + ip.z * 0.47 + U.uWindPhase.x) * 0.159154943);
  let sx = max(length(instanceMatrix[0].xyz), 1e-4);
  let sy = max(length(instanceMatrix[1].xyz), 1e-4);
  let sz = max(length(instanceMatrix[2].xyz), 1e-4);
  let rot = mat3x3f(instanceMatrix[0].xyz / sx, instanceMatrix[1].xyz / sy, instanceMatrix[2].xyz / sz);
  var along = transpose(rot) * sd.leanDir;
  along.y = 0.0;
  let reach = length(along);
  if (reach > 1e-4) { along /= reach; } else { along = vec3f(1.0, 0.0, 0.0); }
${card ? `  // Shrubs and scanned ground plants: progressive height-curved bend + flush slope squash
  // under the hull & ramp (never scales X/Z to zero).
  let rise = max(position.y, 0.0);
  let hFrac = clamp(rise / 1.25, 0.0, 1.0);
  let flutter = sd.liveBlast * 0.12 * sin(U.uTime * 7.5 + r * 23.0 + rise * 3.0) * hFrac;
  let angle = clamp(sd.angle * (0.45 + 0.55 * pow(hFrac, 0.75)) + flutter, 0.0, 2.18);
  let axis = normalize(cross(vec3f(0.0, 1.0, 0.0), along));
  var p = distAxisAngle(axis, angle) * position;
  // Flatten vertical thickness flush against the ground under hull belly / gear / ramp
  p.y *= mix(1.0, 0.04, sd.padFlatten);
  // Sweep plants off the steel rear ramp deck onto the adjacent soil
  let localPush = transpose(rot) * sd.rampPush;
  p.x += localPush.x / sx;
  p.z += localPush.z / sz;
  return p;`
  : `  // Meadow grass: each tuft bends individually along the slope without lifting or sinking.
  let own = 0.5 * sin(rest.x * 9.0 + rest.z * 7.0 + r * 6.28);
  let angle = clamp(sd.angle * (0.86 + 0.28 * own), 0.0, 1.54);
  let turn = own * mix(0.9, 0.25, sd.padFlatten);
  let way = vec2f(along.x * cos(turn) - along.z * sin(turn), along.x * sin(turn) + along.z * cos(turn));
  let rise = max(position.y, 0.0);
  var p = vec3f(position.x + way.x * rise * sin(angle), position.y - rise * (1.0 - cos(angle)),
    position.z + way.y * rise * sin(angle));
  // Under hull belly & open ramp, press blades flush into the soil so zero tips poke through ramp plating
  p.y *= mix(1.0, 0.07, sd.padFlatten);
  return p;`}
}

// How much of a plant this level of it shows. A plant drawn at several levels
// of detail changes from one to the next through the screen's own grain: over
// a band of distance the finer level thins out pixel by pixel as the coarser
// fills in through the same pixels, so nothing shrinks, grows or jumps.
//   x: come in, 0 not yet .. 1 wholly. The band it comes in over is the
//      instance's own (the bottom row of its matrix, which a rigid placement
//      leaves at zero: no band, wholly in).
//   y: still here, 1 wholly .. 0 gone, over the material's uScatterBlend.
//   z: arriving, 1 just set down in plain sight .. 0 settled.
fn scatterKeep(instanceMatrix: mat4x4f, own: vec3f) -> vec3f {
  let ip = instanceMatrix[3].xyz;
  // uWindPhase.x wraps at 2 pi on render-origin changes. Keep each plant's
  // handover distance fixed when the field recentres under a walking player.
  let grain = fract((ip.x * 0.61 + ip.y * 0.53 + ip.z * 0.47 + U.uWindPhase.x) * 0.159154943) - 0.5;
  let sDist = distance(ip, U.uScatterCam);
  var keep = vec3f(1.0, 1.0, clamp(own.z, 0.0, 1.0));
  if (own.y > 0.0) { keep.x = smoothstep(own.x, own.y, sDist + grain * (own.y - own.x) * 0.48); }
  if (U.uScatterBlend.y > 0.0) {
    keep.y = 1.0 - smoothstep(U.uScatterBlend.x, U.uScatterBlend.y, sDist + grain * (U.uScatterBlend.y - U.uScatterBlend.x) * 0.48);
  }
  return keep;
}

// Interleaved gradient noise: the grain two levels of a plant are exchanged through.
fn scatterGrain(pixel: vec2f) -> f32 {
  return fract(52.9829189 * fract(dot(pixel, vec2f(0.06711056, 0.00583715))));
}

${fern ? `// Spread young upright fronds between older arching ones. Continuous
// angular lobes keep the two sides of a pinna attached to its stem. Use
// the plant's axes, independent of world rebasing and mesh simplification.
struct Frond { p: vec3f, n: vec3f, age: f32 }
fn fernPose(p: vec3f, n: vec3f, m: mat4x4f) -> Frond {
  let r2 = dot(p.xz, p.xz);
  let dir = p.xz * inverseSqrt(r2 + 0.003);
  let lobes = vec2f(dir.x * dir.x - dir.y * dir.y, 2.0 * dir.x * dir.y);
  let span = max(length(m[0].xyz), 0.001);
  let seed = m[0].xyz / span;
  let seedPlane = vec2f(seed.x - 0.62 * seed.y, seed.z + 0.74 * seed.y);
  // Double the angle in object space so the long fronds of neighbouring
  // plants do not line up when their instance rotations are applied.
  let axis = vec2f(seedPlane.x * seedPlane.x - seedPlane.y * seedPlane.y,
    2.0 * seedPlane.x * seedPlane.y) / (dot(seedPlane, seedPlane) + 0.06);
  // Combine a dominant fan with smaller gaps between sprays. Azimuth
  // alone would rotate the same two equally bent halves on every plant.
  // The axis lengths encode the specimen's growth habit across mesh LODs.
  let shape = length(m[1].xyz) / span;
  let upright = smoothstep(0.60, 1.28, shape);
  let fan = dot(dir, vec2f(axis.y, -axis.x));
  let triples = vec2f(lobes.x * dir.x - lobes.y * dir.y, lobes.x * dir.y + lobes.y * dir.x);
  let spray = dot(triples, axis.yx);
  let phase = mix(dot(lobes, axis), spray, 0.28 + 0.56 * upright);
  let fade = smoothstep(0.44 * U.uFernEnd, U.uFernEnd, distance(m[3].xyz, U.uScatterCam));
  let reach = smoothstep(0.002, 0.145, r2) * (1.0 - fade);
  let age = clamp(1.09 * phase + 0.62 * fan + 0.18 - 0.44 * upright, -1.0, 1.0) * reach;
  let curl = ((lobes.x * axis.y - lobes.y * axis.x) * 0.14 + spray * 0.09) * reach;
  // The middle of a frond arches over, while the oldest tips droop.
  // The deformation and the tint both vanish before the picture handoff.
  let tip = smoothstep(0.095, 0.44, r2);
  let arch = reach * (0.18 - tip * (0.34 - 0.14 * upright));
  let bend = clamp(arch - 0.4 * age, -0.54 * max(p.y, 0.0) * inverseSqrt(r2 + 0.003), 0.51);
  let cosine = 1.0 - 0.5 * bend * bend;
  let radial = dot(p.xz, dir);
  let extension = 1.0 + reach * (0.14 * fan - 0.09 * spray);
  let xz = extension * (p.xz + dir * ((cosine - 1.0) * radial - bend * p.y) + curl * vec2f(-p.z, p.x));
  let nxz = (n.xz + dir * ((cosine - 1.0) * dot(n.xz, dir) - bend * n.y) + curl * vec2f(-n.z, n.x)) / extension;
  return Frond(vec3f(xz.x, cosine * p.y + bend * radial, xz.y),
    vec3f(nxz.x, cosine * n.y + bend * dot(n.xz, dir), nxz.y), age);
}` : ''}

// The applyWindSway begin_vertex block (USE_INSTANCING), shared by the colour
// program and the customDepthMaterial program.
${patchWind ? '' : GUST_WGSL}
// Convert planet-local flow to each randomly yawed plant before bending it.
// The normal, colour and shadow passes must use this same shear.
fn plantWind(m: mat4x4f, gust: vec2f) -> vec2f {
  let axis = vec2f(dot(U.uWindAxis, normalize(m[0].xyz)), dot(U.uWindAxis, normalize(m[2].xyz)));
  return axis * gust.x + vec2f(-axis.y,axis.x) * gust.y;
}
fn windSway(position: vec3f, instanceMatrix: mat4x4f${patchWind ? ', gust: vec2f' : ''}) -> vec3f {
  var transformed = position;
  {
    transformed *= U.uGrow;
    let ip = instanceMatrix[3].xyz;
    let ph = ip.x * 0.61 + ip.y * 0.53 + ip.z * 0.47;
    let sd = evalScatterDist(ip, normalize(instanceMatrix[1].xyz), fract((ph + U.uWindPhase.x) * 0.159154943), ${card ? '1.18' : '0.92'}, ${card ? 'true' : 'false'});
    let h = max(transformed.y, 0.0);
    let k = U.uSway * h * (U.uWind.z * (1.0 - sd.padFlatten * 0.88) + sd.liveBlast * 1.45);
    ${patchWind ? '' : 'let gust = gustAt(ph, U.uTime, U.uWindPhase, U.uWindFlutterPhase, U.uWind.w);'}
    let along = gust.x${patchWind ? '' : ' + 0.34 * U.uWind.z'};
    let across = gust.y;
    ${card ? 'let flex = k;' : `// Anchor the stem and let the tip lag a gust. All three meadow
    // levels evaluate the same field on the already morphed positions.
    let flex = k * (0.27 + 1.14 * smoothstep(0.0, 0.37, h));`}
    let lean = plantWind(instanceMatrix, vec2f(along, across)) * flex;
    transformed.x += lean.x;
    transformed.z += lean.y;
    var pressure = 0.0;
    for (var i = 0; i < ${SURFACE_INTERACTION_CAP}; i++) {
      let strength = U.uPressure[i / 4][i % 4];
      if (strength <= 0.0) { continue; }
      let d = distance(ip, U.uBendPos[i].xyz);
      pressure = max(pressure, (1.0 - smoothstep(0.0, U.uBendPos[i].w, d)) * strength);
    }
    let tip = smoothstep(0.0, 0.65, max(transformed.y, 0.0));
    transformed.x += sin(ph + U.uWindPhase.x) * pressure * tip * 0.7;
    transformed.z += cos(ph + U.uWindPhase.x) * pressure * tip * 0.7;
    transformed.y *= 1.0 - pressure * tip * 0.68;
    transformed = plantBend(transformed, position, instanceMatrix, sd);
    var scatterScale = 1.0;
    if (U.uScatterFade.y > 0.0) {
      let sDist = distance(ip, U.uScatterCam);
      let sJitter = (fract((ph + U.uWindPhase.x) * 0.271) - 0.5) * (U.uScatterFade.y - U.uScatterFade.x) * 0.48;
      scatterScale = 1.0 - smoothstep(U.uScatterFade.x, U.uScatterFade.y, sDist + sJitter);
    }
    transformed *= scatterScale;
  }
  return transformed;
}

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vNormal: vec3f,
  @location(2) vFogDepth: f32,
  @location(3) vDirectionalShadowCoord0: vec4f,
  @location(4) vColor: vec4f,
  @location(5) vFoliageTip: f32,
  @location(6) vFoliageViewDir: vec3f,
${card || morph ? '  @location(7) vMapUv: vec2f,' : ''}
  @location(8) vScatterKeep: vec3f,
}

${morph ? `// im1.w carries the local wear of this patch. A runner grows in
// sheltered grass, dry stems collect in openings. Neither grows waist-high
// with the main canopy. Their endpoint is always the same point at the root.
fn meadowPosition(p: vec3f, endpoint: vec4f, morph: f32, up: vec4f) -> vec3f {
  if (endpoint.w == 0.0) { return mix(p, endpoint.xyz, morph); }
  if (endpoint.w == 2.0) {
    // The rosette occupies the exposed shelf even where the neighbouring
    // grass is cropped close. Keep its relief independent of grass height.
    let size = mix(0.82, 1.17, up.w);
    let leaf = mix(endpoint.xyz, p, (1.0 - morph) * size);
    return vec3f(leaf.x, leaf.y * (0.89 / max(0.35, length(up.xyz))), leaf.z);
  }
  let wear = select(up.w, 1.0 - up.w, endpoint.w > 0.0);
  let t = abs(endpoint.w);
  let spread = smoothstep(t - 0.16, t + 0.16, wear);
  let local = mix(endpoint.xyz, p, (1.0 - morph) * spread);
  return vec3f(local.x, local.y * (0.72 / max(0.35, length(up.xyz))), local.z);
}` : ''}

fn scatterVertex(position: vec3f, normal: vec3f, ${uvParam}color: vec3f, placed: mat4x4f, instanceColor: vec3f${patchWind ? ', fade: f32' : ''}) -> VOut {
  var out: VOut;
  let instanceMatrix = mat4x4f(vec4f(placed[0].xyz, 0.0), vec4f(placed[1].xyz, 0.0), vec4f(placed[2].xyz, 0.0), ${patchWind ? 'vec4f(placed[3].xyz, 1.0)' : 'placed[3]'});
  out.vScatterKeep = ${card ? 'scatterKeep(instanceMatrix, vec3f(placed[0].w, placed[1].w, placed[2].w))' : patchWind ? 'vec3f(1.0, 1.0, fade)' : 'vec3f(1.0, 1.0, placed[2].w)'};
${card ? '  out.vMapUv = (U.mapTransform * vec3f(uv, 1.0)).xy;' : ''}
${morph ? `  let row = floor(leafCode / 256.0);
  out.vMapUv = (vec2f(leafCode - row * 256.0, row) - vec2f(127.0, 1.0)) / 127.0;` : ''}
  out.vColor = vec4f(1.0);
  out.vColor = vec4f(out.vColor.rgb * color, out.vColor.a);
  out.vColor = vec4f(out.vColor.rgb * instanceColor.rgb, out.vColor.a);
${fern ? `  let frond = fernPose(position, normal, instanceMatrix);
  out.vColor *= vec4f(1.0 + vec3f(0.19, -0.14, -0.29) * max(frond.age, 0.0)
    + vec3f(0.15, 0.22, 0.08) * max(-frond.age, 0.0), 1.0);
  let objectNormal = frond.n;` : '  let objectNormal = vec3f(normal);'}
  var transformedNormal = objectNormal;
${patchWind ? `  // Inverse transpose of the local wind shear. Keep the root
  // still while the lit face rolls over with the tip.
  let gust = vec2f(placed[2].w, placed[3].w);
  let lean = plantWind(instanceMatrix, gust)
    * U.uSway * U.uWind.z * (1.41 * smoothstep(0.0,0.37,position.y));
  transformedNormal.y -= dot(lean,objectNormal.xz);` : ''}
  let im = mat3x3f(instanceMatrix[0].xyz, instanceMatrix[1].xyz, instanceMatrix[2].xyz);
  transformedNormal /= vec3f(dot(im[0], im[0]), dot(im[1], im[1]), dot(im[2], im[2]));
  transformedNormal = im * transformedNormal;
  transformedNormal = object.normalMatrix * transformedNormal;
  out.vNormal = normalize(transformedNormal);
  var transformed = ${fern ? 'frond.p' : 'vec3f(position)'};
  out.vFoliageTip = clamp(transformed.y * 2.2, 0.0, 1.0);
${!card ? `  // A low runner can emerge into the sun only a few cm above
  // the soil. Preserve dark roots and share this response across LODs.
  out.vFoliageTip = mix(out.vFoliageTip, smoothstep(0.012, 0.15, transformed.y), 0.43);` : ''}
  transformed = windSway(transformed, instanceMatrix${patchWind ? ', vec2f(placed[2].w, placed[3].w)' : ''});
  // a level with no pixel of the plant to show is not drawn at all
  if (out.vScatterKeep.x <= 0.0 || out.vScatterKeep.y <= 0.0 || out.vScatterKeep.z >= 1.0) { transformed = vec3f(0.0); }
  var mvPosition = vec4f(transformed, 1.0);
  mvPosition = instanceMatrix * mvPosition;
  mvPosition = object.modelViewMatrix * mvPosition;
  out.position = frame.projectionMatrix * mvPosition;
  out.vFoliageViewDir = inverseTransformDirection(normalize(-mvPosition.xyz), frame.viewMatrix);
  out.vViewPosition = -mvPosition.xyz;
  var worldPosition = vec4f(transformed, 1.0);
  worldPosition = instanceMatrix * worldPosition;
  worldPosition = object.modelMatrix * worldPosition;
  let shadowWorldNormal = transformNormalByInverseViewMatrix(transformedNormal, frame.viewMatrix);
  if (lights.numDirectionalShadows > 0u) {
    let shadowWorldPosition = worldPosition + vec4f(shadowWorldNormal * lights.directionalLightShadows[0].shadowNormalBias, 0.0);
    out.vDirectionalShadowCoord0 = lights.directionalShadowMatrix[0] * shadowWorldPosition;
  }
  out.vFogDepth = -mvPosition.z;
  return out;
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) normal: vec3f,${uvInput}
  @location(${colorLoc}) color: vec3f,${targets}
${matrixInputs}
) -> VOut {
  return scatterVertex(${vertexArgs}, mat4x4f(im0, im1, im2, im3), vec3f(1.0)${patchWind ? ', 0.0' : ''});
}

@vertex fn vsColor(
  @location(0) position: vec3f,
  @location(1) normal: vec3f,${uvInput}
  @location(${colorLoc}) color: vec3f,${targets}
${matrixInputs}
  @location(${m0 + 4}) instanceColor: ${patchWind ? 'vec4f' : 'vec3f'},
) -> VOut {
  return scatterVertex(${vertexArgs}, mat4x4f(im0, im1, im2, im3), ${patchWind ? 'instanceColor.rgb, instanceColor.a' : 'instanceColor'});
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
${fern ? `  let uvX = dpdx(in.vMapUv);
  let uvY = dpdy(in.vMapUv);` : ''}
  if (in.vScatterKeep.x < 1.0 || in.vScatterKeep.y < 1.0 || in.vScatterKeep.z > 0.0) {
    let grain = scatterGrain(floor(in.position.xy));
    if (grain >= in.vScatterKeep.y || grain < 1.0 - in.vScatterKeep.x
      || scatterGrain(floor(in.position.xy) + vec2f(37.0, 17.0)) < in.vScatterKeep.z) { discard; }
  }
  var diffuseColor = vec4f(U.diffuse, U.opacity);
  var reflectedLight = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0));
  let totalEmissiveRadiance = U.emissive;
${card ? `  let sampledDiffuseColor = textureSample(mapTex, mapSampler, in.vMapUv);
  diffuseColor *= vec4f(mix(sampledDiffuseColor.rgb, U.uTuftFill.rgb, U.uTuftFill.a), sampledDiffuseColor.a);` : ''}
  diffuseColor *= in.vColor;
${morph ? `  // Evaluate fine venation only while resolvable. Measure the footprint
  // before branching so derivatives stay uniform at the leaf silhouette.
  let uv = in.vMapUv;
  let footprint = fwidth(uv);
  if (uv.y >= 0.0 && in.vFogDepth < 6.0) {
    let x = abs(uv.x);
    let rib = 1.0 - smoothstep(0.015, 0.052 + footprint.x, x);
    let run = uv.y * 6.8 - x * (1.43 - 0.52 * uv.y) - x * x * 0.26;
    let vein = 1.0 - smoothstep(0.012, 0.095, abs(fract(run + 0.5) - 0.5));
    let detail = 1.0 - smoothstep(2.2, 6.0, in.vFogDepth);
    let mid = rib * (1.0 - smoothstep(0.08, 0.48, footprint.x));
    let side = vein * (1.0 - smoothstep(0.018, 0.09, footprint.y)) * (1.0 - x);
    let tint = vec3f(0.83, 0.91, 0.86) + vec3f(0.40, 0.35, 0.19) * (mid + 0.55 * side)
      + vec3f(0.28, 0.19, 0.10) * smoothstep(0.63, 1.0, x);
    diffuseColor = vec4f(diffuseColor.rgb * mix(vec3f(1.0), tint, detail), diffuseColor.a);
  }` : ''}
${card ? '  if (diffuseColor.a < U.alphaTest) { discard; }' : ''}
${fern ? `  // Local contrast follows the actual pinnae and ribs in the scan.
  // Discard the wide sample near gaps so it cannot draw a bright outline.
  let resolved = 1.0 - smoothstep(2.4, 7.5, length(in.vViewPosition));
  var ridge = 0.0;
  if (resolved > 0.0) {
    let wide = textureSampleGrad(mapTex, mapSampler, in.vMapUv, uvX * 4.0, uvY * 4.0);
    let delta = (sampledDiffuseColor.g - wide.g) / max(0.038, wide.g);
    ridge = clamp(delta, -0.55, 0.64) * smoothstep(0.45, 0.9, wide.a) * resolved;
    diffuseColor = vec4f(diffuseColor.rgb * (1.0 + ridge * 0.71)
      * mix(vec3f(1.0), vec3f(0.91, 1.0, 1.24), resolved), diffuseColor.a);
  }` : ''}
  var specularStrength: f32;
  specularStrength = 1.0;
  // Both sides use the same bent normal for the broad diffuse lobe. A
  // frond turning edge-on must not switch which side sees the sky.
  let normal = normalize(in.vNormal);
  var material: LambertMaterial;
  let moisture = U.uFilm.x * (1.0 - smoothstep(22.0,180.0,in.vFogDepth));
  material.diffuseColor = diffuseColor.rgb * (1.0 - 0.28 * moisture);
  material.specularStrength = specularStrength;

  let geometryPosition = -in.vViewPosition;
  let geometryNormal = normal;
  let geometryViewDir = select(normalize(in.vViewPosition), vec3f(0.0, 0.0, 1.0), frame.isOrthographic > 0.5);
  let geometryClearcoatNormal = vec3f(0.0);
  var directLight: IncidentLight;
  var sunShadow = 1.0;
  for (var i = 0u; i < lights.numPointLights; i++) {
    let pointLight = lights.pointLights[i];
    directLight = getPointLightInfo(pointLight, geometryPosition);
    RE_Direct_Lambert(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  }
  for (var i = 0u; i < lights.numDirectionalLights; i++) {
    let directionalLight = lights.directionalLights[i];
    directLight = getDirectionalLightInfo(directionalLight);
    if (i < lights.numDirectionalShadows) {
      let directionalLightShadow = lights.directionalLightShadows[0];
      let visibility = select(1.0, getShadow(directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity,
        directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, in.vDirectionalShadowCoord0, fragCoordGL(in.position)),
        directLight.visible && object.receiveShadow > 0.5);
      directLight.color *= visibility;
      if (i == 0u) { sunShadow = visibility; }
    }
    RE_Direct_Lambert(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  }
  let iblIrradiance = vec3f(0.0);
  var irradiance = getAmbientLightIrradiance(lights.ambientLightColor);
  for (var i = 0u; i < lights.numHemisphereLights; i++) {
    irradiance += getHemisphereLightIrradiance(lights.hemisphereLights[i], geometryNormal);
  }
  irradiance += iblIrradiance;
  RE_IndirectDiffuse_Lambert(irradiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  {
    let fView = normalize(in.vFoliageViewDir);
    let backScatter = pow(clamp(dot(fView, -U.uFoliageSunDir), 0.0, 1.0), 2.4);
    let tipW = mix(0.32, 1.0, in.vFoliageTip);
    // Match terrain sky-dome indirect fill smoothly across day, twilight, and night
    reflectedLight.indirectDiffuse += diffuseColor.rgb * U.uFoliageSkyFill * (0.30 * tipW);
${card && !fern ? `    // Above the shadow map's reach, catch the broad sky on unresolved crowns.
    let remote = smoothstep(40.0, 260.0, in.vFogDepth);
    reflectedLight.indirectDiffuse += U.uFoliageSkyFill * remote
      * (diffuseColor.rgb * vec3f(0.54, 0.52, 0.32) + vec3f(0.025, 0.021, 0.012));` : ''}
    // Shadow-respecting threshold tuned for grazing 4-deg golden hour sunlight
    let directLuma = dot(reflectedLight.directDiffuse, vec3f(0.2126, 0.7152, 0.0722));
    let sunVis = smoothstep(0.0003, 0.010, directLuma);
${card ? `    // Retain the scan's small dark markings. Transmitted sunlight follows
    // canopy visibility even when the viewer is facing into the light.
    let sssTint = diffuseColor.rgb * vec3f(1.27, 1.22, 0.68);
    let through = (0.13 + 1.08 * backScatter) * tipW * mix(0.6, 1.0, sunVis)${fern ? ' * (1.0 - 0.72 * ridge)' : ''};
    let localSun = (frame.viewMatrix * vec4f(U.uFoliageSunDir, 0.0)).xyz;
    let h = normalize(geometryViewDir + localSun + vec3f(0.00001));
    let sheen = pow(saturate(dot(normal, h)), 22.0) * saturate(dot(normal, localSun));
    let film = sheen * tipW * (0.018 + 0.104 * moisture + 0.029 * (1.0 - abs(dot(geometryViewDir, normal))));
    reflectedLight.directDiffuse += (sssTint * through + vec3f(film)) * U.uFoliageSunRadiance * sunShadow;` :
    `    let sssTint = diffuseColor.rgb * vec3f(1.55, 1.32, 0.44);
    reflectedLight.directDiffuse += sssTint * U.uFoliageSunRadiance
      * (0.17 + 1.38 * backScatter) * tipW * mix(0.56, 1.0, sunVis) * sunShadow;`}
${morph ? `    // Broad glints across the curved shoulders, with a quiet sky
    // reflection on the side turned away from the sun.
    let sun = (frame.viewMatrix * vec4f(U.uFoliageSunDir, 0.0)).xyz;
    let h = normalize(geometryViewDir + sun + vec3f(0.00001));
    let halfDot = saturate(dot(normal, h));
    let q = halfDot * halfDot * halfDot;
    let glint = q * q * q * q * saturate(dot(normal, sun));
    let edge = 1.0 - abs(dot(geometryViewDir, normal));
    let surface = in.vFoliageTip * (1.0 - smoothstep(6.0, 16.0, length(in.vViewPosition)));
    reflectedLight.directDiffuse += U.uFoliageSunRadiance * ((0.009 + 0.084 * moisture) * surface * glint * sunShadow);
    reflectedLight.indirectDiffuse += U.uFoliageSkyFill * (0.007 * surface * edge * edge);` : ''}
  }
  ${lightIsolation}
  let outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;
  diffuseColor.a = 1.0;
  var fragColor = vec4f(outgoingLight, diffuseColor.a);
  // linearToOutputTexel: identity into the linear HDR frame target.
  if (U.fog > 0.5) {
    fragColor = vec4f(applyFog(fragColor.rgb, in.vFogDepth), fragColor.a);
  }
  return fragColor;
}
${shadowCode}`;

  codeCache.set(key, code);
  return code;
}

const identityMat3 = new THREE.Matrix3();

/**
 * Route a scatter MeshLambertMaterial patched by applyWindSway (src/scatter.js
 * shrub and grass LODs) through the WGSL world renderer. The variant follows
 * material.map, exactly like the patch's program key (card / leaf).
 */
export function portScatter(material, beforeBind = null) {
  if (!material?.isMeshLambertMaterial) return material;
  const card = Boolean(material.map);
  const morph = !card && material.userData.meadowMorph;
  const emissive = new THREE.Color();
  const pressure = new Float32Array(4 * Math.ceil(SURFACE_INTERACTION_CAP / 4));
  const uniforms = {
    uFilm: weatherFilm.uFilm,
    uScarCount: { get value() { return scarSpan(uniforms.uDistData?.value); } },
    // Footfall recovery is uniform across all plants, including the previous
    // view used for motion vectors. Only its spatial falloff varies.
    uPressure: { get value() {
      const data = uniforms.uBendData?.value;
      for (let i = 0; i < pressure.length; i++) {
        const d = data?.[i];
        pressure[i] = d?.y ? d.y * Math.exp(-d.x) : 0;
      }
      return pressure;
    } },
    diffuse: { get value() { return material.color; } },
    opacity: { get value() { return material.opacity; } },
    emissive: { get value() { return emissive.copy(material.emissive).multiplyScalar(material.emissiveIntensity); } },
    alphaTest: { get value() { return material.alphaTest; } },
    uTuftFill: { value: material.userData.tuftFill || new THREE.Vector4(0, 0, 0, 0) },
    uFernEnd: { value: material.userData.fernEnd || 0 },
    fog: { get value() { return material.fog ? 1 : 0; } },
    mapTransform: {
      get value() {
        const m = material.map;
        if (!m) return identityMat3;
        if (m.matrixAutoUpdate) m.updateMatrix();
        return m.matrix;
      },
    },
    map: { get value() { return material.map; } },
  };

  material.userData.wgslWorld = {
    patchWind: material.userData.patchWind,
    code: buildScatterWGSL(card, morph, Boolean(material.userData.fernEnd), material.userData.patchWind),
    // Scanned understory uses one plant frame throughout a synchronous
    // cascade draw. Each slice still culls and binds its own instances.
    cascadeInvariant: card && Boolean(beforeBind),
    beforeBind,
    layout: SCATTER_LAYOUT,
    uniforms,
    attributes: card
      ? [['position', 'vec3f'], ['normal', 'vec3f'], ['uv', 'vec2f'], ['color', 'vec3f']]
      : [['position', 'vec3f'], ['normal', 'vec3f'], ['color', 'vec3f'],
        ...(morph ? [['lodPosition', 'vec4f'], ['lodNormal', 'vec4f'], ['lodColor', 'vec3f']] : [])],
    instanceVertex: 'vs',
    instanceColorVertex: 'vsColor',
    textures: card
      ? [
          { binding: 1, uniform: 'map', kind: '2d', sampler: { binding: 2 } },
          { binding: 3, uniform: 'uDistTerrain', kind: '2d', sampleType: 'unfilterable-float', texelData: true },
        ]
      : [
          { binding: 3, uniform: 'uDistTerrain', kind: '2d', sampleType: 'unfilterable-float', texelData: true },
        ],
    phase: 'opaque',
    // Grass meshes set castShadow = false themselves; the shrub casts with
    // its customDepthMaterial's deformation and alpha test.
    castShadow: card,
    ...(card ? { shadowVertex: 'vs_shadow', shadowEntry: 'fs_shadow', shadowLocations: [0, 2] } : {}),
    get state() {
      return {
        depthTest: material.depthTest !== false,
        depthWrite: material.depthWrite !== false,
        cullMode: CULL[material.side] ?? 'back',
        blend: 'none',
      };
    },
    onCompile(mat, renderer) {
      const shader = runOnBeforeCompile(mat, renderer);
      mat.userData.shader = shader;
      for (const k of PATCH_UNIFORM_KEYS) {
        if (shader.uniforms[k]) uniforms[k] = shader.uniforms[k];
      }
    },
  };
  return material;
}
