// Preserve metres and the custom department/paint data at the vertex corners.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { Document, NodeIO, VertexLayout } from '@gltf-transform/core';
import { EXTMeshoptCompression } from '@gltf-transform/extensions';
import { MeshoptEncoder } from 'meshoptimizer';
import { stationPanels } from '../station-panels.mjs';

const dir='assets-src/station/build/';
const manifest=JSON.parse(readFileSync(dir+'manifest.json','utf8'));
Object.assign(manifest, JSON.parse(readFileSync(dir+'districts.json','utf8')));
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
  districts:Object.keys(manifest).filter(key=>key.startsWith('District')),
};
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
    const panels=stationPanels(name,data,15,ix);
    const gate=/^([AB]01|Leaf|District)/.test(name);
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
      .setArray(count>65535 ? ix : Uint16Array.from(ix)));
    mesh.addPrimitive(prim);
    scene.addChild(doc.createNode(name).setMesh(mesh));
    triangles+=faces;
  }
  doc.createExtension(EXTMeshoptCompression).setRequired(true)
    .setEncoderOptions({method:EXTMeshoptCompression.EncoderMethod.QUANTIZE});
  const binary=await io.writeBinary(doc);
  console.log(label,triangles,'triangles',Math.round(binary.length/1024),'KiB');
  writeFileSync('assets/station/'+label+'.glb',binary);
}
