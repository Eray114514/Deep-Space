import { Matrix4, Vector3 } from 'three';
import { estimateShader, denoiseShader, compositeShader } from './local-transport-wgsl.js';

const diffuseShader = estimateShader();
const add = { operation:'add', srcFactor:'one', dstFactor:'one' };
const additiveHDR = {format:'rgba16float',blend:{color:add,alpha:add}};

export class LocalTransport {
  constructor(pass) {
    this.pass = pass;
    this.layers = new Map();
    this.data = new Float32Array(68);
    this.previousView = new Matrix4();
    this.originShift = new Matrix4();
    this.up = new Vector3();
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
    if (camera===pass.mainCamera && valid) this.previousView.multiply(this.originShift.makeTranslation(
      current.origin.x-previous.origin.x,current.origin.y-previous.origin.y,current.origin.z-previous.origin.z));
    this.previousView.multiply(camera.matrixWorld);
    data.set(this.previousView.elements,32);
    const ground=light?.groundBounce;
    data.set([ground?.r||0,ground?.g||0,ground?.b||0,layer===null ? 0.30 : 0.10],48);
    this.up.copy(light?.worldUp || camera.up).transformDirection(camera.matrixWorldInverse);
    data.set([this.up.x,this.up.y,this.up.z,Number(layer!==null)],52);
    data.set([stride,pass.taps,(inputs.frame.id%8)*0.125,pass.fade],56);
    data.set([previous.jitterPixels.x-current.jitterPixels.x,previous.jitterPixels.y-current.jitterPixels.y,Number(valid),0],60);
    data.set([pass.diffuse ? 0.70 : 0,0,0,0],64);
    gpu.queue.writeBuffer(this.uniforms,0,data);
    const color=world.gpuTexture(target.texture), depth=world.gpuTexture(target.depthTexture).createView();
    const constants={buffer:this.uniforms};
    const encoder=gpu.createCommandEncoder();
    const index=view.index, last=1-index;
    pass.draw(encoder,pass.pipeline('local diffuse gather',diffuseShader,['rgba16float','rgba8unorm']),
      [constants,color.createView(),depth,inputs.drawViews[4],inputs.views[3]],
      [view.raw.createView(),view.guide[index].createView()]);
    pass.draw(encoder,pass.pipeline('local light reprojection',denoiseShader,['rgba16float']),
      [constants,view.raw.createView(),view.guide[index].createView(),view.history[last].createView(),view.guide[last].createView(),
        ...inputs.views],[view.history[index].createView()]);
    const debug=pass.debug==='diffuse';
    const output=debug ? pass.debugTarget(target.width,target.height) : color;
    const code=debug ? compositeShader.replace('sum/max(weights,0.12),0','sqrt(max(vec3f(0),sum/max(weights,0.12))*3.0),1') : compositeShader;
    pass.draw(encoder,pass.pipeline(debug?'local light diagnostic':'local light composite',code,[debug?'rgba8unorm':additiveHDR]),
      [constants,view.history[index].createView(),view.guide[index].createView(),inputs.drawViews[4],inputs.views[3],depth],
      [output.createView()],!debug || layer!==null);
    gpu.queue.submit([encoder.finish()]);
    view.index=last;
    view.lastFrame=inputs.frame.id;
    view.view.copy(camera.matrixWorldInverse);
    view.camera=camera;
    view.epoch=state.epoch;
  }

  release(view) {
    for (const texture of [view.raw,...view.guide,...view.history]) texture.destroy();
  }

  dispose() {
    this.uniforms?.destroy();
    this.uniforms=null;
    for (const view of this.layers.values()) this.release(view);
    this.layers.clear();
  }
}
