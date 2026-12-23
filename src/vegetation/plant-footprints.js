import * as THREE from '../../vendor/three.core.js';
import { turfHeaps, TURF_BOXES, TURF_MARK } from '../ground-feet.js';

const campSites=new WeakMap(), permanentSites=new WeakMap();
const empty=[];

export function updatePlantFootprints(gameplay,planet) {
  if (!planet) return;
  if (gameplay.campPlanet!==planet) { campSites.delete(planet); return; }
  const [east,,north]=gameplay.campAxes;
  const boxes=gameplay.campColliders.filter(c=>c.hw>0 && c.hd>0).map(c=>{
    const cs=Math.cos(c.yaw), sn=Math.sin(c.yaw);
    return {
      entrance: c.walkableTop === true && c.hw >= 3 && c.hd >= 2,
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
  const cached=permanentSites.get(group);
  if (cached?.children===group.children.length) return cached.boxes;
  const boxes=[];
  const up=group.position.clone().normalize();
  function footprint(mesh,m) {
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    const bounds=mesh.geometry.boundingBox, centre=bounds.getCenter(new THREE.Vector3()).applyMatrix4(m);
    const half=bounds.getSize(new THREE.Vector3()).multiplyScalar(0.5);
    const axes=[0,1,2].map(i=>new THREE.Vector3().setFromMatrixColumn(m,i));
    const x=axes[0].clone().projectOnPlane(up);
    if (x.lengthSq()<1e-8) x.copy(axes[2]).projectOnPlane(up);
    x.normalize();
    const z=x.clone().cross(up).normalize();
    const extent=a=>axes.reduce((sum,v,i)=>sum+Math.abs(v.dot(a))*half.getComponent(i),0);
    const hw=extent(x), hd=extent(z);
    // Both wide roofs and tall towers exclude roots at the building's base.
    centre.addScaledVector(up,-centre.clone().sub(group.position).dot(up));
    if (hw>0.15 && hd>0.15) boxes.push({centre,x,z,hw,hd});
  }
  // Accumulate model transforms relative to the planet, before floating-origin
  // subtraction. Use the actual building/landing-pad extents.
  function visit(o,parent) {
    o.updateMatrix();
    const m=parent.clone().multiply(o.matrix);
    if (o.isMesh && o.geometry?.attributes.position) {
      if (o.isInstancedMesh) {
        const instance=new THREE.Matrix4();
        for (let i=0;i<o.count;i++) { o.getMatrixAt(i,instance); footprint(o,instance.premultiply(m)); }
      } else footprint(o,m);
    }
    for (const child of o.children) visit(child,m);
  }
  visit(group,new THREE.Matrix4());
  permanentSites.set(group,{children:group.children.length,boxes});
  return boxes;
}

export function fieldFootprints(field) {
  const camp=campSites.get(field.planet)||empty, site=siteBoxes(field.planet);
  // (the grass near by has the stones about it too, behind the boxes)
  const turf=!field.wood && !field.shrub && field.contactReach!==0 ? turfHeaps.version : 0;
  if (field.coverRevision===field.revision && field.camp===camp && field.site===site && field.turf===turf) return;
  field.coverRevision=field.revision; field.camp=camp; field.site=site; field.turf=turf;
  const boxes=[...camp,...site].filter(b=>b.centre.distanceTo(field.origin)<Math.max(field.radius,field.outlook||0)+600+b.hw+b.hd);
  const stones=turf ? [...turfHeaps.held.values()] : empty;
  const data=new Float32Array((boxes.length+1+stones.length*TURF_BOXES)*12);
  for (let i=0;i<boxes.length;i++) {
    const b=boxes[i], off=i*12;
    b.centre.clone().sub(field.origin).toArray(data,off);
    data[off+3]=b.hw+b.hd+16;
    b.x.toArray(data,off+4); data[off+7]=b.hw;
    b.z.toArray(data,off+8); data[off+11]=b.hd;
  }
  data.set([stones.length,TURF_MARK],boxes.length*12);
  for (let i=0;i<stones.length;i++) {
    const { centre, map }=stones[i], off=(boxes.length+1+i*TURF_BOXES)*12;
    data.set(map,off); centre.clone().sub(field.origin).toArray(data,off);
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
