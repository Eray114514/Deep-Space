// Surface library for the Blender-authored HALCYON VII (assets/halcyon/halcyon.glb).
//
// The model carries its design in geometry, not in a tiled texture: panel
// seams are real grooves, panels are flood-filled regions, and every vertex
// has a paint attribute — R is a per-panel random value, G marks groove faces.
// Base colour, metalness and roughness come from the file (authored in
// tools/blender/halcyon/mats.py); what lives here is how one panel differs
// from the next and how the finish has weathered, evaluated procedurally in
// object space (metres).  Nothing tiles and nothing depends on texel density,
// so it holds from formation distance to arm's length.
import * as THREE from 'three';

/* tint: panel-to-panel albedo spread.  rough: panel-to-panel gloss spread.
   grime: streaking and blotch depth.  noise: sub-panel gloss breakup.
   tile: thermal-tile grid pitch in metres (0 = none).
   relief: the micro-surface a hand would feel (see RELIEF).
   wear: how readily the finish chips on proud edges (paint attribute A is
   baked convexity); bare / bareMetal: what shows through when it does. */
const PRIMER = [0.30, 0.31, 0.32], ALLOY = [0.42, 0.43, 0.45];
const FINISH = {
  hull:        { tint: 0.14, rough: 0.16, grime: 0.22, noise: 0.10, coat: 0.55, relief: 'peel', wear: 0.32, bare: PRIMER, bareMetal: 0, panels: 0.95 },
  hullGrey:    { tint: 0.14, rough: 0.14, grime: 0.20, noise: 0.10, coat: 0.45, relief: 'peel', wear: 0.7, bare: ALLOY, bareMetal: 0.8, panels: 0.90 },
  hullDark:    { tint: 0.30, rough: 0.16, grime: 0.14, noise: 0.08, tile: 0.16, wear: 0.5, bare: [0.15, 0.15, 0.16], bareMetal: 0 },
  accent:      { tint: 0.10, rough: 0.12, grime: 0.26, noise: 0.10, coat: 0.55, relief: 'peel', wear: 0.8, bare: PRIMER, bareMetal: 0, panels: 0.85 },
  trim:        { tint: 0.10, rough: 0.10, grime: 0.10, noise: 0.08, relief: 'peel', wear: 0.7, bare: ALLOY, bareMetal: 0.8 },
  trimTwoSided: { tint: 0.0, rough: 0.0, grime: 0.0, noise: 0.06, side: THREE.DoubleSide },
  decal:       { tint: 0.0, rough: 0.0, grime: 0.20, noise: 0.08, offset: true, side: THREE.DoubleSide },
  decalLight:  { tint: 0.0, rough: 0.0, grime: 0.30, noise: 0.08, offset: true, side: THREE.DoubleSide },
  cap:         { tint: 0.0, rough: 0.0, grime: 0.15, noise: 0.10 },
  metal:       { tint: 0.10, rough: 0.14, grime: 0.14, noise: 0.14, relief: 'brushed', wear: 0.3, bare: [0.6, 0.6, 0.62], bareMetal: 1, panels: 0.65 },
  metalDark:   { tint: 0.14, rough: 0.14, grime: 0.16, noise: 0.14, relief: 'brushed', wear: 0.9, bare: [0.5, 0.5, 0.52], bareMetal: 1, panels: 0.55 },
  heat:        { tint: 0.30, rough: 0.16, grime: 0.24, noise: 0.16, relief: 'brushed', wear: 0.4, bare: [0.5, 0.45, 0.4], bareMetal: 1, temper: 0.12, panels: 0.45 },
  chrome:      { tint: 0.0, rough: 0.0, grime: 0.04, noise: 0.04 },
  rubber:      { tint: 0.0, rough: 0.0, grime: 0.08, noise: 0.06, relief: 'ribs' },
  // interior
  panelWhite:  { tint: 0.10, rough: 0.10, grime: 0.10, noise: 0.08, relief: 'quilt', wear: 0.35, bare: PRIMER, bareMetal: 0 },
  panelGrey:   { tint: 0.12, rough: 0.10, grime: 0.10, noise: 0.08, relief: 'peel', wear: 0.8, bare: ALLOY, bareMetal: 0.8 },
  panelDark:   { tint: 0.14, rough: 0.10, grime: 0.06, noise: 0.08, relief: 'peel', wear: 0.9, bare: ALLOY, bareMetal: 0.8 },
  deck:        { tint: 0.14, rough: 0.16, grime: 0.26, noise: 0.18, relief: 'studs', wear: 0.9, bare: [0.55, 0.55, 0.57], bareMetal: 1 },
  deckMat:     { tint: 0.06, rough: 0.04, grime: 0.14, noise: 0.08, relief: 'ribs' },
  fabric:      { tint: 0.0, rough: 0.0, grime: 0.0, noise: 0.05, relief: 'weave' },
  fabricOrange: { tint: 0.0, rough: 0.0, grime: 0.08, noise: 0.06, relief: 'weave' },
  cushion:     { tint: 0.0, rough: 0.0, grime: 0.06, noise: 0.08, relief: 'leather' },
  paintYellow: { tint: 0.0, rough: 0.0, grime: 0.28, noise: 0.10, wear: 0.3, bare: ALLOY, bareMetal: 0.8 },
  crateGrey:   { tint: 0.30, rough: 0.14, grime: 0.24, noise: 0.14, relief: 'peel', wear: 1.0, bare: ALLOY, bareMetal: 0.9 },
  crateOrange: { tint: 0.24, rough: 0.14, grime: 0.24, noise: 0.14, relief: 'peel', wear: 1.0, bare: ALLOY, bareMetal: 0.9 },
};

/* Micro-relief as a height field in metres over p (the surface's own plane,
   metres) or P (object space).  `span` is the feature size: the bump fades
   out before it drops under a pixel. */
const RELIEF = {
  peel:    { span: 0.004, glsl: 'shipNoise(P * 420.0) * 0.00005' },
  weave:   { span: 0.003, glsl: 'sin(p.x * 2094.0) * sin(p.y * 2094.0) * 0.00022' },
  leather: { span: 0.008, glsl: '(shipNoise(P * 240.0) + 0.5 * shipNoise(P * 610.0)) * 0.00045' },
  brushed: { span: 0.004, glsl: 'shipNoise(vec3(p.x * 30.0, p.y * 620.0, 1.7)) * 0.00010' },
  ribs:    { span: 0.012, glsl: '(0.5 + 0.5 * sin(p.x * 523.6)) * 0.0007' },
  studs:   { span: 0.05, glsl: 'shipStuds(p)' },
  quilt:   { span: 0.26, glsl: 'shipQuilt(p)' },
};
FINISH['ceramic-print'] = FINISH.hull;
FINISH.bellInner = { tint: 0, rough: 0, grime: 0.1, noise: 0.12, relief: 'brushed', glow: true };
FINISH.foliage = { tint: 0.15, rough: 0.08, grime: 0, noise: 0.05, side: THREE.DoubleSide };
FINISH.linen = { tint: 0.05, rough: 0.04, grime: 0.06, noise: 0.08, relief: 'weave' };
FINISH['core-basalt'] = { tint: 0, rough: 0.1, grime: 0, noise: 0.21, core: true, relief: 'leather' };
FINISH['equipment-enamel'] = { tint: 0.06, rough: 0.07, grime: 0.035, noise: 0.07, relief: 'peel' };
FINISH['Bamboo composite'] = { tint: 0.06, rough: 0.12, grime: 0.02, noise: 0.10, laminate: true };
const DEFAULT_FINISH = { tint: 0.1, rough: 0.1, grime: 0.1, noise: 0.08 };

/* display intensities: the file's values are tuned as Cycles light sources */
const EMISSIVE = {
  lampWarm: 1.26, lampCool: 1.24, lampAmber: 2.6, lampCyan: 1.5, lampStrip: 2.2,
  lampWhite: 4.0, lampRed: 5.0, lampGreen: 5.0, strobe: 0.05,
  btnGreen: 1.8, btnAmber: 1.8, btnWhite: 1.8, engineCore: 3.2, screen: 1.0,
};

/* Sky / ground light shared by every ship surface.  The game's planet-scale
   lights cannot reach the underside of a parked hull, and deep space has no
   fill at all; this is the hemisphere the hull actually sits in — sky above,
   ground bounce or planetshine below — set once per frame by Ship. */
export const shipEngine = { uShipEnginePower: { value: 0.1 }, uShipTime: { value: 0 } };

export const shipAmbient = {
  uShipHemiUp: { value: new THREE.Vector3(0, 1, 0) },
  uShipHemiSky: { value: new THREE.Color(0.02, 0.025, 0.035) },
  uShipHemiGround: { value: new THREE.Color(0.01, 0.01, 0.012) },
};

const NOISE = /* glsl */ `
float shipHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float shipNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(shipHash(i), shipHash(i + vec3(1, 0, 0)), f.x),
                 mix(shipHash(i + vec3(0, 1, 0)), shipHash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(shipHash(i + vec3(0, 0, 1)), shipHash(i + vec3(1, 0, 1)), f.x),
                 mix(shipHash(i + vec3(0, 1, 1)), shipHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
`;

const glsl = (value) => Number(value).toFixed(4);

const RELIEF_LIB = /* glsl */ `
float shipStuds(vec2 p) {
  vec2 q = p / 0.05;
  q.x += step(1.0, mod(q.y, 2.0)) * 0.5;
  vec2 g = fract(q) - 0.5;
  float d = abs(g.x) * 1.1 + abs(g.y) * 2.4;
  return (1.0 - smoothstep(0.28, 0.42, d)) * 0.0011;
}
float shipQuilt(vec2 p) {
  vec2 g = fract(p / 0.26) - 0.5;
  float pillow = (1.0 - 4.0 * g.x * g.x) * (1.0 - 4.0 * g.y * g.y);
  float stitch = smoothstep(0.0, 0.03, 0.5 - max(abs(g.x), abs(g.y)));
  return pillow * 0.0026 * stitch - (1.0 - stitch) * 0.0007;
}
/* bump from a height field, by screen-space derivatives (no tangents needed) */
vec3 shipBump(vec3 pos, vec3 n, float h) {
  vec3 sx = dFdx(pos), sy = dFdy(pos);
  vec3 r1 = cross(sy, n), r2 = cross(n, sx);
  float det = dot(sx, r1);
  vec3 grad = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
  return normalize(abs(det) * n - grad);
}
/* Object-space staggered aerospace fuselage skin plates, sub-panels & flush micro-rivets.
   All height outputs are C0/C1 continuous across cell edges so dFdx/dFdy bumps never spike. */
void shipHullPanels(vec3 P, vec3 N, float footprint, out float seam, out float rivet, out float tone, out float bumpH) {
  vec3 an = abs(N);
  vec2 p = an.y > max(an.x, an.z) ? vec2(P.x, P.z)
         : (an.x > an.z ? vec2(P.y, P.z) : vec2(P.x, P.y));
  vec2 pitch = vec2(0.84, 1.54);
  float colId = floor(p.x / pitch.x);
  float stagger = fract(sin(colId * 127.1 + 311.7) * 43758.5453) * 0.62;
  vec2 cellPos = vec2(p.x / pitch.x, p.y / pitch.y + stagger);
  vec2 cellId = floor(cellPos);
  vec2 f = fract(cellPos);
  float h0 = shipHash(vec3(cellId, 1.37));
  float split = step(0.42, h0);
  float subY = mix(pitch.y, pitch.y * 0.5, split);
  float fy = mix(f.y, fract(f.y * 2.0), split);
  vec2 finalId = cellId + vec2(0.0, split * step(0.5, f.y) * 0.5);
  float h1 = shipHash(vec3(finalId, 5.91));
  float dx = min(f.x, 1.0 - f.x) * pitch.x;
  float dy = min(fy, 1.0 - fy) * subY;
  float dSeam = min(dx, dy);
  float fade = 1.0 - smoothstep(0.075, 0.28, footprint);
  float cov = min(1.0, 0.014 / max(footprint, 0.0025));
  seam = (1.0 - smoothstep(0.0025, 0.0075 + footprint * 0.60, dSeam)) * fade * cov;
  float bevelGroove = (1.0 - smoothstep(0.002, 0.018 + footprint * 0.50, dSeam)) * fade;
  /* Countersunk micro-rivet lines inset 3.6 cm from seams, spaced 18 cm, strictly faded before aliasing */
  float rivetFade = 1.0 - smoothstep(0.006, 0.022, footprint);
  float rPitch = 0.18;
  vec2 rCellX = vec2(dx - 0.036, (fract(p.y / rPitch) - 0.5) * rPitch);
  vec2 rCellY = vec2((fract(p.x / rPitch) - 0.5) * rPitch, dy - 0.036);
  float dRivet = min(length(rCellX), length(rCellY));
  rivet = (1.0 - smoothstep(0.004, 0.0095, dRivet)) * smoothstep(0.012, 0.024, dSeam) * rivetFade;
  tone = (h1 - 0.5) * fade;
  bumpH = -bevelGroove * 0.0018 - rivet * 0.00055;
}
`;

function install(material, spec, name) {
  const tile = spec.tile ? 2 / spec.tile : 0;   // uv is metres / 2
  const panels = !spec.interior && spec.panels ? spec.panels : 0;
  const relief = RELIEF[spec.relief];
  const wear = (spec.wear || 0) * (spec.interior ? 0.10 : 0.52);
  const bare = spec.bare || [0.4, 0.4, 0.42];
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shipAmbient, shipEngine);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec4 aPaint;
varying vec3 vShipPaint;
varying vec3 vShipPos;
varying vec3 vShipNrm;
varying float vShipWear;
varying vec2 vShipUv;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
  vShipPaint = aPaint.rgb;
  vShipWear = aPaint.a;
  vShipNrm = normal;
  vShipPos = position;
  vShipUv = uv;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vShipPaint;
varying vec3 vShipPos;
varying vec3 vShipNrm;
varying float vShipWear;
varying vec2 vShipUv;
uniform float uShipEnginePower;
uniform vec3 uShipHemiUp;
uniform vec3 uShipHemiSky;
uniform vec3 uShipHemiGround;
float shipBreakup;
float shipChip;
float shipFootprint;
float shipGroove;
float shipPanelSeam;
float shipPanelTone;
float shipPanelBump;
${NOISE}
${RELIEF_LIB}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
  {
    float tint = vShipPaint.r;
    /* detail fades out as it drops below a pixel, or it turns to sparkle */
    float footprint = length(fwidth(vShipPos));
    shipFootprint = footprint;
    shipPanelSeam = 0.0;
    shipPanelTone = 0.0;
    shipPanelBump = 0.0;
    // The cut between plates is 10 mm wide. Limit the contrast of a hit
    // to its pixel coverage once several centimetres project onto a pixel.
    shipGroove = vShipPaint.g${spec.coat && !spec.interior ? ' * min(1.0, 0.010 / max(footprint, 0.001))' : ''};
    float fineFade = 1.0 - smoothstep(0.012, 0.045, footprint);
    float broad = shipNoise(vShipPos * 1.7);
    float fine = mix(0.5, shipNoise(vShipPos * 31.0), fineFade);
    /* streaks run along the hull's length: grime is dragged aft by airflow
       and down by condensation, never across */
    float streak = mix(0.5, shipNoise(vec3(vShipPos.x * 7.0, vShipPos.y * 7.0, vShipPos.z * 0.55)),
      1.0 - smoothstep(0.05, 0.16, footprint));
    shipBreakup = broad * 0.6 + fine * 0.4;
    vec3 c = diffuseColor.rgb;
    ${spec.core ? `{
      vec3 sampleP = vShipPos * 19.;
      float strata = sampleP.z * 3.65 + sampleP.y + shipNoise(sampleP * .86) * 3.8;
      float grain = shipNoise(sampleP * 5.5);
      float vein = 1. - smoothstep(.025, .15, abs(sin(strata)));
      c *= .37 + .59 * grain + .33 * sin(strata * .49);
      c = mix(c, vec3(.55,.47,.34), vein * (.52 + .30 * grain));
    }` : ''}
    ${spec.relief === 'weave' ? `{
      // Millimetre-scale yarns merge into a mottled dyed cloth at cabin distance.
      vec3 an = abs(vShipNrm);
      vec2 cloth = an.y > max(an.x, an.z) ? vShipPos.xz : an.x > an.z ? vShipPos.zy : vShipPos.xy;
      float grain = shipNoise(vec3(cloth * vec2(23.0, 96.0), 1.7));
      float threads = sin(cloth.x * 2100.0) * cos(cloth.y * 1540.0);
      float resolve = 1.0 - smoothstep(.0008,.0028,footprint);
      c *= .90 + .20 * grain + .055 * threads * resolve;
    }` : ''}
    ${spec.laminate ? `{
      // Long fibres run along the counter. Its cut edge exposes the laminate plies.
      float bend = .030 * sin(vShipPos.z * 2.8) + .015 * sin(vShipPos.z * 6.5);
      float grain = shipNoise(vec3((vShipPos.x + bend) * 72.0, vShipPos.y * 28.0, vShipPos.z * 3.0));
      float plies = cos(vShipPos.y * 1400.0) * (1.0 - abs(normalize(vShipNrm).y));
      c *= vec3(.72,.75,.78) + grain * vec3(.48,.40,.33);
      c *= 1.0 + .10 * plies * (1.0 - smoothstep(.001,.005,footprint));
      shipBreakup = grain;
    }` : ''}
    c *= 1.0 + (tint - 0.5) * ${glsl(spec.tint)};
    c *= 1.0 - ${glsl(spec.grime)} * (0.55 * smoothstep(0.52, 0.95, streak) + 0.30 * (1.0 - broad));
    ${panels ? `{
      float pSeam, pRivet, pTone, pBump;
      shipHullPanels(vShipPos, normalize(vShipNrm), footprint, pSeam, pRivet, pTone, pBump);
      float pStr = ${glsl(panels)};
      shipPanelSeam = pSeam * pStr;
      shipPanelTone = pTone * pStr;
      shipPanelBump = pBump * pStr;
      c *= 1.0 + shipPanelTone * 0.11;
      c *= 1.0 - shipPanelSeam * 0.44 - pRivet * pStr * 0.24;
    }` : ''}
    ${tile ? `{
      vec2 cell = vShipUv * ${glsl(tile)};
      vec2 g = fract(cell);
      float edge = min(min(g.x, 1.0 - g.x), min(g.y, 1.0 - g.y));
      float tileFade = 1.0 - smoothstep(0.03, 0.10, footprint);
      float seam = mix(1.0, smoothstep(0.0, 0.035, edge), tileFade);
      float tone = mix(0.5, shipHash(vec3(floor(cell), 3.0)), tileFade);
      c *= mix(0.45, 1.0, seam) * (0.78 + 0.44 * tone);
      shipBreakup = mix(shipBreakup, tone, 0.6);
    }` : ''}
    /* chipped paint: proud edges first, multi-octave breakup so close-ups never turn blocky */
    float chipNoise = 0.50 * shipNoise(vShipPos * 62.0)
      + 0.32 * shipNoise(vShipPos * 165.0)
      + 0.18 * shipNoise(vShipPos * 410.0);
    shipChip = ${glsl(wear)} * smoothstep(0.26, 0.56, vShipWear
      * (0.48 + 0.92 * mix(0.5, chipNoise, fineFade) + 0.42 * broad));
    c = mix(c, vec3(${bare.map(glsl).join(', ')}), shipChip);
    c *= 1.0 - shipGroove * 0.82;
    ${spec.temper ? `{
      /* heat tint: the oxide film on hot alloy runs straw, purple, blue with temperature */
      float band = vShipPos.z * 2.6 + broad * 1.3 + tint * 0.6;
      vec3 oxide = 0.5 + 0.5 * cos(6.2832 * (band + vec3(0.02, 0.36, 0.64)));
      c = mix(c, c * (0.35 + 1.5 * oxide), ${glsl(spec.temper)});
    }` : ''}
    /* baked contact occlusion and exhaust staining (paint B): wing roots,
       nacelle joints, gear bays, the skin aft of every thruster */
    c *= 1.0 - vShipPaint.b * 0.42;
    diffuseColor.rgb = c;
  }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  roughnessFactor = clamp(roughnessFactor + (vShipPaint.r - 0.5) * ${glsl(spec.rough)}
    + (shipBreakup - 0.5) * ${glsl(spec.noise * 2)} + shipGroove * 0.3 + shipPanelSeam * 0.24
    + shipPanelTone * 0.08 + vShipPaint.b * 0.22, 0.045, 1.0);
  roughnessFactor = mix(roughnessFactor, 0.36, shipChip * ${glsl(spec.bareMetal || 0)});`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
  metalnessFactor = mix(metalnessFactor, 1.0, shipChip * ${glsl(spec.bareMetal || 0)});`)
      .replace('#include <normal_fragment_begin>', spec.coat && !spec.interior ? `
  #include <normal_fragment_begin>
  vec3 facet = cross(dFdx(vViewPosition), dFdy(vViewPosition));
  normal = normalize(mix(normal, facet * inversesqrt(max(dot(facet, facet), 1e-20)), shipGroove));
  nonPerturbedNormal = normal;` : '#include <normal_fragment_begin>')
      .replace('#include <normal_fragment_maps>', (relief || panels) ? `#include <normal_fragment_maps>
  {
    vec3 an = abs(vShipNrm);
    vec2 p = an.x > an.y && an.x > an.z ? vShipPos.zy : (an.y > an.z ? vShipPos.xz : vShipPos.xy);
    vec3 P = vShipPos;
    float hBump = shipPanelBump;
    ${relief ? `float reliefFade = 1.0 - smoothstep(${glsl(relief.span * 0.22)}, ${glsl(relief.span * 0.6)}, shipFootprint);
    if (reliefFade > 0.0) hBump += (${relief.glsl}) * reliefFade;` : ''}
    if (abs(hBump) > 1e-7) normal = shipBump(-vViewPosition, normal, hBump);
  }` : '#include <normal_fragment_maps>')
      .replace('#include <emissivemap_fragment>', spec.glow ? `#include <emissivemap_fragment>
  {
    /* paint R is depth into the bell: 0 at the lip, 1 at the throat */
    float depth = vShipPaint.r;
    float drive = smoothstep(0.06, 1.7, uShipEnginePower);
    float hot = pow(smoothstep(0.05, 1.0, depth), 1.6);
    vec3 heat = mix(vec3(0.95, 0.39, 0.075), vec3(1.0, 0.87, 0.56), hot * hot);
    totalEmissiveRadiance += heat * hot * (0.68 + drive * 2.4);
  }` : '#include <emissivemap_fragment>')
      .replace('#include <lights_fragment_end>', spec.interior ? '#include <lights_fragment_end>' : `#include <lights_fragment_end>
  {
    vec3 hemiUp = normalize((viewMatrix * vec4(uShipHemiUp, 0.0)).xyz);
    float hemi = dot(normal, hemiUp) * 0.5 + 0.5;
    vec3 hemiIrradiance = mix(uShipHemiGround, uShipHemiSky, hemi) * (1.0 - shipGroove * 0.7)
      * (1.0 - vShipPaint.b * 0.46);
    reflectedLight.indirectDiffuse += hemiIrradiance * BRDF_Lambert(material.diffuseColor);
    /* metals have no diffuse term: give them the same hemisphere as a broad sheen */
    reflectedLight.indirectSpecular += hemiIrradiance * material.specularColor * 0.22;
  }`);
  };
  material.customProgramCacheKey = () => `halcyon-surface-12|${name}|${JSON.stringify(spec)}`;
  /* three's Material.clone() does not carry onBeforeCompile, and the ship's
     radiance zones clone every interior material — keep the finish on the copy */
  const baseClone = Object.getPrototypeOf(material).clone;
  material.clone = function cloneSurface() {
    const copy = baseClone.call(this);
    /* the only clones are the cabin and flight-deck zones, and a sealed
       cabin has no sky: its light is the baked irradiance instead */
    install(copy, { ...spec, interior: true }, name);
    return copy;
  };
  return material;
}

/* Emissives that are alive: floor guide lights run toward the doors, a few
   caution lamps blink, a few status lamps flicker.  Phase comes from object
   position, so neighbouring lamps never blink in step. */
const ANIMATED = {
  lampCyan: 'emissiveGain = 0.30 + 0.70 * pow(0.5 + 0.5 * sin(vShipLampPos.z * 5.0 - uShipTime * 3.2), 3.0);',
  btnAmber: `float h = fract(sin(dot(floor(vShipLampPos * 40.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
    emissiveGain = mix(1.0, step(0.45, fract(uShipTime * (0.5 + h) + h)), step(0.55, h));`,
  btnGreen: `float h = fract(sin(dot(floor(vShipLampPos * 40.0), vec3(39.346, 11.135, 83.155))) * 43758.5453);
    emissiveGain = mix(1.0, 0.35 + 0.65 * step(0.2, fract(uShipTime * (1.5 + 3.0 * h) + h)), step(0.8, h));`,
};

function installEmissive(material, name) {
  const body = ANIMATED[name];
  if (!body) return material;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shipEngine);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vShipLampPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  vShipLampPos = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vShipLampPos;\nuniform float uShipTime;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  {
    float emissiveGain = 1.0;
    ${body}
    totalEmissiveRadiance *= emissiveGain;
  }`);
  };
  material.customProgramCacheKey = () => `halcyon-lamp-1|${name}`;
  const baseClone = Object.getPrototypeOf(material).clone;
  material.clone = function cloneLamp() {
    return installEmissive(baseClone.call(this), name);
  };
  return material;
}

/**
 * Turn the file's carrier materials into game surfaces, one per name.
 * @returns {(source: THREE.Material) => THREE.Material}
 */
export function createSurfaceLibrary() {
  const byName = new Map();
  const resolve = (source) => {
    const name = source.name;
    if (byName.has(name)) return byName.get(name);
    let material;
    if (name in EMISSIVE) {
      material = new THREE.MeshStandardMaterial({
        name, color: 0x050505, emissive: source.emissive.clone(),
        emissiveIntensity: EMISSIVE[name], metalness: 0, roughness: 0.6,
      });
      material.userData.lampBase = EMISSIVE[name];
      installEmissive(material, name);
    } else {
      const spec = FINISH[name] || DEFAULT_FINISH;
      /* gloss paint is a clear lacquer over pigment: the coat is what gives
         a white hull a hard star highlight instead of a chalky one */
      material = spec.coat
        ? new THREE.MeshPhysicalMaterial({ clearcoat: spec.coat, clearcoatRoughness: 0.2 })
        : new THREE.MeshStandardMaterial();
      material.name = name;
      material.color.copy(source.color);
      material.map = source.map;
      material.roughness = source.roughness;
      material.metalness = source.metalness;
      material.side = spec.side ?? THREE.FrontSide;
      material.envMapIntensity = 1.0;
      if (spec.offset) {
        material.polygonOffset = true;
        material.polygonOffsetFactor = -2;
        material.polygonOffsetUnits = -2;
      }
      install(material, spec, name);
    }
    byName.set(name, material);
    return material;
  };
  resolve.materials = byName;
  return resolve;
}
