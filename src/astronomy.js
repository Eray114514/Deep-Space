import { classifySurface } from './surface-climate.js';
import { evolveSystem } from './planet-evolution.js';
import * as THREE from 'three';
import { makeRng, strHash32 } from './rng.js';
import { generateCelestialNames, ROMAN } from './names.js';
import { seedPlanetRadius, seedMoonRadius, SEED_ORBIT_CAP } from './universe-scale.js';

export const GENERATION_VERSION = 3;
export const TIME_SCALE = 60; // real seconds -> simulated seconds
const TAU = Math.PI * 2;

const STELLAR_CLASSES = [
  { spectral: 'M', weight: 54, mass: [0.18, 0.58], temp: [2600, 3900], color: 0xff9b70 },
  { spectral: 'K', weight: 25, mass: [0.58, 0.86], temp: [3900, 5200], color: 0xffc88a },
  { spectral: 'G', weight: 12, mass: [0.86, 1.12], temp: [5200, 6100], color: 0xfff1cf },
  { spectral: 'F', weight: 6, mass: [1.12, 1.45], temp: [6100, 7500], color: 0xf3f6ff },
  { spectral: 'A', weight: 2.1, mass: [1.45, 2.3], temp: [7500, 10000], color: 0xcad8ff },
  { spectral: 'B', weight: 0.55, mass: [2.3, 8], temp: [10000, 26000], color: 0x9cbcff },
  { spectral: 'O', weight: 0.05, mass: [8, 18], temp: [26000, 42000], color: 0x82a8ff },
  { spectral: 'D', weight: 0.3, mass: [0.5, 1.05], temp: [7000, 18000], color: 0xdde8ff },
];

function range(rand, [a, b]) { return a + (b - a) * rand(); }
function lerp(a, b, t) { return a + (b - a) * t; }
function weighted(rand, items) {
  const total = items.reduce((sum, item) => sum + item.weight, 0);
  let n = rand() * total;
  for (const item of items) { n -= item.weight; if (n <= 0) return item; }
  return items[items.length - 1];
}
function smoothstep(a, b, x) { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); }
function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }

function stellarClassesFor(formation = null) {
  if (!formation) return STELLAR_CLASSES;
  const youth = clamp(formation.starFormation || 0, 0, 1);
  const old = smoothstep(8, 12.5, formation.ageGyr || 6);
  return STELLAR_CLASSES.map((entry) => {
    let scale = 1;
    if (entry.spectral === 'O' || entry.spectral === 'B') scale *= 0.08 + youth * 2.8;
    else if (entry.spectral === 'A' || entry.spectral === 'F') scale *= 0.45 + youth * 1.25;
    else if (entry.spectral === 'M' || entry.spectral === 'K') scale *= 0.82 + old * 0.65;
    else if (entry.spectral === 'D') scale *= 0.35 + old * 2.2;
    return { ...entry, weight: entry.weight * scale };
  });
}

function makeStar(rand, index, systemName, home = false, formation = null) {
  const cls = home && index === 0
    ? STELLAR_CLASSES.find((c) => c.spectral === 'G')
    : weighted(rand, stellarClassesFor(formation));
  const massSolar = range(rand, cls.mass);
  const temperatureK = range(rand, cls.temp);
  const luminositySolar = cls.spectral === 'D'
    ? 0.01 + rand() * 0.09
    : Math.max(0.003, Math.pow(massSolar, massSolar < 0.43 ? 2.3 : massSolar < 2 ? 4 : 3.5));
  const radiusSolar = cls.spectral === 'D' ? 0.009 + rand() * 0.009 : Math.max(0.12, Math.pow(massSolar, 0.72));
  // Cinematic star scale: main-sequence stars span ~10,500–52,000 km (~15–40×
  // terrestrial planets) so approaching a star conveys monumental presence.
  const radiusRender = cls.spectral === 'D'
    ? 4.8e6 + rand() * 2.4e6
    : clamp(1.8e7 * Math.pow(Math.max(0.24, radiusSolar), 0.72), 1.05e7, 5.2e7);
  return {
    starId: `star-${index}`,
    displayName: index === 0 ? `${systemName}星` : `${systemName} ${String.fromCharCode(65 + index)}`,
    component: String.fromCharCode(65 + index),
    spectralClass: `${cls.spectral}${Math.floor(rand() * 10)}V`,
    massSolar, radiusSolar, temperatureK, luminositySolar, radiusRender,
    color: cls.color,
  };
}

function solveKepler(mean, eccentricity) {
  let e = mean;
  for (let i = 0; i < 6; i++) e -= (e - eccentricity * Math.sin(e) - mean) / (1 - eccentricity * Math.cos(e));
  return e;
}

const ORBIT_AXIS_X = new THREE.Vector3(1, 0, 0);
const ORBIT_AXIS_Y = new THREE.Vector3(0, 1, 0);

export function orbitalPosition(orbit, timeHours, out = new THREE.Vector3()) {
  const mean = ((orbit.phase + timeHours / orbit.periodHours) * TAU) % TAU;
  const E = solveKepler(mean, orbit.eccentricity || 0);
  const a = orbit.renderRadius;
  const x = a * (Math.cos(E) - orbit.eccentricity);
  const z = a * Math.sqrt(1 - orbit.eccentricity * orbit.eccentricity) * Math.sin(E);
  out.set(x, 0, z);
  if (orbit.inclination) out.applyAxisAngle(ORBIT_AXIS_X, orbit.inclination);
  if (orbit.ascendingNode) out.applyAxisAngle(ORBIT_AXIS_Y, orbit.ascendingNode);
  return out;
}

export function orbitalVelocity(orbit, timeHours, out = new THREE.Vector3()) {
  const step = Math.max(0.001, orbit.periodHours / 100000);
  const a = orbitalPosition(orbit, timeHours - step, new THREE.Vector3());
  const b = orbitalPosition(orbit, timeHours + step, out);
  return b.sub(a).multiplyScalar(1 / (step * 2 * 3600));
}

export function orientationAt(body, timeHours, out = new THREE.Quaternion()) {
  if (body.tidallyLocked) {
    // One face to the parent, and the pole kept upright. (The shortest turn from one direction
    // to the other has no such pole: once in a round, on an inclined orbit, it threw the
    // whole world over on its head and back within a couple of hours.)
    const x = orbitalPosition(body.orbit, timeHours, new THREE.Vector3()).normalize();
    const z = new THREE.Vector3().crossVectors(x, ORBIT_AXIS_Y).normalize();
    return out.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, new THREE.Vector3().crossVectors(z, x), z));
  }
  const tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), body.axialTilt || 0);
  const angle = ((body.rotationPhase + timeHours / body.rotationPeriodHours) * TAU) % TAU;
  return out.copy(tilt).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), angle));
}

// Keep the original catalogue's draw count and giant lanes. The solid
// bodies receive an accretion draw, not a pre-assigned surface biome.
function accretionSlot(k, rand, home, au, snowLine) {
  if (home) return { volatileDraw: .16 };
  if (k > 620) return { volatileDraw: 0 };
  if (k > 350 || (k > 235 && k < 330)) return { volatileDraw: rand() };
  if (au > snowLine * .82 && rand() < .36) {
    return { envelope: rand() < .66 ? 'gasGiant' : 'iceGiant', volatileDraw: 1 };
  }
  return { volatileDraw: k < 190 ? 1 : rand() };
}

export function generateStellarSpec(seed, starCell, systemName = '') {
  const id = typeof starCell === 'string' ? starCell : starCell.id;
  const formation = typeof starCell === 'object' ? starCell.formation || null : null;
  const isHome = id === '0,0,0';
  const rand = makeRng(`${seed}:stellar:v${GENERATION_VERSION}:${id}`);
  const primary = makeStar(rand, 0, systemName, isHome, formation);
  const metalBonus = clamp((formation?.metallicity || 0) * 0.08, -0.08, 0.08);
  const binaryChance = isHome ? 0.34 : Math.min(0.68, 0.18 + primary.massSolar * 0.15 + metalBonus);
  const stars = [primary];
  if (rand() < binaryChance) stars.push(makeStar(rand, 1, systemName, false, formation));
  if (stars.length === 2) primary.displayName = `${systemName} A`;
  const totalMass = stars.reduce((sum, star) => sum + star.massSolar, 0);
  const totalLuminosity = stars.reduce((sum, star) => sum + star.luminositySolar, 0);
  const binarySemiMajorAU = stars.length === 2 ? 0.025 + rand() * 0.085 : 0;
  const binaryEccentricity = stars.length === 2 ? rand() * 0.28 : 0;
  const minBinaryRender = stars.length === 2
    ? (stars[0].radiusRender + stars[1].radiusRender) * 2.35
    : 0;
  const binaryOrbit = stars.length === 2 ? {
    semiMajorAU: binarySemiMajorAU,
    renderRadius: Math.max(minBinaryRender, 5.2e7 + rand() * 7.2e7),
    periodHours: Math.sqrt(Math.pow(binarySemiMajorAU, 3) / totalMass) * 365.25 * 24,
    eccentricity: binaryEccentricity,
    inclination: (rand() - 0.5) * 0.28,
    ascendingNode: rand() * TAU,
    phase: rand(),
  } : null;
  return { stars, binaryOrbit, totalMass, totalLuminosity, binarySemiMajorAU, binaryEccentricity, formation };
}

// Preserve catalogue draws for ring/atmosphere identity. Surface inventories
// and histories use independent streams once the family is assembled.
function deriveFormationProfile({ type, systemFormation, rand }) {
  const ageGyr = systemFormation?.ageGyr ?? range(rand, [1.2, 11.8]);
  const metallicity = systemFormation?.metallicity ?? range(rand, [-0.5, 0.25]);
  const giant = type === 'gasGiant' || type === 'iceGiant';
  if (!giant) rand();
  const impactRate = clamp(.08 + (1 - smoothstep(1, 8, ageGyr)) * .55 + rand() * .28, 0, 1);
  if (!giant) rand();
  rand();
  if (!giant) rand();
  return { ageGyr: +ageGyr.toFixed(3), metallicity: +metallicity.toFixed(4), impactRate: +impactRate.toFixed(4) };
}

function deriveRingSystem({ type, radius, moonCount, formation, rand }) {
  const giant = type === 'gasGiant' || type === 'iceGiant';
  const disruption = formation.impactRate * 0.46 + moonCount * 0.09 + (1 - smoothstep(1, 9, formation.ageGyr)) * 0.28;
  const threshold = giant ? 0.42 : 0.82;
  const present = moonCount > 0 && disruption + rand() * 0.18 > threshold;
  const inner = 1.34 + rand() * 0.22;
  const outer = inner + 0.62 + rand() * (giant ? 1.05 : 0.48);
  return {
    present,
    source: present ? (formation.impactRate > 0.55 ? 'impact-debris' : 'tidal-disruption') : 'none',
    innerRadiusRatio: Number(inner.toFixed(4)),
    outerRadiusRatio: Number(outer.toFixed(4)),
    opticalDepth: Number((present ? 0.24 + rand() * 0.68 : 0).toFixed(4)),
    iceFraction: Number((present ? clamp((260 - (formation.equilibriumK || 180)) / 220, 0.08, 0.96) : 0).toFixed(4)),
    rocheRadius: Number((radius * (2.05 + rand() * 0.5)).toFixed(2)),
    gaps: present ? [
      Number(lerp(0.34, 0.48, rand()).toFixed(4)),
      Number(lerp(0.62, 0.82, rand()).toFixed(4)),
    ].sort() : [],
  };
}

function atmosphereFor(type, rand) {
  const pressure = (a, b) => a + rand() * (b - a);
  const profiles = {
    lush: { composition: ['N₂', 'O₂', 'Ar', 'H₂O'], pressureBar: pressure(0.72, 1.38), greenhouseK: pressure(22, 42) },
    ocean: { composition: ['N₂', 'O₂', 'H₂O'], pressureBar: pressure(1.1, 3.2), greenhouseK: pressure(28, 58) },
    desert: { composition: ['CO₂', 'N₂', 'Ar'], pressureBar: pressure(0.12, 1.8), greenhouseK: pressure(18, 90) },
    ice: { composition: ['N₂', 'CH₄', 'Ar', 'H₂O'], pressureBar: pressure(0.01, 0.7), greenhouseK: pressure(2, 18) },
    lava: { composition: ['CO₂', 'SO₂', 'Na'], pressureBar: pressure(0.08, 8), greenhouseK: pressure(45, 180) },
    barren: { composition: ['Ar', 'CO₂'], pressureBar: pressure(0.0001, 0.08), greenhouseK: pressure(0, 5) },
    toxic: { composition: ['CO₂', 'Cl₂', 'SO₂'], pressureBar: pressure(0.8, 6), greenhouseK: pressure(35, 130) },
    exotic: { composition: ['N₂', 'Xe', 'CH₄'], pressureBar: pressure(0.2, 3.5), greenhouseK: pressure(8, 75) },
    gasGiant: { composition: ['H₂', 'He', 'NH₃'], pressureBar: null, greenhouseK: null },
    iceGiant: { composition: ['H₂', 'He', 'CH₄'], pressureBar: null, greenhouseK: null },
  };
  return profiles[type] || profiles.barren;
}

const DYNAMO_ACTIVITY = {
  lush: 1.0, ocean: 0.92, desert: 0.58, ice: 0.34, lava: 0.74,
  barren: 0.2, toxic: 0.68, exotic: 0.76, gasGiant: 2.5, iceGiant: 1.75,
};

const CLOUD_CHANCE = {
  lush: 0.74, ocean: 0.9, desert: 0.2, ice: 0.5, lava: 0.08,
  barren: 0.03, toxic: 0.72, exotic: 0.28, gasGiant: 1, iceGiant: 1,
};

function cloudCondensates(type, equilibriumK) {
  if (type === 'gasGiant') return ['NH₃冰晶', 'H₂O冰晶'];
  if (type === 'iceGiant') return ['CH₄冰晶', 'H₂S冰晶'];
  if (type === 'toxic') return ['硫酸气溶胶', '硫化物'];
  if (type === 'lava') return ['硅酸盐', '金属蒸气'];
  if (type === 'ice') {
    if (equilibriumK < 90) return ['N₂冰晶', 'CH₄冰晶'];
    if (equilibriumK < 190) return ['CH₄冰晶', 'H₂O冰晶'];
    return ['H₂O冰晶'];
  }
  if (type === 'desert' || type === 'barren') return ['H₂O冰晶', '尘埃'];
  if (type === 'exotic') return ['CH₄冰晶', '有机霾'];
  return ['H₂O液滴', 'H₂O冰晶'];
}

// One deterministic physical dossier owns the properties that used to be
// rolled independently by astronomy, the star map and the planet renderer.
// The model is intentionally legible rather than pretending to be a full
// magnetohydrodynamics simulation.
export function derivePlanetaryEnvironment(body) {
  const rand = makeRng(`${body.seed}:environment:v1`);
  const giant = body.type === 'gasGiant' || body.type === 'iceGiant';
  const mass = Math.max(body.massEarth || 0.01, 0.01);
  const rotation = Math.max(body.rotationPeriodHours || 24, 1);
  const activity = DYNAMO_ACTIVITY[body.type] ?? 0.35;
  const rotationFactor = Math.sqrt(clamp(24 / rotation, 0.06, 2.4));
  const massFactor = clamp(Math.pow(mass, 0.22), 0.38, giant ? 2.2 : 1.55);
  const lockFactor = body.tidallyLocked ? 0.58 : 1;
  const variability = 0.78 + rand() * 0.44;
  const strengthEarth = giant
    ? clamp(activity * rotationFactor * massFactor * variability, 1.2, 18)
    : clamp(activity * rotationFactor * massFactor * lockFactor * variability, 0.01, 3.5);
  const magneticLabel = strengthEarth < 0.25 ? '微弱' : strengthEarth < 0.85 ? '中等' : '强烈';
  const magnetosphere = {
    strengthEarth,
    label: magneticLabel,
    origin: strengthEarth < 0.08 ? '感应磁层' : '内禀磁场',
  };

  let atmosphere = body.atmosphere ? {
    ...body.atmosphere,
    composition: [...(body.atmosphere.composition || [])],
  } : null;
  if (atmosphere && atmosphere.pressureBar != null) {
    const gravityRetention = clamp(Math.pow(mass, 0.16), 0.52, 1.42);
    const thermalRetention = clamp(310 / Math.max(body.equilibriumK || 250, 70), 0.48, 1.45);
    // A dynamo helps on geological timescales, but gravity and temperature
    // remain first-class: a weak field does not instantly erase an atmosphere.
    const magneticRetention = 0.8 + 0.2 * clamp(strengthEarth, 0, 1);
    const lockRetention = body.tidallyLocked ? 0.9 : 1;
    const temperature = body.equilibriumK || 250;
    const volatilePhaseRetention = body.type === 'ice'
      ? temperature < 65 ? 0.003
        : temperature < 90 ? 0.01 + smoothstep(65, 90, temperature) * 0.07
          : temperature < 125 ? 0.08 + smoothstep(90, 125, temperature) * 0.72
            : 1
      : 1;
    const climate = body.formation?.climate;
    // The evolved envelope already accounts for escape and condensation.
    // Exposed rock and ice retain the separate trace gas and frost models.
    const evolved = climate && body.type !== 'ice' && body.type !== 'barren';
    atmosphere.pressureBar = clamp(
      evolved ? climate.pressureBar
        : atmosphere.pressureBar * gravityRetention * thermalRetention * magneticRetention * lockRetention * volatilePhaseRetention,
      0.00005,
      12,
    );
    if (evolved) atmosphere.greenhouseK = climate.meanK - body.formation.effectiveK;
    atmosphere.state = volatilePhaseRetention < 0.1
      ? '挥发物大部冻结沉降'
      : volatilePhaseRetention < 0.8 ? '季节性挥发物循环' : '稳定气态层';
  }

  const pressureBar = atmosphere?.pressureBar;
  const pressureSupport = giant
    ? 1
    : smoothstep(-2.7, -0.15, Math.log10(Math.max(pressureBar || 0, 0.00001)));
  const wet = body.formation?.climate;
  const moisture = wet && (body.type === 'lush' || body.type === 'ocean')
    ? clamp(.68 + .62 * wet.rain + .12 * (wet.sea?.coverage ?? 0), .72, 1.15) : 1;
  const cloudChance = clamp((CLOUD_CHANCE[body.type] ?? 0.08) * pressureSupport * moisture, 0, 1);
  const drawn = giant || rand() < cloudChance;
  // Where there are seas and woods there is weather. A dry one of them has less of it.
  const hasClouds = drawn || (body.type === 'lush' && pressureSupport > 0.5);
  const coverage = hasClouds
    ? clamp((giant ? 0.66 : 0.18) + rand() * (giant ? 0.18 : drawn ? 0.55 : 0.3) * (0.55 + pressureSupport * 0.45), 0, 0.85)
    : 0;
  const clouds = {
    coverage,
    probability: cloudChance,
    condensates: cloudCondensates(body.type, body.equilibriumK || 250),
    regime: coverage > 0.62 ? '全球云幕' : coverage > 0.36 ? '多云' : coverage > 0.05 ? '稀疏云层' : '晴空或无稳定云层',
  };

  return { atmosphere, magnetosphere, clouds };
}

function attachPlanetaryEnvironment(body) {
  return Object.assign(body, derivePlanetaryEnvironment(body));
}

export const COMPACT_OBJECTS_VERSION = 1;

// A black-hole system is a separate authored destination rather than a roll
// inside ordinary star cells. It therefore cannot replace a selected system
// or consume any of the legacy stellar/planetary RNG stream.
export function generateBlackHoleSystemSpec(seed, destination) {
  const systemId = destination.id;
  const rand = makeRng(`${seed}:compact-objects:v${COMPACT_OBJECTS_VERSION}:${systemId}`);
  const systemName = destination.systemName || '厄瑞玻斯观测区';
  // Sagittarius A*: some 4.3 million suns, a horizon 18 suns wide.
  const massSolar = 4.15e6 + rand() * 3e5;
  const eventHorizonKm = massSolar * 2.95325;
  // At the scale the stars are drawn at, its disc would reach the next system.
  // A fifth of that still leaves the shadow some eleven times as wide as the
  // stars around it, and the disc as wide as a planet's orbit.
  const renderRadius = 6.2e7 + rand() * 1.8e7;
  const centralObject = {
    bodyId: 'black-hole-0', parentId: null, host: 'system-barycenter',
    seed: `${seed}:bh:${systemId}:0`, name: destination.name || '厄瑞玻斯',
    properName: destination.name || '厄瑞玻斯', catalogName: destination.catalogId || 'AF BH-001',
    type: 'blackHole', isMoon: false, radius: renderRadius,
    accretionRadius: renderRadius * (10.5 + rand() * 2.5),
    orbitIndex: 0,
    orbit: {
      semiMajorAU: 0, renderRadius: 0, periodHours: 1e15,
      eccentricity: 0, inclination: 0, ascendingNode: 0, phase: 0,
    },
    equilibriumK: null, atmosphere: null, axialTilt: rand() * Math.PI,
    rotationPeriodHours: 0.001, rotationPhase: rand(), tidallyLocked: false,
    massEarth: massSolar * 332946, landable: false,
    compactObjectVersion: COMPACT_OBJECTS_VERSION,
    blackHole: {
      massSolar, eventHorizonKm, spin: 0.58 + rand() * 0.34,
      accretionDisc: true, discTemperatureK: 3100 + rand() * 1700,
    },
  };

  const stars = [];
  const capturedCount = 3;
  for (let i = 0; i < capturedCount; i++) {
    const star = makeStar(rand, i, systemName, false);
    const semiMajorAU = (34 + i * 31 + rand() * 18) * 20;
    star.displayName = `${systemName} ${String.fromCharCode(65 + i)}`;
    star.orbit = {
      semiMajorAU,
      renderRadius: centralObject.accretionRadius * 4.6 + i * 9e8,
      periodHours: Math.sqrt(Math.pow(semiMajorAU, 3) / massSolar) * 365.25 * 24,
      eccentricity: 0.08 + rand() * 0.24,
      inclination: (rand() - 0.5) * 0.46,
      ascendingNode: rand() * TAU,
      phase: rand(),
    };
    stars.push(star);
  }

  return {
    generationVersion: GENERATION_VERSION,
    compactObjectsVersion: COMPACT_OBJECTS_VERSION,
    systemId, name: systemName, properName: systemName,
    latinName: 'Erebus Gravitational Observatory', nameSourceCategory: 'authored-compact-object',
    catalogId: destination.catalogId || 'AF BH-001', isHome: false, isBlackHoleSystem: true,
    stars, binaryOrbit: null, bodies: [], compactObjects: [centralObject],
    // The companions swing far out, and the light has to follow them there.
    orbitalExtent: Math.max(...stars.map(star => star.orbit.renderRadius * (1 + star.orbit.eccentricity) + star.radiusRender)),
    habitableZoneAU: [], snowLineAU: null,
  };
}

export function generateSystemSpec(seed, starCell) {
  if (typeof starCell === 'object' && starCell?.kind === 'blackHole') {
    return generateBlackHoleSystemSpec(seed, starCell);
  }
  const id = typeof starCell === 'string' ? starCell : starCell.id;
  const systemFormation = typeof starCell === 'object' ? starCell.formation || null : null;
  const rand = makeRng(`${seed}:system-spec:v${GENERATION_VERSION}:${id}`);
  const isHome = id === '0,0,0';
  const diskMass = clamp(0.62 + (systemFormation?.metallicity || 0) * 0.52
    + (systemFormation?.starFormation || 0.3) * 0.32 + rand() * 0.52, 0.3, 1.65);
  const bodyCount = isHome ? 7 : clamp(3 + Math.floor(diskMass * 3.2 + rand() * 3), 3, 9);
  // Reserve the actual upper bound (four moons per giant) so name allocation
  // never wraps and repeats inside moon-rich outer systems.
  const preliminaryMoonCount = bodyCount * 4;
  const names = generateCelestialNames(seed, starCell, bodyCount, preliminaryMoonCount);
  const baseName = names.system.zh;
  const stellar = generateStellarSpec(seed, starCell, baseName);
  const { stars, binaryOrbit, totalMass, totalLuminosity, binarySemiMajorAU, binaryEccentricity } = stellar;
  const starCount = stars.length;

  const bodies = [];
  const snowLine = 2.7 * Math.sqrt(totalLuminosity);
  // The guaranteed home world is physically placed in the system's
  // insolation-scaled habitable zone; its lush label is no longer an override
  // pasted onto a scorching inner orbit.
  let au = isHome
    ? Math.max(starCount === 2 ? binarySemiMajorAU * (1 + binaryEccentricity) * 3.4 : 0.16, 0.98 * Math.sqrt(totalLuminosity))
    : Math.max(starCount === 2 ? binarySemiMajorAU * (1 + binaryEccentricity) * 3.4 : 0.16, 0.16 + rand() * 0.12);
  const innerOrbitFloor = Math.max(
    3.4e8,
    stars[0].radiusRender * 18.5,
    binaryOrbit ? binaryOrbit.renderRadius * 3.1 : 0,
  );
  let moonNameIndex = 0;
  for (let i = 0; i < bodyCount; i++) {
    au *= i === 0 ? 1 : 1.42 + rand() * 0.34;
    const equilibriumK = 278 * Math.pow(totalLuminosity, 0.25) / Math.sqrt(au);
    const slot = accretionSlot(equilibriumK, rand, isHome && i === 0, au, snowLine);
    const type = slot.envelope ?? 'solid';
    const giant = !!slot.envelope;
    const seedBody = `${seed}:p:${id}:${i}`;
    const bodyRand = makeRng(seedBody);
    const radius = seedPlanetRadius(type, bodyRand());
    const periodHours = Math.sqrt(Math.pow(au, 3) / Math.max(totalMass, 0.08)) * 365.25 * 24;
    const tidallyLocked = isHome && i === 0
      ? false
      : au < 0.12 * Math.sqrt(totalMass) || (!giant && rand() < 0.04);
    const rotationPeriodHours = tidallyLocked ? periodHours : giant ? 8 + rand() * 10 : 11 + rand() * 61;
    const bodyId = `planet-${i}`;
    const orbit = {
      semiMajorAU: au,
      renderRadius: Math.min(innerOrbitFloor * Math.pow(1.52, i) * (0.92 + rand() * 0.16), SEED_ORBIT_CAP),
      periodHours, eccentricity: rand() * (i === 0 ? 0.04 : 0.08),
      inclination: (rand() - 0.5) * 0.14, ascendingNode: rand() * TAU, phase: rand(),
    };
    const n = names.bodies[i];
    const moonMax = giant ? 2 + Math.floor(rand() * 3) : radius > 230000 && rand() < 0.38 ? 1 : 0;
    const massEarth = giant ? 18 + bodyRand() * 220 : 0.35 + bodyRand() * 5.8;
    const formation = deriveFormationProfile({
      type, equilibriumK, massEarth,
      tidallyLocked, isMoon: false, systemFormation, rand: bodyRand,
    });
    formation.equilibriumK = equilibriumK;
    formation.volatileDraw = slot.volatileDraw;
    const spec = {
      bodyId, parentId: null, host: starCount === 2 ? 'AB' : 'A', seed: seedBody,
      name: n.displayName, properName: n.zh, latinName: n.latin, nameSourceCategory: n.sourceCategory,
      catalogName: `${baseName}${starCount === 2 ? ' (AB)' : ''} ${String.fromCharCode(98 + i)}`,
      type, isMoon: false, radius, orbitIndex: i, orbit,
      equilibriumK, axialTilt: giant ? rand() * 0.18 : rand() * 0.72,
      atmosphere: atmosphereFor(type, bodyRand),
      rotationPeriodHours, rotationPhase: rand(), tidallyLocked,
      massEarth,
      landable: !giant,
      formation,
    };
    spec.ringSystem = deriveRingSystem({ type, radius, moonCount: moonMax, formation, rand: bodyRand });
    bodies.push(spec);

    for (let m = 0; m < moonMax; m++) {
      const moonSeed = `${seed}:m:${id}:${i}:${m}`;
      const moonRng = makeRng(moonSeed);
      const moonRadius = seedMoonRadius(giant, moonRng());
      const moonOrbitRadius = radius * (3.2 + m * 1.55 + rand() * 1.15);
      const moonPeriod = 34 + Math.pow(moonOrbitRadius / Math.max(radius, 1), 1.5) * 9;
      const mn = names.moons[moonNameIndex++ % names.moons.length];
      const volatileDraw = equilibriumK < 215 ? 1 : rand();
      const moonType = 'solid';
      const moonMassEarth = 0.01 + rand() * 0.12;
      const moonFormation = deriveFormationProfile({
        type: moonType, equilibriumK, massEarth: moonMassEarth,
        tidallyLocked: true, isMoon: true, systemFormation, rand: moonRng,
      });
      moonFormation.equilibriumK = equilibriumK;
      moonFormation.volatileDraw = volatileDraw;
      const moonSpec = {
        bodyId: `${bodyId}-moon-${m}`, parentId: bodyId, host: bodyId, seed: moonSeed,
        name: mn.displayName, properName: mn.zh, latinName: mn.latin, nameSourceCategory: mn.sourceCategory,
        catalogName: `${n.zh} ${ROMAN[m] || m + 1}`,
        type: moonType,
        isMoon: true, radius: moonRadius, orbitIndex: i,
        orbit: { renderRadius: moonOrbitRadius, periodHours: moonPeriod, eccentricity: rand() * 0.06,
          inclination: (rand() - 0.5) * 0.18, ascendingNode: rand() * TAU, phase: rand(), semiMajorAU: 0 },
        equilibriumK, atmosphere: atmosphereFor(moonType, moonRng), axialTilt: rand() * 0.08, rotationPeriodHours: moonPeriod,
        rotationPhase: rand(), tidallyLocked: true, massEarth: moonMassEarth, landable: true,
        formation: moonFormation,
        ringSystem: { present: false, source: 'none', innerRadiusRatio: 0, outerRadiusRatio: 0,
          opticalDepth: 0, iceFraction: 0, rocheRadius: 0, gaps: [] },
      };
      bodies.push(moonSpec);
    }
  }
  const inventory = evolveSystem(bodies, stellar, diskMass, snowLine);
  for (const body of bodies) {
    if (body.landable) {
      body.type = classifySurface(body, isHome && body.bodyId === 'planet-0');
      body.atmosphere = atmosphereFor(body.type, makeRng(body.seed + ':gas:1'));
    }
    attachPlanetaryEnvironment(body);
  }
  return {
    inventory,
    generationVersion: GENERATION_VERSION, systemId: id,
    name: names.system.displayName, properName: baseName, latinName: names.system.latin,
    nameSourceCategory: names.system.sourceCategory,
    catalogId: names.system.catalogId, isHome, stars, binaryOrbit, bodies,
    compactObjects: [], formation: systemFormation, diskMass,
    habitableZoneAU: [0.95 * Math.sqrt(totalLuminosity), 1.67 * Math.sqrt(totalLuminosity)], snowLineAU: snowLine,
  };
}

export class CelestialClock {
  constructor(seed, { initialHours = null, persist = true, frozen = false } = {}) {
    this.seed = seed; this.persist = persist; this.frozen = frozen; this.scale = TIME_SCALE;
    this.key = `astral-frontier:${GENERATION_VERSION}:${seed}:clock`;
    let saved = null;
    if (persist && typeof localStorage !== 'undefined') saved = Number(localStorage.getItem(this.key));
    this.hours = Number.isFinite(initialHours) ? initialHours : Number.isFinite(saved) ? saved : 0;
    this._saveAcc = 0;
    this.epoch = 0;
  }
  update(realSeconds, active = true) {
    if (!this.frozen && active) this.hours += realSeconds * this.scale / 3600;
    this._saveAcc += realSeconds;
    if (this._saveAcc > 2) { this._saveAcc = 0; this.save(); }
    return this.hours;
  }
  set(hours) { this.hours = Number(hours) || 0; this.epoch++; this.save(); return this.hours; }
  advance(hours) { this.hours += Number(hours) || 0; this.epoch++; this.save(); return this.hours; }
  save() { if (this.persist && typeof localStorage !== 'undefined') localStorage.setItem(this.key, String(this.hours)); }
  snapshot() { return { hours: this.hours, scale: this.scale, frozen: this.frozen, generationVersion: GENERATION_VERSION }; }
}

export class BodyFrame {
  constructor(spec) { this.spec = spec; this.position = new THREE.Vector3(); this.velocity = new THREE.Vector3(); this.orientation = new THREE.Quaternion(); }
  update(timeHours, parentPosition = null, parentVelocity = null) {
    orbitalPosition(this.spec.orbit, timeHours, this.position);
    orbitalVelocity(this.spec.orbit, timeHours, this.velocity);
    if (parentPosition) this.position.add(parentPosition);
    if (parentVelocity) this.velocity.add(parentVelocity);
    orientationAt(this.spec, timeHours, this.orientation);
    return this;
  }
  localToWorld(local, out = new THREE.Vector3()) { return out.copy(local).applyQuaternion(this.orientation).add(this.position); }
  worldToLocal(world, out = new THREE.Vector3()) { return out.copy(world).sub(this.position).applyQuaternion(this.orientation.clone().invert()); }
}

export function stellarIrradiance(stars, bodyPosition) {
  let total = 0;
  for (const star of stars) {
    const d2 = Math.max(1, star.position.distanceToSquared(bodyPosition));
    total += star.luminositySolar / d2;
  }
  return total;
}

// The stars are built as giants, for whoever flies up to one. Seen from the
// distance of its planets a star would fill seven degrees of their sky; there
// its disc, and all that depends on the size of the disc, is drawn in to under
// half of that.
export function seenStarRadius(spec, distance) {
  const radius = spec.radiusRender;
  return radius * (1 - 0.6 * smoothstep(Math.log(5), Math.log(15), Math.log(Math.max(1, distance / radius))));
}

const _eclipseToLight = new THREE.Vector3();
const _eclipseToBlocker = new THREE.Vector3();

export function eclipseFraction(observer, lightPos, lightRadius, blockers) {
  const toLight = _eclipseToLight.subVectors(lightPos, observer);
  const lightDistance = toLight.length();
  const lightAngular = Math.asin(Math.min(1, lightRadius / lightDistance));
  let visible = 1;
  for (const blocker of blockers) {
    const toBlocker = _eclipseToBlocker.subVectors(blocker.position, observer);
    const distance = toBlocker.length();
    if (distance >= lightDistance) continue;
    const separation = toBlocker.angleTo(toLight);
    const angular = Math.asin(Math.min(1, blocker.radius / distance));
    const overlap = smoothstep(lightAngular + angular, Math.abs(lightAngular - angular), separation);
    visible *= 1 - overlap * Math.min(1, angular * angular / Math.max(lightAngular * lightAngular, 1e-8));
  }
  return Math.max(0, Math.min(1, visible));
}

export function hashSpec(spec) { return strHash32(JSON.stringify(spec)); }
