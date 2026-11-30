// M5d capture + WebGPU parity test for GTAOPass (half-res AO + contact shadows,
// bilateral blur H/V, and full-res Jimenez multi-bounce composite).
// Tests ground scenes where GTAOPass is active (day, golden, night).
// Run: node tools/webgpu-parity/gtao-paritytest.js [--recapture] [--scenes day,golden,night]
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { capturePass, CAPTURES_ROOT } from './capture.js';
import { replayPass } from './replay-runner.js';

const GTAO_SCENES = ['day', 'golden', 'night'];
const args = process.argv.slice(2);
const recapture = args.includes('--recapture');
const scenesIdx = args.indexOf('--scenes');
const scenes = scenesIdx >= 0 ? args[scenesIdx + 1].split(',').filter(Boolean) : GTAO_SCENES;

const missing = scenes.filter((s) => !existsSync(join(CAPTURES_ROOT, 'gtao', s, 'manifest.json')));
if (recapture || missing.length > 0) {
  await capturePass({
    passName: 'gtao',
    scenes: recapture ? scenes : missing,
  });
}

const summary = await replayPass({
  passName: 'gtao',
  scenes,
  diffScale: 1000,
  exposure: 1.0,
});

assert.equal(summary.pageErrors.length, 0, `Page errors: ${summary.pageErrors.join('; ')}`);
assert.equal(summary.allPassed, true, 'GTAOPass failed parity thresholds; inspect test-results/webgpu-parity/reports/gtao/');
console.log('gtao-paritytest: ALL SCENES PASSED');
