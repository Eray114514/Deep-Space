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

// Keep 4K PNGs binary throughout. This loopback endpoint accepts bounded frames, each
// once and only those that were asked of this page. The sender supplies no filenames.
async function receiver(origin, limit) {
  const awaited = new Map();
  const server = createServer(async (req, res) => {
    const take = awaited.get(req.url);
    if (req.headers.origin !== origin || !take ||
        req.method !== 'POST' || !(Number(req.headers['content-length']) <= limit)) {
      res.writeHead(403).end();
      return;
    }
    awaited.delete(req.url);
    try {
      const parts = [];
      for await (const part of req) parts.push(part);
      res.writeHead(204, { 'Access-Control-Allow-Origin': origin }).end();
      take.resolve(Buffer.concat(parts));
    } catch (e) { res.destroy(); take.reject(e); }
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  return {
    url: 'http://127.0.0.1:' + server.address().port + '/',
    // The frame of this name, when it has come
    expect(name) {
      const frame = new Promise((resolve, reject) => awaited.set('/' + name, { resolve, reject }));
      frame.catch(() => {});
      return frame;
    },
    drop(error) {
      for (const take of awaited.values()) take.reject(error);
      awaited.clear();
    },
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
      const d = window.__NMS_CAPTURE__ = { profile, busy: 0 };
      // Programs and files that are on their way: what they are for is missing from the picture until then.
      const count = (owner, name) => {
        const run = owner[name];
        owner[name] = function (...args) {
          d.busy++;
          return run.apply(this, args).finally(() => { d.busy--; });
        };
      };
      count(GPUDevice.prototype, 'createRenderPipelineAsync');
      count(GPUDevice.prototype, 'createComputePipelineAsync');
      count(window, 'fetch');
    }, { ...captureSettings(quality), key: GRAPHICS_SETTINGS_KEY });
    const check = () => { if (failure) throw failure; };
    let open, roll = 0;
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
        // To pack a 4K picture takes longer than to draw one. It is done beside the drawing, by
        // as many hands as keep up with it. `wrong` is told as soon as one of them fails.
        const lab = d.lab ??= { hands: [], out: 0, next: 0, done: null, wrong: null };
        lab.trouble ??= new Promise(resolve => { lab.fail = (why) => { lab.wrong ??= why; resolve(why); }; });
        d.copy = async (canvas, index) => {
          // (taken at once: a canvas shows what was drawn to it no longer than this task lasts)
          const picture = await createImageBitmap(canvas), k = lab.next++ % 3;
          while (lab.out >= 4) await new Promise(resolve => { lab.done = resolve; });
          if (lab.wrong) throw Error(lab.wrong);
          const hand = lab.hands[k] ??= Object.assign(new Worker('/tools/cinema/packer.js', { type: 'module' }), {
            onmessage: ({ data }) => { lab.out--; if (data) lab.fail(data); lab.done?.(); },
            onerror: () => { lab.out--; lab.fail('PNG worker failed'); lab.done?.(); },
          });
          lab.out++;
          hand.postMessage({ picture, to: opts.sink + opts.roll + '-' + index }, [picture]);
        };
        return begin(opts);
      }, { ...options, sink: sink.url, roll: ++roll }), 1800, 'pre-roll');
      check();
      page.evaluate(() => window.__NMS_CAPTURE__.lab.trouble).then(why => sink?.drop(Error(why)), () => {});
      open = star;
      console.log(info);
      return info;
    };
    const tick = async (frame, save) => {
      // (the picture comes a little after the frame it is of: await it, but not before the next is begun)
      const png = save ? bounded(sink.expect(roll + '-' + frame), 240, 'packing frame ' + frame) : null;
      png?.catch(() => {});
      try {
        const data = await bounded(page.evaluate(([i, save]) => window.__NMS_CAPTURE__.tick(i, save),
          [frame, save]), 240, 'frame ' + frame);
        check();
        return { data, png };
      } catch (e) { sink.drop(e); throw e; }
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
