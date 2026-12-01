// Reuse one programmable point material for asymmetric coordinates, fractional
// pixel sizes, index order and a sprite larger than WebGL's maximum size.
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
  gl.setClearColor(0,0);
  gpu.setClearColor(0,0);
  const W = 320, H = 192;
  const target = new T.WebGLRenderTarget(W,H,{ type:T.FloatType });
  const dst = new G.RenderTarget(W,H,{ type:G.FloatType,depthTexture:new G.DepthTexture(W,H,G.FloatType) });
  const ctx = gl.getContext(), limit = ctx.getParameter(ctx.ALIASED_POINT_SIZE_RANGE)[1];
  const camera = new T.OrthographicCamera(0,W,H,0,0.1,10);
  camera.position.z = 2;
  camera.updateMatrixWorld();
  const gpuCamera = camera.clone(), scene = new T.Scene();
  const material = new T.ShaderMaterial({
    transparent: true, depthWrite: false,
    vertexShader: 'attribute float size; void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_PointSize=size;}',
    fragmentShader: 'void main(){gl_FragColor=vec4(gl_PointCoord, 0.3,1.);}',
  });
  material.userData.wgslWorld = {
    pointSprites: true, phase: 'transparent', uniforms: {}, state: { depthWrite: false },
    attributes: [['position','vec3f'],['size','f32']],
    code: `struct V { @builtin(position) clip: vec4f, @location(0) uv: vec2f }
@vertex fn vs(@location(0) p: vec3f, @location(1) size: f32, @builtin(vertex_index) vertex: u32) -> V {
  let sprite = worldPointSprite(frame.projectionMatrix * object.modelViewMatrix * vec4f(p,1), size, vertex);
  return V(sprite.position, sprite.pointCoord);
}
@fragment fn fs(v: V) -> @location(0) vec4f { return vec4f(v.uv,0.3,1.0); }`,
  };
  const geometry = new T.BufferGeometry();
  const p = new T.Float32BufferAttribute([34.5,35.5,0, 60.5,40.5,0, 95.25,85.75,0, 160,96,0, 216.25,155.25,0, -3,100,0],3);
  const size = new T.Float32BufferAttribute([1.2,6.8,16,42,19.5,25],1);
  geometry.setAttribute('position',p);
  geometry.setAttribute('size',size);
  const points = new T.Points(geometry,material);
  points.frustumCulled = false;
  scene.add(points);
  scene.updateMatrixWorld(true);
  const world = new WgslWorldRenderer(gpu), results = [];
  for (const phase of ['sizes','indices','updated','clamp','subpixel']) {
    if (phase === 'indices') {
      geometry.setIndex([1,4,0,3,2,1]);
      geometry.setDrawRange(1,3);
    } else if (phase === 'updated') {
      geometry.index.setX(1,2);
      geometry.index.needsUpdate = true;
      size.setX(2,31.25);
      size.needsUpdate = true;
    } else if (phase === 'clamp') {
      geometry.setIndex(null);
      geometry.setDrawRange(3,1);
      size.setX(3,limit * 2);
      size.needsUpdate = true;
    } else if (phase === 'subpixel') {
      size.setX(3,0);
      size.needsUpdate = true;
    }
    gl.setRenderTarget(target); gl.render(scene,camera);
    const a = new Float32Array(W*H*4);
    gl.readRenderTargetPixels(target,0,0,W,H,a);
    gpu.setRenderTarget(dst); gpu.clear();
    world.beginFrame(scene,gpuCamera); world.draw(scene,gpuCamera,dst,'transparent');
    const raw = await gpu.readRenderTargetPixelsAsync(dst,0,0,W,H);
    const b = new Float32Array(raw.buffer,raw.byteOffset,W*H*4);
    let coverage = 0, lit = 0, error = 0;
    for (let y=0;y<H;y++) for (let x=0;x<W;x++) {
      const i=4*(y*W+x),j=4*((H-y-1)*W+x);
      if (a[j+3] !== b[i+3]) coverage++;
      if (a[j+3] > 0) lit++;
      if (a[j+3] && b[i+3]) error=Math.max(error,Math.abs(a[j]-b[i]),Math.abs(a[j+1]-b[i+1]));
    }
    const canvas=document.createElement('canvas');canvas.width=W;canvas.height=H;
    const c=canvas.getContext('2d'),img=c.createImageData(W,H);
    for(let i=0;i<b.length;i++)img.data[i]=i%4===3 ? 255 : 255*b[i];
    c.putImageData(img,0,0);
    results.push({phase,limit,lit,coverage,error,png:canvas.toDataURL().split(',')[1]});
  }
  return results;
}

const { server, port }=await startServer(0);
const browser=await launchWebGPUHardwareBrowser();
try {
  const page=await browser.newPage(), errors=[];
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  await page.route('**/points.html',r=>r.fulfill({ contentType:'text/html',
    body:'<link rel="icon" href="data:,"><script type="importmap">{"imports":{"three":"/vendor/three.module.js","three/webgpu":"/vendor/three.webgpu.js"}}</script>' }));
  await page.goto(`http://127.0.0.1:${port}/points.html`);
  const results=await page.evaluate(renderCases);
  const out='test-results/webgpu-world/points';
  await mkdir(out,{recursive:true});
  for(const {png,...stats} of results){
    console.log(stats);
    await writeFile(`${out}/${stats.phase}.png`,Buffer.from(png,'base64'));
  }
  assert.deepEqual(errors,[]);
  for(const r of results) {
    assert.equal(r.coverage,0,r.phase);
    assert.ok(r.error<5e-5,r.phase);
  }
  assert.ok(results[0].lit>2000 && results[3].lit===320*192);
} finally { await browser.close(); server.close(); }
