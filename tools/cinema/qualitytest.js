import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { QUALITY_PROFILES, chooseAutomaticQuality, resolveQualityProfile, resolveSunCascades,
  resolveIndirectLight, sanitizeGraphicsSettings } from '../../src/graphics-settings.js';
import { captureSettings } from './quality.js';
import { job } from '../cinema.js';

// d3ca028b. Protect both the authored numbers and the objects consumed by
// the renderer (including per-effect defaults composed by the resolver).
const stock = {
  performance: '2a4c05eeefd734bce912519d8a7e7c3feca602d1beada5bf433d45416510236b',
  balanced: '2d325bb51c6b56f307be26f6edd54961ea5d79c52bf3f5e5ceae4590ad53cd49',
  high: '34bc07847718172701002e2ed30aa757165272b39f86ffd013239e6a4345d398',
  ultra: '11604ff4c5d51f2f879beb2723dae550c35cc87e0511cc8b6aac115296249e38',
};
assert.deepEqual(Object.keys(QUALITY_PROFILES), Object.keys(stock));
const settings = captureSettings('cinema');
assert.equal(settings.saved.quality, 'ultra');
assert.equal(settings.profile.id, 'ultra');
assert.equal(sanitizeGraphicsSettings({ quality: 'cinema' }).quality, 'auto');
assert.deepEqual(sanitizeGraphicsSettings({ overrides: { clouds: 'cinema' } }).overrides, {});
assert.ok(Object.hasOwn(stock, chooseAutomaticQuality('NVIDIA GeForce RTX 5090')));
for (const quality of Object.keys(stock)) {
  const resolved = resolveQualityProfile({ quality });
  const state = [QUALITY_PROFILES[quality], resolved, resolveSunCascades(resolved), resolveIndirectLight(resolved)];
  assert.equal(createHash('sha256').update(JSON.stringify(state)).digest('hex'), stock[quality], quality);
  assert.equal(captureSettings(quality).profile, null);
  assert.equal(captureSettings(quality).saved.quality, quality);
}
const shot = { duration: 1, dir: [0,1,0], camera: [{ t: 0, pos: [0,2,0] }] };
const config = { shots: [shot], output: { quality: 'cinema' } };
assert.equal(job(config, 'movie', {}).quality, 'cinema');
assert.equal(job(config, 'movie', { draft: true }).quality, 'balanced');
assert.equal(job(config, 'movie', { quality: 'high' }).quality, 'high');
assert.throws(() => job(config, 'movie', { quality: 'unknown' }));
const ultra = resolveQualityProfile({ quality: 'ultra' });
assert.notDeepEqual(settings.profile, ultra);
assert.deepEqual(settings.profile.gpuVegetation, ultra.gpuVegetation);
assert.equal(settings.profile.cloudQuality, ultra.cloudQuality);
assert.deepEqual(settings.profile.sunCascades.splits, ultra.sunCascades.splits);
assert.deepEqual(resolveIndirectLight(settings.profile), { ...resolveIndirectLight(ultra), stride: 1 });
assert.deepEqual(settings.profile, {
  ...ultra,
  sunCascades: { ...ultra.sunCascades, resolution: 2560 },
  indirectLight: { ...ultra.indirectLight, stride: 1 },
  liteClouds: { ...ultra.liteClouds, scale: 1, maxPixels: 4194304 },
});
const side = resolveSunCascades(settings.profile).resolution;
assert.equal(side, 2560);
// Even at eight bytes per cell the existing voxel visibility buffer
// must fit a 128 MiB binding. Shadow depth layers are separate textures.
assert.ok(side * side * 8 <= 128 * 1024 ** 2);
console.log('PASS independent cinema profile, four stock profiles, automatic selection, settings and CLI');
