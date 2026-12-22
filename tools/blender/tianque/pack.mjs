// Preserve metres and the custom department/paint data at the vertex corners.
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { Document, NodeIO, VertexLayout } from '@gltf-transform/core';
import { EXTMeshoptCompression } from '@gltf-transform/extensions';
import { MeshoptEncoder } from 'meshoptimizer';
import { stationPanels } from '../station-panels.mjs';

const dir='assets-src/station/build/';
const manifest=JSON.parse(readFileSync(dir+'manifest.json','utf8'));
await MeshoptEncoder.ready;
const io=new NodeIO()
  .registerExtensions([EXTMeshoptCompression])
  .registerDependencies({'meshopt.encoder':MeshoptEncoder})
  .setVertexLayout(VertexLayout.SEPARATE);
// Split the orbit silhouette from the service decks and berth facades.
// None of the per-part files requires an external texture URL.
mkdirSync('assets/station',{recursive:true});
const packages = {
  crown:['Spindle_Shell','Equator_Shell'],
  orbital:['Works_Shell','Residence_Shell','Passenger_Shell','Capital_Shell','Freight_Shell','A01_Shell','B01_Shell'],
  interchange:['Spindle_Trim'],
  commercial:['Equator_Trim'],
  residential:['Residence_Trim'],
  industrial:['Works_Trim'],
  terminals:['Passenger_Trim','Capital_Trim','Freight_Trim','Train_Trim'],
  a01:['A01_Trim','LeafL_Trim','LeafR_Trim','LeafLockL_Trim','LeafLockR_Trim'],
  b01:['B01_Trim'],
  districts:Object.keys(manifest).filter(key=>key.startsWith('District') && manifest[key][1]),
  kit:Object.keys(manifest).filter(key=>key.startsWith('Kit') && manifest[key][1]),
};
const solid=(v,ix)=>ix.filter((_,k)=>{
  const [a,b,c]=[0,1,2].map(j=>ix[k-k%3+j]*15);
  const p=[0,1,2].map(j=>v[b+j]-v[a+j]), q=[0,1,2].map(j=>v[c+j]-v[a+j]);
  return Math.hypot(p[1]*q[2]-p[2]*q[1],p[2]*q[0]-p[0]*q[2],p[0]*q[1]-p[1]*q[0])>1e-7;
});
for (const [label,entries] of Object.entries(packages)) {
  if (process.argv[2] && !process.argv.slice(2).includes(label)) continue;
  const doc=new Document();
  const scene=doc.createScene('Tianque');
  const buf=doc.createBuffer();
  let triangles=0;
  for (const name of entries) {
    const [count,faces]=manifest[name];
    const mesh=doc.createMesh(name);
    const prim=doc.createPrimitive();
    const raw=readFileSync(dir+name+'.vtx');
    const data=new Float32Array(raw.buffer,raw.byteOffset,count*15);
    const bytes=readFileSync(dir+name+'.idx');
    const ix=new Uint32Array(bytes.buffer,bytes.byteOffset,faces*3);
    const panels=stationPanels(name,data,15,ix,false);
    const gate=/^([AB]01|Leaf|District|Kit)/.test(name);
    // Round to what can be seen, or the low bytes of every float are noise
    // that no codec removes. Slivers lost to it are dropped with their area.
    const grid=gate ? 1024 : 256;
    for (let i=0;i<count*15;i+=15) for (let j=0;j<3;j++) data[i+j]=Math.round(data[i+j]*grid)/grid;
    const whole=solid(data,ix);
    for (const [semantic,start,num] of [['POSITION',0,3],['NORMAL',3,3],['TEXCOORD_0',6,2],['_AXIS',8,4],['_COAT',11,4]]) {
      const dst=start===11 ? new Int16Array(count*4) : start===8 ? new Int8Array(count*4) : new Float32Array(count*num);
      for(let i=0;i<count;i++) for(let j=0;j<num;j++) {
        const value=data[i*15+start+j];
        let encoded=value;
        if(start===11) encoded=Math.round(j===3 ? 1024*value : 32767*value);
        if(start===8) encoded=j===3 ? panels[i] : Math.round(value*127);
        if(start===6) encoded=Math.round(value*(gate ? 2048 : 16))/(gate ? 2048 : 16);
        if(start===3) encoded=Math.round(value*1024)/1024;
        dst[i*num+j]=encoded;
      }
      prim.setAttribute(semantic,doc.createAccessor().setType('VEC'+num).setBuffer(buf).setArray(dst));
    }
    prim.setIndices(doc.createAccessor().setType('SCALAR').setBuffer(buf)
      .setArray(count>65535 ? whole : Uint16Array.from(whole)));
    mesh.addPrimitive(prim);
    scene.addChild(doc.createNode(name).setMesh(mesh));
    triangles+=whole.length/3;
  }
  doc.createExtension(EXTMeshoptCompression).setRequired(true)
    .setEncoderOptions({method:EXTMeshoptCompression.EncoderMethod.QUANTIZE});
  const binary=await io.writeBinary(doc);
  console.log(label,triangles,'triangles',Math.round(binary.length/1024),'KiB');
  writeFileSync('assets/station/'+label+'.glb',binary);
}

// Where every part of the kit stands. A frame is 0 for the fixed hull, 1 for
// the turning ring and 2 + k for ring length k, which repeats around its ring.
if (!process.argv[2] || process.argv.includes('fittings')) {
  const frames=['Spindle','Equator','Works','Passenger','Capital','Freight','A01','B01'].map(name=>[name,0]);
  frames.push(['Residence',1]);
  for (let k=0;existsSync(dir+`District${k}.kit`);k++) frames.push([`District${k}`,k+2]);
  const rows=frames.flatMap(([name,frame])=>{
    const raw=readFileSync(dir+name+'.kit');
    const data=new Float32Array(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.length));
    return Array.from({length:data.length/12},(_,i)=>({frame,data:data.subarray(i*12,i*12+12)}));
  });
  const n=rows.length, file=new ArrayBuffer(4+n*24);
  new Uint32Array(file,0,1)[0]=n;
  const place=new Float32Array(file,4,n*3), turn=new Int16Array(file,4+n*12,n*4), look=new Uint8Array(file,4+n*20,n*4);
  const m=new Matrix4(), q=new Quaternion(), x=new Vector3(), y=new Vector3(), z=new Vector3();
  rows.forEach(({frame,data},i)=>{
    place.set(data.subarray(1,4),i*3);
    x.fromArray(data,4); y.fromArray(data,7); z.crossVectors(x,y);
    q.setFromRotationMatrix(m.makeBasis(x,y,z)).normalize();
    turn.set([q.x,q.y,q.z,q.w].map(v=>Math.round(v*32767)),i*4);
    look.set([data[0],frame,Math.min(255,Math.round(data[10]*100)),Math.min(255,Math.round(data[11]*50))],i*4);
  });
  writeFileSync('assets/station/kit.bin',new Uint8Array(file));
  console.log('kit.bin',n,'fittings',Math.round(file.byteLength/1024),'KiB');
}
