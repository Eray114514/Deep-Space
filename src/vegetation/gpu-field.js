import * as THREE from 'three';
import { Scatter } from '../scatter.js';
import { FarFlora } from '../farflora.js';
import { GROW } from '../shaders.js';
import { SurfaceCells } from './surface-cells.js';
import { tallestForm } from './tree-form.js';
import { fieldFootprints } from './plant-footprints.js';
import { cellCountry } from './cell-sampling.js';
import { vegetationDisturbance } from './disturbance.js';
import { fieldSpecies } from './field-species.js';
import { nursery, treesGrown } from './tree-nursery.js';
import { RAIN_KIND, pickedKind } from './tree-lanes.js';
import { VegetationFrame } from '../vegetation-frame.js';
import { makeRng } from '../rng.js';
import { buildMeadowPatch, SWARDS } from './procgen/meadow.js';
import { buildSwardBand, swardLook } from './procgen/sward-band.js';
import { buildPlumePatch } from './procgen/plume-grass.js';
import { TREE_LOD } from './tree-lod.js';
import { GRASS_LOD, grassReach } from './grass-lod.js';
import { CanopyAtlas } from './canopy-atlas.js';
import { WoodlandFloor } from './woodland-floor.js';
import { forestFields } from './grove.js';
import { SNAP, UPROOT, strikeLane } from './tree-strikes.js';
import { ScrubContact } from './scrub-contact.js';
import { DistantTrees } from '../webgpu/world/distant-trees.js';
import { DistantScrub } from '../webgpu/world/distant-scrub.js';
import { SCRUB_KINDS, growsScrub } from './scrub-country.js';
import { shrubEntries } from './tree-species.js';

const delta=new THREE.Vector3();
const _walkUp=new THREE.Vector3();
const _walkFoot=new THREE.Vector3();
const _segDir=new THREE.Vector3();
const _segClosest=new THREE.Vector3();
const _plateUp=new THREE.Vector3(), _plateSide=new THREE.Vector3(), _plateAxis=new THREE.Vector3();
const easeScale=(value,target)=>value==null ? target : value+Math.max(-0.006,Math.min(0.006,target-value));
// Shrubs hand over to their coarse mesh between these many metres (times the lens).
const SHRUB_HANDOVER=[38,52];
// Where the card has sown the scrub to the horizon (distant-scrub.js), the metres
// out to which the field plants any, and to which its own are drawn.
const NEAR_SCRUB=[140,260], HANDED_SCRUB=150;
const reach={horizon:Infinity,
  grassPalm:grassReach(GRASS_LOD.palm),grassHand:grassReach(GRASS_LOD.hand),grassNear:grassReach(GRASS_LOD.near),grassMid:grassReach(GRASS_LOD.mid),grassFar:grassReach(GRASS_LOD.end[1]),grassBand:Infinity,grassWide:Infinity,grassCrest:Infinity,shrub:SHRUB_HANDOVER[1]*2.2,shrubFar:Infinity};
const white=new THREE.Color(1,1,1);
// The levels a patch is grown at and what flora calls the mesh of each. The leaves within
// reach (procgen/hand-blades.js) come on top of them once they are grown: ripen.
const GRASS_LEVELS=[['grassNear','grass'],['grassMid','grassMid'],['grassFar','grassFar']];
// What a mesh of grass draws, as the planting shader is told (config.w in
// vegetation-placement-wgsl.js): 16 and the number of its sort, silver grass
// after all of SWARDS; whether there is silver grass to leave room for; and
// whether it is drawn only where the line of sight grazes the ground; and whether
// it is strips of the sward, whatever sort of grass it is.
const SILVER=16+SWARDS.length, WITH_SILVER=64, SKYLINE=128, STRIPS=256;
// Half the room each level of it gets: what the widest lens sees (78 degrees, 21:9)
// where nothing else grows. Plants past the room there is would come and go.
const SILVER_ROOM={grassPalm:400,grassHand:1100,grassNear:2048,grassMid:8192,grassFar:16384,grassBand:16384,grassWide:16384,grassCrest:8192};
// Which countries a field's cells hold, and from bit 3 whether any has silver
// grass (plumeShare in plume-sward-wgsl.js: the deepest of the sward).
function survey(field) {
  if (field.surveyed!==field.revision) {
    field.surveyed=field.revision;
    field.country=field.cells.reduce((all,{data})=>all|cellCountry(data[7])|(Math.max(data[11],data[15],data[19],data[23])>0.61 ? 8 : 0),0);
  }
  return field.country;
}
// The strips of a sward, as high and of the colour of the leaves they stand for.
function swardStrips(planet,name,patch) {
  const look=swardLook(patch), strip=(tier)=>buildSwardBand(makeRng(planet.seed+':'+name+'-'+tier),tier,look.height);
  return {look,grassBand:strip('far'),grassWide:strip('wide'),grassCrest:strip('crest')};
}
// Which shrubs a mesh draws: the kind, and which of so many individuals of it
const shrubPick=(kind,variant=0,variants=1)=>kind|variant<<3|variants<<5;

// (strips stand twice as far apart as the leaves they take over from)
const strideOf=(field,tier)=>tier==='grassBand' ? field.stride/2 : field.stride;
const roomFor=(field,mesh,stride=field.stride)=>Math.min(field.most(reach[mesh.userData.vegetationKind])*stride*stride,mesh.userData.plantCapacity*2);
function publish(field,mesh,camera,kind,density,index=0) {
  const tier=mesh.userData.vegetationKind;
  const stride=kind===2 && !field.shrub ? 1 : strideOf(field,tier);
  const rain = pickedKind(index) >= RAIN_KIND;
  let range = reach[tier];
  if (kind === 1 && tier !== 'horizon') {
    // Bound the *dispatch* with the tallest possible individual of
    // this species and stage, using the same lens as the GPU. Keep the
    // full jitter, terrain margin and the cell padding in field.prefix.
    // A shadow cascade never needs a longer range than the camera.
    const height = tallestForm(pickedKind(index));
    const scale = THREE.MathUtils.clamp(mesh.userData.treeHeight * height * (field.treeFocalScale || 1) / TREE_LOD.ref,
      TREE_LOD.min,TREE_LOD.max);
    const lod = field.treeLodScale || field.lodScale || 1;
    range = mesh.userData.lodRange[1] * lod * scale * 1.15;
  }
  const cells=field.prefix(kind === 1 ? range + 40 : range,camera);
  const source=mesh.plantField??={field,kind,stride,index};
  source.count=cells*stride*stride; source.density=density;
  // a mesh of rainforest trees has nothing to draw where no cell this near has
  // rainforest in it, nor a temperate one in the heart of a rainforest
  if (kind===1) {
    source.room=field.treeRoom(index,density,cells);
    if ((rain ? field.rainFirst : field.temperateFirst) >= cells) source.count=0;
    else if (tier === 'horizon') {
      // The picture shadow vertex shader rejects every root beyond
      // shadowReach, including its full per-tree fade. Colour keeps the
      // entire field, and the GPU still selects individual trees at the rim.
      source.shadowCount = Math.min(source.count, field.pictureShadowCells * stride * stride);
    } else {
      const extent = camera.distanceTo(field.origin) + range;
      if (field.abovePlantRange(cells,camera,range)
          || (tier === 'near' && field.outsideNearTrees(cells,camera,range))
          || !field.hasTreeGroup(index,cells,density,extent)) source.count=0;
    }
  } else if (field.abovePlantRange(cells,camera,Math.min(range,field.radius))) {
    source.count=0;
  } else if (kind===0) {
    // (room for all of it at once, not for twice as much every few frames)
    mesh.userData.plantRoom??=roomFor(field,mesh,stride);
  } else if (kind===2) {
    source.room=source.count && field.scrubRoom(index&7,cells);
    if (!source.room) source.count=0;
  }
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
    this.floor=new WoodlandFloor();
    this.scrub=new ScrubContact();
    this.field.lodScale=this.profile.lodScale;
    this.grassBudget=1;
    this.field.stride=30;
    // Shrubs have their own field and so their own render origin.
    this.shrubField=new SurfaceCells(false,this.profile.shrubReach,true);
    this.shrubField.shrubDensity=this.profile.shrub;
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
    // Keep the high-density field intact. A coarser grid only supplies
    // silhouettes where the line of sight grazes the ground.
    this.crestField=new SurfaceCells(false,this.wideField.radius*2.08);
    this.crestField.size=22;
    this.crestField.stride=5;
    this.crestField.margin=76;
    this.crestField.contactReach=0;
    this.crestField.inner=this.wideField.radius*0.81;
    this.crestFrame=new VegetationFrame();
  }

  clear() {
    this.shrubField?.prefetch?.stop();
    if (this.shrubField) this.shrubField.prefetch=null;
    this.floor?.clear();
    this.scrub?.clear();
    super.clear();
  }

  setPlanet(planet) {
    super.setPlanet(planet);
    if (!planet) return;
    this.shrubField.radius=growsScrub(planet) ? THREE.MathUtils.clamp(this.profile.shrubReach*0.5,...NEAR_SCRUB) : this.profile.shrubReach;
    // Let the terrain take over the broad crowns at this preset's reach.
    const terrain=planet.terrainMaterial?.userData.wgslWorld;
    if (terrain) terrain.meadowReach=this.wideField.radius;
    const flora=this.flora;
    this.unripe=[[this.meshes.grassNear,flora]];
    // Past the leaves the sward is strips of it at every distance.
    flora.bands??=swardStrips(planet,'band',flora.grass);
    this.addStrips(planet,flora.bands,{grassBand:STRIPS,grassWide:STRIPS,grassCrest:STRIPS|1});
    const {shrub,shrubFar}=this.meshes;
    for (const mesh of [shrub,shrubFar]) mesh.userData.pick=shrubPick(0);
    if (!growsScrub(planet)) {
      // a strange world's scrub is of a few individuals, one as common as another
      const entries=shrubEntries(flora.trees,nursery.detail);
      entries.forEach((entry,k)=>{
        const pick=shrubPick(0,k,entries.length);
        if (!k) { shrub.userData.pick=shrubFar.userData.pick=pick; return; }
        for (const [kind,geometry] of [['shrub',entry.geometries.near],['shrubFar',entry.geometries.far]]) {
          const mesh=this.addShrub(planet,kind,geometry,entry);
          mesh.setColorAt(0,white);
          mesh.name+=':'+entry.name+k;
          mesh.userData.pick=pick;
          this.meshes[kind+':'+entry.name+k]=mesh;
        }
      });
      Object.assign(this.meshes,{shrub,shrubFar});
      return;
    }
    // Each individual of every other kind of shrub is a mesh of its own at both levels
    for (const entry of shrubEntries(flora.trees,nursery.detail)) {
      const pick=shrubPick(SCRUB_KINDS.indexOf(entry.name),entry.variant,entry.variants);
      if (entry===flora.trees.shrub) continue;
      for (const [kind,geometry] of [['shrub',entry.geometries.near],['shrubFar',entry.geometries.far]]) {
        const mesh=this.addShrub(planet,kind,geometry,entry);
        mesh.setColorAt(0,white);
        mesh.name+=':'+entry.name+entry.variant;
        mesh.userData.pick=pick;
        this.meshes[kind+':'+entry.name+entry.variant]=mesh;
      }
    }
    Object.assign(this.meshes,{shrub,shrubFar});
    // A temperate world's cells say whose country they are, and each sort of
    // grass that has some is a mesh of its own at all walking levels.
    flora.swards??=SWARDS.map(({breed,tone})=>breed && buildMeadowPatch(makeRng(planet.seed+':meadow-v3'),breed,'near',
      {flower:null,accent:null,tint:[1,1,1]},flora.grass.userData.meadowColor.map((v,k)=>v*tone[k])));
    for (const [tier,level] of GRASS_LEVELS) {
      const first=this.meshes[tier];
      first.userData.sward=16;
      flora.swards.forEach((set,k)=>{
        if (!set) return;
        const mesh=this.addGrass(planet,tier,set[level]);
        mesh.setColorAt(0,white);
        mesh.userData.sward=16+k;
        mesh.userData.needs=SWARDS[k].needs;
        mesh.userData.plantCapacity*=0.5;
        this.meshes[tier+':'+SWARDS[k].breed]=mesh;
        if (tier==='grassNear') this.unripe.push([mesh,set]);
      });
      this.meshes[tier]=first;
    }
    // Silver grass has meshes of its own at every distance the meadow is planted to.
    const mean=flora.grass.userData.meadowColor, rng=(name)=>makeRng(planet.seed+':silver-'+name);
    flora.silver??=buildPlumePatch(rng('near'),'near',mean);
    flora.silverBands??=swardStrips(planet,'silver-band',flora.silver.grass);
    for (const mesh of Object.values(this.meshes)) {
      const tier=mesh.userData.vegetationKind;
      if (tier.startsWith('grass')) mesh.userData.sward=(mesh.userData.sward ?? Number(tier==='grassCrest'))|WITH_SILVER;
    }
    for (const [tier,level] of GRASS_LEVELS) {
      const first=this.meshes[tier], mesh=this.addGrass(planet,tier,flora.silver[level]);
      mesh.setColorAt(0,white);
      mesh.userData.sward=SILVER|WITH_SILVER;
      mesh.userData.needs=8;
      mesh.userData.plantCapacity=SILVER_ROOM[tier];
      this.meshes[tier+':silver']=mesh; this.meshes[tier]=first;
      if (tier==='grassNear') this.unripe.push([mesh,flora.silver]);
    }
    const strips=SILVER|WITH_SILVER|STRIPS;
    for (const mesh of this.addStrips(planet,flora.silverBands,{grassBand:strips,grassWide:strips,grassCrest:strips|SKYLINE},':silver')) {
      mesh.userData.needs=8;
      mesh.userData.plantCapacity=SILVER_ROOM[mesh.userData.vegetationKind];
    }
  }

  // Grow the leaves within reach, a few milliseconds of them to a frame on the way down, and
  // put them before the near mesh of their sort. Until then that goes on to one's feet.
  ripen(planet,until) {
    while (this.unripe.length && performance.now()<until) {
      const [near,set]=this.unripe[0];
      if (!set.leaves && !set.hand) { this.unripe.shift(); continue; }
      if (!set.leaves) {
        const {done,value}=set.hand.next();
        if (!done) continue;
        set.leaves=value; set.hand=null;
      }
      const {sward,needs}=near.userData;
      ['grassPalm','grassHand'].forEach((tier,k)=>{
        const mesh=this.addGrass(planet,tier,set.leaves[k]);
        mesh.setColorAt(0,white);
        Object.assign(mesh.userData,{sward,needs});
        if (needs===8) mesh.userData.plantCapacity=SILVER_ROOM[tier];
        mesh.renderOrder=k-2;   // (before all they stand in front of)
        const {plumes}=set.leaves[k].userData;
        if (plumes) {
          // (alone, for they are full of holes, and leaves without any are the cheaper)
          const own=this.addGrass(planet,tier,plumes);
          own.setColorAt(0,white);
          Object.assign(own.userData,mesh.userData);
          this.meshes[tier+':heads']=own;
        }
        delete this.meshes[tier];
        this.meshes[tier+':'+(sward ?? 0)]=mesh;
      });
      near.userData.within=GRASS_LOD.hand;
      this.unripe.shift();
    }
  }

  // The strips of one sward for all three distances they are drawn at.
  addStrips(planet,{look,...bands},swards,name='') {
    return ['grassBand','grassWide','grassCrest'].map((tier)=>{
      const first=this.meshes[tier], frame=tier==='grassWide' ? this.wideFrame : tier==='grassCrest' ? this.crestFrame : this.frame;
      const held=this.meshes.grassFar, mesh=this.addGrass(planet,tier==='grassBand' ? 'grassFar' : tier,bands[tier],frame);
      if (tier==='grassBand') {
        this.meshes.grassFar=held; mesh.userData.vegetationKind=tier; mesh.userData.plantCapacity=16384;
        held.userData.plantCapacity=16384;   // (which now end where the strips have taken over)
      }
      mesh.name='scatter:'+tier+name;
      mesh.material.color.setRGB(...look.mean);
      mesh.setColorAt(0,white);
      mesh.userData.sward=swards[tier];
      if (name) this.meshes[tier]=first;
      this.meshes[tier+name]=mesh;
      return mesh;
    });
  }

  addMesh(planet,kind,geometry,material,frame) {
    // (portScatter picks the shader before the mesh is made)
    if (geometry.userData.band) material.userData.swardBand=true;
    if (geometry.attributes.bladeSide) material.userData.handBlades=geometry.userData.heads ? 2 : 1;
    return super.addMesh(planet,kind,geometry,material,frame);
  }

  update(planet,camera,alt,budget=this.streamBudgetMs) {
    // Give the near programs their own lead after the distant canopy.
    if (planet !== this.planet) this.setPlanet(planet && alt < 80000 && treesGrown(planet) ? planet : null);
    if (!this.planet) return;
    // which of the two draws a shrub, as with the trees (GpuFarFlora.update)
    const beyond=forestFields.get(planet)?.scrub;
    if (beyond) beyond.cut=0;
    // The near patch already extends to the eye until hand-sized blades replace it.
    if (this.profile.fineBlades !== false && this.unripe.length) this.ripen(planet,performance.now()+(alt<60 ? 6 : 2));
    const deadline=performance.now()+budget;
    const ascending=alt>this.previousAltitude;
    this.previousAltitude=alt;
    this.suspended=alt>700;
    if (this.suspended) {
      // Stage the two largest scans during approach. They used to sort
      // both whole discs on the same frame at 700 m. Do not warm the
      // contact grid or submit geometry until the usual visibility gate.
      if (alt<1400) {
        const approaching=alt<1160 && !ascending;
        this.shrubField.update(planet,camera,approaching ? budget*0.5 : budget);
        if (approaching) {
          this.warmCrest=alt>960 || !this.warmCrest;
          const field=this.warmCrest ? this.crestField : this.wideField;
          field.update(planet,camera,Math.max(budget*0.12,deadline-performance.now()),true);
        }
      }
      this.hideAll();
      if (alt<1400 && !ascending) this.expect();
      return;
    }
    const f=this.field;
    // Resolution changes and governor steps must not change the whole meadow
    // on one frame. Only the distant field is allowed to lose plants.
    const target=f.lodScale*Math.sqrt(f.focalScale||1);
    f.grassScale=easeScale(f.grassScale,Math.min(1.6,target));
    f.grassBudget=easeScale(f.grassBudget,this.grassBudget);
    this.wideField.grassBudget=f.grassBudget;
    // From cruise the small blade field is entirely below the visibility
    // volume. Continue warming it, but let the visible patches, scrub and
    // terrain spend the foreground budget. Require a second full blade
    // radius above even the highest root, and restore the whole grant on
    // descent well before placement could submit the first blade.
    const overhead=f.planet===planet && f.cells.length && alt>2*f.radius+90
      && f.abovePlantRange(f.cells.length,camera,2*f.radius+90);
    // Four producers share one grant. Preserve progress in each even
    // when an indivisible contact cell crosses its slice. Unused time
    // goes to the next visible field, without shrinking any footprint.
    const slice=(weight,floor)=>Math.max(budget*floor,(deadline-performance.now())*weight);
    f.update(planet,camera,overhead ? Math.min(budget*0.15,0.22) : budget*0.45);
    f.alignGrass(camera,alt);
    fieldFootprints(f);
    if (!this.frame.origin.equals(f.origin)) this.frame.setOrigin(f.origin);
    this.frame.syncInteractions(planet.bodyId||planet.seed);
    this.frame.uniforms.uScatterCam.value.copy(camera).sub(f.origin);
    this.frame.uniforms.uScatterFade.value.set(0,0);
    GROW.value=1;
    const s=this.shrubField;
    s.lodScale=f.lodScale; s.focalScale=f.focalScale;
    s.update(planet,camera,slice(0.40,0.12));
    if (beyond) beyond.cut=THREE.MathUtils.clamp(s.standing-20,0,HANDED_SCRUB);
    s.handed=beyond?.standing>s.radius+60 ? beyond.cut : 0;
    fieldFootprints(s);
    if (!this.shrubFrame.origin.equals(s.origin)) this.shrubFrame.setOrigin(s.origin);
    this.shrubFrame.syncInteractions(planet.bodyId||planet.seed);
    this.shrubFrame.uniforms.uScatterCam.value.copy(camera).sub(s.origin);
    this.shrubFrame.uniforms.uScatterFade.value.set(0,0);
    const [from,to]=SHRUB_HANDOVER.map((metres)=>metres*Math.min(2,Math.max(0.7,(s.lodScale||1)*(s.focalScale||1))));
    this.shrubFrame.uniforms.uScatterBlend.value.set(from,to);
    // (a plant's own grain moves its turn by up to a quarter of the band)
    this.shrubSpans??={shrub:[0,0],shrubFar:[0,1e15]};
    this.shrubSpans.shrub[1]=to*1.25-from*0.25; this.shrubSpans.shrubFar[0]=from*1.25-to*0.25;
    const w=this.wideField;
    w.lodScale=f.lodScale; w.focalScale=f.focalScale;
    w.update(planet,camera,slice(0.67,0.12));
    w.alignGrass(camera,alt);
    fieldFootprints(w);
    if (!this.wideFrame.origin.equals(w.origin)) this.wideFrame.setOrigin(w.origin);
    this.wideFrame.syncInteractions(planet.bodyId||planet.seed);
    this.wideFrame.uniforms.uScatterCam.value.copy(camera).sub(w.origin);
    this.wideFrame.uniforms.uScatterFade.value.set(0,0);
    const c=this.crestField;
    c.update(planet,camera,slice(1,0.08));
    fieldFootprints(c);
    if (!this.crestFrame.origin.equals(c.origin)) this.crestFrame.setOrigin(c.origin);
    this.crestFrame.uniforms.uScatterCam.value.copy(camera).sub(c.origin);
    for (const mesh of Object.values(this.meshes)) {
      const tier=mesh.userData.vegetationKind, field=tier==='grassWide' ? w : tier==='grassCrest' ? c : f;
      // a sort of grass that has no country about here is not looked for
      if (mesh.userData.needs && !(mesh.userData.needs&survey(field))) { mesh.count=0; mesh.visible=false; continue; }
      if (tier.startsWith('shrub')) {
        mesh.userData.lodRange=this.shrubSpans[tier];
        if (tier==='shrubFar') mesh.userData.cascadeCasterMin=this.shrubSpans.shrubFar[0]*0.8;
        publish(s,mesh,camera,2,s.shrubDensity,mesh.userData.pick);
      }
      else publish(field,mesh,camera,0,this.grassDensity*this.profile.grass,mesh.userData.sward ?? Number(tier==='grassCrest'));
    }
  }

  // On the way down the renderer is told what is about to come into view, and
  // makes room for a little of it on every frame (VegetationDraws.reserve).
  expect() {
    const country=survey(this.wideField)|survey(this.crestField);
    for (const mesh of Object.values(this.meshes)) {
      const {vegetationKind:tier,needs}=mesh.userData;
      if (!tier.startsWith('grass') || (needs && !(needs&country))) continue;
      const field=tier==='grassWide' ? this.wideField : tier==='grassCrest' ? this.crestField : this.field;
      mesh.userData.plantRoom??=roomFor(field,mesh,strideOf(field,tier));
      mesh.visible=true;
    }
  }

  debugStats() {
    const counts={};
    for (const [kind,m] of Object.entries(this.meshes)) if (kind.startsWith('grass')) {
      m.sampleVegetation=true; counts[kind]=m.visible ? m.vegetationDrawn||0 : 0;
    }
    return {counts,total:Object.values(counts).reduce((a,b)=>a+b,0),origin:this.field.origin.toArray(),
      pending:Boolean(this.planet && !this.suspended && (this.field.job || this.wideField.job || this.crestField.job)),
      cachedCells:this.field.cache.size,signature:this.field.cells[0]?.seed||0};
  }
}

// Where the card has sown the woods to the horizon, the field plants only the
// trees that need more than a picture, or to cast a shadow or be walked into:
// metres out to which it does, and to which its own are drawn.
const NEARBY=1800, HANDED=1480;

export class GpuFarFlora extends FarFlora {
  constructor(options) {
    super(options);
    this.stands = new CanopyAtlas();
    this.profile=options.profile;
    this.treeReach=options.profile.treeReach;
    this.field=new SurfaceCells(true,this.treeReach);
    this.field.lodScale=options.profile.lodScale;
    this.field.variants=options.profile.variants;
    // how many pixels a voxel of a plant may be wide
    this.voxelSize=options.profile.lodScale<0.85 ? 1.5 : options.profile.lodScale<0.95 ? 1.25 : 1;
    nursery.detail=this.field.variants>2 ? 'full' : 'lean';
    this.density*=options.profile.tree;
    // The governor changes LOD scale only. This is the upper bound used
    // by both the GPU placement pass and CPU trunk queries.
    this.field.rootDensity=this.density;
  }

  clear() {
    if (this.planet) forestFields.delete(this.planet);
    this.stands?.clear();
    this.field?.prefetch?.stop();
    if (this.field) this.field.prefetch=null;
    super.clear();
  }

  speciesForField(planet) { return fieldSpecies(planet,this.field.variants); }

  sowBeyond(planet) {
    const beyond=DistantTrees.suits(planet) ? new DistantTrees(planet,{density:this.density,scale:this.treeReach/4400}) : null;
    this.field.radius=beyond ? Math.min(NEARBY,this.treeReach) : this.treeReach;
    this.field.outlook=beyond ? beyond.end : 0;
    return beyond;
  }

  sowScrub(planet) {
    const {shrub,shrubReach}=this.profile;
    return DistantScrub.suits(planet) ? new DistantScrub(planet,{density:shrub,scale:shrubReach/520}) : null;
  }

  pending() { return Number(Boolean(this.planet && !this.suspended && (this.field.job || this.distant?.pending || this.scrub?.pending))); }

  update(planet,camera,alt,budget=this.streamBudgetMs) {
    // (a graphics card that cannot do voxels has the pictures instead)
    if (this.voxels?.failed) { this.pictured=true; this.setPlanet(null); }
    // Start the atlas and voxel workers at the same range as near scans.
    // The field stays suspended until its usual drawing distance.
    if (planet !== this.planet) this.setPlanet(planet && alt < 160000 && treesGrown(planet) ? planet : null);
    if (!this.planet) return;
    const {voxels}=this, screen=voxels?.screen;
    voxels?.start();
    this.suspended=alt>16000;
    if (this.suspended) { for (const m of [...this.meshes,...this.plates.values(),...(screen ? [screen] : [])]) m.visible=false; return; }
    const f=this.field;
    f.update(planet,camera,budget);
    fieldFootprints(f);
    forestFields.set(planet, this);
    vegetationDisturbance.trees.attach(this);
    this.stands.update(f,this.density);
    this.origin.copy(f.origin); this.cameraLocal.copy(camera);
    this.uCamL.value.copy(camera).sub(f.origin); this.uAltK.value=1;
    this.uniforms.uRevealTime.value=0;
    const phase=this.origin.x*0.37+this.origin.z*0.29;
    this.uniforms.uTreeWindPhase.value.set(phase%(2*Math.PI),phase*1.67%(2*Math.PI));
    vegetationDisturbance.copyRelative(this.uniforms.uDistPos.value,this.uniforms.uDistData.value,this.origin,planet.bodyId||planet.seed,
      this.uniforms.uDistFwd.value,this.uniforms.uDistRight.value);
    this.displayDensity+=Math.sign(this.displayDensityTarget-this.displayDensity)*Math.min(0.02,Math.abs(this.displayDensityTarget-this.displayDensity));
    // When frames run slow the governor asks for fewer trees. A wood with half
    // its trees is not a wood, and a tree may not vanish: every tree stays,
    // and is drawn from further down the levels instead. Half the trees asked
    // for is half the ground the costly levels cover. The scale moves a
    // little a frame, so no tree changes level but through its band.
    const wanted=(f.lodScale||1)*Math.sqrt(this.displayDensity);
    f.treeLodScale=easeScale(f.treeLodScale,wanted);
    // Resolution changes affect the lens term as well. The material and
    // the culler must see the same value throughout the transition.
    f.treeFocalScale=easeScale(f.treeFocalScale,f.focalScale||1);
    // how low the sun stands over the wood, 0 overhead to 1 on the horizon:
    // the lower, the further up a crown its neighbours' shade climbs
    const sun=planet.sunDirLocal, far=Math.hypot(f.origin.x,f.origin.y,f.origin.z);
    this.uniforms.uCrownShade.value=sun && far>0
      ? Math.min(1,Math.max(0,1-(f.origin.x*sun.x+f.origin.y*sun.y+f.origin.z*sun.z)/far)) : 0;
    this.uniforms.uTreeOrigin.value.set(f.origin.x,f.origin.y,f.origin.z,planet.R);
    const lodScale=f.treeLodScale, lens=f.treeFocalScale/TREE_LOD.ref;
    if (screen) { screen.visible=true; screen.position.copy(f.origin); screen.userData.treeLod.z=lens; }
    f.pictureShadowCells=f.shadowPrefix(camera,TREE_LOD.shadowReach);
    // Which of the two draws a tree goes by one line about the eye. The field
    // leaves those past it to the card only when it has every one of them.
    const {distant,scrub}=this, ground=planet.terrainMaterial?.userData.wgslWorld?.ground;
    if (scrub) { scrub.update(ground,camera); scrub.field=f; }
    if (distant) {
      distant.update(ground,camera);
      distant.field=f; distant.cut=THREE.MathUtils.clamp(f.standing-40,0,HANDED);
      f.handed=distant.standing>f.radius+200 ? distant.cut : 0;
      this.stands.beyond=distant.standing;
    }
    for (const {tier,meshes} of this.tiers) for (const m of meshes) {
      const beyond=m.userData.distant;
      if (beyond) {
        m.userData.treeLod.set(1,1e9,lens,beyond===distant && planet.flora?.trees?.kinds[pickedKind(m.userData.treePick)]?.storey || 1);
        m.visible=beyond.standing>0; m.count=1; m.position.copy(f.origin);
        continue;
      }
      // the level's reach and the lens, for the material's hand-over (vegetation-visibility.js has the same)
      // ...and how far up its trees the canopy round them stands (an emergent's crown is clear of it)
      m.userData.treeLod.set(tier.lo*lodScale,Number.isFinite(tier.hi) ? tier.hi*lodScale : 1e9,lens,
        planet.flora?.trees?.kinds[pickedKind(m.userData.treePick)]?.storey || 1);
      publish(f,m,camera,1,this.density,m.userData.treePick);
      if (m.userData.voxels) m.userData.plants.near=m.visible;
    }
    this.raisePlates(camera);
  }

  // The plates of roots of the trees that went over whole, each where its tree
  // stood and turned as it was: how it lies the shader reads from its strike.
  raisePlates(camera) {
    const {trees}=vegetationDisturbance, known=this.platesFor??={revision:-1,origin:new THREE.Vector3(),camera:new THREE.Vector3()};
    if (known.plates===this.plates && known.revision===trees.tableRevision && known.origin.equals(this.origin)
      && known.camera.distanceToSquared(camera)<30*30) return;
    known.plates=this.plates; known.revision=trees.tableRevision; known.origin.copy(this.origin); known.camera.copy(camera);
    for (const im of this.plates.values()) im.count=0;
    for (const s of trees.rows) {
      const im=s?.kind===UPROOT && this.plates.get(s.tree.species);
      if (!im || im.count===im.instanceMatrix.count || s.tree.root.distanceToSquared(camera)>380*380) continue;
      const {tree}=s, {grown}=im.userData, at=16*im.count, m=im.instanceMatrix.array;
      const width=tree.radius/grown.trunkRadius, height=tree.height/grown.height;
      // (as plantTransform in vegetation-placement-wgsl.js)
      const up=_plateUp.fromArray(tree.up), pole=Math.abs(up.y)>0.93 ? 'x' : 'y';
      const tangent=_plateSide.set(0,0,0).setComponent(pole==='x' ? 0 : 1,1).cross(up).normalize();
      const axis=_plateAxis.crossVectors(tangent,up).multiplyScalar(Math.sin(tree.yaw)).addScaledVector(tangent,Math.cos(tree.yaw));
      const side=tangent.crossVectors(axis,up), root=tree.root, o=this.origin;
      m.set([axis.x*width,axis.y*width,axis.z*width,tree.rand, up.x*height,up.y*height,up.z*height,1,
        side.x*width,side.y*width,side.z*width,0.35, root.x-o.x,root.y-o.y,root.z-o.z,strikeLane(s,0)],at);
      im.geometry.attributes.aRand.array[im.count++]=tree.rand;
    }
    for (const im of this.plates.values()) {
      im.visible=im.count>0;
      if (!im.count) continue;
      im.position.copy(this.origin);
      im.instanceMatrix.needsUpdate=true; im.geometry.attributes.aRand.needsUpdate=true;
    }
  }

  // Prepare the incoming far silhouettes on descent. Restrict work to
  // species present in the approaching field. No changes to cull ranges,
  // instance counts or the closer high-poly models.
  stageApproach(world, alt) {
    if (!world?.stageTreeGeometry || !this.planet || this.suspended || alt > 1850 || alt < 250) return;
    const f = this.field;
    if (!f.cells.length) return;
    if (!this.stageTier(world, f, 'far') && alt < 1420) this.stageTier(world, f, 'mid');
  }

  stageTier(world, f, name) {
    const tier = this.tiers.find(entry => entry.tier.name === name);
    if (!tier || tier.prepared === world) return false;
    if (tier.world !== world) {
      tier.world = world;
      tier.staged = new Uint8Array(tier.meshes.length);
    }
    let missing = false;
    for (let i = 0; i < tier.meshes.length; i++) {
      if (tier.staged[i] === 2) continue;
      const mesh = tier.meshes[i], pick = mesh.userData.treePick;
      if (mesh.visible) { tier.staged[i] = 2; continue; }
      const first = pickedKind(pick) >= RAIN_KIND ? f.rainFirst : f.temperateFirst;
      // Outside the exact 192-cell occupancy prefix the culler accepts a
      // whole biome. Use the same conservative bound for an empty summit
      // above a wooded valley, or the first view still uploads every age.
      if (first >= f.cells.length || !f.hasTreeGroup(pick, f.cells.length, this.density)) {
        missing = true;
        continue;
      }
      world.stageTreeGeometry(mesh, tier.staged[i] === 1);
      tier.staged[i]++;
      return true;
    }
    if (!missing) tier.prepared = world;
    return false;
  }

  resolveTrees(walk) {
    if (this.planet!==walk.planet || !this.field.cells.length) return;
    const up=_walkUp.copy(walk.posLocal).normalize();
    const foot=_walkFoot.copy(walk.posLocal).addScaledVector(up,-walk.eyeHeight);
    const density=this.density;
    const { trees }=vegetationDisturbance;
    if (!this.queryCentre || foot.distanceToSquared(this.queryCentre)>4 ||
        this.queryRevision!==this.field.revision || this.queryBoxes!==this.field.boxVersion || this.queryDensity!==density) {
      (this.queryCentre??=new THREE.Vector3()).copy(foot);
      this.queryRevision=this.field.revision; this.queryBoxes=this.field.boxVersion; this.queryDensity=density;
      this.trunks=this.field.nearby(foot,6,1,density);
      this.trunkSpecies=this.speciesForField(this.planet);
    }
    let lift=0;
    for (const plant of this.trunks) {
      const sp=this.trunkSpecies[plant.species];
      const realRadius=(sp?.trunkRadius ?? 0.3)*plant.width;
      // of a tree that went over nothing stands here, of one that broke the stump
      const struck=trees.poseOf(plant.id);
      if (struck && struck.kind!==SNAP) continue;
      delta.copy(walk.posLocal).sub(plant.root);
      const height=delta.dot(plant.up);
      if (height<0 || height>(struck ? struck.broke+walk.eyeHeight : 8*plant.height)) continue;
      delta.addScaledVector(plant.up,-height);
      // the trunk as it was grown, and the walker's own shoulders: a sapling
      // is brushed past, an old ash is walked around
      const distance=delta.length(), r=0.3+realRadius;
      if (distance>0 && distance<r) {
        walk.posLocal.addScaledVector(delta,(r-distance)/distance);
        foot.addScaledVector(delta,(r-distance)/distance);
      }
    }
    // The stems that lie: a log to step over or to walk round. Saplings that
    // were trodden flat are brushed past.
    for (const log of trees.logsNear(foot)) {
      _segDir.copy(log.tipPos).sub(log.basePos).multiplyScalar(1/log.length);
      const boleLen=log.length*(log.kind===SNAP ? 0.5 : 0.64);
      if (boleLen<1) continue;
      const along=Math.max(0,Math.min(boleLen,delta.copy(foot).sub(log.basePos).dot(_segDir)));
      _segClosest.copy(log.basePos).addScaledVector(_segDir,along);
      const logR=log.radius*(1.05-0.62*along/boleLen);
      delta.copy(foot).sub(_segClosest);
      const vert=delta.dot(up);
      if (vert>logR+0.2 || vert<-walk.eyeHeight-logR) continue;
      delta.addScaledVector(up,-vert);
      const horiz=delta.length(), reach=0.3+logR;
      if (horiz>=reach) continue;
      const above=logR-vert;
      if (above>0 && above<=0.62 && walk.vR<=0.5) lift=Math.max(lift,above);
      else if (horiz>1e-4) {
        const push=(reach-horiz)/horiz;
        walk.posLocal.addScaledVector(delta,push);
        foot.addScaledVector(delta,push);
      }
    }
    const banks = walk.planet.terrainMaterial?.userData?.wgslWorld?.scrub?.roots;
    if (banks && walk.vR <= .5) lift = Math.max(lift,banks.lift(foot));
    if (lift>0) {
      walk.posLocal.addScaledVector(up,lift);
      walk.vR=Math.max(0,walk.vR);
      walk.grounded=true;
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
      variants:this.field.variants,extraSpeciesBuildMs:this.planet?.flora?.trees?.buildMs||0};
  }
}
