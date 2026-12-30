// What the air of each planet and moon is made of, and what it does to light.
//
// A world carries a pressure, a temperature and a gravity; its kind says which
// gases, which grains and which absorbing gas it holds. Scale height, column
// and colour follow from those. Free of Three.js and of the world RNG, so it
// can change without moving any terrain.

import {
  createAtmosphereProfile, mieCoefficients, OZONE_ABSORPTION, rayleighCoefficients,
} from './atmosphere-physics.js';
import { surfaceGravity } from './universe-scale.js';
import { GIANT_FAMILIES, giantFamily } from './giant-climate.js';

// Earth's air: 8 km scale height at 286 K, 28.97 g/mol and 1 g.
const AIR = { scaleHeight: 8000, temperatureK: 286, molarMass: 28.97, radius: 6371000 };

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / Math.max(1e-9, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function seedFloat(seed, salt = 0) {
  // FNV-1a and a finaliser: never touches the world RNG.
  let h = 2166136261 >>> 0;
  for (const c of `${seed}:${salt}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// Molar mass in g/mol, and Rayleigh scattering of a molecule against air's.
const GAS = {
  lush: { mass: 28.97, scatter: 1 }, // N2, O2
  ocean: { mass: 28, scatter: 1 }, // N2, O2, water vapour
  desert: { mass: 33, scatter: 1.1 }, // N2, CO2, Ar
  ice: { mass: 27, scatter: 1.05 }, // N2, CH4
  lava: { mass: 44, scatter: 0.07 }, // CO2, SO2: they keep nearly all the blue they turn aside
  toxic: { mass: 42, scatter: 0.15 }, // N2, CO2, Cl2, SO2: they keep most of the blue they turn aside
  barren: { mass: 41, scatter: 1.4 }, // Ar, CO2
  exotic: { mass: 30, scatter: 1.1 }, // N2, CH4, Xe
};

// Each kind of world has a few airs; its seed picks one.
//   haze   depth: optical depth at 550 nm straight up. slope: Angstrom
//          exponent, 0 for coarse dust, 1.3 for smoke. albedo: share of the
//          light a grain passes on, per channel. forward: phase asymmetry.
//          height: scale height as a share of the gas's.
//   ozone  in Earth layers, high up.
//   stain  optical depth of what only absorbs, all through the air: vapours,
//          and grains too fine to scatter.
// skyHex and atmoHex colour the star map and the planet palettes.
const AIRS = {
  lush: [
    { name: 'terran-azure', ozone: 1.4, skyHex: 0x72beff, atmoHex: 0x56abff,
      haze: { depth: 0.02, slope: 1.3, albedo: [0.95, 0.94, 0.93], forward: 0.8, height: 0.15 } },
    { name: 'cerulean-warm', ozone: 1.1, skyHex: 0x6fd0f5, atmoHex: 0x4cc4ee,
      haze: { depth: 0.032, slope: 0.8, albedo: [0.97, 0.97, 0.96], forward: 0.78, height: 0.17 } },
    { name: 'alpine-indigo', ozone: 1.8, skyHex: 0x68abff, atmoHex: 0x4d92ff,
      haze: { depth: 0.013, slope: 1.5, albedo: [0.95, 0.94, 0.93], forward: 0.8, height: 0.15 } },
  ],
  // Sea salt: coarse, white, low.
  ocean: [
    { name: 'pelagic-cobalt', ozone: 1.5, skyHex: 0x5bb2ff, atmoHex: 0x3f98ff,
      haze: { depth: 0.045, slope: 0.4, albedo: [0.99, 0.99, 0.98], forward: 0.78, height: 0.15 } },
    { name: 'marine-aquamarine', ozone: 1.0, skyHex: 0x5ccbe8, atmoHex: 0x3eb9db,
      haze: { depth: 0.055, slope: 0.3, albedo: [0.99, 0.99, 0.98], forward: 0.78, height: 0.17 } },
  ],
  // (Gas that scatters blue under grains that take it makes olive. Where dust or smog fills the
  // sky `gas` says how little of the light the gas itself turns aside.)
  // Iron oxide: coarse dust stirred through most of the air, and rust fine as
  // smoke. From a few kilometres up the ground still has to show through it.
  desert: [
    { name: 'martian-ochre', gas: 0.13, stain: [0, 0.03, 0.09], skyHex: 0xdca06b, atmoHex: 0xe89b5a,
      haze: { depth: 0.17, slope: -0.2, albedo: [0.98, 0.78, 0.52], forward: 0.66, height: 0.9 } },
    { name: 'arrakis-gold', gas: 0.11, stain: [0, 0.02, 0.09], skyHex: 0xe5b978, atmoHex: 0xf0be6e,
      haze: { depth: 0.15, slope: -0.1, albedo: [0.99, 0.85, 0.62], forward: 0.68, height: 0.9 } },
    { name: 'sienna-dusk', gas: 0.10, stain: [0, 0.05, 0.10], skyHex: 0xd48562, atmoHex: 0xe07a52,
      haze: { depth: 0.17, slope: -0.2, albedo: [0.97, 0.72, 0.48], forward: 0.64, height: 0.85 } },
  ],
  // Ice needles and little else. Radiation makes some ozone from the ice.
  ice: [
    { name: 'glacial-cyan', ozone: 1.0, skyHex: 0x7cc8e8, atmoHex: 0x60bce2,
      haze: { depth: 0.012, slope: 0.2, albedo: [0.99, 0.99, 0.99], forward: 0.8, height: 0.2 } },
    { name: 'frost-silver', ozone: 0.7, skyHex: 0x9ac6e4, atmoHex: 0x82b8de,
      haze: { depth: 0.03, slope: 0.1, albedo: [0.99, 0.99, 0.99], forward: 0.78, height: 0.2 } },
    { name: 'cryo-indigo', ozone: 1.6, skyHex: 0x72a8e4, atmoHex: 0x5c96de,
      haze: { depth: 0.012, slope: 1, albedo: [0.99, 0.99, 0.99], forward: 0.78, height: 0.2 } },
  ],
  // Ash, low and brown, and sulphur vapour that takes the blue. Black ground gives
  // back a fiftieth of the light: a veil that no other world would show lies over it
  // like paint, and gas that scatters blue under vapour that takes it makes olive.
  // So there is little of any: a dim brown sky, and red where the sun is low.
  lava: [
    { name: 'volcanic-ember', stain: [0, 0.042, 0.095], skyHex: 0x8a4a30, atmoHex: 0xd8602e,
      haze: { depth: 0.011, slope: 0, albedo: [0.92, 0.57, 0.33], forward: 0.62, height: 0.42 } },
    { name: 'smoky-bronze', stain: [0.004, 0.05, 0.12], skyHex: 0x86604a, atmoHex: 0xc87640,
      haze: { depth: 0.016, slope: 0.1, albedo: [0.90, 0.70, 0.48], forward: 0.62, height: 0.45 } },
  ],
  // Sulphuric droplets and salt dust, held aloft: a bright pale sky like a day
  // of blown sand, over clear enough ground. The chlorine or the sulphur in it
  // takes a little of the blue, enough to tell by, and not so much that iron,
  // clay and salt look the same through it.
  toxic: [
    { name: 'chlorine-chartreuse', stain: [0, 0.03, 0.12], skyHex: 0xc9c7a8, atmoHex: 0xcfcda6,
      haze: { depth: 0.19, slope: 0.1, albedo: [0.99, 0.98, 0.86], forward: 0.62, height: 2.2 } },
    { name: 'venusian-sulfur', stain: [0, 0.045, 0.16], skyHex: 0xd6caa0, atmoHex: 0xe0d09b,
      haze: { depth: 0.20, slope: 0.1, albedo: [0.99, 0.96, 0.8], forward: 0.64, height: 2.2 } },
  ],
  barren: [
    { name: 'regolith-taupe', skyHex: 0x9b9286, atmoHex: 0xb4a490,
      haze: { depth: 0.24, slope: 0.1, albedo: [0.95, 0.9, 0.82], forward: 0.72, height: 0.35 } },
    { name: 'dusty-amber-slate', skyHex: 0xa59482, atmoHex: 0xc2a88c,
      haze: { depth: 0.27, slope: 0.1, albedo: [0.96, 0.89, 0.78], forward: 0.7, height: 0.35 } },
  ],
  exotic: [
    // Tholins, the orange smog of Titan.
    { name: 'titan-amber', gas: 0.13, stain: [0, 0.07, 0.24], skyHex: 0xdfa662, atmoHex: 0xeb9e4c,
      haze: { depth: 0.17, slope: 0.6, albedo: [0.99, 0.82, 0.48], forward: 0.66, height: 1.1 } },
    // Methane takes the red.
    { name: 'methane-jade', stain: [0.25, 0.015, 0.07], skyHex: 0x58d4b8, atmoHex: 0x42d6b4,
      haze: { depth: 0.055, slope: 0.6, albedo: [0.99, 0.99, 0.98], forward: 0.76, height: 0.6 } },
    // Iodine vapour takes the green.
    { name: 'amethyst-twilight', stain: [0.02, 0.22, 0.02], skyHex: 0xb47ce0, atmoHex: 0xbd72f0,
      haze: { depth: 0.07, slope: 0.4, albedo: [0.99, 0.97, 0.99], forward: 0.73, height: 0.8 } },
    { name: 'rose-copper', stain: [0, 0.11, 0.095], skyHex: 0xd89aa0, atmoHex: 0xe6949c,
      haze: { depth: 0.06, slope: 0.1, albedo: [0.98, 0.88, 0.84], forward: 0.71, height: 0.9 } },
    // Methane over a low sulphur haze.
    { name: 'seafoam-gold', stain: [0.14, 0.015, 0.09], skyHex: 0x76cfc4, atmoHex: 0x62d4c2,
      haze: { depth: 0.08, slope: 0.1, albedo: [0.99, 0.96, 0.78], forward: 0.76, height: 0.6 } },
  ],
};

// The rim of a giant is the top of its cloud deck, not air over a ground.
// Coefficients in 1e-6 per metre at one bar.
const GIANTS = {
  gasGiant: [
    { name: 'jovian-amber', gas: [9.5, 11.8, 14.5], scatter: [17.5, 13.8, 8.2], extinction: [19.0, 15.6, 11.8],
      absorber: [0.28, 0.95, 2.50], forward: 0.74, height: 0.24, skyHex: 0xd9a876, atmoHex: 0xe6b47e },
    { name: 'saturnian-champagne', gas: [10.4, 12.4, 13.6], scatter: [18.8, 15.8, 9.8], extinction: [20.2, 17.4, 13.0],
      absorber: [0.24, 0.85, 2.20], forward: 0.75, height: 0.25, skyHex: 0xe2c48c, atmoHex: 0xedd096 },
  ],
  iceGiant: [
    { name: 'neptunian-cerulean', gas: [3.6, 15.8, 33.8], scatter: [4.2, 9.8, 13.6], extinction: [6.4, 10.6, 14.4],
      absorber: [3.80, 0.85, 0.06], forward: 0.78, height: 0.22, skyHex: 0x4db4e6, atmoHex: 0x3ea8e8 },
    { name: 'uranian-aquamarine', gas: [4.2, 19.2, 28.4], scatter: [5.4, 11.8, 13.2], extinction: [7.6, 12.6, 14.2],
      absorber: [3.50, 0.52, 0.08], forward: 0.77, height: 0.23, skyHex: 0x72d4e2, atmoHex: 0x5ecde0 },
  ],
};

function isGiant(planet) {
  return planet?.type === 'gasGiant' || planet?.type === 'iceGiant' || Boolean(planet?.isGasGiant);
}

function pickAir(planet) {
  const type = planet?.type || 'lush';
  const seed = planet?.seed;
  if (GIANTS[type]) {
    // The gas of the nearer of the two, the colours of its own clouds
    const family = giantFamily(seed ?? type, type === 'iceGiant', planet.equilibriumK), kind = GIANT_FAMILIES[family];
    return { ...GIANTS[type][kind.veil > .2 ? 1 : 0], name: family, skyHex: parseInt(kind.sky, 16), atmoHex: parseInt(kind.rim, 16) };
  }
  const airs = AIRS[type] || AIRS.lush;
  // The home world and bodies without a seed stand for Earth.
  const home = planet?.bodyId === 'planet-0' && String(seed || '').includes(':0,0,0:0');
  if (!seed || (type === 'lush' && home)) return airs[0];
  return airs[Math.floor(seedFloat(seed, 11) * airs.length) % airs.length];
}

// How much a pressure shows. Half a bar still reads as a sky, ten bars must
// not turn a world into milk, and thin air stays thin.
function visiblePressure(bar) {
  return bar * (1 + 2 * bar) / (1 + bar + bar * bar) * smoothstep(0.0005, 0.008, bar);
}

function giantAir(planet, air, radius) {
  const warmth = clamp((clamp(Number(planet.equilibriumK) || AIR.temperatureK, 120, 750) / AIR.temperatureK) ** 0.52, 0.72, 1.36);
  const topAltitudeMeters = clamp(radius / 60, 26000, 120000);
  const micro = (rgb) => rgb.map((v) => v * 1e-6);
  const scattering = micro(air.scatter), extinction = micro(air.extinction);
  const density = Math.max(0.02, Number(planet.atmoDensity) || 1);
  return {
    densityScale: (density <= 1 ? density : 1 + Math.log1p((density - 1) * 0.85) * 0.72) * clamp(1 / warmth, 0.76, 1.12),
    profile: createAtmosphereProfile({
      groundRadiusMeters: radius,
      topAltitudeMeters,
      rayleighScaleHeightMeters: AIR.scaleHeight * warmth,
      mieScaleHeightMeters: 1200 * Math.sqrt(warmth),
      rayleigh: micro(air.gas),
      mie: { scattering, extinction, absorption: extinction.map((v, i) => v - scattering[i]), asymmetry: air.forward },
      ozoneAbsorption: micro(air.absorber),
    }),
  };
}

/**
 * Optical profile, density scale and interface colours of the air of any
 * planet or moon.
 */
export function resolveAtmosphereModel(planet) {
  const type = planet?.type || 'lush';
  const air = pickAir(planet);
  const radius = Math.max(1000, Number(planet?.R ?? planet?.radius) || AIR.radius);
  const barometer = Number(planet?.atmosphere?.pressureBar);
  const pressure = barometer > 0 ? barometer : Math.max(0.02, Number(planet?.atmoDensity) || 1);
  const appearance = {
    skyHex: air.skyHex, atmoHex: air.atmoHex, chemistry: air.name,
    limbStrength: isGiant(planet) ? (type === 'iceGiant' ? 0.52 : 0.46)
      : clamp(smoothstep(0.004, 0.85, pressure) * (type === 'barren' ? 0.35 : 0.62), 0, 0.68),
  };
  if (isGiant(planet)) {
    return { ...giantAir(planet, air, radius), chemistry: air.name, hasSignificantAtmosphere: true, appearance };
  }

  const gas = GAS[type] || GAS.lush;
  const { haze } = air;
  const seed = planet?.seed;
  const relief = Math.max(0, Number(planet?.hAmp) || 0);

  // ---- Scale height: kT / (m g) -------------------------------------------
  // Half the greenhouse warmth sits in the air column above the ground.
  const sunlit = Number(planet?.equilibriumK);
  const temperature = clamp(sunlit > 0 ? sunlit + 0.4 * (Number(planet.atmosphere?.greenhouseK) || 0)
    : Number(planet?.weatherProfile?.temperatureK) || AIR.temperatureK, 60, 1200);
  const gravity = Number(planet?.gravity) / 9.81
    || (seed ? surfaceGravity(radius, Boolean(planet.isMoon), type) : 1);
  const physical = AIR.scaleHeight * (temperature / AIR.temperatureK) * (AIR.molarMass / gas.mass) / gravity;
  // Light worlds would wear their air as a balloon. Hold the rim to a few
  // percent of the disc, and never below the relief.
  const rim = radius * Math.min(0.0225, 0.0094 * (radius / 300000) ** -0.45);
  const scaleHeight = Math.max(120, relief * 0.28, Math.min(physical, rim));
  const hazeHeight = Math.max(50, scaleHeight * haze.height);
  const clearance = relief * 2.2 + Math.min(4500, radius * 0.03);
  const topAltitudeMeters = Math.min(Math.max(scaleHeight * 12.5, clearance), Math.max(radius * 0.218, clearance));

  // ---- Columns ------------------------------------------------------------
  // A ray along the horizon of a small world leaves its air soon. Give part of
  // that path back, by how much rounder than Earth the world is: dusk needs it.
  const roundness = (AIR.radius / AIR.scaleHeight) / (radius / scaleHeight);
  const levelPath = clamp(roundness ** 0.75, 1, 2.4);
  // No two worlds of a kind carry quite the same haze.
  const grain = seed && air !== AIRS.lush[0] ? 0.7 + 0.6 * seedFloat(seed, 29) : 1;
  const densityScale = visiblePressure(pressure);
  // What dust the wind can hold aloft does not grow with the air above it.
  const held = air.gas === undefined ? 1 : 1 / Math.max(1, densityScale);
  const stained = (seed ? 0.85 + 0.3 * seedFloat(seed, 47) : 1) * held;
  const rayleigh = rayleighCoefficients().map((v) => v * (air.gas ?? gas.scatter) * AIR.scaleHeight / scaleHeight);
  const extinctionAt550 = haze.depth * grain * held / hazeHeight;
  const { extinction } = mieCoefficients({ extinctionAt550, angstromExponent: haze.slope });
  const scattering = extinction.map((v, i) => v * haze.albedo[i]);
  // One slot for what only absorbs, a triangle over altitude: the ozone layer,
  // or vapour and smog, which sunlight makes high up and which sinks to the
  // ground. The part of the triangle above it holds 2.8 scale heights.
  const layer = air.stain
    ? { center: 1.6 * scaleHeight, half: 3.2 * scaleHeight,
      absorption: air.stain.map((v) => v * stained / (2.8 * scaleHeight)) }
    : { center: Math.min(25000, scaleHeight * 3.125), half: Math.min(15000, scaleHeight * 1.875) };
  layer.absorption ??= OZONE_ABSORPTION.map((v) => v * (air.ozone || 0) * 15000 / layer.half);

  return {
    profile: createAtmosphereProfile({
      groundRadiusMeters: radius,
      topAltitudeMeters,
      rayleighScaleHeightMeters: scaleHeight,
      mieScaleHeightMeters: hazeHeight,
      ozoneCenterMeters: layer.center,
      ozoneHalfWidthMeters: layer.half,
      rayleigh,
      mie: { scattering, extinction, absorption: extinction.map((v, i) => v - scattering[i]), asymmetry: haze.forward },
      ozoneAbsorption: layer.absorption,
      levelPath,
    }),
    densityScale,
    chemistry: air.name,
    hasSignificantAtmosphere: densityScale > 0.004,
    appearance,
  };
}

/**
 * Colours for the star map, the system preview and the planet palettes,
 * without building the optical profile.
 */
export function atmosphereAppearance(body) {
  const air = pickAir(body);
  const type = body?.type || 'lush';
  const giant = isGiant(body);
  const pressure = Number(body?.atmosphere?.pressureBar);
  const hasPressure = Number.isFinite(pressure);
  const visible = giant || (!hasPressure ? type !== 'barren' : pressure >= 0.006);
  const opacity = !visible ? 0
    : giant ? (type === 'iceGiant' ? 0.46 : 0.42)
      : clamp(0.14 + smoothstep(0.006, 1.4, hasPressure ? pressure : 0.8) * 0.44, 0.14, 0.58);
  return { skyHex: air.skyHex, atmoHex: air.atmoHex, opacity, visible, chemistry: air.name };
}
