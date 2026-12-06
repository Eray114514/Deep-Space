// Compare the CPU gameplay query to actual compacted GPU transforms.
import assert from 'node:assert/strict';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';

const {server,port}=await startServer(0);
const browser=await launchWebGPUHardwareBrowser();
try {
  const page=await browser.newPage();
  await page.route('**/placement-fixture',route=>route.fulfill({contentType:'text/html',
    body:'<script type="importmap">{"imports":{"three":"/vendor/three.module.js"}}</script>'}));
  await page.goto(`http://127.0.0.1:${port}/placement-fixture`);
  const result=await page.evaluate(async()=>{
    const T=await import('three');
    const {SurfaceCells}=await import('/src/vegetation/surface-cells.js');
    const {buildVegetationCull}=await import('/src/webgpu/world/vegetation-cull-wgsl.js');
    const field=new SurfaceCells(true,100);
    // Two species: the first in two mature individuals and one younger model, the second in one model for every stage.
    const roster=[{kind:0,stages:1,variant:0,variants:2},{kind:0,stages:1,variant:1,variants:2},
      {kind:0,stages:6,variant:0,variants:1},{kind:1,stages:7,variant:0,variants:1}];
    field.planet={R:100,flora:{trees:{entries:roster}}}; field.origin.set(0,100,0); field.anchor.copy(field.origin);
    field.cells=[{seed:34572311}]; field.distances=[0];
    field.data=new Float32Array([-6,0,-6,0, 12,0,0,0.68, 0,0,12,0.9, 0,0,0,0.83, 0,1,0,0.7, 1,0.57,1,1]);
    new Uint32Array(field.data.buffer)[3]=field.cells[0].seed;
    field.boxData=new Float32Array([1,0,-1,18,1,0,0,1,0,0,1,2]);
    const device=await (await navigator.gpu.requestAdapter()).requestDevice();
    device.pushErrorScope('validation');
    const module=device.createShaderModule({code:buildVegetationCull(true)});
    const errors=(await module.getCompilationInfo()).messages.filter(m=>m.type==='error');
    if (errors.length) throw Error(errors.map(m=>m.lineNum+' '+m.message).join('\n'));
    const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'main'}});
    const make=(data,usage)=>{
      const b=device.createBuffer({size:data.byteLength,usage:usage|GPUBufferUsage.COPY_DST});
      device.queue.writeBuffer(b,0,data); return b;
    };
    const p=new Float32Array(48);
    p[0]=p[5]=p[10]=0.03; p[14]=0.5; p[15]=1; p.set([0.03,0.03,0.03,0],16);
    const lanes=field.stride**2;
    p[23]=2; p.set([0,1e6,1,field.stride,1024,1024,0,0],24); p[35]=64;
    const storage=GPUBufferUsage.STORAGE;
    const out=make(new Float32Array(64*16),storage|GPUBufferUsage.COPY_SRC);
    const args=make(new Uint32Array(5),storage|GPUBufferUsage.COPY_SRC);
    const params=make(p,GPUBufferUsage.UNIFORM);
    const soil=new Float32Array(1+lanes).fill(0.375); soil[0]=1;
    field.contact=soil; field.cells[0].contact=soil.subarray(1); field.camera=field.origin.clone();
    const buffers=[params,make(field.data,storage),make(field.boxData,storage),make(soil,storage),out,
      make(new Float32Array(192),storage),make(new Float32Array(64),storage),args,make(new Float32Array(1024),storage)];
    const entries=buffers.flatMap((buffer,binding)=>buffer ? [{binding,resource:{buffer}}] : []);
    const depth=device.createTexture({size:[1,1],format:'r32float',usage:GPUTextureUsage.TEXTURE_BINDING});
    entries.push({binding:9,resource:depth.createView()});
    const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries});
    let maxError=0; const counts=[];
    // The last pass draws every tree of a species with one mesh, as the horizon level does, scaling the younger ones.
    const horizonScale=[0.8,0.5,0.7,0.4];
    const stageOf=plant=>roster[plant.species].stages===1 ? 0 : treeStage(plant);
    const {mixBits}=await import('/src/vegetation/surface-cells.js');
    const treeStage=plant=>{
      // the stage roll again, as the field made it: lane 8 of the plant's seed
      const lane=Number(plant.id.split('/')[2]);
      const seed=mixBits(field.cells[0].seed ^ Math.imul(lane+1,0x85ebca6b) ^ Math.imul(1,0xc2b2ae35));
      const roll=(mixBits((seed+Math.imul(8,0x9e3779b9))>>>0)>>>8)/16777216;
      const bits=new Uint32Array(field.data.buffer);
      const grove=(lane<32 ? bits[7]>>>lane : bits[11]>>>lane-32)&1;
      const crowd=grove ? field.data[19] : 0;
      const tall=0.66+(0.6-0.66)*crowd, half=tall+0.2+(0.22-0.2)*crowd;
      return Number(roll>=tall)+Number(roll>=half);
    };
    for (const [boxes,split,horizon] of [[0,false,false],[1,false,false],[0,false,false],[0,true,false],[0,true,true]]) {
      field.boxCount=boxes;
      const cpu=field.nearby(field.origin,20,1,1);
      let total=0;
      const owners=horizon ? [0,1].map(kind=>({pick:kind|7<<4,mine:v=>roster[v.species].kind===kind}))
        : roster.map((e,index)=>({pick:e.kind|e.stages<<4|e.variant<<8|e.variants<<12,mine:v=>v.species===index}));
      for (const {pick,mine} of owners) {
        const expected=cpu.filter(mine);
        for (const [lo,hi] of split ? [[0,4],[4,1e6]] : [[0,1e6]]) {
        p[24]=lo; p[25]=hi; p.set([1,1,1000,4],40); p.set(horizon ? horizonScale : [1,1,1,1],44);
        p[31]=boxes; new Uint32Array(p.buffer,144,4).set([lanes,1,1,pick]);
        device.queue.writeBuffer(params,0,p); device.queue.writeBuffer(args,0,new Uint32Array(5));
        const encoder=device.createCommandEncoder(), pass=encoder.beginComputePass();
        pass.setPipeline(pipeline); pass.setBindGroup(0,group); pass.dispatchWorkgroups(1); pass.end();
        const read=device.createBuffer({size:out.size+4,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
        encoder.copyBufferToBuffer(out,0,read,0,out.size); encoder.copyBufferToBuffer(args,4,read,out.size,4);
        device.queue.submit([encoder.finish()]); await read.mapAsync(GPUMapMode.READ);
        const raw=read.getMappedRange(), drawn=new Uint32Array(raw,out.size)[0], matrix=new Float32Array(raw);
        for (let i=0;i<drawn;i++) {
          const root=new T.Vector3().fromArray(matrix,i*16+12).add(field.origin);
          const found=expected.findIndex(e=>root.distanceToSquared(e.root)<1e-8);
          if (found<0) throw Error('Unknown or duplicate root '+root.toArray());
          const [plant]=expected.splice(found,1);
          const stage=horizon ? stageOf(plant) : 0;
          const tall=horizon && stage ? horizonScale[1+stage] : 1;
          maxError=Math.max(maxError,root.distanceTo(plant.root),Math.abs(matrix[i*16+5]-plant.height*tall));
        }
        total+=drawn; read.destroy();
        }
        if (expected.length) throw Error('Missing '+expected.length+' roots across LOD owners');
      }
      counts.push(total);
    }
    const error=await device.popErrorScope(); device.destroy();
    return {counts,maxError,error:error?.message};
  });
  assert.ifError(result.error);
  assert.ok(result.counts[0]>result.counts[1] && result.counts[1]>0);
  assert.equal(result.counts[0],result.counts[2]);
  assert.equal(result.counts[0],result.counts[3]);
  assert.equal(result.counts[0],result.counts[4]);
  assert.ok(result.maxError<0.0001);
  console.log('PASS: seeded roots, species, stage, individual, scale and exclusion on deployment and recall',result);
} finally { await browser.close(); server.close(); }
