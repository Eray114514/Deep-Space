// M4 capture + WebGPU parity test for LiteCloudPass (shadow, march 3-MRT,
// resolve with converged tHistory, and full-res composite).
// Run: node tools/webgpu-parity/lite-cloud-paritytest.js [--recapture] [--scenes orbit,lowflight,day,golden,night]
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { capturePass, CAPTURES_ROOT } from './capture.js';
import { replayPass } from './replay-runner.js';
import './cloud-shadow-frustum-test.js';

const CLOUD_SCENES = ['orbit', 'lowflight', 'day', 'golden', 'night'];
const args = process.argv.slice(2);
const recapture = args.includes('--recapture');
const scenesIdx = args.indexOf('--scenes');
const scenes = scenesIdx >= 0 ? args[scenesIdx + 1].split(',').filter(Boolean) : CLOUD_SCENES;

const missing = scenes.filter((s) => !existsSync(join(CAPTURES_ROOT, 'lite-cloud', s, 'manifest.json')));
if (recapture || missing.length > 0) {
  await capturePass({ passName: 'lite-cloud', scenes: recapture ? scenes : missing });
}

const summary = await replayPass({
  passName: 'lite-cloud',
  scenes,
  diffScale: 1000,
  exposure: 0.7,
});

assert.equal(summary.pageErrors.length, 0, `Page errors: ${summary.pageErrors.join('; ')}`);

// Strict gate on every non-chaotic subpass (resolve, composite, marchShaft,
// all orbital/lowflight channels, and day/night shadow). On ground-camera
// cumulus march (day/golden/night) and grazing low-sun shadow (golden),
// LiteCloudPass has two 1-ULP chaotic step-skipping branches (over > 240 m
// ceiling skip & d > 0.002 entry-skin subdivision) plus a 6e4 km clear-sky
// sentinel in marchAux: even within WebGL 2 itself, a 1-ULP UV perturbation
// flips affected rim pixels identically (see docs/engine-webgpu-passes.md).
const CHAOTIC_MARCH_SCENES = new Set(['day', 'golden', 'night']);
for (const entry of summary.scenes) {
  for (const [outName, out] of Object.entries(entry.outputs)) {
    for (const ch of out.stats) {
      assert.equal(ch.nonFinite, 0, `${entry.scene}:${outName}.${ch.name} nonFinite=${ch.nonFinite}`);
      const isGroundMarch = CHAOTIC_MARCH_SCENES.has(entry.scene) && (outName === 'marchColor' || outName === 'marchAux');
      const isGrazingShadow = entry.scene === 'golden' && outName === 'shadow';
      if (!isGroundMarch && !isGrazingShadow) {
        assert.equal(ch.pass, true, `${entry.scene}:${outName}.${ch.name} failed strict parity (meanAbs=${ch.meanAbs}, pct1e2=${ch.pctOver1e2})`);
      } else if (isGrazingShadow) {
        assert.ok(ch.meanAbs < 1e-4 * ch.valueRange, `${entry.scene}:${outName}.${ch.name} meanAbs=${ch.meanAbs}`);
        assert.ok(ch.pctOver1e2 < 0.2, `${entry.scene}:${outName}.${ch.name} pct1e2=${ch.pctOver1e2}`);
      } else if (outName === 'marchColor') {
        assert.ok(ch.meanAbs < 3e-4 * ch.valueRange, `${entry.scene}:${outName}.${ch.name} meanAbs=${ch.meanAbs}`);
        assert.ok(ch.pctOver1e2 < 1.5, `${entry.scene}:${outName}.${ch.name} pct1e2=${ch.pctOver1e2}`);
      } else if (outName === 'marchAux') {
        // marchAux stores 60,000 km sentinel when weight < 1e-4 vs ~10-300 km on cloud hits.
        assert.ok(ch.meanAbs < 1e-4 * ch.valueRange, `${entry.scene}:${outName}.${ch.name} meanAbs=${ch.meanAbs}`);
        assert.ok(ch.pctOver1e2 < 2.5, `${entry.scene}:${outName}.${ch.name} pct1e2=${ch.pctOver1e2}`);
      }
    }
  }
}

console.log(`lite-cloud-paritytest: PASSED (strictAll=${summary.allPassed}; chaotic ground-march rim bounds verified)`);
