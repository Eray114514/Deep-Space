// Three soft projected silhouettes of the actual flight mesh at the parked
// wing sweep. Re-run after pack-ship.mjs if the exterior changes.
import {NodeIO} from '@gltf-transform/core';
import {EXTMeshoptCompression} from '@gltf-transform/extensions';
import {MeshoptDecoder} from 'meshoptimizer';
import sharp from 'sharp';
import {VACUUM_SWEEP_DEG} from '../../../src/halcyon/ship/ships/halcyon.js';
import {GEAR_GROUND_Y} from '../../../src/ship-landing.js';

await MeshoptDecoder.ready;
const io=new NodeIO().registerExtensions([EXTMeshoptCompression])
  .registerDependencies({'meshopt.decoder':MeshoptDecoder});

const root=(await io.read('assets/halcyon/halcyon.glb')).getRoot();
const size=1024, px=size/64;
const pixels=Buffer.alloc(size*size*3);
// Share the parked pose with the dispatch instrument, including deployed
// wings. The nearest upper surface supplies contour lines and depth.
const relief=new Float32Array(size*size);

for (const [channel,sx,sz] of [[0,0,0],[1,.557,.36],[2,-.44,.47]]) {
  const values=Buffer.alloc(size*size);
  // Conservatively cover small triangles along the outer edges.
  function tri(p,a,b,c,heights) {
    const x=p[a], y=p[a+1], u=p[b]-x, v=p[b+1]-y, r=p[c]-x, s=p[c+1]-y;
    const det=u*s-r*v;
    if (det===0) return;
    const x0=Math.max(0,Math.floor(Math.min(x,x+u,x+r)));
    const x1=Math.min(size-1,Math.ceil(Math.max(x,x+u,x+r)));
    const y0=Math.max(0,Math.floor(Math.min(y,y+v,y+s)));
    const y1=Math.min(size-1,Math.ceil(Math.max(y,y+v,y+s)));
    for(let j=y0;j<=y1;j++) for(let i=x0;i<=x1;i++) {
      if(channel && values[j*size+i]) continue;
      const ca=((i-x)*s-(j-y)*r)/det, cb=((j-y)*u-(i-x)*v)/det;
      if(ca>=0 && cb>=0 && ca+cb<=1) {
        const index=j*size+i;
        values[index]=255;
        if (!channel) relief[index]=Math.max(relief[index],
          (1-ca-cb)*heights[a/2]+ca*heights[b/2]+cb*heights[c/2]);
      }
    }
  }
  for(const node of root.listNodes()) {
    const name=node.getName();
    if (!/^(exterior$|wing-|cockpit$|gear-|louver-)/.test(name)) continue;
    const yaw=name.startsWith('wing')?(name.endsWith('port')?1:-1)*VACUUM_SWEEP_DEG*Math.PI/180:0;
    const co=Math.cos(yaw),si=Math.sin(yaw);
    const [tx,ty,tz]=node.getTranslation();
    for(const primitive of node.getMesh().listPrimitives()) {
      const a=primitive.getAttribute('POSITION');
      const p=new Float32Array(2*a.getCount());
      const heights=new Float32Array(a.getCount());
      const point=[];
      for(let i=0;i<a.getCount();i++) {
        const [x,y,z]=a.getElement(i,point);
        const h=y+ty-GEAR_GROUND_Y;
        heights[i]=h;
        p[2*i]=size/2+px*(-tx-x*co-z*si+sx*h);
        p[2*i+1]=size/2+px*(-tz-z*co+x*si+sz*h);
      }
      const ix=primitive.getIndices()?.getArray();
      if(ix) for(let j=0;j<ix.length;j+=3) tri(p,2*ix[j],2*ix[j+1],2*ix[j+2],heights);
      else for(let j=0;j<p.length;j+=6) tri(p,j,j+2,j+4,heights);
    }
  }
  const blurred=await sharp(values,{raw:{width:size,height:size,channels:1}}).greyscale()
    .blur([18,4,9][channel]).raw().toBuffer();
  for(let i=0;i<values.length;i++) pixels[3*i+channel]=blurred[i];
}
await sharp(pixels,{raw:{width:size,height:size,channels:3}})
  .png().toFile('assets/station/pad-shadow.png');
const plan=Buffer.alloc(size*size*4);
for(let i=size;i<relief.length-size;i++) {
  const y=relief[i];
  if(y<=0) continue;
  const ridge=Math.max(Math.abs(y-relief[i-1]),Math.abs(y-relief[i+1]),
    Math.abs(y-relief[i-size]),Math.abs(y-relief[i+size]));
  const iso=Math.abs(y*1.5-Math.round(y*1.5))<.055;
  const tone=Math.min(1,.058+y*.055+Math.min(.87,ridge*1.21)+(iso?.25:0));
  plan.set([18+167*tone,54+185*tone,73+182*tone,255],i*4);
}
await sharp(plan,{raw:{width:size,height:size,channels:4}}).rotate(180).resize(512)
  .png().toFile('assets/station/halcyon-plan.png');
