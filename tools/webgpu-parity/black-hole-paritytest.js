// M5a capture + WebGPU parity test for BlackHolePass.
// Run: node tools/webgpu-parity/black-hole-paritytest.js [--recapture] [--scenes blackhole]
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { capturePass, CAPTURES_ROOT } from './capture.js';
import { replayPass } from './replay-runner.js';

const BH_SCENES = ['blackhole'];
const args = process.argv.slice(2);
const recapture = args.includes('--recapture');
const scenesIdx = args.indexOf('--scenes');
const scenes = scenesIdx >= 0 ? args[scenesIdx + 1].split(',').filter(Boolean) : BH_SCENES;

const missing = scenes.filter((s) => !existsSync(join(CAPTURES_ROOT, 'black-hole', s, 'manifest.json')));
if (recapture || missing.length > 0) {
  await capturePass({ passName: 'black-hole', scenes: recapture ? scenes : missing });
}

const summary = await replayPass({
  passName: 'black-hole',
  scenes,
  diffScale: 1000,
  exposure: 0.7,
});

assert.equal(summary.pageErrors.length, 0, `Page errors: ${summary.pageErrors.join('; ')}`);
assert.equal(summary.allPassed, true, 'BlackHolePass failed parity thresholds; inspect test-results/webgpu-parity/reports/black-hole/');
console.log('black-hole-paritytest: ALL SCENES PASSED');
