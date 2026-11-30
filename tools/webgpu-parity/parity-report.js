// Node-only report & PNG writer for WebGPU parity comparisons.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { PNG } from 'pngjs';

function toneDisplay(v, exposure = 1) {
  if (!Number.isFinite(v)) return 255;
  const x = Math.max(0, v * exposure);
  // Gentle Reinhard display for HDR outputs so values > 1 remain inspectable.
  const m = x > 1 ? x / (1 + x) : x;
  return Math.max(0, Math.min(255, Math.round(m * 255)));
}

export async function writeFloatRgbaPng(filePath, data, width, height, { flipY = true, exposure = 1 } = {}) {
  await mkdir(dirname(filePath), { recursive: true });
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    const sy = flipY ? height - 1 - y : y;
    for (let x = 0; x < width; x++) {
      const si = (sy * width + x) * 4;
      const di = (y * width + x) * 4;
      png.data[di + 0] = toneDisplay(data[si + 0], exposure);
      png.data[di + 1] = toneDisplay(data[si + 1], exposure);
      png.data[di + 2] = toneDisplay(data[si + 2], exposure);
      png.data[di + 3] = 255;
    }
  }
  await writeFile(filePath, PNG.sync.write(png));
}

export async function writeDiffHeatmapPng(filePath, refData, gpuData, width, height, { flipY = true, scale = 1000, channels = 3 } = {}) {
  await mkdir(dirname(filePath), { recursive: true });
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    const sy = flipY ? height - 1 - y : y;
    for (let x = 0; x < width; x++) {
      const si = (sy * width + x) * 4;
      const di = (y * width + x) * 4;
      let err = 0;
      let bad = false;
      for (let c = 0; c < channels; c++) {
        const a = refData[si + c];
        const b = gpuData[si + c];
        if (!Number.isFinite(a) || !Number.isFinite(b)) {
          bad = true;
          break;
        }
        err = Math.max(err, Math.abs(a - b));
      }
      if (bad) {
        // Bright cyan flags any NaN / Inf immediately
        png.data[di + 0] = 0;
        png.data[di + 1] = 255;
        png.data[di + 2] = 255;
        png.data[di + 3] = 255;
      } else {
        const g = Math.max(0, Math.min(255, Math.round(err * scale * 255)));
        png.data[di + 0] = g;
        png.data[di + 1] = Math.round(g * 0.35);
        png.data[di + 2] = 0;
        png.data[di + 3] = 255;
      }
    }
  }
  await writeFile(filePath, PNG.sync.write(png));
}

export function formatStatsRow(scene, stats) {
  return stats.map((s) => ({
    scene,
    ch: s.name,
    maxAbs: Number(s.maxAbs.toExponential(3)),
    meanAbs: Number(s.meanAbs.toExponential(3)),
    range: Number(s.valueRange.toFixed(3)),
    pct1e3: Number(s.pctOver1e3.toFixed(4)),
    pct1e2: Number(s.pctOver1e2.toFixed(4)),
    nan: s.nonFinite,
    maxAt: s.maxAt,
    pass: s.pass ? 'PASS' : 'FAIL',
  }));
}
