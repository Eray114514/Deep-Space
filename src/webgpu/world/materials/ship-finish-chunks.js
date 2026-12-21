// Procedural patches from HALCYON surfaces.js in WebGL shader-chunk order.
import { finishDetail } from '../../../halcyon/ship/finish-detail.js';
import { skinColor, skinNormal } from '../../../halcyon/ship/skin.js';
const num = (x) => Number(x).toFixed(4);
const reliefs = {
  peel:     { span: 0.018, height: '(shipNoise(P * 145.0) * 0.65 + shipNoise(P * 320.0) * 0.35) * 0.00024' },
  airframe: { span: 0.72, height: 'shipNoise(P * vec3f(2.5, 2.5, 1.3)) * 0.0021', roughGrain: '(shipNoise(P * vec3f(56.0, 56.0, 6.0)) - 0.5) * 0.16' },
  sheet:    { span: 0.55,  height: 'shipNoise(P * 2.15 + vec3f(vShipPaint.r * 9.3, vShipPaint.r * 4.7, 1.9)) * 0.00175 + shipNoise(P * 140.0) * 0.00014 * (1.0 - smoothstep(0.003, 0.014, shipFootprint))' },
  anodized: { span: 0.022, height: '(shipNoise(P * 115.0) * 0.58 + shipNoise(P * 285.0) * 0.42) * 0.00040', roughGrain: '(shipNoise(P * 78.0) - 0.5) * 0.11 + (shipNoise(P * 19.0) - 0.5) * 0.06' },
  brushed:  { span: 0.028, height: '(shipNoise(vec3f(p.x * 16.0, p.y * 230.0, 1.7)) * 0.62 + shipNoise(vec3f(p.x * 42.0, p.y * 510.0, 4.1)) * 0.38) * 0.000115', roughGrain: '(shipNoise(vec3f(p.x * 12.0, p.y * 140.0, 2.3)) - 0.5) * 0.075' },
  weave:    { span: 0.004, height: 'sin(p.x * 2094.0) * sin(p.y * 2094.0) * 0.00026' },
  leather:  { span: 0.010, height: '(shipNoise(P * 210.0) + 0.5 * shipNoise(P * 540.0)) * 0.00050' },
  ribs:     { span: 0.014, height: '(0.5 + 0.5 * sin(p.x * 523.6)) * 0.00075' },
  studs:    { span: 0.055, height: 'shipStuds(p)' },
  quilt:    { span: 0.26,  height: 'shipQuilt(p)' },
  /* Smooth satin finish: no micro-grain at all. What a smooth panel shows is
     its reflection; only broad, faint wipe marks and handling smudges vary
     the gloss, at a scale that still reads from the pilot's seat. */
  satin:    { span: 0.001, height: '0.0', smudge: '(shipNoise(P * 1.1) - 0.5) * 0.09 + (shipNoise(P * 4.3 + 7.1) - 0.5) * 0.05 + pow(shipNoise(vec3f(P.x * 2.0, P.y * 11.0, P.z * 2.0) + 3.3), 3.0) * 0.07' },
};

export const SHIP_FUNCTIONS = /* wgsl */ `
fn shipHash(input: vec3f) -> f32 {
  var p = fract(input * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
fn shipNoise(x: vec3f) -> f32 {
  let i = floor(x); var f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(shipHash(i), shipHash(i + vec3f(1, 0, 0)), f.x),
                 mix(shipHash(i + vec3f(0, 1, 0)), shipHash(i + vec3f(1, 1, 0)), f.x), f.y),
             mix(mix(shipHash(i + vec3f(0, 0, 1)), shipHash(i + vec3f(1, 0, 1)), f.x),
                 mix(shipHash(i + vec3f(0, 1, 1)), shipHash(i + vec3f(1, 1, 1)), f.x), f.y), f.z);
}

fn shipStuds(p: vec2f) -> f32 {
  var q = p / 0.05;
  q.x += step(1.0, (q.y - 2.0 * floor(q.y * 0.5))) * 0.5;
  var g = fract(q) - 0.5;
  var d = abs(g.x) * 1.1 + abs(g.y) * 2.4;
  return (1.0 - smoothstep(0.28, 0.42, d)) * 0.0011;
}
fn shipQuilt(p: vec2f) -> f32 {
  var g = fract(p / 0.26) - 0.5;
  var pillow = (1.0 - 4.0 * g.x * g.x) * (1.0 - 4.0 * g.y * g.y);
  var stitch = smoothstep(0.0, 0.03, 0.5 - max(abs(g.x), abs(g.y)));
  return pillow * 0.0026 * stitch - (1.0 - stitch) * 0.0007;
}
/* bump from a height field, by screen-space derivatives (no tangents needed) */
fn shipBump(pos: vec3f, n: vec3f, h: f32) -> vec3f {
  let sx = shipDx(pos); let sy = -dpdyCoarse(pos);
  let r1 = cross(sy, n); let r2 = cross(n, sx);
  var determinant = dot(sx, r1);
  var grad = sign(determinant) * (shipHeightDx(h) * r1 + -dpdyCoarse(h) * r2);
  return normalize(abs(determinant) * n - grad);
}
/* Object-space staggered aerospace fuselage skin plates, sub-panels & flush micro-rivets.
   All height outputs are C0/C1 continuous across cell edges so dFdx/dFdy bumps never spike. */
fn shipHullPanels(P: vec3f, N: vec3f, footprint: f32) -> vec4f {
  var an = abs(N);
  var p = select(select(P.xy, P.yz, an.x > an.z), P.xz, an.y > max(an.x, an.z));
  var pitch = vec2f(0.84, 1.54);
  var colId = floor(p.x / pitch.x);
  var stagger = fract(sin(colId * 127.1 + 311.7) * 43758.5453) * 0.62;
  var cellPos = vec2f(p.x / pitch.x, p.y / pitch.y + stagger);
  var cellId = floor(cellPos);
  var f = fract(cellPos);
  var h0 = shipHash(vec3f(cellId, 1.37));
  var split = step(0.42, h0);
  var subY = mix(pitch.y, pitch.y * 0.5, split);
  var fy = mix(f.y, fract(f.y * 2.0), split);
  var finalId = cellId + vec2f(0.0, split * step(0.5, f.y) * 0.5);
  var h1 = shipHash(vec3f(finalId, 5.91));
  var dx = min(f.x, 1.0 - f.x) * pitch.x;
  var dy = min(fy, 1.0 - fy) * subY;
  var dSeam = min(dx, dy);
  var fade = 1.0 - smoothstep(0.075, 0.28, footprint);
  var cov = min(1.0, 0.014 / max(footprint, 0.0025));
  let seam = (1.0 - smoothstep(0.0025, 0.0075 + footprint * 0.60, dSeam)) * fade * cov;
  var bevelGroove = (1.0 - smoothstep(0.002, 0.018 + footprint * 0.50, dSeam)) * fade;
  /* Countersunk micro-rivet lines inset 3.6 cm from seams, spaced 18 cm, strictly faded before aliasing */
  var rivetFade = 1.0 - smoothstep(0.006, 0.022, footprint);
  var rPitch = 0.18;
  var rCellX = vec2f(dx - 0.036, (fract(p.y / rPitch) - 0.5) * rPitch);
  var rCellY = vec2f((fract(p.x / rPitch) - 0.5) * rPitch, dy - 0.036);
  var dRivet = min(length(rCellX), length(rCellY));
  let rivet = (1.0 - smoothstep(0.004, 0.0095, dRivet)) * smoothstep(0.012, 0.024, dSeam) * rivetFade;
  let tone = (h1 - 0.5) * fade;
  let bumpH = -bevelGroove * 0.0018 - rivet * 0.00055;
  return vec4f(seam, rivet, tone, bumpH);
}
/* Compact GGX specular microfacet lobe for live exterior window/planetshine
   metallic reflections without relying on internal Three.js BSDF signatures. */
fn shipSpecGGX(N: vec3f, V: vec3f, L: vec3f, rough: f32, F0: vec3f) -> vec3f {
  var NdotL = max(dot(N, L), 0.0);
  if (NdotL <= 0.0001) { return vec3f(0.0); }
  var NdotV = max(dot(N, V), 0.001);
  var H = normalize(V + L);
  var NdotH = max(dot(N, H), 0.0);
  var VdotH = max(dot(V, H), 0.0);
  var a = max(rough * rough, 0.006);
  var a2 = a * a;
  var denom = NdotH * NdotH * (a2 - 1.0) + 1.0;
  var D = a2 / (3.14159265 * denom * denom + 1e-5);
  var k = (rough + 1.0);
  k = (k * k) * 0.125;
  var G = (NdotV / (NdotV * (1.0 - k) + k)) * (NdotL / (NdotL * (1.0 - k) + k));
  var F = F0 + (1.0 - F0) * pow(1.0 - VdotH, 5.0);
  return (D * G * F) / (4.0 * NdotV * NdotL + 1e-4) * NdotL;
}
`;

export function shipFinish(spec) {
  const tile = spec.tile ? 2 / spec.tile : 0;   // uv is metres / 2
  const panels = !spec.interior && spec.panels ? spec.panels : 0;
  const reliefKey = (spec.interior && spec.interiorRelief) ? spec.interiorRelief : spec.relief;
  const relief = reliefs[reliefKey];
  const wear = (spec.wear || 0) * (spec.interior ? 0.44 : 0.62);
  const bare = spec.bare || [0.56, 0.58, 0.62];
  return {
    color_fragment: `
  {
    var tint = vShipPaint.r;
    /* detail fades out as it drops below a pixel, or it turns to sparkle */
    var footprint = length((abs(shipDx(vShipPos)) + abs(dpdyCoarse(vShipPos))));
    shipFootprint = footprint;
    shipPanelSeam = 0.0;
    shipPanelTone = 0.0;
    shipPanelBump = 0.0;
    shipSlope = vec3f(0.0);
    // The cut between plates is 10 mm wide. Limit the contrast of a hit
    // to its pixel coverage once several centimetres project onto a pixel.
    shipGroove = vShipPaint.g${spec.coat && !spec.interior ? ' * min(1.0, 0.010 / max(footprint, 0.001))' : ''};
    var fineFade = 1.0 - smoothstep(0.012, 0.048, footprint);
    var broad = shipNoise(vShipPos * 1.7);
    var fine = mix(0.5, shipNoise(vShipPos * 31.0), fineFade);
    /* streaks run along the hull's length: grime is dragged aft by airflow
       and down by condensation, never across */
    var streak = mix(0.5, shipNoise(vec3f(vShipPos.x * 7.0, vShipPos.y * 7.0, vShipPos.z * 0.55)),
      1.0 - smoothstep(0.05, 0.16, footprint));
    shipBreakup = broad * 0.6 + fine * 0.4;
    var c = diffuseColor.rgb;
    ${spec.core ? `{
      var sampleP = vShipPos * 19.0;
      var strata = sampleP.z * 3.65 + sampleP.y + shipNoise(sampleP * 0.86) * 3.8;
      var grain = shipNoise(sampleP * 5.5);
      var vein = 1.0 - smoothstep(0.025, 0.15, abs(sin(strata)));
      c *= 0.37 + 0.59 * grain + 0.33 * sin(strata * 0.49);
      c = mix(c, vec3f(0.55,0.47,0.34), vein * (0.52 + 0.30 * grain));
    }` : ''}
    ${reliefKey === 'weave' ? `{
      // Millimetre-scale yarns merge into a mottled dyed cloth at cabin distance.
      var an = abs(vShipNrm);
      var cloth = select(select(vShipPos.xy, vShipPos.zy, an.x > an.z), vShipPos.xz, an.y > max(an.x, an.z));
      var grain = shipNoise(vec3f(cloth * vec2f(23.0, 96.0), 1.7));
      var threads = sin(cloth.x * 2100.0) * cos(cloth.y * 1540.0);
      var resolve = 1.0 - smoothstep(0.0008,0.0028,footprint);
      c *= 0.90 + 0.20 * grain + 0.055 * threads * resolve;
    }` : ''}
    ${spec.laminate ? `{
      // Long fibres run along the counter. Its cut edge exposes the laminate plies.
      var bend = 0.030 * sin(vShipPos.z * 2.8) + 0.015 * sin(vShipPos.z * 6.5);
      var grain = shipNoise(vec3f((vShipPos.x + bend) * 72.0, vShipPos.y * 28.0, vShipPos.z * 3.0));
      var plies = cos(vShipPos.y * 1400.0) * (1.0 - abs(normalize(vShipNrm).y));
      c *= vec3f(0.72,0.75,0.78) + grain * vec3f(0.48,0.40,0.33);
      c *= 1.0 + 0.10 * plies * (1.0 - smoothstep(0.001,0.005,footprint));
      shipBreakup = grain;
    }` : ''}
    c *= 1.0 + (tint - 0.5) * ${num(spec.tint)};
    c *= 1.0 - ${num(spec.grime)} * (0.55 * smoothstep(0.52, 0.95, streak) + 0.30 * (1.0 - broad));
    ${reliefKey === 'airframe' ? `{
      let film = smoothstep(0.15, 0.78, vShipPaint.b + 0.42 * (streak - 0.5));
      c *= 1.0 + (streak - 0.5) * 0.17 + (broad - 0.5) * 0.13;
      c *= mix(vec3f(1.0), vec3f(0.85, 0.78, 0.71), film);
      shipBreakup += (streak - 0.5) * 0.42 + film * 0.33;
    }` : ''}
    ${panels ? `{
      let panel = shipHullPanels(vShipPos, normalize(vShipNrm), footprint);
      var pStr = ${num(panels)};
      shipPanelSeam = panel.x * pStr;
      shipPanelTone = panel.z * pStr;
      shipPanelBump = panel.w * pStr;
      c *= 1.0 + shipPanelTone * 0.12;
      c *= 1.0 - shipPanelSeam * 0.44 - panel.y * pStr * 0.24;
    }` : ''}
    ${tile ? `{
      var cell = vShipUv * ${num(tile)};
      var g = fract(cell);
      var edge = min(min(g.x, 1.0 - g.x), min(g.y, 1.0 - g.y));
      var tileFade = 1.0 - smoothstep(0.03, 0.10, footprint);
      var seam = mix(1.0, smoothstep(0.0, 0.035, edge), tileFade);
      var tone = mix(0.5, shipHash(vec3f(floor(cell), 3.0)), tileFade);
      c *= mix(0.45, 1.0, seam) * (0.78 + 0.44 * tone);
      shipBreakup = mix(shipBreakup, tone, 0.6);
    }` : ''}
    ${skinColor(spec, true)}
    ${finishDetail(spec, true)}
    /* burnished chamfer wear: proud edges expose bright machined alloy */
    var chipNoise = 0.50 * shipNoise(vShipPos * 62.0)
      + 0.32 * shipNoise(vShipPos * 165.0)
      + 0.18 * shipNoise(vShipPos * 410.0);
    shipChip = ${num(wear)} * smoothstep(0.24, 0.54, vShipWear
      * (0.50 + 0.90 * mix(0.5, chipNoise, fineFade) + 0.40 * broad));
    c = mix(c, vec3f(${bare.map(num).join(', ')}), shipChip);
    c *= 1.0 - shipGroove * 0.82;
    ${spec.temper ? `{
      /* heat tint: iridescent straw/violet/cobalt oxide film on hot turbine alloy */
      var band = vShipPos.z * 2.6 + broad * 1.3 + tint * 0.6;
      var oxide = 0.5 + 0.5 * cos(6.2832 * (band + vec3f(0.02, 0.36, 0.64)));
      c = mix(c, c * (0.42 + 1.45 * oxide), ${num(spec.temper)});
    }` : ''}
    /* baked contact occlusion and exhaust staining (paint B) */
    c *= 1.0 - vShipPaint.b * 0.42;
    diffuseColor = vec4f(c, diffuseColor.a);
  }`,
    roughnessmap_fragment: `
  {
    var microRough = 0.0;
    ${relief?.roughGrain ? `var anR = abs(vShipNrm);
    var p = select(select(vShipPos.xy, vShipPos.xz, anR.y > anR.z), vShipPos.zy, anR.x > anR.y && anR.x > anR.z);
    var P = vShipPos;
    var rFade = 1.0 - smoothstep(0.012, 0.065, shipFootprint);
    microRough = (${relief.roughGrain}) * rFade;` : ''}
    ${relief?.smudge ? `{ var P = vShipPos; microRough += ${relief.smudge}; }` : ''}
    roughnessFactor = clamp(roughnessFactor + finishRough + (vShipPaint.r - 0.5) * ${num(spec.rough)}
      + (shipBreakup - 0.5) * ${num(spec.noise * 2)} + microRough + shipGroove * 0.30
      + shipPanelSeam * 0.24 + shipPanelTone * 0.09 + vShipPaint.b * 0.22, 0.055, 0.96);
    roughnessFactor = mix(roughnessFactor, 0.24, shipChip * ${num(spec.bareMetal || 0)});
  }`,
    metalnessmap_fragment: `
  metalnessFactor = mix(metalnessFactor, 1.0, shipChip * ${num(spec.bareMetal || 0)});`,
    normal_fragment_begin: spec.coat && !spec.interior ? `
  ${skinNormal(spec)}
  var facet = cross(shipDx(vViewPosition), -dpdyCoarse(vViewPosition));
  normal = normalize(mix(normal, facet * inverseSqrt(max(dot(facet, facet), 1e-20)), shipGroove));
  nonPerturbedNormal = normal;` : `
  ${skinNormal(spec)}`,
    normal_fragment_maps: (relief || panels || spec.contact) ? `
  {
    var an = abs(vShipNrm);
    var p = select(select(vShipPos.xy, vShipPos.xz, an.y > an.z), vShipPos.zy, an.x > an.y && an.x > an.z);
    var P = vShipPos;
    var hBump = shipPanelBump;
    ${relief ? `var reliefFade = 1.0 - smoothstep(${num(relief.span * 0.18)}, ${num(relief.span * 0.72)}, shipFootprint);
    if (reliefFade > 0.0) { hBump += (${relief.height}) * reliefFade; }` : ''}
    normal = select(normal, shipBump(-vViewPosition, normal, hBump), abs(hBump) > 1e-7);
  }` : '',
    emissivemap_fragment: spec.glow ? `
  {
    /* paint R is depth into the bell: 0 at the lip, 1 at the throat */
    var depth = vShipPaint.r;
    var drive = smoothstep(0.06, 1.7, U.uShipEnginePower);
    var hot = pow(smoothstep(0.05, 1.0, depth), 1.6);
    var heat = mix(vec3f(0.95, 0.39, 0.075), vec3f(1.0, 0.87, 0.56), hot * hot);
    totalEmissiveRadiance += heat * hot * (0.68 + drive * 2.4);
  }` : '',
    lights_physical_fragment: `
  {
    /* Kaplanyan-Hill Geometric Specular AA on the perturbed normal: silences
       subpixel bevel stair-stepping and 1 px specular edge shimmer on wings,
       panel seams, nozzle ribs, and diagonal cockpit struts. */
    var dndu = shipDx(normal);
    var dndv = -dpdyCoarse(normal);
    var geomVar = clamp(dot(dndu, dndu) + dot(dndv, dndv), 0.0, 1.0);
    var specAA2 = min(geomVar * 0.36, 0.16);
    material.roughness = sqrt(clamp(material.roughness * material.roughness + specAA2, 0.003, 1.0));
    ${spec.coated ? `
    material.specularColor = vec3f(0.004);
    material.specularF90 = 0.08;
    material.specularColorBlended = mix(material.specularColor, diffuseColor.rgb, metalnessFactor);
    clearcoatRoughness += 0.09 * (vShipPaint.r - 0.5) + 0.045 * shipPanelTone
      + 0.28 * shipChip + 0.55 * finishRough + ${reliefKey === 'airframe' ? '0.16' : '0.08'} * (shipBreakup - 0.5);` : spec.tiles ? `
    material.specularColor = vec3f(0.020);
    material.specularF90 = 0.62;
    material.specularColorBlended = mix(material.specularColor, diffuseColor.rgb, metalnessFactor);` : ''}
    if (U.clearcoat > 0.0) {
      clearcoatRoughness = sqrt(clamp(clearcoatRoughness * clearcoatRoughness + specAA2 * 0.85, 0.002, 1.0));
    }
  }`,
    lights_fragment_end: spec.interior ? `
  if (U.uShipCockpitWindow > 0.5) {
    /* Live exterior radiance streaming through the wrap-around canopy glass:
       gives cockpit anodized glare shield, titanium trunnion arms, PFD yoke,
       and console bezels authentic planetshine, atmospheric sky sheen, and
       grazing solar specular highlights instead of dead dark-closet clay. */
    var V = normalize(vViewPosition);
    var N = normal;
    var shipUpV = normalize((frame.viewMatrix * vec4f(U.uShipUpWorld, 0.0)).xyz);
    var shipFwdV = normalize((frame.viewMatrix * vec4f(U.uShipFwdWorld, 0.0)).xyz);
    var sunV = normalize((frame.viewMatrix * vec4f(U.uShipSunDirWorld, 0.0)).xyz);
    var planetV = normalize((frame.viewMatrix * vec4f(U.uShipPlanetDirWorld, 0.0)).xyz);
    var NdotV = saturate(dot(N, V));
    var R = reflect(-V, N);
    var occ = 1.0 - vShipPaint.b * 0.55;
    /* Upper/forward exposure to the glass canopy (deep under-console recesses stay shaded) */
    var skyOpen = smoothstep(-0.28, 0.65, dot(N, shipUpV) * 0.72 + dot(N, shipFwdV) * 0.48);
    var F = material.specularColorBlended + (1.0 - material.specularColorBlended) * pow(1.0 - NdotV, 5.0);
    var roughAtten = mix(1.0, 0.34, material.roughness);
    /* 1) Ambient sky / planet-glow wrap from the canopy dome. Specular from
       the windows comes from the box-projected probe (gfx/probe-parallax.js),
       which knows where the glazing is, instead of a uniform sheen. */
    reflectedLight.indirectDiffuse += material.diffuseContribution * U.uShipWinSky * (0.14 + 0.34 * skyOpen) * occ;
    /* 2) Directional planetshine / bright horizon reflection through the windshield */
    var planetThruGlass = smoothstep(-0.35, 0.25, max(dot(U.uShipPlanetDirWorld, U.uShipFwdWorld), dot(U.uShipPlanetDirWorld, U.uShipUpWorld) * 0.85));
    if (planetThruGlass > 0.001) {
      var pDiff = max(0.0, dot(N, planetV) * 0.65 + 0.35);
      reflectedLight.indirectDiffuse += material.diffuseContribution * U.uShipPlanetColor * pDiff * 0.36 * planetThruGlass * occ;
    }
    /* 3) Direct star / sun sweep across cockpit hardware when star is visible through canopy */
    var sunThruGlass = smoothstep(-0.18, 0.22, max(dot(U.uShipSunDirWorld, U.uShipFwdWorld) * 0.95, dot(U.uShipSunDirWorld, U.uShipUpWorld)));
    if (sunThruGlass > 0.001) {
      var sDiff = max(0.0, dot(N, sunV));
      reflectedLight.directDiffuse += material.diffuseContribution * U.uShipSunColor * sDiff * 0.24 * sunThruGlass * occ;
      var sSpec = shipSpecGGX(N, V, sunV, max(material.roughness, 0.16), material.specularColorBlended);
      reflectedLight.directSpecular += sSpec * U.uShipSunColor * 0.92 * sunThruGlass * occ;
    }
  }` : spec.coated ? `
  {
    // Resolve the nearby planetary disc across the coat lobe. The exterior
    // probe represents the lower hemisphere with averaged ground radiance.
    let V = normalize(vViewPosition);
    let planetV = normalize((frame.viewMatrix * vec4f(U.uShipPlanetDirWorld, 0.0)).xyz);
    let R = reflect(-V, geometryClearcoatNormal);
    let width = 0.018 + clearcoatRoughness * clearcoatRoughness * 0.48;
    let disc = smoothstep(U.uShipPlanetCos - width, U.uShipPlanetCos + width, dot(R, planetV));
    let F = 0.04 + 0.96 * pow(1.0 - saturate(dot(geometryClearcoatNormal, V)), 5.0);
    clearcoatSpecularIndirect += U.uShipPlanetColor * disc * F * (1.0 - vShipPaint.b * 0.48);
    // The planet is a wide source: faces turned partly away from it still see its limb.
    let planetFill = saturate((dot(normal, planetV) + 0.35) / 1.35);
    reflectedLight.indirectDiffuse += material.diffuseContribution * U.uShipPlanetFill * planetFill
      * (1.0 - shipGroove * 0.72) * (1.0 - vShipPaint.b * 0.48);
  }` : `
  {
    var V = normalize(vViewPosition);
    var N = normal;
    var R = reflect(-V, N);
    var NdotV = saturate(dot(N, V));
    var hemiUp = normalize((frame.viewMatrix * vec4f(U.uShipHemiUp, 0.0)).xyz);
    var occ = (1.0 - shipGroove * 0.72) * (1.0 - vShipPaint.b * 0.48);
    var hemiDiff = dot(N, hemiUp) * 0.5 + 0.5;
    var hemiSpec = smoothstep(-0.35, 0.45, dot(R, hemiUp));
    var diffIrr = mix(U.uShipHemiGround, U.uShipHemiSky, hemiDiff) * occ;
    var specIrr = mix(U.uShipHemiGround, U.uShipHemiSky, hemiSpec) * occ;
    /* Physically separate dielectric diffuse from metallic Fresnel specular
       (material.diffuseContribution = albedo * (1 - metalness), never full albedo!) */
    reflectedLight.indirectDiffuse += diffIrr * BRDF_Lambert(material.diffuseContribution);
    var F = material.specularColorBlended + (1.0 - material.specularColorBlended) * pow(1.0 - NdotV, 5.0);
    var roughAtten = mix(1.05, 0.28, material.roughness);
    reflectedLight.indirectSpecular += specIrr * F * roughAtten * 0.95;
    /* Directional planetary albedo reflection on exterior hull bevels & nacelles */
    var planetV = normalize((frame.viewMatrix * vec4f(U.uShipPlanetDirWorld, 0.0)).xyz);
    ${spec.planetDiffuse ? `let planetDiffuse = saturate((dot(N, planetV) + 0.35) / 1.35);
    reflectedLight.indirectDiffuse += material.diffuseContribution * U.uShipPlanetFill * planetDiffuse * occ;` : ''}
    var pBroad = pow(saturate(dot(R, planetV) * 0.5 + 0.5), mix(9.0, 2.2, material.roughness));
    reflectedLight.indirectSpecular += U.uShipPlanetColor * F * pBroad * roughAtten * 0.55 * occ;
    if (U.clearcoat > 0.0) {
      var ccNdotV = saturate(dot(geometryClearcoatNormal, V));
      var ccFresnel = 0.04 + 0.96 * pow(1.0 - ccNdotV, 5.0);
      var ccR = reflect(-V, geometryClearcoatNormal);
      var ccHemi = smoothstep(-0.30, 0.40, dot(ccR, hemiUp));
      var ccEnv = mix(U.uShipHemiGround, U.uShipHemiSky, ccHemi) + U.uShipPlanetColor * pow(saturate(dot(ccR, planetV) * 0.5 + 0.5), 6.0) * 0.48;
      clearcoatSpecularIndirect += ccEnv * ccFresnel * (1.0 - clearcoatRoughness * 0.55) * 0.85 * occ;
    }
  }`,
  };
}

/* The canopy seen from outside. A coated, lightly smoked aerospace
   transparency: what reads as glass is its mirror image of the world (sharp
   sky, the planet's lit limb, the sun and the haze around it) laid over a
   darkened view of the flight deck. The pane is premultiplied: rgb is the
   light it sends to the eye, alpha the part of the scene behind it it hides.

   The flight deck is real geometry whenever the frame draws the interior
   layer; uGlassInterior then fades out the stand-in (the panorama baked from
   the pilot's eye, box-projected) that carries the room when it is not drawn. */
export const GLASS_COAT = /* wgsl */ `
        let glassV = normalize(vViewPosition);
        // Cast panes are never optically flat; a long, shallow ripple keeps the
        // mirror image from reading as one constant colour per facet.
        let glassRipple = vec3f(sin(i.pos.z * 2.3 + i.pos.y * 1.7), sin(i.pos.x * 2.9 - i.pos.z * 1.3), sin(i.pos.y * 3.1 + i.pos.x * 1.9)) * 0.007;
        let glassN = normalize(normal + glassRipple);
        let glassNdotV = saturate(dot(glassN, glassV));
        let glassR = reflect(-glassV, glassN);
        let glassRWorld = transformDirectionByInverseViewMatrix(glassR, frame.viewMatrix);
        let glassNWorld = transformDirectionByInverseViewMatrix(glassN, frame.viewMatrix);
        // Metal-oxide solar coat: more reflective than bare glass, faintly warm
        // head-on and neutral towards grazing, like a fighter canopy.
        let glassEdge = pow(1.0 - glassNdotV, 5.0);
        let glassF = 0.075 + 0.925 * glassEdge;
        let glassFilm = mix(vec3f(1.0, 0.88, 0.70), vec3f(0.93, 0.97, 1.0), smoothstep(0.0, 0.55, 1.0 - glassNdotV));
        var glassEnv = vec3f(0.0);
        if (U.useEnv > 0.5) { glassEnv = shipRadiance(geometryViewDir, glassN, 0.035, i.world); }
        // Sky dome and ground from the live lighting frame keep the mirror alive
        // where the prefiltered probe is too soft or too dark to read.
        let glassUp = dot(glassRWorld, U.uShipHemiUp);
        glassEnv = max(glassEnv, mix(U.uShipHemiGround, U.uShipWinSky, smoothstep(-0.08, 0.10, glassUp)) * 0.85);
        // The nearby planet, resolved as a sphere so its day side, terminator and
        // thin bright limb land where they should in the reflection.
        let glassPc = U.uShipPlanetCos;
        if (glassPc < 1.0) {
          let cosT = dot(glassRWorld, U.uShipPlanetDirWorld);
          let disc = smoothstep(glassPc - 0.006, glassPc + 0.006, cosT);
          if (disc > 0.0) {
            let sinA = sqrt(max(1.0 - glassPc * glassPc, 1e-6));
            let dist = 1.0 / sinA;
            let sin2 = max(1.0 - cosT * cosT, 0.0);
            let t = dist * cosT - sqrt(max(1.0 - dist * dist * sin2, 0.0));
            let hitN = normalize(glassRWorld * t - U.uShipPlanetDirWorld * dist);
            let day = smoothstep(-0.12, 0.35, dot(hitN, U.uShipSunDirWorld));
            let limb = pow(1.0 - saturate(dot(hitN, -glassRWorld)), 3.0);
            let sunLum = dot(U.uShipSunColor, vec3f(0.3333));
            let albedo = normalize(U.uShipPlanetColor + vec3f(0.02, 0.025, 0.035)) * 1.732;
            let surface = albedo * sunLum * (0.42 * day + 0.012) + vec3f(0.35, 0.55, 1.0) * sunLum * limb * (0.25 + 0.75 * day) * 0.5;
            glassEnv = mix(glassEnv, max(surface, U.uShipPlanetColor * 0.6), disc);
          }
        }
        // The sun, resolved here rather than by the light loop so the pane reads
        // the same in every pass it is drawn in: a tight glint, the wide soft
        // haze fine scratches and dust scatter around it, and the faint veil a
        // sunlit pane always carries.
        let glassNdotL = saturate(dot(glassNWorld, U.uShipSunDirWorld));
        let glassH = normalize(U.uShipSunDirWorld + transformDirectionByInverseViewMatrix(glassV, frame.viewMatrix));
        let glassNdotH = saturate(dot(glassNWorld, glassH));
        let glassLobe = vec2f(0.0036, 0.09) / (3.14159265 * pow(vec2f(glassNdotH * glassNdotH) * (vec2f(0.0036, 0.09) - vec2f(1.0)) + vec2f(1.0), vec2f(2.0)));
        let glassSun = U.uShipSunColor * (1.0 - U.uBerthLight.x) * step(1e-4, glassNdotL)
          * (min(glassLobe.x, 60.0) * glassF * 0.25 + glassLobe.y * 0.012 + glassNdotL * 0.006);
        if (U.uBerthLight.x > 0.0) {
          let p = U.uBerthOrigin + berthLocal(i.world);
          glassEnv = mix(glassEnv, berthRadiance(p, glassRWorld, 0.075) * U.uBerthLight.z, U.uBerthLight.x);
        }
        let glassMirror = (glassEnv * glassF + glassSun) * glassFilm;
        // Smoked body: about half the light gets through head-on, less on the
        // long slanted path at grazing angles.
        let glassT = pow(vec3f(0.42, 0.45, 0.46), vec3f(1.0 / max(glassNdotV, 0.30)));
        var glassRoom = vec3f(0.0);
        if (U.uGlassInterior > 0.001) {
          // (a rigid model-view: its normal matrix is the rotation, so v * M
          // turns a view-space direction back into the pane's own ship space)
          let glassRay = normalize(-glassV * object.normalMatrix);
          let roomLo = vec3f(-3.2, 1.04, -11.7);
          let roomHi = vec3f(3.2, 3.95, -4.8);
          let roomP = clamp(i.pos, roomLo + vec3f(0.001), roomHi - vec3f(0.001));
          let roomWall = select(roomLo, roomHi, glassRay >= vec3f(0.0));
          let roomT = (roomWall - roomP) / (select(vec3f(-1.0), vec3f(1.0), glassRay >= vec3f(0.0)) * max(abs(glassRay), vec3f(1e-4)));
          let roomDir = normalize(roomP + glassRay * min(roomT.x, min(roomT.y, roomT.z)) - vec3f(0.0, 2.54, -7.42));
          // A fixed ring of taps: the single-box projection bends anything that
          // stands away from the walls, so the stand-in is kept soft.
          let roomSide = normalize(cross(roomDir, vec3f(0.0, 1.0, 0.0)) + vec3f(1e-4, 0.0, 0.0));
          let roomUpV = cross(roomDir, roomSide);
          for (var tap = 0; tap < 6; tap++) {
            let a = f32(tap) * 1.0471976;
            let d = normalize(roomDir + (roomSide * cos(a) + roomUpV * sin(a)) * (0.016 + 0.014 * f32(tap % 2)));
            let uv = vec2f(atan2(d.z, d.x) * 0.15915494 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31830989 + 0.5);
            let tapColor = textureSampleLevel(cockpitPano, cockpitPanoSampler, uv, 0.0).rgb;
            // Lamps would otherwise print as white bars; the eye sees a lit room.
            glassRoom += tapColor / (vec3f(1.0) + tapColor * 0.9);
          }
          // (the panorama is baked brighter than the graphite deck renders)
          glassRoom *= 0.1667 * 0.30 * U.uGlassInterior;
        }
        // ShipView fades the coat out (from 0.8) as the eye passes through it.
        let glassFade = saturate(U.opacity / 0.8);
        let glassThrough = dot(glassT, vec3f(0.3333)) * (1.0 - glassF) * (1.0 - U.uGlassInterior);
        glassOut = vec4f((glassMirror + glassRoom * glassT * (1.0 - glassF)) * glassFade, glassFade * (1.0 - glassThrough));
        // The far panes, seen through the canopy from outside: they only take
        // their share of the light a second time.
        if (U.uGlassBack > 0.5) {
          let backT = pow(vec3f(0.42, 0.45, 0.46), vec3f(1.0 / max(abs(dot(normal, glassV)), 0.30)));
          glassOut = vec4f(vec3f(0.0), glassFade * (1.0 - U.uGlassInterior) * (1.0 - dot(backT, vec3f(0.3333))));
        }
      `;

export const LAMP_GAIN = {
  lampCyan: 'emissiveGain = 0.30 + 0.70 * pow(0.5 + 0.5 * sin(vShipLampPos.z * 5.0 - U.uShipTime * 3.2), 3.0);',
  btnAmber: `var h = fract(sin(dot(floor(vShipLampPos * 40.0), vec3f(12.9898, 78.233, 37.719))) * 43758.5453);
    emissiveGain = mix(1.0, step(0.45, fract(U.uShipTime * (0.5 + h) + h)), step(0.55, h));`,
  btnGreen: `var h = fract(sin(dot(floor(vShipLampPos * 40.0), vec3f(39.346, 11.135, 83.155))) * 43758.5453);
    emissiveGain = mix(1.0, 0.35 + 0.65 * step(0.2, fract(U.uShipTime * (1.5 + 3.0 * h) + h)), step(0.8, h));`,
};
