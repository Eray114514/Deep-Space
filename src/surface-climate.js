// Long-term environmental summary. The only geometry used here is the
// continental field, sampled without constructing a renderer, Planet or grid.
import { makeRng } from './rng.js';
import { TerrainSimplex } from './terrain-noise.js';
import { clamp, smoothstep } from './noise.js';

export function climateAt(meanK, tilt, latitude, height, pressureBar) {
  const sine = Math.sin(tilt);
  const amplitude = (1 - .63 * sine * sine) * 41 / (1 + .2 * pressureBar);
  const local = meanK + (1 / 3 - latitude * latitude) * amplitude
    - Math.max(height, 0) * .0061 * smoothstep(0, .45, pressureBar);
  const season = 53 * Math.abs(latitude * sine) / (1 + pressureBar);
  return { local, winter: local - season, summer: local + season };
}

// Authored seas use the greenhouse of their measured atmosphere.
export function surfaceTemperatureK(body) {
  const c = body.formation?.climate;
  if (c && c.dominant === body.type) return c.meanK;
  if (c && Number.isFinite(body.equilibriumK)) return body.equilibriumK + (body.atmosphere?.greenhouseK ?? 0);
  return body.equilibriumK ?? 250;
}

// Water-equivalent volume divided by planetary area and continental amplitude.
// Fill basins from the bottom. This also covers a dry surface and a global sea.
export function fillBasins(beds, volume) {
  const sorted = beds.slice().sort((a, b) => a - b);
  let balance = volume * beds.length;
  for (let n = 1; n <= beds.length; n++) {
    const level = sorted[n - 1] + balance / n;
    if (n === beds.length || level <= sorted[n]) {
      const covered = beds.filter(h => h < level).length;
      const used = beds.reduce((v, h) => v + Math.max(0, level - h), 0) / beds.length;
      return { datum: level, coverage: covered / beds.length, residual: volume - used, samples: beds.length };
    }
    balance -= n * (sorted[n] - sorted[n - 1]);
  }
}

function basinSummary(seed, volume) {
  const a = new TerrainSimplex(makeRng(seed + ':A'));
  const b = new TerrainSimplex(makeRng(seed + ':B'));
  // Planet's v3 terrain stream, prior to province/shoreline draws.
  const rng = makeRng(seed);
  for (let i = 0; i < 7; i++) rng();
  const frequency = 1.1 + rng() * 1.5;
  for (let i = 0; i < 6; i++) rng();
  const wa = .22 + rng() * .5, wf = 1.3 + rng() * 1.9;
  for (const n of [96, 512]) {
    const beds = [];
    for (let i = 0; i < n; i++) {
      const y = 1 - (2*i+1) / n, r = Math.sqrt(1 - y*y), phi = i * 2.399963229728653;
      const x = r*Math.cos(phi), z = r*Math.sin(phi);
      const h = a.fbm(x + b.noise(x*wf+31.4, y*wf, z*wf)*wa,
        y + b.noise(x*wf, y*wf+47.2, z*wf)*wa, z + b.noise(x*wf, y*wf, z*wf+71.7)*wa,
        frequency, 4, .52, 2.05, 96);
      beds.push(h);
    }
    const sea = fillBasins(beds, volume);
    // Sampling uncertainty in area is distinct from solver residual.
    sea.areaError = Math.sqrt(sea.coverage * (1 - sea.coverage) / n);
    if (n === 512 || Math.abs(sea.coverage - .72) > .09) return sea;
  }
}

export function classifySurface(body, home) {
  const f = body.formation;
  const chemistry = f.volatileDraw;
  const pressureBar = (.02 + 1.6 * f.retention * (.21 + .79*f.delivery))
    * (.01 + .99 * smoothstep(70, 165, f.effectiveK));
  const meanK = f.effectiveK + 31 * Math.sqrt(pressureBar);
  const pole = climateAt(meanK, body.axialTilt, 1, 0, pressureBar);
  const equator = climateAt(meanK, body.axialTilt, 0, 0, pressureBar);
  const habitable = smoothstep(243, 277, equator.summer) * (1 - smoothstep(307, 355, pole.winter));
  const rain = clamp(f.waterInventory * (.28 + .72 * habitable), 0, 1);
  const climate = f.climate = { pressureBar, meanK, pole, equator, rain, habitable,
    iceReserve: f.waterInventory * (1 - smoothstep(241, 278, meanK)),
    perennialSnowM: Math.max(0, (equator.summer - 273) / .0061),
    wind: Math.cos(body.axialTilt) * clamp(24 / body.rotationPeriodHours, .3, 1.7) };
  function label(name, reason) {
    climate.reason = reason;
    climate.dominant = name;
    return name;
  }
  if (f.effectiveK > 620 || (f.heat.tides > 8 && f.frost < .2)) return label('lava', 'thermal-resurfacing');
  // The host's contribution is already in tides, eclipse and insolation.
  // The same exposed mineral belts or temperate basins can occur on either
  // side of the planet/satellite boundary. A smaller reservoir is more
  // easily exhausted by frost trapping and loss of mobile fines.
  const reservoir = smoothstep(1500000, 5000000, f.radiusM);
  if (!home && f.frost > .37 - .10*reservoir) return label('ice', 'retained-ice');
  if (!home && f.effectiveK < 216) return label('barren', 'dry-cold');
  if (!home && f.effectiveK < 330 && rain < .18 && f.retention > .42 && (f.metal > .36 || f.extension > .8)) {
    return label('exotic', 'reactive-crust');
  }
  if (!home && (habitable < .2 || f.effectiveK > 316)) {
    return chemistry < .55 * reservoir && pressureBar > .24 ? label('desert', 'aeolian') : label('barren', 'desiccated');
  }
  if (!home && chemistry > .78 && f.retention > .45) return label('toxic', 'retained-solutes');
  if (!home && (rain < .13 || pressureBar < .24)) return label('desert', 'rain-deficit');
  const volume = .012 + .45 * rain ** 2;
  const sea = basinSummary(body.seed, volume);
  climate.sea = { volume, ...sea };
  return !home && sea.coverage >= .72 ? label('ocean', 'basin-inundation') : label('lush', 'mixed-habitat');
}
