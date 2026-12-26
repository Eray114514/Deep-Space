// The plain light shapes of the walking HUD, taken from the game's own models:
// the six guns (muzzle to the left, one scale), the ship and the rover.
//   node tools/hud-shapes.mjs [outDir]
// Run it again after one of them is rebuilt. Sizes are in src/walk-hud.js.
import { writeFile, mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { startServer } from './server.js';
import { resolveSystemChromePath } from './browser.js';

const out = process.argv[2] || 'assets/ui/shapes';
await mkdir(out, { recursive: true });
const { server, port } = await startServer(0);
const browser = await chromium.launch({ executablePath: resolveSystemChromePath(), headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage();
  page.on('pageerror', e => { console.error(String(e.stack || e)); process.exitCode = 1; });
  await page.route('**/blank.html', async r => {
    const index = await (await fetch(`http://127.0.0.1:${port}/index.html`)).text();
    r.fulfill({ contentType: 'text/html', body: '<base href="/">' + index.match(/<script type="importmap"[\s\S]*?<\/script>/)[0] });
  });
  await page.goto(`http://127.0.0.1:${port}/blank.html`);
  const shapes = await page.evaluate(async () => {
    const T = await import('three');
    const { SurfaceWeapons, SURFACE_WEAPONS } = await import('/src/surface-weapons.js');
    const { loadKit, Argali } = await import('/src/rover/model.js');
    const renderer = new T.WebGLRenderer({ preserveDrawingBuffer: true, alpha: true });
    renderer.setClearColor(0, 0);
    renderer.outputColorSpace = T.LinearSRGBColorSpace;
    const solid = new T.MeshBasicMaterial({ color: 0xffffff, side: T.DoubleSide, toneMapped: false });
    const glass = new T.MeshBasicMaterial({ color: 0x0000ff, side: T.DoubleSide, toneMapped: false });
    const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });

    // From the side: `from` is the axis the eye sits on, `keep` 1 solid, .4 glass, 0 left out.
    // Drawn six times as large as it is kept.
    function draw(root, from, px, keep) {
      root.updateMatrixWorld(true);
      const scene = new T.Scene(), box = new T.Box3(), inverse = root.matrixWorld.clone().invert();
      root.traverse(o => {
        const how = o.isMesh ? keep(o) : 0;
        if (!how) return;
        for (let n = o; n && n !== root; n = n.parent) if (!n.visible) return;
        const mesh = new T.Mesh(o.geometry, how === 1 ? solid : glass);
        mesh.matrixAutoUpdate = false;
        mesh.matrix.multiplyMatrices(inverse, o.matrixWorld);
        scene.add(mesh);
        const at = new T.Vector3(), { position } = o.geometry.attributes;
        for (let i = 0; i < position.count; i++) box.expandByPoint(at.fromBufferAttribute(position, i).applyMatrix4(mesh.matrix));
      });
      scene.updateMatrixWorld(true);
      const L = box.max.z - box.min.z + 2 / px, H = box.max.y - box.min.y + 2 / px, w = Math.ceil(L * px), h = Math.ceil(H * px);
      const camera = new T.OrthographicCamera(-w / 2 / px, w / 2 / px, h / 2 / px, -h / 2 / px, .01, 200);
      camera.position.set(from * 100, (box.max.y + box.min.y) / 2, (box.max.z + box.min.z) / 2);
      camera.lookAt(0, camera.position.y, camera.position.z);
      renderer.setSize(w * 6, h * 6, false);
      renderer.render(scene, camera);
      const big = canvas(w * 6, h * 6).getContext('2d', { willReadFrequently: true });
      big.drawImage(renderer.domElement, 0, 0);
      const s = big.getImageData(0, 0, w * 6, h * 6).data, small = canvas(w, h).getContext('2d'), image = small.createImageData(w, h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        let a = 0;
        for (let j = 0; j < 6; j++) for (let i = 0; i < 6; i++) { const k = ((y * 6 + j) * w * 6 + x * 6 + i) * 4; if (s[k + 3] > 127) a += s[k] > 127 ? 1 : .34; }
        image.data.set([255, 255, 255, a / 36 * 255], (y * w + x) * 4);
      }
      small.putImageData(image, 0, 0);
      return { url: small.canvas.toDataURL('image/webp', .92), w, h };
    }

    const all = {}, scene = new T.Scene(), eye = new T.PerspectiveCamera();
    scene.add(eye);
    const guns = new SurfaceWeapons(scene, eye, document.body, { canUse: () => true, renderer });
    const named = (o, words) => { for (let n = o; n; n = n.parent) if (words.test(n.name) || words.test(n.material?.name || '')) return true; return false; };
    SURFACE_WEAPONS.forEach((def, i) => {
      const { group } = guns.ensureModel(i);
      group.visible = true;
      all['gun-' + (i + 1)] = draw(group, -1, 480, o => (o.material?.transparent || named(o, /glove|sleeve|fabric|suit|arm|hand/) ? 0 : 1));
    });
    const car = new Argali(await loadKit('argali'), new T.Texture());
    all.rover = draw(car.root, 1, 44, o => (/fine|screen|marks/.test(o.name) || named(o, /\.far/) ? 0 : /glass/.test(o.name) || /glass/.test(o.material?.name || '') ? .4 : 1));
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
    const { MeshoptDecoder } = await import('three/addons/libs/meshopt_decoder.module.js');
    const { scene: ship } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync('/assets/halcyon/halcyon.glb');
    const outside = o => { for (let n = o; n; n = n.parent) if (/^(exterior$|wing-|gear-(nose|main))/.test(n.name)) return !/door/.test(n.name); return false; };
    all.ship = draw(ship, 1, 9, o => (outside(o) ? 1 : 0));
    return all;
  });
  for (const [name, { url, w, h }] of Object.entries(shapes)) {
    await writeFile(`${out}/${name}.webp`, Buffer.from(url.split(',')[1], 'base64'));
    console.log(name, w, h);
  }
} finally {
  await browser.close();
  server.close();
}
