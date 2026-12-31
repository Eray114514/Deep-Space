import * as THREE from 'three';
import { previousValues } from './temporal-inputs.js';
import { OcclusionDepth } from './occlusion-depth.js';
import { vegetationCull, buildVegetationCull } from './vegetation-cull-wgsl.js';
import { TREE_LOD, treeCylinder } from '../../vegetation/tree-lod.js';
import { vegetationDisturbance } from '../../vegetation/disturbance.js';
import { GRASS_LOD } from '../../vegetation/grass-lod.js';
import { coverPhase, meadowTurns } from '../../terrain-detail-frame.js';
import { SHELTER_SIZE } from '../../vegetation/scrub-contact.js';
import { WOOD_CHART_LAYOUT, woodCharts } from '../../vegetation/understorey-light.js';
import { SHOW_BYTES } from './distant-plants-wgsl.js';
import { pickedKind } from '../../vegetation/tree-lanes.js';
import { standHeights, standStrength } from '../../vegetation/stand-tone.js';
import { PlantVoxels } from './plant-voxels.js';

const viewLocal = new THREE.Matrix4(), clip = new THREE.Matrix4(), eye = new THREE.Vector3();
const limits = { near: [0,85], mid: [85,230], far: [230,850], horizon: [850,4400] };
const scratch = new Float32Array(64), config = new Uint32Array(scratch.buffer,144,4);
const cover = new THREE.Vector4();
const RESERVE = 6e6;              // bytes of room made for plants on one frame of an approach
const tones = new WeakMap();      // how a planet's woods differ in colour (stand-tone.js)
const toneOf = (planet) => { let tone = tones.get(planet); if (!tone) tones.set(planet, tone = [standStrength(planet), ...standHeights(planet)]); return tone; };

// The placement pass reuses the grass-only coverPhase slot for trees.
function standingBounds(mesh, uniforms, out) {
  const { trees, downwash } = vegetationDisturbance;
  out[52] = trees.count;
  // crowns stream aside under a hull that hovers: use the sphere about the foot
  if (downwash.push > 1e-4) return;
  const wind = uniforms.uTreeWind.value, size = uniforms.uTreeSize.value;
  const { center, half, radius } = treeCylinder(mesh.geometry);
  // Conservative envelope of treeWind: trunk, swinging limbs and flutter.
  const gust = 0.35 + Math.abs(wind.w), strength = Math.abs(wind.z);
  const height = Math.max(1, size.x);
  const t = Math.min(1.25, (center + half) / height);
  const sway = height * (0.006 + 0.021 * strength) * size.y * (0.88 * gust + 0.36) * t ** 2.2;
  const limb = 0.015 + 0.075 * strength;
  const flutter = 0.006 + 0.022 * strength;
  out[48] = center;
  out[49] = half + sway * sway / Math.max(1, 2 * t * height) + 0.45 * limb + flutter;
  out[50] = radius + sway + limb * gust + Math.SQRT2 * flutter;
  out[51] = 1;
}

export class VegetationVisibility {
  constructor(device, debug) {
    this.device = device;
    this.debug = debug;
    this.counts = {};
    this.reservedAt = this.reserved = 0;
    this.pipeline = device.createComputePipeline({ label:'plant visibility', layout:'auto',
      compute:{module:device.createShaderModule({code:vegetationCull}),entryPoint:'main'} });
    this.empty = device.createBuffer({size:64,usage:GPUBufferUsage.STORAGE});
    this.shelter = device.createBuffer({label:'grass shelter', size:32 + 2 * SHELTER_SIZE ** 2,
      usage:GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST});
    this.wood = device.createBuffer({label:'wood charts', size:16 * WOOD_CHART_LAYOUT.length,
      usage:GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST});
    this.woodAxes = new Float32Array(4 * WOOD_CHART_LAYOUT.length);
    this.axes = new Float32Array(8);
    this.axisU = new THREE.Vector4();
    this.axisV = new THREE.Vector4();
    this.shelterEye = new THREE.Vector3();
    this.strikes = device.createBuffer({label:'struck trees', size:vegetationDisturbance.trees.table.byteLength,
      usage:GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST});
    this.emptyDepth = device.createTexture({size:[1,1],format:'r32float',usage:GPUTextureUsage.TEXTURE_BINDING});
    this.emptyView = this.emptyDepth.createView();
    this.depth = new OcclusionDepth(device, 'vegetation');
    this.fields=new Map();
    this.pages=[];
  }

  // All grass rings have the same camera but independent floating origins.
  // Upload the packed chart once per revision, and just its axes on motion.
  syncShelter(field) {
    const chart = field.planet?.terrainMaterial?.userData?.wgslWorld?.scrub;
    const map = chart?.map;
    if (!map) {
      if (this.shelterMap) this.device.queue.writeBuffer(this.shelter,0,this.axes.fill(0));
      this.shelterMap = null;
      return;
    }
    if (this.shelterMap === map && this.shelterVersion === map.version && this.shelterEye.equals(field.camera)) return;
    chart.sync(field.camera,this.axisU,this.axisV);
    this.axisU.toArray(this.axes);
    this.axisV.toArray(this.axes,4);
    this.device.queue.writeBuffer(this.shelter,0,this.axes);
    if (this.shelterMap !== map || this.shelterVersion !== map.version) {
      this.device.queue.writeBuffer(this.shelter,32,map.image.data,0,SHELTER_SIZE ** 2);
      const bytes = SHELTER_SIZE ** 2;
      if (chart.grove) this.device.queue.writeBuffer(this.shelter,32 + bytes,map.image.data,2 * bytes,bytes);
      else if (this.hadGrove) this.device.queue.writeBuffer(this.shelter,32 + bytes,new Uint8Array(bytes));
      this.hadGrove = !!chart.grove;
      this.shelterMap = map;
      this.shelterVersion = map.version;
    }
    this.shelterEye.copy(field.camera);
  }

  // Where the charts of the canopy lie about the eye. Every field asks from the
  // eye, so one block serves all their floating origins.
  syncWood(world) {
    const u = woodCharts.uniforms;
    WOOD_CHART_LAYOUT.forEach(([name], i) => u[name].value.toArray(this.woodAxes, 4 * i));
    this.device.queue.writeBuffer(this.wood, 0, this.woodAxes);
    this.woodStand = world.gpuTexture(u.woodStand.value, true);
    this.woodBed = world.gpuTexture(u.woodBed.value, true);
    this.woodSampler = world.sampler(u.woodStand.value);
  }

  // Which trees have been struck. It changes with every one of them, not every frame.
  syncStrikes() {
    const { trees } = vegetationDisturbance;
    if (this.strikesRevision === trees.tableRevision) return;
    this.strikesRevision = trees.tableRevision;
    this.device.queue.writeBuffer(this.strikes, 0, trees.table);
  }

  placement() {
    return this.placementPipeline ??= this.device.createComputePipeline({
      label: 'plant placement and visibility', layout: 'auto',
      compute: { module: this.device.createShaderModule({ code: buildVegetationCull(true) }), entryPoint: 'main' },
    });
  }

  // A cascade can use many species and LODs. Upload their constants together
  // while retaining a stable binding for each draw in every camera.
  claimUniform() {
    let page=this.pages.find(p=>p.free.length);
    if (!page) {
      const stride=Math.ceil(scratch.byteLength/this.device.limits.minUniformBufferOffsetAlignment)
        *this.device.limits.minUniformBufferOffsetAlignment;
      const data=new Float32Array(32*stride/4);
      page={stride,data,free:Array.from({length:32},(_,i)=>31-i),first:32,last:-1,
        buffer:this.device.createBuffer({label:'plant view constants',size:data.byteLength,
          usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})};
      this.pages.push(page);
    }
    return {page,slot:page.free.pop()};
  }

  fieldBuffers(field) {
    let b=this.fields.get(field);
    if (!b) { b={}; this.fields.set(field,b); }
    const upload=(key,data,revision)=>{
      if (b[key+'Revision']===revision) return;
      if (!b[key] || b[key].size<data.byteLength) {
        b[key]?.destroy();
        b[key]=this.device.createBuffer({label:'plant '+key,size:Math.max(64,2**Math.ceil(Math.log2(data.byteLength))),
          usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
      }
      this.device.queue.writeBuffer(b[key],0,data);
      b[key+'Revision']=revision;
    };
    upload('cells',field.data,field.revision);
    upload('soil',field.contact,field.soilRevision??field.revision);
    upload('boxes',field.boxData,field.boxVersion);
    return b;
  }

  allocate(record, mesh, n, tree) {
    if (record.capacity >= n) return;
    this.release(record);
    const d = this.device;
    // (doubling would take tens of megabytes at a time for a wood of a single kind)
    const cap = record.capacity = mesh.userData.distant && n > 131072 ? Math.ceil(n / 65536) * 65536 : 2 ** Math.ceil(Math.log2(Math.max(n,64))), placed = mesh.plantField || mesh.userData.distant;
    const vertex = (label,size) => d.createBuffer({label:mesh.name+' '+label,size,
      usage:GPUBufferUsage.VERTEX | GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC});
    record.matrix = vertex('visible',cap*64);
    record.prior = vertex('previous',cap*64);
    const colorBytes = mesh.plantField?.kind === 0 ? 16 : 12;
    record.aux = vertex('attributes',tree ? (placed ? 4 : cap*4) : cap*colorBytes);
    record.born = placed ? null : vertex('reveal',tree ? cap*4 : 4);
    record.uniform = mesh.userData.distant ? null : this.claimUniform();
    record.groups = new Map();
  }

  // Sixty meadow and scrub meshes come into view on one frame of a descent. To make
  // room for all of them there held it up for most of a second; so some is made on
  // each of the frames before.
  reserve(mesh, record) {
    const now = performance.now();
    if (now - this.reservedAt > 8) { this.reservedAt = now; this.reserved = 0; }
    if (record.capacity || this.reserved >= RESERVE) return;
    this.allocate(record, mesh, mesh.userData.plantRoom, false);
    this.reserved += record.capacity * 144;
  }

  release(record) {
    if (record.block) record.block = record.matrix = record.prior = null; // Shared by several draws.
    for (const key of ['matrix','prior','aux','born','show']) { record[key]?.destroy(); record[key] = null; }
    if (record.uniform) record.uniform.page.free.push(record.uniform.slot);
    record.uniform=null;
    record.groups?.clear();
  }

  // The plants that the card has sown out to the horizon (distant-plants.js), every
  // kind of one sort of them for one camera.
  showDistant(world, pass, meshes, camera, projection, viewport, pyramid, temporal) {
    const trees = meshes[0].userData.distant, { field, kit } = trees; if (!trees.device || !field) return;
    viewLocal.multiplyMatrices(camera.matrixWorldInverse, meshes[0].matrixWorld); clip.multiplyMatrices(projection, viewLocal);
    const { uniforms } = meshes[0].material.userData.wgslWorld, out = new Float32Array(SHOW_BYTES / 4), words = new Uint32Array(out.buffer), c = clip.elements;
    out.set(c); for (let r = 0; r < 4; r++) out[16 + r] = Math.hypot(c[r], c[r + 4], c[r + 8]);
    uniforms.uCamL.value.toArray(out, 20); meshes[0].position.toArray(out, 24); out[27] = trees.cut;
    const origin = trees.placedAt ??= new Float64Array(3); meshes[0].position.toArray(origin);
    if (temporal) { const old = previousValues(trees, camera, temporal.frame, origin); for (let i = 0; i < 3; i++) out[28 + i] = origin[i] - old[i]; }
    out.set([viewport[0], viewport[1], Number(Boolean(pyramid)), Number(vegetationDisturbance.trees.count > 0)], 36);
    out.set([trees.full, trees.power, trees.fade, trees.end], 44); words[42] = field.data && field.boxCount || 0;
    const spans = trees.gather(c, out.subarray(16, 20), origin, out.subarray(20, 23), trees.cut, world.indexDistant);
    const boxes = field.data && field.boxData ? this.fieldBuffers(field).boxes : this.empty;
    if (!trees.listed) return;
    pass.setPipeline(kit.show);
    for (const mesh of meshes) {
      const span = spans[pickedKind(mesh.userData.treePick)], record = world.vegetation.meshes.get(mesh);
      mesh.userData.voxels?.see(mesh.userData.plants, span?.trees ?? 0);
      record.asked = span?.trees ?? 0;
      if (!span?.runs) continue;
      // Room for every one of them: the list goes from near to far, so of one that is
      // cut short whole hillsides at its end come and go with the order of the pages.
      this.allocate(record, mesh, span.trees, true);
      record.show ??= this.device.createBuffer({ label: mesh.name + ' view', size: SHOW_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
      const sphere = mesh.geometry.boundingSphere, geo = mesh.geometry, len = geo.index?.count ?? geo.attributes.position.count;
      out[23] = sphere.center.length() + sphere.radius + 1; out[31] = record.capacity; out.set(mesh.userData.stageScale, 32); words[40] = span.first; words[41] = span.runs;
      this.device.queue.writeBuffer(record.show, 0, out);
      if (record.words[0] !== len) { record.words.set([len, 0, 0]); this.device.queue.writeBuffer(record.ranges, record.args.offset, record.words); }
      const z = pyramid || this.emptyView; let binding = record.groups.get(z);
      if (!binding || binding.listed !== trees.listed || binding.boxes !== boxes || binding.matrix !== record.matrix) {
        const buffers = [record.show, trees.pool, trees.listed, trees.placed, record.matrix, record.prior, record.args, null, this.strikes, boxes];
        binding = { listed: trees.listed, boxes, matrix: record.matrix, group: this.device.createBindGroup({ layout: kit.show.getBindGroupLayout(0),
          entries: buffers.map((buffer, binding) => ({ binding, resource: binding === 6 ? record.args : buffer ? { buffer } : z })) }) };
        if (record.groups.size >= 3) record.groups.clear();
        record.groups.set(z, binding);
      }
      pass.setBindGroup(0, binding.group); pass.dispatchWorkgroups(4 * span.runs);
    }
  }

  prepare(world,encoder,items,camera,projection,viewport,depth,temporal,shadow) {
    let pass, pyramid, activePipeline, wooded = false, distant = null;
    const reads = [];
    for (const item of items) {
      const mesh = item.mesh || item;
      const kind = mesh.userData.vegetationKind;
      const record = kind && mesh.count && world.vegetation.meshes.get(mesh);
      if (!record) continue;
      if (mesh.userData.distant) { if (!shadow) { distant ??= new Map(); const { distant: plants } = mesh.userData; if (distant.has(plants)) distant.get(plants).push(mesh); else distant.set(plants, [mesh]); } continue; }
      const tree = Boolean(mesh.geometry.attributes.aRand);
      const source = mesh.plantField;
      const count = (shadow ? source?.shadowCount : undefined) ?? source?.count ?? mesh.count;
      if (!count) continue;
      // Shadow and colour share these buffers. Allocate once for the larger
      // colour pass even when the shorter shadow prefix draws first.
      this.allocate(record,mesh,source ? mesh.userData.plantRoom ?? Math.min(source.count,source.room ?? mesh.userData.plantCapacity*2) : count,tree);
      if (!pass) {
        pyramid = depth && camera.reversedDepth ? this.depth.build(encoder,depth) : null;
        pass = encoder.beginComputePass({label:shadow ? 'plant shadow visibility' : 'plant camera visibility'});
      }
      const pipeline = source ? this.placement() : this.pipeline;
      if (source && !wooded) { this.syncWood(world); this.syncStrikes(); wooded = true; }
      // Scans are consecutive in the field. Only a switch between
      // procedural placement and uploaded instances changes this pipeline.
      if (pipeline !== activePipeline) pass.setPipeline(activePipeline = pipeline);
      const vertex = a => world.gpuBuffer(a, GPUBufferUsage.VERTEX | GPUBufferUsage.STORAGE);
      const field=source && this.fieldBuffers(source.field);
      const matrix = field?.cells ?? vertex(mesh.instanceMatrix);
      const aux = field?.boxes ?? vertex(tree ? mesh.geometry.attributes.aRand : mesh.instanceColor);
      const born = field?.soil ?? (tree ? vertex(mesh.geometry.attributes.aBorn) : this.empty);
      const z = pyramid || this.emptyView;
      let binding = record.groups.get(z);
      if (!binding || binding.matrix !== matrix || binding.aux !== aux || binding.born !== born
        || (source && (binding.woodStand !== this.woodStand || binding.woodBed !== this.woodBed))) {
        const {page,slot}=record.uniform;
        const buffers = [page.buffer,matrix,aux,born,record.matrix,record.aux,source ? this.shelter : record.born,record.args,record.prior];
        const entries = buffers.flatMap((buffer,binding)=>buffer ? [{binding,resource:binding === 7 ? record.args : {buffer}}] : []);
        entries[0].resource={buffer:page.buffer,offset:slot*page.stride,size:scratch.byteLength};
        entries.push({binding:9,resource:z});
        const {woodStand,woodBed} = this;
        if (source) entries.push({binding:10,resource:{buffer:this.wood}}, {binding:11,resource:woodStand.createView()},
          {binding:12,resource:this.woodSampler}, {binding:13,resource:woodBed.createView()},
          {binding:14,resource:{buffer:this.strikes}});
        binding = { matrix, aux, born, woodStand, woodBed,
          group:this.device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries}) };
        if (record.groups.size >= 3) record.groups.clear();
        record.groups.set(z,binding);
      }
      viewLocal.multiplyMatrices(camera.matrixWorldInverse,mesh.matrixWorld);
      clip.multiplyMatrices(projection,viewLocal);
      clip.toArray(scratch);
      for (let r=0;r<4;r++) scratch[16+r]=Math.hypot(scratch[r],scratch[r+4],scratch[r+8]);
      const uniforms = mesh.material.userData.wgslWorld.uniforms;
      // Placement can precede a newly streamed patch's first draw. Resolve
      // both the camera and wind uniforms before taking either snapshot.
      if (source?.kind === 0 && !uniforms.uWind) world.materialState(mesh.material);
      const cam = tree ? uniforms.uCamL?.value : uniforms.uScatterCam?.value;
      (cam || eye.set(0,0,0)).toArray(scratch,20);
      if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
      const sphere = mesh.geometry.boundingSphere;
      // Static stones cannot sway. A metre of wind padding before
      // scaling would dwarf even the largest fragment in the litter.
      scratch[23] = sphere.center.length()+sphere.radius+(kind==='stone' ? 0 : 1);
      let [lo,hi] = mesh.userData.lodRange || limits[kind] || [0,1e15];
      scratch[24] = lo*(shadow ? 0.88 : 0.76);
      scratch[25] = kind === 'horizon' ? 5100 : hi*(shadow && tree ? 0.88 : 1);
      scratch[26] = 0; scratch[27] = 0;
      scratch.set([viewport[0],viewport[1],Number(Boolean(pyramid)),0],28);
      scratch.fill(0,40);
      if (source) {
        const lodScale=(tree && source.field.treeLodScale) || source.field.lodScale || 1;
        scratch[24]=lo*lodScale; scratch[25]=kind==='horizon' ? 1e15 : hi*lodScale;
        if (tree) {
          // Neighbouring levels both draw a tree across a band and share its
          // pixels; its shadow changes level once, part of the way.
          scratch[24]*=shadow ? TREE_LOD.shadow : TREE_LOD.band;
          if (shadow) scratch[25]*=TREE_LOD.shadow;
        }
        if (source.kind===2) { [scratch[24],scratch[25]]=mesh.userData.lodRange||[0,1e15]; }
        else if (!tree) {
          scratch[24]=kind==='grassHand' ? GRASS_LOD.palm : kind==='grassNear' ? mesh.userData.within||0 : kind==='grassMid' ? GRASS_LOD.near : kind==='grassFar' ? GRASS_LOD.mid : 0;
          scratch[25]=kind==='grassPalm' ? GRASS_LOD.palm : kind==='grassHand' ? GRASS_LOD.hand : kind==='grassNear' ? GRASS_LOD.near : kind==='grassMid' ? GRASS_LOD.mid : 1e15;
        }
        scratch[26]=source.density; scratch[27]=source.stride;
        scratch[31]=source.field.boxCount;
        scratch[40]=tree ? mesh.userData.treeHeight/TREE_LOD.ref : 1;
        scratch[41]=(tree ? source.field.treeFocalScale : source.field.grassScale)||1;
        scratch[42]=source.field.radius;
        // the furthest trees thin out toward the edge of the field (not in a shadow map, which ends short of it)
        scratch[43]=!tree ? (source.kind===2 && source.field.handed ? -source.field.handed : 0)
          : shadow ? 0 : source.field.handed ? -source.field.handed : kind==='horizon' ? TREE_LOD.thin : 0;
        if (source.kind===0) {
          this.syncShelter(source.field);
          const wind = record.wind ??= { values: new Float32Array(7) };
          const now = wind.values;
          uniforms.uWindPhase.value.toArray(now);
          now[4] = uniforms.uTime.value;
          now[5] = uniforms.uWindFlutterPhase.value;
          now[6] = uniforms.uWind.value.w;
          const old = temporal ? previousValues(wind, camera, temporal.frame, now) : now;
          scratch[46] = now[6]; scratch[47] = old[6];
          for (let i = 0; i < 4; i++) {
            scratch[52 + i] = now[i]; scratch[56 + i] = old[i];
          }
          scratch[60] = now[4]; scratch[61] = now[5];
          scratch[62] = old[4]; scratch[63] = old[5];
          scratch[44]=source.field.grassBudget??1;
          scratch[45]=source.field.inner??0;
          // lod.x must remain positive even in still air (enables LOD).
          scratch[40]=1+uniforms.uWind.value.z;
          scratch[43]=meadowTurns(source.field.origin); // lod.w is tree-only otherwise
          coverPhase(source.field.origin,cover).toArray(scratch,48);
        } else {
          scratch.set(mesh.userData.stageScale||[1,1,1,1],44);
          if (tree && kind !== 'horizon') standingBounds(mesh, uniforms, scratch);
          // (the voxels begin near enough for the trees that were struck to be seen)
          else if (tree) scratch[52]=vegetationDisturbance.trees.count;
          if (source.kind===2 && source.field.planet) { const [k,lo,hi]=toneOf(source.field.planet); mesh.position.toArray(scratch,48); scratch.set([k,source.field.planet.R,lo,hi],51); }
        }
      }
      scratch.fill(0,32,36);
      if (temporal) {
        const origin = record.origin ??= new Float64Array(3);
        mesh.position.toArray(origin);
        const old = previousValues(record,camera,temporal.frame,origin);
        for (let i=0;i<3;i++) scratch[32+i] = origin[i]-old[i];
      }
      scratch[35]=record.capacity;
      config.set([count,source?.kind??Number(tree),Number(Boolean(temporal)),source?.index??0]);
      const geo = mesh.geometry, n = geo.index?.count ?? geo.attributes.position.count;
      const start = geo.drawRange.start, len = Math.min(n-start,geo.drawRange.count);
      if (record.words[0]!==len || record.words[2]!==start) {
        record.words.set([Math.max(0,len),0,start]);
        this.device.queue.writeBuffer(record.ranges,record.args.offset,record.words);
      }
      const {page,slot}=record.uniform;
      page.data.set(scratch,slot*page.stride/4);
      page.first=Math.min(page.first,slot); page.last=Math.max(page.last,slot);
      pass.setBindGroup(0,binding.group);
      pass.dispatchWorkgroups(Math.ceil(count/64));
      if ((this.debug || mesh.sampleVegetation) && !shadow && performance.now() >= (record.nextRead || 0) && !record.reading) {
        mesh.sampleVegetation=false;
        record.nextRead = performance.now()+400;
        reads.push({mesh,record,count});
      }
    }
    if (distant) {
      if (!pass) {
        pyramid = depth && camera.reversedDepth ? this.depth.build(encoder,depth) : null;
        pass = encoder.beginComputePass({label:'distant plants shown'});
      }
      this.syncStrikes();
      for (const meshes of distant.values()) this.showDistant(world,pass,meshes,camera,projection,viewport,pyramid,temporal);
      for (const mesh of [...distant.values()].flat()) if (mesh.sampleVegetation && !world.vegetation.meshes.get(mesh).reading) {
        mesh.sampleVegetation=false; reads.push({mesh,record:world.vegetation.meshes.get(mesh),count:0});
      }
    }
    pass?.end();
    (this.voxels ??= new PlantVoxels(this.device)).encode(world,encoder,items,camera,projection,viewport,shadow,pyramid ? depth : null);
    for (const p of this.pages) if (p.last>=p.first) {
      const offset=p.first*p.stride;
      this.device.queue.writeBuffer(p.buffer,offset,p.data.buffer,offset,(p.last-p.first+1)*p.stride);
      p.first=32; p.last=-1;
    }
    for (const {mesh,record,count} of reads) {
      const staging = this.device.createBuffer({size:4,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
      encoder.copyBufferToBuffer(record.args.buffer,record.args.offset+4,staging,0,4);
      record.reading = true;
      queueMicrotask(async () => {
        try {
          await staging.mapAsync(GPUMapMode.READ);
          const drawn = new Uint32Array(staging.getMappedRange())[0];
          mesh.vegetationDrawn=drawn;
          this.counts[mesh.name] = {drawn, culled:count-drawn};
          if (this.debug) this.showCounts();
        } catch (error) {
          if (error.name !== 'AbortError') console.warn('Vegetation debug readback',error);
        } finally { staging.destroy(); record.reading=false; }
      });
    }
  }

  showCounts() {
    if (!this.panel) {
      this.panel=document.createElement('pre');
      this.panel.style.cssText='position:fixed;top:3em;left:1em;z-index:10000;color:white;background:#101820dc;padding:1em;pointer-events:none';
      document.body.append(this.panel);
    }
    this.panel.textContent='Vegetation · drawn / culled\n'+Object.entries(this.counts)
      .map(([name,v])=>name+'   '+v.drawn+' / '+v.culled).join('\n');
  }

  dispose() {
    for (const field of this.fields.values()) { field.cells?.destroy(); field.boxes?.destroy(); field.soil?.destroy(); }
    this.fields.clear();
    for (const page of this.pages) page.buffer.destroy();
    this.pages.length=0;
    this.voxels?.dispose();
    this.depth.dispose();
    this.shelter.destroy();
    this.wood.destroy();
    this.strikes.destroy();
    this.empty.destroy(); this.emptyDepth.destroy(); this.panel?.remove();
  }
}
