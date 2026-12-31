// Compare the CPU gameplay query to actual compacted GPU transforms.
import assert from 'node:assert/strict';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';

const {server,port}=await startServer(0);
const browser=await launchWebGPUHardwareBrowser();
try {
  const page=await browser.newPage();
  await page.route('**/placement-fixture',route=>route.fulfill({contentType:'text/html',
    body:'<script type="importmap">{"imports":{"three":"/vendor/three.module.js","three/addons/":"/node_modules/three/examples/jsm/"}}</script>'}));
  await page.goto(`http://127.0.0.1:${port}/placement-fixture`);
  const result=await page.evaluate(async()=>{
    const T=await import('three');
    const {SurfaceCells}=await import('/src/vegetation/surface-cells.js');
    const {COVER_WAVES,coverPhase,meadowTurns}=await import('/src/terrain-detail-frame.js');
    const {FIELD_ROWS}=await import('/src/webgpu/world/field-batches.js');
    const {buildVegetationCull}=await import('/src/webgpu/world/vegetation-cull-wgsl.js');
    const field=new SurfaceCells(true,100);
    // Two species: the first in two mature individuals and one younger model, the second in one model for every stage.
    const roster=[{kind:0,stages:1,variant:0,variants:2},{kind:0,stages:1,variant:1,variants:2},
      {kind:0,stages:6,variant:0,variants:1},{kind:1,stages:7,variant:0,variants:1}];
    field.planet={R:100,flora:{trees:{entries:roster}}}; field.origin.set(0,100,0); field.anchor.copy(field.origin);
    field.cells=[{seed:34572311}]; field.distances=[0];
    field.data=new Float32Array([-6,0,-6,0, 12,0,0,0.68, 0,0,12,0.9, 0,0,0,0.83, 0,1,0,0.7, 1,0,0,0]);
    // (of the two in turn: 57 in a hundred are of the first)
    const packed=(ends,which)=>[ends[0]+256*ends[1]+65536*ends[2],which.reduce((sum,k,i)=>sum+k*64**i,0)];
    field.data.set([...packed([145,255,255],[0,1,0,0]),0],21);
    field.cells[0].origin=new T.Vector3(-6,100,-6);
    field.cells[0].data=field.data;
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
    const p=new Float32Array(64);
    p[0]=p[5]=p[10]=0.03; p[14]=0.5; p[15]=1; p.set([0.03,0.03,0.03,0],16);
    const lanes=field.stride**2;
    p[23]=2; p.set([0,1e6,1,field.stride,1024,1024,0,0],24); p[35]=64;
    const storage=GPUBufferUsage.STORAGE;
    const out=make(new Float32Array(2*64*16),storage|GPUBufferUsage.COPY_SRC);
    const args=make(new Uint32Array(128),storage|GPUBufferUsage.COPY_SRC);
    // Read the second species, after a vacant first range.
    const table=new Float32Array(68*FIELD_ROWS), words=new Uint32Array(table.buffer);
    words.set([64,65],68+64);
    const params=make(table,GPUBufferUsage.UNIFORM);
    const soil=new Float32Array(1+Math.max(lanes,49)).fill(0.375); soil[0]=1;
    field.contact=soil; field.cells[0].contact=soil.subarray(1); field.camera=field.origin.clone();
    const {SHELTER_SIZE}=await import('/src/vegetation/scrub-contact.js');
    const {STRIKE_SLOTS}=await import('/src/vegetation/tree-strikes.js');
    const shelter=new Uint8Array(32+SHELTER_SIZE**2);
    const buffers=[params,make(field.data,storage),make(field.boxData,storage),make(soil,storage),out,
      make(new Float32Array(512),storage|GPUBufferUsage.COPY_SRC),make(shelter,storage),args,make(new Float32Array(2048),storage|GPUBufferUsage.COPY_SRC)];
    const entries=buffers.flatMap((buffer,binding)=>buffer ? [{binding,resource:{buffer}}] : []);
    const depth=device.createTexture({size:[1,1],format:'r32float',usage:GPUTextureUsage.TEXTURE_BINDING});
    entries.push({binding:9,resource:depth.createView()});
    // The charts of the canopy: none at first. Then one texel, a closed wood everywhere.
    const wood=make(new Float32Array(20),GPUBufferUsage.UNIFORM), strikes=make(new Uint32Array(2*STRIKE_SLOTS),GPUBufferUsage.UNIFORM); let roofed=0;
    const closed=device.createTexture({size:[1,1],format:'r8unorm',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST});
    device.queue.writeTexture({texture:closed},new Uint8Array([255]),{},[1,1]);
    entries.push({binding:10,resource:{buffer:wood}},{binding:11,resource:closed.createView()},
      {binding:12,resource:device.createSampler()},{binding:13,resource:closed.createView()},
      {binding:14,resource:{buffer:strikes}});
    const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries});   // (no tree has been struck)
    let partial = 0, grassColors;
    async function readMatrices() {
      table.set(p,68);
      device.queue.writeBuffer(params,0,table); device.queue.writeBuffer(args,0,new Uint32Array(128));
      const encoder=device.createCommandEncoder(), pass=encoder.beginComputePass();
      pass.setPipeline(pipeline); pass.setBindGroup(0,group); pass.dispatchWorkgroups(1,2); pass.end();
      const read=device.createBuffer({size:out.size*2+buffers[5].size+4,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
      encoder.copyBufferToBuffer(out,0,read,0,out.size); encoder.copyBufferToBuffer(args,65*4,read,out.size,4);
      encoder.copyBufferToBuffer(buffers[8],0,read,out.size+4,out.size);
      encoder.copyBufferToBuffer(buffers[5],0,read,2*out.size+4,buffers[5].size);
      device.queue.submit([encoder.finish()]); await read.mapAsync(GPUMapMode.READ);
      const raw=read.getMappedRange(), drawn=new Uint32Array(raw,out.size)[0];
      if (new Uint32Array(raw,0,64*16).some(x=>x)) throw Error('A field draw wrote into its neighbour');
      const matrix=new Float32Array(raw,64*64,drawn*16).slice();
      if (new Uint32Array(p.buffer)[37]===0) {
        const prior=new Float32Array(raw,out.size+4+64*64,drawn*16);
        const colors=new Float32Array(raw,2*out.size+4+64*16,drawn*4);
        grassColors=colors.slice();
        for (let i=0;i<drawn;i++) {
          // the roof in the low six bits, and above them how the sward lies there, five bits each way (packLie)
          const word=Math.floor(colors[i*4+3]), fade=colors[i*4+3]-word, roof=word&63, lie=[word>>6&31,word>>11];
          if (!(fade>=0 && fade<1)) throw Error('Invalid grass fade');
          if (roof!==roofed) throw Error('Grass lost the roof over it');
          if (!lie.every(v=>v>=0 && v<32)) throw Error('Grass lies beyond what its bits can say');
          if (fade>0) partial++;
          for (let axis=0;axis<3;axis++) {
            const j=i*16+12+axis;
            if (!(Math.abs(prior[j]-matrix[j]-p[32+axis])<1e-5)) throw Error('Previous grass root missed origin shift');
          }
          for (const [m,k] of [[matrix,0],[prior,1]]) {
            const b=i*16, j=52+4*k, time=p[60+2*k];
            const ph=m[b+12]*0.61+m[b+13]*0.53+m[b+14]*0.47;
            const gust=1+p[46+k]*(0.52+0.48*Math.sin(time*0.23+ph*0.11+p[j+3]));
            const flutter=(0.56*Math.sin(time*0.82+ph+p[j])+0.29*Math.sin(time*1.9+ph*1.67+p[j+1])
              +0.08*Math.sin(time*7.6+ph*2.31+p[61+2*k]))*gust;
            const across=0.13*Math.sin(time*3.4+ph*0.73+p[j+2])*gust;
            // Both exposure times sample the same physical point in the
            // current meadow chart, even when the previous matrix rebased.
            const [x,y,z,w]=COVER_WAVES.map(([a,c,d],n)=>(matrix[b+12]*a+matrix[b+13]*c+matrix[b+14]*d+
              p[48+n]+2*Math.PI*((p[43]>>>(6*n))&63))/64);
            const curl=Math.sin(w+x-time*0.34);
            const wave=0.64*Math.sin(5*x+y+1.4*curl-time*0.78)+0.36*Math.sin(7*x-2*z+curl-time*1.21);
            const along=0.62*flutter+0.56*wave+0.29;
            // The lanes hold the wind along and across its own direction. Which
            // way a patch is turned is for the blades to take into account.
            if (!(Math.abs(m[b+11]-along)<1e-4 && Math.abs(m[b+15]-across)<1e-4)) throw Error('Grass gust mismatch');
          }
        }
      }
      read.destroy();
      return matrix;
    }
    let maxError=0; const counts=[];
    // The last pass draws every tree of a species with one mesh, as the horizon level does, scaling the younger ones.
    const horizonScale=[0.8,0.5,0.7,0.4];
    const stageOf=plant=>roster[plant.species].stages===1 ? 0 : treeStage(plant);
    const {mixBits,treeStage:stageFor}=await import('/src/vegetation/surface-cells.js');
    const {crowdAt:closedAt,familyRoll,footOf,treePick}=await import('/src/vegetation/tree-lanes.js'), {KINDS}=await import('/src/vegetation/tree-country.js');
    const crowdAt=lane=>closedAt(new Uint32Array(field.data.buffer),0,lane,field.stride,field.data[19]);
    const treeStage=plant=>{
      // the stage roll again, as the field made it: lane 8 of the plant's seed
      const lane=Number(plant.id.split('/')[2]);
      const seed=mixBits(field.cells[0].seed ^ Math.imul(lane+1,0x85ebca6b) ^ Math.imul(1,0xc2b2ae35));
      const roll=(mixBits((seed+Math.imul(8,0x9e3779b9))>>>0)>>>8)/16777216;
      return stageFor(familyRoll(field.cells[0].seed,lane,7,roll,true),crowdAt(lane));   // (kin are of an age)
    };
    for (const [boxes,split,horizon] of [[0,false,false],[1,false,false],[0,false,false],[0,true,false],[0,true,true]]) {
      field.boxCount=boxes;
      const cpu=field.nearby(field.origin,20,1,1);
      let total=0;
      const owners=horizon ? [0,1].map(kind=>({pick:treePick(kind,7),mine:v=>roster[v.species].kind===kind}))
        : roster.map((e,index)=>({pick:treePick(e.kind,e.stages,e.variant,e.variants),mine:v=>v.species===index}));
      for (const {pick,mine} of owners) {
        const expected=cpu.filter(mine);
        for (const [lo,hi] of split ? [[0,4],[4,1e6]] : [[0,1e6]]) {
        p[24]=lo; p[25]=hi; p.set([1,1,1000,0],40); p.set(horizon ? horizonScale : [1,1,1,1],44);
        p[31]=boxes; new Uint32Array(p.buffer,144,4).set([lanes,1,1,pick]);
        const matrix=await readMatrices(), drawn=matrix.length/16;
        if (drawn && !field.hasTreeGroup(pick,1,1)) throw Error('Rejected a populated tree draw');
        for (let i=0;i<drawn;i++) {
          const root=new T.Vector3().fromArray(matrix,i*16+12).add(field.origin);
          const found=expected.findIndex(e=>root.distanceToSquared(e.root)<1e-8);
          if (found<0) throw Error('Unknown or duplicate root '+root.toArray());
          const [plant]=expected.splice(found,1);
          const birth=Math.fround(-100-crowdAt(Number(plant.id.split('/')[2])));
          if (matrix[i*16+3]!==Math.fround(plant.variation) || matrix[i*16+7]!==birth) {
            throw Error('Tree variation or reveal lost during compaction');
          }
          // its own crown, and as much of a wood as it stands in
          // (a picture has it in steps, and the lie of the land with it, which is level here)
          const {roof,climb}=footOf(matrix[i*16+11]), crowd=-100-birth;
          if (!(roof>=crowd-0.01 && roof<=1 && roof>0.3)) throw Error('Tree lost the roof over it');
          if (matrix[i*16+11]>=2!==horizon || climb.some(v=>Math.abs(v)>0.005)) throw Error('Tree lost the lie of its land');
          const stage=horizon ? stageOf(plant) : 0;
          const tall=horizon && stage ? horizonScale[1+stage] : 1;
          maxError=Math.max(maxError,root.distanceTo(plant.root),Math.abs(matrix[i*16+5]-plant.height*tall));
        }
        total+=drawn;
        }
        if (expected.length) throw Error('Missing '+expected.length+' roots across LOD owners');
      }
      counts.push(total);
    }
    // Orthographic cascade with a 20 m tree whose root is outside the
    // bottom of the view. Moving the root past the *top* instead must
    // reject the whole tree even though its old root sphere intersects.
    p[24]=0; p[25]=1e6; p[31]=0; p[23]=24;
    p.set([1,1,1,1],44);
    new Uint32Array(p.buffer,144,4).set([lanes,1,1,treePick(0,7)]);
    const all=(await readMatrices()).length;
    p.set([10,10,3,1],48);
    p[13]=-1.18;
    if (!all || (await readMatrices()).length!==all) throw Error('Culled a visible treetop');
    p[13]=1.18;
    if ((await readMatrices()).length) throw Error('Kept a tree entirely above the cascade');
    p[52]=1;
    if ((await readMatrices()).length) throw Error('A tree struck elsewhere disabled tree culling');
    // One of these was struck: it may lie anywhere about its foot, the rest still stand.
    const [felled]=field.nearby(field.origin,20,1,1).filter(v=>roster[v.species].kind===0);
    const number=mixBits(field.cells[0].seed ^ Math.imul(Number(felled.id.split('/')[2])+1,0x85ebca6b) ^ Math.imul(1,0xc2b2ae35)), hit=new Uint32Array(2*STRIKE_SLOTS);
    hit.set([number,1],2*(number&STRIKE_SLOTS-1)); device.queue.writeBuffer(strikes,0,hit);
    if ((await readMatrices()).length!==16) throw Error('Lost a tree that was struck, or kept those beside it');
    device.queue.writeBuffer(strikes,0,hit.fill(0));
    p.fill(0,48);
    if ((await readMatrices()).length!==all) throw Error('Lost the fallen-tree fallback sphere');
    p[13]=0; p[23]=2;
    // Test the empty-draw filter against GPU selections, including a mixed
    // wood, a small density and republishing the same cells with new data.
    const saved=field.data.slice();
    p[24]=0; p[25]=1e6; p[31]=0;
    for (const [rain,which,more] of [[0,[0,1,5,9],64],[16,[3,14,2,1],3<<7|5<<10|11<<14|3<<18|5<<21],[32,[0,1,2,3],64|7<<7|15<<10|15<<14|7<<18|7<<21]]) {
      field.data.set([...packed([90,150,220],which),rain+more],21); field.cells[0].sorts=null;
      device.queue.writeBuffer(buffers[1],0,field.data);
      field.revision++;
      for (const density of [0,0.12,1]) {
        p[26]=density;
        for (let kind=0;kind<KINDS.length;kind++) for (let stage=0;stage<3;stage++) {
          const pick=treePick(kind,1<<stage);
          new Uint32Array(p.buffer,144,4).set([lanes,1,1,pick]);
          const matrix=await readMatrices(), drawn=matrix.length>0;
          if (matrix.length/16>field.treeRoom(pick,density,1)) throw Error('No room for a tree');
          if (drawn!==field.hasTreeGroup(pick,1,density)) throw Error('Wrong tree mask '+[rain,density,kind,stage]);
          for (let j=0;j<matrix.length;j+=16) {
            const root=new T.Vector3().fromArray(matrix,j+12);
            if (!field.hasTreeGroup(pick,1,density,root.length())) throw Error('Distance bound lost a planted tree');
          }
        }
      }
    }
    // (from here on it is a cell of grass, and has a tint there)
    field.data.set(saved); field.data.set([0.57,1,1],21); field.cells[0].sorts=null; device.queue.writeBuffer(buffers[1],0,field.data);
    field.revision++;
    // Grass owns each root exactly once, even mid-morph and at minimum
    // adaptive quality. Check the packed morph against the actual eye distance.
    const {GRASS_LOD:lod}=await import('/src/vegetation/grass-lod.js');
    field.wood=false; field.boxCount=0; p[31]=0;
    new Uint32Array(p.buffer,144,4).set([lanes,0,1,0]);
    p[32]=3;
    p.set([1,2,3,4, 2,3,4,5, 6,1,5,2],52);
    const wear=new Map();
    const transitions=[0,0];
    for (const [eye,scale,budget,density=1] of [
      [1.7,0.3,0.52],[7,0.3,1],[10,1,1],[10,1,1,0.64],[21,1,1],[32,1.8,1],[44,1.8,1],   // (from lod.end on the leaves go, and strips of the sward stand there)
    ]) {
      p[21]=eye; p[26]=density;
      p.set([1,scale,1000,0,budget,0,0.6,0.4],40);
      const expected=field.nearby(field.origin,20,0,density);
      const limits=[0,lod.near,lod.mid,1e15];
      for (let level=0;level<3;level++) {
        p[24]=limits[level]; p[25]=limits[level+1];
        const matrices=await readMatrices();
        for (let i=0;i<matrices.length;i+=16) {
          const root=new T.Vector3().fromArray(matrices,i+12).add(field.origin);
          const found=expected.findIndex(e=>root.distanceToSquared(e.root)<1e-8);
          if (found<0) throw Error('Duplicate or unexpected grass patch');
          const [plant]=expected.splice(found,1);
          const span=new T.Vector3().fromArray(matrices,i).length();
          if (density<1 && Math.abs(span-plant.width*1.25)>1e-4) throw Error('Wrong sparse crown span');
          const cover=matrices[i+7];
          if (level===0) {
            if (!(cover>=0 && cover<=1) || (wear.has(plant.id) && wear.get(plant.id)!==cover)) throw Error('Moving ground cover');
            wear.set(plant.id,cover);
          } else if (cover!==0) throw Error('Ground detail on distant grass');
          const d=root.distanceTo(new T.Vector3(0,100+eye,0));
          const relative=d/(T.MathUtils.clamp(Math.sqrt(plant.width)*scale,lod.min,lod.max)
            *(1+(plant.variation-0.5)*2*lod.jitter));
          if (relative<limits[level] || relative>=limits[level+1]) throw Error('Wrong grass LOD');
          const morph=T.MathUtils.smoothstep(relative/limits[level+1],lod.band,1);
          if (Math.abs(matrices[i+3]-morph)>1e-4) throw Error('Wrong grass morph');
          if (morph>0 && morph<1) transitions[level]++;
        }
      }
      if (expected.length) throw Error('Grass disappeared inside the protected field');
    }
    if (partial) throw Error('Thinning inside protected grass');
    // Sweep the outer edge across the same grass. Verify fade survives
    // packing gusts in the two remaining matrix lanes.
    p[24]=0; p[25]=1e15;
    for (let radius=50;radius<80;radius+=2) {
      p[42]=radius;
      await readMatrices();
    }
    if (!partial) throw Error('Missing partial grass coverage at field edge');
    // Broad grass must keep the same contact as the blades, then ease back
    // to the cell plane. Compare the GPU roots to the gameplay query.
    p[42]=1000; p[45]=70;
    // The silhouette tier only contributes at grazing angles. Keep the
    // ordinary wide tier intact when looking straight down at the same cell.
    const config = new Uint32Array(p.buffer);
    config[39]=1;
    p[21]=110;
    if ((await readMatrices()).length) throw Error('Crest clumps visible from overhead');
    p[21]=0; p[22]=110;
    if (!(await readMatrices()).length) throw Error('Missing grazing grass silhouettes');
    p[22]=0;
    config[39]=0;
    for (const eye of [110,155,190]) {
      p[21]=eye;
      field.camera.copy(field.origin);
      field.camera.y+=eye;
      const expected=field.nearby(field.origin,20,0,1);
      const matrices=await readMatrices();
      if (!expected.length || matrices.length!==16*expected.length) throw Error('Missing distant grass');
      for (let i=0;i<matrices.length;i+=16) {
        const root=new T.Vector3().fromArray(matrices,i+12).add(field.origin);
        const found=expected.findIndex(e=>root.distanceToSquared(e.root)<1e-8);
        if (found<0) throw Error('Broad grass contact diverged at '+eye);
        expected.splice(found,1);
      }
    }
    // Sample a fully sheltered cell. Atomic order may change, so compare
    // the total light returned by all tufts rather than the first instance.
    const red=()=>grassColors.reduce((sum,c,i)=>sum+(i%4===0 ? c : 0),0);
    const open=red();
    const axes=new Float32Array(shelter.buffer,0,8);
    axes[3]=axes[7]=0.5;
    shelter.fill(255,32);
    device.queue.writeBuffer(buffers[6],0,shelter);
    await readMatrices();
    if (!(open>0 && Math.abs(red()/open-0.45)<1e-5)) throw Error('Missing packed shelter on grass');
    device.queue.writeBuffer(buffers[6],0,axes.fill(0));
    device.queue.writeBuffer(wood,64,new Float32Array([1])); roofed=63;
    await readMatrices();
    device.queue.writeBuffer(wood,64,new Float32Array([0])); roofed=0;
    // Both grass fields rebase independently. Compare the same stems and
    // their colours by world position, not by the atomic compaction order.
    const {VegetationFrame}=await import('/src/vegetation-frame.js');
    const frame=new VegetationFrame();
    const snapshot=async (shift)=>{
      const origin=new T.Vector3(853531.87,-197725.01,820481.96).add(shift);
      const translated=field.data.slice();
      translated[0]-=shift.x; translated[2]-=shift.z;
      device.queue.writeBuffer(buffers[1],0,translated);
      p[12]=shift.x*p[0]; p[14]=0.5+shift.z*p[10];
      p[20]=-shift.x; p[22]=-shift.z;
      p[43]=meadowTurns(origin);
      p[40]=1.7;
      coverPhase(origin,new T.Vector4()).toArray(p,48);
      frame.setOrigin(origin);
      frame.uniforms.uWindPhase.value.toArray(p,52);
      p[61]=frame.uniforms.uWindFlutterPhase.value;
      const m=await readMatrices();
      const result=new Map();
      for (let i=0;i<m.length;i+=16) {
        const key=[m[i+12]+shift.x,m[i+14]+shift.z].map(x=>Math.round(x*1000)).join('/');
        result.set(key,[...m.slice(i+4,i+7),m[i+11],m[i+15],...grassColors.slice(i/4,i/4+3)]);
      }
      return result;
    };
    for (const inner of [0,70]) {
      p[45]=inner; p[21]=inner ? 110 : 28;
      const a=await snapshot(new T.Vector3());
      const b=await snapshot(new T.Vector3(24,0,-16));
      if (!a.size || a.size!==b.size) throw Error('Missing grass after rebase');
      for (const [key,values] of a) {
        const next=b.get(key);
        if (!next || !values.every((v,k)=>Math.abs(v-next[k])<0.00015)) throw Error('Moving meadow colour, lean or gust');
      }
    }
    if (new Set(wear.values()).size<3) throw Error('Uniform ground cover');
    const error=await device.popErrorScope(); device.destroy();
    return {counts,maxError,transitions,error:error?.message};
  });
  assert.ifError(result.error);
  assert.ok(result.counts[0]>result.counts[1] && result.counts[1]>0);
  assert.equal(result.counts[0],result.counts[2]);
  assert.equal(result.counts[0],result.counts[3]);
  assert.equal(result.counts[0],result.counts[4]);
  assert.ok(result.maxError<0.0001);
  assert.ok(result.transitions.every(n=>n>0));
  console.log('PASS: seeded roots, species, stage, individual, scale and exclusion on deployment and recall',result);
} finally { await browser.close(); server.close(); }
