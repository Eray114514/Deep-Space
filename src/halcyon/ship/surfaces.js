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
import { webgpuPort } from '../../webgpu/registry.js';
import { contactZones, finishDetail } from './finish-detail.js';
import { skinColor, skinFunctions, skinNormal } from './skin.js';
import { berthUniforms, berthGLSL, berthFunctions, exteriorFinish } from './exterior-light.js';

/* tint: panel-to-panel albedo spread.  rough: panel-to-panel gloss spread.
   grime: streaking and blotch depth.  noise: sub-panel gloss breakup.
   tile: thermal-tile grid pitch in metres (0 = none).
   panels / plates: strength of the lap joints and of the tilt between plates.
   tiles: insulation tiles wherever the skin faces the entry flow (see skin.js).
   relief: the micro-surface a hand would feel (see RELIEF).
   wear: how readily the finish chips on proud edges (paint attribute A is
   baked convexity); bare / bareMetal: what shows through when it does. */
const PRIMER = [0.30, 0.31, 0.32], ALLOY = [0.56, 0.58, 0.62];
const FINISH = {
  'spine-cooler': { planetDiffuse: true, tint: 0.025, rough: 0.07, grime: 0.045, noise: 0.05, environment: 0.76 },
  'basalt-lacquer': { environment: 0.46, diffuseEnvironment: 0.060, coated: true, side: THREE.DoubleSide, tint: 0.10, rough: 0.12, grime: 0.07, noise: 0.06, coat: 0.86, coatRough: 0.155, relief: 'airframe', roughOverride: 0.36, metalOverride: 0.80, wear: 0.12, bare: PRIMER, panels: 0.53, plates: 0.8, colorBoost: 4.6 },
  'graphite-satin': { environment: 0.32, diffuseEnvironment: 0.08, coated: true, side: THREE.DoubleSide, tint: 0.17, rough: 0.12, grime: 0.09, noise: 0.07, coat: 0.47, coatRough: 0.215, roughOverride: 0.37, metalOverride: 0.86, wear: 0.14, bare: ALLOY, bareMetal: 0.85, panels: 0.42, plates: 1, relief: 'airframe', colorBoost: 5.5 },
  'carbon-laminate': { environment: 0.42, diffuseEnvironment: 0.055, coated: true, side: THREE.DoubleSide, tint: 0.04, rough: 0.06, grime: 0.05, noise: 0.04, coat: 0.8, coatRough: 0.14, roughOverride: 0.50, metalOverride: 0.015, relief: 'weave', colorBoost: 1.6 },
  'hot-ceramic': { planetDiffuse: true, tint: 0.14, rough: 0.14, grime: 0.22, noise: 0.14, environment: 0.29, roughOverride: 0.465, metalOverride: 0.14, relief: 'anodized', panels: 0.52, plates: 0.7, tiles: true, colorBoost: 0.62 },
  'blasted-titanium': { tint: 0.04, rough: 0.09, grime: 0.09, noise: 0.06, environment: 0.92, relief: 'brushed', wear: 0.18, metalOverride: 0.91, roughOverride: 0.30 },
  'machined-nickel': { planetDiffuse: true, tint: 0.035, rough: 0.09, grime: 0.04, noise: 0.05, environment: 1.05, relief: 'brushed', wear: 0.11, temper: 0.12, metalOverride: 0.94, roughOverride: 0.235 },
  'heat-shield': { planetDiffuse: true, coat: 0.055, coatRough: 0.39, tint: 0.08, rough: 0.12, grime: 0.09, noise: 0.09, environment: 0.69, relief: 'anodized', wear: 0.14, metalOverride: 0.88, roughOverride: 0.32, colorBoost: 1.7 },
  'thermal-bronze': { planetDiffuse: true, tint: 0.07, rough: 0.12, grime: 0.13, noise: 0.07, environment: 0.82, relief: 'brushed', wear: 0.12, temper: 0.17, metalOverride: 0.88, roughOverride: 0.34 },
  'entry-ablator': { coated: true, coat: 0.12, coatRough: 0.39, diffuseEnvironment: 0.08, tint: 0.48, rough: 0.21, grime: 0.24, noise: 0.14, environment: 0.38, relief: 'airframe', panels: 0.46, plates: 0.6, tiles: true, wear: 0.11, bare: PRIMER },
  'survey-optic': { planetDiffuse: true, tint: 0.02, rough: 0.03, grime: 0.03, noise: 0.02, coat: 0.95, coatRough: 0.065, colorBoost: 1.24, environment: 0.87 },
  'service-graphite': { tint: 0.04, rough: 0.05, grime: 0.06, noise: 0.04, environment: 0.74 },
  'service-ink': { tint: 0.02, rough: 0.03, grime: 0.07, noise: 0.02, side: THREE.DoubleSide },
  'safety-ochre': { tint: 0.03, rough: 0.04, grime: 0.09, noise: 0.03, side: THREE.DoubleSide },

  hull:        { tint: 0.14, rough: 0.16, grime: 0.20, noise: 0.11, coat: 0.68, coatRough: 0.14, relief: 'sheet', wear: 0.48, bare: ALLOY, bareMetal: 0.85, panels: 0.95, metalOverride: 0.24, roughOverride: 0.32 },
  hullGrey:    { tint: 0.14, rough: 0.14, grime: 0.18, noise: 0.11, coat: 0.55, coatRough: 0.16, relief: 'sheet', wear: 0.75, bare: ALLOY, bareMetal: 0.90, panels: 0.90, metalOverride: 0.42, roughOverride: 0.34 },
  hullDark:    { tint: 0.30, rough: 0.16, grime: 0.14, noise: 0.08, tile: 0.16, wear: 0.5, bare: [0.15, 0.15, 0.16], bareMetal: 0 },
  accent:      { tint: 0.12, rough: 0.13, grime: 0.22, noise: 0.11, coat: 0.84, coatRough: 0.11, relief: 'sheet', wear: 0.86, bare: ALLOY, bareMetal: 0.92, panels: 0.88, metalOverride: 0.76, roughOverride: 0.26, colorBoost: 1.18 },
  trim:        { tint: 0.10, rough: 0.10, grime: 0.08, noise: 0.09, relief: 'brushed', wear: 0.82, bare: ALLOY, bareMetal: 0.95, metalOverride: 0.90, roughOverride: 0.26, colorBoost: 1.55 },
  trimTwoSided: { tint: 0.0, rough: 0.0, grime: 0.0, noise: 0.06, side: THREE.DoubleSide },
  decal:       { tint: 0.0, rough: 0.0, grime: 0.20, noise: 0.08, offset: true, side: THREE.DoubleSide },
  decalLight:  { tint: 0.0, rough: 0.0, grime: 0.30, noise: 0.08, offset: true, side: THREE.DoubleSide },
  cap:         { tint: 0.0, rough: 0.0, grime: 0.12, noise: 0.10, relief: 'anodized', metalOverride: 0.78, roughOverride: 0.36, colorBoost: 1.35 },
  metal:       { tint: 0.11, rough: 0.14, grime: 0.12, noise: 0.15, relief: 'brushed', wear: 0.52, bare: [0.68, 0.70, 0.74], bareMetal: 1, panels: 0.65, metalOverride: 0.94, roughOverride: 0.27, colorBoost: 1.24 },
  metalDark:   { tint: 0.14, rough: 0.14, grime: 0.14, noise: 0.15, relief: 'brushed', interiorRelief: 'anodized', wear: 0.92, bare: [0.58, 0.60, 0.65], bareMetal: 1, panels: 0.55, metalOverride: 0.90, roughOverride: 0.30, colorBoost: 1.85 },
  heat:        { tint: 0.28, rough: 0.15, grime: 0.20, noise: 0.16, relief: 'brushed', wear: 0.45, bare: [0.62, 0.54, 0.46], bareMetal: 1, temper: 0.36, panels: 0.45, metalOverride: 0.96, roughOverride: 0.24, colorBoost: 1.15 },
  chrome:      { tint: 0.0, rough: 0.0, grime: 0.03, noise: 0.04, metalOverride: 1.0, roughOverride: 0.10 },
  rubber:      { tint: 0.0, rough: 0.0, grime: 0.08, noise: 0.06, relief: 'ribs' },
  // interior & cockpit aerospace hardware
  panelWhite:  { tint: 0.10, rough: 0.10, grime: 0.09, noise: 0.08, relief: 'quilt', wear: 0.35, bare: PRIMER, bareMetal: 0 },
  panelGrey:   { tint: 0.12, rough: 0.11, grime: 0.08, noise: 0.10, relief: 'anodized', wear: 0.85, bare: [0.64, 0.66, 0.70], bareMetal: 0.95, metalOverride: 0.84, roughOverride: 0.30, colorBoost: 1.10 },
  panelDark:   { tint: 0.14, rough: 0.12, grime: 0.06, noise: 0.11, relief: 'anodized', wear: 0.92, bare: [0.54, 0.57, 0.62], bareMetal: 0.95, metalOverride: 0.80, roughOverride: 0.35, colorBoost: 1.58 },
  deck:        { tint: 0.14, rough: 0.16, grime: 0.24, noise: 0.18, relief: 'studs', wear: 0.9, bare: [0.58, 0.59, 0.62], bareMetal: 1, metalOverride: 0.78, roughOverride: 0.44 },
  deckMat:     { tint: 0.06, rough: 0.04, grime: 0.14, noise: 0.08, relief: 'ribs' },
  fabric:      { tint: 0.0, rough: 0.0, grime: 0.0, noise: 0.05, relief: 'weave' },
  fabricOrange: { tint: 0.0, rough: 0.0, grime: 0.08, noise: 0.06, relief: 'weave' },
  cushion:     { tint: 0.0, rough: 0.0, grime: 0.06, noise: 0.08, relief: 'leather' },
  paintYellow: { tint: 0.0, rough: 0.0, grime: 0.22, noise: 0.10, coat: 0.58, coatRough: 0.17, relief: 'sheet', wear: 0.35, bare: ALLOY, bareMetal: 0.85 },
  crateGrey:   { tint: 0.30, rough: 0.14, grime: 0.24, noise: 0.14, relief: 'anodized', wear: 1.0, bare: ALLOY, bareMetal: 0.9, metalOverride: 0.55, roughOverride: 0.42 },
  crateOrange: { tint: 0.24, rough: 0.14, grime: 0.24, noise: 0.14, relief: 'anodized', wear: 1.0, bare: ALLOY, bareMetal: 0.9 },
};

/* Micro-relief as a height field in metres over p (the surface's own plane,
   metres) or P (object space).  `span` is the feature size: the bump fades
   out smoothly before aliasing, while complementary roughness grain stays
   readable at mid-distance so large panels never devolve into flat clay. */
const RELIEF = {
  // Shallow rolled sheet distortion and fine lengthwise finishing marks.
  airframe: { span: 0.72, glsl: 'shipNoise(P * vec3(2.5, 2.5, 1.3)) * 0.0021', roughGrain: '(shipNoise(P * vec3(56.0, 56.0, 6.0)) - 0.5) * 0.16' },
  peel:     { span: 0.018, glsl: '(shipNoise(P * 145.0) * 0.65 + shipNoise(P * 320.0) * 0.35) * 0.00024' },
  sheet:    { span: 0.55,  glsl: 'shipNoise(P * 2.15 + vec3(vShipPaint.r * 9.3, vShipPaint.r * 4.7, 1.9)) * 0.00175 + shipNoise(P * 140.0) * 0.00014 * (1.0 - smoothstep(0.003, 0.014, shipFootprint))' },
  anodized: { span: 0.022, glsl: '(shipNoise(P * 115.0) * 0.58 + shipNoise(P * 285.0) * 0.42) * 0.00040', roughGrain: '(shipNoise(P * 78.0) - 0.5) * 0.11 + (shipNoise(P * 19.0) - 0.5) * 0.06' },
  brushed:  { span: 0.028, glsl: '(shipNoise(vec3(p.x * 16.0, p.y * 230.0, 1.7)) * 0.62 + shipNoise(vec3(p.x * 42.0, p.y * 510.0, 4.1)) * 0.38) * 0.000115', roughGrain: '(shipNoise(vec3(p.x * 12.0, p.y * 140.0, 2.3)) - 0.5) * 0.075' },
  weave:    { span: 0.004, glsl: 'sin(p.x * 2094.0) * sin(p.y * 2094.0) * 0.00026' },
  leather:  { span: 0.010, glsl: '(shipNoise(P * 210.0) + 0.5 * shipNoise(P * 540.0)) * 0.00050' },
  ribs:     { span: 0.014, glsl: '(0.5 + 0.5 * sin(p.x * 523.6)) * 0.00075' },
  studs:    { span: 0.055, glsl: 'shipStuds(p)' },
  quilt:    { span: 0.26,  glsl: 'shipQuilt(p)' },
  /* Smooth satin finish: no micro-grain at all. What a smooth panel shows is
     its reflection; only broad, faint wipe marks and handling smudges vary
     the gloss, at a scale that still reads from the pilot's seat. */
  satin:    { span: 0.001, glsl: '0.0', smudge: '(shipNoise(P * 1.1) - 0.5) * 0.09 + (shipNoise(P * 4.3 + 7.1) - 0.5) * 0.05 + pow(shipNoise(vec3(P.x * 2.0, P.y * 11.0, P.z * 2.0) + 3.3), 3.0) * 0.07' },
};
/* Inside the ship the dark hardware is either bare metal or a coated paint,
   never a dark "metal" with an 11% reflectance (which only exists as plastic).
   inside: { color, metalness, roughness, clearcoat?, clearcoatRoughness?, spec } */
const SATIN = { relief: 'satin', interiorRelief: 'satin', rough: 0.03, noise: 0.025, grime: 0.03, wear: 0.12, tint: 0.04 };
FINISH.trim.inside = { color: [0.40, 0.41, 0.43], metalness: 1, roughness: 0.2, spec: SATIN };          // gunmetal frames and struts
FINISH.metalDark.inside = { color: [0.30, 0.305, 0.32], metalness: 1, roughness: 0.26, spec: SATIN };   // gunmetal mechanical
FINISH.metal.inside = { color: [0.56, 0.56, 0.57], metalness: 1, roughness: 0.2, spec: SATIN };         // bare titanium
/* Brushed stainless for the galley counter: a wide flat sheet at mirror gloss only shows the room probe's texels. */
FINISH.habSteel = { ...FINISH.metal, inside: { color: [0.42, 0.43, 0.44], metalness: 1, roughness: 0.46, spec: SATIN } };
FINISH.panelGrey.inside = { color: [0.15, 0.155, 0.165], metalness: 0, roughness: 0.42, clearcoat: 0.35, clearcoatRoughness: 0.32, spec: SATIN };   // satin grey paint
FINISH.panelDark.inside = { color: [0.022, 0.024, 0.027], metalness: 0, roughness: 0.62, clearcoat: 0.7, clearcoatRoughness: 0.3, spec: SATIN }; // satin black anti-glare
FINISH['ceramic-print'] = FINISH.hull;
// Console legend sheets (tools/blender/halcyon/avionics_plates.py): integrally
// lit, so the light ink glows faintly and the panels stay readable in the dark.
FINISH['avionics-print'] = { tint: 0, rough: 0, grime: 0, noise: 0.02, backlit: 0.10 };
FINISH['Survey optics'] = { tint: 0, rough: 0, grime: 0.02, noise: 0.02, coat: 1.0, coatRough: 0.03, metalOverride: 0.86, roughOverride: 0.06 };
FINISH.bellInner = { tint: 0, rough: 0, grime: 0.1, noise: 0.12, relief: 'brushed', glow: true, metalOverride: 0.94, roughOverride: 0.28 };
FINISH.foliage = { tint: 0.15, rough: 0.08, grime: 0, noise: 0.05, side: THREE.DoubleSide };
FINISH.linen = { tint: 0.05, rough: 0.04, grime: 0.06, noise: 0.08, relief: 'weave' };
FINISH['core-basalt'] = { tint: 0, rough: 0.1, grime: 0, noise: 0.21, core: true, relief: 'leather' };
FINISH['equipment-enamel'] = { tint: 0.06, rough: 0.07, grime: 0.035, noise: 0.08, coat: 0.45, coatRough: 0.18, relief: 'anodized', metalOverride: 0.48, roughOverride: 0.34 };
FINISH['Bamboo composite'] = { tint: 0.06, rough: 0.12, grime: 0.02, noise: 0.10, laminate: true };
// Interior surfacing: deck plates, wall panels and ceiling (tools/blender/halcyon/surfacing.py).
// Their grain and relief come from the detail textures (DETAIL below), so the procedural relief stays off.
FINISH.deckPlate = { tint: 0.22, rough: 0.10, grime: 0.10, noise: 0.06, wear: 0.4, bare: [0.52, 0.54, 0.57], bareMetal: 0.9 };
FINISH.deckRunner = { ...FINISH.deckPlate, tint: 0.14 };
FINISH.deckTread = { tint: 0.16, rough: 0.10, grime: 0.16, noise: 0.08, wear: 0.6, bare: [0.66, 0.68, 0.71], bareMetal: 1 };
FINISH.wallPanel = { tint: 0.08, rough: 0.06, grime: 0.04, noise: 0.05, wear: 0.25, bare: PRIMER, bareMetal: 0 };
FINISH.wallSoft = { tint: 0.06, rough: 0.05, grime: 0.03, noise: 0.05 };
FINISH.ceilingPanel = { tint: 0.06, rough: 0.04, grime: 0.02, noise: 0.04 };
// Habitation deck (tools/blender/halcyon/habitation.py): graphite panels and dark frames,
// charcoal wool pads, walnut joinery and saddle leather. Grain comes from the detail textures.
FINISH.habPanel = { tint: 0.10, rough: 0.07, grime: 0.04, noise: 0.05, wear: 0.22, bare: PRIMER, bareMetal: 0 };
FINISH.habCabinet = { tint: 0.06, rough: 0.06, grime: 0.03, noise: 0.04, wear: 0.10, bare: PRIMER, bareMetal: 0 };
FINISH.habFrame = { tint: 0.06, rough: 0.08, grime: 0.05, noise: 0.05, wear: 0.15, bare: [0.50, 0.52, 0.56], bareMetal: 0.95 };
FINISH.habFabric = { tint: 0.07, rough: 0.03, grime: 0.02, noise: 0.03 };
FINISH.habHeadliner = { tint: 0.06, rough: 0.03, grime: 0.02, noise: 0.03 };
FINISH.habDeck = { tint: 0.20, rough: 0.10, grime: 0.12, noise: 0.07, wear: 0.4, bare: [0.52, 0.54, 0.57], bareMetal: 0.9 };
FINISH.habCarpet = { tint: 0, rough: 0, grime: 0.05, noise: 0.03 };
FINISH.habWood = { tint: 0.10, rough: 0.08, grime: 0.02, noise: 0.05,
  inside: { color: [0.205, 0.091, 0.034], metalness: 0, roughness: 0.42, clearcoat: 0.45, clearcoatRoughness: 0.22, spec: {} } };
FINISH.habLeather = { tint: 0.06, rough: 0.06, grime: 0.04, noise: 0.06 };
FINISH.habLinen = { tint: 0.04, rough: 0.03, grime: 0.02, noise: 0.03 };
FINISH.habBlanket = { tint: 0.05, rough: 0.03, grime: 0.02, noise: 0.03 };
FINISH.habThrow = { tint: 0.05, rough: 0.03, grime: 0.02, noise: 0.04 };
FINISH.panelWhite.interiorRelief = 'anodized';   // the quilt reads as a dropped-ceiling grid inside
const DEFAULT_FINISH = { tint: 0.1, rough: 0.1, grime: 0.1, noise: 0.08 };

/* Interior palette, graphite with an ice-blue accent (user-approved 2026-12-04):
   sRGB colour, roughness, metalness. Only the cabin and flight-deck clones take
   it; the same material names outside the hull keep their exterior finish. */
const INTERIOR_PALETTE = {
  panelWhite: ['5b5e62', 0.55, 0.05], hull: ['4b4e52', 0.5, 0.1], panelGrey: ['3a3d40', 0.5, 0.05],
  panelDark: ['1d1f22', 0.6, 0], deckMat: ['232527', 0.9, 0], metalDark: ['5c5f63', 0.34, 1],
  metal: ['8e9196', 0.28, 1], trim: ['6c6f74', 0.3, 1], fabric: ['33373c', 0.88, 0], linen: ['80848a', 0.8, 0],
  'equipment-enamel': ['2a2d31', 0.42, 0.3], accent: ['5d8497', 0.3, 0.6], 'Bamboo composite': ['2b2d31', 0.5, 0.1],
  crateGrey: ['4e5256', 0.45, 0.5], cushion: ['26282b', 0.9, 0], rubber: ['141618', 0.6, 0],
  crateOrange: ['b8562a', 0.8, 0.1], fabricOrange: ['b8562a', 0.9, 0],
  deckPlate: ['55595e', 0.62, 0.15], deckRunner: ['303338', 0.58, 0.15], deckTread: ['6a6e73', 0.42, 0.9],
  wallPanel: ['767a80', 0.5, 0.05], wallSoft: ['343d45', 0.87, 0], ceilingPanel: ['8d9196', 0.72, 0],
  // habitation deck
  habPanel: ['383b40', 0.52, 0], habCabinet: ['2a2c30', 0.45, 0], habFrame: ['2f3136', 0.5, 0.6], habFabric: ['3c3a3b', 0.92, 0],
  habHeadliner: ['4a4947', 0.95, 0], habDeck: ['34363a', 0.6, 0.15], habCarpet: ['2b2927', 0.98, 0],
  habSteel: ['7c7f84', 0.46, 1], habWood: ['5c3d28', 0.42, 0], habLeather: ['5f3a26', 0.55, 0], habLinen: ['b9b3a6', 0.9, 0], habBlanket: ['3a3b3f', 0.95, 0], habThrow: ['6b3628', 0.95, 0],
};
/* Scanned surface detail (assets/halcyon/surfacing, CC0): [set, metres per repeat,
   normal strength]. The detail map is grey with a mean of 0.8, so the colour is
   lifted to compensate. Needs the 'Metric' UVs the surfacing builder writes. */
const DETAIL = {
  deckPlate: ['deck-coating', 0.9, 0.8], deckRunner: ['deck-coating', 0.9, 0.8],
  deckTread: ['tread-plate', 0.55, 1.0], wallPanel: ['panel-satin', 1.2, 0.5],
  wallSoft: ['wall-weave', 0.56, 1.0], ceilingPanel: ['ceiling-matte', 1.0, 0.5],
  habPanel: ['panel-satin', 1.2, 0.5], habCabinet: ['panel-satin', 0.9, 0.4], habFabric: ['wall-weave', 0.42, 1.0], habHeadliner: ['wall-weave', 0.55, 0.8],
  habDeck: ['deck-coating', 0.9, 0.8], habCarpet: ['carpet-loop', 0.7, 1.0], habWood: ['walnut', 0.9, 0.35],
  habLeather: ['leather-pad', 0.4, 0.9], habLinen: ['linen-weave', 0.35, 0.8], habBlanket: ['wall-weave', 0.6, 1.0], habThrow: ['wall-weave', 0.5, 1.0],
};
const DETAIL_MEAN = 0.8;
const detailLoader = new THREE.TextureLoader();
const detailTextures = new Map();
export function detailTexture(set, kind, size) {
  const key = `${set}|${kind}|${size}`;
  if (!detailTextures.has(key)) {
    const texture = detailLoader.load(`/assets/halcyon/surfacing/${set}-${kind}.jpg`);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(1 / size, 1 / size);
    texture.anisotropy = 8;
    if (kind === 'detail') texture.colorSpace = THREE.SRGBColorSpace;
    detailTextures.set(key, texture);
  }
  return detailTextures.get(key);
}

// Linear data, unlike the colour detail maps. Mirroring keeps the cropped
// plate continuous across repeats. Only the participating surfaces bind it.
let grain;
export function finishTexture() {
  if (!grain) {
    grain = detailLoader.load('/assets/halcyon/surfacing/finish-grain.jpg');
    grain.wrapS = grain.wrapT = THREE.MirroredRepeatWrapping;
    grain.anisotropy = 4;
  }
  return grain;
}

/* display intensities: the file's values are tuned as Cycles light sources */
const EMISSIVE = {
  'boarding-strip': 0.06,
  'ion-liner': 0.72,
  'position-port': 1.7, 'position-starboard': 1.7, 'drive-slit': 1.40, 'radiator-core': 0.65, lampWarm: 1.26, lampCool: 1.24, lampAmber: 2.6, lampCyan: 1.5, lampStrip: 2.2,
  lampNeutral: 1.5, lampHab: 1.6, lampGuide: 0.9, lampWhite: 4.0, lampRed: 5.0, lampGreen: 5.0, strobe: 0.05,
  btnGreen: 1.8, btnAmber: 1.8, btnWhite: 1.8, engineCore: 3.2, screen: 1.0,
};

/* Sky / ground / planetshine / sun radiance shared by every ship surface and
   cockpit glass. Driven each frame from the unified LightingFrame so exterior
   metals, canopy glass, and cockpit hardware all respond live to the exact
   planet, sky, sunset, star, or deep-space void outside the ship. */
export const shipEngine = { uShipEnginePower: { value: 0.1 }, uShipTime: { value: 0 } };

export const shipAmbient = {
  ...berthUniforms,
  uShipHemiUp: { value: new THREE.Vector3(0, 1, 0) },
  uShipHemiSky: { value: new THREE.Color(0.02, 0.025, 0.035) },
  uShipHemiGround: { value: new THREE.Color(0.01, 0.01, 0.012) },
  uShipSunDirWorld: { value: new THREE.Vector3(0.4, 0.7, 0.5) },
  uShipSunColor: { value: new THREE.Color(0, 0, 0) },
  uShipPlanetDirWorld: { value: new THREE.Vector3(0, -1, 0) },
  uShipPlanetColor: { value: new THREE.Color(0, 0, 0) },
  /* light the nearby planet throws back onto the hull's paint (radiance per unit albedo) */
  uShipPlanetFill: { value: new THREE.Color(0, 0, 0) },
  /* cosine of the nearest planet's angular radius seen from the ship (>1: none) */
  uShipPlanetCos: { value: 1.01 },
  uHullAir: { value: 0 },
  uShipWinSky: { value: new THREE.Color(0.01, 0.015, 0.022) },
  uShipUpWorld: { value: new THREE.Vector3(0, 1, 0) },
  uShipFwdWorld: { value: new THREE.Vector3(0, 0, -1) },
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
/* Compact GGX specular microfacet lobe for live exterior window/planetshine
   metallic reflections without relying on internal Three.js BSDF signatures. */
vec3 shipSpecGGX(vec3 N, vec3 V, vec3 L, float rough, vec3 F0) {
  float NdotL = max(dot(N, L), 0.0);
  if (NdotL <= 0.0001) return vec3(0.0);
  float NdotV = max(dot(N, V), 0.001);
  vec3 H = normalize(V + L);
  float NdotH = max(dot(N, H), 0.0);
  float VdotH = max(dot(V, H), 0.0);
  float a = max(rough * rough, 0.006);
  float a2 = a * a;
  float denom = NdotH * NdotH * (a2 - 1.0) + 1.0;
  float D = a2 / (3.14159265 * denom * denom + 1e-5);
  float k = (rough + 1.0);
  k = (k * k) * 0.125;
  float G = (NdotV / (NdotV * (1.0 - k) + k)) * (NdotL / (NdotL * (1.0 - k) + k));
  vec3 F = F0 + (1.0 - F0) * pow(1.0 - VdotH, 5.0);
  return (D * G * F) / (4.0 * NdotV * NdotL + 1e-4) * NdotL;
}
`;

// r188 accumulates the environment into the same irradiance as hemisphere,
// ambient and light maps. Attenuate only the coated hull's diffuse PMREM.
function coatedLightMaps(spec) {
  const maps = THREE.ShaderChunk.lights_fragment_maps;
  const sample = 'getIBLIrradiance( geometryNormal )';
  if (!maps.includes(sample)) throw new Error('HALCYON diffuse PMREM hook missing');
  return maps.replace(sample, `${glsl(spec.diffuseEnvironment / spec.environment)} * ${sample}`);
}

function install(material, spec, name) {
  const contact = contactZones[name.replace(/-foil$/, '')];
  if (contact) spec = { ...spec, contact };
  const tile = spec.tile ? 2 / spec.tile : 0;   // uv is metres / 2
  const panels = !spec.interior && spec.panels ? spec.panels : 0;
  const reliefKey = (spec.interior && spec.interiorRelief) ? spec.interiorRelief : spec.relief;
  const relief = RELIEF[reliefKey];
  const wear = (spec.wear || 0) * (spec.interior ? 0.44 : 0.62);
  const bare = spec.bare || [0.56, 0.58, 0.62];
  const cockpitWindow = { value: 0 };
  material.userData.cockpitWindowUniform = cockpitWindow;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shipAmbient, shipEngine);
    if (spec.contact) shader.uniforms.uFinishGrain = { value: finishTexture() };
    shader.uniforms.uShipCockpitWindow = cockpitWindow;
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
uniform vec3 uShipSunDirWorld;
uniform vec3 uShipSunColor;
uniform vec3 uShipPlanetDirWorld;
uniform vec3 uShipPlanetColor;
uniform vec3 uShipPlanetFill;
uniform float uShipPlanetCos;
uniform float uHullAir;
${spec.interior ? '' : berthGLSL + '\n' + berthFunctions(false)}
// The dome, ground probe and planet disc overlap in air. Limit their
// combined cool cast on opaque finishes, leaving warm radiance intact.
vec3 hullBounce(vec3 c, float gain, float tint) {
  float y = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float cool = smoothstep(0.0, 0.24 * y + 0.0001, max(c.b, c.g) - c.r);
  return mix(c, mix(c, vec3(y), tint * cool) * gain, uHullAir);
}
uniform vec3 uShipWinSky;
uniform vec3 uShipUpWorld;
uniform vec3 uShipFwdWorld;
uniform float uShipCockpitWindow;
float shipBreakup;
float shipChip;
float shipFootprint;
float shipGroove;
float shipPanelSeam;
float shipPanelTone;
float shipPanelBump;
vec3 shipSlope;
${spec.contact ? 'uniform sampler2D uFinishGrain;' : ''}
float finishRough;
${NOISE}
${RELIEF_LIB}
${spec.interior ? '' : skinFunctions(false)}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
  {
    float tint = vShipPaint.r;
    /* detail fades out as it drops below a pixel, or it turns to sparkle */
    float footprint = length(fwidth(vShipPos));
    shipFootprint = footprint;
    finishRough = 0.0;
    shipPanelSeam = 0.0;
    shipPanelTone = 0.0;
    shipPanelBump = 0.0;
    shipSlope = vec3(0.0);
    // The cut between plates is 10 mm wide. Limit the contrast of a hit
    // to its pixel coverage once several centimetres project onto a pixel.
    shipGroove = vShipPaint.g${spec.coat && !spec.interior ? ' * min(1.0, 0.010 / max(footprint, 0.001))' : ''};
    float fineFade = 1.0 - smoothstep(0.012, 0.048, footprint);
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
    ${reliefKey === 'weave' ? `{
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
    ${reliefKey === 'airframe' ? `{
      // Dirt concentrates along lap joints and in the wake of raised fittings.
      // Use the baked occlusion, so the clean centres keep a continuous sheen.
      float film = smoothstep(0.15, 0.78, vShipPaint.b + 0.42 * (streak - 0.5));
      c *= 1.0 + (streak - 0.5) * 0.17 + (broad - 0.5) * 0.13;
      c *= mix(vec3(1.0), vec3(0.85, 0.78, 0.71), film);
      shipBreakup += (streak - 0.5) * 0.42 + film * 0.33;
    }` : ''}
    ${panels ? `{
      float pSeam, pRivet, pTone, pBump;
      shipHullPanels(vShipPos, normalize(vShipNrm), footprint, pSeam, pRivet, pTone, pBump);
      float pStr = ${glsl(panels)};
      shipPanelSeam = pSeam * pStr;
      shipPanelTone = pTone * pStr;
      shipPanelBump = pBump * pStr;
      c *= 1.0 + shipPanelTone * 0.12;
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
    ${skinColor(spec, false)}
    ${finishDetail(spec, false)}
    /* burnished chamfer wear: proud edges expose bright machined alloy */
    float chipNoise = 0.50 * shipNoise(vShipPos * 62.0)
      + 0.32 * shipNoise(vShipPos * 165.0)
      + 0.18 * shipNoise(vShipPos * 410.0);
    shipChip = ${glsl(wear)} * smoothstep(0.24, 0.54, vShipWear
      * (0.50 + 0.90 * mix(0.5, chipNoise, fineFade) + 0.40 * broad));
    c = mix(c, vec3(${bare.map(glsl).join(', ')}), shipChip);
    c *= 1.0 - shipGroove * 0.82;
    ${spec.temper ? `{
      /* heat tint: iridescent straw/violet/cobalt oxide film on hot turbine alloy */
      float band = vShipPos.z * 2.6 + broad * 1.3 + tint * 0.6;
      vec3 oxide = 0.5 + 0.5 * cos(6.2832 * (band + vec3(0.02, 0.36, 0.64)));
      c = mix(c, c * (0.42 + 1.45 * oxide), ${glsl(spec.temper)});
    }` : ''}
    /* baked contact occlusion and exhaust staining (paint B) */
    c *= 1.0 - vShipPaint.b * 0.42;
    diffuseColor.rgb = c;
  }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  {
    float microRough = 0.0;
    ${relief?.roughGrain ? `vec3 anR = abs(vShipNrm);
    vec2 p = anR.x > anR.y && anR.x > anR.z ? vShipPos.zy : (anR.y > anR.z ? vShipPos.xz : vShipPos.xy);
    vec3 P = vShipPos;
    float rFade = 1.0 - smoothstep(0.012, 0.065, shipFootprint);
    microRough = (${relief.roughGrain}) * rFade;` : ''}
    ${relief?.smudge ? `{ vec3 P = vShipPos; microRough += ${relief.smudge}; }` : ''}
    roughnessFactor = clamp(roughnessFactor + finishRough + (vShipPaint.r - 0.5) * ${glsl(spec.rough)}
      + (shipBreakup - 0.5) * ${glsl(spec.noise * 2)} + microRough + shipGroove * 0.30
      + shipPanelSeam * 0.24 + shipPanelTone * 0.09 + vShipPaint.b * 0.22, 0.055, 0.96);
    roughnessFactor = mix(roughnessFactor, 0.24, shipChip * ${glsl(spec.bareMetal || 0)});
  }`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
  metalnessFactor = mix(metalnessFactor, 1.0, shipChip * ${glsl(spec.bareMetal || 0)});`)
      .replace('#include <normal_fragment_begin>', spec.coat && !spec.interior ? `
  #include <normal_fragment_begin>
  ${skinNormal(spec)}
  vec3 facet = cross(dFdx(vViewPosition), dFdy(vViewPosition));
  normal = normalize(mix(normal, facet * inversesqrt(max(dot(facet, facet), 1e-20)), shipGroove));
  nonPerturbedNormal = normal;` : `#include <normal_fragment_begin>
  ${skinNormal(spec)}`)
      .replace('#include <normal_fragment_maps>', (relief || panels || spec.contact) ? `#include <normal_fragment_maps>
  {
    vec3 an = abs(vShipNrm);
    vec2 p = an.x > an.y && an.x > an.z ? vShipPos.zy : (an.y > an.z ? vShipPos.xz : vShipPos.xy);
    vec3 P = vShipPos;
    float hBump = shipPanelBump;
    ${relief ? `float reliefFade = 1.0 - smoothstep(${glsl(relief.span * 0.18)}, ${glsl(relief.span * 0.72)}, shipFootprint);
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
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
  {
    /* Kaplanyan-Hill Geometric Specular AA on the perturbed normal: silences
       subpixel bevel stair-stepping and 1 px specular edge shimmer on wings,
       panel seams, nozzle ribs, and diagonal cockpit struts. */
    vec3 dndu = dFdx(normal);
    vec3 dndv = dFdy(normal);
    float geomVar = clamp(dot(dndu, dndu) + dot(dndv, dndv), 0.0, 1.0);
    float specAA2 = min(geomVar * 0.36, 0.16);
    material.roughness = sqrt(clamp(material.roughness * material.roughness + specAA2, 0.003, 1.0));
    ${spec.coated ? `
    // The resin/pigment interface is nearly index matched. The air/resin
    // interface above it supplies the 4% dielectric highlight.
    material.specularColor = vec3(0.004);
    material.specularF90 = 0.08;
    material.specularColorBlended = mix(material.specularColor, diffuseColor.rgb, metalnessFactor);
    material.clearcoatRoughness += 0.09 * (vShipPaint.r - 0.5) + 0.045 * shipPanelTone
      + 0.28 * shipChip + 0.55 * finishRough + ${reliefKey === 'airframe' ? '0.16' : '0.08'} * (shipBreakup - 0.5);` : spec.tiles ? `
    // Porous silica: half the mirror strength of a solid glaze.
    material.specularColor = vec3(0.020);
    material.specularF90 = 0.62;
    material.specularColorBlended = mix(material.specularColor, diffuseColor.rgb, metalnessFactor);` : ''}
    #ifdef USE_CLEARCOAT
      material.clearcoatRoughness = sqrt(clamp(material.clearcoatRoughness * material.clearcoatRoughness + specAA2 * 0.85, 0.002, 1.0));
    #endif
  }`)
      .replace('#include <lights_fragment_maps>', spec.coated ? coatedLightMaps(spec) : '#include <lights_fragment_maps>')
      .replace('#include <lights_fragment_end>', spec.interior ? `#include <lights_fragment_end>
  if (uShipCockpitWindow > 0.5) {
    /* Live exterior radiance streaming through the wrap-around canopy glass:
       gives cockpit anodized glare shield, titanium trunnion arms, PFD yoke,
       and console bezels authentic planetshine, atmospheric sky sheen, and
       grazing solar specular highlights instead of dead dark-closet clay. */
    vec3 V = normalize(vViewPosition);
    vec3 N = normal;
    vec3 shipUpV = normalize((viewMatrix * vec4(uShipUpWorld, 0.0)).xyz);
    vec3 shipFwdV = normalize((viewMatrix * vec4(uShipFwdWorld, 0.0)).xyz);
    vec3 sunV = normalize((viewMatrix * vec4(uShipSunDirWorld, 0.0)).xyz);
    vec3 planetV = normalize((viewMatrix * vec4(uShipPlanetDirWorld, 0.0)).xyz);
    float NdotV = saturate(dot(N, V));
    vec3 R = reflect(-V, N);
    float occ = 1.0 - vShipPaint.b * 0.55;
    /* Upper/forward exposure to the glass canopy (deep under-console recesses stay shaded) */
    float skyOpen = smoothstep(-0.28, 0.65, dot(N, shipUpV) * 0.72 + dot(N, shipFwdV) * 0.48);
    vec3 F = material.specularColorBlended + (1.0 - material.specularColorBlended) * pow(1.0 - NdotV, 5.0);
    float roughAtten = mix(1.0, 0.34, material.roughness);
    /* 1) Ambient sky / planet-glow wrap from the canopy dome. Specular from
       the windows comes from the box-projected probe (gfx/probe-parallax.js),
       which knows where the glazing is, instead of a uniform sheen. */
    reflectedLight.indirectDiffuse += material.diffuseContribution * uShipWinSky * (0.14 + 0.34 * skyOpen) * occ;
    /* 2) Directional planetshine / bright horizon reflection through the windshield */
    float planetThruGlass = smoothstep(-0.35, 0.25, max(dot(uShipPlanetDirWorld, uShipFwdWorld), dot(uShipPlanetDirWorld, uShipUpWorld) * 0.85));
    if (planetThruGlass > 0.001) {
      float pDiff = max(0.0, dot(N, planetV) * 0.65 + 0.35);
      reflectedLight.indirectDiffuse += material.diffuseContribution * uShipPlanetColor * pDiff * 0.36 * planetThruGlass * occ;
    }
    /* 3) Direct star / sun sweep across cockpit hardware when star is visible through canopy */
    float sunThruGlass = smoothstep(-0.18, 0.22, max(dot(uShipSunDirWorld, uShipFwdWorld) * 0.95, dot(uShipSunDirWorld, uShipUpWorld)));
    if (sunThruGlass > 0.001) {
      float sDiff = max(0.0, dot(N, sunV));
      reflectedLight.directDiffuse += material.diffuseContribution * uShipSunColor * sDiff * 0.24 * sunThruGlass * occ;
      vec3 sSpec = shipSpecGGX(N, V, sunV, max(material.roughness, 0.16), material.specularColorBlended);
      reflectedLight.directSpecular += sSpec * uShipSunColor * 0.92 * sunThruGlass * occ;
    }
  }` : spec.coated ? `#include <lights_fragment_end>
  {
    // Resolve the nearby planetary disc across the coat lobe. The exterior
    // probe represents the lower hemisphere with averaged ground radiance.
    vec3 V = normalize(vViewPosition);
    vec3 planetV = normalize((viewMatrix * vec4(uShipPlanetDirWorld, 0.0)).xyz);
    vec3 R = reflect(-V, geometryClearcoatNormal);
    float width = 0.018 + material.clearcoatRoughness * material.clearcoatRoughness * 0.48;
    float disc = smoothstep(uShipPlanetCos - width, uShipPlanetCos + width, dot(R, planetV));
    float F = 0.04 + 0.96 * pow(1.0 - saturate(dot(geometryClearcoatNormal, V)), 5.0);
    clearcoatSpecularIndirect += uShipPlanetColor * disc * F * (1.0 - vShipPaint.b * 0.48);
    // The planet is a wide source: faces turned partly away from it still see its limb.
    float planetFill = saturate((dot(normal, planetV) + 0.35) / 1.35);
    reflectedLight.indirectDiffuse += material.diffuseContribution * uShipPlanetFill * planetFill
      * (1.0 - shipGroove * 0.72) * (1.0 - vShipPaint.b * 0.48);
  }` : `#include <lights_fragment_end>
  {
    vec3 V = normalize(vViewPosition);
    vec3 N = normal;
    vec3 R = reflect(-V, N);
    float NdotV = saturate(dot(N, V));
    vec3 hemiUp = normalize((viewMatrix * vec4(uShipHemiUp, 0.0)).xyz);
    float occ = (1.0 - shipGroove * 0.72) * (1.0 - vShipPaint.b * 0.48);
    float hemiDiff = dot(N, hemiUp) * 0.5 + 0.5;
    float hemiSpec = smoothstep(-0.35, 0.45, dot(R, hemiUp));
    vec3 diffIrr = mix(uShipHemiGround, uShipHemiSky, hemiDiff) * occ;
    vec3 specIrr = mix(uShipHemiGround, uShipHemiSky, hemiSpec) * occ;
    /* Physically separate dielectric diffuse from metallic Fresnel specular
       (material.diffuseContribution = albedo * (1 - metalness), never full albedo!) */
    reflectedLight.indirectDiffuse += diffIrr * BRDF_Lambert(material.diffuseContribution);
    vec3 F = material.specularColorBlended + (1.0 - material.specularColorBlended) * pow(1.0 - NdotV, 5.0);
    float roughAtten = mix(1.05, 0.28, material.roughness);
    reflectedLight.indirectSpecular += specIrr * F * roughAtten * 0.95;
    /* Directional planetary albedo reflection on exterior hull bevels & nacelles */
    vec3 planetV = normalize((viewMatrix * vec4(uShipPlanetDirWorld, 0.0)).xyz);
    ${spec.planetDiffuse ? `float planetDiffuse = saturate((dot(N, planetV) + 0.35) / 1.35);
    reflectedLight.indirectDiffuse += material.diffuseContribution * uShipPlanetFill * planetDiffuse * occ;` : ''}
    float pBroad = pow(saturate(dot(R, planetV) * 0.5 + 0.5), mix(9.0, 2.2, material.roughness));
    reflectedLight.indirectSpecular += uShipPlanetColor * F * pBroad * roughAtten * 0.55 * occ;
    #ifdef USE_CLEARCOAT
      float ccNdotV = saturate(dot(geometryClearcoatNormal, V));
      float ccFresnel = 0.04 + 0.96 * pow(1.0 - ccNdotV, 5.0);
      vec3 ccR = reflect(-V, geometryClearcoatNormal);
      float ccHemi = smoothstep(-0.30, 0.40, dot(ccR, hemiUp));
      vec3 ccEnv = mix(uShipHemiGround, uShipHemiSky, ccHemi) + uShipPlanetColor * pow(saturate(dot(ccR, planetV) * 0.5 + 0.5), 6.0) * 0.48;
      clearcoatSpecularIndirect += ccEnv * ccFresnel * (1.0 - material.clearcoatRoughness * 0.55) * 0.85 * occ;
    #endif
  }`);
    if (!spec.interior) {
      shader.fragmentShader = shader.fragmentShader.replace('#include <aomap_fragment>', `
  reflectedLight.indirectDiffuse = hullBounce(reflectedLight.indirectDiffuse, 0.78, 0.57);
  reflectedLight.indirectSpecular = hullBounce(reflectedLight.indirectSpecular, 0.56, 0.62);
  #ifdef USE_CLEARCOAT
    clearcoatSpecularIndirect = hullBounce(clearcoatSpecularIndirect, 0.72, 0.43);
  #endif
  ${exteriorFinish(false, !!spec.coat)}
  #include <aomap_fragment>`);
    }
  };
  material.customProgramCacheKey = () => `halcyon-surface-22|${name}|${JSON.stringify(spec)}`;
  /* three's Material.clone() does not carry onBeforeCompile, and the ship's
     radiance zones clone every interior material — keep the finish on the copy */
  const baseClone = Object.getPrototypeOf(material).clone;
  material.clone = function cloneSurface() {
    const copy = baseClone.call(this);
    /* the only clones are the cabin and flight-deck zones, and a sealed
       cabin has no sky: its light is the baked irradiance instead */
    const inside = spec.inside;
    if (inside) {
      copy.color.setRGB(...inside.color);
      copy.metalness = inside.metalness;
      copy.roughness = inside.roughness;
      if (copy.isMeshPhysicalMaterial) {
        copy.clearcoat = inside.clearcoat ?? 0;
        copy.clearcoatRoughness = inside.clearcoatRoughness ?? 0.2;
      }
    }
    const palette = INTERIOR_PALETTE[name];
    if (palette) {
      copy.color.set('#' + palette[0]);
      copy.roughness = palette[1];
      copy.metalness = palette[2];
    }
    const detail = DETAIL[name];
    if (detail) {
      const [set, size, strength] = detail;
      copy.map = detailTexture(set, 'detail', size);
      copy.normalMap = detailTexture(set, 'normal', size);
      copy.normalScale.set(strength, strength);
      copy.color.multiplyScalar(1 / DETAIL_MEAN);
    }
    install(copy, { ...spec, ...(inside?.spec || {}), interior: true }, name);
    return copy;
  };
  webgpuPort('ship-surface')?.(material, spec);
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
  if (!body) return webgpuPort('ship-surface')?.(material, null, name) || material;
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
  webgpuPort('ship-surface')?.(material, null, name);
  return material;
}

/**
 * Turn the file's carrier materials into game surfaces, one per name.
 * @returns {(source: THREE.Material, wing?: boolean) => THREE.Material}
 */
export function createSurfaceLibrary() {
  const byName = new Map();
  const resolve = (source, wing = false) => {
    const onFoil = wing && FINISH[source.name]?.coated;
    const name = onFoil ? source.name + '-foil' : source.name;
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
      const finish = FINISH[source.name] || DEFAULT_FINISH;
      // A low-gloss erosion coat covers the movable foil skins.
      const spec = onFoil ? {
        ...finish, coat: 0.10, coatRough: 0.52, roughOverride: 0.73, noise: finish.noise * 0.52,
      } : finish;
      /* gloss paint is a clear lacquer over pigment: the coat is what gives
         a white hull a hard star highlight instead of a chalky one */
      material = spec.coat || spec.inside?.clearcoat
        ? new THREE.MeshPhysicalMaterial({ clearcoat: spec.coat || 0, clearcoatRoughness: spec.coatRough ?? 0.16 })
        : new THREE.MeshStandardMaterial();
      material.name = name;
      material.color.copy(source.color);
      if (spec.colorBoost) material.color.multiplyScalar(spec.colorBoost);
      material.map = source.map;
      if (spec.backlit && source.map) {
        material.emissiveMap = source.map;
        material.emissive.setRGB(1.0, 0.93, 0.82);
        material.emissiveIntensity = spec.backlit;
        material.userData.backlit = spec.backlit;      // Ship.updateLighting raises it at night
      }
      material.normalMap = source.normalMap;
      if (source.normalMap) material.normalScale.copy(source.normalScale);
      if (name === 'spine-cooler') {
        // The chase angle foreshortens the fins along V. Average
        // the metal and gaps along that axis while retaining narrow rails.
        for (const map of [material.map, material.normalMap]) {
          if (map) map.anisotropy = 8;
        }
      }
      material.roughness = spec.roughOverride ?? source.roughness;
      material.metalness = spec.metalOverride ?? source.metalness;
      // Isobath's own materials (hyphenated names) are single skins: render both
      // faces so a hairline joint shows the hull's dark inside, never the sky.
      material.side = spec.side ?? (source.name.includes('-') ? THREE.DoubleSide : THREE.FrontSide);
      material.envMapIntensity = spec.environment ?? 1.15;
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
