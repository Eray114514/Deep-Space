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

// Keep the environmental exposure as the reference for time of day, weather
// and albedo. A partial response, in stops, preserves the distinction between
// a bright snowfield and a dark wood. Never compensate for darkness in space.
export function exposureBias(luminance, reference, daylight) {
  if (!(luminance > 0 && reference > 0 && daylight > 0)) return 0;
  const stops = Math.log2(0.18 / (reference * luminance));
  const magnitude = Math.max(0, Math.abs(stops) - 0.15);
  if (!magnitude) return 0;
  // In full daylight, preserve the drop in light under a canopy. Let
  // the eye open further at dusk, before the night response takes over.
  const dusk = Math.min(1, Math.max(0, (1 - daylight) * 3));
  return Math.min(1, daylight) * (stops > 0
    ? Math.min(0.38 + 0.34 * dusk, magnitude * (0.21 + 0.15 * dusk))
    : -Math.min(0.42, magnitude * 0.22));
}

export function approachExposure(current, target, dt) {
  const speed = target < current ? 3.2 : 1.5;
  return current + (target - current) * -Math.expm1(-speed * Math.min(0.1, Math.max(0, dt)));
}
