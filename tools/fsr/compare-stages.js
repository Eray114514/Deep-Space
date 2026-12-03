// Compare the single-pixel Quality outlier against a native-stage-capture.h dump.
import { readFileSync, writeFileSync } from 'node:fs';
import { startServer } from '../server.js';
import { launchWebGPUHardwareBrowser } from '../browser.js';

const dir = process.argv[2] || 'test-results/fsr31-phase2/native-stages';
const gpu = await launchWebGPUHardwareBrowser();
const {server,port} = await startServer(0);
try {
  const page = await gpu.newPage();
  await page.goto('http://127.0.0.1:'+port+'/tools/fsr/index.html');
  const results = await page.evaluate(async () => {
    const {setup,runScene} = await import('./harness.js');
    const context = await setup(), {device,fsr} = context;
    let frame = 0;
    const dispatch = fsr.dispatch.bind(fsr), pending = [];
    fsr.dispatch = args => {
      const result = dispatch(args);
      const n = frame++;
      if(n < 14) return result;
      const i = (fsr.frame-1)%2;
      const named = { InternalUpscaled: fsr.history[i], Accumulation: fsr.accumulation[i],
        LumaHistory: fsr.lumaHistory[i], Luma: fsr.luma[i], FrameInfo: fsr.frameInfo[i],
        DilatedVelocity:'dilated_motion_vectors', DilatedDepth:'dilated_depth',
        FarthestDepthMip1:'farthest_depth_mip1', ShadingChange:'shading_change',
        DilatedReactiveMasks:'dilated_reactive_masks', IntermediateFp16x1:'luma_instability' };
      const enc = device.createCommandEncoder();
      const buffers = Object.entries(named).map(([name,value]) => {
        const t = typeof value === 'string' ? fsr.textures.find(v=>v.label===value) : value;
        const bytes = {rgba8unorm:4,rgba16float:8,rgba32float:16,r32float:4}[t.format];
        const stride = Math.ceil(t.width*bytes/256)*256;
        const buf = device.createBuffer({size:stride*t.height,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
        enc.copyTextureToBuffer({texture:t},{buffer:buf,bytesPerRow:stride},[t.width,t.height]);
        return {buf,stride,name,width:t.width,height:t.height,bytes,format:t.format};
      });
      device.queue.submit([enc.finish()]);
      pending.push(Promise.all(buffers.map(async ({buf,stride,name,width,height,bytes,format})=>{
        await buf.mapAsync(GPUMapMode.READ);
        const src = new Uint8Array(buf.getMappedRange());
        let binary = '';
        for(let y=0;y<height;y++) binary += String.fromCharCode(...src.subarray(y*stride,y*stride+width*bytes));
        buf.unmap();buf.destroy();
        return {frame:n,name,width,height,format,data:btoa(binary)};
      })));
      return result;
    };
    await runScene(context,'cut',false);
    return (await Promise.all(pending)).flat();
  });
  const stats = [];
  for(const item of results) {
    const {frame,name,width,height,format} = item;
    const data = Buffer.from(item.data,'base64');
    const wg = format==='rgba16float' ? new Float16Array(data.buffer,data.byteOffset,data.length/2)
      : format==='rgba8unorm' ? data : new Float32Array(data.buffer,data.byteOffset,data.length/4);
    const candidates = ['Luma','Accumulation','InternalUpscaled','LumaHistory'].includes(name) ? ['1','2'] : [''];
    const compared = candidates.map(suffix=>{
      const native = readFileSync(dir+'/FSR3UPSCALER_'+name+suffix+'-'+frame+'.bin');
      const dxgi=native.readUInt32LE(8), packed=native.subarray(16);
      const channels={2:4,10:4,16:2,28:4,34:2,41:1,54:1,61:1}[dxgi];
      const ctor=({2:Float32Array,10:Float16Array,16:Float32Array,28:Uint8Array,34:Float16Array,41:Float32Array,54:Float16Array,61:Uint8Array})[dxgi];
      if (!ctor) throw Error('Unexpected DXGI format '+dxgi);
      const dx=new ctor(packed.buffer,packed.byteOffset,packed.byteLength/ctor.BYTES_PER_ELEMENT);
      const wgChannels=wg.length/(width*height);
      let max=0, sum=0, at=[], sample=[];
      for(let p=0;p<width*height;p++) for(let c=0;c<channels;c++) {
        const a=dx[p*channels+c]/(ctor===Uint8Array?255:1), b=wg[p*wgChannels+c]/(format==='rgba8unorm'?255:1);
        const diff=Math.abs(a-b);sum+=diff;
        if(diff>max){max=diff;at=[p%width,Math.floor(p/width),c,a,b];}
        if(p===Math.floor(50*height/120)*width+Math.floor(59*width/192)) sample.push([a,b]);
      }
      return {suffix,mae:sum/(width*height*channels),max,at,sample};
    });
    compared.sort((a,b)=>a.mae-b.mae);
    stats.push({frame,name,...compared[0]});
  }
  writeFileSync(dir+'/comparison.json',JSON.stringify(stats,null,2));
  console.table(stats.filter(r=>r.frame===25).map(({name,mae,max,at})=>({name,mae,max,at:at.join(',')})));
} finally {await gpu.close();server.close();}
