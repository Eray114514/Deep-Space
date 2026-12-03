// Line-for-line WGSL translations of the three star layers in src/star.js
// (ShaderMaterials of the meshes star-photosphere, star-prominences,
// star-corona). Source: the programs WebGL compiled, preprocessed
// (test-results/webgpu-world/programs/star-*.active.*). The three `common`
// chunk is included there but none of its helpers is used; the logarithmic
// depth lines are dropped (reversed depth, see ../wgsl-mesh.js).
//
// Translation notes: GLSL `pow(x, y)` stays `pow` (also for the negative base
// in the photosphere's sunspot belt, see the note there); function
// parameters that GLSL reassigns become `<name>_in` copied into a `var` of
// the GLSL name.

import { STAR_LOOK_LEGACY } from '../../../star-look.js';

const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

/* ---- photosphere */

const PHOTOSPHERE_LAYOUT = [
  ['uTime', 'f32'],
  ['uSeedOff', 'vec3f'],
  ['uSpotStrength', 'f32'],
  ['uSpotDensity', 'f32'],
  ['uGranuleScale', 'f32'],
  ['uGranuleAmp', 'f32'],
  ['uIntensity', 'f32'],
  ['uExtinction', 'f32'],
  ['uCoreColor', 'vec3f'],
  ['uMidColor', 'vec3f'],
  ['uDarkColor', 'vec3f'],
  ['uLimbU', 'vec3f'],
];

export const starPhotosphereWGSL = /* wgsl */`
${struct('PhotosphereUniforms', PHOTOSPHERE_LAYOUT)}
@group(2) @binding(0) var<uniform> U: PhotosphereUniforms;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vLocalDir: vec3f,
  @location(1) vNormalView: vec3f,
  @location(2) vViewPos: vec3f,
}

@vertex fn vs(@location(0) position: vec3f, @location(1) normal: vec3f) -> VOut {
  var out: VOut;
  out.vLocalDir = normalize(position);
  out.vNormalView = normalize(object.normalMatrix * normal);
  let mvPos = object.modelViewMatrix * vec4f(position, 1.0);
  out.vViewPos = -mvPos.xyz;
  out.position = frame.projectionMatrix * mvPos;
  return out;
}

fn starHash33(p_in: vec3f) -> vec3f {
  var p = p_in;
  p = fract(p * vec3f(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}

fn starHash13(p_in: vec3f) -> f32 {
  var p = p_in;
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

fn starNoise(x: vec3f) -> f32 {
  let i = floor(x);
  var f = fract(x);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(
    mix(
      mix(starHash13(i + vec3f(0, 0, 0)), starHash13(i + vec3f(1, 0, 0)), f.x),
      mix(starHash13(i + vec3f(0, 1, 0)), starHash13(i + vec3f(1, 1, 0)), f.x),
      f.y
    ),
    mix(
      mix(starHash13(i + vec3f(0, 0, 1)), starHash13(i + vec3f(1, 0, 1)), f.x),
      mix(starHash13(i + vec3f(0, 1, 1)), starHash13(i + vec3f(1, 1, 1)), f.x),
      f.y
    ),
    f.z
  );
}

// Octaves are rotated against each other so the lattice never shows as
// axis-aligned blocks.
const STAR_OCT = mat3x3f(0.00, 0.80, 0.60, -0.80, 0.36, -0.48, -0.60, -0.48, 0.64);

fn starFbm(p_in: vec3f) -> f32 {
  var p = p_in;
  var v = 0.0;
  var a = 0.5;
  for (var i = 0; i < 4; i++) {
    v += a * starNoise(p);
    p = STAR_OCT * p * 2.03 + vec3f(13.7, -9.2, 5.4);
    a *= 0.5;
  }
  return v / 0.9375;
}

// Animated 3D cellular noise: x = F1, y = F2, z = per-cell hash.
fn starWorley(p: vec3f, t: f32, jitter: f32) -> vec3f {
  let i = floor(p);
  let f = fract(p);
  var d1 = 9.0;
  var d2 = 9.0;
  var id = 0.0;
  for (var z = -1; z <= 1; z++) {
    for (var y = -1; y <= 1; y++) {
      for (var x = -1; x <= 1; x++) {
        let g = vec3f(f32(x), f32(y), f32(z));
        let h = starHash33(i + g);
        let o = 0.5 + jitter * 0.5 * sin(t + 6.2831853 * h);
        let r = g + o - f;
        let d = dot(r, r);
        if (d < d1) { d2 = d1; d1 = d; id = h.z; }
        else if (d < d2) { d2 = d; }
      }
    }
  }
  return vec3f(sqrt(d1), sqrt(d2), id);
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let N = normalize(in.vNormalView);
  let V = normalize(in.vViewPos);
  let mu = clamp(dot(N, V), 0.0, 1.0);

  // Slow rigid rotation; the surface evolves through its own boiling instead
  // of differential shear, which would smear features into latitude stripes
  // over a long session.
  let rot = U.uTime * 0.0035;
  let ca = cos(rot);
  let sa = sin(rot);
  let p = vec3f(in.vLocalDir.x * ca - in.vLocalDir.z * sa, in.vLocalDir.y, in.vLocalDir.x * sa + in.vLocalDir.z * ca);
  let t = U.uTime;
  let so = U.uSeedOff;
  let lat = in.vLocalDir.y;

  // Screen footprint of one pixel on the unit sphere, for detail LOD.
  let px = length(fwidth(in.vLocalDir));

  // Macro plasma flow: large, slowly boiling convection pattern.
  let q = p * 2.1 + so;
  let warp = vec3f(
    starFbm(q + vec3f(0.0, 0.0, t * 0.012)),
    starFbm(q + vec3f(5.2, 1.3, -t * 0.010)),
    starFbm(q + vec3f(-3.1, 7.7, t * 0.011))
  );
  let pw = p + (warp - 0.5) * 0.30;
  let macro_ = starFbm(pw * 3.6 + so * 1.7 + vec3f(t * 0.008, -t * 0.006, t * 0.004));
  // Bright plasma rivers where the warped flow field folds over itself.
  var river = 1.0 - abs(2.0 * starFbm(pw * 5.2 + so * 0.7 + vec3f(-t * 0.007, t * 0.009, 0.0)) - 1.0);
  river = pow(river, 7.0);
  let mLod = 1.0 - smoothstep(0.3, 0.85, px * 16.0);
  var meso = starFbm(pw * 16.0 + so * 2.3 + vec3f(t * 0.03, t * 0.02, -t * 0.025));
  meso = mix(0.5, meso, mLod);

  // Supergranulation network (faculae) and active-region sunspots.
  let sg = starWorley(pw * 7.0 + so, t * 0.045, 0.75);
  let network = 1.0 - smoothstep(0.0, 0.12, sg.y - sg.x);

  // Granulation: a fine "rice grain" texture of soft bright convective
  // cells divided by thin darker lanes. It is a texture, not a pattern.
  let gScale = U.uGranuleScale;
  let gLod = 1.0 - smoothstep(0.3, 0.85, px * gScale);
  var granule = 0.5;
  if (gLod > 0.0) {
    let g = starWorley(pw * gScale + so * 3.1, t * 0.42, 0.9);
    let cell = 0.38 * smoothstep(0.0, 0.40, g.y - g.x) + 0.62 * (1.0 - g.x);
    granule = mix(0.5, cell, gLod);
  }

  var heat = 0.70
    + (macro_ - 0.5) * 1.05
    + river * 0.26
    + (meso - 0.5) * 0.30
    + (granule - 0.5) * 0.30 * U.uGranuleAmp;

  // Faculae: the network brightens toward the limb, where it is seen edge-on.
  let limbView = 1.0 - mu;
  heat += network * 0.22 * pow(limbView, 1.5);

  // Sunspots live only in a few supergranule cells inside the active belts.
  // GLSL issue kept as is: pow() of a negative base (|lat| < 0.30) is
  // undefined; it only feeds spotSel, which then fails the > 0 test either way.
  let belt = exp(-pow((abs(lat) - 0.30) / 0.17, 2.0));
  let spotSel = step(1.0 - U.uSpotDensity, sg.z) * belt * U.uSpotStrength;
  if (spotSel > 0.0) {
    let spotR = 0.17 + 0.10 * fract(sg.z * 13.7);
    let fil = starNoise(pw * gScale * 1.4 + so);
    let pen = 1.0 - smoothstep(spotR * (0.80 + 0.12 * fil), spotR * 1.05, sg.x);
    let umbra = 1.0 - smoothstep(spotR * 0.34, spotR * 0.50, sg.x);
    let plage = (1.0 - smoothstep(spotR * 1.05, spotR * 2.0, sg.x)) * (1.0 - pen);
    heat += plage * spotSel * 0.12 * (0.4 + limbView);
    heat = mix(heat, 0.40 + 0.08 * fil, pen * spotSel);
    heat = mix(heat, 0.10, umbra * spotSel);
  }
  heat = max(heat, 0.0);

  // Temperature ramp: ember lanes -> golden plasma -> white-hot crests.
  var col = mix(U.uDarkColor, U.uMidColor, smoothstep(0.18, 0.74, heat));
  col = mix(col, U.uCoreColor, smoothstep(0.78, 1.20, heat));
  col *= 0.22 + 0.95 * heat;

  // Chromatic limb darkening: blue drops fastest, so the edge deepens to a
  // warm ember while the centre stays the brightest part of the disc.
  let limb = 1.0 - U.uLimbU * (1.0 - sqrt(mu));
  // A blazing core: the centre of the disc runs hotter and brighter so the
  // star reads as a light source, not a lit orange ball.
  let core = mu * mu * mu;
  col = mix(col, U.uCoreColor * (0.35 + 0.95 * heat), core * 0.45);
  col *= limb * (0.62 + 1.25 * core) * U.uIntensity;

  // The filmic tone curve bleaches bright plasma toward peach; pre-saturate
  // so the disc lands on gold and ember instead of pastel.
  let lum = dot(col, vec3f(0.2126, 0.7152, 0.0722));
  col = max(mix(vec3f(lum), col, 1.45), vec3f(0.0));

  // Planetary atmosphere sunset extinction.
  let extinctTint = vec3f(1.35, 0.42, 0.12);
  col = mix(col, extinctTint * lum * (1.0 - 0.55 * U.uExtinction), U.uExtinction * 0.82);

  return vec4f(col, 1.0);
}
`;

/* ---- prominences */

const PROMINENCE_LAYOUT = [
  ['uTime', 'f32'],
  ['uOpacity', 'f32'],
  ['uExtinction', 'f32'],
  ['uRimColor', 'vec3f'],
  ['uCoreColor', 'vec3f'],
];

export const starProminencesWGSL = /* wgsl */`
${struct('ProminenceUniforms', PROMINENCE_LAYOUT)}
@group(2) @binding(0) var<uniform> U: ProminenceUniforms;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vUv: vec2f,
  @location(1) vPhase: f32,
}

@vertex fn vs(@location(0) position: vec3f, @location(1) uv: vec2f, @location(2) aArcPhase: f32) -> VOut {
  var out: VOut;
  out.vUv = uv;
  out.vPhase = aArcPhase;
  out.position = frame.projectionMatrix * object.modelViewMatrix * vec4f(position, 1.0);
  return out;
}

fn pHash(p: vec2f) -> f32 {
  var p3 = fract(vec3f(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
fn pNoise(p: vec2f) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(pHash(i), pHash(i + vec2f(1.0, 0.0)), f.x),
    mix(pHash(i + vec2f(0.0, 1.0)), pHash(i + vec2f(1.0, 1.0)), f.x),
    f.y
  );
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let vUv = in.vUv;
  let vPhase = in.vPhase;
  // vUv.x = along arch [0..1], vUv.y = across ribbon width [0..1]
  let across = 1.0 - abs(vUv.y * 2.0 - 1.0);
  let endFade = smoothstep(0.0, 0.16, vUv.x) * smoothstep(1.0, 0.84, vUv.x);

  // Twisted magnetic strands flowing along the arch.
  let flow1 = pNoise(vec2f(vUv.x * 13.0 - U.uTime * 0.22 + vPhase, vUv.y * 5.0 + vUv.x * 3.0));
  let flow2 = pNoise(vec2f(vUv.x * 29.0 + U.uTime * 0.15 + vPhase * 1.9, vUv.y * 9.0 - vUv.x * 5.0));
  let strands = smoothstep(0.30, 0.85, flow1 * 0.6 + flow2 * 0.4);
  let wispy = pNoise(vec2f(vUv.x * 6.0 + vPhase, U.uTime * 0.05));
  let widthFade = pow(clamp(across, 0.0, 1.0), mix(1.2, 2.6, wispy));

  // Dense, bright footpoints; a fainter, frayed crest.
  let footBoost = 0.55 + 0.65 * pow(abs(vUv.x * 2.0 - 1.0), 1.6);
  let intensity = widthFade * endFade * (0.22 + 0.78 * strands) * footBoost;

  var col = mix(U.uRimColor, U.uCoreColor, pow(widthFade, 3.0) * 0.55 * strands);
  col = mix(col, vec3f(1.0, 0.38, 0.12), U.uExtinction * 0.75);
  let fade = U.uOpacity * (1.0 - 0.78 * U.uExtinction);
  return vec4f(col * intensity * 1.7 * fade, 1.0);
}
`;

/* ---- corona */

const CORONA_LAYOUT = [
  ['uTime', 'f32'],
  ['uSeed', 'f32'],
  ['uRadius', 'f32'],
  ['uExtent', 'f32'],
  ['uOpacity', 'f32'],
  ['uEclipse', 'f32'],
  ['uExtinction', 'f32'],
  ['uCloseFactor', 'f32'],
  ['uGain', 'f32'],
  ['uFar', 'f32'],
  ['uCoronaColor', 'vec3f'],
  ['uChromoColor', 'vec3f'],
  ['uFlareColor', 'vec3f'],
];

export const starCoronaWGSL = /* wgsl */`
${struct('CoronaUniforms', CORONA_LAYOUT)}
@group(2) @binding(0) var<uniform> U: CoronaUniforms;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPos: vec3f,
  @location(1) vCenterView: vec3f,
}

@vertex fn vs(@location(0) position: vec3f) -> VOut {
  var out: VOut;
  let mvPos = object.modelViewMatrix * vec4f(position, 1.0);
  out.vViewPos = mvPos.xyz;
  out.vCenterView = (object.modelViewMatrix * vec4f(0.0, 0.0, 0.0, 1.0)).xyz;
  out.position = frame.projectionMatrix * mvPos;
  return out;
}

fn cHash(p: vec2f) -> f32 {
  var p3 = fract(vec3f(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
fn cNoise(p: vec2f) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(cHash(i), cHash(i + vec2f(1.0, 0.0)), f.x),
    mix(cHash(i + vec2f(0.0, 1.0)), cHash(i + vec2f(1.0, 1.0)), f.x),
    f.y
  );
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let vCenterView = in.vCenterView;
  // Impact parameter of this view ray against the star centre, in radii.
  let dir = normalize(in.vViewPos);
  let along = dot(vCenterView, dir);
  if (along <= 0.0) { discard; }
  let offset = dir * along - vCenterView;
  let b = max(length(offset) / U.uRadius, 1.0);
  let h = b - 1.0;

  // Analytic line-of-sight corona: a thin chromospheric skin hugging the
  // limb, a bright K-corona that falls steeply, and a faint wide F-corona.
  let closeCalm = 1.0 - 0.55 * U.uCloseFactor;
  let chromo = exp(-h * 38.0);
  let inner = pow(b, -9.0);
  let mid = pow(b, -4.0);
  let outer = pow(b, -2.0);

  // Long soft streamers: periodic in angle, slowly stretched outward.
  let o2 = offset.xy / max(length(offset.xy), 1e-6);
  let lb = log(b);
  let s1 = cNoise(o2 * 3.2 + vec2f(U.uSeed * 1.3, lb * 0.9 - U.uTime * 0.006));
  let s2 = cNoise(o2 * 7.5 + vec2f(-U.uSeed * 0.7, lb * 1.6 - U.uTime * 0.011));
  let streamers = 0.55 + 0.9 * pow(clamp(s1 * 0.65 + s2 * 0.35, 0.0, 1.0), 1.7);

  let edge = 1.0 - smoothstep(U.uExtent * 0.45, U.uExtent, b);
  var corona = (inner * 0.70 + mid * 0.06 * streamers * closeCalm + outer * 0.006 * closeCalm) * edge;
  // Far away the disc is a few pixels: a lens glare keeps it radiant.
  corona += U.uFar * (0.30 * pow(b, -3.0) * (0.8 + 0.4 * streamers) + 0.02 * outer) * edge;

  // Restrained anamorphic streak (screen-horizontal), quiet when close.
  let s = offset.xy / U.uRadius;
  let streakY = exp(-abs(s.y) * 9.0);
  let streakX = exp(-abs(s.x) * 0.55) * (1.0 - smoothstep(U.uExtent * 0.5, U.uExtent, abs(s.x)));
  let anamorphic = streakY * streakX * 0.035 * (1.0 + 2.0 * U.uFar) * (1.0 - 0.85 * U.uCloseFactor) * smoothstep(1.0, 1.6, b);

  let cCol = mix(U.uCoronaColor, vec3f(1.0, 0.45, 0.18), U.uExtinction * 0.8);
  let hCol = mix(U.uChromoColor, vec3f(1.0, 0.35, 0.10), U.uExtinction * 0.8);
  let fCol = mix(U.uFlareColor, vec3f(1.0, 0.52, 0.24), U.uExtinction * 0.8);

  let vis = U.uOpacity * clamp(U.uEclipse, 0.0, 1.0) * (1.0 - 0.72 * U.uExtinction);
  var outCol = (cCol * corona + hCol * chromo * 0.35 + fCol * anamorphic) * U.uGain * vis;
  let oLum = dot(outCol, vec3f(0.2126, 0.7152, 0.0722));
  outCol = max(mix(vec3f(oLum), outCol, 1.3), vec3f(0.0));
  return vec4f(outCol, 1.0);
}
`;

/* ---- light-source look (default on WebGPU, src/star-look.js) */
//
// The photosphere emits uRadiance (scene radiance units, tens of times a
// sunlit surface), so at a distance the disc tone-maps to a near-white core
// with a faint spectral tint and a subtle limb gradient; the halo is the
// post chain's glare response to that radiance. The textured surface, the
// corona and the prominences are blended in only within a few stellar radii,
// where the eye adaptation has brought the exposure down to show them.
// Near-field layers are scaled by uRadiance / LEGACY_DISC_LUMA so the close
// look at the adapted exposure matches the legacy look at exposure one.

const LIGHT_PHOTOSPHERE_LAYOUT = [
  ...PHOTOSPHERE_LAYOUT,
  ['uRadiance', 'f32'],
  ['uRadius', 'f32'],
  ['uFarTint', 'vec3f'],
];

// Mean luminance of the legacy disc at exposure one (measured through the
// glare meter at 1.7 radii): converts the legacy palette into radiance
// relative to the far disc.
const LEGACY_DISC_LUMA = '0.55';
// Distance band, in stellar radii from the centre, over which the near-field
// detail (surface texture, corona, prominences) fades out.
const NEAR_BAND = 'vec2f(2.6, 8.0)';
// The corona hugs the disc: against a white, adapted photosphere the legacy
// strength reads as a separate glowing ring, so it stays a faint skin that
// only develops in the last few radii.
const CORONA_BAND = 'vec2f(1.4, 3.6)';
const CORONA_SCALE = '0.4';
// Radiance left at full sunset extinction (uExtinction = 1).
const SUNSET_RADIANCE = '0.3';

const fragmentStart = (code) => code.indexOf('@fragment fn fs(in: VOut)');
const legacyFragment = (code, name, type, from, to) => {
  const body = code.slice(fragmentStart(code))
    .replace('@fragment fn fs(in: VOut) -> @location(0) vec4f {', `fn ${name}(in: VOut) -> ${type} {`);
  if (!body.includes(from)) throw new Error(`star-wgsl: legacy ${name} return not found`);
  return body.replace(from, to);
};

const photosphereHelpers = starPhotosphereWGSL.slice(
  starPhotosphereWGSL.indexOf('fn starHash33'), fragmentStart(starPhotosphereWGSL));

export const starLightPhotosphereWGSL = /* wgsl */`
${struct('PhotosphereUniforms', LIGHT_PHOTOSPHERE_LAYOUT)}
@group(2) @binding(0) var<uniform> U: PhotosphereUniforms;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vLocalDir: vec3f,
  @location(1) vNormalView: vec3f,
  @location(2) vViewPos: vec3f,
  @location(3) vCenterView: vec3f,
}

@vertex fn vs(@location(0) position: vec3f, @location(1) normal: vec3f) -> VOut {
  var out: VOut;
  out.vLocalDir = normalize(position);
  out.vNormalView = normalize(object.normalMatrix * normal);
  let mvPos = object.modelViewMatrix * vec4f(position, 1.0);
  out.vViewPos = -mvPos.xyz;
  out.vCenterView = (object.modelViewMatrix * vec4f(0.0, 0.0, 0.0, 1.0)).xyz;
  out.position = frame.projectionMatrix * mvPos;
  return out;
}

${photosphereHelpers}
${legacyFragment(starPhotosphereWGSL, 'legacySurface', 'vec3f', 'return vec4f(col, 1.0);', 'return col;')}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let N = normalize(in.vNormalView);
  let V = normalize(in.vViewPos);
  let mu = clamp(dot(N, V), 0.0, 1.0);
  let band = ${NEAR_BAND};
  let detail = 1.0 - smoothstep(band.x, band.y, length(in.vCenterView) / U.uRadius);

  // Far: a smooth disc with gentle chromatic limb darkening, no texture.
  var col = U.uFarTint * (1.0 - 0.72 * U.uLimbU * (1.0 - sqrt(mu)));
  let lum = dot(col, vec3f(0.2126, 0.7152, 0.0722));
  col = mix(col, vec3f(1.35, 0.42, 0.12) * lum, U.uExtinction * 0.9);

  // Near: the legacy surface relative to its mean luminance. Evaluated in
  // uniform control flow (it takes fwidth for its detail LOD).
  let surface = legacySurface(in) * (1.0 / ${LEGACY_DISC_LUMA});
  col = mix(col, surface, detail);
  // A low sun seen through a long air path loses most of its radiance, not
  // only its blue: it drops out of the glare and reads as an ember-orange
  // disc instead of a white lamp pasted over the sunset clouds.
  let airDim = mix(1.0, ${SUNSET_RADIANCE}, U.uExtinction);
  return vec4f(max(col, vec3f(0.0)) * (U.uRadiance * airDim), 1.0);
}
`;

const LIGHT_PROMINENCE_LAYOUT = [
  ...PROMINENCE_LAYOUT,
  ['uRadiance', 'f32'],
  ['uRadius', 'f32'],
];

const prominenceHelpers = starProminencesWGSL.slice(
  starProminencesWGSL.indexOf('fn pHash'), fragmentStart(starProminencesWGSL));

export const starLightProminencesWGSL = /* wgsl */`
${struct('ProminenceUniforms', LIGHT_PROMINENCE_LAYOUT)}
@group(2) @binding(0) var<uniform> U: ProminenceUniforms;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vUv: vec2f,
  @location(1) vPhase: f32,
  @location(2) vCenterView: vec3f,
}

@vertex fn vs(@location(0) position: vec3f, @location(1) uv: vec2f, @location(2) aArcPhase: f32) -> VOut {
  var out: VOut;
  out.vUv = uv;
  out.vPhase = aArcPhase;
  out.vCenterView = (object.modelViewMatrix * vec4f(0.0, 0.0, 0.0, 1.0)).xyz;
  out.position = frame.projectionMatrix * object.modelViewMatrix * vec4f(position, 1.0);
  return out;
}

${prominenceHelpers}
${legacyFragment(starProminencesWGSL, 'legacyProminence', 'vec3f',
    'return vec4f(col * intensity * 1.7 * fade, 1.0);', 'return col * intensity * 1.7 * fade;')}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let band = ${NEAR_BAND};
  let near = 1.0 - smoothstep(band.x, band.y, length(in.vCenterView) / U.uRadius);
  if (near <= 0.0) { discard; }
  return vec4f(legacyProminence(in) * near * U.uRadiance * (1.0 / ${LEGACY_DISC_LUMA}), 1.0);
}
`;

const LIGHT_CORONA_LAYOUT = [
  ...CORONA_LAYOUT,
  ['uRadiance', 'f32'],
];

const coronaHelpers = starCoronaWGSL.slice(starCoronaWGSL.indexOf('fn cHash'), fragmentStart(starCoronaWGSL));

export const starLightCoronaWGSL = /* wgsl */`
${struct('CoronaUniforms', LIGHT_CORONA_LAYOUT)}
@group(2) @binding(0) var<uniform> U: CoronaUniforms;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPos: vec3f,
  @location(1) vCenterView: vec3f,
}

@vertex fn vs(@location(0) position: vec3f) -> VOut {
  var out: VOut;
  let mvPos = object.modelViewMatrix * vec4f(position, 1.0);
  out.vViewPos = mvPos.xyz;
  out.vCenterView = (object.modelViewMatrix * vec4f(0.0, 0.0, 0.0, 1.0)).xyz;
  out.position = frame.projectionMatrix * mvPos;
  return out;
}

${coronaHelpers}

// The legacy near-field corona only: no far-field lens glare and no
// anamorphic streak (the glare pass derives the halo from the disc).
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let vCenterView = in.vCenterView;
  let band = ${CORONA_BAND};
  let near = 1.0 - smoothstep(band.x, band.y, length(vCenterView) / U.uRadius);
  let dir = normalize(in.vViewPos);
  let along = dot(vCenterView, dir);
  if (along <= 0.0 || near <= 0.0) { discard; }
  let offset = dir * along - vCenterView;
  let b = max(length(offset) / U.uRadius, 1.0);
  let h = b - 1.0;

  let closeCalm = 1.0 - 0.55 * U.uCloseFactor;
  let chromo = exp(-h * 38.0);
  let inner = pow(b, -9.0);
  let mid = pow(b, -4.0);
  let outer = pow(b, -2.0);

  let o2 = offset.xy / max(length(offset.xy), 1e-6);
  let lb = log(b);
  let s1 = cNoise(o2 * 3.2 + vec2f(U.uSeed * 1.3, lb * 0.9 - U.uTime * 0.006));
  let s2 = cNoise(o2 * 7.5 + vec2f(-U.uSeed * 0.7, lb * 1.6 - U.uTime * 0.011));
  let streamers = 0.55 + 0.9 * pow(clamp(s1 * 0.65 + s2 * 0.35, 0.0, 1.0), 1.7);

  let edge = 1.0 - smoothstep(U.uExtent * 0.45, U.uExtent, b);
  let corona = (inner * 0.70 + mid * 0.06 * streamers * closeCalm + outer * 0.006 * closeCalm) * edge;

  let cCol = mix(U.uCoronaColor, vec3f(1.0, 0.45, 0.18), U.uExtinction * 0.8);
  let hCol = mix(U.uChromoColor, vec3f(1.0, 0.35, 0.10), U.uExtinction * 0.8);
  let vis = U.uOpacity * clamp(U.uEclipse, 0.0, 1.0) * (1.0 - 0.72 * U.uExtinction);
  var outCol = (cCol * corona + hCol * chromo * 0.35) * U.uGain * vis;
  let oLum = dot(outCol, vec3f(0.2126, 0.7152, 0.0722));
  outCol = max(mix(vec3f(oLum), outCol, 1.3), vec3f(0.0));
  return vec4f(outCol * (near * near * ${CORONA_SCALE}) * U.uRadiance * (1.0 / ${LEGACY_DISC_LUMA}), 1.0);
}
`;

// three's AdditiveBlending without premultiplied alpha (WebGLState):
// blendFuncSeparate(SRC_ALPHA, ONE, ONE, ONE).
const ADDITIVE = {
  color: { srcFactor: 'src-alpha', dstFactor: 'one', operation: 'add' },
  alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
};

/** Photosphere: opaque FrontSide sphere that writes depth. */
export function portStarPhotosphere(material) {
  material.userData.wgslWorld = {
    code: STAR_LOOK_LEGACY ? starPhotosphereWGSL : starLightPhotosphereWGSL,
    layout: STAR_LOOK_LEGACY ? PHOTOSPHERE_LAYOUT : LIGHT_PHOTOSPHERE_LAYOUT,
    uniforms: material.uniforms,
    attributes: [['position'], ['normal']],
    phase: 'opaque',
    state: { depthTest: true, depthWrite: true, cullMode: 'back', blend: 'none' },
    castShadow: false,
  };
}

/** Prominences: DoubleSide additive ribbons, depth-tested, no depth write. */
export function portStarProminences(material) {
  material.userData.wgslWorld = {
    code: STAR_LOOK_LEGACY ? starProminencesWGSL : starLightProminencesWGSL,
    layout: STAR_LOOK_LEGACY ? PROMINENCE_LAYOUT : LIGHT_PROMINENCE_LAYOUT,
    uniforms: material.uniforms,
    attributes: [['position'], ['uv'], ['aArcPhase']],
    phase: 'transparent',
    state: { depthTest: true, depthWrite: false, cullMode: 'none', blend: ADDITIVE },
    castShadow: false,
  };
}

/** Corona: BackSide additive sphere, depth-tested, no depth write. */
export function portStarCorona(material) {
  material.userData.wgslWorld = {
    code: STAR_LOOK_LEGACY ? starCoronaWGSL : starLightCoronaWGSL,
    layout: STAR_LOOK_LEGACY ? CORONA_LAYOUT : LIGHT_CORONA_LAYOUT,
    uniforms: material.uniforms,
    attributes: [['position']],
    phase: 'transparent',
    state: { depthTest: true, depthWrite: false, cullMode: 'front', blend: ADDITIVE },
    castShadow: false,
  };
}
