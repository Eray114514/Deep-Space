// Tiny static file server (no dependencies). `npm run dev` → http://127.0.0.1:8000

import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DEV_BOOTSTRAP = '<script>window.__NMS_DEV_SERVER__=true;</script>';
const DEV_PLAYTEST_BOOTSTRAP = '<script>window.__NMS_DEV_SERVER__=true;window.__NMS_DEV_INFINITE_PULSE__=true;</script>';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.woff2': 'font/woff2',
};

export function startServer(port = 0, { infinitePulse = false, archivedRoutes = false, cacheAssets = false, desk = null } = {}) {
  const bootstrap = infinitePulse ? DEV_PLAYTEST_BOOTSTRAP : DEV_BOOTSTRAP;
  let geometryBake;
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      try {
        let p = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
        // The cloud save, over a database in memory. Codes are printed here instead of being sent.
        if (p.startsWith('/api/')) {
          const { localDesk, serveAccount } = await import('../server/local.js');
          desk ??= localDesk({ told: ({ subject }) => console.log('mail:', subject) });
          await serveAccount(desk, req, res);
          return;
        }
        if (p === '/') p = '/index.html';
        const file = normalize(join(ROOT, p));
        if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
        // Never attach pages from an older local Blender export.
        if (p === '/src/geometry-catalog.js') {
          const catalog = join(ROOT, 'assets/virtual-geometry/catalog.js');
          try {
            const baked = (await stat(catalog)).mtimeMs;
            const inputs = await Promise.all(['assets/halcyon/halcyon.glb', 'assets/station/a01.glb',
              'tools/bake-virtual-geometry.js', 'tools/pack-geometry.js','src/ship-collision.js'].map(name => stat(join(ROOT, name))));
            if (inputs.every(input => input.mtimeMs <= baked)) {
              res.writeHead(200, { 'content-type': MIME['.js'] });
              res.end(await readFile(catalog));
              return;
            }
          } catch (error) { if (error.code !== 'ENOENT') throw error; }
        }
        // On a fresh checkout the optional hull indices don't exist yet.
        // Bake only the fixed asset catalogue and share the job across requests.
        if (/^\/assets\/virtual-geometry\/[a-f0-9]{8}-[a-f0-9]{48}\.bin$/.test(p)) {
          try {
            const data = await readFile(file);
            res.writeHead(200, { 'content-type': 'application/octet-stream' });
            res.end(data);
            return;
          } catch (error) {
            if (error.code !== 'ENOENT') throw error;
            geometryBake ??= import('./bake-virtual-geometry.js')
              .then(({ bakeModels }) => bakeModels(new URL('../assets/virtual-geometry/', import.meta.url)));
            await geometryBake;
          }
        }
        // Preserve the portal regression fixtures without shipping an unlock.
        let data = archivedRoutes && p === '/src/portal/navigation.js'
          ? Buffer.from('export const manualCrossing = true;')
          : await readFile(file);
        // The runtime uses this explicit marker instead of guessing from the
        // hostname, so a production build served on a LAN never grows dev UI.
        // Interactive `npm run dev` sessions (`startDevServer`) also enable
        // infinite pulse fuel for local playtesting while test callers of
        // `startServer` keep the normal fuel economy unless opted in.
        if (extname(file).toLowerCase() === '.html') {
          data = Buffer.from(data.toString('utf8').replace('</head>', `  ${bootstrap}\n</head>`));
        }
        const contentType = MIME[extname(file).toLowerCase()] || 'application/octet-stream';
        const rangeHeader = req.headers.range;
        if (rangeHeader && data.length > 0) {
          const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
          if (match) {
            const total = data.length;
            let start = match[1] ? Number(match[1]) : 0;
            let end = match[2] ? Number(match[2]) : total - 1;
            if (!match[1] && match[2]) {
              start = Math.max(0, total - Number(match[2]));
              end = total - 1;
            }
            end = Math.min(end, total - 1);
            if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start > end || start >= total) {
              res.writeHead(416, { 'content-range': `bytes */${total}` });
              res.end();
              return;
            }
            const chunk = data.subarray(start, end + 1);
            res.writeHead(206, {
              'content-type': contentType,
              'content-range': `bytes ${start}-${end}/${total}`,
              'content-length': chunk.length,
              'accept-ranges': 'bytes',
              'cache-control': 'no-store',
            });
            res.end(chunk);
            return;
          }
        }
        res.writeHead(200, {
          'content-type': contentType,
          'content-length': data.length,
          'accept-ranges': 'bytes',
          'cache-control': cacheAssets && p.startsWith('/assets/') ? 'private, max-age=600' : 'no-store',
        });
        res.end(data);
      } catch (error) {
        // A public checkout has no local Megascans. Only the optional
        // catalogues can be absent; missing files they advertise are errors.
        const manifest = /^\/assets\/fab\/(scan|bark|plant|rock)\/manifest\.json$/.exec(req.url.split('?')[0]);
        if (error.code === 'ENOENT' && manifest) {
          res.writeHead(200, { 'content-type': MIME['.json'], 'cache-control': 'no-store' });
          res.end(manifest[1] === 'scan' ? '{"layers":{}}' : '{}');
          return;
        }
        res.writeHead(404); res.end('not found');
      }
    });
    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

// The dev server is often left running in another terminal while a second
// session is opened. Keep that harmless: only the CLI/dev path walks upward
// to a free port; tests that request port 0 and callers that need an exact
// port can continue using startServer directly.
export async function startDevServer(preferredPort = 8000, maxFallbacks = 10, { infinitePulse = true } = {}) {
  const firstPort = Number.isInteger(preferredPort) && preferredPort > 0
    ? preferredPort
    : 8000;
  let lastError = null;
  for (let offset = 0; offset <= maxFallbacks; offset++) {
    const candidate = firstPort + offset;
    if (candidate > 65535) break;
    try {
      const result = await startServer(candidate, { infinitePulse });
      return { ...result, preferredPort: firstPort, usedFallback: offset > 0 };
    } catch (error) {
      lastError = error;
      if (error?.code !== 'EADDRINUSE') throw error;
    }
  }
  throw lastError || new Error(`No free development port near ${firstPort}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 8000);
  startDevServer(port).then(({ port: p, preferredPort, usedFallback }) => {
    if (usedFallback) {
      console.warn(`Port ${preferredPort} is already in use; using ${p} instead.`);
    }
    console.log(`深空 → http://127.0.0.1:${p}`);
    console.log('本地试玩模式：脉冲能量无限（地址后加 ?infinitePulse=0 可恢复燃料消耗）');
  }).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
