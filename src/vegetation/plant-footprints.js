import * as THREE from 'three';

const campSites=new WeakMap(), permanentSites=new WeakMap();
const empty=[];

export function updatePlantFootprints(gameplay,planet) {
  if (!planet) return;
  if (gameplay.campPlanet!==planet) { campSites.delete(planet); return; }
  const [east,,north]=gameplay.campAxes;
  const boxes=gameplay.campColliders.filter(c=>c.hw>0 && c.hd>0).map(c=>{
    const cs=Math.cos(c.yaw), sn=Math.sin(c.yaw);
    return {
      centre:gameplay.campOriginLocal.clone().addScaledVector(east,c.x).addScaledVector(north,c.z),
      x:east.clone().multiplyScalar(cs).addScaledVector(north,sn),
      z:north.clone().multiplyScalar(cs).addScaledVector(east,-sn), hw:c.hw, hd:c.hd,
    };
  });
  campSites.set(planet,boxes);
}

function siteBoxes(p) {
  if (p.civilizationSite?.anchor!=='surface' || !p.civilizationVisual) return empty;
  const group=p.civilizationVisual;
  let boxes=permanentSites.get(group);
  if (boxes) return boxes;
  boxes=[];
  // Accumulate model transforms relative to the planet, before floating-origin
  // subtraction. Use the actual building/landing-pad extents.
  function visit(o,parent) {
    o.updateMatrix();
    const m=parent.clone().multiply(o.matrix);
    if (o.isMesh && o.geometry?.attributes.position && !o.isInstancedMesh) {
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      const b=o.geometry.boundingBox, centre=b.getCenter(new THREE.Vector3()).applyMatrix4(m);
      const x=new THREE.Vector3().setFromMatrixColumn(m,0), z=new THREE.Vector3().setFromMatrixColumn(m,2);
      const hw=(b.max.x-b.min.x)*x.length()/2, hd=(b.max.z-b.min.z)*z.length()/2;
      if (hw>0.15 && hd>0.15) boxes.push({centre,x:x.normalize(),z:z.normalize(),hw,hd});
    }
    for (const child of o.children) visit(child,m);
  }
  visit(group,new THREE.Matrix4());
  permanentSites.set(group,boxes);
  return boxes;
}

export function fieldFootprints(field) {
  const camp=campSites.get(field.planet)||empty, site=siteBoxes(field.planet);
  if (field.coverRevision===field.revision && field.camp===camp && field.site===site) return;
  field.coverRevision=field.revision; field.camp=camp; field.site=site;
  const boxes=[...camp,...site].filter(b=>b.centre.distanceTo(field.origin)<field.radius+600+b.hw+b.hd);
  const data=new Float32Array(Math.max(boxes.length,1)*12);
  for (let i=0;i<boxes.length;i++) {
    const b=boxes[i], off=i*12;
    b.centre.clone().sub(field.origin).toArray(data,off);
    data[off+3]=b.hw+b.hd+16;
    b.x.toArray(data,off+4); data[off+7]=b.hw;
    b.z.toArray(data,off+8); data[off+11]=b.hd;
  }
  field.boxData=data; field.boxCount=boxes.length;
  field.boxVersion=(field.boxVersion||0)+1;
}

export function excludedRoot(data,count,root,pad) {
  for (let i=0;i<count*12;i+=12) {
    const x=root.x-data[i], y=root.y-data[i+1], z=root.z-data[i+2];
    if (x*x+y*y+z*z>data[i+3]**2) continue;
    if (Math.abs(x*data[i+4]+y*data[i+5]+z*data[i+6])<=data[i+7]+pad &&
        Math.abs(x*data[i+8]+y*data[i+9]+z*data[i+10])<=data[i+11]+pad) return true;
  }
  return false;
}
