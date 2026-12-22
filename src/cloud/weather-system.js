// Planet-scale weather model. planet-weather.js now bakes a real-terrain
// snapshot into the production atlas; this model's full storm evolution is
// still CPU-only. Passing these CPU tests does not prove rendered C1/C5.
// See docs/_archive/2026-11-28/cloud-weather-contract.md for the staged consumer/coordinate contract.
// This model uses a body-local +Y pole, absolute celestial hours and a
// 350-4200 m LCL range. Its default terrain is synthetic, not Planet.height.
//
// THE COVERAGE CONTRACT (C5 / D7) — the core of this phase
//   Coverage here is a proxy AREA FRACTION, not measured production opacity.
//   The field is built as a
//   large-scale synoptic POTENTIAL (Hadley/Ferrel structure, meandering storm
//   track, discrete cyclones, discrete subtropical highs, orography) and then
//   THRESHOLDED. Coverage is calibrated by moving that single threshold until
//   the measured occupied area matches the contract. Because the potential is
//   low-frequency, moving the threshold grows and shrinks whole weather systems
//   instead of fading every pixel — which is what produces "some regions clear,
//   some cloudy" rather than a uniform speckle.

import { makeRng, strHash32 } from '../rng.js';
import { Simplex } from '../noise.js';
import { COVERAGE_RAMP } from './weather-atlas.js';
import {
  CLOUD_LCL_MAX_METERS, CLOUD_LCL_MIN_METERS, CLOUD_SPECIES,
} from './cloud-species.js';

export const WEATHER_SYSTEM_VERSION = 3;

// Coverage is solved to within this absolute area fraction. Tighter than this
// is not meaningful: the measurement itself is a finite equal-area sample.
export const COVERAGE_TOLERANCE = 0.05;

// Regimes partition the planet into large-scale circulation zones. Their
// existence is what makes orbital views read as "有体系" (systematic) rather
// than as noise: a subtropical high is a persistent multi-thousand-kilometre
// clear region, the ITCZ is a persistent cloudy band.
export const WEATHER_REGIMES = Object.freeze([
  'subtropical-high',  // descending, persistently clear — the big clear areas
  'itcz',              // convergence, deep convection — the bright cloudy band
  'frontal',           // mid-latitude baroclinic systems, organized bands
  'cyclone',           // closed circulation with eye/eyewall/spiral structure
  'orographic',        // terrain-forced lift and lee-side drying
  'polar',             // cold, stable, low moisture capacity
]);

const TAU = Math.PI * 2;
const DEFAULT_RADIUS_METERS = 6_000_000;

// From space, a genus obscures the surface in proportion to its optical depth.
// Ice cloud is translucent, so a cirrus sheet must not count as full coverage —
// counting it as full is one way an implementation can "hit" the contract while
// the planet still looks bare.
const ORBITAL_OPACITY = Object.freeze({ low: 1, mid: 0.85, high: 0.45 });
// A direction counts as cloud-covered when this much of the surface behind it
// is obscured.
const OCCUPANCY_THRESHOLD = 0.5;

function clamp(value, low = 0, high = 1) {
  return Math.max(low, Math.min(high, value));
}

function smoothstep(low, high, value) {
  if (high === low) return value >= high ? 1 : 0;
  const t = clamp((value - low) / (high - low));
  return t * t * (3 - 2 * t);
}

function mix(a, b, t) { return a + (b - a) * t; }

function finite(value, fallback) {
  return Number.isFinite(value) ? Number(value) : fallback;
}

function dot(a, b) { return a.x * b.x + a.y * b.y + a.z * b.z; }

function cross(a, b) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function normalize(v) {
  const inv = 1 / Math.max(Math.hypot(v.x, v.y, v.z), 1e-12);
  return { x: v.x * inv, y: v.y * inv, z: v.z * inv };
}

function unitVector(value) {
  const x = finite(Array.isArray(value) ? value[0] : value?.x, 0);
  const y = finite(Array.isArray(value) ? value[1] : value?.y, 1);
  const z = finite(Array.isArray(value) ? value[2] : value?.z, 0);
  return normalize({ x, y, z });
}

// Advection is a rotation about +Y. Keeping the axis aligned with the rotation
// pole means latitude is invariant under advection, so a storm track stays a
// storm track as the clock runs — which is both physically right and what makes
// the calibrated coverage stable over time instead of drifting.
function rotateY(v, angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x: v.x * c + v.z * s, y: v.y, z: -v.x * s + v.z * c };
}

function tangentBasis(center) {
  const up = Math.abs(center.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  const a = normalize(cross(up, center));
  return { a, b: normalize(cross(center, a)) };
}

function gaussian(value, center, width) {
  const t = (value - center) / width;
  return Math.exp(-t * t);
}

// Dewpoint depression (T − Td) in kelvin from relative humidity.
//
// Superlinear on purpose. The relationship is not "half the humidity, half the
// depression": saturated marine air sits within a couple of kelvin of its
// dewpoint while desert air runs 25 K+ dry. A linear map compresses that into a
// narrow band, and since the LCL is 125·(T − Td), a compressed depression makes
// every cloud base land at a similar altitude — the flat ceiling S1(b) exists to
// eliminate.
function dewpointDepression(humidity) {
  return Math.pow(1 - clamp(humidity), 1.45) * 36;
}

function fbm(simplex, dir, frequency, octaves, gain = 0.52, lacunarity = 2.07) {
  let sum = 0;
  let amplitude = 1;
  let norm = 0;
  let f = frequency;
  for (let octave = 0; octave < octaves; octave++) {
    sum += amplitude * simplex.noise(
      dir.x * f, dir.y * f + octave * 19.19, dir.z * f);
    norm += amplitude;
    amplitude *= gain;
    f *= lacunarity;
  }
  return sum / Math.max(norm, 1e-9);
}

// ---------------------------------------------------------------------------
// Terrain proxy
//
// Orography is a first-class driver here: it sets orographicLift (lenticular
// clouds, windward cloud walls), lee-side drying (real deserts sit downwind of
// ranges), oceanic fraction (marine stratocumulus decks) and terrainConcavity
// (valley fog). planet-weather.js injects a fixed regional Planet.height atlas.
// The default below remains a synthetic standalone fixture.
// ---------------------------------------------------------------------------

function createDefaultTerrain(namespace) {
  const relief = new Simplex(makeRng(`${namespace}:relief`));
  const ranges = new Simplex(makeRng(`${namespace}:ranges`));
  return (direction) => {
    const continent = fbm(relief, direction, 1.6, 5, 0.5);
    // Ridges ride on top of continents so mountains sit inland, not in mid-ocean.
    const ridge = 1 - Math.abs(fbm(ranges, direction, 4.4, 4, 0.55));
    const land = smoothstep(-0.02, 0.16, continent);
    const elevation01 = clamp(land * (0.22 + ridge * ridge * 0.78));
    return {
      elevation01,
      elevationMeters: elevation01 * 6500,
      oceanic: 1 - land,
    };
  };
}

// Surface gradient and concavity, by finite differences on the sphere. The step
// is an angular offset, so the returned gradient is in metres per metre of
// surface distance once divided by the arc length.
function terrainDerivatives(system, direction) {
  // Geographic east remains continuous across the high latitude wind belts.
  const a = Math.hypot(direction.x, direction.z) > 1e-8
    ? normalize({ x: direction.z, y: 0, z: -direction.x }) : { x: 1, y: 0, z: 0 };
  const b = normalize(cross(direction, a));
  // The regional relief is a coarse atlas. A step shorter than its cells finds
  // their facets, and every facet would grow a square cloud.
  const step = 0.03;
  const arc = step * system.radiusMeters;
  const sampleAt = (ua, ub) => system.terrain(normalize({
    x: direction.x + a.x * ua + b.x * ub,
    y: direction.y + a.y * ua + b.y * ub,
    z: direction.z + a.z * ua + b.z * ub,
  }));
  const center = system.terrain(direction);
  const east = sampleAt(step, 0);
  const west = sampleAt(-step, 0);
  const north = sampleAt(0, step);
  const south = sampleAt(0, -step);
  const gradA = (east.elevationMeters - west.elevationMeters) / (2 * arc);
  const gradB = (north.elevationMeters - south.elevationMeters) / (2 * arc);
  // Positive laplacian = bowl. Valley floors and basins pool cold air at night,
  // which is where radiation fog forms first.
  const laplacian = (east.elevationMeters + west.elevationMeters
    + north.elevationMeters + south.elevationMeters
    - 4 * center.elevationMeters) / (arc * arc);
  return {
    ...center,
    gradient: { a: gradA, b: gradB },
    basis: { a, b },
    concavity: clamp(laplacian * 4e6 * 0.5 + 0.5),
  };
}

// ---------------------------------------------------------------------------
// Synoptic systems
// ---------------------------------------------------------------------------

// How tightly the bands of a low wind up: they are logarithmic spirals.
const WIND_UP = { extratropical: 1.9, tropical: 2.7 };
// Bands reach this many radii out. Beyond it the air is not turned at all.
const SPIRAL_REACH = 3.6;
const SPIRAL_CORE = 0.12;

function placeCyclones(rand, count) {
  const cyclones = [];
  for (let index = 0; index < count; index++) {
    // Alternate hemispheres so both storm tracks are populated; a one-sided
    // planet reads as a bug from orbit.
    const hemisphere = index % 2 === 0 ? 1 : -1;
    // Hurricanes are born over warm water near the equator and stay tight.
    const tropical = rand() < 0.34;
    const sinLat = hemisphere * (tropical ? 0.24 + rand() * 0.18 : 0.56 + rand() * 0.24);
    // Shared out along the track: two lows on top of one another are one mess.
    const lon = (index + 0.2 + rand() * 0.6) / count * TAU;
    const radius = Math.sqrt(Math.max(0, 1 - sinLat * sinLat));
    cyclones.push({
      center: {
        x: Math.cos(lon) * radius,
        y: sinLat,
        z: Math.sin(lon) * radius,
      },
      // Radius of the cloud head. The bands trail three to four times as far.
      reach: tropical ? 0.075 + rand() * 0.035 : 0.13 + rand() * 0.07,
      // Storms track eastward, faster at higher latitude.
      drift: (0.0055 + rand() * 0.0075) * (hemisphere > 0 ? 1 : -1),
      phase: rand() * TAU,
      strength: 0.78 + rand() * 0.34,
      tropical,
    });
  }
  return cyclones;
}

function placeSubtropicalHighs(rand, count, terrain) {
  const highs = [];
  let guard = 0;
  while (highs.length < count && guard++ < count * 40) {
    const hemisphere = highs.length % 2 === 0 ? 1 : -1;
    const sinLat = hemisphere * (0.34 + rand() * 0.24);
    const lon = rand() * TAU;
    const radius = Math.sqrt(Math.max(0, 1 - sinLat * sinLat));
    const center = {
      x: Math.cos(lon) * radius, y: sinLat, z: Math.sin(lon) * radius,
    };
    // Real subtropical highs are ocean-centred (Azores, Pacific). Rejecting
    // land-centred candidates is what puts the big clear areas over water and
    // the deserts on their eastern flank, instead of scattering clear patches.
    if (terrain(center).oceanic < 0.45 && guard < count * 30) continue;
    highs.push({
      center,
      reach: 0.30 + rand() * 0.18,
      drift: 0.0011 * (hemisphere > 0 ? 1 : -1),
      strength: 0.8 + rand() * 0.45,
    });
  }
  return highs;
}

function wrapAngle(angle) {
  return angle - TAU * Math.round(angle / TAU);
}

// A low where it is at some hour. The renderer gets the same list: it winds its
// own smaller structure round these centres (see flowAt in thermal-field-wgsl).
export function lowsAt(system, hours) {
  return system.cyclones.map((cyclone) => {
    const center = rotateY(cyclone.center, hours * cyclone.drift);
    // A smooth seeded lifecycle, reconstructed from absolute time. No per-frame
    // RNG or recalibration: individual lows develop and dissipate independently.
    const age = hours * system.evolutionSpeed * 0.065 + cyclone.phase;
    return { center, reach: cyclone.reach, tropical: cyclone.tropical,
      wind: (cyclone.tropical ? WIND_UP.tropical : WIND_UP.extratropical) * (center.y < 0 ? -1 : 1),
      heading: 0.35 * Math.sin(cyclone.phase * 3) + hours * 0.003,
      strength: cyclone.strength * (0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.cos(age), 2)) };
  });
}

// The same lows as shader uniforms, in the frame the atlases drift in: centre
// scaled by reach, then the signed wind-up. An empty slot has no reach.
export const LOW_SLOTS = 8;
export function packLows(system, hours) {
  const packed = new Float32Array(LOW_SLOTS * 4);
  const lows = lowsAt(system, hours).sort((a, b) => b.reach * b.strength - a.reach * a.strength);
  lows.slice(0, LOW_SLOTS).forEach((low, i) => {
    const c = rotateY(low.center, -hours * system.advectionRadiansPerHour);
    packed.set([c.x * low.reach, c.y * low.reach, c.z * low.reach, low.wind], i * 4);
  });
  return packed;
}

// Angle by which the air at `r` radii has been carried round the centre.
function windUp(low, r) {
  if (r >= SPIRAL_REACH) return 0;
  const settle = 1 - smoothstep(SPIRAL_REACH * 0.55, SPIRAL_REACH, r);
  return low.wind * Math.log((SPIRAL_REACH + SPIRAL_CORE) / (r + SPIRAL_CORE)) * settle;
}

// Where the air now at a place would lie had the lows not wound it up. Noise
// read there comes out drawn into the spirals the real cloud bands follow.
function unwindFlow(lows, direction) {
  let flow = direction;
  for (const low of lows) {
    const cosine = dot(flow, low.center);
    const r = Math.acos(clamp(cosine, -1, 1)) / low.reach;
    if (r >= SPIRAL_REACH) continue;
    const angle = -windUp(low, r), c = Math.cos(angle), s = Math.sin(angle);
    const side = cross(low.center, flow), along = cosine * (1 - c);
    flow = { x: flow.x * c + side.x * s + low.center.x * along,
      y: flow.y * c + side.y * s + low.center.y * along,
      z: flow.z * c + side.z * s + low.center.z * along };
  }
  return flow;
}

// The same for a point in the drifting frame, from packed lows: flowAt() of the shaders.
export function unwindPacked(packed, point) {
  let flow = point;
  for (let i = 0; packed && i < packed.length; i += 4) {
    const reach = Math.hypot(packed[i], packed[i + 1], packed[i + 2]);
    if (!(reach > 0)) continue;
    const axis = { x: packed[i] / reach, y: packed[i + 1] / reach, z: packed[i + 2] / reach };
    const along = dot(flow, axis), length = Math.hypot(flow.x, flow.y, flow.z);
    const r = Math.sqrt(Math.max(0, 2 - 2 * along / length)) / reach;
    if (r >= SPIRAL_REACH) continue;
    const angle = -0.5 * windUp({ wind: packed[i + 3] }, r), c = Math.cos(angle), s = Math.sin(angle);
    const side = cross(axis, flow);
    flow = { x: flow.x * c + side.x * s + axis.x * along * (1 - c),
      y: flow.y * c + side.y * s + axis.y * along * (1 - c),
      z: flow.z * c + side.z * s + axis.z * along * (1 - c) };
  }
  return flow;
}

// One cyclone's contribution at a direction. A mature low is a comma: the warm
// conveyor climbs along the cold front, wraps round the pole side of the centre
// and ends in the head, with a tongue of dry air wound in right behind it. A
// tropical one has a round dense core with an eye, and rain bands outside.
function cycloneAt(low, direction, bend) {
  const { center, reach, strength } = low;
  const angular = Math.acos(clamp(dot(direction, center), -1, 1));
  const r = angular / reach;
  if (r >= 5.2) return null;
  const { a, b } = tangentBasis(center);
  const azimuth = Math.atan2(dot(direction, b), dot(direction, a)) * (center.y < 0 ? -1 : 1);
  const wind = Math.abs(low.wind), grade = Math.sqrt(1 + wind * wind);
  // Zero along the main band, growing anticlockwise (north up).
  const turn = wrapAngle(azimuth + wind * Math.log(r + SPIRAL_CORE) - low.heading + bend * smoothstep(0.6, 2.4, r));
  // Distance from the centre line of the band, in radii of the head.
  const across = r * turn / grade;
  const outer = 1 - smoothstep(3.2, 5.0, r);

  if (low.tropical) {
    const eye = 1 - smoothstep(0.07, 0.17, r);
    const eyewall = smoothstep(0.09, 0.17, r) * (1 - smoothstep(0.34, 0.6, r)) * strength;
    const shield = (1 - smoothstep(0.7, 1.15, r)) * strength;
    let arms = 0;
    for (let k = 0; k < 3; k++) {
      const s = r * wrapAngle(turn - k * TAU / 3) / grade;
      const width = 0.13 + 0.05 * r;
      arms = Math.max(arms, Math.exp(-(s * s) / (width * width)) * (k ? 0.75 : 1));
    }
    const spiral = arms * smoothstep(0.35, 0.8, r) * (1 - smoothstep(1.6, 3.3, r)) * strength * (1 - eye);
    // Between its bands a hurricane is ringed by sinking, clear air.
    const drySlot = (1 - arms) * smoothstep(0.75, 1.2, r) * (1 - smoothstep(1.8, 3.4, r)) * 0.75 * strength;
    return { center, angular, reach, shield, eye, eyewall, spiral, drySlot, coldFront: 0, warmFront: 0,
      front: 0, warmShield: 0, coldAir: 0, inner: r < 1.55 };
  }

  // The rear edge of the band is a sharp wall of descending air, ahead of it
  // the cloud thins out over the warm sector.
  const width = 0.13 + 0.30 * Math.exp(-r * 1.1);
  const edge = across / (width * (across < 0 ? 0.72 : 1.25));
  const band = Math.exp(-edge * edge * (1 + 0.35 * edge * edge));
  const tail = smoothstep(0.75, 1.35, r) * outer;
  const coldFront = band * tail * (0.45 + 0.55 * strength);
  const spiral = band * smoothstep(0.03, 0.22, r) * (1 - smoothstep(1.1, 1.9, r)) * strength;
  const shield = (1 - smoothstep(0.25, 1.0, r)) * smoothstep(-0.1, 1.3, turn + 0.5) * strength;
  const dryTurn = (turn + 0.95) / 0.62;
  const drySlot = Math.exp(-dryTurn * dryTurn) * smoothstep(0.12, 0.45, r) * (1 - smoothstep(2.2, 3.8, r)) * strength;
  const warmTurn = (turn - 0.85) / 0.75;
  const warmShield = Math.exp(-warmTurn * warmTurn) * smoothstep(0.35, 0.8, r) * (1 - smoothstep(1.5, 2.5, r)) * strength;
  const coldTurn = (turn + 2.15) / 0.75;
  const coldAir = Math.exp(-coldTurn * coldTurn) * smoothstep(0.5, 1.1, r) * (1 - smoothstep(2.2, 3.6, r)) * strength;
  const warmFront = warmShield * smoothstep(0.35, 0.8, warmShield) * 0.82;
  return { center, angular, reach, shield, eye: 0, eyewall: 0, spiral, drySlot, coldFront, warmFront,
    front: Math.max(coldFront, warmFront), warmShield, coldAir, inner: r < 1.55 };
}

// ---------------------------------------------------------------------------
// Field evaluation
// ---------------------------------------------------------------------------

// The lows only depend on the hour, and a whole atlas is baked for one hour.
const lowsCache = new WeakMap();
function currentLows(system, hours) {
  let cached = lowsCache.get(system.cyclones);
  if (cached?.hours !== hours || cached.speed !== system.evolutionSpeed) {
    cached = { hours, speed: system.evolutionSpeed, lows: lowsAt(system, hours) };
    lowsCache.set(system.cyclones, cached);
  }
  return cached.lows;
}

function cloudObstruction(lowMask, midMask, highMask) {
  return 1
    - (1 - lowMask * ORBITAL_OPACITY.low)
    * (1 - midMask * ORBITAL_OPACITY.mid)
    * (1 - highMask * ORBITAL_OPACITY.high);
}

// The coverage solver only needs structure, without thermodynamics.
function evaluateField(system, directionValue, hours, full) {
  const direction = unitVector(directionValue);
  const advected = rotateY(direction, -hours * system.advectionRadiansPerHour);
  const sinLat = direction.y;
  const absLatitude = Math.abs(sinLat);
  const lonAngle = Math.atan2(advected.z, advected.x);

  const terrain = terrainDerivatives(system, direction);
  const oceanic = clamp(terrain.oceanic);

  // Everything smaller than a pressure system is read where the air came from,
  // so it lies along the bands of the lows instead of across them.
  const lows = currentLows(system, hours);
  const parcel = rotateY(unwindFlow(lows, direction), -hours * system.advectionRadiansPerHour);

  // -- Circulation skeleton -------------------------------------------------
  // The rain belt meanders and is made of clusters of storms, with open water
  // between them. It never closes into a wall round the equator.
  const itczShift = fbm(system.macroNoise, advected, 1.1, 2) * 0.20
    + 0.058 * Math.sin(lonAngle * 3 - system.wavePhase);
  const itczWave = smoothstep(-0.20, 0.34,
    fbm(system.macroNoise, advected, 4.3, 3, 0.55) + 0.24 * fbm(system.macroNoise, advected, 1.3, 1));
  const itczBelt = gaussian(sinLat, itczShift, 0.085 + 0.05 * itczWave);
  const itcz = (1.62 * itczWave - 0.22) * itczBelt;

  // Rossby waves displace the storm track in longitude, so mid latitudes are
  // alternately stormy and clear rather than banded.
  const rossby = Math.sin(lonAngle * 5 + system.wavePhase)
    * 0.55 + Math.sin(lonAngle * 3 - system.wavePhase * 1.7) * 0.45;
  const trackCenter = 0.71 + rossby * 0.13;
  const track = (0.22 + 0.42 * rossby) * gaussian(absLatitude, trackCenter, 0.16);

  const subsidenceBand = 0.60 * gaussian(absLatitude, 0.40, 0.17);
  const polarDry = 0.34 * smoothstep(0.84, 1.0, absLatitude);

  // Under the eastern, equatorward side of a high the sea is cold and a sheet
  // of low cloud forms below the inversion, with a clean edge towards the west.
  let highCells = 0;
  let marineDeck = 0;
  for (const high of system.highs) {
    const center = rotateY(high.center, hours * high.drift);
    const angular = Math.acos(clamp(dot(direction, center), -1, 1));
    if (angular > high.reach * 2.1) continue;
    highCells += high.strength * smoothstep(high.reach * 1.6, 0, angular);
    const { a: east, b: north } = tangentBasis(center);
    const x = dot(direction, east) / high.reach - 0.62;
    const y = dot(direction, north) * Math.sign(center.y) / high.reach + 0.42;
    marineDeck = Math.max(marineDeck, Math.exp(-(x * x * 1.9 + y * y * 3.4)) * high.strength);
  }
  marineDeck *= oceanic * smoothstep(0.08, 0.2, absLatitude);

  let shield = 0;
  let spiral = 0;
  let drySlot = 0;
  let eyewall = 0;
  let eye = 0;
  let front = 0;
  let coldFront = 0;
  let warmFront = 0;
  let warmShield = 0;
  let coldAir = 0;
  let nearestFront = Math.PI;
  let insideCyclone = 0;
  let cycloneEyeDistance = Math.PI;
  const circulation = { x: 0, y: 0, z: 0 };
  // Fronts wander: a drawn spiral would be recognised at once.
  const bend = 0.55 * fbm(system.windNoise, advected, 2.6, 3);
  for (const low of lows) {
    const c = cycloneAt(low, direction, bend);
    if (!c) continue;
    shield = Math.max(shield, c.shield);
    spiral = Math.max(spiral, c.spiral);
    drySlot = Math.max(drySlot, c.drySlot);
    eyewall = Math.max(eyewall, c.eyewall);
    eye = Math.max(eye, c.eye);
    front = Math.max(front, c.front);
    coldFront = Math.max(coldFront, c.coldFront);
    warmFront = Math.max(warmFront, c.warmFront);
    warmShield = Math.max(warmShield, c.warmShield);
    coldAir = Math.max(coldAir, c.coldAir);
    if (c.front > 0) {
      // A front's angular half-width scales with the parent low's reach, so a
      // strong response means the sample sits close to the line.
      nearestFront = Math.min(nearestFront, (1 - c.front) * c.reach * 0.5);
    }
    if (c.inner) insideCyclone = Math.max(insideCyclone, c.shield);
    // Flow around the low, reversing handedness across the equator. Fade
    // through the eye so the centre never has a singular compass bearing.
    const swirl = (c.shield * 1.4 + c.eyewall * 1.8 + c.spiral * 0.55) * (1 - c.eye);
    if (swirl > 0) {
      const axis = cross(c.center, direction);
      const scale = swirl * Math.sign(c.center.y) / Math.max(0.06 * c.reach, Math.sin(c.angular));
      circulation.x += axis.x * scale;
      circulation.y += axis.y * scale;
      circulation.z += axis.z * scale;
    }
    cycloneEyeDistance = Math.min(cycloneEyeDistance, c.angular);
  }
  // Another low's dry air does not cut a front that is still being fed.
  drySlot *= 1 - 0.85 * coldFront;

  // -- Orography ------------------------------------------------------------
  // Broad convergence belt between tropical easterlies and westerlies.
  const zonal = Math.sin(absLatitude * Math.PI * 1.9) * (2 * smoothstep(0.26, 0.34, absLatitude) - 1);
  const { a: eastAxis, b: northAxis } = terrain.basis;
  const east = zonal + fbm(system.windNoise, advected, 2.1, 3) * 0.35 + dot(circulation, eastAxis);
  const north = fbm(system.windNoise, advected, 1.7, 2) * 0.42 + dot(circulation, northAxis);
  const windLocal = normalize({ x: east, y: 0, z: north });
  const flow = smoothstep(0, 0.17, Math.hypot(east, north)) * (1 - smoothstep(0.995, 1, absLatitude));
  // Express the wind in the local tangent basis to dot it against the gradient.
  const windA = windLocal.x;
  const windB = windLocal.z;
  const upslope = (windA * terrain.gradient.a + windB * terrain.gradient.b) * flow;
  const orographicLift = clamp(upslope * 26);
  const leeDrying = clamp(-upslope * 26) * clamp(terrain.elevation01 * 2.4);

  // -- Potentials -----------------------------------------------------------
  // Inside a system the noise only frays it. In between it is all there is.
  const organised = clamp(Math.max(front, spiral, shield, eyewall, marineDeck));
  const macroTexture = fbm(system.macroNoise, parcel, 2.7, 5, 0.56) * (0.78 - 0.48 * organised);
  const midAdvected = rotateY(parcel, -hours * system.advectionRadiansPerHour * 0.25);
  const highAdvected = rotateY(parcel, -hours * system.advectionRadiansPerHour * 0.65);
  const midTexture = fbm(system.midNoise, midAdvected, 2.9, 4, 0.5) * 0.55;
  // The jet draws ice cloud out along the parallels.
  const highTexture = fbm(system.highNoise, { x: highAdvected.x, y: highAdvected.y * 2.6, z: highAdvected.z }, 2.0, 4, 0.52) * 0.6;

  const lowPotential = system.coverageBias
    + itcz + track + macroTexture + marineDeck * 1.55
    + shield * 0.75 + spiral * 1.35 + eyewall * 1.5 + front * 1.42 + coldAir * 0.38 - drySlot * 1.25
    + orographicLift * 0.6
    - subsidenceBand - polarDry - highCells * 0.62 * (1 - marineDeck)
    - leeDrying * 0.5 - eye * 1.9;

  const midPotential = system.coverageBias * 0.85
    + midTexture + front * 1.15 + shield * 0.7 + spiral * 0.95 + warmShield * 0.75 + itcz * 0.42 - drySlot * 1.1
    + orographicLift * 0.6
    - subsidenceBand * 0.85 - highCells * 0.8 - leeDrying * 0.4
    - polarDry * 0.5 - coldAir * 0.4 - 0.18;

  // Jet-stream shear band feeds cirrus; anvil outflow feeds the rest.
  const jet = gaussian(absLatitude, 0.66, 0.2);
  const anvilOutflow = clamp(eyewall * 1.4 + spiral * 0.5 + itcz * 0.55);
  const highPotential = system.coverageBias * 0.8
    + highTexture + jet * 0.35 + front * 0.95 + warmShield * 1.25 + anvilOutflow * 0.9 - drySlot * 0.7
    + itcz * 0.35 - highCells * 0.55 - polarDry * 0.35 - coldAir * 0.3 - 0.24;

  // Thresholding a low-frequency potential is what makes coverage an AREA
  // property (C5): moving the threshold grows and shrinks whole systems.
  const lowMask = smoothstep(-COVERAGE_RAMP, COVERAGE_RAMP, lowPotential);
  const midMask = smoothstep(-COVERAGE_RAMP, COVERAGE_RAMP, midPotential);
  const highMask = smoothstep(-COVERAGE_RAMP, COVERAGE_RAMP, highPotential);

  const obstruction = cloudObstruction(lowMask, midMask, highMask);

  if (!full) return { obstruction, lowPotential, midPotential, highPotential };

  // -- Thermodynamics -------------------------------------------------------
  let cosSun = 0;
  if (full !== 'atlas' || system.diurnalRangeK !== 0) {
    const sunDirection = rotateY(system.sunDirection,
      hours * TAU / system.rotationPeriodHours);
    const lights = system.lightDirectionsAt?.(hours);
    cosSun = Array.isArray(lights)
      ? Math.max(-1, ...lights.filter(light => light.irradianceFraction > 0).map(light =>
        dot(direction, { x: light.direction[0], y: light.direction[1], z: light.direction[2] })))
      : dot(direction, sunDirection);
  }
  const nightSide = full === 'atlas' ? 0 : smoothstep(0.1, -0.14, cosSun);

  const temperatureK = system.baseTemperatureK
    - absLatitude * absLatitude * system.polarCoolingK
    - terrain.elevationMeters * 0.0065
    + cosSun * system.diurnalRangeK * 0.5
    - lowMask * 2.4;

  const humidity = clamp(
    0.26
    + oceanic * 0.30
    + Math.max(0, itcz) * 0.16
    + marineDeck * 0.1
    + lowMask * 0.17
    + shield * 0.12
    + front * 0.14
    + fbm(system.humidityNoise, advected, 2.6, 3) * 0.14
    - leeDrying * 0.24
    - highCells * 0.13
    - polarDry * 0.16
    - terrain.elevation01 * 0.10);
  const midHumidity = clamp(0.5 * (midMask + 0.5)
    + front * 0.3 + midTexture * 0.35 - highCells * 0.22 - 0.14);
  const highHumidity = clamp(0.5 * (highMask + 0.45)
    + anvilOutflow * 0.35 + highTexture * 0.3 - 0.12);

  const dewpointK = temperatureK - dewpointDepression(humidity);

  const windSpeedMs = flow * (1 - eye * 0.94) * clamp(
    system.baseWindSpeed * (0.42 + Math.abs(zonal) * 0.75)
    + eyewall * 48 + front * 16 + spiral * 9
    + orographicLift * 10, 0.4, 90);
  const shear = clamp(jet * 0.62 + front * 0.42 + Math.abs(zonal) * 0.22
    + fbm(system.windNoise, advected, 3.3, 2) * 0.16);

  // Convective energy is a CAPE proxy: warm, humid, and not capped from above.
  const warmth = smoothstep(272, 302, temperatureK);
  const convective = clamp(
    warmth * (humidity - 0.34) * 1.9
    + Math.max(0, itcz) * 0.42 + eyewall * 0.62 + (insideCyclone > 0 ? spiral * 0.2 : 0)
    + coldFront * 0.3 + coldAir * 0.35
    - subsidenceBand * 0.28 - highCells * 0.24 - marineDeck * 0.7);
  // Subsidence inversions are the strongest stabilizers; deep convection is the
  // strongest destabilizer. Stratus needs the former, cumulonimbus the latter.
  const stability = clamp(0.5
    + subsidenceBand * 0.42 + highCells * 0.3 + polarDry * 0.35 + marineDeck * 0.4
    + (1 - warmth) * 0.22
    - convective * 0.85 - eyewall * 0.4);

  const frontProximity = clamp(Math.max(front,
    smoothstep(0.22, 0.0, nearestFront) * 0.85));
  const frontDistance = nearestFront * system.radiusMeters;

  const lclMeters = liftingCondensationLevel({
    temperatureK, dewpointK, orographicLift, stability,
  });

  // Keep the moist conveyor distinct from general cloud cover. Potential
  // saturates across the whole low, including gaps between its arms.
  const rainband = clamp(Math.max(front, spiral, eyewall, shield * 0.62, itcz * 0.5)
    - drySlot * 0.75 - eye);
  if (full === 'atlas') {
    return { lowPotential, highPotential, rainband, convective, stability, humidity, lclMeters };
  }

  const sample = {
    kind: 'weather-sample',
    direction,
    hours,
    regime: null,
    // Coverage / area structure (C5, C1)
    lowMask, midMask, highMask, obstruction,
    lowPotential, midPotential, highPotential,
    clearSkyMask: 1 - obstruction,
    covered: obstruction >= OCCUPANCY_THRESHOLD,
    // Synoptic geometry
    frontDistance,
    frontProximity,
    coldFront, warmFront, rainband,
    cycloneField: {
      eyeDistance: cycloneEyeDistance * system.radiusMeters,
      eyewall, spiral, shield, eye,
    },
    // Thermodynamics
    temperatureK, dewpointK, humidity, midHumidity, highHumidity,
    lclMeters,
    convectiveEnergy: convective * 3200,   // J/kg-ish, for downstream physics
    convective,
    stability,
    // Winds
    windVector: {
      x: windLocal.x * eastAxis.x + windLocal.z * northAxis.x,
      y: windLocal.x * eastAxis.y + windLocal.z * northAxis.y,
      z: windLocal.x * eastAxis.z + windLocal.z * northAxis.z,
      speed: windSpeedMs,
    },
    windSpeedMs,
    windSpeed: clamp(windSpeedMs / 40),
    shear,
    // Surface context
    orographicLift,
    leeDrying,
    oceanic,
    terrainConcavity: terrain.concavity,
    elevationMeters: terrain.elevationMeters,
    absLatitude,
    nightSide,
    solarElevation: cosSun,
  };

  sample.regime = classifyRegime(sample, {
    itcz: itczBelt * itczWave, subsidenceBand, highCells, insideCyclone, polarDry,
  });
  const weights = speciesWeights(sample);
  sample.speciesWeights = weights.weights;
  sample.familyAmounts = weights.familyAmounts;
  return Object.freeze(sample);
}

function classifyRegime(sample, structure) {
  if (structure.insideCyclone > 0.28) return 'cyclone';
  if (sample.frontProximity > 0.45) return 'frontal';
  if (sample.absLatitude > 0.84) return 'polar';
  if (structure.itcz > 0.5) return 'itcz';
  if (sample.orographicLift > 0.4 || sample.leeDrying > 0.4) return 'orographic';
  if (structure.subsidenceBand + structure.highCells > 0.5) {
    return 'subtropical-high';
  }
  return sample.covered ? 'frontal' : 'subtropical-high';
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

// Per-point lifting condensation level in metres (D5, S1b).
//
// Physical basis: air lifted from the surface saturates where its temperature
// falls to the dewpoint. Espy's field approximation LCL ≈ 125 · (T − Td) gives
// roughly 500 m over warm humid ocean, 2500 m over dry interior, and 4000 m+
// over desert. Terrain-forced ascent lowers it on windward slopes; a strong
// subsidence inversion caps a shallow well-mixed layer and lowers it further.
//
// This function is why a cloud deck stops being a ceiling: its altitude becomes
// a property of local air, so it varies continuously across the planet (S1b).
export function liftingCondensationLevel(thermodynamics = {}) {
  const temperatureK = finite(thermodynamics.temperatureK, 288);
  const dewpointK = finite(thermodynamics.dewpointK, 278);
  const orographicLift = clamp(finite(thermodynamics.orographicLift, 0));
  const stability = clamp(finite(thermodynamics.stability, 0.5));
  const depression = Math.max(0, temperatureK - dewpointK);
  const raw = 125 * depression
    * (1 - orographicLift * 0.38)
    * (1 - Math.max(0, stability - 0.55) * 0.35);
  return clamp(raw, CLOUD_LCL_MIN_METERS, CLOUD_LCL_MAX_METERS);
}

// Soft acceptance of one trigger window. Fully satisfied inside [min,max], and
// falling off over a margin proportional to the window width so a narrow window
// is genuinely selective while a wide one is permissive.
function windowScore(value, window) {
  const [min, max] = window;
  if (value >= min && value <= max) return 1;
  const margin = Math.max(0.06, (max - min) * 0.3);
  const distance = value < min ? min - value : value - max;
  return Math.max(0, 1 - distance / margin);
}

// Nearest-fit fallback used only when every strict trigger in one family is
// zero. A synoptic low-cloud mask cannot legitimately resolve to "no low-cloud
// genus": the mask owns WHERE cloud exists, while triggers choose WHAT it is.
// Exponential tails retain that nearest choice without making out-of-window
// species compete during normal conditions.
function windowLogAffinity(value, window) {
  const [min, max] = window;
  if (value >= min && value <= max) return 0;
  const margin = Math.max(0.06, (max - min) * 0.3);
  const distance = value < min ? min - value : value - max;
  return -3 * distance / margin;
}

const SPECIES_COMPILED = CLOUD_SPECIES.map((species, idx) => ({
  species,
  id: species.id,
  family: species.family,
  idx,
  triggerEntries: Object.entries(species.triggers),
}));
const CUMULONIMBUS_IDX = SPECIES_COMPILED.findIndex((s) => s.id === 'cumulonimbus');
const ANVIL_IDX = SPECIES_COMPILED.findIndex((s) => s.id === 'anvil');
const SPECIES_FAMILIES = ['low', 'mid', 'high'].map((family) => ({
  family,
  members: SPECIES_COMPILED.filter((s) => s.family === family),
}));
const SPECIAL_SPECIES = SPECIES_COMPILED.filter((s) => s.family === 'special');

function fallbackSpeciesLogScoreCompiled(compiled, weather) {
  if (compiled.id === 'anvil') return -Infinity;
  let score = 0;
  const entries = compiled.triggerEntries;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    score += windowLogAffinity(finite(weather[entry[0]], 0), entry[1]);
  }
  return score;
}

// Score every species against a weather sample's trigger windows.
//
// Weights are normalized WITHIN each family, then scaled by that family's area
// amount. Normalizing all sixteen together would be wrong: low, mid and high
// decks genuinely coexist over the same point, so they must not compete. The
// returned weight is therefore directly "how much of this genus is here", which
// is what the density function consumes.
export function speciesWeights(weather) {
  if (!weather) throw new TypeError('speciesWeights() needs a weather sample');
  const rawScores = new Float64Array(SPECIES_COMPILED.length);
  for (let i = 0; i < SPECIES_COMPILED.length; i++) {
    const entries = SPECIES_COMPILED[i].triggerEntries;
    let score = 1;
    for (let j = 0; j < entries.length; j++) {
      const entry = entries[j];
      const value = finite(weather[entry[0]], 0);
      score *= windowScore(value, entry[1]);
      if (score <= 0) break;
    }
    rawScores[i] = score;
  }

  // An anvil only exists downwind of a tower that reached the tropopause.
  // Without this gate the high family would grow ice sheets over calm air.
  if (ANVIL_IDX >= 0) {
    const parentScore = CUMULONIMBUS_IDX >= 0 ? rawScores[CUMULONIMBUS_IDX] : 0;
    rawScores[ANVIL_IDX] *= clamp(parentScore * 2.5);
  }

  const familyAmounts = {
    low: clamp(finite(weather.lowMask, 0)),
    mid: clamp(finite(weather.midMask, 0)),
    high: clamp(finite(weather.highMask, 0)),
  };

  const weights = {};
  for (let f = 0; f < SPECIES_FAMILIES.length; f++) {
    const { family, members } = SPECIES_FAMILIES[f];
    const len = members.length;
    const scores = new Float64Array(len);
    let total = 0;
    for (let i = 0; i < len; i++) {
      const s = rawScores[members[i].idx];
      scores[i] = s;
      total += s;
    }
    if (total <= 1e-6) {
      let bestLog = -Infinity;
      for (let i = 0; i < len; i++) {
        const ls = fallbackSpeciesLogScoreCompiled(members[i], weather);
        scores[i] = ls;
        if (ls > bestLog) bestLog = ls;
      }
      total = 0;
      for (let i = 0; i < len; i++) {
        const es = Math.exp(scores[i] - bestLog);
        scores[i] = es;
        total += es;
      }
    }
    const amount = familyAmounts[family];
    familyAmounts[family] = amount;
    for (let index = 0; index < len; index++) {
      weights[members[index].id] = total > 1e-6
        ? amount * (scores[index] / total) : 0;
    }
  }
  for (let i = 0; i < SPECIAL_SPECIES.length; i++) {
    const sp = SPECIAL_SPECIES[i];
    weights[sp.id] = rawScores[sp.idx] || 0;
  }
  return { weights, familyAmounts };
}

// Sample the full weather state for one unit-sphere direction.
//
// Deterministic: identical (system, direction, timeHours) always yields an
// identical result. C1 depends on this, and so does the world lock.
export function sampleWeather(system, direction, timeHours = 0) {
  if (system?.kind !== 'weather-system') {
    throw new TypeError('sampleWeather() expects a system from createWeatherSystem()');
  }
  return evaluateField(system, direction, finite(timeHours, 0), true);
}

export function sampleWeatherAtlasChannels(system, direction, timeHours = 0) {
  if (system?.kind !== 'weather-system') {
    throw new TypeError('sampleWeatherAtlasChannels() expects a system from createWeatherSystem()');
  }
  return evaluateField(system, direction, finite(timeHours, 0), 'atlas');
}

// Derive surface precipitation intensity (0..1) from active storm/frontal genera.
// Towering cumulus congestus only drops localized showers when moisture and
// convective instability are both strong, avoiding continuous dry-sky drizzle.
export function samplePrecipitation(weather) {
  const w = weather?.speciesWeights;
  if (!w) return 0;
  const humidity = clamp(finite(weather.humidity, 0));
  const convective = clamp(finite(weather.convective, 0));
  const congestusShower = (w.cumulusCongestus || 0) * 0.45
    * smoothstep(0.68, 0.86, humidity)
    * smoothstep(0.68, 0.84, convective);
  return clamp(
    (w.nimbostratus || 0) * 0.85
    + (w.cumulonimbus || 0)
    + congestusShower,
  );
}

// Equal-area sampling directions. The Fibonacci lattice gives near-uniform
// spherical area per sample, which is required for an AREA measurement — a
// lat/lon grid would over-count the poles and quietly bias the contract.
export function fibonacciDirections(count) {
  const directions = new Array(count);
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let index = 0; index < count; index++) {
    const y = 1 - 2 * (index + 0.5) / count;
    const radius = Math.sqrt(Math.max(0, 1 - y * y));
    const angle = index * golden;
    directions[index] = {
      x: Math.cos(angle) * radius, y, z: Math.sin(angle) * radius,
    };
  }
  return directions;
}

// Measure the fraction of the planet's surface that is cloud-covered, as seen
// from orbit. This is a COUNT of occupied directions, not an average density —
// averaging a density is exactly the C5 mistake.
export function measureCoverage(system, hours = 0, samples = 2048) {
  const directions = fibonacciDirections(Math.max(64, Math.round(samples)));
  let occupied = 0;
  for (const direction of directions) {
    if (evaluateField(system, direction, hours, false).obstruction
      >= OCCUPANCY_THRESHOLD) occupied++;
  }
  return occupied / directions.length;
}

// Solve the synoptic threshold until the measured cloud-covered AREA fraction
// matches the authored coverage within COVERAGE_TOLERANCE.
//
// The knob is a single bias added to every potential BEFORE thresholding, so
// raising coverage grows the existing weather systems outward rather than
// fading in cloud everywhere. That distinction is the whole of C5: the same
// measured 0.5 can be half the planet under organized systems, or the entire
// planet under a uniform half-density haze, and only the former looks like
// Earth from orbit.
export function calibrateCoverage(system, targetCoverage, options = {}) {
  const target = clamp(finite(targetCoverage, 0.5), 0.02, 0.98);
  const samples = Math.max(256, Math.round(finite(options.samples, 2048)));
  const hours = finite(options.hours, 0);
  const iterations = Math.max(6, Math.round(finite(options.iterations, 20)));
  // The potential's dynamic range is roughly +/-2.5; this bracket covers a
  // fully clear and a fully overcast planet.
  let low = -2.6;
  let high = 2.6;
  let measured = NaN;
  // Only the three additive biases change during bisection. Sample the
  // terrain, pressure systems, wind and noise once per direction. Keep this
  // cache local to the solve so it never survives a time or planet change.
  const neutral = { ...system, coverageBias: 0 };
  const fields = fibonacciDirections(samples).map(dir => evaluateField(neutral, dir, hours, false));
  let bias = 0;
  for (let step = 0; step < iterations; step++) {
    bias = (low + high) * 0.5;
    let occupied = 0;
    for (const field of fields) {
      const obstruction = step === 0 ? field.obstruction : cloudObstruction(
        smoothstep(-COVERAGE_RAMP, COVERAGE_RAMP, field.lowPotential + bias),
        smoothstep(-COVERAGE_RAMP, COVERAGE_RAMP, field.midPotential + bias * 0.85),
        smoothstep(-COVERAGE_RAMP, COVERAGE_RAMP, field.highPotential + bias * 0.8));
      if (obstruction >= OCCUPANCY_THRESHOLD) occupied++;
    }
    measured = occupied / samples;
    if (Math.abs(measured - target) <= COVERAGE_TOLERANCE * 0.4) break;
    if (measured < target) low = bias; else high = bias;
  }
  system.coverageBias = bias;
  system.measuredCoverage = measured;
  system.targetCoverage = target;
  return { bias, measured, target };
}

// Build a weather system for a planet.
//
// `options.targetCoverage` is the orbital area fraction from the astronomy
// dossier. Construction runs calibrateCoverage() so the returned system
// actually satisfies that contract instead of merely storing the number.
export function createWeatherSystem(seed, options = {}) {
  const namespace = `${String(seed)}:cloud-weather:v${WEATHER_SYSTEM_VERSION}`;
  const rand = makeRng(`${namespace}:layout`);
  const terrain = typeof options.terrain === 'function'
    ? options.terrain : createDefaultTerrain(namespace);

  const system = {
    kind: 'weather-system',
    version: WEATHER_SYSTEM_VERSION,
    seed: String(seed),
    namespace,
    terrain,
    radiusMeters: Math.max(1, finite(options.radiusMeters, DEFAULT_RADIUS_METERS)),
    rotationPeriodHours: Math.max(0.5, finite(options.rotationPeriodHours, 24)),
    baseTemperatureK: finite(options.temperatureK, 289),
    polarCoolingK: clamp(finite(options.polarCoolingK, 52), 0, 180),
    diurnalRangeK: clamp(finite(options.diurnalRangeK, 9), 0, 60),
    baseWindSpeed: clamp(finite(options.windSpeed, 15), 0.5, 90),
    sunDirection: unitVector(options.sunDirection || { x: 1, y: 0, z: 0 }),
    advectionRadiansPerHour: (0.004 + rand() * 0.008)
      * clamp(finite(options.weatherSpeed, 1), 0, 8),
    evolutionSpeed: clamp(finite(options.weatherSpeed, 1), 0, 8),
    wavePhase: rand() * TAU,
    macroNoise: new Simplex(makeRng(`${namespace}:macro`)),
    midNoise: new Simplex(makeRng(`${namespace}:mid`)),
    highNoise: new Simplex(makeRng(`${namespace}:high`)),
    humidityNoise: new Simplex(makeRng(`${namespace}:humidity`)),
    windNoise: new Simplex(makeRng(`${namespace}:wind`)),
    coverageBias: 0,
    measuredCoverage: NaN,
    targetCoverage: clamp(finite(options.targetCoverage, 0.5), 0.02, 0.98),
  };
  system.cyclones = placeCyclones(rand, 5 + Math.floor(rand() * 4));
  system.highs = placeSubtropicalHighs(rand, 4 + Math.floor(rand() * 3), terrain);

  calibrateCoverage(system, system.targetCoverage, {
    samples: Math.round(finite(options.calibrationSamples, 2048)),
    iterations: Math.round(finite(options.calibrationIterations, 20)),
  });
  return system;
}

// Deterministic fingerprint of the cloud field. Distinct from
// weatherFieldFingerprint() in weather-field.js: that one covers gameplay
// production weather, this one covers the CPU candidate model.
export function weatherSystemFingerprint(system, hours = 0, samples = 96) {
  let hash = strHash32(`${system.namespace}|${system.coverageBias.toFixed(6)}`);
  for (const direction of fibonacciDirections(Math.max(16, samples))) {
    const sample = sampleWeather(system, direction, hours);
    for (const value of [
      sample.lowMask, sample.midMask, sample.highMask,
      sample.humidity, sample.lclMeters / 1000, sample.convective,
      sample.stability, sample.shear, sample.frontProximity,
    ]) {
      const quantized = Math.round(finite(value, 0) * 4096);
      hash ^= quantized & 0xff;
      hash = Math.imul(hash, 16777619);
      hash ^= (quantized >>> 8) & 0xff;
      hash = Math.imul(hash, 16777619) >>> 0;
    }
  }
  return `cloud-weather-v${WEATHER_SYSTEM_VERSION}:`
    + `${(hash >>> 0).toString(16).padStart(8, '0')}`;
}
