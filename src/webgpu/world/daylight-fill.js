// Outdoor sky fill, ground bounce, exposure and film colour for the WebGPU
// look (docs/issues.md E7).
//
// main.js drives the world HemisphereLight from the LightingFrame. Those
// authored colours still hold by night and on the WebGL path. While any sun
// lights the air, the sky's share comes from the sky that is drawn:
//
//   sky:    the irradiance of the clear sky on level ground and on walls
//           (src/atmosphere-sky-light.js), whitened a little by its clouds.
//   ground: sunlit ground lights everything that faces it. The screen-space
//           transport adds near-field bounce on top within 125 m.
//
// `?outdoorlook=0` restores the 0.42 values (bark, fill, exposure)
// for A/B comparison.
import * as THREE from 'three';
import { LOOK } from '../post/common/look.js';

export const OUTDOOR_LOOK = typeof location === 'undefined'
  || new URLSearchParams(location.search).get('outdoorlook') !== '0';

export const DAYLIGHT_FILL = {
  // Leaves, trunks and rocks stand in each other's way: they do not see the
  // whole sky.
  skyGain: 0.85,
  duskGain: 3.6, // and an eye used to the dusk makes more of what is left
  skyDesaturate: 0.3, // share of the sky colour moved to its own luminance
  groundGain: 1.9, // ground bounce multiplier at full day
  dayExposure: 1.16,
  // The eye lets a dusk sky fall to this share of its brightness at noon and
  // then opens with it, until moon and stars give more than the sky does. It
  // opens further for the darker sky opposite a low sun.
  duskSky: 0.48,
  afterglow: 1.45, // it gets used to the dark in the minutes after sunset
  underCloud: 0.5, // share of the sky a closed deck keeps from it
  cloudyDay: 0.22, // how much further it opens below one by day
  turning: 0.75,
  moonlight: 0.145, // what a unit of moonlight counts for beside the sky
  starlight: 0.0009,
  // AgX bleaches strongly coloured light. This gives the glow of a low sun
  // most of its chroma back.
  duskChroma: 1.45,
  // Clouds take the sun away and give a part of it back from all round: so much
  // of what falls on a closed deck comes out below, less out of rain, and the
  // lit sides of a broken one throw about as much again as this of the sun. The
  // blue they cover is lost.
  deckThrough: 0.30, deckRain: 0.55, deckSides: 0.28, deckHides: 0.85,
  deckWarmth: 0.35, // of the colour of the sun
};

const _sky = new THREE.Color();
const _ground = new THREE.Color();
const _lit = new THREE.Color();
const luma = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smooth = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

// The world light is a root child. Its direction is the planet normal at
// the observer, independent of camera roll and floating origin. Clear the
// sky terms even when the next view bypasses daylight shaping.
export function orientSkyLight(hemi, frame) {
  const up = frame?.worldUp;
  if (up && up.lengthSq() > 1e-12) hemi.position.copy(up).normalize();
  else hemi.position.set(0, 1, 0);
  if (hemi.skyMoments) hemi.skyMoments.active = false;
}

/**
 * The sky of openSky() with its clouds in it, by day: level, facing the sun,
 * away from it; deck: what they add on level ground, and what they hide.
 */
export function cloudedSky(open, frame, settings = DAYLIGHT_FILL) {
  const cover = clamp01(frame.deckCover ?? 0), up = Math.max(0, open.sunMu ?? 0);
  const sun = (frame.sunIntensity ?? 0) * up;
  if (!LOOK.skyshare || !(cover > 0) || !(sun > 0)) return { ...open, deck: [0, 0, 0, 0] };
  const below = 1 - smooth(1500, 3500, open.altitude ?? 0);   // (over them there is sky alone)
  const rain = clamp01(((frame.overcast ?? 0) - 0.42 * cover) / 0.36);
  const colour = frame.sunColor ?? { r: 1, g: 1, b: 1 }, sky = 0.2126 * open.level[0] + 0.7152 * open.level[1] + 0.0722 * open.level[2];
  const light = below * (cover * settings.deckThrough * (1 - settings.deckRain * rain) * (sun + sky)
    + cover * (1 - cover) * settings.deckSides * sun);
  const tint = [colour.r, colour.g, colour.b].map((v) => 1 + (v - 1) * settings.deckWarmth);
  const hidden = below * cover * settings.deckHides, more = light / (0.2126 * tint[0] + 0.7152 * tint[1] + 0.0722 * tint[2]);
  const lit = (from, share) => from.map((v, k) => v * (1 - hidden) + more * share * tint[k]);
  // Between clouds the light still comes from where the sun is; under a closed deck, from overhead.
  return { level: lit(open.level, 1), facing: lit(open.facing, 0.74 - 0.16 * cover), away: lit(open.away, 0.36 + 0.06 * cover),
    deck: [...tint.map((v) => v * more), hidden] };
}

const whiten = (color, share) => {
  const y = luma(color);
  return color.setRGB(color.r + (y - color.r) * share, color.g + (y - color.g) * share, color.b + (y - color.b) * share);
};

// The shader gives a wall the mean of sky and ground, plus `horizon`, plus
// `solar` towards the sun. A wall sees half a sky, and more of its bright rim.
function projectSky(hemi, frame, { level, facing, away, deck }, settings) {
  const sky = hemi.skyMoments ??= {
    horizon: new THREE.Color(), solar: new THREE.Color(), axis: new THREE.Vector3(),
  };
  // Do not normalize the projection of the sun: azimuth disappears smoothly
  // when the light reaches the zenith.
  sky.axis.copy(frame.sunDirectionWorld).projectOnPlane(hemi.position);
  const wall = settings.skyGain / 2, turn = wall / Math.max(0.2, sky.axis.length());
  const rim = level.map((v, k) => (facing[k] + away[k] - v) * wall);
  const lobe = level.map((v, k) => (facing[k] - away[k]) * turn);
  whiten(sky.horizon.setRGB(...rim), settings.skyDesaturate);
  whiten(sky.solar.setRGB(...lobe), settings.skyDesaturate);
  sky.deck = deck;   // (the land has a table of the clear sky, src/sky-on-land.js)
  sky.active = true;
}

/**
 * Reshape hemi.color / groundColor / intensity in place.
 * Call after main.js has written the authored values for this frame.
 */
export function shapeDaylightFill(hemi, frame, settings = DAYLIGHT_FILL) {
  const open = frame?.openSky;
  if (!open || !OUTDOOR_LOOK) return;
  const night = clamp01(frame.night);
  const day = clamp01(frame.day * (1 - night)) * clamp01((frame.atmosphere ?? 0) * 1.6);
  // Irradiance = colour x intensity. Work in irradiance, then renormalise.
  _ground.copy(hemi.groundColor).multiplyScalar(hemi.intensity * (1 + (settings.groundGain - 1) * day));
  _sky.copy(hemi.color).multiplyScalar(hemi.intensity * night);
  const above = cloudedSky(open, frame, settings);
  const [r, g, b] = above.level;
  const clear = whiten(new THREE.Color(r, g, b), settings.skyDesaturate);
  const dusk = 1 - smooth(-0.06, 0.05, open.sunMu ?? 1);
  // Clouds that catch the last sun from below light the land with its red.
  const cover = clamp01(frame.deckCover ?? 0), thin = 0.6 * clamp01(frame.deckVeil ?? 0) * (1 - cover);
  if (cover > 0) clear.add(_lit.fromArray(open.lowDeck).multiplyScalar(cover));
  if (thin > 0) clear.add(_lit.fromArray(open.highDeck).multiplyScalar(thin));
  _sky.add(clear.multiplyScalar(settings.skyGain * (1 + (settings.duskGain - 1) * dusk)));
  projectSky(hemi, frame, above, settings);
  const peak = Math.max(_sky.r, _sky.g, _sky.b, 1e-6);
  hemi.intensity = peak;
  hemi.color.copy(_sky).multiplyScalar(1 / peak);
  hemi.groundColor.copy(_ground).multiplyScalar(1 / peak);
}

const inAir = (frame) => smooth(0.95, 0.995, frame.proximity ?? 0) * clamp01((frame.atmosphere ?? 0) * 1.6);

/** Exposure multiplier on a planet surface in air (WebGPU look). */
export function outdoorExposureGain(frame, mode, settings = DAYLIGHT_FILL) {
  const open = frame?.openSky;
  if (!open || mode !== 'planet' || !OUTDOOR_LOOK) return 1;
  // Only below the clouds: above them there is more light than anywhere.
  const deck = clamp01((frame.overcast ?? 0) / 0.42) * (1 - smooth(1500, 3500, open.altitude ?? 0));
  const seen = open.glow / open.turned ** settings.turning * (1 - settings.underCloud * deck)
    + settings.moonlight * (frame.moonIntensity ?? 0) + settings.starlight;
  const sun = open.sunMu ?? 1, after = smooth(-0.25, -0.13, sun) * (1 - smooth(-0.11, -0.01, sun));
  const dusk = settings.duskSky * (1 + (settings.afterglow - 1) * after) * open.noon / seen;
  const day = settings.dayExposure * (1 + settings.cloudyDay * deck);
  return 1 + (Math.cbrt(day ** 3 + dusk ** 3) - 1) * inAir(frame);
}

/** How far the land lies in a dusk: the last sun is down or nearly, and the sky still bright. */
export function duskOnLand(frame) {
  const sun = frame?.openSky?.sunMu;
  return sun == null || !OUTDOOR_LOOK ? 0 : smooth(-0.2, -0.1, sun) * (1 - smooth(-0.02, 0.1, sun)) * inAir(frame);
}

/** How far the light is that of a low sun: 0..1, all of it from a little after sunset to three degrees up. */
export function lowSunOnLand(frame) {
  const sun = frame?.openSky?.sunMu;
  return sun == null || !OUTDOOR_LOOK ? 0 : smooth(-0.2, -0.1, sun) * (1 - smooth(0.05, 0.22, sun)) * inAir(frame);
}

/** How much chroma the film keeps: more while the highest sun stands low. */
export function outdoorChroma(frame, settings = DAYLIGHT_FILL) {
  return 1 + (settings.duskChroma - 1) * lowSunOnLand(frame);
}
