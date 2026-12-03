// Run after fsr-test.js --export-native. Arguments are the built reference
// executable and the SDK's signed upscaler DLL, both local development tools.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { closeSync, openSync, readFileSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { jitterOffset, jitterPhaseCount } from '../../src/webgpu/post/fsr/fsr-upscaler.js';
import { panels } from './harness.js';
import { cutFrame, frames, height, inputs, scenes, width } from './scenes.js';

const [exe, dll] = process.argv.slice(2);
if (!exe || !dll) throw new Error('Expected dx12-reference executable and signed upscaler DLL');
const dir = (process.env.FSR_RESULTS || 'test-results/fsr31') + '/reference', rows = [];
for (const mode of ['native', 'quality']) for (const scene of scenes) {
  const w = mode === 'native' ? width : width * 2 / 3, h = mode === 'native' ? height : height * 2 / 3;
  const file = dir + '/' + mode + '-' + scene;
  const fixture = file + '.input', fd = openSync(fixture, 'w');
  try {
    writeSync(fd, new Uint32Array([w, h, width, height, frames]));
    for (let f = 0; f < frames; f++) {
      const jitter = jitterOffset(scene === 'cut' && f >= cutFrame ? f - cutFrame : f, jitterPhaseCount(w, width));
      const image = inputs(scene, f, w, h, jitter);
      writeSync(fd, new Float32Array([...jitter, +(f === 0 || (scene === 'cut' && f === cutFrame)), +panels.includes(f)]));
      for (const data of [image.color, image.depth, image.motion, image.mask]) writeSync(fd, data);
    }
  } finally { closeSync(fd); }
  const provider = execFileSync(exe, [dll, fixture, file + '.dx12'], { encoding: 'utf8' }).trim();
  assert.match(provider, /3\.1\.5/);
  unlinkSync(fixture);
  const half = ext => {
    const b = readFileSync(file + ext);
    return new Float16Array(b.buffer, b.byteOffset, b.byteLength / 2);
  };
  const amd = half('.dx12'), port = half('.wgpu');
  assert.equal(amd.length, width * height * 4 * panels.length);
  assert.equal(port.length, amd.length);
  let mae = 0, squares = 0, max = 0, over = 0, peakIndex = 0;
  const errors = [];
  for (let i = 0; i < amd.length; i++) {
    if (i % 4 === 3) continue;
    const err = Math.abs(amd[i] - port[i]);
    assert.ok(Number.isFinite(err));
    errors.push(err); mae += err; squares += err * err; over += +(err > 0.01);
    if (err > max) { max = err; peakIndex = i; }
  }
  errors.sort((a, b) => a - b);
  const n = errors.length;
  const pixel = Math.floor(peakIndex / 4);
  const peak = { frame: panels[Math.floor(pixel / (width * height))], x: pixel % width,
    y: Math.floor(pixel / width) % height, channel: peakIndex % 4, amd: amd[peakIndex], wgsl: port[peakIndex] };
  rows.push({ mode, scene, provider, mae: mae/n, rmse: Math.sqrt(squares/n),
    p99: errors[Math.floor(n * 0.99)], max, over01: over/n, peak });
  console.log(mode, scene, provider, 'MAE', (mae/n).toFixed(6), 'max', max.toFixed(5));
}
writeFileSync(dir + '/comparison.json', JSON.stringify(rows, null, 2));
for (const row of rows) {
  assert.ok(row.mae < 0.001 && row.p99 < 0.01, row.mode + ' ' + row.scene + ' AMD DX12 agreement');
}

