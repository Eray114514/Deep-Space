import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { launchWebGPUHardwareBrowser } from '../browser.js';
import { startServer } from '../server.js';
import { GRAPHICS_SETTINGS_KEY } from '../../src/graphics-settings.js';
import { captureSettings } from './quality.js';

async function bounded(work, seconds, stage) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Error('Timed out during ' + stage)), seconds * 1000);
  });
  try { return await Promise.race([work, deadline]); }
  finally { clearTimeout(timer); }
}

// Keep 4K PNGs binary throughout. This loopback endpoint accepts one
// bounded frame requested by this page. The sender supplies no filenames.
async function receiver(origin, limit) {
  let awaiting = null, frame;
  const server = createServer(async (req, res) => {
    if (req.headers.origin !== origin || awaiting === null || req.url !== '/' + awaiting ||
        req.method !== 'POST' || !(Number(req.headers['content-length']) <= limit)) {
      res.writeHead(403).end();
      return;
    }
    awaiting = null;
    try {
      const parts = [];
      for await (const part of req) parts.push(part);
      frame = Buffer.concat(parts);
      res.writeHead(204, { 'Access-Control-Allow-Origin': origin }).end();
    } catch { res.destroy(); }
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  return {
    url: 'http://127.0.0.1:' + server.address().port + '/',
    expect(index) { awaiting = index; frame = null; },
    take() { const data = frame; frame = null; return data; },
    close() { server.close(); server.closeAllConnections(); },
  };
}

// Compiled pipelines and baked trees outlive a run: they take minutes to make. The
// trees are stored by the page's address, so that has to be the same each time.
const PORT = 8971;
process.env.WEBGPU_PROFILE_DIR ||= fileURLToPath(new URL('../../test-results/_profiles/cinema', import.meta.url));
process.env.WEBGPU_PROFILE_KEEP ||= 'IndexedDB';

export async function inStudio({ width, height, quality }, work) {
  const { server, port } = await startServer(PORT, { cacheAssets: true })
    .catch(() => startServer(0, { cacheAssets: true }));
  let browser, sink;
  try {
    const origin = 'http://127.0.0.1:' + port;
    sink = await receiver(origin, width * height * 5 + 4096);
    browser = await launchWebGPUHardwareBrowser({ args: ['--mute-audio'] });
    if (!browser) throw Error('System Chrome not found');
    const page = await browser.newPage({ viewport: { width, height } });
    let failure;
    const fail = msg => { failure ??= new Error(String(msg)); console.error(String(msg).slice(0, 500)); };
    page.on('pageerror', e => fail(e.stack || e));
    page.on('crash', () => fail('Chrome crashed'));
    page.on('console', m => {
      const t = m.text();
      if (t.startsWith('cinema ')) console.log(t);
      if (/validation error|invalid shader|parsing WGSL|compilation failure|error while parsing|GPUDevice lost/i.test(t)) fail(t);
    });
    await page.addInitScript(({ saved, profile, key }) => {
      localStorage.setItem(key, JSON.stringify(saved));
      window.__NMS_CAPTURE__ = { profile };
    }, { ...captureSettings(quality), key: GRAPHICS_SETTINGS_KEY });
    const check = () => { if (failure) throw failure; };
    let open;
    // With keep, a shot in the system the last one was taken in goes on in the same game:
    // quick for finding a film, while a cut made for good starts from a fresh page.
    const prepare = async ({ keep = false, ...options }) => {
      const { star = '' } = options.shot;
      if (!keep || open !== star) {
        open = undefined;
        await page.goto(origin + '/?nohero=1&renderer=webgpu&time=0&fsr=native',
          { waitUntil: 'domcontentloaded', timeout: 180000 });
        await page.waitForFunction(() => window.NMS?.booted && NMS.startupGates().systemBuilt, null, { timeout: 300000 });
        if (star) {
          await page.evaluate(id => NMS.warpToStar(id), star);
          await page.waitForFunction(id => NMS.system().id === id && NMS.stats().state === 'space' && NMS.idle(),
            star, { timeout: 180000 });
        }
      }
      check();
      console.log('Preparing camera');
      const info = await bounded(page.evaluate(async opts => {
        const { begin } = await import('/tools/cinema/director.js');
        const d = window.__NMS_CAPTURE__;
        if (!d?.updateFrame) throw Error('Game build lacks the development capture driver');
        const small = document.createElement('canvas');
        small.width = 64;
        small.height = 36;
        const ctx = small.getContext('2d', { willReadFrequently: true });
        d.copy = async (canvas, index) => {
          ctx.drawImage(canvas, 0, 0, 64, 36);
          const pixels = ctx.getImageData(0, 0, 64, 36).data;
          let hi = 0, lo = 765;
          for (let i = 0; i < pixels.length; i += 4) {
            const l = pixels[i] + pixels[i + 1] + pixels[i + 2];
            hi = Math.max(hi, l);
            lo = Math.min(lo, l);
          }
          if (hi < 9 || hi === lo) throw Error('Black or blank frame');
          const blob = canvas.convertToBlob ? await canvas.convertToBlob({ type: 'image/png' })
            : await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
          if (!blob) throw Error('PNG encoding failed');
          const res = await fetch(opts.sink + index, { method: 'POST', body: blob.slice() });
          if (!res.ok) throw Error('Frame transfer failed');
        };
        return begin(opts);
      }, { ...options, sink: sink.url }), 1800, 'pre-roll');
      check();
      open = star;
      console.log(info);
      return info;
    };
    const tick = async (frame, save) => {
      if (save) sink.expect(frame);
      const data = await bounded(page.evaluate(([i, save]) => window.__NMS_CAPTURE__.tick(i, save),
        [frame, save]), 240, 'frame ' + frame);
      const png = sink.take();
      check();
      if (save && !png) throw Error('Missing frame ' + frame);
      return { data, png };
    };
    await work({ prepare, tick, check, page });
    check();
  } finally {
    sink?.close();
    server.close();
    server.closeAllConnections();
    await browser?.close();
  }
}
