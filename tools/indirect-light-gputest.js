import assert from 'node:assert/strict';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';

const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
try {
  const page = await browser.newPage();
  await page.route('**/lighting-fixture', route => route.fulfill({ contentType: 'text/html',
    body: '<script type="importmap">{"imports":{"three":"/vendor/three.module.js","three/webgpu":"/vendor/three.webgpu.js","three/tsl":"/vendor/three.tsl.js"}}</script>' }));
  await page.goto(`http://127.0.0.1:${port}/lighting-fixture`);
  const result = await page.evaluate(async () => {
    const T = await import('three/webgpu');
    const { WgslWorldRenderer } = await import('/src/webgpu/world/wgsl-mesh.js');
    const { portStandardMaterial } = await import('/src/webgpu/world/standard-wgsl.js');
    const { TemporalInputs } = await import('/src/webgpu/world/temporal-inputs.js');
    const r = new T.WebGPURenderer({ reversedDepthBuffer: true });
    await r.init();
    const gpu = r.backend.device;
    gpu.pushErrorScope('validation');
    const target = new T.RenderTarget(96,96,{ type:T.HalfFloatType,depthTexture:new T.DepthTexture(96,96,T.FloatType) });
    const world = new WgslWorldRenderer(r), inputs = new TemporalInputs(gpu);
    const camera = new T.PerspectiveCamera(60,1,0.1,100), scene = new T.Scene();
    camera.position.z = 3;
    const material = new T.MeshStandardMaterial({ roughness:0.25, metalness:0.75 });
    material.color.setRGB(1,0.25,0);
    portStandardMaterial(material);
    scene.add(new T.Mesh(new T.PlaneGeometry(2,2),material));
    scene.add(new T.AmbientLight(0xffffff,1));
    camera.updateMatrixWorld(); scene.updateMatrixWorld(true);
    r._updateCamera(camera); camera.updateProjectionMatrix();
    r.setRenderTarget(target); r.clear();
    inputs.begin(96,96,false,new T.Vector2(),true);
    world.beginFrame(scene,camera);
    world.draw(scene,camera,target,'opaque',{temporal:inputs});
    const read=gpu.createBuffer({size:1024,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
    const encoder=gpu.createCommandEncoder();
    for (const [i,p] of [48,0].entries()) encoder.copyTextureToBuffer({texture:inputs.images[4],origin:[p,p]},
      {buffer:read,offset:i*256},[1,1]);
    encoder.copyTextureToBuffer({texture:world.gpuTexture(target.texture),origin:[48,48]},{buffer:read,offset:512},[1,1]);
    gpu.queue.submit([encoder.finish()]);
    r.clear();
    inputs.begin(96,96,true,new T.Vector2(),true);
    inputs.diffuseShare=0.32;
    world.beginFrame(scene,camera);
    world.draw(scene,camera,target,'opaque',{temporal:inputs});
    const second=gpu.createCommandEncoder();
    second.copyTextureToBuffer({texture:world.gpuTexture(target.texture),origin:[48,48]},{buffer:read,offset:768},[1,1]);
    gpu.queue.submit([second.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const bytes=new Uint8Array(read.getMappedRange());
    const hdr=new Float16Array(bytes.buffer);
    const result={center:[...bytes.slice(0,8)],clear:[...bytes.slice(256,264)],fill:[hdr[256],hdr[384]],
      validation:(await gpu.popErrorScope())?.message};
    read.destroy();inputs.dispose();target.dispose();r.dispose();
    return result;
  });
  console.log(result);
  assert.ifError(result.validation);
  assert.deepEqual(result.clear,Array(8).fill(0));
  assert.ok(result.center.every((v,i)=>Math.abs(v-[128,128,64,191,255,128,0,255][i])<=1));
  assert.ok(result.fill[0]>0 && Math.abs(result.fill[1]/result.fill[0]-0.68)<0.015);
} finally {
  await browser.close();
  server.close();
}
