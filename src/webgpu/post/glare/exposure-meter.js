// The glare pyramid stores scene-linear RGB above the stellar threshold,
// plus the unexposed scene luminance in alpha. The two meters must not feed
// back into one another. Only sample submitted, presented frames.
import { DataUtils } from 'three';
import { smoothstep } from '../../../noise.js';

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
  aim: 0, duskAim: 0, slack: 0.25, open: 0.72, openMost: 2.0,
  duskSlack: 1.4, duskOpen: 0.42, duskMost: 1.3,
  closeSlack: 0.15, close: 0.22, closeMost: 0.42,
};
// For the film that prints shade and sun each by its surroundings (post/film):
// it holds the sky while the meter opens for a wood as far as a camera would. It
// is steeper than AgX, so the land under a dusk sky asks for a little more.
export const FILM_METER = { ...METER, aim: 0.2, duskAim: 0.75, slack: 0, open: 0.95, openMost: 3.6, duskSlack: 0, duskOpen: 0.8, duskMost: 1.6 };

/** How far the highest sun is up, 0..1, whatever the height: the game's daylight goes with the air as well. */
export const sunUp = (frame) => !frame?.worldUp ? undefined
  : smoothstep(-0.18, 0.24, Math.max(frame.sunDirectionWorld.dot(frame.worldUp), frame.openSky?.sunMu ?? -1))
    * (1 - 0.96 * (frame.planetEclipse ?? 0));

// Keep the environmental exposure as the reference for time of day, weather
// and albedo. A partial response, in stops, preserves the distinction between
// a bright snowfield and a dark wood. Never compensate for darkness in space,
// nor for the night, which has its own exposure (world/daylight-fill.js).
// daylight goes with the sun and with the air; sun, if given, with the sun alone,
// or thin air at noon would pass for a dusk.
export function exposureBias(luminance, reference, daylight, meter = METER, sun = daylight) {
  if (!(luminance > 0 && reference > 0 && daylight > 0)) return 0;
  const some = Math.min(1, daylight * 5);
  const dusk = Math.min(1, Math.max(0, (1 - sun) * 2)), mix = (day, low) => day + (low - day) * dusk;
  const stops = Math.log2(0.18 / (reference * luminance)) + mix(meter.aim, meter.duskAim);
  if (stops < 0) return -some * Math.min(meter.closeMost, Math.max(0, -stops - meter.closeSlack) * meter.close) || 0;
  // In full daylight, preserve the drop in light under a canopy.
  return some * Math.min(mix(meter.openMost, meter.duskMost), Math.max(0, stops - mix(meter.slack, meter.duskSlack)) * mix(meter.open, meter.duskOpen));
}

/** The same for a picture of which so much (film, 0..1) is printed on the film and the rest by AgX. */
export function printBias(luminance, reference, daylight, film, sun) {
  const plain = exposureBias(luminance, reference, daylight);
  return film > 0 ? plain + (exposureBias(luminance, reference, daylight, FILM_METER, sun) - plain) * film : plain;
}

export function approachExposure(current, target, dt) {
  const speed = target < current ? 3.2 : 1.5;
  return current + (target - current) * -Math.expm1(-speed * Math.min(0.1, Math.max(0, dt)));
}
