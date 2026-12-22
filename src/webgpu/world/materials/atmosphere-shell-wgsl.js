// Line-for-line WGSL translation of the "Atmosphere physical shell"
// ShaderMaterial (src/atmosphere-webgl.js): the physical limb of every
// atmosphere that is not the active planet's (planets and gas-giant haze).
// Source: the program WebGL compiled (tools/webgpu-world capture, no three
// chunks, no defines in effect). The quadrature helper is the verified WGSL
// of the WebGPU atmosphere pass (atmosphereQuadratureWGSL).
//
// sceneRayLimit(): the GLSL reads tSceneDepth only when uDepthReady >= 0.5.
// Nothing in src/ ever writes uDepthReady, tSceneDepth, uVolumeSize or
// uCameraFar of this material, so that branch is dead on WebGL and the
// function always returns 1e20. The port keeps the uDepthReady guard and does
// not bind a scene depth texture (the world renderer has no scene-depth input
// for world materials; the GLSL decode also assumes logarithmic depth). If a
// writer ever appears, the port needs that renderer capability first.
//
// Depth: the GLSL is tested against logarithmic depth with a plain projection;
// webglShellDepth() reproduces which pixels that lets through (see there).
import { atmosphereQuadratureWGSL } from '../../post/atmosphere/atmosphere-transport-wgsl.js';

export const ATMOSPHERE_SHELL_LAYOUT = [
  ['density', 'f32'],
  ['uShellScale', 'f32'],
  ['uGroundR', 'f32'],
  ['uTopR', 'f32'],
  ['uTopAltitude', 'f32'],
  ['uRayleighScaleHeight', 'f32'],
  ['uMieScaleHeight', 'f32'],
  ['uOzoneCenter', 'f32'],
  ['uOzoneHalfWidth', 'f32'],
  ['uBetaRayleigh', 'vec3f'],
  ['uMieAsymmetry', 'f32'],
  ['uBetaMieScatter', 'vec3f'],
  ['uDensityScale', 'f32'],
  ['uBetaMieExtinction', 'vec3f'],
  ['uRadianceScale', 'f32'],
  ['uBetaOzone', 'vec3f'],
  ['uDepthReady', 'f32'],
  ['uCameraLocal', 'vec3f'],
  ['uStarIrradiance0', 'f32'],
  ['uStellarDirections0', 'vec3f'],
  ['uStarIrradiance1', 'f32'],
  ['uStellarRadiance0', 'vec3f'],
  ['uEclipseEnabled', 'f32'],
  ['uStellarDirections1', 'vec3f'],
  ['uEclipseRadius', 'f32'],
  ['uStellarRadiance1', 'vec3f'],
  ['uEclipseStarAngle', 'f32'],
  ['uEclipseCenter', 'vec3f'],
  ['uLevelPath', 'f32'],
];

const uniformStruct = `struct AtmosphereShellUniforms {\n${ATMOSPHERE_SHELL_LAYOUT.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

export const atmosphereShellWGSL = /* wgsl */`
${uniformStruct}
@group(2) @binding(0) var<uniform> U: AtmosphereShellUniforms;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vDirection: vec3f,
  @location(1) vViewDirection: vec3f,
}

// WebGL depth of this shell, carried over to the reversed depth buffer. The
// GLSL has no logdepthbuf chunks, so on WebGL (logarithmicDepthBuffer) the
// shell writes the plain window depth f (w - n) / ((f - n) w) while the world
// it is tested against writes log2(1 + w') / log2(1 + f). The shell therefore
// passes only where the scene is farther than w* = (1 + f)^zStd - 1, which is
// a sizable fraction of camera.far from a few metres out: it shows over empty
// sky (the limb) and never over a planet body. Emit the reversed depth of w*
// so the same pixels pass here.
fn webglShellDepth(viewZ: f32, clipW: f32, clipZ: f32) -> f32 {
  let w = -viewZ;
  let n = frame.cameraNear;
  let f = frame.cameraFar;
  if (frame.isOrthographic > 0.5 || w <= n) { return clipZ; }
  let zStd = f * (w - n) / ((f - n) * w);
  let wEq = max(exp2(zStd * log2(1.0 + f)) - 1.0, n);
  let eq = frame.projectionMatrix * vec4f(0.0, 0.0, -wEq, 1.0);
  return clamp(eq.z / eq.w, 0.0, 1.0) * clipW;
}

@vertex fn vs(@location(0) position: vec3f) -> VOut {
  var out: VOut;
  out.vDirection = position * U.uShellScale - U.uCameraLocal;
  let viewPosition = object.modelViewMatrix * vec4f(position, 1.0);
  out.vViewDirection = viewPosition.xyz;
  out.position = frame.projectionMatrix * viewPosition;
  out.position.z = webglShellDepth(viewPosition.z, out.position.w, out.position.z);
  return out;
}

const PI: f32 = 3.141592653589793;
const HALF_PI: f32 = 1.5707963267948966;

${atmosphereQuadratureWGSL}

fn sphereHits(origin: vec3f, r: f32, dir: vec3f) -> vec2f {
  let b = dot(origin, dir);
  let disc = b * b - dot(origin, origin) + r * r;
  if (disc < 0.0) { return vec2f(-1.0); }
  let s = sqrt(disc);
  return vec2f(-b - s, -b + s);
}

// levelAir() of src/atmosphere-physics.js.
fn levelAir(radialCosine: f32) -> f32 {
  return 1.0 + (U.uLevelPath - 1.0) / (1.0 + 25.0 * radialCosine * radialCosine);
}

fn ozoneDensity(altitude: f32) -> f32 {
  return max(0.0, 1.0 - abs(altitude - U.uOzoneCenter) / max(U.uOzoneHalfWidth, 1.0));
}

fn chapmanPositive(x: f32, mu: f32) -> f32 {
  let c = sqrt(HALF_PI * max(x, 1.0));
  return c / (c * max(mu, 0.0) + 1.0);
}

// C1-continuous analytical spherical column depth for an exponential layer.
fn exponentialSunColumn(r: f32, h: f32, mu: f32, H: f32) -> f32 {
  let safeH = max(H, 1.0);
  if (mu >= 0.0) {
    return safeH * exp(-h / safeH) * chapmanPositive(r / safeH, mu);
  }
  let sinTheta = sqrt(max(0.0, 1.0 - mu * mu));
  let rTangent = max(r * sinTheta, U.uGroundR);
  let hTangent = max(0.0, rTangent - U.uGroundR);
  let tangentAirmass = 2.0 * sqrt(HALF_PI * rTangent / safeH);
  let backPart = exp(-max(0.0, h - hTangent) / safeH) * chapmanPositive(r / safeH, -mu);
  return safeH * exp(-hTangent / safeH) * max(0.0, tangentAirmass - backPart);
}

fn eclipseVisibility(samplePosition: vec3f, lightDirection: vec3f) -> f32 {
  if (U.uEclipseEnabled < 0.5) { return 1.0; }
  let toOccluder = U.uEclipseCenter - samplePosition;
  let distanceToOccluder = length(toOccluder);
  if (distanceToOccluder <= U.uEclipseRadius) { return 0.0; }
  let angularRadius = asin(clamp(
    U.uEclipseRadius / distanceToOccluder, 0.0, 0.9999));
  let separation = acos(clamp(dot(normalize(toOccluder),
    normalize(lightDirection)), -1.0, 1.0));
  let penumbra = max(U.uEclipseStarAngle, 0.00002);
  return smoothstep(max(angularRadius - penumbra, 0.0),
    angularRadius + penumbra, separation);
}

fn mediumIntegral(extinction: vec3f, distance: f32) -> vec3f {
  let tau = extinction * distance;
  let small = vec3f(distance) * (vec3f(1.0) - tau * 0.5 + tau * tau / 6.0);
  let exact = (vec3f(1.0) - exp(-tau)) / max(extinction, vec3f(1e-30));
  return select(exact, small, abs(tau) < vec3f(0.001));
}

fn stellarScatter(position: vec3f, viewDirection: vec3f, radial: vec3f,
  radius: f32, altitude: f32, rhoR: f32, rhoM: f32,
  effDensity: f32, lightDirection: vec3f, lightColor: vec3f, energy: f32) -> vec3f {
  if (energy <= 0.00001) { return vec3f(0.0); }
  let lightDir = normalize(lightDirection);
  let sunMu = dot(radial, lightDir);
  let clampedR = max(radius, U.uGroundR);
  let ratio = U.uGroundR / clampedR;
  let horizonMu = -sqrt(max(0.0, 1.0 - ratio * ratio));
  let visibility = smoothstep(horizonMu - 0.018, horizonMu + 0.022, sunMu);

  var direct = vec3f(0.0);
  let eclipse = eclipseVisibility(position, lightDir);
  if (visibility > 0.0) {
    if (eclipse > 0.0) {
      let colR = exponentialSunColumn(clampedR, altitude, sunMu, U.uRayleighScaleHeight) * effDensity;
      let colM = exponentialSunColumn(clampedR, altitude, sunMu, U.uMieScaleHeight) * effDensity;
      let ozoneWeight = ozoneDensity(altitude);
      let colO = U.uOzoneHalfWidth * chapmanPositive(clampedR / max(U.uRayleighScaleHeight, 1.0), max(sunMu, 0.02))
        * mix(0.45, 1.0, ozoneWeight) * effDensity;
      let sunTau = (U.uBetaRayleigh * colR + U.uBetaMieExtinction * colM + U.uBetaOzone * colO) * levelAir(max(sunMu, 0.0));
      let sunTrans = exp(-min(sunTau, vec3f(45.0)));

      let mu = dot(viewDirection, lightDir);
      let rayleighPhase = 3.0 / (16.0 * PI) * (1.0 + mu * mu);
      let g = clamp(U.uMieAsymmetry, -0.95, 0.95);
      let g2 = g * g;
      let miePhase = (1.0 - g2) / (4.0 * PI * pow(max(0.025, 1.0 + g2 - 2.0 * g * mu), 1.5));
      let scatter = U.uBetaRayleigh * rhoR * rayleighPhase + U.uBetaMieScatter * rhoM * miePhase;
      direct = scatter * sunTrans * (visibility * eclipse);
    }
  }

  // Physical isotropic multi-scatter approximation matches the hue and
  // smooth terminator wrap of AtmospherePass's multiple-scattering LUT.
  let wrap = smoothstep(horizonMu - 0.22, horizonMu + 0.35, sunMu);
  let colRef = exponentialSunColumn(clampedR, altitude, max(sunMu, 0.04), U.uRayleighScaleHeight) * effDensity;
  let msTint = exp(-min((U.uBetaRayleigh * 0.42 + U.uBetaOzone * 0.35) * colRef, vec3f(8.0)));
  let indirect = (U.uBetaRayleigh * rhoR + U.uBetaMieScatter * rhoM)
    * (0.045 * wrap * msTint);

  return (direct + indirect * eclipse) * lightColor * (energy * U.uRadianceScale);
}

// See the file header: the depth-limited branch (tSceneDepth, uVolumeSize,
// uCameraFar, gl_FragCoord) is unreachable because uDepthReady is never set.
fn sceneRayLimit() -> f32 {
  if (U.uDepthReady < 0.5) { return 1e20; }
  return 1e20;
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let effDensity = U.uDensityScale * U.density;
  if (effDensity <= 0.0001) { discard; }
  let dir = normalize(in.vDirection);
  let outerR = max(U.uTopR, U.uGroundR + 100.0);
  let outer = sphereHits(U.uCameraLocal, outerR, dir);
  if (outer.y <= 0.0) { discard; }
  let ground = sphereHits(U.uCameraLocal, U.uGroundR, dir);
  let t0 = max(outer.x, 0.0);
  var t1 = outer.y;
  if (ground.x > t0) { t1 = min(t1, ground.x); }
  t1 = min(t1, sceneRayLimit() + 1.5);
  if (t1 <= t0) { discard; }

  const STEPS: i32 = 28;
  let closest = -dot(U.uCameraLocal, dir);
  var previous = t0;
  let invSteps = 1.0 / f32(STEPS);
  var L = vec3f(0.0);
  var T = vec3f(1.0);
  for (var i: i32 = 0; i < STEPS; i++) {
    let next = atmosphereSampleBoundary(t0, t1, closest, f32(i + 1) * invSteps);
    let ds = next - previous;
    let p = U.uCameraLocal + dir * ((previous + next) * 0.5);
    let r = length(p);
    let altitude = clamp(r - U.uGroundR, 0.0, U.uTopAltitude);
    let radial = p / max(r, 1.0);
    let density = effDensity * levelAir(dot(radial, dir));
    let rhoR = exp(-altitude / max(U.uRayleighScaleHeight, 1.0)) * density;
    let rhoM = exp(-altitude / max(U.uMieScaleHeight, 1.0)) * density;
    let extinction = U.uBetaRayleigh * rhoR
      + U.uBetaMieExtinction * rhoM
      + U.uBetaOzone * ozoneDensity(altitude) * density;
    var source = stellarScatter(p, dir, radial, r, altitude, rhoR, rhoM, effDensity,
      U.uStellarDirections0, U.uStellarRadiance0, U.uStarIrradiance0);
    source += stellarScatter(p, dir, radial, r, altitude, rhoR, rhoM, effDensity,
      U.uStellarDirections1, U.uStellarRadiance1, U.uStarIrradiance1);
    L += T * source * mediumIntegral(extinction, ds);
    T *= exp(-extinction * ds);
    previous = next;
  }
  let meanT = dot(T, vec3f(0.2126, 0.7152, 0.0722));
  let alpha = clamp(1.0 - meanT, 0.0, 0.99);
  let peak = max(L.r, max(L.g, L.b));
  if (alpha < 0.0005 && peak < 0.0005) { discard; }
  return vec4f(L, alpha);
}
`;

// three: FrontSide 0, BackSide 1, DoubleSide 2.
const CULL = ['back', 'front', 'none'];

/**
 * Route an "Atmosphere physical shell" material through the WGSL world
 * renderer. planet.js / gas-giant-webgl.js flip material.side between Front
 * and Back when the camera crosses the shell, so the cull mode is read from
 * the material (the renderer keys pipelines by state).
 */
export function portAtmosphereShell(material) {
  material.userData.wgslWorld = {
    code: atmosphereShellWGSL,
    layout: ATMOSPHERE_SHELL_LAYOUT,
    uniforms: material.uniforms,
    attributes: [['position']],
    phase: 'transparent',
    castShadow: false,
    // transparent + premultipliedAlpha + NormalBlending on WebGL:
    // blendFuncSeparate(ONE, ONE_MINUS_SRC_ALPHA, ONE, ONE_MINUS_SRC_ALPHA).
    get state() {
      return { depthTest: material.depthTest, depthWrite: material.depthWrite, cullMode: CULL[material.side], blend: 'premultiplied' };
    },
  };
  return material;
}
