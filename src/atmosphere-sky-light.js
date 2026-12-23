// The light of a clear sky on the CPU, for lamps and exposure: the same air and
// the same transport the atmosphere pass draws with, at a few points a frame.
// Radiances are for a sun of unit irradiance and colour.
import {
  atmosphereRenderProfile, createAtmosphereOpticalDepthLut, floorAlbedo,
} from './atmosphere-pass-webgl.js';
import { levelAir } from './atmosphere-physics.js';
import { atmosphereSampleBoundary } from './atmosphere-quadrature.js';

// Tables by height of the sun. Square roots pack the entries at the horizon
// and at the ground. The sun axis ends 21 degrees below the horizon, where
// nothing is left.
const COLUMNS = 21;
const ROWS = 6;
const DARKEST = -0.6;
const DIRECTIONS = 32;
const CELLS = 10;
// Directions over the upper half for the light of the whole sky on a surface.
const DOME = 40;
// A low sun shines in under the clouds, and they send some of that down. Metres
// up to a layer of cumulus and to the thin ones above; how much of the light
// that meets their underside comes back from it.
const DECKS = { lowDeck: 2600, highDeck: 7500 };
const UNDERSIDE = 0.7;
// Height of the sun that stands for a bright day.
const NOON = Math.sin(38 * Math.PI / 180);
const GOLDEN_ANGLE = 2.399963;

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const signedRoot = (x) => Math.sign(x) * Math.sqrt(Math.abs(x));
const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const _tau = [0, 0, 0];
const _more = [0, 0, 0];
const _seen = [0, 0, 0];
const _back = [0, 0, 0];
const _ray = [0, 0, 0];

const columnOf = (sunMu) => clamp01((signedRoot(sunMu) - DARKEST) / (1 - DARKEST)) * (COLUMNS - 1);
const sunMuOf = (column) => {
  const root = DARKEST + (1 - DARKEST) * column / (COLUMNS - 1);
  return root * Math.abs(root);
};

function lookup(table, width, height, stride, u, v, out) {
  const x = Math.min(width - 2, Math.floor(u)), y = Math.min(height - 2, Math.floor(v));
  const fx = u - x, fy = v - y;
  const a = (y * width + x) * stride, b = a + width * stride;
  for (let k = 0; k < 3; k++) {
    out[k] = (table[a + k] * (1 - fx) + table[a + stride + k] * fx) * (1 - fy)
      + (table[b + k] * (1 - fx) + table[b + stride + k] * fx) * fy;
  }
  return out;
}

export class SkyLight {
  constructor({ profile, densityScale }, floor) {
    this.air = profile;
    this.density = densityScale;
    this.floor = floor;
    this.depths = createAtmosphereOpticalDepthLut(profile, 65, 25, 32);
    // Columns are filled when a height of the sun first asks for them.
    this.multiple = new Float64Array(COLUMNS * ROWS * 3);
    this.hasMultiple = new Uint8Array(COLUMNS);
    this.dome = new Float64Array(COLUMNS * 9);
    this.hasDome = new Uint8Array(COLUMNS);
  }

  horizon(altitude) {
    const ratio = this.air.groundRadiusMeters / (this.air.groundRadiusMeters + altitude);
    return -Math.sqrt(Math.max(0, 1 - ratio * ratio));
  }

  // Light scattered more than once: the first bounce averaged over all
  // directions, and the series of what comes back.
  #fillMultiple(x) {
    this.hasMultiple[x] = 1;
    const sunMu = sunMuOf(x), light = [0, 0, 0];
    for (let y = 0; y < ROWS; y++) {
      const altitude = (y / (ROWS - 1)) ** 2 * this.air.topAltitudeMeters;
      const mean = [0, 0, 0], returned = [0, 0, 0];
      for (let j = 0; j < DIRECTIONS; j++) {
        const viewMu = 1 - 2 * (j + 0.5) / DIRECTIONS;
        const across = Math.sqrt((1 - viewMu * viewMu) * (1 - sunMu * sunMu)) * Math.cos(j * GOLDEN_ANGLE);
        this.radiance(altitude, viewMu, viewMu * sunMu + across, sunMu, light, returned);
        for (let k = 0; k < 3; k++) mean[k] += light[k] / DIRECTIONS;
      }
      for (let k = 0; k < 3; k++) {
        this.multiple[(y * COLUMNS + x) * 3 + k] = mean[k] / Math.max(0.32, 1 - returned[k] / DIRECTIONS);
      }
    }
  }

  // What the sky alone gives level ground, a wall that faces the sun and one
  // turned from it.
  #fillDome(x) {
    this.hasDome[x] = 1;
    const sunMu = sunMuOf(x), level = Math.sqrt(1 - sunMu * sunMu), light = [0, 0, 0];
    for (let j = 0; j < DOME; j++) {
      const up = (j + 0.5) / DOME, toSun = Math.sqrt(1 - up * up) * Math.cos(j * GOLDEN_ANGLE);
      this.radiance(0, up, up * sunMu + toSun * level, sunMu, light);
      for (let k = 0; k < 9; k++) {
        const facing = k < 3 ? up : k < 6 ? Math.max(0, toSun) : Math.max(0, -toSun);
        this.dome[x * 9 + k] += light[k % 3] * facing * 2 * Math.PI / DOME;
      }
    }
  }

  /** Mean radiance from all directions, ground included. */
  glow(altitude, sunMu, out) {
    const u = columnOf(sunMu), x = Math.min(COLUMNS - 2, Math.floor(u));
    if (!this.hasMultiple[x]) this.#fillMultiple(x);
    if (!this.hasMultiple[x + 1]) this.#fillMultiple(x + 1);
    return lookup(this.multiple, COLUMNS, ROWS, 3, u,
      Math.sqrt(clamp01(altitude / this.air.topAltitudeMeters)) * (ROWS - 1), out);
  }

  /** Irradiance from the sky at the ground: level, facing the sun, turned away. */
  onSurface(sunMu, surface, out) {
    const u = columnOf(sunMu), x = Math.min(COLUMNS - 2, Math.floor(u));
    if (!this.hasDome[x]) this.#fillDome(x);
    if (!this.hasDome[x + 1]) this.#fillDome(x + 1);
    for (let k = 0; k < 3; k++) {
      const a = this.dome[x * 9 + surface * 3 + k], b = this.dome[x * 9 + 9 + surface * 3 + k];
      out[k] = a + (b - a) * (u - x);
    }
    return out;
  }

  /** Share of the sunlight left at an altitude, by channel. */
  sunlight(altitude, sunMu, out) {
    const { air, depths } = this;
    lookup(depths.data, depths.width, depths.height, 4,
      clamp01(signedRoot(sunMu) * 0.5 + 0.5) * (depths.width - 1),
      Math.sqrt(clamp01(altitude / air.topAltitudeMeters)) * (depths.height - 1), _tau);
    for (let k = 0; k < 3; k++) {
      out[k] = Math.exp(-this.density * (air.rayleigh[k] * _tau[0] * air.rayleighScaleHeightMeters
        + air.mie.extinction[k] * _tau[1] * air.mieScaleHeightMeters
        + air.ozoneAbsorption[k] * _tau[2] * air.ozoneHalfWidthMeters));
    }
    return out;
  }

  /** Irradiance on level ground from the lit underside of a closed layer of cloud. */
  underside(height, sunMu, out) {
    // Its bulges face the sun while that stands less than some degrees up.
    const share = UNDERSIDE * (0.16 * Math.exp(-((Math.max(0, sunMu) / 0.1) ** 2)) + 0.9 * Math.max(0, -sunMu))
      * clamp01(0.5 + (sunMu - this.horizon(height)) / 0.02);
    if (share < 1e-6) { out[0] = out[1] = out[2] = 0; return out; }
    this.sunlight(height, sunMu, out);
    for (let k = 0; k < 3; k++) out[k] *= share;
    return out;
  }

  /**
   * Radiance along a ray from an altitude. viewMu and sunMu are cosines to the
   * zenith, cosine is the one between ray and sun. With `returned` it is the
   * first bounce alone, off the ground too, and `returned` collects the share
   * of light at the point that comes back to it.
   */
  radiance(altitude, viewMu, cosine, sunMu, out, returned = null) {
    const { air } = this;
    const R = air.groundRadiusMeters, r0 = R + Math.max(1, altitude), top = air.topRadiusMeters;
    out[0] = out[1] = out[2] = 0;
    const b = r0 * viewMu;
    let end = Math.max(0, -b + Math.sqrt(Math.max(0, b * b + top * top - r0 * r0)));
    const toGround = b * b + R * R - r0 * r0;
    const ground = b < 0 && toGround > 0;
    if (ground) end = -b - Math.sqrt(toGround);
    const g = air.mie.asymmetry;
    const phaseR = 3 / (16 * Math.PI) * (1 + cosine * cosine);
    const phaseM = (1 - g * g) / (4 * Math.PI * Math.max(0.025, 1 + g * g - 2 * g * cosine) ** 1.5);
    let previous = 0;
    const through = [1, 1, 1];
    for (let i = 1; i <= CELLS; i++) {
      const next = atmosphereSampleBoundary(0, end, -b, i / CELLS);
      const length = next - previous, t = (previous + next) / 2;
      previous = next;
      const r = Math.sqrt(r0 * r0 + t * t + 2 * b * t), h = Math.max(0, r - R);
      const density = this.density * levelAir(air.levelPath, (b + t) / r);
      const gas = Math.exp(-h / air.rayleighScaleHeightMeters) * density;
      const haze = Math.exp(-h / air.mieScaleHeightMeters) * density;
      const layer = Math.max(0, 1 - Math.abs(h - air.ozoneCenterMeters) / air.ozoneHalfWidthMeters) * density;
      const mu = (r0 * sunMu + t * cosine) / r;
      const lit = clamp01(0.5 + (mu - this.horizon(h)) / 0.02);
      this.sunlight(h, mu, _seen);
      if (!returned) this.glow(h, mu, _more);
      for (let k = 0; k < 3; k++) {
        const scatterR = air.rayleigh[k] * gas, scatterM = air.mie.scattering[k] * haze;
        const extinction = scatterR + air.mie.extinction[k] * haze + air.ozoneAbsorption[k] * layer;
        const clear = Math.exp(-extinction * length);
        const cell = through[k] * (extinction * length > 1e-5 ? (1 - clear) / extinction : length);
        out[k] += cell * ((scatterR * phaseR + scatterM * phaseM) * _seen[k] * lit
          + (returned ? 0 : (scatterR + scatterM) * _more[k]));
        if (returned) returned[k] += cell * (scatterR + scatterM);
        through[k] *= clear;
      }
    }
    if (returned && ground) {
      const mu = (r0 * sunMu + end * cosine) / R;
      this.sunlight(0, mu, _back);
      for (let k = 0; k < 3; k++) {
        out[k] += through[k] * this.floor[k] * _back[k] * Math.max(0, mu) / Math.PI;
        returned[k] += through[k] * this.floor[k];
      }
    }
    return out;
  }
}

const skies = new WeakMap();

function skyLightOf(planet) {
  let light = skies.get(planet);
  if (!light) skies.set(planet, light = new SkyLight(atmosphereRenderProfile(planet), floorAlbedo(planet).toArray()));
  return light;
}

const VIEWS = ['zenith', 'horizon', 'sunward'];
const SURFACES = ['level', 'facing', 'away'];
const _noon = VIEWS.map(() => [0, 0, 0]);
const makeOpenSky = () => ({
  altitude: 0, // metres above the mean ground
  glow: 0, // luminance of the mean radiance from all directions
  noon: 0, // the same with every sun high
  sunMu: -1, // the highest sun
  turned: 1, // light of the whole horizon over that of the side in view
  // What is left of its radiance at noon: overhead, at the horizon, and there
  // towards the suns.
  zenith: [0, 0, 0], horizon: [0, 0, 0], sunward: [0, 0, 0],
  // Irradiance on level ground, a wall facing the suns, a wall turned away.
  level: [0, 0, 0], facing: [0, 0, 0], away: [0, 0, 0],
  // The same on level ground from closed clouds that a low sun shines under.
  lowDeck: [0, 0, 0], highDeck: [0, 0, 0],
});

/**
 * The clear sky over a point near a planet, given in its own frame, by all its
 * suns. `gaze` is the direction of the view in that frame.
 */
export function openSky(planet, point, out = makeOpenSky(), gaze = null) {
  const light = skyLightOf(planet), field = planet.stellarLightField;
  const r = point.length(), altitude = Math.max(0, r - light.air.groundRadiusMeters);
  const above = Math.exp(-altitude / light.air.rayleighScaleHeightMeters);
  Object.assign(out, { altitude, glow: 0, noon: 0, sunMu: -1, turned: 1 });
  for (const key of [...VIEWS, ...SURFACES, 'lowDeck', 'highDeck']) out[key].fill(0);
  for (const sum of _noon) sum.fill(0);
  // (whether it is day down there matters out in space as well)
  for (const { localDirection } of field?.sources || []) {
    out.sunMu = Math.max(out.sunMu, Math.min(1, Math.max(-1, point.dot(localDirection) / r)));
  }
  if (altitude > light.air.topAltitudeMeters) return out;
  let around = 0, ahead = 0;
  // Five degrees up, where most of what a level look takes in begins.
  const rise = 0.087, run = Math.sqrt(1 - rise * rise);
  const look = (view, mu) => light.radiance(altitude, view ? rise : 1,
    view === 0 ? mu : rise * mu + (view === 2 ? run * Math.sqrt(1 - mu * mu) : 0), mu, _ray);
  for (const { localDirection, colorValue, irradianceFraction = 1 } of field?.sources || []) {
    const mu = Math.min(1, Math.max(-1, point.dot(localDirection) / r));
    const energy = irradianceFraction * (field.radianceScale ?? 3.2);
    const colour = [colorValue.r * energy, colorValue.g * energy, colorValue.b * energy];
    const add = (into, from, share = 1) => { for (let k = 0; k < 3; k++) into[k] += from[k] * colour[k] * share; };
    out.glow += luma(light.glow(altitude, mu, _ray)) * luma(colour);
    out.noon += luma(light.glow(altitude, NOON, _ray)) * luma(colour);
    VIEWS.forEach((key, view) => {
      add(out[key], look(view, mu));
      add(_noon[view], look(view, NOON));
    });
    // 1 for a level look at the sun, -1 with the sun behind, 0 straight up.
    const toward = gaze ? Math.min(1, Math.max(-1,
      (gaze.dot(localDirection) - gaze.dot(point) / r * mu) / Math.max(0.2, Math.sqrt(1 - mu * mu)))) : 0;
    for (const key in DECKS) if (altitude < DECKS[key]) add(out[key], light.underside(DECKS[key], mu, _ray));
    SURFACES.forEach((key, surface) => {
      add(out[key], light.onSurface(mu, surface, _ray), above);
      if (!surface) return;
      const half = luma(_ray) * luma(colour) / 2;
      around += half;
      ahead += half * (surface === 1 ? 1 + toward : 1 - toward);
    });
  }
  if (ahead > 0) out.turned = around / ahead;
  VIEWS.forEach((key, view) => {
    for (let k = 0; k < 3; k++) out[key][k] /= Math.max(_noon[view][k], 1e-9);
  });
  return out;
}
