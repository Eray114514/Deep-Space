import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { QUALITY_PROFILES, chooseAutomaticQuality, resolveQualityProfile, resolveSunCascades,
  resolveIndirectLight, sanitizeGraphicsSettings } from '../../src/graphics-settings.js';
import { captureSettings } from './quality.js';
import { job } from '../cinema.js';

// Protect both the authored numbers and the objects consumed by
// the renderer (including per-effect defaults composed by the resolver).
const stock = {
  performance: '8d71e58a010510f517abf67429a427c9fd0b6897b7fb97eb2ed02500923e0f2a',
  balanced: '17e2f239b0b108c187a454f3637cdfb550ab9d0d6985862fbef3fbca517ce649',
  high: 'e934db1fc6fc7841ac9f4a4d74c1148db193ffc01f7f5648282c4070c487e733',
  ultra: 'e5667ede83254afa8ea94a43c2d6531cca25451ddca7b1f0fbf86e0e7155d387',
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
