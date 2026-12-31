import { createWeatherField } from '../weather-field.js';
import { createWeatherSystem, packLows, samplePrecipitation, sampleWeather, sampleWeatherAtlasChannels } from './weather-system.js';
import { sampleCloudColumn } from './cloud-environment.js';
import { sampleWeatherAtlas, decodeSynopticCoverage } from './weather-atlas.js';
import { calibrateProductionCoverage } from './production-coverage.js';
import { WEATHER_SCALE, skyHoursAt } from '../world-clock.js';
import { stormStrength, surfaceWind } from '../weather/wind.js';

// Real-time cloud drift relative to the physical wind speed (16 m/s -> ~40 m/s).
const CLOUD_DRIFT_GAIN = 2.5;
// Cloudiness counts every thin veil and scattered cumulus. The area where cloud
// hides at least half of the ground is smaller.
const CLOUDY_AREA = 0.8;

const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

// One clock for the cloud, surface light and thunder. Use the same
// advected texel for the whole pulse, even across a forecast update.
export function stormCells(low, wind) {
  const cells = [];
  if (!wind || low.hours !== wind.hours || low.data.length !== wind.data.length) return cells;
  for (let k = 0; k < wind.data.length; k += 4) {
    if (wind.data[k + 3] <= 0.12) continue;
    const convection = low.data[k + 1] / low.scale;
    if (convection <= 0.58) continue;
    const i = k / 4;
    const lon = ((i % low.width) + 0.5) * 2 * Math.PI / low.width;
    const lat = ((Math.floor(i / low.width) + 0.5) / low.height - 0.5) * Math.PI;
    const power = smooth(0.58, 0.83, convection) * smooth(0.12, 0.48, wind.data[k + 3]);
    const seed = Math.imul(i + 1, 0x9e3779b1) >>> 0;
    cells.push({ lon, y: Math.sin(lat), r: Math.cos(lat), power,
      period: 9 + (seed & 255) / 32, phase: (seed >>> 8) / 16777216 });
  }
  return cells;
}

export function stormLight(cells, direction, radius, spin, hours) {
  const seconds = hours * 3600 / WEATHER_SCALE;
  let best = null;
  for (const cell of cells) {
    const cycle = seconds / cell.period + cell.phase;
    const t = (cycle - Math.floor(cycle)) * cell.period;
    if (t >= 0.62) continue;
    const angle = cell.lon - spin;
    const x = Math.cos(angle) * cell.r, z = Math.sin(angle) * cell.r;
    const distance = radius * Math.hypot(direction.x - x, direction.y - cell.y, direction.z - z);
    if (distance >= 90000) continue;
    const pulse = smooth(0, 0.075, t) * (1 - smooth(0.075, 0.32, t))
      + 0.38 * smooth(0.24, 0.31, t) * (1 - smooth(0.31, 0.62, t));
    const power = cell.power * pulse * (1 - smooth(42000, 90000, distance));
    if (power > (best?.power ?? 0)) best = { x, y: cell.y, z, power, distance };
  }
  return best;
}

// A compact regional terrain source. Weather gradients use this fixed content
// resolution, never a camera LOD or the synthetic weather-test continents.
export function* weatherTerrainRows(body) {
  const width = (body?.R || 6000000) < 400000 ? 64 : 128;
  const height = width >> 1, data = new Float32Array(width * height * 4);
  let minSurface = Infinity, maxSurface = -Infinity;
  for (let y = 0; y < height; y++) {
    const latitude = ((y + 0.5) / height - 0.5) * Math.PI;
    for (let x = 0; x < width; x++) {
      const longitude = (x + 0.5) / width * Math.PI * 2;
      const direction = { x: Math.cos(latitude) * Math.cos(longitude), y: Math.sin(latitude),
        z: Math.cos(latitude) * Math.sin(longitude) };
      const column = sampleCloudColumn(body, direction);
      minSurface = Math.min(minSurface, column.surfaceAltitudeMeters);
      maxSurface = Math.max(maxSurface, column.surfaceAltitudeMeters);
      const offset = (y * width + x) * 4;
      data[offset] = column.surfaceAltitudeMeters;
      data[offset + 1] = clamp(Math.max(0, column.terrainAltitudeMeters) / Math.max(body.hAmp, 1));
      data[offset + 2] = column.surfaceIsLiquid ? 1 : 0;
    }
    yield;
  }
  const atlas = { width, height, data, scale: 1 };
  const sample = (direction) => {
    const [elevationMeters, elevation01, oceanic] = sampleWeatherAtlas(atlas, direction);
    return { elevationMeters, elevation01, oceanic };
  };
  return { sample, atlas, minSurface, maxSurface };
}

// One native weather model, sampled at absolute hours. GPU forecasts and CPU
// diagnostics reconstruct the same model; arbitrary-time queries must not read
// a forecast committed for another hour. B5 owns actual stellar lighting.
export function createPlanetWeatherField(body, options = {}) {
  const legacy = createWeatherField(body.seed, options);
  if (legacy.fixture) return legacy; // Explicit diagnostic presets remain available.
  const profile = legacy.profile;
  let terrain = options.terrain;
  if (!terrain) {
    const rows = weatherTerrainRows(body);
    let result;
    do { result = rows.next(); } while (!result.done);
    terrain = result.value;
  }
  const system = createWeatherSystem(body.seed, {
    radiusMeters: body.R, terrain: terrain.sample, targetCoverage: profile.cloudiness * CLOUDY_AREA,
    temperatureK: profile.temperatureK, polarCoolingK: profile.polarCoolingK,
    windSpeed: profile.windSpeed, weatherSpeed: profile.weatherSpeed,
    diurnalRangeK: 0, calibrationSamples: 1024,
  });
  let lowAtlas = null, highAtlas = null, windAtlas = null, cells = [];
  // Keep bulk advection in physical units; small planets do not inherit a
  // 6,000 km planet's linear cloud speed. weatherSpeed is an explicit time gain.
  // Weather hours run WEATHER_SCALE times real time. Wind carried at
  // that rate crossed the sky at kilometres per second: no ship could keep
  // up with a cloud and nothing could be watched forming. The deck drifts
  // at a real-time speed instead, a little faster than the physical wind so
  // the motion still reads from the ground.
  const angularSpeed = profile.windSpeed * CLOUD_DRIFT_GAIN * 3600 / body.R / WEATHER_SCALE;
  system.advectionRadiansPerHour = angularSpeed;
  // System attaches the read-only ephemeris after constructing the body.
  // Every absolute-time query then uses actual stars in that body's frame.
  system.lightDirectionsAt=hours=>body.stellarDirectionsAt?.(skyHoursAt(hours));
  let cachedOpticalCalibration;
  // Only physical surface samples define this encoding. Dry bodies use a
  // -1e9 sea-level sentinel; including it made one 8-bit step millions of
  // metres and exploded even tiny distant cloud shells across the screen.
  const surfaceRangeMeters = Math.max(1000, body.hAmp || 0,
    Math.abs(terrain.minSurface), Math.abs(terrain.maxSurface));
  const field = { ...legacy, version: 9, namespace: `${body.seed}:production-synoptic:v6`,
    get opticalCalibration() {
      if (cachedOpticalCalibration === undefined) {
        cachedOpticalCalibration = body.cloudOffsets
          ? calibrateProductionCoverage(system, body.cloudOffsets) : null;
      }
      return cachedOpticalCalibration;
    },
    synoptic: true, windRadiansPerHour: angularSpeed,
    streamDescriptor: { seed: body.seed, terrain: terrain.atlas,
      coverageBias: system.coverageBias, angularSpeed,
      options: { radiusMeters: body.R, targetCoverage: profile.cloudiness * CLOUDY_AREA,
        temperatureK: profile.temperatureK, polarCoolingK: profile.polarCoolingK,
        windSpeed: profile.windSpeed, weatherSpeed: profile.weatherSpeed, diurnalRangeK: 0 } },
    sampleRaw(direction, hours) { return sampleWeather(system, direction, hours); },
    sampleAtlas(direction, hours) { return sampleWeatherAtlasChannels(system, direction, hours); },
    surfaceRangeMeters, surfaceBoundsMeters: [terrain.minSurface, terrain.maxSurface],
    surfaceAt(direction) {
      // Re-baking the 128-wide terrain into a 256-wide weather image smooths
      // its knots a second time. Heights and clipping must use the original
      // regional source, including narrow peaks and coastal minima.
      return terrain.sample(direction).elevationMeters;
    },
    bindAtlases(low, high) {
      lowAtlas = low;
      highAtlas = high;
      high.lows = packLows(system, Number.isFinite(high.hours) ? high.hours : 0);
      cells = stormCells(low, windAtlas);
    },
    bindWind(atlas) { windAtlas = atlas; },
    get precipitationAtlas() { return windAtlas; },
    stormLightAt(direction, hours) {
      return cells.length && Math.abs(windAtlas.hours - hours) <= 1 / 300 + 1e-9
        ? stormLight(cells, direction, body.R, angularSpeed * hours, hours) : null;
    },
    sample(direction, hours) {
      const length = Math.hypot(direction.x, direction.y, direction.z);
      if (!(length > 0) || !Number.isFinite(length) || !Number.isFinite(hours)) {
        throw new RangeError('Synoptic weather needs a finite direction and absolute hours');
      }
      const d = { x: direction.x / length, y: direction.y / length, z: direction.z / length };
      const spin = hours * angularSpeed;
      let raw = null, morphology = null;
      const structure = () => (raw ||= sampleWeather(system, d, hours));
      let coverage, cloudType, stratusMask, humidity, highMask, cloudBaseMeters, rainband;
      const atlasCurrent=lowAtlas && (!Number.isFinite(lowAtlas.hours)
        || Math.abs(lowAtlas.hours-hours)<=1/300+1e-9);
      if (atlasCurrent) {
        const low = sampleWeatherAtlas(lowAtlas, d, spin);
        const high = sampleWeatherAtlas(highAtlas, d, spin);
        [coverage, cloudType, stratusMask, humidity] = low;
        coverage = decodeSynopticCoverage(coverage);
        rainband = high[2];
        highMask = decodeSynopticCoverage(high[0]); cloudBaseMeters = 350 + high[3] * 3850;
      } else {
        raw = structure();
        coverage = raw.lowMask; cloudType = raw.convective;
        stratusMask = raw.stability * (1 - raw.convective);
        humidity = raw.humidity; highMask = raw.highMask;
        rainband = raw.rainband;
        cloudBaseMeters = raw.lclMeters;
      }
      const convective = cloudType;
      const ground = terrain.sample(d);
      const temperatureK = atlasCurrent ? profile.temperatureK - d.y*d.y*profile.polarCoolingK
        - ground.elevationMeters * .0065 : structure().temperatureK;
      const windCurrent=windAtlas && Math.abs(windAtlas.hours-hours)<=1/300+1e-9;
      const nativeWind=windCurrent ? sampleWeatherAtlas(windAtlas,d,spin) : null;
      const precipitation = nativeWind ? nativeWind[3]
        : !atlasCurrent || (coverage > 0.55 && humidity > 0.64) ? samplePrecipitation(structure()) : 0;
      const precipitationKind = precipitation > 0.02 ? (temperatureK < 273.15 ? 'snow' : 'rain') : 'none';
      const fog = smooth(0.65, 0.97, humidity) * profile.fogginess * coverage;
      let aloft;
      if (nativeWind) {
        const n = nativeWind[0] * d.x + nativeWind[1] * d.y + nativeWind[2] * d.z;
        const x = nativeWind[0] - n * d.x, y = nativeWind[1] - n * d.y, z = nativeWind[2] - n * d.z;
        aloft = { x, y, z, speed: Math.hypot(x, y, z) };
      } else {
        const { windVector: v, windSpeedMs: speed } = structure();
        aloft = { x: v.x * speed, y: v.y * speed, z: v.z * speed, speed };
      }
      const storm = stormStrength(convective, precipitation, rainband, aloft.speed);
      // One upstream sample on the same relief atlas catches the lee side
      // without querying camera-dependent terrain tiles or the raw model.
      const step = 2 * Math.PI / (terrain.atlas.width * Math.max(aloft.speed, 1));
      const upwind = terrain.sample({ x: d.x - aloft.x * step, y: d.y - aloft.y * step, z: d.z - aloft.z * step });
      const shelter = smooth(0.02, 0.32, upwind.elevation01 - ground.elevation01);
      const exposure = system.windNoise.noise(d.x * 41, d.y * 41, d.z * 41);
      const flow = surfaceWind(aloft, d, hours, body.R, storm, exposure, shelter, system.wavePhase);
      const visibility = clamp(1 - precipitation * (0.5 + 0.29 * storm) - fog * 0.66, 0.04, 1);
      const kind = precipitationKind === 'rain' && storm >= 0.5 ? 'storm'
        : precipitationKind === 'snow' ? 'snow' : precipitation > 0.1 ? 'rain'
          : coverage < 0.08 ? 'clear' : stratusMask > 0.5 ? 'stratus' : 'cumulus';
      const flash = field.stormLightAt(d, hours);
      const lightning = flash ? flash.power * (1 - smooth(4000, 22000, flash.distance)) : 0;
      return { hours, direction: d, coverage, cloudType, stratusMask, humidity, lightning, flash,
        highMask, highType: 0.7, multipleScatter: 0, convective, cloudBaseMeters,
        temperatureK, precipitation, precipitationKind, ...flow, fog, visibility, kind,
        fixture: null, lo: [coverage, cloudType, stratusMask, 0], hi: [highMask, 0.7, 0, 0],
        get native() { return structure(); },
        get potentials() { const w = structure(); return { low: w.lowPotential, mid: w.midPotential, high: w.highPotential }; },
        // Structural diagnostics/fingerprints may request the original model.
        // Gameplay queries only need the small shared atlases and must not pay
        // for six terrain/noise evaluations per water or wind sample.
        get morphology() {
          if (morphology) return morphology;
          const value = structure();
          morphology = { cycloneEye: value.cycloneField.eye, eyewall: value.cycloneField.eyewall,
            spiral: value.cycloneField.spiral, front: value.frontProximity,
            coldFront: value.coldFront, warmFront: value.warmFront,
            anvil: value.speciesWeights.anvil || 0, marineCell: value.oceanic * stratusMask, cloudStreet: 0 };
          return morphology;
        } };
    },
  };
  return field;
}
