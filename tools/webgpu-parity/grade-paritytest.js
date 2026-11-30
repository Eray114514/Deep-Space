// M2 end-to-end capture + WebGPU parity test for the Grade pass.
// Run: node tools/webgpu-parity/grade-paritytest.js [--recapture] [--scenes orbit,day,...]
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { capturePass, CAPTURES_ROOT, DEFAULT_SCENES } from './capture.js';
import { replayPass } from './replay-runner.js';

const args = process.argv.slice(2);
const recapture = args.includes('--recapture');
const scenesIdx = args.indexOf('--scenes');
const scenes = scenesIdx >= 0 ? args[scenesIdx + 1].split(',').filter(Boolean) : DEFAULT_SCENES;

const missing = scenes.filter((s) => !existsSync(join(CAPTURES_ROOT, 'grade', s, 'manifest.json')));
if (recapture || missing.length > 0) {
  await capturePass({ passName: 'grade', scenes: recapture ? scenes : missing });
}

const summary = await replayPass({
  passName: 'grade',
  scenes,
  diffScale: 1000,
  exposure: 1,
});

assert.equal(summary.pageErrors.length, 0, `Page errors: ${summary.pageErrors.join('; ')}`);
assert.equal(summary.allPassed, true, 'Grade pass failed parity thresholds; inspect test-results/webgpu-parity/reports/grade/');
console.log('grade-paritytest: ALL SCENES PASSED');
