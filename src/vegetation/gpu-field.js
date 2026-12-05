import * as THREE from 'three';
import { Scatter } from '../scatter.js';
import { FarFlora } from '../farflora.js';
import { GROW } from '../shaders.js';
import { SurfaceCells } from './surface-cells.js';
import { fieldFootprints } from './plant-footprints.js';
import { vegetationDisturbance } from './disturbance.js';
import { fieldSpecies } from './field-species.js';
import { VegetationFrame } from '../vegetation-frame.js';
import { makeRng } from '../rng.js';
import { buildMeadowPatch, matchMeadowColor, meadowBreed } from './procgen/meadow.js';

const delta=new THREE.Vector3();
const reach={near:160,mid:430,far:1580,horizon:Infinity,grassNear:16,grassMid:48,grassFar:Infinity,grassWide:Infinity,shrub:Infinity};
const white=new THREE.Color(1,1,1);

function publish(field,mesh,camera,kind,density,index=0) {
  const tier=mesh.userData.vegetationKind;
  const stride=kind===2 && !field.shrub ? 1 : field.stride;
  const cells=field.prefix(reach[tier],camera);
  const source=mesh.plantField??={field,kind,stride,index};
  source.count=cells*stride*stride; source.density=density;
  // The resident CPU mesh only describes the vertex layout. Its instance
  // count gates collection; the GPU writes the actual count into indirect args.
  mesh.count=Number(source.count>0);
  mesh.position.copy(field.origin);
  mesh.visible=mesh.count>0;
}

export class GpuScatter extends Scatter {
  constructor(options) {
    super(options);
    this.profile=options.profile;
    this.field=new SurfaceCells(false,this.profile.grassReach);
    this.field.lodScale=this.profile.lodScale;
    this.field.stride=30;
    // Shrubs have their own field and so their own render origin.
    this.shrubField=new SurfaceCells(false,this.profile.shrubReach,true);
    this.shrubFrame=new VegetationFrame();
    // Blades are planted out to grassReach. From a ship that ring is a small
    // disc on a bare plain, so the meadow carries on past it as broad patches,
    // one to a metre and a half: the same sward, drawn for the distance.
    this.wideField=new SurfaceCells(false,this.profile.grassWideReach);
    this.wideField.stride=6;
    this.wideField.margin=54;
    this.wideField.contactReach=0;
    this.wideField.inner=this.profile.grassReach*0.8;
    this.wideFrame=new VegetationFrame();
  }

  setPlanet(planet) {
    super.setPlanet(planet);
    if (!planet) return;
    const flora=this.flora;
    flora.grassWide??=matchMeadowColor(buildMeadowPatch(makeRng(planet.seed+':meadow-v2-wide'),meadowBreed(planet),'wide',
      {flower:null,accent:null,tint:[1,1,1]}),flora.grass.userData.meadowColor);
    this.addGrass(planet,'grassWide',flora.grassWide,this.wideFrame).setColorAt(0,white);
  }

  update(planet,camera,alt,budget=this.streamBudgetMs) {
    if (planet!==this.planet) this.setPlanet(alt<8000 ? planet : null);
    if (!this.planet) return;
    this.suspended=alt>700;
    if (this.suspended) { this.hideAll(); return; }
    const f=this.field;
    f.update(planet,camera,budget);
    fieldFootprints(f);
    if (!this.frame.origin.equals(f.origin)) this.frame.setOrigin(f.origin);
    this.frame.syncInteractions(planet.bodyId||planet.seed);
    this.frame.uniforms.uScatterCam.value.copy(camera).sub(f.origin);
    this.frame.uniforms.uScatterFade.value.set(0,0);
    GROW.value=1;
    const s=this.shrubField;
    s.lodScale=f.lodScale; s.focalScale=f.focalScale;
    s.update(planet,camera,budget*0.5);
    fieldFootprints(s);
    if (!this.shrubFrame.origin.equals(s.origin)) this.shrubFrame.setOrigin(s.origin);
    this.shrubFrame.syncInteractions(planet.bodyId||planet.seed);
    this.shrubFrame.uniforms.uScatterCam.value.copy(camera).sub(s.origin);
    this.shrubFrame.uniforms.uScatterFade.value.set(0,0);
    const w=this.wideField;
    w.lodScale=f.lodScale; w.focalScale=f.focalScale;
    w.update(planet,camera,budget*0.5);
    fieldFootprints(w);
    if (!this.wideFrame.origin.equals(w.origin)) this.wideFrame.setOrigin(w.origin);
    this.wideFrame.syncInteractions(planet.bodyId||planet.seed);
    this.wideFrame.uniforms.uScatterCam.value.copy(camera).sub(w.origin);
    this.wideFrame.uniforms.uScatterFade.value.set(0,0);
    for (const [kind,mesh] of Object.entries(this.meshes)) {
      if (kind==='shrub') publish(s,mesh,camera,2,this.profile.shrub);
      else if (kind==='grassWide') publish(w,mesh,camera,0,this.grassDensity*this.profile.grass);
      else publish(f,mesh,camera,0,this.grassDensity*this.profile.grass);
    }
  }

  debugStats() {
    const counts={};
    for (const [kind,m] of Object.entries(this.meshes)) if (kind.startsWith('grass')) {
      m.sampleVegetation=true; counts[kind]=m.visible ? m.vegetationDrawn||0 : 0;
    }
    return {counts,total:Object.values(counts).reduce((a,b)=>a+b,0),origin:this.field.origin.toArray(),
      pending:Boolean(this.planet && !this.suspended && this.field.job),cachedCells:this.field.cache.size,signature:this.field.cells[0]?.seed||0};
  }
}

export class GpuFarFlora extends FarFlora {
  constructor(options) {
    super(options);
    this.field=new SurfaceCells(true,options.profile.treeReach);
    this.field.lodScale=options.profile.lodScale;
    this.field.variants=options.profile.variants;
    this.density*=options.profile.tree;
  }

  speciesForField(planet) { return fieldSpecies(planet,this.field.variants); }

  pending() { return Number(Boolean(this.planet && !this.suspended && this.field.job)); }

  update(planet,camera,alt,budget=this.streamBudgetMs) {
    if (planet!==this.planet) this.setPlanet(alt<26000 ? planet : null);
    if (!this.planet) return;
    this.suspended=alt>16000;
    if (this.suspended) { for (const m of this.meshes) m.visible=false; return; }
    const f=this.field;
    f.update(planet,camera,budget);
    fieldFootprints(f);
    this.origin.copy(f.origin); this.cameraLocal.copy(camera);
    this.uCamL.value.copy(camera).sub(f.origin); this.uAltK.value=1;
    this.uniforms.uRevealTime.value=0;
    const phase=this.origin.x*0.37+this.origin.z*0.29;
    this.uniforms.uTreeWindPhase.value.set(phase%(2*Math.PI),phase*1.67%(2*Math.PI));
    vegetationDisturbance.copyRelative(this.uniforms.uDistPos.value,this.uniforms.uDistData.value,this.origin,planet.bodyId||planet.seed);
    this.displayDensity+=Math.sign(this.displayDensityTarget-this.displayDensity)*Math.min(0.02,Math.abs(this.displayDensityTarget-this.displayDensity));
    for (const {meshes} of this.tiers) meshes.forEach((m,index)=>publish(f,m,camera,1,this.density*this.displayDensity,index));
  }

  resolveTrees(walk) {
    if (this.planet!==walk.planet || !this.field.cells.length) return;
    const foot=walk.posLocal.clone().addScaledVector(delta.copy(walk.posLocal).normalize(),-walk.eyeHeight);
    const density=this.density*this.displayDensity;
    if (!this.queryCentre || foot.distanceToSquared(this.queryCentre)>4 ||
        this.queryRevision!==this.field.revision || this.queryBoxes!==this.field.boxVersion || this.queryDensity!==density) {
      (this.queryCentre??=new THREE.Vector3()).copy(foot);
      this.queryRevision=this.field.revision; this.queryBoxes=this.field.boxVersion; this.queryDensity=density;
      this.trunks=this.field.nearby(foot,6,1,density,this.tiers[0].meshes.length);
      this.trunkSpecies=this.speciesForField(this.planet);
    }
    for (const plant of this.trunks) {
      if (vegetationDisturbance.scars.some(s=>s.fell>0.6 && s.center.distanceToSquared(plant.root)<(s.radius*0.7)**2)) continue;
      delta.copy(walk.posLocal).sub(plant.root);
      const height=delta.dot(plant.up);
      if (height<0 || height>8*plant.height) continue;
      delta.addScaledVector(plant.up,-height);
      // the trunk as it was grown, and the walker's own shoulders: a sapling
      // is brushed past, an old ash is walked around
      const distance=delta.length(), r=0.3+(this.trunkSpecies[plant.species]?.trunkRadius ?? 0.3)*plant.width;
      if (distance>0 && distance<r) walk.posLocal.addScaledVector(delta,(r-distance)/distance);
    }
  }

  debugStats() {
    const levels={};
    for (const {tier,meshes} of this.tiers||[]) {
      levels[tier.name]=0;
      for (const m of meshes) { m.sampleVegetation=true; levels[tier.name]+=m.visible ? m.vegetationDrawn||0 : 0; }
    }
    return {...this.metrics,pending:this.pending(),cachedTiles:this.field.cache.size,activeTiles:this.field.cells.length,
      instances:Object.values(levels).reduce((a,b)=>a+b,0),levels,origin:this.origin.toArray(),sortLag:0,
      variants:this.field.variants,extraSpeciesBuildMs:this.planet?.flora?.fieldTrees?.buildMs||0};
  }
}
