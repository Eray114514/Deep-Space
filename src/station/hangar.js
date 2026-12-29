import * as THREE from 'three';
import { A01, DISPATCH } from './port.js';
import { freightLoad } from './freight.js';
import { finishAssembly, stageAssembly } from './assembly.js';

const n = new THREE.Vector3();
const u = new THREE.Vector3();
const v = new THREE.Vector3();
const p = new THREE.Vector3();

// The baked colour is radiance in linear space. Render on the same station
// pass as the bulkhead so the open door is an ordinary depth discontinuity.
export function fitHangar(mesh,finish) {
  const g=mesh.geometry;
  const {color,position,normal}=g.attributes;
  const kind=mesh.material.name==='Emit' ? -14 : mesh.material.name==='Deck' ? -13 : -12;
  const axis=new Float32Array(position.count*3);
  const coat=new Float32Array(position.count*4);
  const uv=new Float32Array(position.count*2);
  for (let i=0;i<position.count;i++) {
    n.fromBufferAttribute(normal,i);
    p.fromBufferAttribute(position,i);
    u.set(0,1,0);
    if (Math.abs(n.y)>.94) u.set(0,0,1);
    u.cross(n).normalize();
    v.crossVectors(n,u);
    u.toArray(axis,i*3);
    uv[i*2]=p.dot(u);
    uv[i*2+1]=p.dot(v);
    coat[i*4]=color.getX(i);
    coat[i*4+1]=color.getY(i);
    coat[i*4+2]=color.getZ(i);
    coat[i*4+3]=kind;
  }
  g.setAttribute('aAxis',new THREE.BufferAttribute(axis,3));
  g.setAttribute('aCoat',new THREE.BufferAttribute(coat,4));
  g.setAttribute('uv',new THREE.BufferAttribute(uv,2));
  g.deleteAttribute('color');
  mesh.material.dispose();
  mesh.material=finish;
  mesh.position.set(A01.x,A01.y,A01.z);
  mesh.userData.hall=true;
  return mesh;
}

// The existing industrial catalogue uses material groups. Merge their
// static colour and room irradiance into one stream for the two cargo aisles.
export function fitCargo(finish,library,visibility) {
  return finishAssembly(cargoSteps(finish,library,visibility));
}

export function loadCargo(finish,library,visibility) {
  return stageAssembly(cargoSteps(finish,library,visibility));
}

function* cargoSteps(finish,library,visibility) {
  const pos=[],norm=[],colour=[],indices=[],finishes=[],prints=[];
  const point=new THREE.Vector3(), no=new THREE.Vector3(), tint=new THREE.Color(), vertex=new THREE.Color();
  const normalTransform=new THREE.Matrix3();
  const boxes=new THREE.Box3();
  let lift=0;
  const add=(name,x,z,yaw,seed)=>{
    const vehicle=name==='forklift' ? lift++ : 0;
    const item=freightLoad(name,seed,library) ?? library.create(name,{seed});
    item.rotation.y=yaw;
    boxes.setFromObject(item);
    item.position.set(x,A01.sill-boxes.min.y+.003,z);
    item.updateMatrixWorld();
    item.traverse(o=>{
      if (!o.isMesh || o.material.transparent || !o.geometry.attributes.normal) return;
      const g=o.geometry,base=pos.length/3, a=g.attributes;
      const paint=o.material.color || new THREE.Color(.3,.31,.32);
      if (o.userData.print) prints.push([base,a.uv,o.userData.print,vehicle]);
      if (o.material.finish) finishes.push([base,base+a.position.count,-12+o.material.finish]);
      normalTransform.getNormalMatrix(o.matrixWorld);
      for (let i=0;i<a.position.count;i++) {
        point.fromBufferAttribute(a.position,i).applyMatrix4(o.matrixWorld);
        no.fromBufferAttribute(a.normal,i).applyNormalMatrix(normalTransform);
        tint.copy(paint);
        if (a.color) tint.multiply(vertex.fromBufferAttribute(a.color,i));
        const light=.23+.28*Math.max(0,no.y)+.11*Math.max(0,-Math.sign(x)*no.x);
        tint.multiplyScalar(light*(.47+.53*Math.min(1,(point.y-A01.sill)*1.5)));
        pos.push(point.x,point.y,point.z);
        norm.push(no.x,no.y,no.z);
        colour.push(tint.r,tint.g*.96,tint.b*.93);
      }
      if (g.index) for (const i of g.index.array) indices.push(base+i);
      else for (let i=0;i<a.position.count;i++) indices.push(base+i);
    });
  };
  const manifest=['tarp_cargo','ibc_tote','crate_stack','cable_reel','pallet_stack','gas_cylinders','toolbox_cart'];
  for (const s of [-1,1]) for (let i=0;i<4;i++) {
    yield;
    const z=-192-6.28*i, id=i+(s>0?4:0);
    if (id===2 || id===5) add('forklift',s*9.68,z,s*.17,id+5);
    else {
      add(manifest[id%7],s*9.14,z+1.06,s*.045,id+43);
      add(manifest[(id+3)%7],s*9.37,z-.95,-s*.05,id+37);
      add('crate_stack',s*11.31,z-.31,s*.05,id+64);
    }
  }
  for (const s of [-1,1]) {
    yield;
    add('forklift',s*43.2,-142+s*5,s*.51,225+s);
    for (let i=0;i<8;i++) {
      yield;
      add(manifest[(i+3+s)%7],s*(43+3*(i%2)),-125+Math.floor(i/2)*15-i%2,-.08*s,i+42);
    }
  }
  library.dispose();
  yield;
  // Faces of the two dispatch consoles from hangar/store.py. The two
  // electronic panels lie just inside the chamfer around the glass.
  const firstScreen=pos.length/3;
  if (visibility) {
    const mask=finish.uniforms.freightShade.value;
    const floor=visibility.subarray(firstScreen+8);
    if (floor.length!==mask.image.data.length) throw new Error('Rebake the A01 freight visibility map');
    mask.image.data.set(floor);
    mask.needsUpdate=true;
    for (let i=0;i<firstScreen;i++) {
      const shade=visibility[i]/255;
      colour[3*i]*=shade;
      colour[3*i+1]*=shade;
      colour[3*i+2]*=shade;
    }
  }
  for (const x of [DISPATCH.x,-14.83]) {
    const i=pos.length/3;
    for (const [s,t] of [[1,-1],[-1,-1],[-1,1],[1,1]]) {
      pos.push(x+s*.693,DISPATCH.y+t*.385,DISPATCH.z);
      norm.push(0,0,-1);
      colour.push(1,1,1);
    }
    indices.push(i,i+1,i+2,i,i+2,i+3);
  }
  const g=new THREE.BufferGeometry();
  for (const [name,values] of [['position',pos],['normal',norm],['color',colour]]) {
    g.setAttribute(name,new THREE.Float32BufferAttribute(values,3));
  }
  g.setIndex(indices);
  const mesh=new THREE.Mesh(g,new THREE.MeshBasicMaterial());
  mesh.name='Freight / A01';
  yield;
  fitHangar(mesh,finish);
  const {aCoat,uv}=g.attributes;
  for (const [start,end,kind] of finishes) {
    for (let i=start;i<end;i++) aCoat.setW(i,kind);
  }
  for (const [start,source,row,vehicle] of prints) {
    for (let i=0;i<source.count;i++) {
      aCoat.setW(start+i,row);
      const u=.004+source.getX(i)*.992,v=.018+source.getY(i)*.964;
      if (row===19) uv.setXY(start+i,(u+vehicle%2)*.5,(v+1-Math.floor(vehicle/2))*.5);
      else uv.setXY(start+i,u,v);
    }
  }
  for (let i=0;i<8;i++) {
    aCoat.setW(firstScreen+i,i<4?12:14);
    const right=i%4===1 || i%4===2;
    uv.setXY(firstScreen+i,right ? .999 : .001,i%4>1 ? .996 : .004);
  }
  return mesh;
}
