// Exercise the real compute pipelines, including HZB holes and a distinct
// shadow frustum, without waiting for terrain or asynchronous world shaders.
import assert from 'node:assert/strict';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';

const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
try {
  const page = await browser.newPage();
  await page.route('**/cull-fixture', route => route.fulfill({ contentType: 'text/html',
    body: '<script type="importmap">{"imports":{"three":"/vendor/three.module.js","three/webgpu":"/vendor/three.webgpu.js","three/addons/":"/node_modules/three/examples/jsm/"}}</script>' }));
  await page.goto(`http://127.0.0.1:${port}/cull-fixture`);
  const result = await page.evaluate(async () => {
    const { vegetationCull } = await import('/src/webgpu/world/vegetation-cull-wgsl.js');
    const { OcclusionDepth } = await import('/src/webgpu/world/occlusion-depth.js');
    const { WgslWorldRenderer } = await import('/src/webgpu/world/wgsl-mesh.js');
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
    // A scan first seen by a direct draw can enter a compute pass without
    // its CPU version changing. Exercise the promoted buffer in the culler.
    const renderer = new WgslWorldRenderer({ backend:{ device } });
    const attribute = { array:data, version:0 };
    const direct = renderer.gpuBuffer(attribute,GPUBufferUsage.VERTEX);
    const source = renderer.gpuBuffer(attribute,storage);
    if (source === direct || renderer.gpuBuffer(attribute,GPUBufferUsage.VERTEX) !== source) {
      throw Error('Expected one promotion to vertex + storage');
    }
    const params=new Float32Array(48);
    params[0]=params[5]=params[10]=params[15]=1;
    params.set([1,1,1,0],16);
    params.set([0,5,0,0,64,64,1],24);
    new Uint32Array(params.buffer,144).set([3,1,1,0]);
    const args=make(new Uint32Array(5),storage|GPUBufferUsage.COPY_SRC);
    const output = storage | GPUBufferUsage.COPY_SRC;
    const buffers=[make(params,GPUBufferUsage.UNIFORM),source,make(new Float32Array(9),storage),
      make(new Float32Array(3),storage),make(data,output),make(new Float32Array(9),output),
      make(new Float32Array(3),storage),args,make(data,output)];
    const depth=device.createTexture({size:[64,64],format:'depth32float',
      usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING});
    const cloud = new OcclusionDepth(device, 'cloud', 1);
    const hzb=new OcclusionDepth(device,'vegetation');
    if (cloud.pipelines[0] !== hzb.pipelines[0]) throw Error('Repeated depth reduction pipeline');
    const counts=[];
    let scan;
    for (const [clear,shift,occlude,understory] of [[0.6,0,1],[0,0,1],[0.6,-3,0],[0.6,0,1,true]]) {
      if (understory) {
        // Only the middle plant survives. Its anisotropic basis, handover
        // metadata and colour must stay together after compaction.
        data[16] = 1.25; data[21] = 0.75; data[26] = 0.8;
        data[19] = 12; data[23] = 16; data[27] = 0.25;
        device.queue.writeBuffer(buffers[1],0,data);
        device.queue.writeBuffer(buffers[2],0,new Float32Array([1,1,1,0.25,0.5,0.75,0,0,0]));
        new Uint32Array(params.buffer,144)[1] = 0;
        params[32] = 7; // prior render origin
      }
      params[12]=shift; params[30]=occlude;
      device.queue.writeBuffer(buffers[0],0,params);
      device.queue.writeBuffer(args,0,new Uint32Array(5));
      const enc=device.createCommandEncoder();
      enc.beginRenderPass({colorAttachments:[],depthStencilAttachment:{view:depth.createView(),
        depthClearValue:clear,depthLoadOp:'clear',depthStoreOp:'store'}}).end();
      const entries=buffers.map((buffer,binding)=>({binding,resource:{buffer}}));
      cloud.build(enc, depth);
      entries.push({binding:9,resource:hzb.build(enc,depth)});
      if (cloud.texture === hzb.texture || cloud.texture.mipLevelCount !== 1) throw Error('Shared depth images');
      const pass=enc.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0,device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries}));
      pass.dispatchWorkgroups(1); pass.end();
      const read=device.createBuffer({size:144,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
      enc.copyBufferToBuffer(args,4,read,0,4);
      if (understory) {
        enc.copyBufferToBuffer(buffers[4],0,read,4,64);
        enc.copyBufferToBuffer(buffers[5],0,read,68,12);
        enc.copyBufferToBuffer(buffers[8],0,read,80,64);
      }
      device.queue.submit([enc.finish()]);
      cloud.dispose();
      await read.mapAsync(GPUMapMode.READ);
      const mapped = read.getMappedRange();
      counts.push(new Uint32Array(mapped)[0]);
      if (understory) {
        const values = new Float32Array(mapped);
        scan = { matrix:[...values.slice(1,17)], expected:[...data.slice(16,32)],
          color:[...values.slice(17,20)], previous:[...values.slice(20,36)] };
      }
      read.destroy();
    }
    const error=await device.popErrorScope();
    device.destroy();
    return {counts,scan,error:error?.message};
  });
  assert.ifError(result.error);
  assert.deepEqual(result.counts,[1,2,1,1]);
  const { matrix, expected, color, previous } = result.scan;
  assert.deepEqual(matrix,expected);
  assert.deepEqual(color,[0.25,0.5,0.75]);
  expected[12] += 7;
  assert.deepEqual(previous,expected);
  console.log('PASS: reversed depth, sky, light frustum and scan colour, shape and motion',result.counts);
} finally {
  await browser.close();
  server.close();
}
