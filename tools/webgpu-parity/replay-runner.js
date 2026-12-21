// Node runner for WebGPU parity replay + PNG heatmap generation.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server.js';
import { launchWebGPUHardwareBrowser } from '../browser.js';
import { startUploadServer, CAPTURES_ROOT } from './capture.js';
import { allChannelsPass } from './parity-common.js';
import { writeFloatRgbaPng, writeDiffHeatmapPng, formatStatsRow } from './parity-report.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
export const REPORTS_ROOT = resolve(ROOT, 'test-results/webgpu-parity/reports');

export async function replayPass({
  passName,
  scenes,
  capturesRoot = CAPTURES_ROOT,
  reportsRoot = REPORTS_ROOT,
  diffScale = 1000,
  exposure = 1,
  extraHandlerScript = null,
} = {}) {
  const { server: staticServer, port: staticPort } = await startServer(0);
  const reportDir = join(reportsRoot, passName);
  await mkdir(reportDir, { recursive: true });
  const { server: uploadServer, port: uploadPort } = await startUploadServer(reportDir);
  const uploadBaseUrl = `http://127.0.0.1:${uploadPort}`;
  const captureBaseUrl = `http://127.0.0.1:${staticPort}/test-results/webgpu-parity/captures`;

  const browser = await launchWebGPUHardwareBrowser();
  if (!browser) {
    uploadServer.close();
    staticServer.close();
    throw new Error('No system Chrome available for WebGPU replay');
  }

  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
    const pageErrors = [];
    page.on('pageerror', (e) => {
      pageErrors.push(String(e));
      console.error('[replay pageerror]', String(e));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.error('[replay console.error]', m.text());
    });

    // The WebGL captures only contain the classic marcher's 2D weather
    // textures. ThermalVolume has a separate field and array bindings.
    const query = passName === 'lite-cloud' ? '?cloudModel=classic' : '';
    await page.goto(`http://127.0.0.1:${staticPort}/tools/webgpu-parity/replay.html${query}`);
    await page.waitForFunction('window.__PARITY_REPLAY_READY__ === true', null, { timeout: 30000 });
    if (extraHandlerScript) {
      await page.addScriptTag({ type: 'module', url: `http://127.0.0.1:${staticPort}/${extraHandlerScript}` });
      await page.waitForFunction(`window.__PARITY_HANDLER_${passName.replace(/[^a-zA-Z0-9]/g, '_')}__ === true`, null, { timeout: 30000 });
    }

    const sceneReports = [];
    const tableRows = [];
    let allPassed = true;

    for (const scene of scenes) {
      const relManifestPath = `${passName}/${scene}/manifest.json`;
      const res = await page.evaluate(
        (opts) => window.__PARITY_REPLAY__.runCapture(opts),
        {
          captureBaseUrl,
          relManifestPath,
          uploadBaseUrl,
          gpuOutPrefix: scene,
        },
      );

      if (res.gpuErrors.length > 0) {
        allPassed = false;
        console.error(`[replay:${passName}/${scene}] WebGPU errors:`, res.gpuErrors);
      }

      for (const [outName, outInfo] of Object.entries(res.outputs)) {
        const refBuf = await readFile(join(capturesRoot, outInfo.refFile));
        const gpuBuf = await readFile(join(reportDir, outInfo.gpuFile));
        const refFloat = new Float32Array(refBuf.buffer, refBuf.byteOffset, refBuf.byteLength / 4);
        const gpuFloat = new Float32Array(gpuBuf.buffer, gpuBuf.byteOffset, gpuBuf.byteLength / 4);

        const pngPrefix = join(reportDir, `${scene}-${outName}`);
        await writeFloatRgbaPng(`${pngPrefix}-ref.png`, refFloat, outInfo.width, outInfo.height, { flipY: true, exposure });
        await writeFloatRgbaPng(`${pngPrefix}-gpu.png`, gpuFloat, outInfo.width, outInfo.height, { flipY: true, exposure });
        await writeDiffHeatmapPng(`${pngPrefix}-diff-x${diffScale}.png`, refFloat, gpuFloat, outInfo.width, outInfo.height, {
          flipY: true,
          scale: diffScale,
          channels: Math.min(3, outInfo.stats.length),
        });

        if (!allChannelsPass(outInfo.stats)) allPassed = false;
        tableRows.push(...formatStatsRow(`${scene}:${outName}`, outInfo.stats));
      }

      sceneReports.push(res);
    }

    console.log(`\n=== WebGPU Parity Report: ${passName} ===`);
    console.table(tableRows);

    const summary = {
      pass: passName,
      allPassed: allPassed && pageErrors.length === 0,
      pageErrors,
      scenes: sceneReports,
    };
    await writeFile(join(reportDir, 'summary.json'), JSON.stringify(summary, null, 2));
    return summary;
  } finally {
    await browser.close();
    uploadServer.close();
    staticServer.close();
  }
}
