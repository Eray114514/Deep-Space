import { InstancedBufferAttribute, DynamicDrawUsage, Vector4 } from 'three';
import { birdModel, gull } from './bird-model.js';
import { birdShader } from './bird-wgsl.js';
import { blend, meshFor } from './field.js';

export class BirdDraw {
  constructor(parent, spec = gull, detail = 2) {
    const shape = birdModel(spec, detail);
    this.max = [144,48,12][detail];
    this.streams = ['origin','along','flight','pose','feet'].map(key=>{
      const a = new InstancedBufferAttribute(new Float32Array(this.max*4),4).setUsage(DynamicDrawUsage);
      shape.setAttribute(key,a);
      return a;
    });
    this.mesh = meshFor(parent, spec.name+'-'+detail,shape,{
      code: birdShader, attributes: Object.keys(shape.attributes).map(k=>[k]),
      layout: [['up','vec4f'],['head','vec4f']],
      state: { depthTest: true, depthWrite: true, cullMode: 'none', blend },
    },{ up:{ value:new Vector4() }, head:{ value:new Vector4(...spec.head,spec.id) } });
    this.count = 0;
  }
  emit(pos, size, dir, bank, phase, beat, wing, alpha, legs, yaw=0, pitch=0, lz=0, ly=0, rz=0, ry=0) {
    if (this.count>=this.max || alpha<=0.002) return;
    const i = this.count++, s = this.streams;
    s[0].setXYZW(i,pos.x,pos.y,pos.z,size);
    s[1].setXYZW(i,dir.x,dir.y,dir.z,bank);
    s[2].setXYZW(i,phase,beat,wing,alpha);
    s[3].setXYZW(i,yaw,pitch,legs,this.transition ?? 0);
    s[4].setXYZW(i,lz,ly,rz,ry);
  }
  finish(up) {
    const m = this.mesh;
    m.visible = this.count>0;
    if (m.visible) {
      m.material.uniforms.up.value.set(up.x,up.y,up.z,0);
      m.geometry.instanceCount = this.count;
      for (const stream of this.streams) stream.needsUpdate = true;
    }
    this.count = 0;
  }
}

export class Plumage {
  constructor(parent,spec) {
    this.parent = parent;
    this.spec = spec;
    this.levels = [];
  }

  level(index) {
    return this.levels[index] ??= new BirdDraw(this.parent,this.spec,index);
  }

  emit(pos,size,dir,bank,phase,beat,wing,alpha,legs,yaw,pitch,lz,ly,rz,ry) {
    const d = pos.length()*this.focal/size;
    const level = d<4.2 ? 2 : d<18 ? 1 : 0;
    const mix = level===2 ? (d-3.1)/1.1 : level===1 ? (d-14)/4 : 0;
    const model = this.level(level);
    model.transition = mix>0 ? mix : 0;
    model.emit(pos,size,dir,bank,phase,beat,wing,alpha,legs,yaw,pitch,lz,ly,rz,ry);
    if (mix>0) {
      const lower = this.level(level-1);
      lower.transition = -mix;
      lower.emit(pos,size,dir,bank,phase,beat,wing,alpha,legs,yaw,pitch,lz,ly,rz,ry);
    }
  }

  finish(up) {
    for (const draw of this.levels) draw?.finish(up);
  }
}
