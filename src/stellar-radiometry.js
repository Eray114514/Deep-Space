// Pure stellar-radiometry helpers shared by rendering and deterministic tests.
// This module intentionally has no Three.js or RNG dependency.

const PLANCK_C2 = 1.438776877e-2; // h*c/k, metres * kelvin
const LUMA = [0.2126, 0.7152, 0.0722];

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}
function gaussian(wavelengthNm, mean, leftSigma, rightSigma) {
  const sigma = wavelengthNm < mean ? leftSigma : rightSigma;
  const x = (wavelengthNm - mean) / sigma;
  return Math.exp(-0.5 * x * x);
}

// Wyman, Sloan & Shirley's compact analytic approximation to the CIE 1931
// 2-degree colour matching functions. It is accurate enough for black-body
// chromaticity while avoiding a bundled spectral lookup table.
function cie1931Approx(wavelengthNm) {
  const x = 1.056 * gaussian(wavelengthNm, 599.8, 37.9, 31.0)
    + 0.362 * gaussian(wavelengthNm, 442.0, 16.0, 26.7)
    - 0.065 * gaussian(wavelengthNm, 501.1, 20.4, 26.2);
  const y = 0.821 * gaussian(wavelengthNm, 568.8, 46.9, 40.5)
    + 0.286 * gaussian(wavelengthNm, 530.9, 16.3, 31.1);
  const z = 1.217 * gaussian(wavelengthNm, 437.0, 11.8, 36.0)
    + 0.681 * gaussian(wavelengthNm, 459.0, 26.0, 13.8);
  return [Math.max(0, x), Math.max(0, y), Math.max(0, z)];
}

function linearRgbFromXyz([x, y, z]) {
  return [
    3.2404542 * x - 1.5371385 * y - 0.4985314 * z,
    -0.9692660 * x + 1.8760108 * y + 0.0415560 * z,
    0.0556434 * x - 0.2040259 * y + 1.0572252 * z,
  ];
}

function luminance(rgb) {
  return rgb[0] * LUMA[0] + rgb[1] * LUMA[1] + rgb[2] * LUMA[2];
}

/**
 * Convert black-body temperature to linear-sRGB chromaticity.
 *
 * Planck radiance is integrated from 380-780 nm against an analytic CIE 1931
 * observer, then transformed to linear sRGB. The brightest channel is one;
 * callers should apply physical intensity separately.
 *
 * @param {number} temperatureK
 * @returns {[number, number, number]} linear RGB
 */
const BLACKBODY_CACHE_LIMIT = 512;
const blackbodyCache = new Map();

export function blackbodyLinearRgb(temperatureK) {
  const temperature = clamp(Number(temperatureK) || 6500, 1000, 50000);
  const cached = blackbodyCache.get(temperature);
  if (cached) return [cached[0], cached[1], cached[2]];
  const samples = [];
  let maxLogRadiance = -Infinity;

  for (let wavelengthNm = 380; wavelengthNm <= 780; wavelengthNm += 5) {
    const wavelengthM = wavelengthNm * 1e-9;
    const exponent = PLANCK_C2 / (wavelengthM * temperature);
    // The wavelength-independent 2hc² factor cancels during normalization.
    const logRadiance = -5 * Math.log(wavelengthM) - Math.log(Math.expm1(exponent));
    samples.push([wavelengthNm, logRadiance]);
    maxLogRadiance = Math.max(maxLogRadiance, logRadiance);
  }

  const xyz = [0, 0, 0];
  for (const [wavelengthNm, logRadiance] of samples) {
    const radiance = Math.exp(logRadiance - maxLogRadiance);
    const matching = cie1931Approx(wavelengthNm);
    xyz[0] += matching[0] * radiance;
    xyz[1] += matching[1] * radiance;
    xyz[2] += matching[2] * radiance;
  }

  const rgb = linearRgbFromXyz(xyz).map((channel) => Math.max(0, channel));
  const peak = Math.max(1e-12, ...rgb);
  const normalized = rgb.map((channel) => channel / peak);
  if (blackbodyCache.size >= BLACKBODY_CACHE_LIMIT) {
    blackbodyCache.delete(blackbodyCache.keys().next().value);
  }
  blackbodyCache.set(temperature, normalized);
  return [normalized[0], normalized[1], normalized[2]];
}

/**
 * Share of the reference star's tint the observer adapts away. An eye (or a
 * camera on daylight balance) sees its own sun's light as nearly white; the
 * raw D65-relative black body of a 5,500 K star turned every cloud deck
 * beige. 0.7 leaves red dwarfs reddish and blue giants cool, and keeps the
 * colour difference between the two stars of a binary.
 */
export const STELLAR_WHITE_ADAPTATION = 0.7;

/**
 * Black-body colour seen by an observer adapted to `referenceK` (von Kries
 * scaling in linear sRGB). The brightest channel is one.
 */
export function adaptedStellarRgb(temperatureK, referenceK = temperatureK,
  adaptation = STELLAR_WHITE_ADAPTATION) {
  const color = blackbodyLinearRgb(temperatureK);
  const reference = blackbodyLinearRgb(referenceK);
  const k = clamp(Number(adaptation) || 0, 0, 1);
  const rgb = color.map((channel, index) => channel / Math.max(1e-6, reference[index]) ** k);
  const peak = Math.max(1e-12, ...rgb);
  return rgb.map((channel) => channel / peak);
}

/** Temperature of the most luminous star: the one an observer adapts to. */
export function referenceStellarTemperature(stars) {
  let best = null;
  for (const star of stars || []) {
    const luminosity = Number(star?.luminositySolar ?? star?.luminosity) || 0;
    if (!best || luminosity > best.luminosity) best = { luminosity, temperatureK: star?.temperatureK };
  }
  return clamp(Number(best?.temperatureK) || 6500, 1000, 50000);
}

/**
 * Relative irradiance from a star. Units cancel when every source uses the
 * same distance unit; the default result is luminositySolar / distance².
 */
export function stellarIrradiance(luminositySolar, distance, visibility = 1) {
  const luminosity = Math.max(0, Number(luminositySolar) || 0);
  const range = Math.max(1e-9, Number(distance) || 0);
  return luminosity * clamp(Number(visibility), 0, 1) / (range * range);
}

function positionOf(source) {
  const value = source?.position ?? source?.positionUniv ?? source?.worldPosition;
  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    return [Number(value[0]) || 0, Number(value[1]) || 0, Number(value[2]) || 0];
  }
  if (value && typeof value === 'object') {
    return [Number(value.x) || 0, Number(value.y) || 0, Number(value.z) || 0];
  }
  return [0, 0, 0];
}

function observerOf(value) {
  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    return [Number(value[0]) || 0, Number(value[1]) || 0, Number(value[2]) || 0];
  }
  return value && typeof value === 'object'
    ? [Number(value.x) || 0, Number(value.y) || 0, Number(value.z) || 0]
    : [0, 0, 0];
}

/**
 * Build a renderer-neutral light field for at most two stars.
 *
 * Input stars may use array positions or `{x,y,z}` objects. Output order
 * preserves component identity; `dominantIndex` refers to that output order.
 * Each source carries raw inverse-square flux, a normalized fraction and a
 * unit-luminance HDR RGB radiance whose total luminance sums to one.
 */
export function buildStellarLightField(stars, observerPosition = [0, 0, 0]) {
  const observer = observerOf(observerPosition);
  // Adapt to the brightest star of the whole system, as the star views do,
  // even when it is not one of the two that light this body.
  const referenceK = referenceStellarTemperature(stars);
  const sources = (stars || []).slice(0, 2).map((source, index) => {
    const position = positionOf(source);
    const delta = [
      position[0] - observer[0],
      position[1] - observer[1],
      position[2] - observer[2],
    ];
    const distance = Math.max(1e-9, Math.hypot(...delta));
    const visibility = clamp(source?.visibility ?? 1, 0, 1);
    const clearFlux = stellarIrradiance(
      source?.luminositySolar ?? source?.luminosity ?? 0, distance, 1);
    const flux = stellarIrradiance(source?.luminositySolar ?? source?.luminosity ?? 0,
      distance, visibility);
    const temperatureK = clamp(Number(source?.temperatureK) || 6500, 1000, 50000);
    const color = adaptedStellarRgb(temperatureK, referenceK);
    return {
      index,
      id: source?.starId ?? source?.id ?? `star-${index}`,
      radius: Math.max(0, Number(source.radius) || 0),
      direction: delta.map((component) => component / distance),
      distance,
      temperatureK,
      visibility,
      clearFlux,
      flux,
      color,
    };
  });

  return normalizeField({ count: sources.length, sources });
}

// The live, unobscured ephemeris changes distances and directions, not
// spectra. Keep the two source records (and their GPU-facing vectors)
// with their body. Snapshot and time-preview callers still get fresh data.
export function moveStellarLightField(field, views, observer) {
  const sources = field.sources;
  for (let i = 0; i < sources.length; i++) {
    const source = sources[i], view = views[source.index];
    const x = view.positionUniv.x - observer.x;
    const y = view.positionUniv.y - observer.y;
    const z = view.positionUniv.z - observer.z;
    const distance = Math.max(1e-9, Math.hypot(x, y, z));
    source.direction[0] = x / distance;
    source.direction[1] = y / distance;
    source.direction[2] = z / distance;
    source.worldDirection.fromArray(source.direction).normalize();
    source.distance = distance;
    source.clearFlux = source.flux = stellarIrradiance(view.spec.luminositySolar, distance);
  }
  // Resolve ties in component order even after yesterday's dominant
  // component has moved to slot zero.
  if (sources.length === 2 && (sources[1].flux > sources[0].flux ||
      (sources[1].flux === sources[0].flux && sources[1].index < sources[0].index))) {
    const first = sources[0];
    sources[0] = sources[1];
    sources[1] = first;
  }
  return normalizeField(field);
}

function normalizeField(field) {
  const { sources } = field;
  let totalFlux = 0, totalClearFlux = 0;
  let dominantIndex = -1;
  let dominantFlux = -1;
  for (let i = 0; i < sources.length; i++) {
    totalFlux += sources[i].flux;
    totalClearFlux += sources[i].clearFlux;
    if (sources[i].flux > dominantFlux) {
      dominantFlux = sources[i].flux;
      dominantIndex = i;
    }
  }

  for (const source of sources) {
    // Normalize against unobscured system flux, not currently visible flux.
    // Renormalizing by visible total made a lone eclipsed star jump back to
    // one and kept atmosphere/cloud/water fully sunlit during totality.
    source.irradianceFraction = totalClearFlux > 0
      ? source.flux / totalClearFlux : 0;
    const y = Math.max(1e-12, luminance(source.color));
    const radiance = source.radiance ??= [0, 0, 0];
    for (let c = 0; c < 3; c++) radiance[c] = (Math.max(0, source.color[c]) / y) * source.irradianceFraction;
  }

  field.totalFlux = totalFlux;
  field.totalClearFlux = totalClearFlux;
  field.dominantIndex = totalFlux > 0 ? dominantIndex : -1;
  return field;
}
