// The ship's side elevation for the landing readout, as a line drawing taken
// from her own model: silhouette, creases and steps in depth, wheels down.
//   node tools/ship-lineart.mjs [--out file.webp]
// Run it again after the ship is rebuilt. Bow to the right, 24 px per metre;
// src/hud-captions.js holds the frame of the picture (SHIP).
import { writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { startServer } from './server.js';
import { resolveSystemChromePath } from './browser.js';

const flag = process.argv.indexOf('--out');
const out = flag > 0 ? process.argv[flag + 1] : 'assets/ui/ship-side.webp';
const { server, port } = await startServer(0);
const browser = await chromium.launch({ executablePath: resolveSystemChromePath(), headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage();
  page.on('pageerror', e => { console.error(String(e)); process.exitCode = 1; });
  await page.route('**/blank.html', r => r.fulfill({ contentType: 'text/html',
    body: '<script type="importmap">{"imports":{"three":"/vendor/three.module.js","three/addons/":"/node_modules/three/examples/jsm/"}}</script>' }));
  await page.goto(`http://127.0.0.1:${port}/blank.html`);
  const { url, frame } = await page.evaluate(async () => {
    const T = await import('three');
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
    const { MeshoptDecoder } = await import('three/addons/libs/meshopt_decoder.module.js');
    const { scene: ship } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync('/assets/halcyon/halcyon.glb');
    ship.updateMatrixWorld(true);
    // Drawn four times as large as it is kept.
    const px = 96, z0 = -21, z1 = 19.4, y0 = -2.35, y1 = 6.3;
    const W = Math.round((z1 - z0) * px), H = Math.round((y1 - y0) * px);
    const pack = new T.ShaderMaterial({ side: T.DoubleSide,
      vertexShader: 'varying vec3 n; varying float d; void main(){ vec4 p = modelMatrix*vec4(position,1.); n = mat3(modelMatrix)*normal; d = p.x; gl_Position = projectionMatrix*viewMatrix*p; }',
      fragmentShader: 'varying vec3 n; varying float d; void main(){ vec3 m = normalize(n); gl_FragColor = vec4(m.y*.5+.5, m.z*.5+.5, clamp((d+11.)/22.,0.,1.), 1.); }' });
    const scene = new T.Scene();
    ship.traverse(o => {
      if (!o.isMesh) return;
      let keep = false;
      for (let n = o; n; n = n.parent) keep ||= /^(exterior$|wing-|gear-(nose|main))/.test(n.name) && !/door/.test(n.name);
      if (!keep) return;
      const mesh = new T.Mesh(o.geometry, pack);
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(o.matrixWorld);
      scene.add(mesh);
    });
    const camera = new T.OrthographicCamera(-W / 2 / px, W / 2 / px, H / 2 / px, -H / 2 / px, .1, 400);
    const cz = (z0 + z1) / 2, cy = (y0 + y1) / 2;
    camera.position.set(200, cy, cz);
    camera.lookAt(0, cy, cz);
    const renderer = new T.WebGLRenderer({ preserveDrawingBuffer: true, alpha: true });
    renderer.setClearColor(0, 0);
    renderer.outputColorSpace = T.LinearSRGBColorSpace;
    renderer.setSize(W, H, false);
    renderer.render(scene, camera);

    const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
    const read = canvas(W, H).getContext('2d', { willReadFrequently: true });
    read.drawImage(renderer.domElement, 0, 0);
    const s = read.getImageData(0, 0, W, H).data, at = (i, j) => (j * W + i) * 4;
    const n = W * H, body = new Float32Array(n), rim = new Float32Array(n), seam = new Float32Array(n), light = new Float32Array(n);
    let ground = 0;
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const p = at(i, j), k = p / 4, inside = s[p + 3] > 127;
      if (inside) { body[k] = 1; light[k] = Math.max(0, s[p] / 127 - 1); ground = j; }
      for (const [a, b] of [[i + 1, j], [i, j + 1]]) {
        if (a >= W || b >= H) continue;
        const q = at(a, b);
        if (inside !== s[q + 3] > 127) { rim[k] = 1; continue; }
        if (!inside) continue;
        const crease = Math.hypot(s[p] - s[q], s[p + 1] - s[q + 1]) / 127, step = Math.abs(s[p + 2] - s[q + 2]) / 255 * 22;
        seam[k] = Math.max(seam[k], step > .5 ? 1 : crease > .42 ? .55 : 0);
      }
    }
    // Lines are widened here, where there is room, then the whole is shrunk.
    const widen = (src, r) => {
      const out = new Float32Array(n);
      for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
        const v = src[j * W + i];
        if (!v) continue;
        for (let b = Math.max(0, j - r); b <= Math.min(H - 1, j + r); b++)
          for (let a = Math.max(0, i - r); a <= Math.min(W - 1, i + r); a++)
            if ((a - i) ** 2 + (b - j) ** 2 <= r * r + 1) out[b * W + a] = Math.max(out[b * W + a], v);
      }
      return out;
    };
    const full = canvas(W, H).getContext('2d');
    for (const [[r, g, b], mask, share] of [[[5, 13, 18], body, .72], [[196, 220, 226], light, .46],
      [[214, 232, 236], widen(seam, 4), .5], [[246, 242, 230], widen(rim, 9), 1]]) {
      const layer = canvas(W, H).getContext('2d'), data = layer.createImageData(W, H);
      for (let k = 0; k < n; k++) data.data.set([r, g, b, 255 * share * mask[k]], k * 4);
      layer.putImageData(data, 0, 0);
      full.drawImage(layer.canvas, 0, 0);
    }
    let from = full.canvas;
    for (let w = W, h = H; w > W / 4 + 1;) {
      const half = canvas(w /= 2, h = Math.round(h / 2)).getContext('2d');
      half.imageSmoothingQuality = 'high';
      half.drawImage(from, 0, 0, half.canvas.width, half.canvas.height);
      from = half.canvas;
    }
    return { url: from.toDataURL('image/webp', .92), frame: { w: from.width, h: from.height, px: from.width / (z1 - z0), stern: z1, ground: (ground + 1) / H * from.height } };
  });
  await writeFile(out, Buffer.from(url.split(',')[1], 'base64'));
  console.log(out, JSON.stringify(frame));
} finally {
  await browser.close();
  server.close();
}
