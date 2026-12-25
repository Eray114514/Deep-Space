// A red wall faces a tilted receiver. Read the actual half-resolution transport
// history, including a cut and a fully reactive frame. No display transform.
import assert from 'node:assert/strict';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';

const {server,port}=await startServer(0);
const browser=await launchWebGPUHardwareBrowser();
try {
  const page=await browser.newPage();
  await page.route('**/transport-fixture',route=>route.fulfill({contentType:'text/html',
    body:'<script type="importmap">{"imports":{"three":"/vendor/three.module.js","three/webgpu":"/vendor/three.webgpu.js"}}</script>'}));
  await page.goto(`http://127.0.0.1:${port}/transport-fixture`);
  const result=await page.evaluate(async () => {
    const T=await import('three/webgpu');
    const {IndirectLight}=await import('/src/webgpu/post/indirect-light.js');
    const {surfaceCodec}=await import('/src/webgpu/world/lighting-surface.js');
    const {TemporalInputs}=await import('/src/webgpu/world/temporal-inputs.js');
    const {woodCharts}=await import('/src/vegetation/understorey-light.js');
    const renderer=new T.WebGPURenderer({reversedDepthBuffer:true});
    await renderer.init();
    const gpu=renderer.backend.device;
    gpu.pushErrorScope('validation');
    const camera=new T.PerspectiveCamera(60,1,0.1,100);
    renderer._updateCamera(camera);camera.updateProjectionMatrix();camera.updateMatrixWorld();
    const target=new T.RenderTarget(97,95,{type:T.HalfFloatType,depthTexture:new T.DepthTexture(97,95,T.FloatType)});
    renderer.setRenderTarget(target);renderer.clear();
    const world={gpuTexture:t=>t.onGpu ?? renderer.backend.get(t).texture};
    const light=new IndirectLight(renderer,{diffuse:true,reflections:true});
    light.mainCamera=camera;light.fade=1;
    light.lightingFrame={worldUp:new T.Vector3(0,1,0),groundBounce:new T.Color().setRGB(0,0.18,0)};
    const inputs=new TemporalInputs(gpu), j=new T.Vector2();
    const uniforms=gpu.createBuffer({size:48,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
    const shader=gpu.createShaderModule({code:surfaceCodec+`
      struct Fixture { scene: vec4f, surface: vec4f, metal: vec4f }
      @group(0) @binding(0) var<uniform> fixture: Fixture;
      @vertex fn vs(@builtin(vertex_index) i:u32)->@builtin(position) vec4f {
        return vec4f(vec2f(f32((i<<1u)&2u),f32(i&2u))*2.0-1.0,0,1);
      }
      struct Outputs { @location(0) color:vec4f,@location(1) motion:vec2f,@location(2) reactive:f32,
        @location(3) composition:f32,@location(4) tag:f32,@location(5) surface:vec2u,@location(6) env:u32,@builtin(frag_depth) z:f32 }
      @fragment fn fs(@builtin(position) pix:vec4f)->Outputs {
        let wall=pix.x>55.0;
        let u=fixture.scene;
        let n=normalize(select(vec3f(fixture.surface.y,0,0.435),vec3f(-0.88,0,0.475),wall));
        let z=select(u.z,u.w,wall);
        let material=vec2u(pack4x8unorm(vec4f(octEncode(n),fixture.surface.x,select(fixture.metal.x,0.12,wall))),0xffffffffu);
        let masks = vec2f(u.y) + select(vec2f(0), fixture.surface.zw, wall);
        return Outputs(vec4f(select(vec3f(0),vec3f(u.x,0,0),wall),1),vec2f(0),masks.x,masks.y,z,material,packRadiance(vec3f(0,0,0.05)),z);
      }`});
    inputs.begin(target.width,target.height,false,j,true);
    const fixture=gpu.createRenderPipeline({layout:'auto',vertex:{module:shader,entryPoint:'vs'},fragment:{module:shader,
      entryPoint:'fs',targets:['rgba16float',...inputs.formats].map(format=>({format}))},
      depthStencil:{depthWriteEnabled:true,depthCompare:'always',format:world.gpuTexture(target.depthTexture).format}});
    const bindings=gpu.createBindGroup({layout:fixture.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:uniforms}}]});
    const pose={origin:new T.Vector3(),jitterPixels:j};
    const depth=d=>new T.Vector3(0,0,-d).applyMatrix4(camera.projectionMatrix).z;
    const sample=async (donor,mask,valid,reflection=false,roughness=0.17,normalX=0.90,receiverDepth=3,donorMasks=[0,0],metal=0.12)=>{
      light.diffuse=!reflection;light.reflections=reflection;
      inputs.begin(target.width,target.height,valid,j,true);
      gpu.queue.writeBuffer(uniforms,0,new Float32Array([donor,mask,depth(receiverDepth),depth(3.65),roughness,normalX,...donorMasks,metal,0,0,0]));
      const enc=gpu.createCommandEncoder();
      const p=enc.beginRenderPass({colorAttachments:[world.gpuTexture(target.texture).createView(),...inputs.drawViews]
        .map(view=>({view,loadOp:'clear',storeOp:'store',clearValue:[0,0,0,0]})),
        depthStencilAttachment:{view:world.gpuTexture(target.depthTexture).createView(),depthLoadOp:'clear',depthClearValue:0,depthStoreOp:'store'}});
      p.setPipeline(fixture);p.setBindGroup(0,bindings);p.draw(3);p.end();gpu.queue.submit([enc.finish()]);
      light.apply(world,target,camera,inputs,{current:pose,previous:pose,valid,epoch:1,groundBefore:m=>m.identity()},null);
      const view=light.transport.layers.get(null);
      const img=view.history[1-view.index], pitch=256*Math.ceil(img.width*8/256);
      const read=gpu.createBuffer({size:pitch*img.height,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
      const copy=gpu.createCommandEncoder();
      copy.copyTextureToBuffer({texture:img},{buffer:read,bytesPerRow:pitch},[img.width,img.height]);gpu.queue.submit([copy.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      const values=new Float16Array(read.getMappedRange());
      let red=0,green=0,blue=0,minBlue=0,sure=0,unsure=9;
      for(let y=8;y<40;y++) for(let x=15;x<27;x++){
        const idx=y*pitch/2+x*4;
        red=Math.max(red,values[idx]);green=Math.max(green,values[idx+1]);blue=Math.max(blue,values[idx+2]);
        minBlue=Math.min(minBlue,values[idx+2]);
        sure=Math.max(sure,values[idx+3]);unsure=Math.min(unsure,values[idx+3]);
      }
      read.destroy();
      return {red,green,blue,minBlue,sure,unsure};
    };
    const bounce=await sample(2,0,false),masked=await sample(0,1,true),cut=await sample(0,0,false);
    const glossy=await sample(2,0,false,true),matte=await sample(2,0,false,true,0.98);
    const miss=await sample(2,0,false,true,0.17,-0.90);
    await sample(2,0,false);
    const revealed=await sample(0,0,true,false,0.17,0.90,1.5);
    // At a half-turn of the view, the same receiver has the opposite
    // screen-space normal. A real normal change at fixed view must reject it.
    await sample(2,0,false);
    const changedNormal=await sample(0,0,true,false,0.17,-0.90);
    await sample(2,0,false);
    camera.rotation.z=Math.PI;
    camera.updateMatrixWorld();
    const rolled=await sample(0,0,true,false,0.17,-0.90);
    camera.rotation.z=0;
    camera.updateMatrixWorld();
    const excluded = [];
    for (const reflection of [false, true]) {
      for (const donorMasks of [[1,0], [0,1]]) {
        excluded.push(await sample(2,0,false,reflection,0.35,0.90,3,donorMasks));
      }
    }
    // Water keeps the light it mirrors, and in alpha, over one, how sure that is.
    const water=await sample(2,0,false,true,0.17,0.90,3,[0,0],1/255);
    const still=await sample(2,0,false,true,0.17,-0.90,3,[0,0],1/255);
    // Under a closed roof the ground has little light to throw back; from high over it, or in the open, all of it.
    const chart=gpu.createTexture({format:'r8unorm',size:[1,1],usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST});
    gpu.queue.writeTexture({texture:chart},new Uint8Array([255]),{},[1,1]);
    const {world:wood}=woodCharts;
    wood.uWoodStandU.value.set(0,0,0,0.5);wood.uWoodStandV.value.set(0,0,0,0.5);
    wood.uWoodStand.value.set(1,0,0,0);wood.woodStand.value={onGpu:chart};
    woodCharts.height=2;const roofed=await sample(0,0,false);
    woodCharts.height=400;const above=await sample(0,0,false);
    wood.uWoodStand.value.set(0,0,0,0);
    const validation=(await gpu.popErrorScope())?.message;
    return {bounce,masked,cut,glossy,matte,miss,revealed,changedNormal,rolled,excluded,water,still,roofed,above,validation};
  });
  console.log(result);
  assert.ifError(result.validation);
  assert.ok(result.bounce.red>0.015 && result.bounce.green>0.005 && result.bounce.blue===0);
  assert.equal(result.masked.red,0);
  assert.equal(result.cut.red,0);
  const kept=result.roofed.green/result.cut.green;
  assert.ok(kept>0.10 && kept<0.25, `a closed roof leaves ${kept} of the light off the ground`);
  assert.equal(result.above.green,result.cut.green);
  assert.equal(result.revealed.red,0);
  assert.equal(result.changedNormal.red,0);
  assert.ok(result.rolled.red>0.002 && result.rolled.red<=0.004, 'retain only clamped light on a camera roll');
  for (const sample of result.excluded) assert.equal(sample.red, 0);
  assert.ok(result.masked.green>0.005 && result.cut.green>0.005);
  assert.ok(result.glossy.red>0.02 && result.glossy.minBlue< -0.005);
  assert.equal(result.matte.red,0);
  assert.equal(result.matte.minBlue,0);
  assert.equal(result.miss.red,0);
  assert.equal(result.miss.minBlue,0);
  assert.ok(result.water.red>0.2 && result.water.sure>1.2 && result.water.sure<=2 && result.water.minBlue===0);
  assert.ok(result.water.unsure>=1 && result.still.red===0 && result.still.sure===1);
} finally {
  await browser.close();
  server.close();
}
