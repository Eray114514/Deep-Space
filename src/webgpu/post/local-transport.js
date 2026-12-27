import { Matrix4, Quaternion, Vector3 } from 'three';
import { estimateShader, denoiseShader, compositeShader } from './local-transport-wgsl.js';
import { ReflectionDepth } from './reflection-depth.js';
import { reflectionWGSL } from './reflection-wgsl.js';
import { woodCharts } from '../../vegetation/understorey-light.js';

const diffuseShader = estimateShader();
const combinedShader = estimateShader(reflectionWGSL);
const diagnosticShader = compositeShader.replace('return vec4f(got,0)','return vec4f(sqrt(abs(got)*4.0),1)');
const add = { operation:'add', srcFactor:'one', dstFactor:'one' };
const additiveHDR = {format:'rgba16float',blend:{color:add,alpha:add}};

export class LocalTransport {
  constructor(pass) {
    this.pass = pass;
    this.layers = new Map();
    this.data = new Float32Array(80);
    this.previousView = new Matrix4();
    this.originShift = new Matrix4();
    this.up = new Vector3();
    this.axis = new Vector3();
    this.turn = new Quaternion();
    this.depthPyramid = new ReflectionDepth();
  }

  allocate(width, height) {
    const gpu=this.pass.device;
    const texture=(label,format)=>gpu.createTexture({label:'local light '+label,format,size:[width,height],
      usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_SRC});
    return {width,height,index:0,lastFrame:-1,view:new Matrix4(),
      raw:texture('estimate','rgba16float'),
      guide:[texture('guide A','rgba8unorm'),texture('guide B','rgba8unorm')],
      history:[texture('history A','rgba16float'),texture('history B','rgba16float')]};
  }

  apply(world,target,camera,inputs,state,layer) {
    const pass=this.pass, gpu=pass.device;
    const stride=pass.stride;
    const width=Math.ceil(target.width/stride), height=Math.ceil(target.height/stride);
    let view=this.layers.get(layer);
    if (!view || view.width!==width || view.height!==height) {
      if (view) this.release(view);
      this.layers.set(layer,view=this.allocate(width,height));
    }
    this.uniforms ??= gpu.createBuffer({label:'local light view',size:this.data.byteLength,
      usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
    const { current, previous }=state, data=this.data;
    const valid=state.valid && view.lastFrame===inputs.frame.previousId && view.camera===camera && view.epoch===state.epoch;
    const light=pass.lightingFrame;
    data.set(camera.projectionMatrix.elements,0);
    data.set(camera.projectionMatrixInverse.elements,16);
    this.previousView.copy(view.view);
    if (camera===pass.mainCamera && valid) this.previousView.multiply(state.groundBefore(this.originShift));
    this.previousView.multiply(camera.matrixWorld);
    data.set(this.previousView.elements,32);
    const ground=light?.groundBounce, air=light?.airOverhead;
    data.set([ground?.r||0,ground?.g||0,ground?.b||0,layer===null ? pass.groundShare : 0.10],48);
    this.up.copy(light?.worldUp || camera.up).transformDirection(camera.matrixWorldInverse);
    data.set([this.up.x,this.up.y,this.up.z,Number(layer!==null)],52);
    data.set([stride,pass.taps,(inputs.frame.id%8)*0.125,pass.fade],56);
    data.set([previous.jitterPixels.x-current.jitterPixels.x,previous.jitterPixels.y-current.jitterPixels.y,Number(valid),air?.r||0],60);
    const reflect=pass.reflections && pass.debug!=='diffuse';
    data.set([pass.diffuse && pass.debug!=='reflection' ? 0.70 : 0,Number(reflect),pass.traceSteps,air?.g||0],64);
    const { uWoodStandU, uWoodStandV, uWoodStand, woodStand }=woodCharts.world;
    this.turn.setFromRotationMatrix(camera.matrixWorldInverse);
    for (const [i,{ value }] of [uWoodStandU,uWoodStandV].entries()) {
      const { x, y, z }=this.axis.copy(value).applyQuaternion(this.turn);
      data.set([x,y,z,value.w],68+4*i);
    }
    // (over the crowns nothing is near enough to be lit here but the ship)
    const among=Math.min(1,Math.max(0,(130-(woodCharts.height ?? 1e4))/70));
    data.set([uWoodStand.value.x,uWoodStand.value.y,among,air?.b||0],76);
    const stands=(uWoodStand.value.x>0 && world.gpuTexture(woodStand.value,true)) || (this.blank ??= gpu.createTexture({
      label:'no stands',format:'r8unorm',size:[1,1],usage:GPUTextureUsage.TEXTURE_BINDING}));
    gpu.queue.writeBuffer(this.uniforms,0,data);
    const color=world.gpuTexture(target.texture), depthImage=world.gpuTexture(target.depthTexture);
    const depth=depthImage.createView();
    const constants={buffer:this.uniforms};
    const encoder=gpu.createCommandEncoder();
    const index=view.index, last=1-index;
    const [, reaction, composition] = inputs.views;
    const resources=[constants,color.createView(),depth,inputs.drawViews[4],inputs.views[3],composition,reaction];
    if (reflect) resources.push(this.depthPyramid.build(pass,encoder,depthImage,color,reaction,composition),inputs.drawViews[5],
      this.depthPyramid.cone,this.depthPyramid.sampler);
    resources.push(stands.createView());
    pass.draw(encoder,pass.pipeline(reflect?'local diffuse and reflection':'local diffuse gather',
      reflect?combinedShader:diffuseShader,['rgba16float','rgba8unorm']),resources,
      [view.raw.createView(),view.guide[index].createView()]);
    pass.draw(encoder,pass.pipeline('local light reprojection',denoiseShader,['rgba16float']),
      [constants,view.raw.createView(),view.guide[index].createView(),view.history[last].createView(),view.guide[last].createView(),
        ...inputs.views],[view.history[index].createView()]);
    const debug=!!pass.debug;
    const output=debug ? pass.debugTarget(target.width,target.height) : color;
    const code=debug ? diagnosticShader : compositeShader;
    pass.draw(encoder,pass.pipeline(debug?'local light diagnostic':'local light composite',code,[debug?'rgba8unorm':additiveHDR]),
      [constants,view.history[index].createView(),view.guide[index].createView(),inputs.drawViews[4],inputs.views[3],depth,inputs.drawViews[5]],
      [output.createView()],!debug || layer!==null);
    gpu.queue.submit([encoder.finish()]);
    view.index=last;
    view.lastFrame=inputs.frame.id;
    view.view.copy(camera.matrixWorldInverse);
    view.camera=camera;
    view.epoch=state.epoch;
  }

  prewarm() {
    const pass = this.pass;
    const reflect = pass.reflections && pass.debug !== 'diffuse';
    const debug = !!pass.debug;
    const tasks = [
      pass.prewarmPipeline(reflect ? 'local diffuse and reflection' : 'local diffuse gather',
        reflect ? combinedShader : diffuseShader, ['rgba16float', 'rgba8unorm']),
      pass.prewarmPipeline('local light reprojection', denoiseShader, ['rgba16float']),
      pass.prewarmPipeline(debug ? 'local light diagnostic' : 'local light composite',
        debug ? diagnosticShader : compositeShader, [debug ? 'rgba8unorm' : additiveHDR]),
    ];
    if (reflect) tasks.push(this.depthPyramid.prewarm(pass));
    return Promise.all(tasks);
  }

  release(view) {
    for (const texture of [view.raw,...view.guide,...view.history]) texture.destroy();
  }

  dispose() {
    this.uniforms?.destroy();
    this.uniforms=null;
    this.blank?.destroy();
    this.blank=null;
    this.depthPyramid.dispose();
    for (const view of this.layers.values()) this.release(view);
    this.layers.clear();
  }
}
