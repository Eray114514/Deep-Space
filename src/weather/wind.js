// All vectors are planet-local tangents in m/s. Keep the forecast wind aloft,
// the sustained wind driving waves and the instantaneous surface air separate.
import { WEATHER_SCALE } from '../world-clock.js';

const smooth = (lo, hi, x) => {
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
};

// Strong convection has to be precipitating. A fast organised front can also
// produce a squall without a thunderhead. Heavy stratiform rain alone cannot.
export function stormStrength(convective, precipitation, rainband, speed) {
  const downburst = smooth(0.54, 0.84, convective) * smooth(0.12, 0.45, precipitation);
  const front = smooth(0.5, 0.82, rainband) * smooth(28, 38, speed) * smooth(0.16, 0.37, precipitation);
  return Math.max(downburst, front, smooth(39, 55, speed));
}

// hours: weather hours.
export function surfaceWind(aloft, d, hours, radius, storm, exposure, shelter, phase) {
  const v = aloft.speed;
  const t = hours * 3600 / WEATHER_SCALE;
  // Sample the envelopes on the sphere, with a slow lull and a faster gust
  // passing through it. Absolute time makes pause, replay and frame rate agree.
  const long = (d.x * 0.75 - d.y * 0.61 + d.z * 0.25) * radius / 520 + phase;
  const short = (d.x * 0.19 + d.y * 0.52 + d.z * 0.84) * radius / 125 - phase;
  const lull = Math.sin(long + t * 0.26);
  const pulse = smooth(-0.4, 0.94, 0.46 * lull + 0.54 * Math.sin(short + t * 0.96));
  const openness = exposure + 0.18 * lull;
  const open = smooth(-0.57, 0.63, openness);
  const breeze = v * (0.014 * smooth(-0.72, -0.36, openness) + 0.106 * open * open);
  const gale = Math.min(20, v * 0.32 + 7 * smooth(0, 12, v));
  const mean = (breeze + (gale - breeze) * storm) * (1 - 0.64 * shelter);
  const speed = mean * (0.83 + pulse * (0.43 + 0.37 * storm));
  const gust = smooth(0, 10, mean) * (0.22 + 0.78 * pulse);
  const turn = 0.18 * lull + (0.05 + 0.14 * storm) * Math.sin(short + t * 0.73);
  const scale = speed / Math.max(1e-8, v);
  const a = scale * Math.cos(turn), b = scale * Math.sin(turn);
  const wind = {
    x: a * aloft.x + b * (d.y * aloft.z - d.z * aloft.y),
    y: a * aloft.y + b * (d.z * aloft.x - d.x * aloft.z),
    z: a * aloft.z + b * (d.x * aloft.y - d.y * aloft.x),
    speed,
  };
  // Offshore waves integrate stress across a long fetch. A passing gust must
  // never move the entire sea (including the ship's collision surface).
  const sustained = v * 0.32 + storm * (0.1 * v + 0.9 * gale);
  return { wind, aloft, sustained, gust, storm };
}

export const DROP_FALL_SPEED = 7.6; // midpoint of the particle speed range

// Collision clearance includes the depth of the seabed. The wind profile
// starts at mean water level there, independent of passing waves.
export function weatherClearance(body, terrainClearance, datumHeight) {
  return body.hasLiquid ? Math.min(terrainClearance, datumHeight - body.seaLevel) : terrainClearance;
}

// The same horizontal drop velocity feeds streaks, impacts and the windshield.
// In the first metres above ground the whole player/ship samples one air mass.
export function rainDrift(out, weather, height, cloudHeight) {
  const wind = weather.wind;
  if (!wind) return out.set(0, 0, 0);
  const aloft = weather.aloft || wind;
  const mix = smooth(18, Math.max(350, cloudHeight), height);
  out.set(wind.x + (aloft.x - wind.x) * mix, wind.y + (aloft.y - wind.y) * mix,
    wind.z + (aloft.z - wind.z) * mix);
  // Aerodynamic response saturates radially so the compass bearing survives.
  return out.multiplyScalar(0.8 / Math.sqrt(1 + out.lengthSq() / (18 * 18)));
}
