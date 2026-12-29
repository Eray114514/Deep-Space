import { textureLoader } from '../binary-asset.js';
// Geometry within walking distance. The furrows remain below step height.
// Work in a local frame and sample the rendered soil under each clump.
import * as THREE from 'three';
import { webgpuPort } from '../webgpu/registry.js';
import { randomLane } from './cell-sampling.js';
import { SNAG_KIND } from './tree-country.js';
import { FOLIAGE_DAY, WIND, WIND_AXIS } from '../shaders.js';
import { weatherFilm } from '../weather/precipitation.js';
import { localAir } from './woodland-view.js';
import { topAt } from '../rock-surface.js';

const V = THREE.Vector3, C = THREE.Color, WHITE = new C(1,1,1);
const sample = { normal: new V() }, bed = new Float32Array(4);
const positionNormal = new V(), forward = new V(), across = new V(), mat = new THREE.Matrix4();
const position = new V(), radial = new V(), size = new V(), tint = new C();
const smooth = THREE.MathUtils.smoothstep;
const tau = Math.PI*2;
function material(options) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors:true, roughness:.94, side:THREE.DoubleSide, ...options });
  webgpuPort('standard-material')?.(mat,true,{ wood:true });
  return mat;
}

// Use accumulated surface water, including the drying interval after rain.
// Wet twigs and curled leaves darken in step with the standing tree.
function wetSurface(mat, leaf = false) {
  const water = weatherFilm.uFilm.value.x;
  mat.color.setScalar(1 - water * (leaf ? .22 : .38));
  mat.roughness = .94 * (1 - water * .59);
}

// Fallen leaves: single scanned ones (tools/bake-fallen-leaves.mjs), stalk down,
// and the place of each in their picture: u0, v0, u1, v1. The picture is a
// pattern of a mean of one half; what is laid down brings the colour.
const FALLEN = [[.0645,.0137,.1865,.4863],[.2861,.0137,.4639,.4863],[.5381,.0137,.7129,.4863],[.8027,.0137,.9482,.4863],
  [.0381,.5137,.2129,.9863],[.3115,.5137,.4395,.9863],[.5391,.5137,.7119,.9863],[.8242,.5137,.9268,.9863]];
const LEAF_GAIN = 1.74;
let leafPicture = null;
function fallenLeaves() {
  if (leafPicture || typeof document === 'undefined') return leafPicture;
  leafPicture = textureLoader(THREE.Texture, { show: view => view.altitude < 15 && !!view.planet?.flora }).load('/assets/surfaces/leaf/fallen.webp');
  leafPicture.colorSpace = THREE.SRGBColorSpace;
  leafPicture.flipY = false;
  leafPicture.anisotropy = 4;
  return leafPicture;
}

class Shell {
  positions = [];
  colors = [];
  uvs = [];
  indices = [];
  vertex(p, tint, value) {
    this.positions.push(p.x,p.y,p.z);
    this.colors.push(tint.r*value,tint.g*value,tint.b*value);
    return this.positions.length/3-1;
  }
  textured(p, value, u, v) {
    this.uvs.push(u,v);
    return this.vertex(p,WHITE,value);
  }
  finish() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute(this.positions,3));
    g.setAttribute('color',new THREE.Float32BufferAttribute(this.colors,3));
    if (this.uvs.length) g.setAttribute('uv',new THREE.Float32BufferAttribute(this.uvs,2));
    g.setIndex(this.indices);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

// A leaf that has dried where it lies: folded along its rib, its margins and
// its tip drawn up, each kind its own way.
function leafShape(type) {
  const shell = new Shell(), [u0,v0,u1,v1] = FALLEN[type], half = (u1-u0)/(v1-v0), own = i => randomLane(type*97+13,i);
  const across = 4, along = 5, cup = .10+.34*own(1), lift = .05+.20*own(2), heel = .02+.12*own(3), turn = (own(4)-.5)*.34, bow = (own(5)-.5)*.14;
  for (let j = 0; j <= along; j++) {
    const t = j/along, arch = Math.sin(t*Math.PI);
    for (let i = 0; i <= across; i++) {
      const s = i/across*2-1;
      const a = shell.textured(position.set(t-.45, .009 + Math.abs(s)**1.6*half*cup*(.35+.65*arch) + lift*t**2.6 + heel*(1-t)**2.4 + turn*s*half*(t-.4),
        s*half*(1-.16*cup*Math.abs(s)) + bow*arch), 1-.10*Math.abs(s), u0+(u1-u0)*i/across, v1-(v1-v0)*t);
      if (j && i) shell.indices.push(a-across-2,a-across-1,a,a-across-2,a,a-1);
    }
  }
  return shell.finish();
}
// a spray of narrow pine needles pinned at the heel
function needleShape() {
  const shell = new Shell();
  for (let k = 0; k < 5; k++) {
    const angle = k*2.7;
    for (let j = 0; j <= 2; j++) {
      const t = j/2, arch = Math.sin(t*Math.PI);
      for (let i = -1; i <= 1; i++) {
        const x = t-.45 + Math.abs(i)*.032, z = .019*i + arch*.044;
        const a = shell.vertex(position.set(x*Math.cos(angle)-z*Math.sin(angle),t*t*.08,x*Math.sin(angle)+z*Math.cos(angle)),
          WHITE, i === 0 ? 1.12 : .73+.17*i);
        if (j && i > -1) shell.indices.push(a-4,a-3,a,a-4,a,a-1);
      }
    }
  }
  return shell.finish();
}

export class Drift {
  constructor(planet, origin) {
    this.materials = [material({ map:fallenLeaves(), alphaTest:.5 }),material()];
    this.meshes = [...FALLEN.keys(),FALLEN.length].map(type => {
      const needles = type === FALLEN.length;
      const mesh = new THREE.InstancedMesh(needles ? needleShape() : leafShape(type),this.materials[Number(needles)],needles ? 6144 : 2048);
      mesh.name = 'forest litter '+type;
      mesh.frustumCulled = false;
      mesh.receiveShadow = mesh.castShadow = true;
      mesh.setColorAt(0,tint);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      mesh.position.copy(origin);
      planet.group.add(mesh);
      return mesh;
    });
  }
  clear() {
    for (const mat of this.materials) mat.dispose();
    for (const mesh of this.meshes) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mesh.dispose();
    }
  }
  draw(chart,grove,lod) {
    for (const mat of this.materials) wetSurface(mat, true);
    for (const mesh of this.meshes) mesh.count = 0;
    for (const tile of chart.tiles) if (tile) for (const mark of tile.leaves) {
      const { point,seed,bank } = mark;
      const d = position.copy(point).sub(chart.origin).distanceTo(chart.centre);
      if (d > 8.4) continue;
      const [matte,moss,wear,shade] = grove.sample(point,bed);
      const load = Math.max(0,matte*.9+shade*.5-moss*.54)*(1-wear);
      const bunch = bank ? 5 : Math.min(tile.swamp ? 1 : 6,Math.floor(load*(tile.swamp ? .4 : 4.4)+randomLane(seed,70)*(tile.swamp ? .95 : 1)));
      if (!bunch) continue;
      radial.copy(point).normalize();
      const r = lod.renderedRadiusAt(radial,sample);
      if (r == null || sample.cellSize > 12 || r < grove.planet.seaRadius) continue;
      radial.multiplyScalar(r).sub(chart.origin);
      const n = sample.normal;
      const needle = !bank && grove.conifer(point) > .27;
      // Fallen leaves collect in the root hollows. A few new shoots
      // grow through the drift, heel sunk into the sampled ground.
      const sprout = bank && randomLane(seed,71) < .48;
      for (let k = 0; k < bunch; k++) {
        const draw = i => randomLane(seed,80+k*7+i);
        const kind = draw(0)*FALLEN.length, mesh = this.meshes[needle ? FALLEN.length : Math.floor(kind)], index = mesh.count;
        if (index >= mesh.instanceMatrix.count) continue;
        forward.copy(chart.u).addScaledVector(n,-chart.u.dot(n)).normalize().applyAxisAngle(n,tau*draw(1));
        across.crossVectors(forward,n);
        const length = (.052+.104*draw(2)**1.39)*(1-smooth(d,5.4,8.4));
        if (sprout) {
          const blade = length*1.38;
          forward.addScaledVector(n,.16+1.6*draw(4)).normalize();
          size.set(blade,blade*.82,blade*(.27+.29*draw(5)));
          position.copy(radial).addScaledVector(n,-.014).addScaledVector(forward,blade*.45);
          mat.makeBasis(forward,positionNormal.crossVectors(across,forward),across);
        } else {
          size.set(length,length*(.69+.94*draw(3)),length);
          position.copy(radial).addScaledVector(n,.001+k*.0006)
            .addScaledVector(forward,(draw(4)-.5)*.32).addScaledVector(across,(draw(5)-.5)*.34);
          mat.makeBasis(forward,n,across);
        }
        mesh.setMatrixAt(index,mat.scale(size).setPosition(position));
        const ochre = draw(6);
        tint.setRGB(.042+.173*ochre,.018+.070*ochre,.007+.025*ochre);
        if (kind%1 < .24) tint.setRGB(.074,.064,.017);
        else if (kind%1 > .84) tint.setRGB(.125,.038,.009);
        // (steeped in black water they are brown, and most of the red is gone)
        if (tile.swamp) tint.setRGB(.050+.075*ochre,.027+.034*ochre+(kind%1 < .2 ? .018 : 0),.006+.005*ochre);
        else if (moss > .38 || needle) tint.multiplyScalar(.63);
        if (sprout) tint.setRGB(.045+.062*ochre,.083+.097*ochre,.012+.009*ochre);
        mesh.setColorAt(index,needle ? tint : tint.multiplyScalar(LEAF_GAIN));
        mesh.count++;
      }
    }
    // (before their picture is here, a leaf is a plain square of brown)
    const ready = Boolean(leafPicture?.image);
    for (const mesh of this.meshes) {
      mesh.visible = mesh.count > 0 && (ready || mesh.material === this.materials[1]);
      mesh.position.copy(chart.origin);
      if (mesh.count) {
        mesh.instanceMatrix.clearUpdateRanges();
        mesh.instanceMatrix.addUpdateRange(0,mesh.count*16);
        mesh.instanceColor.clearUpdateRanges();
        mesh.instanceColor.addUpdateRange(0,mesh.count*3);
        mesh.instanceMatrix.needsUpdate = mesh.instanceColor.needsUpdate = true;
      }
    }
  }
}

const off = (p,axis,length) => p.clone().addScaledVector(axis,length);
const loam = new C(.055,.032,.019);
const birch = new C(.156,.151,.117), wood = new C(.061,.067,.046), cap = new C(.245,.105,.032);
function soil(p,lod) {
  p.normalize();
  const r = lod.renderedRadiusAt(p,sample);
  return r != null && sample.cellSize < 28 ? p.multiplyScalar(r) : null;
}

const green = new C(.049,.129,.016), fruit = new C(.32,.021,.009);
const freshWood = new C(.22,.118,.049);

// Low bilberry clumps occupy a few damp, partly lit crown margins. Stems
// share a stool. Their broad leaves shade the fruit below the new shoots.
function berries(shell,grove,t,origin) {
  if (t.variation < .33 || t.entry.kind >= SNAG_KIND) return;
  const up = t.up;
  const axis = new V(Math.abs(up.y)>.93 ? 1 : 0,Math.abs(up.y)>.93 ? 0 : 1,0);
  axis.cross(up).normalize().applyAxisAngle(up,t.yaw);
  const base = off(t.root,axis,Math.min(5,t.entry.width*t.width*.43));
  const [mat,moss,wear,shade] = grove.sample(base,bed);
  if (wear>.18 || mat>.87 || shade<.14 || shade>.9 || moss<.10 && shade<.47) return;
  if (!soil(base,grove.planet.lod) || grove.occupied(base)) return;
  const fade = 1-smooth(base.distanceTo(origin),9,15);
  if (fade < .15) return;
  base.sub(origin).addScaledVector(up,-.018);
  const seed = Math.floor(t.variation*0x7fffffff);
  for (let k=0; k<7; k++) {
    axis.applyAxisAngle(up,2.4);
    const side = new V().crossVectors(up,axis);
    const height = (.24+.24*randomLane(seed,k))*fade;
    const run = (.09+.22*randomLane(seed,11+k))*fade;
    let last;
    for (let j=0; j<8; j++) {
      const f = j/7;
      const p = off(base,up,f*height).addScaledVector(axis,run*(1-(1-f)**2));
      const a = shell.vertex(off(p,side,.004*fade),wood,.74);
      shell.vertex(off(p,side,-.004*fade),wood,1);
      if (j) shell.indices.push(last,last+1,a,a,last+1,a+1);
      last = a;
      if (j<2) continue;
      const leaf = off(p,side,(j%2?1:-1)*.055*fade).addScaledVector(up,.025*fade);
      const mid = p.clone().lerp(leaf,.55);
      const b = shell.vertex(off(mid,axis,.021*fade),green,.79);
      shell.vertex(off(mid,axis,-.021*fade),green,.61);
      shell.vertex(leaf,green,1.34);
      shell.vertex(off(mid,up,.009*fade),green,1.05);
      shell.indices.push(a,b,b+3,b,b+2,b+3,b+2,b+1,b+3,b+1,a,b+3);
      if (j !== 5 || randomLane(seed,24+k)>.74) continue;
      for (let m=0; m<3; m++) {
        const centre = off(p,axis,(m-1)*.015*fade).addScaledVector(up,(m===1?-.024:-.013)*fade);
        const r = .011*fade;
        const c = shell.vertex(off(centre,up,r),fruit,1.27);
        shell.vertex(off(centre,up,-r),fruit,.54);
        for (const dir of [axis,side]) {
          shell.vertex(off(centre,dir,r),fruit,1);
          shell.vertex(off(centre,dir,-r),fruit,.84);
        }
        for (const [a,b] of [[2,4],[4,3],[3,5],[5,2]]) {
          shell.indices.push(c,c+a,c+b,c+1,c+b,c+a);
        }
      }
    }
  }
}

// Raised crumbs of soil around a compacted sole, at most 18 mm high.
function toe(shell,grove,origin,{p,axis,strength}) {
  if (p.distanceToSquared(origin)>12**2) return;
  const up = p.clone().normalize(), side = new V().crossVectors(up,axis);
  for (let i=0; i<17; i++) {
    const s = i*tau/16;
    const a = Math.cos(s)*.141, b = Math.sin(s)*.067;
    const q = off(p,axis,a).addScaledVector(side,b);
    if (!soil(q,grove.planet.lod)) return;
    q.sub(origin);
    const offset = off(new V(),axis,a*.15).addScaledVector(side,b*.27);
    const j = shell.vertex(off(q,up,-.009).sub(offset),loam,.42);
    shell.vertex(off(q,up,.016*strength*Math.sin(1.7*i+.6)),loam,1.3);
    shell.vertex(off(q,up,-.012).add(offset),loam,.74);
    if (i) shell.indices.push(j-3,j,j+1,j-3,j+1,j-2,j-2,j+1,j+2,j-2,j+2,j-1);
  }
}

// Grow a stack from a real occupied column of the log's collision grid.
function brackets(shell,log,origin) {
  const { grid, size } = log.asset.about;
  if (!grid) return;
  const along = size[0] > size[2] ? 0 : 2;
  const decay = log.turn/7;
  // Splinter the exposed end. The contact grid, including its holes,
  // decides where there is still wood for a shard to grow out of.
  for (let i=0; i<10; i++) {
    const sign = log.turn%2 ? 1 : -1;
    const local = new V().setComponent(along,sign*size[along]*(.35+.102*randomLane(log.turn+71,i)));
    local.setComponent(2-along,size[2-along]*(randomLane(log.turn+39,i)-.5)*.49);
    const h = topAt(grid,local.x,local.z);
    if (!Number.isFinite(h) || h*log.tall<.13) continue;
    const p = local.multiplyScalar(log.scale).setY(h*log.tall-.019)
      .applyQuaternion(log.quaternion).add(log.root).sub(origin);
    const f = new V().setComponent(along,sign).applyQuaternion(log.quaternion);
    const side = new V().crossVectors(f,log.up);
    const tip = off(p,log.up,.04+.097*randomLane(log.turn+88,i))
      .addScaledVector(f,.034+.11*randomLane(log.turn+53,i));
    const a = shell.vertex(tip,freshWood,1.12-.33*decay);
    shell.vertex(off(p,f,.026),wood,.7);
    shell.vertex(off(p,side,.019),wood,.86);
    shell.vertex(off(p,side,-.016),wood,.53);
    shell.indices.push(a,a+1,a+2,a,a+3,a+1,a,a+2,a+3);
  }
  for (let group = 0; group < Math.floor(decay*3.99); group++) {
    const at = new V().setComponent(along,size[along]*(randomLane(log.turn+723,group)-.5)*.73);
    const side = (log.turn+group)%2 ? 1 : -1;
    let h = -Infinity;
    for (let i = 10; i >= 0; i--) {
      at.setComponent(2-along,side*size[2-along]*i*.046);
      h = topAt(grid,at.x,at.z);
      if (h*log.tall > .16) break;
    }
    if (h*log.tall <= .16) continue;
    at.multiplyScalar(log.scale).setY(h*log.tall-.055).applyQuaternion(log.quaternion).add(log.root).sub(origin);
    const normal = new V().setComponent(2-along,side).applyQuaternion(log.quaternion);
    const tangent = new V().crossVectors(log.up,normal);
    for (let j = 0; j < 4; j++) {
      const centre = off(at,log.up,-j*.033).addScaledVector(tangent,.055*Math.sin(j*2.37));
      const r = .044+.064*randomLane(log.turn+group,j+7);
      const tip = shell.vertex(centre,cap,.64);
      for (let i = 0; i <= 10; i++) {
        const a = (i-5)*.367;
        const edge = off(centre,normal,Math.cos(a)*r).addScaledVector(tangent,Math.sin(a)*r*1.13);
        const k = shell.vertex(off(edge,log.up,-.012),cap,1.05);
        shell.vertex(off(edge,log.up,-.021),birch,1.58);
        if (i) shell.indices.push(tip,k-2,k,k-2,k-1,k,k,k-1,k+1);
      }
    }
  }
}

// A small planet-anchored volume replenishes upwind as the walker moves.
// The particles receive the same leaf shadows as the litter below.
export class Motes {
  clear() {
    if (!this.mesh) return;
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.dispose();
    this.mesh = null;
  }
  update(grove,camera) {
    const { x:wet,y:rain,z:time } = weatherFilm.uFilm.value;
    const gain = localAir && grove ? FOLIAGE_DAY.value*(1-smooth(rain,.018,.31))*(1-wet*.84) : 0;
    if (gain < .04 || !grove.trees.length) {
      if (this.mesh) this.mesh.visible = false;
      return;
    }
    if (!this.mesh) {
      const mat = new THREE.MeshStandardMaterial({color:0xffe6ac,roughness:.72});
      webgpuPort('standard-material')?.(mat,true,{ wood:true });
      this.mesh = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1),mat,156);
      this.mesh.frustumCulled = false;
      this.mesh.name = 'windborne pollen';
      this.mesh.receiveShadow = true;
      this.flow = new V();
      this.anchor = camera.clone();
      this.time = time;
      grove.planet.group.add(this.mesh);
    }
    const mesh = this.mesh;
    const dt = Math.min(.12,Math.max(0,time-this.time));
    this.time = time;
    this.flow.addScaledVector(WIND_AXIS,dt*(.19+WIND.z*1.12));
    const u = forward.copy(grove.u).normalize(), v = across.copy(grove.v).normalize();
    radial.copy(camera).normalize();
    const wrap = x => x-18*Math.round(x/18);
    if (camera.distanceToSquared(this.anchor) > 36**2) this.anchor.copy(camera);
    const rise = this.anchor.dot(radial)-camera.length();
    const x = this.flow.dot(u)-camera.dot(u), y = this.flow.dot(v)-camera.dot(v);
    mesh.position.copy(camera);
    mesh.count = 0;
    for (let i = 0; i < mesh.instanceMatrix.count; i++) {
      const a = i+grove.planet.intSeed;
      const dx = wrap(x+randomLane(a,0)*18+.24*Math.cos(i+time*.62));
      const dy = wrap(y+randomLane(a,1)*18+.31*Math.sin(i+time*.88));
      const base = randomLane(a,2)*6.8-3.4+rise+.31*Math.cos(time*.91+i*3);
      const dh = base - 6.8*Math.round(base/6.8);
      position.copy(camera).addScaledVector(u,dx).addScaledVector(v,dy);
      const shade = grove.sample(position,bed)[3];
      const d = Math.sqrt(dx*dx+dy*dy+dh*dh);
      const radius = (.002+.009*randomLane(a,3))*gain*(1-smooth(Math.abs(dh),2.6,3.4))*smooth(d,.95,2.1)*(1-smooth(d,5.7,8.9))*smooth(shade,.07,.45);
      if (radius < .001) continue;
      position.sub(camera).addScaledVector(radial,dh);
      mesh.setMatrixAt(mesh.count++,mat.makeScale(radius,radius,radius).setPosition(position));
    }
    mesh.visible = mesh.count > 0;
    mesh.instanceMatrix.needsUpdate = true;
  }
}

export class RootBanks {
  constructor() {
    this.eye = new V(Infinity,0,0);
  }
  clear() {
    if (this.mesh) {
      this.mesh.removeFromParent();
      this.mesh.geometry.dispose();
      this.mesh.material.dispose();
      this.mesh = null;
    }
    this.contact = null;
    this.eye.x = Infinity;
  }
  lift(foot) {
    let rise = 0;
    for (const { p, up, span, height } of this.contact || []) {
      if (p.distanceToSquared(foot) > 1) continue;
      const d = position.copy(foot).sub(p);
      const above = d.dot(up);
      const across = d.addScaledVector(up,-above).length();
      if (across < span) rise = Math.max(rise,height*(1-smooth(across,0,span))-above);
    }
    return Math.min(.48,rise);
  }
  update(grove,camera,damage) {
    if (!grove?.planet.lod?.renderedRadiusAt) return;
    if (this.mesh) wetSurface(this.mesh.material);
    const now = performance.now();
    const moved = this.eye.distanceToSquared(camera) > 3.2**2;
    const changed = this.damage !== damage || this.logs !== grove.logs.length ||
      this.count !== grove.trees.length || this.prints !== grove.prints.length;
    if (this.damage === damage && !moved &&
        (!changed || now-this.last < 350) && !(this.settle && now > this.settle)) return;
    if (moved) this.settle = now + 1400;
    else if (now >= this.settle) this.settle = 0;
    this.eye.copy(camera);
    this.last = now;
    this.damage = damage;
    this.count = grove.trees.length;
    this.logs = grove.logs.length;
    this.prints = grove.prints.length;
    const shell = new Shell();
    this.contact = [];
    this.visible = 0;
    for (const t of grove.trees) {
      const d = camera.distanceTo(t.root);
      if (d > 22 || t.radius < .105) continue;
      if (d < 20) berries(shell,grove,t,camera);
      if (!t.contacts?.length) continue;
      this.visible++;
      for (const contact of t.contacts) if (contact.height > .015) this.contact.push(contact);
    }
    for (const log of grove.logs) if (log.asset.role === 'log' && camera.distanceToSquared(log.root) < 15**2) {
      brackets(shell,log,camera);
    }
    for (const mark of grove.prints) toe(shell,grove,camera,mark);
    const geometry = shell.finish();
    if (this.mesh) {
      this.mesh.geometry.dispose();
      this.mesh.geometry = geometry;
    } else {
      this.mesh = new THREE.Mesh(geometry,material());
      this.mesh.castShadow = this.mesh.receiveShadow = true;
      this.mesh.name = 'forest understory details';
      grove.planet.group.add(this.mesh);
    }
    this.mesh.visible = shell.indices.length > 0;
    wetSurface(this.mesh.material);
    this.mesh.position.copy(camera);
  }
}
