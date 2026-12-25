import { DETAIL_GROUPS, SWITCHES, resolveQualityProfile } from './graphics-settings.js';
import { t } from './i18n/index.js';

const tiers = ['performance', 'balanced', 'high', 'ultra', 'photo'];
const higher = id => tiers[tiers.indexOf(id) + 1];
const stock = id => id === 'photo' ? 'ultra' : id;

// Start with the actual boot profile, including the device recommendation.
// Resolve each group independently BEFORE recombining shared buffers. "photo"
// never enters the settings table, the recommender, or persistent storage.
export function photoProfile(base, overrides = {}) {
  const target = higher(base.id);
  const groups = {};
  for (const key of DETAIL_GROUPS) groups[key] = higher(overrides[key] ?? base.id);
  const raised = Object.fromEntries(DETAIL_GROUPS.map(key => [key, stock(groups[key])]));
  for (const key of SWITCHES) if (typeof overrides[key] === 'boolean') raised[key] = overrides[key];
  const profile = resolveQualityProfile({ quality: stock(target), overrides: raised });
  // Keep the 2x cloud history grid. Only the offline camera marches at 1:1.
  return {
    ...profile,
    get label() { return target === 'photo' ? t('quality.photo') : profile.label; },
    sunCascades: groups.shadows === 'photo'
      ? { ...profile.sunCascades, resolution: 2048 } : profile.sunCascades,
    liteClouds: groups.clouds === 'photo'
      ? { ...profile.liteClouds, scale: 0.55, maxPixels: 1536000 } : profile.liteClouds,
    indirectLight: groups.lighting === 'photo' || groups.reflections === 'photo'
      ? { ...profile.indirectLight, stride: 1 } : profile.indirectLight,
  };
}

// A slow view gives back one extra cost at a time. Never feed these samples
// to the gameplay governor or change the camera's pixel grid.
export function cheaperPhotoProfile(profile, base) {
  const { indirectLight: light, sunCascades: sun, liteClouds: clouds } = profile;
  if (light.stride === 1) return { ...profile, indirectLight: { ...light, stride: 2 } };
  if (clouds.scale > base.liteClouds.scale) return { ...profile, liteClouds: base.liteClouds };
  if (sun.resolution > base.sunCascades.resolution) {
    return { ...profile, sunCascades: { ...sun, resolution: base.sunCascades.resolution } };
  }
  if (light.stride && light.stride < 3) return { ...profile, indirectLight: { ...light, stride: 3 } };
  if (light.taps > base.indirectLight.taps || light.traceSteps > base.indirectLight.traceSteps) {
    return { ...profile, indirectLight: base.indirectLight };
  }
  return null;
}
