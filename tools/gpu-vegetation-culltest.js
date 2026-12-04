// Exercise the real compute pipelines, including HZB holes and a distinct
// shadow frustum, without waiting for terrain or asynchronous world shaders.
import assert from 'node:assert/strict';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';

const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
try {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${port}/style.css`);
  const result = await page.evaluate(async () => {
    const { vegetationCull } = await import('/src/webgpu/world/vegetation-cull-wgsl.js');
    const { VegetationDepth } = await import('/src/webgpu/world/vegetation-depth.js');
    const adapter = await navigator.gpu.requestAdapter();
    const device = await adapter.requestDevice();
    device.pushErrorScope('validation');
    const pipeline = await device.createComputePipelineAsync({ layout:'auto',
      compute:{module:device.createShaderModule({code:vegetationCull}),entryPoint:'main'} });
    const make = (data,usage) => {
      const b = device.createBuffer({size:data.byteLength,usage:usage|GPUBufferUsage.COPY_DST});
      device.queue.writeBuffer(b,0,data);
      return b;
    };
    const data = new Float32Array(48);
    for (let i=0;i<3;i++) {
      const off=i*16;
      data[off]=data[off+5]=data[off+10]=data[off+15]=1;
      data[off+12]=[0,0,3][i]; data[off+14]=[0.2,0.9,0.9][i];
    }
    const storage=GPUBufferUsage.STORAGE;
    const params=new Float32Array(40);
    params[0]=params[5]=params[10]=params[15]=1;
    params.set([1,1,1,0],16);
    params.set([0,5,0,0,64,64,1],24);
    new Uint32Array(params.buffer,144).set([3,1,1,0]);
    const args=make(new Uint32Array(5),storage|GPUBufferUsage.COPY_SRC);
    const buffers=[make(params,GPUBufferUsage.UNIFORM),make(data,storage),make(new Float32Array(3),storage),
      make(new Float32Array(3),storage),make(data,storage),make(new Float32Array(9),storage),
      make(new Float32Array(3),storage),args,make(data,storage)];
    const depth=device.createTexture({size:[64,64],format:'depth32float',
      usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING});
    const hzb=new VegetationDepth(device);
    const counts=[];
    for (const [clear,shift,occlude] of [[0.6,0,1],[0,0,1],[0.6,-3,0]]) {
      params[12]=shift; params[30]=occlude;
      device.queue.writeBuffer(buffers[0],0,params);
      device.queue.writeBuffer(args,0,new Uint32Array(5));
      const enc=device.createCommandEncoder();
      enc.beginRenderPass({colorAttachments:[],depthStencilAttachment:{view:depth.createView(),
        depthClearValue:clear,depthLoadOp:'clear',depthStoreOp:'store'}}).end();
      const entries=buffers.map((buffer,binding)=>({binding,resource:{buffer}}));
      entries.push({binding:9,resource:hzb.build(enc,depth)});
      const pass=enc.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0,device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries}));
      pass.dispatchWorkgroups(1); pass.end();
      const read=device.createBuffer({size:4,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
      enc.copyBufferToBuffer(args,4,read,0,4); device.queue.submit([enc.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      counts.push(new Uint32Array(read.getMappedRange())[0]); read.destroy();
    }
    const error=await device.popErrorScope();
    device.destroy();
    return {counts,error:error?.message};
  });
  assert.ifError(result.error);
  assert.deepEqual(result.counts,[1,2,1]);
  console.log('PASS: reversed opaque depth, uncovered sky and independent light frustum',result.counts);
} finally {
  await browser.close();
  server.close();
}
