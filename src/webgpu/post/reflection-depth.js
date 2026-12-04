import { depthReduction } from './reflection-wgsl.js';

const firstLevel = depthReduction(true);
const nextLevel = depthReduction(false);

export class ReflectionDepth {
  build(pass,encoder,depth) {
    const levels=Math.min(5,1+Math.floor(Math.log2(Math.max(depth.width,depth.height))));
    const align=2**(levels-1);
    const w=align*Math.ceil(depth.width/(2*align));
    const h=align*Math.ceil(depth.height/(2*align));
    if (this.texture?.width!==w || this.texture.height!==h || this.texture.mipLevelCount!==levels) {
      this.dispose();
      this.texture=pass.device.createTexture({label:'local reflection Hi-Z',size:[w,h],mipLevelCount:levels,
        format:'r32float',usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING});
      this.all=this.texture.createView();
      this.mips=Array.from({length:levels},(_,baseMipLevel)=>this.texture.createView({baseMipLevel,mipLevelCount:1}));
    }
    let source=depth.createView();
    for (let i=0;i<levels;i++) {
      const pipeline=i===0 ? pass.pipeline('local reflection depth',firstLevel,['r32float'])
        : pass.pipeline('local reflection depth mip',nextLevel,['r32float']);
      pass.draw(encoder,pipeline,[source],[this.mips[i]]);
      source=this.mips[i];
    }
    return this.all;
  }

  dispose() {
    this.texture?.destroy();
    this.texture=null;
  }
}
