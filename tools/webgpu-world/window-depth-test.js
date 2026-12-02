// Compare a sloping unlogged ShaderMaterial with logarithmic depth occluders.
import assert from 'node:assert/strict';
import { startServer } from '../server.js';
import { launchWebGPUHardwareBrowser } from '../browser.js';

async function capture(gpu) {
  const T = await import(gpu ? 'three/webgpu' : 'three');
  const renderer = gpu ? new T.WebGPURenderer({ reversedDepthBuffer: true })
    : new T.WebGLRenderer({ logarithmicDepthBuffer: true });
  if (gpu) await renderer.init();
  const world = gpu && new (await import('/src/webgpu/world/wgsl-mesh.js')).WgslWorldRenderer(renderer);
  const { webglWindowFragmentWGSL } = await import('/src/webgpu/world/webgl-window-depth.js');
  const width = 128, height = 96;
  const Target = gpu ? T.RenderTarget : T.WebGLRenderTarget;
  const target = new Target(width, height, { type: T.UnsignedByteType,
    depthTexture: new T.DepthTexture(width, height, T.FloatType) });
  renderer.setRenderTarget(target);
  const snapshots = [];
  for (const ortho of [false, true]) {
    const aspect = width / height;
    const camera = ortho ? new T.OrthographicCamera(-aspect, aspect, 1, -1, 1, 100)
      : new T.PerspectiveCamera(90, aspect, 1, 100);
    const scene = new T.Scene();
    const add = (points, color, log, order) => {
      const positions = points.flatMap(([x,y,w]) => [x * aspect * (ortho ? 1 : w), y * (ortho ? 1 : w), -w]);
      const geom = new T.BufferGeometry();
      geom.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
      geom.setIndex([0,1,2,2,1,3]);
      const logs = (part, section) => log ? '#include <logdepthbuf_' + part + section + '>' : '';
      const rgb = color.join(', ');
      const material = new T.ShaderMaterial({
        vertexShader: '#include <common>\n' + logs('pars_', 'vertex') + '\nvoid main(){\n gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);\n' + logs('', 'vertex') + '\n}',
        fragmentShader: logs('pars_', 'fragment') + '\nvoid main(){\n' + logs('', 'fragment') + '\n gl_FragColor=vec4(' + rgb + ',1.0);\n}',
      });
      material.userData.wgslWorld = {
        code: `struct VOut { @builtin(position) position: vec4f }
          @vertex fn vs(@location(0) pos: vec3f) -> VOut { return VOut(frame.projectionMatrix * object.modelViewMatrix * vec4f(pos,1)); }
          fn fragmentColor(in: VOut) -> vec4f { return vec4f(${rgb},1); }
          ${log ? '@fragment fn fs(in: VOut) -> @location(0) vec4f { return fragmentColor(in); }' : webglWindowFragmentWGSL()}`,
      };
      const mesh = new T.Mesh(geom,material);
      mesh.renderOrder = order;
      scene.add(mesh);
    };
    const quad = (l,r,b,t,wl,wr) => [[l,b,wl],[r,b,wr],[l,t,wl],[r,t,wr]];
    add(quad(-1,1,-1,1,32,32), [0,1,0], true, 0);
    add(quad(-0.88,0.88,-0.83,0.83,2,12), [1,0,0], false, 1);
    add(quad(-0.78,0.78,-0.3,0.3,20,20), [0,0,1], true, 2);
    scene.updateMatrixWorld(true);
    renderer.clear();
    if (gpu) {
      renderer._updateCamera(camera);
      world.beginFrame(scene,camera);
      world.draw(scene,camera,target,'opaque');
    } else renderer.render(scene,camera);
    let data;
    if (gpu) data = await renderer.readRenderTargetPixelsAsync(target,0,0,width,height);
    else {
      data = new Uint8Array(width*height*4);
      renderer.readRenderTargetPixels(target,0,0,width,height,data);
    }
    // Both scene and coverage are symmetric about the horizontal center.
    const labels = Array.from({length:width*height}, (_,i) => data[i*4] ? 1 : data[i*4+1] ? 2 : data[i*4+2] ? 3 : 0);
    snapshots.push(labels);
    scene.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); });
  }
  target.dispose();
  renderer.dispose();
  return snapshots;
}

const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
try {
  const page = await browser.newPage();
  page.on('console', m => { if (m.type() === 'error') console.error(m.text()); });
  await page.route('**/depth-test.html', route => route.fulfill({ contentType: 'text/html',
    body: '<script type="importmap">{"imports":{"three":"/vendor/three.module.js","three/webgpu":"/vendor/three.webgpu.js"}}</script>' }));
  await page.goto(`http://127.0.0.1:${port}/depth-test.html`);
  const gl = await page.evaluate(capture, false), gpu = await page.evaluate(capture, true);
  for (let i=0;i<gl.length;i++) {
    const counts = [0,0,0,0];
    let mismatches = 0;
    for (let p=0;p<gl[i].length;p++) { counts[gl[i][p]]++; if (gl[i][p] !== gpu[i][p]) mismatches++; }
    console.log(i ? 'orthographic' : 'perspective', { counts, mismatches });
    assert.ok(counts[1] > 100 && counts[2] > 100);
    if (!i) assert.ok(counts[3] > 100);
    assert.equal(mismatches, 0);
  }
} finally { await browser.close(); server.close(); }
