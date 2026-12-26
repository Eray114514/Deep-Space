import { readFileSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { timeline } from './cinema/timeline.js';
import { match, openOutput } from './cinema/output.js';
import { inStudio } from './cinema/session.js';

export function job(script, name, args) {
  const { output = {}, shots, seed = 'cinema' } = script;
  if (!Array.isArray(shots) || !shots.length) throw Error('Expected shots[]');
  const draft = args.draft;
  const fps = draft ? 12 : output.fps ?? 60;
  const mode = args.still !== undefined ? 'still' : args.frames ? 'frames' : output.mode ?? 'video';
  const quality = args.quality ?? (draft ? 'balanced' : output.quality ?? 'ultra');
  const crf = output.crf ?? (draft ? 19 : 15);
  const warmup = output.warmup ?? (draft ? 44 : 72);
  const samples = args.samples !== undefined ? Number(args.samples) : draft ? 1 : output.samples ?? 16;
  const shutter = output.shutter ?? 0.5;
  const scale = draft ? Math.min(1, 640 / (output.width ?? 3840)) : 1;
  const width = draft ? Math.min(output.width ?? 3840, 640) : output.width ?? 3840;
  const height = draft ? 2 * Math.round((output.height ?? 2160) * scale / 2) : output.height ?? 2160;
  if (![width, height].every(x => Number.isInteger(x) && x >= 64 && x <= 4096 && x % 2 === 0)
    || !Number.isInteger(fps) || fps < 1 || fps > 240 || !Number.isInteger(warmup) || warmup < 1
    || !Number.isInteger(crf) || crf < 0 || crf > 51
    || !Number.isInteger(samples) || samples < 1 || samples > 64 || !(shutter > 0 && shutter <= 1)
    || !['performance','balanced','high','ultra','cinema'].includes(quality) || !['frames','video','still'].includes(mode)) {
    throw Error('Invalid output settings');
  }
  let total = 0;
  const cuts = shots.map((shot, i) => {
    timeline(shot, seed + '/' + i);
    const n = Math.round(fps * shot.duration);
    if (!Number.isSafeInteger(n) || !n || !draft && Math.abs(n - fps * shot.duration) > 1e-6) {
      throw Error('Duration must be a whole number of frames');
    }
    const start = total;
    total += n;
    return { shot, start, n, seed: seed + '/' + i };
  });
  const still = mode === 'still' ? Number(args.still ?? 0) : undefined;
  if (still !== undefined && (!Number.isInteger(still) || still < 0 || still >= total)) throw Error('Invalid still index');
  const count = mode === 'still' ? 1 : total;
  if (args.resume !== undefined && args.resume !== 'auto' &&
      (!/^\d+$/.test(args.resume) || Number(args.resume) > count)) throw Error('Invalid resume frame');
  name = args.out ?? name + (draft ? '-draft' : '') + (mode === 'still' ? '-' + still : '');
  if (!/^[\p{L}\p{N}][\p{L}\p{N}._-]*$/u.test(name)) throw Error('Use a plain output name');
  return { name, width, height, fps, mode, count, still, quality, warmup, samples, shutter, crf, cuts };
}

async function render(config, args) {
  const { cuts, width, height, fps, count, still, quality, name, warmup, samples, shutter } = config;
  const mp = width * height / 1e6;
  const seconds = (still === undefined ? cuts.length : 1) * (65 + warmup * (0.05 + mp * 0.02))
    + (still === undefined ? count : still + 1) * (0.10 + mp * (0.08 + 0.03 * samples));
  console.log(`${name}  ${width}×${height}  ${count} frames @ ${fps}  ${quality}, ${samples} samples. Estimate (excluding queue): ${Math.ceil(seconds / 60)} min, ${(mp * count * 2.5 / 1000).toFixed(2)} GB PNG + video.`);
  if (args.estimate) return;
  const out = openOutput(config, args.resume);
  const meta = { cuts: [], from: out.from };
  if (out.from < count) await inStudio(config, async ({ prepare, tick }) => {
    for (const cut of cuts) {
      const first = still ?? out.from;
      if (first >= cut.start + cut.n || still !== undefined && first < cut.start) continue;
      const info = await prepare({ shot: cut.shot, fps, warmup, samples, shutter, seed: cut.seed });
      meta.cuts.push({ start: cut.start, ...info });
      // Pictures are packed beside the drawing of the next ones, and put down in their order
      const packing = [];
      const settle = async (most) => {
        while (packing.length > most) {
          const { frame, data, png } = packing.shift();
          out.put(still === undefined ? frame : 0, await png, data);
          if (still === undefined && !(frame % fps)) console.log(`${frame + 1}/${count}  ${data.ms.toFixed(0)} ms  ${data.waits} stream passes`);
        }
      };
      // Reconstruct ALL state (including feedback textures, simulation and
      // dither phases) from the last cut. Only read back the seam and new frames.
      for (let i = 0; i < cut.n; i++) {
        const frame = i + cut.start;
        const seam = still === undefined && frame === first - 1;
        const { data, png } = await tick(i, frame >= first || seam);
        if (seam) {
          meta.seam = match(await png, out.previous(frame));
          console.log('Resume overlap', meta.seam);
          if (meta.seam.mae > 1 || meta.seam.rms > 4) throw Error('Resume seam mismatch. Restart from the cut.');
        }
        if (frame < first) continue;
        packing.push({ frame, data, png });
        await settle(4);
        if (still !== undefined) break;
      }
      await settle(0);
    }
  });
  out.finish(meta);
}

export async function main(argv) {
  const str = { type: 'string' }, flag = { type: 'boolean' };
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    draft: flag, estimate: flag, frames: flag, still: str, out: str, resume: str, quality: str, samples: str, help: flag,
  } });
  if (values.help || !positionals.length) {
    console.log('node tools/cinema.js <script.json>... [--draft] [--still N | --frames] [--resume auto|N] [--out NAME] [--quality TIER] [--samples N] [--estimate]');
    if (!values.help) process.exitCode = 2;
    return;
  }
  if (values.out && positionals.length > 1 || values.still !== undefined && values.frames) throw Error('Conflicting output flags');
  const configs = positionals.map(path => job(JSON.parse(readFileSync(path, 'utf8')), basename(path, extname(path)), values));
  for (const config of configs) await render(config, values);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
}
