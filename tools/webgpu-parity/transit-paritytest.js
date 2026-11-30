// M5c capture + WebGPU parity test for TransitShader (warp / pulse distortion pass).
// Captures real rendered scenes through nodePipeline.warp in both active radial-blur
// (uBlur > 0.002, off-center vanishing point, fold + shock ring + flash) and
// non-blur (uBlur = 0, fold + shock ring + flash) modes.
// Run: node tools/webgpu-parity/transit-paritytest.js [--recapture]
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { capturePass, CAPTURES_ROOT } from './capture.js';
import { replayPass } from './replay-runner.js';

const TRANSIT_SCENES = ['warp-blur', 'warp-noblur'];
const args = process.argv.slice(2);
const recapture = args.includes('--recapture');
const scenesIdx = args.indexOf('--scenes');
const scenes = scenesIdx >= 0 ? args[scenesIdx + 1].split(',').filter(Boolean) : TRANSIT_SCENES;

const missing = scenes.filter((s) => !existsSync(join(CAPTURES_ROOT, 'transit', s, 'manifest.json')));
if (recapture || missing.length > 0) {
  await capturePass({
    passName: 'transit',
    scenes: recapture ? scenes : missing,
  });
}

const summary = await replayPass({
  passName: 'transit',
  scenes,
  diffScale: 1000,
  exposure: 0.7,
});

assert.equal(summary.pageErrors.length, 0, `Page errors: ${summary.pageErrors.join('; ')}`);
assert.equal(summary.allPassed, true, 'TransitPass failed parity thresholds; inspect test-results/webgpu-parity/reports/transit/');
console.log('transit-paritytest: ALL SCENES PASSED');
