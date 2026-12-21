// Reanalyse a captured descent without touching the runtime or waiting on the GPU.
// node tools/flight-cadence.js test-results/.../report.json [...]
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

function distribution(rows, key) {
  const sorted = rows.filter(row => Number.isFinite(row[key])).sort((a, b) => a[key] - b[key]);
  const at = p => sorted[Math.ceil(sorted.length * p) - 1]?.[key] ?? null;
  return {
    count: sorted.length, median: at(.5), p95: at(.95), p99: at(.99), max: at(1),
    over50: sorted.filter(row => row[key] > 50).length, worstFrame: sorted.at(-1)?.frame ?? null,
  };
}

// Each sample is a frame that actually used the scope. A synchronous
// driver call may block inside an enclosing draw. Totals are not additive.
function commandStats(rows, byFrame) {
  const groups = new Map();
  for (const { frame } of rows) {
    const commands = byFrame.get(frame).commands;
    if (!commands) continue;
    for (const [name, sample] of Object.entries(commands)) {
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push({ frame, ...sample });
    }
  }
  if (!groups.size) return;
  return Object.fromEntries([...groups].map(([name, frames]) => [name, {
    ...distribution(frames, 'ms'),
    calls: frames.reduce((sum, f) => sum + f.count, 0),
    longestCallMs: frames.reduce((max, f) => Math.max(max, f.max), 0),
  }]));
}

// RAF timestamps are generated before callbacks run. A poll can see multiple
// completions together or observe them one tick late. Use the actual timestamps
// on each side of the existing queue promise, not the timestamp of that poll.
export function flightCadence({ writes, fences, samples, gpuPasses, gc }) {
  if (!fences?.length || !writes?.length || !samples?.length) throw Error('Need --continuous --uploads');
  const byFrame = new Map(writes.map(write => [write.frame, write]));
  const gpu = new Map(gpuPasses?.rows.map(row => [row.frame, row]));
  const rows = [];
  for (let i = 0; i < fences.length; i++) {
    const fence = fences[i], prev = fences[i - 1];
    if (fence.frame <= samples[0].frame) continue; // Exclude the five-second warmup.
    const write = byFrame.get(fence.frame);
    if (!write || fence.failed || (prev && prev.frame >= fence.frame)) {
      throw Error('Unmatched or failed queue fence at frame ' + fence.frame);
    }
    const delivered = Number.isFinite(fence.end);
    const times = gpu.get(fence.frame);
    const complete = times?.measured > 0 && !times.skipped && !times.missing;
    rows.push({
      frame: fence.frame, h: fence.h, bytes: write.bytes, submitMs: write.ms,
      enqueueGapMs: prev ? fence.start - prev.start : null,
      callbackGapMs: delivered && Number.isFinite(prev?.end) ? fence.end - prev.end : null,
      callbackDelayMs: delivered ? fence.end - fence.start : null,
      gcInGapMs: gc && delivered && Number.isFinite(prev?.end)
        ? gc.reduce((sum, p) => sum + Math.max(0, Math.min(p.end, fence.end) - Math.max(p.start, prev.end)), 0)
        : undefined,
      passSumMs: complete ? times.totalMs : null,
    });
  }
  if (!rows.length) throw Error('No measured submissions after warmup');
  return {
    scope: 'Queue callback delivery includes browser scheduling. Not GPU duration or display presentation.',
    submit: distribution(rows, 'submitMs'),
    enqueueGap: distribution(rows, 'enqueueGapMs'),
    callbackGap: distribution(rows, 'callbackGapMs'),
    passSum: distribution(rows, 'passSumMs'),
    commands: commandStats(rows, byFrame),
    pending: rows.filter(row => row.callbackDelayMs === null).length,
    stalls: rows.filter(row => row.callbackGapMs > 50 || row.enqueueGapMs > 50 || row.submitMs > 50 || row.passSumMs > 50),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const file of process.argv.slice(2)) {
    const { flight } = JSON.parse(await readFile(file, 'utf8'));
    console.log(JSON.stringify({ file, ...flightCadence(flight) }));
  }
}
