import { textureLoader } from '../../binary-asset.js';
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
import { contactZones } from './finish-detail.js';
import { berthUniforms } from './exterior-light.js';

/* tint: panel-to-panel albedo spread.  rough: panel-to-panel gloss spread.
   grime: streaking and blotch depth.  noise: sub-panel gloss breakup.
   tile: thermal-tile grid pitch in metres (0 = none).
   entry: heat and ash on whatever faces the entry flow.  lean: how far each
   modelled plate sits out of line (both in skin.js).  Panel joints are never
   drawn here: they are cut into the mesh.
   relief: the micro-surface a hand would feel (see RELIEF).
   wear: how readily the finish chips on proud edges (paint attribute A is
   baked convexity); bare / bareMetal: what shows through when it does. */
const PRIMER = [0.30, 0.31, 0.32], ALLOY = [0.56, 0.58, 0.62];
const FINISH = {
  'basalt-lacquer': { environment: 0.46, diffuseEnvironment: 0.060, coated: true, side: THREE.DoubleSide, tint: 0.10, rough: 0.12, grime: 0.07, noise: 0.06, coat: 0.86, coatRough: 0.155, relief: 'airframe', roughOverride: 0.36, metalOverride: 0.80, wear: 0.12, bare: PRIMER, lean: 1.2, colorBoost: 4.6 },
  'graphite-satin': { environment: 0.32, diffuseEnvironment: 0.08, coated: true, side: THREE.DoubleSide, tint: 0.17, rough: 0.12, grime: 0.09, noise: 0.07, coat: 0.47, coatRough: 0.215, roughOverride: 0.37, metalOverride: 0.86, wear: 0.14, bare: ALLOY, bareMetal: 0.85, lean: 1.2, relief: 'airframe', colorBoost: 5.5 },
  'carbon-laminate': { environment: 0.42, diffuseEnvironment: 0.055, coated: true, side: THREE.DoubleSide, tint: 0.04, rough: 0.06, grime: 0.05, noise: 0.04, coat: 0.8, coatRough: 0.14, roughOverride: 0.50, metalOverride: 0.015, relief: 'weave', colorBoost: 1.6 },
  'hot-ceramic': { planetDiffuse: true, tint: 0.14, rough: 0.14, grime: 0.22, noise: 0.14, environment: 0.29, roughOverride: 0.465, metalOverride: 0.14, relief: 'anodized', entry: true, lean: true, colorBoost: 0.62 },
  'blasted-titanium': { tint: 0.04, rough: 0.09, grime: 0.09, noise: 0.06, environment: 0.92, relief: 'brushed', wear: 0.18, metalOverride: 0.91, roughOverride: 0.30 },
  'machined-nickel': { planetDiffuse: true, tint: 0.035, rough: 0.09, grime: 0.04, noise: 0.05, environment: 1.05, relief: 'brushed', wear: 0.11, temper: 0.12, metalOverride: 0.94, roughOverride: 0.235 },
  'heat-shield': { planetDiffuse: true, coat: 0.055, coatRough: 0.39, tint: 0.08, rough: 0.12, grime: 0.09, noise: 0.09, environment: 0.69, relief: 'anodized', wear: 0.14, metalOverride: 0.88, roughOverride: 0.32, colorBoost: 1.7 },
  'thermal-bronze': { planetDiffuse: true, tint: 0.07, rough: 0.12, grime: 0.13, noise: 0.07, environment: 0.82, relief: 'brushed', wear: 0.12, temper: 0.17, metalOverride: 0.88, roughOverride: 0.34 },
  'entry-ablator': { coated: true, coat: 0.46, coatRough: 0.33, diffuseEnvironment: 0.08, tint: 0.86, rough: 0.16, grime: 0.14, noise: 0.12, environment: 0.38, relief: 'airframe', entry: true, lean: true, wear: 0.11, bare: PRIMER },
  'survey-optic': { planetDiffuse: true, tint: 0.02, rough: 0.03, grime: 0.03, noise: 0.02, coat: 0.95, coatRough: 0.065, colorBoost: 1.24, environment: 0.87 },
  'service-graphite': { tint: 0.04, rough: 0.05, grime: 0.06, noise: 0.04, environment: 0.74 },
  'mineral-transfer': { planetDiffuse: true, tint: 0, rough: 0.03, grime: 0.12, noise: 0.03, colorBoost: 0.85 },
  'service-ink': { tint: 0.02, rough: 0.03, grime: 0.07, noise: 0.02, side: THREE.DoubleSide },
  'safety-ochre': { tint: 0.03, rough: 0.04, grime: 0.09, noise: 0.03, side: THREE.DoubleSide },

  hull:        { tint: 0.14, rough: 0.16, grime: 0.20, noise: 0.11, coat: 0.68, coatRough: 0.14, relief: 'sheet', wear: 0.48, bare: ALLOY, bareMetal: 0.85, metalOverride: 0.24, roughOverride: 0.32 },
  hullGrey:    { tint: 0.14, rough: 0.14, grime: 0.18, noise: 0.11, coat: 0.55, coatRough: 0.16, relief: 'sheet', wear: 0.75, bare: ALLOY, bareMetal: 0.90, metalOverride: 0.42, roughOverride: 0.34 },
  hullDark:    { tint: 0.30, rough: 0.16, grime: 0.14, noise: 0.08, tile: 0.16, wear: 0.5, bare: [0.15, 0.15, 0.16], bareMetal: 0 },
  accent:      { tint: 0.12, rough: 0.13, grime: 0.22, noise: 0.11, coat: 0.84, coatRough: 0.11, relief: 'sheet', wear: 0.86, bare: ALLOY, bareMetal: 0.92, metalOverride: 0.76, roughOverride: 0.26, colorBoost: 1.18 },
  trim:        { tint: 0.10, rough: 0.10, grime: 0.08, noise: 0.09, relief: 'brushed', wear: 0.82, bare: ALLOY, bareMetal: 0.95, metalOverride: 0.90, roughOverride: 0.26, colorBoost: 1.55 },
  trimTwoSided: { tint: 0.0, rough: 0.0, grime: 0.0, noise: 0.06, side: THREE.DoubleSide },
  decal:       { tint: 0.0, rough: 0.0, grime: 0.20, noise: 0.08, offset: true, side: THREE.DoubleSide },
  decalLight:  { tint: 0.0, rough: 0.0, grime: 0.30, noise: 0.08, offset: true, side: THREE.DoubleSide },
  cap:         { tint: 0.0, rough: 0.0, grime: 0.12, noise: 0.10, relief: 'anodized', metalOverride: 0.78, roughOverride: 0.36, colorBoost: 1.35 },
  metal:       { tint: 0.11, rough: 0.14, grime: 0.12, noise: 0.15, relief: 'brushed', wear: 0.52, bare: [0.68, 0.70, 0.74], bareMetal: 1, metalOverride: 0.94, roughOverride: 0.27, colorBoost: 1.24 },
  metalDark:   { tint: 0.14, rough: 0.14, grime: 0.14, noise: 0.15, relief: 'brushed', interiorRelief: 'anodized', wear: 0.92, bare: [0.58, 0.60, 0.65], bareMetal: 1, metalOverride: 0.90, roughOverride: 0.30, colorBoost: 1.85 },
  heat:        { tint: 0.28, rough: 0.15, grime: 0.20, noise: 0.16, relief: 'brushed', wear: 0.45, bare: [0.62, 0.54, 0.46], bareMetal: 1, temper: 0.36, metalOverride: 0.96, roughOverride: 0.24, colorBoost: 1.15 },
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
/* The flight deck is lit by a few small strips and by the sky, not by the cabin's
   ceiling lamps, so its paints are plain dark greys with something left to give
   back. The frames are coated: bare metal there mirrors the sea and sky as teal. */
const FLIGHT_DECK_PALETTE = {
  panelDark: ['3b3e42', 0.6, 0], panelGrey: ['62666b', 0.5, 0], trim: ['4d5055', 0.48, 0.2],
  cushion: ['38393c', 0.9, 0], rubber: ['212326', 0.7, 0], deckMat: ['313337', 0.9, 0],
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
const detailLoader = textureLoader(THREE.Texture, { show: false });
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
  'boarding-strip': 0.06, 'ramp-beacon': 0.05,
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

// r188 accumulates the environment into the same irradiance as hemisphere,
// ambient and light maps. Attenuate only the coated hull's diffuse PMREM.

function install(material, spec, name) {
  const contact = contactZones[name.replace(/-foil$/, '')];
  if (contact) spec = { ...spec, contact };
     // uv is metres / 2
  const cockpitWindow = { value: 0 };
  material.userData.cockpitWindowUniform = cockpitWindow;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shipAmbient, shipEngine);
    if (spec.contact) shader.uniforms.uFinishGrain = { value: finishTexture() };
    shader.uniforms.uShipCockpitWindow = cockpitWindow;
    if (!spec.interior) {
    } else {
      // Cyan displays and the sky light the deck between them, and dark paint
      // turns both to teal. It keeps their level and lets most of the hue go.
    }
  };
  material.customProgramCacheKey = () => `halcyon-surface-33|${name}|${JSON.stringify(spec)}`;
  /* three's Material.clone() does not carry onBeforeCompile, and the ship's
     radiance zones clone every interior material — keep the finish on the copy */
  const baseClone = Object.getPrototypeOf(material).clone;
  material.clone = function cloneSurface(zone) {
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
    const palette = (zone === 'cockpit' && FLIGHT_DECK_PALETTE[name]) || INTERIOR_PALETTE[name];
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
      // The erosion coat on the movable foils is a shade flatter than the hull's.
      const spec = onFoil ? {
        ...finish, coat: finish.coat * 0.72, coatRough: 0.27, roughOverride: 0.45, noise: finish.noise * 0.52,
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
