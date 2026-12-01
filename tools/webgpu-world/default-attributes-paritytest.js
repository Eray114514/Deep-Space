import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { startServer } from '../server.js';
import { launchWebGPUHardwareBrowser } from '../browser.js';

async function renderCases() {
  const T = await import('three'), G = await import('three/webgpu');
  const { WgslWorldRenderer } = await import('/src/webgpu/world/wgsl-mesh.js');
  const gl = new T.WebGLRenderer({ antialias: false });
  const gpu = new G.WebGPURenderer({ antialias: false, reversedDepthBuffer: true });
  await gpu.init();
  const width = 64, height = 32;
  const target = new T.WebGLRenderTarget(width, height, { type: T.FloatType });
  const dst = new G.RenderTarget(width, height, {
    type: G.FloatType, depthTexture: new G.DepthTexture(width, height, G.FloatType),
  });
  const scene = new T.Scene();
  const camera = new T.OrthographicCamera(-1, 1, 0.5, -0.5, 0.1, 10);
  camera.position.z = 2;
  camera.updateMatrixWorld();
  const gpuCamera = camera.clone();
  const material = new T.ShaderMaterial({
    vertexColors: true,
    vertexShader: `attribute vec2 uv1;
attribute vec4 custom;
varying vec4 v;
void main(){
  v=vec4(color.r+uv.x, color.g+uv1.y, color.b*custom.x, custom.w);
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}`,
    fragmentShader: 'varying vec4 v; void main(){gl_FragColor=v;}',
  });
  material.userData.wgslWorld = {
    attributes: [['position','vec3f'], ['color','vec3f'], ['uv','vec2f'], ['uv1','vec2f'], ['custom','vec4f']],
    uniforms: {},
    code: `struct V { @builtin(position) clip: vec4f, @location(0) color: vec4f }
@vertex fn vs(@location(0) p: vec3f, @location(1) c: vec3f, @location(2) uv: vec2f,
              @location(3) uv1: vec2f, @location(4) custom: vec4f) -> V {
  return V(frame.projectionMatrix*object.modelViewMatrix*vec4f(p,1), vec4f(c.r+uv.x,c.g+uv1.y,c.b*custom.x,custom.w));
}
@fragment fn fs(v: V) -> @location(0) vec4f { return v.color; }`,
  };
  let phase;
  for (const [i, x] of [-0.5, 0.5].entries()) {
    const geometry = new T.PlaneGeometry(1,1);
    geometry.deleteAttribute('uv');
    const mesh = new T.Mesh(geometry,material);
    mesh.position.x = x;
    mesh.onBeforeRender = () => {
      const defaults = material.defaultAttributeValues;
      defaults.custom = [i ? 0.75 : 0.25];
      defaults.uv1[1] = phase === 'custom' ? 0.125 : 0;
      defaults.color = phase === 'custom' ? [0.25, 0.5, 1] : [1,1,1];
    };
    scene.add(mesh);
  }
  scene.updateMatrixWorld(true);
  const world = new WgslWorldRenderer(gpu), results = [];
  for (phase of ['initial','custom','attribute','removed']) {
    const g = scene.children[1].geometry;
    if (phase === 'attribute') g.setAttribute('color', new T.Float32BufferAttribute(Array(4).fill([0.75,0.25,0.5]).flat(),3));
    if (phase === 'removed') g.deleteAttribute('color');
    // WebGLBindingStates installs generic attribute values when it sets up
    // vertex pointers. Rebind the positions so each phase exercises that path.
    for (const mesh of scene.children) {
      const geometry = mesh.geometry;
      geometry.setAttribute('position', geometry.attributes.position.clone());
    }
    gl.setRenderTarget(target); gl.render(scene,camera);
    const a = new Float32Array(width*height*4);
    gl.readRenderTargetPixels(target,0,0,width,height,a);
    gpu.setRenderTarget(dst); gpu.clear();
    world.beginFrame(scene,gpuCamera); world.draw(scene,gpuCamera,dst,'opaque');
    const raw = await gpu.readRenderTargetPixelsAsync(dst,0,0,width,height);
    const b = new Float32Array(raw.buffer,raw.byteOffset,width*height*4);
    let error = 0;
    for (let i=0;i<b.length;i++) error = Math.max(error,Math.abs(a[i]-b[i]));
    const canvas = document.createElement('canvas');
    canvas.width=width; canvas.height=height;
    const c=canvas.getContext('2d'),img=c.createImageData(width,height);
    for(let i=0;i<b.length;i++) img.data[i]=b[i]*255;
    c.putImageData(img,0,0);
    const samples = [16,48].map(x => Array.from(b.slice(4*x,4*x+4)));
    results.push({phase,error,samples,png:canvas.toDataURL().split(',')[1]});
  }
  return results;
}

const { server, port }=await startServer(0);
const browser=await launchWebGPUHardwareBrowser();
try {
  const page=await browser.newPage(), errors=[];
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  await page.route('**/defaults.html',r=>r.fulfill({ contentType:'text/html',
    body:'<link rel="icon" href="data:,"><script type="importmap">{"imports":{"three":"/vendor/three.module.js","three/webgpu":"/vendor/three.webgpu.js"}}</script>' }));
  await page.goto(`http://127.0.0.1:${port}/defaults.html`);
  const results=await page.evaluate(renderCases);
  const out='test-results/webgpu-world/attributes';
  await mkdir(out,{recursive:true});
  for(const {png,...stats} of results){
    console.log(stats);
    await writeFile(`${out}/${stats.phase}.png`,Buffer.from(png,'base64'));
  }
  assert.deepEqual(errors,[]);
  for (const r of results) assert.equal(r.error,0,r.phase);
  assert.deepEqual(results[0].samples,[[1,1,0.25,1],[1,1,0.75,1]]);
  assert.deepEqual(results[1].samples,[[0.25,0.625,0.25,1],[0.25,0.625,0.75,1]]);
  assert.deepEqual(results[2].samples[1],[0.75,0.25,0.375,1]);
  assert.deepEqual(results[3].samples,results[0].samples);
} finally { await browser.close(); server.close(); }
