import assert from 'node:assert/strict';
import { flightCadence } from './flight-cadence.js';

const fences = [
  { frame: 1, start: 0, end: 15 },
  { frame: 8, start: 200, end: 220 },
  { frame: 9, start: 223, end: 262 },
  { frame: 12, start: 250, end: 316 },
  { frame: 13, start: 310 },
];
const flight = {
  samples: [{ frame: 8 }], fences,
  writes: fences.map(({ frame }) => ({ frame, ms: frame === 12 ? 22 : 8, bytes: frame * 1024 })),
};
const result = flightCadence(flight);
assert.equal(result.submit.count, 3);
assert.equal(result.submit.worstFrame, 12);
assert.equal(result.enqueueGap.max, 60);
assert.equal(result.callbackGap.max, 54);
assert.equal(result.callbackGap.count, 2);
assert.equal(result.callbackGap.over50, 1);
assert.equal(result.pending, 1);
assert.equal(result.passSum.count, 0);
const traced = flightCadence({ ...flight, gpuPasses: { rows: [
  { frame: 9, totalMs: 42, measured: 1, missing: 1 },
  { frame: 12, totalMs: 18, measured: 3 },
] } });
assert.equal(traced.passSum.count, 1);
assert.equal(traced.stalls[0].passSumMs, 18);
assert.deepEqual(result.stalls.map(s => [s.frame, s.bytes, s.callbackGapMs]), [[12, 12288, 54], [13, 13312, null]]);
assert.throws(() => flightCadence({ ...flight, writes: flight.writes.slice(0, 3) }), /Unmatched/);
assert.throws(() => flightCadence({ ...flight, fences: [] }), /--uploads/);
console.log('PASS: frame-aligned submissions, queue notifications, warmup and unfinished work');
