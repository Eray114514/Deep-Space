import { FeatherDraw } from './feather-draw.js';
import { birdShader } from './bird-wgsl.js';

const quantize = x=>Math.round(Math.max(0, Math.min(1,x))*4095);
export const encodePair = (x,y)=>quantize(x)+4096*quantize(y);

export class Plumage extends FeatherDraw {
  constructor(parent,spec) {
    super(parent,spec.name,96,birdShader(spec));
    this.spec = spec;
    this.focal = 1;
  }

  emit(pos,size,dir,bank,phase,beat,wing,alpha,legs,yaw=0,pitch=0,lz=0,ly=0,rz=0,ry=0,id,incline=0,cant=0) {
    if (alpha<=0.002) return;
    // A planted bird has no flight bank. Use this channel above 3 radians
    // for the two contact angles. Both are clamped below 0.34 radians.
    if (incline!==0 || cant!==0) bank = 4+encodePair(incline+0.5,cant+0.5);
    const d = pos.length()*this.focal/size;
    const level = d<5 ? 2 : d<19 ? 1 : 0;
    this.request(level);
    if (d>=19 && d<29) this.request(1);
    if (d>=5 && d<8) this.request(2);
    const lod = this.levels[level] ? level : this.levels[1] ? 1 : this.levels[0] ? 0 : 2;
    if (!this.levels[lod]) return;
    const mix = level===2 ? (d-3.6)/1.4 : level===1 ? (d-14)/5 : 0;
    const fade = lod===level && mix>0 && this.levels[lod-1] ? mix : 0;
    const face = encodePair(yaw/6+0.5,pitch/3+0.5);
    const posture = encodePair(wing,legs);
    const left = encodePair(lz/0.32+0.5,ly/0.32+0.5);
    const right = encodePair(rz/0.32+0.5,ry/0.32+0.5);
    this.put(lod,id,pos,size,dir,bank,phase,beat,alpha,fade,face,posture,left,right);
    if (fade>0) this.put(lod-1,id,pos,size,dir,bank,phase,beat,alpha,-fade,face,posture,left,right);
  }
}
