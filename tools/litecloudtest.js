// Pure-Node contract tests for LiteCloudPass:
//  - The scale the history is sized by stays put while adaptive quality lowers
//    the march scale.
//  - Portal hand-off exchanges baseScale alongside temporal targets.
//  - A preset budgets density samples without changing weather or shell radii.
//  - Preserve foreground depth rejection, shafts and history reconstruction.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { LiteCloudPassWebGPU, rainInRange } from '../src/webgpu/post/cloud/lite-cloud-pass.js';
import { stormCells, stormLight } from '../src/cloud/planet-weather.js';
import { WEATHER_SCALE } from '../src/world-clock.js';
import { thermalBudget } from '../src/webgpu/post/cloud/thermal-budget.js';
import { makeCloudMarchWGSL } from '../src/webgpu/post/cloud/lite-cloud-wgsl.js';
import { photoProfile, cheaperPhotoProfile } from '../src/photo-quality.js';
import { QUALITY_PROFILES, resolveQualityProfile } from '../src/graphics-settings.js';

// The forecast uses south-first rows. Test the wrapped longitude,
// pole footprint and the same cloud pulse from flight and ground.
{
  const width = 256, height = 128;
  const makeAtlas = () => ({ width, height, hours: 2, scale: 1, data: new Float32Array(width * height * 4) });
  const wind = makeAtlas(), low = makeAtlas();
  const eye = new THREE.Vector3(1200000, 0, 0);
  const k = (width * (height / 2) - 1) * 4;
  low.data[k + 1] = 0.9;
  assert.equal(stormCells(low, wind).length, 0, 'Dry convection should not flash');
  assert.equal(rainInRange(wind, eye, 0), false);
  wind.data[k + 3] = 0.85;
  assert.equal(rainInRange(wind, eye, 0), true);
  assert.equal(rainInRange(wind, eye, Math.PI), false);
  assert.equal(rainInRange(wind, eye, 8 * Math.PI), true);
  const cells = stormCells(low, wind);
  assert.equal(cells.length, 1);
  const cell = cells[0];
  const hours = ((4 - cell.phase) * cell.period + 0.075) * WEATHER_SCALE / 3600;
  const spin = 0.93;
  const dir = new THREE.Vector3(Math.cos(cell.lon - spin) * cell.r, cell.y, Math.sin(cell.lon - spin) * cell.r);
  const peak = stormLight(cells, dir, eye.length(), spin, hours);
  assert.ok(peak.power > 0.99 && peak.distance < 1e-6);
  assert.equal(stormLight(cells, dir, eye.length(), spin, hours + WEATHER_SCALE / 3600), null);
  assert.equal(stormLight(cells, dir.clone().negate(), eye.length(), spin, hours), null);
  low.data[k + 1] = 0.1;
  assert.equal(stormCells(low, wind).length, 0, 'Stratiform rain should not flash');
  wind.data[3] = 0.75;
  eye.set(0, -1200000, 0);
  assert.equal(rainInRange(wind, eye, 3.1), true);
  assert.equal(rainInRange(wind, eye.negate(), 3.1), false);
}

// 1. Lowering the march scale for adaptive quality keeps the scale the history
// is sized by, and a portal hand-off takes it along.
{
  const make = (baseScale) => {
    const uniforms = () => ({ tCurrent: {}, tCurrentAux: {} });
    const pass = Object.create(LiteCloudPassWebGPU.prototype);
    return Object.assign(pass, {
      scale: baseScale, baseScale, steps: 96, historyValid: true, target: { textures: [{}, {}, {}] },
      resolveUniforms: uniforms(), compositeUniforms: { tShaft: {} }, activePlanet: null,
      setActivePlanet(planet) { this.activePlanet = planet; },
    });
  };
  const pass = make(0.5), other = make(0.42);
  for (const nextScale of [0.44, 0.38, 0.44, 0.50]) {
    pass.setQuality({ scale: nextScale });
    assert.equal(pass.baseScale, 0.5, `base scale must not shrink at scale=${nextScale}`);
    assert.equal(pass.historyValid, true);
  }
  pass.setQuality({ baseScale: 0.50, scale: 0.38 });
  other.setQuality({ baseScale: 0.42, scale: 0.42 });
  pass.exchangeTemporalState(other);
  assert.equal(pass.baseScale, 0.42);
  assert.equal(other.baseScale, 0.50);
}

// 2. All presets integrate the same forecast with enough overlap
// between adjacent volumes to hide the rolling grid boundary.
for (const [id, { liteClouds }] of Object.entries(QUALITY_PROFILES)) {
  const { steps } = liteClouds;
  const pass = Object.assign(Object.create(LiteCloudPassWebGPU.prototype), { ...liteClouds, baseScale: liteClouds.scale });
  pass.setQuality({ scale: liteClouds.scale * 0.88 });
  assert.equal(pass.baseScale, liteClouds.scale);
  assert.equal(pass.scale, liteClouds.scale * 0.88);
  const { sizes, pitches, forecast, packed, stride } = thermalBudget(steps);
  const reach = sizes.map((n, i) => (n / 2 - 20) * pitches[i]);
  assert.ok(reach[0] >= 16000 && reach[1] >= (packed ? 5750 : 9040) && reach[2] >= 1200, id);
  assert.equal(pitches[1], 100, 'The same small updrafts must survive every preset');
  assert.ok((sizes[1] / 2 - 1) * pitches[1] >= (packed ? 7800 : 9040), id);
  assert.ok(forecast % 16 === 0 && forecast * 3 > 2048);
  assert.equal(packed, ['performance', 'balanced'].includes(id));
  assert.ok(stride >= 1 && stride <= 2.1);
  const trace = makeCloudMarchWGSL({ steps, stage: 'trace' });
  assert.ok(trace.includes('fn thermalShape(') && trace.includes('fn clearRun('));
  assert.equal(trace.includes('pack2x16float(a.yz'), packed);
  const shade = makeCloudMarchWGSL({ steps, stage: 'shade' });
  assert.ok(shade.includes('fn solarTail('));
  assert.equal(shade.includes('unpack2x16float(bitcast<u32>(halfNode.y))'), packed);
}

// An independent cloud override survives a preview, including its
// slow-frame fallback, without applying that tier to the whole game.
for (const [clouds, raised] of [['performance', 'balanced'], ['balanced', 'high'], ['high', 'ultra'], ['ultra', 'photo']]) {
  const overrides = { clouds };
  const base = resolveQualityProfile({ quality: 'balanced', overrides });
  assert.equal(base.id, 'balanced');
  assert.equal(base.liteClouds, QUALITY_PROFILES[clouds].liteClouds);
  let preview = photoProfile(base, overrides);
  if (raised === 'photo') assert.equal(preview.liteClouds.scale, 0.55);
  else assert.equal(preview.liteClouds, QUALITY_PROFILES[raised].liteClouds);
  assert.ok(preview.liteClouds.scale > base.liteClouds.scale);
  for (let i = 0; i < 2 && preview.liteClouds !== base.liteClouds; i++) {
    preview = cheaperPhotoProfile(preview, base);
  }
  assert.equal(preview.liteClouds, base.liteClouds);
}

// 3. Structural shader invariants of the march and its resolve.
{
  const gpu = await readFile(new URL('../src/webgpu/post/cloud/lite-cloud-wgsl.js', import.meta.url), 'utf8');
  // At a mountain crossing, the composite's bilinear taps straddle
  // the boundary. A below-base tap must contribute zero cloud radiance
  // and unit transmission before the low foreground history bypass.
  assert.match(gpu, /if \(below >= 0\.0\) \{[^}]*footprint[^}]*vec4f?\(0\.0, 0\.0, 0\.0, 1\.0\)[^}]*\}\s*surfaceDistance = -1\.0;/);
  assert.ok(gpu.includes('sampleHistoryCatmullRom('), 'resolve shader must use Catmull-Rom history reconstruction');
  assert.ok(gpu.includes('result = clamp(result, tapMin, tapMax);'), 'Catmull-Rom history must clamp to 5-tap convex hull');
  assert.ok(gpu.includes('* 0.40450850'), 'temporal jitter phase must advance by golden ratio per 4-frame quadrant cycle');
  const fieldSrc = await readFile(new URL('../src/webgpu/post/cloud/cloud-field-wgsl.js', import.meta.url), 'utf8');
  const shaftsAt = gpu.indexOf('fn shaftLight(');
  const shafts = gpu.slice(shaftsAt, gpu.indexOf('${entryHead}', shaftsAt))
    .replace(/\/\/.*$/gm, '');
  assert.ok(shafts.includes('lateral * dt / texel') && !/uFrame|[Jj]itter|rayPhaseHash\(/.test(shafts),
    'Light shafts must filter the projected step without screen-space jitter');
  assert.ok(fieldSrc.includes('fn safeZonal('), 'cloud field must avoid polar zonal degeneracy');
  assert.ok(fieldSrc.includes('fn weatherSampleAt(') && fieldSrc.includes('uHasHiAtlas'),
    'weatherSampleAt must consume high weather atlas channels when present');
}

console.log('PASS: LiteCloudPass history decoupling, thermal grid coverage, and shader anti-aliasing contracts');
