// Pure-Node contract tests for LiteCloudPass:
//  - The scale the history is sized by stays put while adaptive quality lowers
//    the march scale.
//  - Portal hand-off exchanges baseScale alongside temporal targets.
//  - Stratified raymarch progression covers full horizon & limb spans on all
//    quality tiers with bounded step spacing (zero 2x gaps, zero starvation).
//  - Shader sources retain step-aware bandlimiting, slant-aware cirrus LOD,
//    Catmull-Rom history reconstruction, and foreground depth dilation.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { LiteCloudPassWebGPU, rainInRange } from '../src/webgpu/post/cloud/lite-cloud-pass.js';
import { stormCells, stormLight } from '../src/cloud/planet-weather.js';
import { TIME_SCALE } from '../src/astronomy.js';
import { QUALITY_PROFILES } from '../src/graphics-settings.js';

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
  const hours = ((4 - cell.phase) * cell.period + 0.075) * TIME_SCALE / 3600;
  const spin = 0.93;
  const dir = new THREE.Vector3(Math.cos(cell.lon - spin) * cell.r, cell.y, Math.sin(cell.lon - spin) * cell.r);
  const peak = stormLight(cells, dir, eye.length(), spin, hours);
  assert.ok(peak.power > 0.99 && peak.distance < 1e-6);
  assert.equal(stormLight(cells, dir, eye.length(), spin, hours + TIME_SCALE / 3600), null);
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

// 2. Stratified step progression reaches the full span on every preset with no 2x gaps.
{
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const smoothstep = (a, b, x) => {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const scenarios = [
    { name: 'low-horizon-220km', t0: 0, span: 220000 },
    { name: 'high-horizon-320km', t0: 15000, span: 320000 },
    { name: 'orbit-limb-650km', t0: 250000, span: 650000 },
    { name: 'orbit-nadir-14km', t0: 150000, span: 14000 },
    { name: 'near-zenith-11km', t0: 2000, span: 11000 },
  ];
  for (const profile of Object.values(QUALITY_PROFILES)) {
    const MARCH_STEPS = profile.liteClouds.steps;
    for (const sc of scenarios) {
      const reach = clamp(sc.span / 55000, 1, 2);
      let baseSteps = MARCH_STEPS;
      if (MARCH_STEPS === 56) baseSteps += 40 * smoothstep(10000, 40000, sc.span);
      const steps = Math.floor(baseSteps * reach);
      const dmin = Math.max(Math.min(Math.min(44 + 0.0025 * sc.t0, sc.span / 80), 300), 20);
      const growth = Math.max(0.048, 8.6 / steps);
      const dtCap = Math.max(dmin, (1.42 + 0.34 * reach) * sc.span / steps);
      const t1 = sc.t0 + sc.span;
      for (const jitter of [0.05, 0.5, 0.95]) {
        let t = sc.t0, prevTs = null, maxRatio = 0;
        for (let i = 0; i < Math.max(MARCH_STEPS, 96) * 2; i++) {
          if (i >= steps || t >= t1) break;
          const baseDt = clamp(growth * (t - sc.t0), dmin, dtCap);
          const dt = Math.min(baseDt, t1 - t);
          const ts = t + dt * jitter;
          if (prevTs !== null && dt === baseDt) {
            maxRatio = Math.max(maxRatio, (ts - prevTs) / Math.max(dt, 1e-3));
          }
          prevTs = ts;
          t += dt;
        }
        assert.ok(t >= t1 - 1, `${profile.id}/${sc.name} starved before t1: reached ${t} of ${t1}`);
        assert.ok(maxRatio < 1.12, `${profile.id}/${sc.name} exceeded 1-step spacing: maxRatio=${maxRatio}`);
      }
    }
  }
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
  assert.ok(gpu.includes('gStepFilter ='), 'cloud density must support step-aware bandlimiting');
  assert.ok(gpu.includes('let cirrusFootprint = cirrusT * U.uPixelAngle / max(slant'), 'cirrus must use slant-aware mip LOD');
  assert.ok(gpu.includes('let ts = t + dt * mix(jitter, 0.5,'), 'cumulus march must use 1-step stratified phase everywhere');
  assert.ok(gpu.includes('* 0.40450850'), 'temporal jitter phase must advance by golden ratio per 4-frame quadrant cycle');
  assert.ok(!gpu.includes('smoothstep(2500.0, 5000.0, dt)'), 'abrupt 2500-5000m step-dither pop-in must remain removed');
}

// 4. WebGPU default lite-cloud shader & 3D detail-noise contracts.
{
  const [{ liteCloudDetailNoiseTexture, liteCloudCellTexture, buildCloudCells }, wgslSrc, fieldSrc] = await Promise.all([
    import('../src/cloud/lite-cloud-noise.js'),
    readFile(new URL('../src/webgpu/post/cloud/lite-cloud-wgsl.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/webgpu/post/cloud/cloud-field-wgsl.js', import.meta.url), 'utf8'),
  ]);
  const detailTex = liteCloudDetailNoiseTexture();
  assert.equal(detailTex.image.width, 64);
  assert.equal(detailTex.image.height, 64);
  assert.equal(detailTex.image.depth, 64);
  assert.equal(detailTex.image.data.length, 64 * 64 * 64 * 4);
  detailTex.dispose();

  // The nearest and second-nearest sites must wrap together. Crossing
  // the volume boundary should look like crossing any interior slice.
  const cells = liteCloudCellTexture();
  const { data, width: n } = cells.image;
  assert.deepEqual(data, buildCloudCells(n), 'Cell walls must be reproducible');
  for (const stride of [1, n, n * n]) {
    for (const channel of [0, 2]) {
      let seam = 0, interior = 0;
      for (let i = 0; i < n ** 3; i++) {
        const wraps = Math.floor(i / stride) % n === 0;
        const previous = i + (wraps ? n - 1 : -1) * stride;
        const delta = Math.abs(data[4 * i + channel] - data[4 * previous + channel]);
        if (wraps) seam += delta;
        else interior += delta;
      }
      assert.ok(interior > 0 && seam * (n - 1) < 1.4 * interior, 'Visible seam in the cloud cell field');
    }
  }
  cells.dispose();

  assert.ok(wgslSrc.includes('uDetailNoise'), 'WebGPU cloud march must bind 3D detail/wisp volume');
  // The footprint coefficient varies between the local bank and distant
  // rays. Both must undo subdivision, regardless of the coefficient.
  assert.ok(wgslSrc.includes('dt *= stepScale;') &&
    /gStepFilter = dt \* [^;]+ \/ stepScale;/.test(wgslSrc),
    'Subdividing a flight ray must preserve the parent interval for density filtering');
  const shafts = wgslSrc.slice(wgslSrc.indexOf('fn shaftLight('), wgslSrc.indexOf('-> MarchOut {'))
    .replace(/\/\/.*$/gm, '');
  assert.ok(shafts.includes('lateral * dt / texel') && !/uFrame|[Jj]itter|rayPhaseHash\(/.test(shafts),
    'Light shafts must filter the projected step without screen-space jitter');
  assert.ok(fieldSrc.includes('fn safeZonal('), 'cloud field must avoid polar zonal degeneracy');
  assert.ok(fieldSrc.includes('fn weatherSampleAt(') && fieldSrc.includes('uHasHiAtlas'),
    'weatherSampleAt must consume high weather atlas channels when present');
}

console.log('PASS: LiteCloudPass history decoupling, stratified march coverage, and shader anti-aliasing contracts');
