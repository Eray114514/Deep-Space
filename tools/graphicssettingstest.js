import assert from 'node:assert/strict';
import { aboveAdvice, adaptiveFrameBudgetMs, adaptationPlan, FSR_SCALES, initialScaleStage, steadyRenderScale, graphicsRestartNeeded, sanitizeGraphicsSettings,
  GRAPHICS_SETTINGS_KEY, QUALITY_PROFILES, chooseAutomaticQuality,
  presetRenderScale, resolveGraphicsSettings, resolveQualityProfile, resolveIndirectLight, resolveSunCascades, writeGraphicsSettings } from '../src/graphics-settings.js';
import { createEnvironmentState, updateEnvironmentState } from '../src/environment-state.js';
import { resolveRendererPolicy } from '../src/renderer-policy.js';
import { createGameRenderer } from '../src/renderer-runtime.js';
import * as THREE from 'three';
import { WaterInteractionField } from '../src/water-interaction.js';

const values = new Map();
assert.equal(adaptiveFrameBudgetMs('ultra', 0), 16.67);
assert.equal(adaptiveFrameBudgetMs('ultra', 0, 1), 25);
assert.equal(adaptiveFrameBudgetMs('ultra', 0, 0.5), (16.67 + 25) / 2);
for (const tier of Object.keys(QUALITY_PROFILES)) {
  for (const target of [30, 45, 60]) assert.equal(adaptiveFrameBudgetMs(tier, target, 1), 1000 / target);
  if (tier !== 'ultra') assert.equal(adaptiveFrameBudgetMs(tier, 0, 1), adaptiveFrameBudgetMs(tier, 0));
}
const storage = { getItem: (key) => values.get(key) || null, setItem: (key, value) => values.set(key, value) };
storage.setItem(GRAPHICS_SETTINGS_KEY, JSON.stringify({ version: 1, quality: 'balanced' }));
const savedSettings = () => resolveGraphicsSettings({ params: new URLSearchParams(), storage });
assert.equal(savedSettings().fsr, 'auto', 'old preferences opt into automatic reconstruction');
for (const fsr of ['native', 'quality', 'off']) {
  writeGraphicsSettings({ fsr }, storage);
  assert.equal(savedSettings().fsr, fsr);
}
assert.equal(resolveGraphicsSettings({ params: new URLSearchParams('fsr=native'), storage }).fsr, 'native');
assert.equal(savedSettings().fsr, 'off', 'a URL override leaves the saved preference intact');
writeGraphicsSettings({ quality: 'balanced', renderer: 'webgl' }, storage);
assert.equal(JSON.parse(values.get(GRAPHICS_SETTINGS_KEY)).version, 1);
assert.equal(JSON.parse(values.get(GRAPHICS_SETTINGS_KEY)).renderer, 'auto');
assert.deepEqual(resolveGraphicsSettings({ params: new URLSearchParams(), storage }).quality, 'balanced');
const overridden = resolveGraphicsSettings({ params: new URLSearchParams('quality=low&renderer=webgpu'), storage });
assert.equal(overridden.quality, 'performance');
assert.equal(overridden.renderer, 'webgpu');
assert.equal(overridden.source.quality, 'url');
// WebGPU is the only renderer; an old ?renderer=webgl address asks for nothing.
const gpu = {};
assert.equal(resolveRendererPolicy(new URLSearchParams(), gpu).webgpuAvailable, true);
assert.equal(resolveRendererPolicy(new URLSearchParams('renderer=auto'), gpu).reason, 'webgpu-default');
assert.equal(resolveRendererPolicy(new URLSearchParams('renderer=webgl'), gpu).requested, 'auto');
assert.equal(resolveRendererPolicy(new URLSearchParams(), undefined).webgpuAvailable, false);
await assert.rejects(createGameRenderer(resolveRendererPolicy(new URLSearchParams(), undefined)), { code: 'webgpu-missing' });
assert.equal(chooseAutomaticQuality('Intel(R) Arc(TM) Graphics'), 'performance');
assert.equal(resolveQualityProfile({ quality: 'auto' }, 'NVIDIA RTX 5080 Laptop GPU').id, 'ultra');
assert.equal(QUALITY_PROFILES.performance.dprMin, 0.85);
// Left alone, a game keeps the preset and the render scale it began with.
const fixed = sanitizeGraphicsSettings();
assert.equal(fixed.adaptive, 'off');
const steady = (card, pixels, quality = 'auto') => steadyRenderScale(sanitizeGraphicsSettings({ quality }), resolveQualityProfile({ quality }, card), pixels);
for (const [card, pixels, scale] of [
  ['NVIDIA RTX 5080 Laptop GPU', 1920 * 1080, 1], ['NVIDIA RTX 5080 Laptop GPU', 2560 * 1600, 0.85], ['NVIDIA RTX 5080 Laptop GPU', 3840 * 2160, FSR_SCALES.balanced],
  ['NVIDIA GeForce RTX 5090', 2560 * 1440, 1], ['NVIDIA GeForce RTX 4060', 1920 * 1080, 2 / 3], ['Intel(R) UHD Graphics', 1920 * 1080, 0.5],
]) {
  assert.ok(Math.abs(steady(card, pixels) - scale) < 1e-6, `${card} at ${pixels}: ${steady(card, pixels)}`);
  const plan = adaptationPlan(fixed, true, pixels, resolveQualityProfile(fixed, card));
  assert.deepEqual([plan.steps, plan.maxStage], [[steady(card, pixels)], 0]);
}
assert.equal(steady('Intel(R) UHD Graphics', 3840 * 2160, 'ultra'), 1, 'a preset the player chose keeps its own scale');
assert.ok(steady('NVIDIA GeForce RTX 3060', 3840 * 2160) * 2160 > 1000, 'and no screen is drawn with much less than 1080 lines');
// Giving way was once the default: stored without a frame rate to hold, it was nobody's choice.
for (const [stored, adaptive] of [[{ detailVersion: 2, adaptive: 'full' }, 'off'], [{ detailVersion: 2, adaptive: 'resolution', quality: 'high' }, 'off'],
  [{ detailVersion: 2, adaptive: 'full', target: 45 }, 'full'], [{ detailVersion: 3, adaptive: 'full' }, 'full'], [{ detailVersion: 3, adaptive: 'off' }, 'off']]) {
  storage.setItem(GRAPHICS_SETTINGS_KEY, JSON.stringify({ version: 1, ...stored }));
  assert.equal(savedSettings().adaptive, adaptive, JSON.stringify(stored));
}
const automatic = sanitizeGraphicsSettings({ adaptive: 'full' });
const autoProfile = resolveQualityProfile(automatic, 'NVIDIA RTX 5080 Laptop GPU');
assert.equal(initialScaleStage(automatic, autoProfile, 1920 * 1080), 0);
assert.equal(initialScaleStage(automatic, autoProfile, 2560 * 1440), 2);
assert.equal(initialScaleStage(automatic, autoProfile, 3840 * 2160), 5);
assert.equal(initialScaleStage(automatic, resolveQualityProfile({ quality: 'ultra' }), 3840 * 2160), 0);
assert.equal(initialScaleStage({ ...automatic, fsr: 'native' }, autoProfile, 3840 * 2160), 0);
assert.equal(initialScaleStage({ ...automatic, adaptive: 'off' }, autoProfile, 3840 * 2160), 0);
// What the settings page marks as more than this computer was advised.
const asked = (settings, advised) => aboveAdvice(sanitizeGraphicsSettings(settings), advised);
assert.deepEqual(asked({}, 'performance'), { preset: false, details: [] }, 'automatic quality is never above its own advice');
assert.deepEqual(asked({ quality: 'ultra' }, 'ultra'), { preset: false, details: [] });
assert.deepEqual(asked({ quality: 'performance' }, 'balanced'), { preset: false, details: [] });
assert.equal(asked({ quality: 'high' }, 'balanced').preset, true);
assert.deepEqual(asked({ overrides: { trees: 'ultra', clouds: 'performance' } }, 'balanced'), { preset: false, details: ['trees'] });
assert.equal(asked({ quality: 'ultra', overrides: { grass: 'balanced' } }, 'balanced').details.includes('grass'), false);
assert.deepEqual(asked({ overrides: { ao: true } }, 'performance').details, ['ao']);
assert.deepEqual(asked({ quality: 'balanced' }, 'performance').details.slice(-2), ['ao', 'bloom']);
const manual = sanitizeGraphicsSettings({ quality: 'high', adaptive: 'resolution' });
assert.deepEqual(adaptationPlan(manual, true), { scale: true, steps: [1, 0.85, 0.75, 2 / 3], maxStage: 3, allowDprSteps: false });
assert.equal(adaptationPlan(manual, false).maxStage, 0);
assert.equal(adaptationPlan(automatic, true).maxStage, 8);
// only a screen that keeps 1080 lines goes below two thirds, and none gives up more effects for it
assert.equal(adaptationPlan(manual, true, 2560 * 1600).steps.at(-1), 2 / 3);
assert.equal(adaptationPlan(manual, true, 3440 * 1440).steps.at(-1), 2 / 3);
assert.equal(adaptationPlan(manual, true, 3840 * 2160).steps.at(-1), 0.5);
assert.equal(adaptationPlan(automatic, true, 3840 * 2160).maxStage, 10);
assert.equal(adaptationPlan({ adaptive: 'full', fsr: 'native' }, true, 3840 * 2160).maxStage, 5);
assert.equal(adaptationPlan({ adaptive: 'off', fsr: 'auto' }, true).maxStage, 0);
assert.equal(adaptationPlan({ adaptive: 'full', fsr: 'native' }, true).maxStage, 5);
assert.equal(sanitizeGraphicsSettings({ quality: 'ultra', fsr: 'quality' }).adaptive, 'off');
assert.equal(sanitizeGraphicsSettings({ sharpness: -1 }).sharpness, 55);
assert.equal(sanitizeGraphicsSettings({ sharpness: 0 }).sharpness, 0);
assert.equal(FSR_SCALES.performance, 0.5);
assert.ok(FSR_SCALES.balanced < FSR_SCALES.quality);
assert.equal(graphicsRestartNeeded(manual, { ...manual, sharpness: 30, fsr: 'balanced' }), false);
assert.equal(graphicsRestartNeeded(manual, { ...manual, fsr: 'off' }), true);
const legacy = { grass: 'performance', reach: 'ultra', shadows: 'balanced', lighting: 'performance' };
storage.setItem(GRAPHICS_SETTINGS_KEY, JSON.stringify({ version: 1, quality: 'high', overrides: legacy }));
assert.deepEqual(savedSettings().overrides, {
  ...legacy, shrubs: legacy.grass, treeReach: legacy.reach, shadowRange: legacy.shadows, reflections: legacy.lighting,
});
for (const key of ['terrain', 'shadows', 'shadowRange', 'lighting', 'reflections', 'ao', 'bloom']) {
  const change = { ...manual, overrides: { [key]: ['ao', 'bloom'].includes(key) ? false : 'balanced' } };
  assert.equal(graphicsRestartNeeded(manual, change), false, key);
}
const custom = writeGraphicsSettings({ ...manual, fsr: 'balanced', adaptive: 'full', target: 45,
  overrides: { trees: 'ultra', grass: 'performance', lighting: 'balanced', clouds: 'ultra',
    shadows: 'balanced', terrain: 'high', ao: false, bloom: true, bogus: 'ultra', lod: 'unknown' } }, storage);
assert.equal(graphicsRestartNeeded(manual, custom), true);
assert.deepEqual(savedSettings().overrides, {
  trees: 'ultra', grass: 'performance', clouds: 'ultra', shadows: 'balanced', lighting: 'balanced', ao: false,
});
const mixed = resolveQualityProfile(savedSettings());
assert.equal(mixed.gpuVegetation.tree, QUALITY_PROFILES.ultra.gpuVegetation.tree);
assert.equal(mixed.gpuVegetation.treeReach, QUALITY_PROFILES.high.gpuVegetation.treeReach);
assert.equal(mixed.gpuVegetation.grass, QUALITY_PROFILES.performance.gpuVegetation.grass);
assert.equal(mixed.gpuVegetation.lodScale, QUALITY_PROFILES.high.gpuVegetation.lodScale);
assert.equal(mixed.liteClouds, QUALITY_PROFILES.ultra.liteClouds);
assert.equal(mixed.ao, false);
assert.equal(mixed.bloom, true);
assert.equal(mixed.shadowDistance, QUALITY_PROFILES.high.shadowDistance);
assert.equal(mixed.sunCascades.resolution, QUALITY_PROFILES.balanced.sunCascades.resolution);
assert.equal(mixed.gpuVegetation.shrub, QUALITY_PROFILES.high.gpuVegetation.shrub);
for (const first of Object.keys(QUALITY_PROFILES)) {
  for (const second of Object.keys(QUALITY_PROFILES)) {
    const p = resolveQualityProfile({ ...manual, overrides: {
      shadows: first, shadowRange: second, lighting: first, reflections: second, treeReach: first, reach: second,
    } });
    assert.equal(p.gpuVegetation.treeReach, QUALITY_PROFILES[first].gpuVegetation.treeReach);
    assert.equal(p.gpuVegetation.grassReach, QUALITY_PROFILES[second].gpuVegetation.grassReach);
    assert.equal(resolveIndirectLight(p).taps, QUALITY_PROFILES[first].indirectLight.taps);
    assert.equal(resolveIndirectLight(p).traceSteps, QUALITY_PROFILES[second].indirectLight.traceSteps);
    for (const scale of [1, 0.8, 0.62]) {
      const { splits, terrainRange } = resolveSunCascades(p, p.shadowDistance * scale);
      assert.ok(splits.every((r, i) => r > (splits[i - 1] || 0) && r < terrainRange));
    }
  }
}
assert.deepEqual(resolveGraphicsSettings({ params: new URLSearchParams('quality=ultra'), storage }).overrides, {});
assert.equal(savedSettings().target, 45);
assert.ok(QUALITY_PROFILES.ultra.liteClouds.steps > QUALITY_PROFILES.performance.liteClouds.steps);
assert.deepEqual(Object.values(QUALITY_PROFILES).map(p => p.spaceRadianceResolution), [256, 512, 1024, 1024]);
for (const [tier, scale] of Object.entries({ performance: 0.5, balanced: 2 / 3, high: 0.83, ultra: 1 })) {
  const profile = resolveQualityProfile({ quality: tier });
  assert.equal(presetRenderScale({ fsr: 'auto' }, profile), scale);
  assert.equal(presetRenderScale({ fsr: 'native' }, profile), 1);
  assert.equal(resolveQualityProfile({ quality: tier, overrides: { terrain: 'high' } }).terrainQuality, 'high');
}
assert.equal(QUALITY_PROFILES.ultra.reflectionProbeResolution, 256);
for (const [tier, count] of [['performance', 1], ['balanced', 2], ['high', 3], ['ultra', 4]]) {
  const profile = QUALITY_PROFILES[tier];
  const local = resolveIndirectLight(profile);
  assert.equal(local.stride, { ultra:2, high:3, balanced:4, performance:0 }[tier]);
  assert.equal(resolveIndirectLight(profile,4).traceSteps,0);
  assert.equal(resolveIndirectLight(profile,5).stride,0);
  if (local.stride) {
    assert.equal(resolveIndirectLight(profile,1).taps,Math.max(3,local.taps-2));
    assert.ok(resolveIndirectLight(profile,2).stride>local.stride);
  }
  const full = resolveSunCascades(profile);
  const reduced = resolveSunCascades(profile, profile.shadowDistance * 0.62);
  assert.equal(full.splits.length, count);
  assert.equal(reduced.splits.length, count > 2 ? count - 1 : count);
  if (count > 1) assert.equal(reduced.splits[0], full.splits[0]);
  assert.ok(reduced.resolution <= full.resolution && reduced.splits.at(-1) < full.splits.at(-1));
  assert.ok(reduced.terrainRange > reduced.splits.at(-1));
}

const env = createEnvironmentState();
let previous = 0;
let previousGameplay = 0;
for (let height = 110000; height >= 0; height -= 1000) {
  updateEnvironmentState(env, { cameraHeight: height, atmosphereHeight: 100000, atmosphereDensity: 1, solarElevation: 0.1 });
  assert.ok(env.atmosphere + 1e-9 >= previous, 'atmosphere entry is monotonic');
  assert.ok(env.gameplayAtmosphere + 1e-9 >= previousGameplay,
    'gameplay atmosphere entry is monotonic');
  assert.ok(env.directTransmittance >= 0 && env.directTransmittance <= 1);
  previous = env.atmosphere;
  previousGameplay = env.gameplayAtmosphere;
}
updateEnvironmentState(env, {
  cameraHeight: 80000, atmosphereHeight: 100000,
  atmosphereDensity: 1, solarElevation: 0.4,
});
assert.ok(env.atmosphere < 0.0001,
  'an 80 km gameplay shell must not turn the physical zenith blue');
assert.ok(env.gameplayAtmosphere > 0.05,
  'flight handling still enters continuously across the authored shell');
updateEnvironmentState(env, {
  cameraHeight: 12000, atmosphereHeight: 100000,
  atmosphereDensity: 1, solarElevation: 0.4,
});
assert.ok(env.atmosphere > 0.15 && env.atmosphere < 0.3,
  'physical sky column should build gradually below the stratosphere');
assert.ok(env.exposure >= 0.92 && env.exposure <= 1.18);
const water = new WaterInteractionField(4);
water.setPlanet('test-water');
water.inject(new THREE.Vector3(), { strength: 1.2, speed: 5, foam: 0.8 });
water.update(0.5);
assert.equal(water.activeCount(), 1);
assert.ok(Number.isFinite(water.sample(new THREE.Vector3(2.5, 0, 0)).height));
water.setPlanet('other-water');
assert.equal(water.activeCount(), 0, 'interaction field resets between planets');
console.log('graphics settings and environment state tests passed');
