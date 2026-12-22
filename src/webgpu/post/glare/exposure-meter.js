// The glare pyramid stores scene-linear RGB above the stellar threshold,
// plus the unexposed scene luminance in alpha. The two meters must not feed
// back into one another. Only sample submitted, presented frames.
import { DataUtils } from 'three';

const decode = DataUtils.fromHalfFloat;

export function measureRadiance(data, width, height, stride) {
  let stellar = 0, logSum = 0, weights = 0;
  for (let y = 0; y < height; y++) {
    const dy = (y + 0.5) * 2 / height - 1;
    for (let x = 0; x < width; x++) {
      const i = y * stride + x * 4;
      const glare = 0.2126 * decode(data[i]) + 0.7152 * decode(data[i + 1]) + 0.0722 * decode(data[i + 2]);
      if (Number.isFinite(glare)) stellar += glare;
      const luminance = decode(data[i + 3]);
      if (!(luminance > 0) || !Number.isFinite(luminance)) continue;
      // A soft centre bias favours where the player looks without switching
      // metering regions on a turn. Use geometric mean across metering tiles.
      const dx = (x + 0.5) * 2 / width - 1;
      const weight = 0.2 + (1 - dx * dx) * (1 - dy * dy);
      logSum += weight * Math.log2(luminance);
      weights += weight;
    }
  }
  return { stellar: stellar / Math.max(1, width * height), scene: weights ? 2 ** (logSum / weights) : 0 };
}

// What the meter does about a frame that is not middle grey, in stops: how far
// off it lets a frame be, the share of the rest it makes up for, and the most it
// goes. Photographs of land by day lie close to middle grey, woods and dark
// ground a little under it. For snow it closes a little.
export const METER = {
  slack: 0.25, open: 0.72, openMost: 2.0,
  duskSlack: 1.4, duskOpen: 0.42, duskMost: 1.3,
  closeSlack: 0.15, close: 0.22, closeMost: 0.42,
};

// Keep the environmental exposure as the reference for time of day, weather
// and albedo. A partial response, in stops, preserves the distinction between
// a bright snowfield and a dark wood. Never compensate for darkness in space,
// nor for the night, which has its own exposure (world/daylight-fill.js).
export function exposureBias(luminance, reference, daylight) {
  if (!(luminance > 0 && reference > 0 && daylight > 0)) return 0;
  const stops = Math.log2(0.18 / (reference * luminance)), some = Math.min(1, daylight * 5);
  if (stops < 0) return -some * Math.min(METER.closeMost, Math.max(0, -stops - METER.closeSlack) * METER.close) || 0;
  // In full daylight, preserve the drop in light under a canopy.
  const dusk = Math.min(1, Math.max(0, (1 - daylight) * 2)), mix = (day, low) => day + (low - day) * dusk;
  return some * Math.min(mix(METER.openMost, METER.duskMost), Math.max(0, stops - mix(METER.slack, METER.duskSlack)) * mix(METER.open, METER.duskOpen));
}

export function approachExposure(current, target, dt) {
  const speed = target < current ? 3.2 : 1.5;
  return current + (target - current) * -Math.expm1(-speed * Math.min(0.1, Math.max(0, dt)));
}
