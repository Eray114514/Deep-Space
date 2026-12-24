import { resolveQualityProfile } from '../../src/graphics-settings.js';

// The page sees a real stock preset, including all ultra-only branches.
// The local driver alone receives a private copy with numeric overrides.
export function captureSettings(quality) {
  const film = quality === 'cinema';
  const saved = { version: 1, detailVersion: 2, quality: film ? 'ultra' : quality, adaptive: 'off', fsr: 'native' };
  if (!film) return { saved, profile: null };
  const stock = resolveQualityProfile(saved);
  const profile = {
    ...stock,
    sunCascades: { ...stock.sunCascades, resolution: 2560 },
    // Both estimators share a grid. Native pixels resolve ripples that
    // otherwise blur together in a reflection. Keep the same ray lengths.
    indirectLight: { ...stock.indirectLight, stride: 1 },
    // Keep the 96-step march, noise and material calibration of Ultra.
    liteClouds: { ...stock.liteClouds, scale: 1, maxPixels: 4194304 },
  };
  return { saved, profile };
}
