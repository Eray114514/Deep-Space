// Outdoor sky fill and ground bounce for the WebGPU look (docs/issues.md E7).
//
// main.js drives the world HemisphereLight from the LightingFrame: the sky
// colour is the normalised shadow tint (zenith-weighted, almost pure cyan)
// and the ground colour is groundBounce. On WebGPU that left shaded surfaces
// blue-grey and too dark against the rendered sky, and the bounce from sunlit
// grass a quarter of albedo x (sun + sky). This reshapes the same light by
// day weight only: night and the WebGL path keep the authored values.
//
//   sky:    the dome is not its zenith. Horizon haze and cumulus whiten the
//           integrated irradiance, so part of the chroma goes, and its level
//           follows the rendered sky's brightness more closely.
//   ground: sunlit ground lights everything that faces it. The screen-space
//           transport adds near-field bounce on top within 125 m.
//
// `?outdoorlook=0` restores the 0.42 values (bark, fill, exposure)
// for A/B comparison.
import * as THREE from 'three';

export const OUTDOOR_LOOK = typeof location === 'undefined'
  || new URLSearchParams(location.search).get('outdoorlook') !== '0';

export const DAYLIGHT_FILL = {
  skyGain: 1.35, // irradiance multiplier at full day
  sunsetSkyGain: 1.25, // extra multiplier at golden hour (the dome outshines the sun on horizontal ground)
  // The authored fill is zenith plus anti-solar horizon. At golden hour the
  // brightest sky is the glow around the sun: add a share of it, warm.
  sunsetGlow: 0.45,
  skyDesaturate: 0.42, // share of the sky colour moved to its own luminance
  groundGain: 1.9, // ground bounce multiplier at full day
  // Eye adaptation on the ground. Flat ground at golden hour receives a tenth
  // of the noon sun, while the authored exposure only opened 0.12 stop.
  dayExposure: 1.08,
  sunsetExposure: 1.7,
  twilightExposure: 1.25,
};

const _sky = new THREE.Color();
const _ground = new THREE.Color();
const _grey = new THREE.Color();
const _glow = new THREE.Color();
const luma = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

// The world light is a root child. Its direction is the planet normal at
// the observer, independent of camera roll and floating origin. Clear the
// sky terms even when the next view bypasses daylight shaping.
export function orientSkyLight(hemi, frame) {
  const up = frame?.worldUp;
  if (up && up.lengthSq() > 1e-12) hemi.position.copy(up).normalize();
  else hemi.position.set(0, 1, 0);
  if (hemi.skyMoments) hemi.skyMoments.active = false;
}

function projectSky(hemi, frame, weight) {
  if (!frame.skyHorizon || !frame.skyZenith || !frame.skyHorizonSun || !frame.sunDirectionWorld || !weight) return;
  const sky = hemi.skyMoments ??= {
    horizon: new THREE.Color(), solar: new THREE.Color(), axis: new THREE.Vector3(),
  };
  // For radiance linear in elevation cosine the cosine-weighted mean
  // elevation is 2/3 looking up and 4/(3*pi) on a vertical wall. A wall
  // sees half a sky. The remainder vanishes at both poles.
  const horizon = (1 / 3 - 2 / (3 * Math.PI)) * weight;
  sky.horizon.setRGB(
    (frame.skyHorizon.r - frame.skyZenith.r) * horizon,
    (frame.skyHorizon.g - frame.skyZenith.g) * horizon,
    (frame.skyHorizon.b - frame.skyZenith.b) * horizon,
  );
  // The first azimuthal moment of a half-cosine solar lobe on the upper
  // hemisphere is 1/6. Do not normalize its projection: azimuth disappears
  // smoothly when the light reaches the zenith.
  sky.axis.copy(frame.sunDirectionWorld).projectOnPlane(hemi.position);
  sky.solar.setRGB(
    frame.skyHorizonSun.r - frame.skyHorizon.r,
    frame.skyHorizonSun.g - frame.skyHorizon.g,
    frame.skyHorizonSun.b - frame.skyHorizon.b,
  ).multiplyScalar(weight / 6);
  sky.active = true;
}

/**
 * Reshape hemi.color / groundColor / intensity in place.
 * Call after main.js has written the authored values for this frame.
 */
export function shapeDaylightFill(hemi, frame, settings = DAYLIGHT_FILL) {
  if (!frame || !OUTDOOR_LOOK) return;
  const day = Math.min(1, Math.max(0, frame.day * (1 - frame.night)));
  if (day <= 0.001) return;
  const air = Math.min(1, Math.max(0, (frame.atmosphere ?? 0) * 1.6));
  const w = day * air;
  projectSky(hemi, frame, w);
  const sunset = Math.min(1, Math.max(0, frame.sunset || 0));
  // Irradiance = colour x intensity. Work in irradiance, then renormalise.
  _sky.copy(hemi.color).multiplyScalar(hemi.intensity);
  _ground.copy(hemi.groundColor).multiplyScalar(hemi.intensity);
  const y = luma(_sky);
  _sky.lerp(_grey.setRGB(y, y, y), settings.skyDesaturate * w);
  const skyGain = 1 + (settings.skyGain - 1) * w + (settings.sunsetSkyGain - 1) * sunset * w;
  _sky.multiplyScalar(skyGain);
  if (frame.skyHorizonSun) _sky.add(_glow.copy(frame.skyHorizonSun).multiplyScalar(settings.sunsetGlow * sunset * air));
  _ground.multiplyScalar(1 + (settings.groundGain - 1) * w);
  const peak = Math.max(_sky.r, _sky.g, _sky.b, 1e-6);
  hemi.intensity = peak;
  hemi.color.copy(_sky).multiplyScalar(1 / peak);
  hemi.groundColor.copy(_ground).multiplyScalar(1 / peak);
}

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Exposure multiplier on a planet surface in air (WebGPU look). */
export function outdoorExposureGain(frame, mode, settings = DAYLIGHT_FILL) {
  if (!frame || mode !== 'planet' || !OUTDOOR_LOOK) return 1;
  const ground = smooth(0.95, 0.995, frame.proximity ?? 0)
    * Math.min(1, Math.max(0, (frame.atmosphere ?? 0) * 1.6));
  if (ground <= 0.001) return 1;
  const day = Math.min(1, Math.max(0, frame.day * (1 - frame.night)));
  const sunset = Math.min(1, Math.max(0, frame.sunset || 0));
  const twilight = Math.min(1, Math.max(0, frame.twilight || 0)) * (1 - sunset);
  const lift = (settings.dayExposure - 1) * day * (1 - sunset)
    + (settings.sunsetExposure - 1) * sunset
    + (settings.twilightExposure - 1) * twilight;
  return 1 + lift * ground;
}
