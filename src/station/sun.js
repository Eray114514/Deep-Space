// The planet's cascades stop several hundred kilometres below this site.
// Three orthographic footprints cover the silhouette, station blocks and
// nearby fittings. Depth covers at least 100 km, or the full diameter of
// the far cascade for a longer port such as Zhenhai's launch rail.
import * as THREE from 'three';
import { contactGeometry } from '../geometry-pages.js';

const mapSize = [4096, 3072, 3072];
const passLabels = ['port:silhouette', 'port:near', 'port:district'];
const view = new THREE.Matrix4();
const axis = new THREE.Vector3();
const focus = new THREE.Vector3();
const projection = new THREE.Matrix4();

// Draw a nested prefix of the same instance buffer in each shadow pass.
// Test the actual scaled bounds in the light's XY plane, never cull by Z:
// distant ring segments can still cast a shadow across the entire pier.
const half = new THREE.Vector3(), middle = new THREE.Vector3();
// A batch may list the copies that can matter to the local maps first.
const casting = obj => obj.userData.cast ?? obj.count;
export function casterOrder(obj,light,tiles,packed,order,counts) {
  const g=obj.geometry;
  if (!g.boundingBox) g.computeBoundingBox();
  g.boundingBox.getSize(half).multiplyScalar(.5);
  g.boundingBox.getCenter(middle);
  const m=light.elements, a=obj.instanceMatrix.array;
  const near=tiles[1], mid=tiles[2];
  const hardware=obj.userData.detailLevel===2;
  let tight=0,local=0,all=0;
  for (let j=0;j<casting(obj);j++) {
    const t=j*16;
    const xx=m[0]*a[t]+m[4]*a[t+1]+m[8]*a[t+2];
    const xy=m[0]*a[t+4]+m[4]*a[t+5]+m[8]*a[t+6];
    const xz=m[0]*a[t+8]+m[4]*a[t+9]+m[8]*a[t+10];
    const x=m[0]*a[t+12]+m[4]*a[t+13]+m[8]*a[t+14]+m[12]+
      xx*middle.x+xy*middle.y+xz*middle.z;
    const rx=Math.abs(xx)*half.x+Math.abs(xy)*half.y+Math.abs(xz)*half.z;
    let band=0;
    if (Math.abs(x-mid.x)<=mid.z+rx) {
      const yx=m[1]*a[t]+m[5]*a[t+1]+m[9]*a[t+2];
      const yy=m[1]*a[t+4]+m[5]*a[t+5]+m[9]*a[t+6];
      const yz=m[1]*a[t+8]+m[5]*a[t+9]+m[9]*a[t+10];
      const y=m[1]*a[t+12]+m[5]*a[t+13]+m[9]*a[t+14]+m[13]+
        yx*middle.x+yy*middle.y+yz*middle.z;
      const ry=Math.abs(yx)*half.x+Math.abs(yy)*half.y+Math.abs(yz)*half.z;
      if (Math.abs(y-mid.y)<=mid.z+ry) {
        band=Math.abs(x-near.x)<=near.z+rx && Math.abs(y-near.y)<=near.z+ry ? 2 : 1;
      }
    }
    // Fine hardware is smaller than the 23 m silhouette texel.
    if (hardware && !band) continue;
    if (band) {
      order[all++]=order[local];
      if (band===2) {
        order[local++]=order[tight];
        order[tight++]=t;
      } else order[local++]=t;
    } else order[all++]=t;
  }
  counts[0]=hardware ? 0 : all;
  counts[1]=tight;
  counts[2]=local;
  for (let j=0;j<all;j++) {
    const src=order[j];
    for (let i=0;i<16;i++) packed[j*16+i]=a[src+i];
  }
  return all;
}

// A large static assembly can be kilometres outside both local maps.
// Project its whole box, including rotation. Depth never rejects a caster.
// When the entire projected box fits inside an unblended inner map,
// no receiver of this caster can sample its shadow from the outer one.
// Keep a generous border for normal offset and the PCF footprint.
export function casterMask(obj,lightModel,tiles) {
  if (obj.isInstancedMesh) return obj.userData.detailLevel===2 || obj.userData.minor ? 6 : 7;
  const g=obj.geometry;
  if (!g.boundingBox) g.computeBoundingBox();
  const mask=boxMask(g.boundingBox,lightModel,tiles);
  // Relief on a permanent shell is below the 23 m texel of the outer map.
  return obj.userData?.minor ? mask & 6 : mask;
}

function boxMask(box,lightModel,tiles) {
  box.getCenter(middle).applyMatrix4(lightModel);
  box.getSize(half).multiplyScalar(.5);
  const a=lightModel.elements;
  const rx=Math.abs(a[0])*half.x+Math.abs(a[4])*half.y+Math.abs(a[8])*half.z;
  const ry=Math.abs(a[1])*half.x+Math.abs(a[5])*half.y+Math.abs(a[9])*half.z;
  let mask=1;
  for (const i of [2,1]) {
    const tile=tiles[i];
    const x=Math.abs(middle.x-tile.x), y=Math.abs(middle.y-tile.y);
    if (x>tile.z+rx || y>tile.z+ry) continue;
    const border=i===2 ? tiles[0] : tiles[2];
    const inner=tile.z*.76-10*border.z/border.w;
    if (x+rx<inner && y+ry<inner) mask=0;
    mask|=1<<i;
  }
  return mask;
}

// Keep the full silhouette draw contiguous. The two high resolution
// cascades cover only a small fraction of a ring, even on a grazing pass.
// Group consecutive mounts in local space once, including on the rotor.
export function deckRanges(obj) {
  const g=obj.geometry;
  if (!g.boundingBox) g.computeBoundingBox();
  const matrix=new THREE.Matrix4(), placed=new THREE.Box3();
  const ranges=[];
  for (let start=0;start<obj.count;start+=64) {
    const box=new THREE.Box3();
    const end=Math.min(start+64,obj.count);
    for (let i=start;i<end;i++) {
      obj.getMatrixAt(i,matrix);
      box.union(placed.copy(g.boundingBox).applyMatrix4(matrix));
    }
    box.expandByScalar(.25);
    ranges.push({start,end,box,mask:0});
  }
  return ranges;
}

export function deckMask(ranges,lightModel,tiles,minor=false) {
  let mask=minor ? 0 : 1;
  for (const range of ranges) {
    range.mask=boxMask(range.box,lightModel,tiles);
    mask|=range.mask;
  }
  return minor ? mask & 6 : mask;
}

function clip(light, tile, gpu, extent) {
  const scale = 1/tile.z;
  const depth = 1/Math.max(50000,extent);
  return projection.set(
    scale,0,0,-tile.x*scale,
    0,gpu ? -scale : scale,0,(gpu ? 1 : -1)*tile.y*scale,
    0,0,gpu ? -.5*depth : -depth,gpu ? .5 : 0,
    0,0,0,1,
  ).multiply(light);
}

class NativeDepth {
  constructor(renderer, objects, textures, world) {
    this.objects=objects;
    this.mask=new Uint8Array(objects.length);
    this.device=renderer.backend.device;
    const d=this.device;
    this.geometry=new Map();
    const upload = (values, usage) => {
      const buf = d.createBuffer({size:Math.ceil(values.byteLength/4)*4,usage,mappedAtCreation:true});
      new values.constructor(buf.getMappedRange()).set(values);
      buf.unmap();
      return buf;
    };
    // The main view and this pass use the same immutable contact streams.
    // Only the private fallback owns buffers. Resolve shared attributes at
    // draw time so a staged upload or usage promotion can never go stale.
    this.world = world?.device === d ? world : null;
    this.upload = upload;
    const module=d.createShaderModule({label:'Tianque / sunlight',code:`
      @group(0) @binding(0) var<storage, read> transforms: array<mat4x4f>;
      @vertex fn solid(@location(0) position: vec3f, @location(1) index: u32) -> @builtin(position) vec4f {
        return transforms[index]*vec4f(position,1.0);
      }
      struct DepthOut {
        @builtin(position) pos: vec4f,
        @location(0) @interpolate(flat) coverage: f32,
      }
      @vertex fn vs(@location(0) position: vec3f, @location(1) index: u32,
        @location(2) a: vec4f, @location(3) b: vec4f, @location(4) c: vec4f, @location(5) d: vec4f) -> DepthOut {
        let p = mat4x4f(a,b,c,d)*vec4f(position,1.0);
        return DepthOut(transforms[index]*vec4f(p.xyz,1.0),d.w);
      }
      @fragment fn fs(i: DepthOut) {
        if (i.coverage < 1.0 && i.coverage <= fract(52.9829189*fract(dot(floor(i.pos.xy),vec2f(.06711056,.00583715))))) { discard; }
      }`});
    // The permanent shells and gate assemblies have no coverage fades.
    // Skip the per-instance transform and discard shader on these meshes.
    const groupLayout=d.createBindGroupLayout({entries:[{
      binding:0,visibility:GPUShaderStage.VERTEX,buffer:{type:'read-only-storage'},
    }]});
    const layout=d.createPipelineLayout({bindGroupLayouts:[groupLayout]});
    const depthStencil={depthWriteEnabled:true,depthCompare:'less',format:'depth32float'};
    const buffers=[
      {arrayStride:12,attributes:[{format:'float32x3',offset:0,shaderLocation:0}]},
      {arrayStride:4,stepMode:'instance',attributes:[{format:'uint32',offset:0,shaderLocation:1}]},
    ];
    this.solid=d.createRenderPipeline({
      label:'Tianque / solid depth',layout,depthStencil,vertex:{module,entryPoint:'solid',buffers},
    });
    const instances={module,entryPoint:'vs',buffers:[...buffers,
      {arrayStride:64,stepMode:'instance',attributes:[0,1,2,3].map(i=>({
        format:'float32x4',offset:16*i,shaderLocation:i+2,
      }))},
    ]};
    // Permanent decks have no per-instance fade. Their orbital shadows
    // can use the depth-only path even during the global light blend.
    this.deckPipeline=objects.some(o=>o.isInstancedMesh && o.userData.detailLevel==null) && d.createRenderPipeline({
      label:'Tianque / deck depth',layout,depthStencil,vertex:instances,
    });
    this.pipeline=objects.some(o=>o.isInstancedMesh && o.userData.detailLevel!=null) && d.createRenderPipeline({
      label:'Tianque / district depth',layout,depthStencil,vertex:instances,
      fragment:{module,entryPoint:'fs',targets:[]},
    });
    // Share local transforms between cascades. The permanent orbital decks
    // need a single upload even when the entire residence ring rotates.
    const capacity=objects.reduce((sum,o)=>sum+(o.instanceMatrix?.count||1),0);
    const ids=new Uint32Array(capacity), local=new Float32Array(capacity*16);
    let start=0;
    this.starts=objects.map((obj,i)=>{
      const base=start;
      start+=obj.instanceMatrix?.count||1;
      ids.fill(i,base,start);
      if (obj.instanceMatrix) local.set(obj.instanceMatrix.array,base*16);
      else new THREE.Matrix4().toArray(local,base*16);
      return base;
    });
    this.ids=upload(ids,GPUBufferUsage.VERTEX);
    this.local=upload(local,GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST);
    const n=Math.max(...objects.map(o=>o.userData.detailLevel!=null ? o.instanceMatrix.count : 0));
    this.order=new Uint32Array(n);
    this.packed=new Float32Array(n*16);
    this.counts=objects.map(o=>o.userData.detailLevel!=null ? new Uint32Array(3) : null);
    this.decks=objects.map(o=>o.isInstancedMesh && o.userData.detailLevel==null ? o.userData.ranges ?? deckRanges(o) : null);
    this.transforms=new Float32Array(objects.length*16);
    this.matrix=new THREE.Matrix4();
    this.maps=textures.map(tex=>{
      renderer.initTexture(tex);
      const depth=renderer.backend.get(tex).texture;
      const buffer=d.createBuffer({size:this.transforms.byteLength,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
      const bind=d.createBindGroup({layout:groupLayout,entries:[{binding:0,resource:{buffer}}]});
      return {buffer,bind,attachment:depth.createView()};
    });
  }

  draw(light, tiles) {
    const cmd=this.device.createCommandEncoder();
    let activeTiles=0;
    for (let i=0;i<this.objects.length;i++) {
      const obj=this.objects[i], counts=this.counts[i];
      if (!obj.visible || !obj.parent.visible) continue;
      this.matrix.multiplyMatrices(light,obj.matrixWorld);
      this.mask[i]=tiles.length===1 ? 1 :
        this.decks[i] ? deckMask(this.decks[i],this.matrix,tiles,obj.userData.minor) : casterMask(obj,this.matrix,tiles);
      if (!counts) {
        activeTiles|=this.mask[i];
        continue;
      }
      const active=casterOrder(obj,this.matrix,
        tiles,this.packed,this.order,counts);
      this.mask[i]=(counts[0]?1:0) | (counts[1]?2:0) | (counts[2]?4:0);
      activeTiles|=this.mask[i];
      if (active) this.device.queue.writeBuffer(this.local,this.starts[i]*64,this.packed,0,active*16);
    }
    for (let k=0;k<tiles.length;k++) {
      // When both local cascades are out in space, clear each once on
      // exit. Reuse that clear until a caster re-enters its footprint.
      const empty=!(activeTiles & (1<<k));
      if (empty && this.maps[k].empty) continue;
      this.maps[k].empty=empty;
      const tile=tiles[k];
      const m=clip(light,tile,true,tiles[0].z);
      const {buffer,bind,attachment}=this.maps[k];
      const pass=cmd.beginRenderPass({
        label: tiles.length===1 ? 'port:shell' : passLabels[k],
        colorAttachments:[], depthStencilAttachment:{view:attachment,depthLoadOp:'clear',depthClearValue:1,depthStoreOp:'store'},
      });
      let activePipeline;
      pass.setBindGroup(0,bind);
      pass.setVertexBuffer(1,this.ids);
      pass.setVertexBuffer(2,this.local);
      for (let i=0;i<this.objects.length;i++) {
        const obj=this.objects[i];
        if (!obj.visible || !obj.parent.visible || !(this.mask[i] & (1<<k))) continue;
        const count=this.counts[i]?.[k] ?? (obj.isInstancedMesh ? obj.count : 1);
        if (!count) continue;
        const pipeline=this.decks[i] ? this.deckPipeline : obj.isInstancedMesh ? this.pipeline : this.solid;
        if (pipeline!==activePipeline) {
          pass.setPipeline(pipeline);
          activePipeline=pipeline;
        }
        this.matrix.multiplyMatrices(m,obj.matrixWorld);
        this.matrix.toArray(this.transforms,i*16);
        const { attributes: { position }, index } = obj.geometry;
        if (this.world) {
          pass.setVertexBuffer(0,this.world.staticBuffer(position,GPUBufferUsage.VERTEX));
          pass.setIndexBuffer(this.world.staticBuffer(index,GPUBufferUsage.INDEX),
            index.array instanceof Uint32Array ? 'uint32' : 'uint16');
        } else {
          let g=this.geometry.get(obj.geometry);
          if (!g) {
            g={ position:this.upload(position.array,GPUBufferUsage.VERTEX),
              index:this.upload(index.array,GPUBufferUsage.INDEX),
              format:index.array instanceof Uint32Array ? 'uint32' : 'uint16' };
            this.geometry.set(obj.geometry,g);
          }
          pass.setVertexBuffer(0,g.position);
          pass.setIndexBuffer(g.index,g.format);
        }
        const ranges=k>0 && this.decks[i];
        if (ranges) {
          // Merge contiguous visible blocks without repacking any matrices.
          for (let j=0;j<ranges.length;j++) {
            if (!(ranges[j].mask & (1<<k))) continue;
            const start=ranges[j].start;
            while (j+1<ranges.length && (ranges[j+1].mask & (1<<k))) j++;
            pass.drawIndexed(obj.geometry.index.count,ranges[j].end-start,0,0,this.starts[i]+start);
          }
        } else pass.drawIndexed(obj.geometry.index.count,count,0,0,this.starts[i]);
      }
      pass.end();
      this.device.queue.writeBuffer(buffer,0,this.transforms);
    }
    this.device.queue.submit([cmd.finish()]);
  }

  dispose() {
    this.ids.destroy();
    this.local.destroy();
    for (const {position,index} of this.geometry.values()) {
      position.destroy();
      index.destroy();
    }
    for (const {buffer} of this.maps) buffer.destroy();
  }
}

class GlDepth {
  constructor(renderer,objects,textures) {
    this.renderer=renderer;
    this.objects=objects;
    this.mask=new Uint8Array(objects.length);
    this.scene=new THREE.Scene();
    this.camera=new THREE.OrthographicCamera();
    this.matrix=new THREE.Matrix4();
    this.material=new THREE.ShaderMaterial({
      colorWrite:false,side:THREE.DoubleSide,
    });
    for (const obj of objects) {
      const mesh=obj.isInstancedMesh ? new THREE.InstancedMesh(obj.geometry,this.material,0) :
        new THREE.Mesh(obj.geometry,this.material);
      if (obj.isInstancedMesh) mesh.instanceMatrix=obj.instanceMatrix;
      mesh.matrixAutoUpdate=false;
      mesh.frustumCulled=false;
      this.scene.add(mesh);
    }
    this.maps=textures.map(depthTexture=>new THREE.WebGLRenderTarget(
      depthTexture.image.width,depthTexture.image.height,{depthTexture}));
  }

  draw(light,tiles) {
    const renderer=this.renderer;
    const previous=renderer.getRenderTarget();
    try {
      for (let i=0;i<this.objects.length;i++) {
        const mesh=this.scene.children[i];
        this.mask[i]=tiles.length===1 ? 1 :
          casterMask(this.objects[i],this.matrix.multiplyMatrices(light,this.objects[i].matrixWorld),tiles);
        if (mesh.isInstancedMesh) mesh.count=casting(this.objects[i]);
        mesh.matrix.copy(this.objects[i].matrixWorld);
        mesh.matrixWorldNeedsUpdate=true;
      }
      for (let i=0;i<tiles.length;i++) {
        this.camera.projectionMatrix.copy(clip(light,tiles[i],false,tiles[0].z));
        for (let j=0;j<this.objects.length;j++) {
          const obj=this.objects[j], mesh=this.scene.children[j];
          mesh.visible=obj.visible && obj.parent.visible && !!(this.mask[j] & (1<<i));
        }
        renderer.setRenderTarget(this.maps[i]);
        renderer.clearDepth();
        renderer.render(this.scene,this.camera);
      }
    } finally {
      renderer.setRenderTarget(previous);
    }
  }

  dispose() {
    this.material.dispose();
    for (const mesh of this.scene.children) if (mesh.isInstancedMesh) mesh.dispose();
    for (const target of this.maps) target.dispose();
  }
}

function lightFrame(port) {
  const u=port.material.uniforms;
  port.group.updateWorldMatrix(true,true);
  const origin=port.group.position;
  axis.copy(origin).add(u.sun.value);
  return u.lightView.value.copy(view.lookAt(axis,origin,u.up.value)).setPosition(origin).invert();
}

// The orbital shell is ready long before the docking assemblies. Its one
// map uses the district sampler only when no district can be in view.
export class ShellSun {
  constructor(renderer,port,world) {
    const scale = renderer.stationShadowScale ?? 1;
    const size = Math.max(384, Math.round(1536 * scale / 128) * 128);
    this.interval = (1 - Math.min(1, scale)) * 550;
    this.lastDraw = -Infinity;
    this.lastSun = new THREE.Vector3();
    this.texture = new THREE.DepthTexture(size,size,THREE.FloatType);
    this.tiles = [new THREE.Vector4(0,0,port.shadowExtent ?? 47000,size)];
    const Backend = renderer.isWebGPURenderer ? NativeDepth : GlDepth;
    this.depth = new Backend(renderer,port.structure.root.children,[this.texture],world);
  }

  draw(port,weight) {
    const u = port.material.uniforms;
    const light = u.farTile.value.w ? u.lightView.value : lightFrame(port);
    if (this.interval) {
      const now = performance.now();
      // Translation of the render origin is already in light. The far
      // silhouette moves less than one texel between these shadow updates.
      if (now - this.lastDraw >= this.interval || this.lastSun.distanceToSquared(u.sun.value) > 1e-6) {
        this.depth.draw(light,this.tiles);
        this.lastDraw = now;
        this.lastSun.copy(u.sun.value);
      }
    } else this.depth.draw(light,this.tiles);
    u.midSun.value = this.texture;
    u.midTile.value.copy(this.tiles[0]);
    u.shellWeight.value = weight;
  }

  dispose() {
    this.depth.dispose();
    this.texture.dispose();
  }
}

export class PortSun {
  constructor(renderer,port,world) {
    const u=port.material.uniforms;
    this.mapSize = mapSize.map(n => Math.max(256, Math.round(n * (renderer.stationShadowScale ?? 1) / 256) * 256));
    this.maps=this.mapSize.map(n => new THREE.DepthTexture(n,n,THREE.FloatType));
    u.farSun.value=this.maps[0];
    u.nearSun.value=this.maps[1];
    u.midSun.value=this.maps[2];
    this.tiles=[u.farTile.value,u.nearTile.value,u.midTile.value];
    // The outer map spans the whole silhouette: 47 km for Tianque.
    this.tiles[0].set(0,0,port.shadowExtent ?? 47000,this.mapSize[0]);
    const meshes=[...port.structure.root.children,...port.services.root.children,
      ...(port.districts?.batches ?? []),...(port.districts?.decks ?? []),
      ...(port.fittings?.batches ?? []).filter(b=>b.userData.level<2)];
    const Backend=renderer.isWebGPURenderer ? NativeDepth : GlDepth;
    // Depth only needs position and topology. Keep one stable stream for
    // both backends, following the original moving leaf's live matrix.
    this.depth=new Backend(renderer,meshes.map(mesh => {
      const geometry = contactGeometry(mesh);
      if (geometry === mesh.geometry) return mesh;
      return Object.create(mesh, { geometry: { value: geometry } });
    }),this.maps,world);
  }

  draw(port, camera) {
    const sizes = this.mapSize ?? mapSize;
    this.tiles[0].w=sizes[0];
    port.material.uniforms.midSun.value=this.maps[2];
    const light=lightFrame(port);
    let range=Infinity;
    for (const gate of port.services.gates) {
      if (!gate.visible) continue;
      focus.setFromMatrixPosition(gate.matrixWorld);
      range=focus.length();
      break;
    }
    // Let the collar pull focus only on final approach. A camera beside
    // the tower can be kilometres from A01 but metres from its own shadow.
    const gateWeight=1-THREE.MathUtils.smootherstep(range,180,505);
    // At a grazing angle, a camera-centred tile spends half its texels
    // behind the eye. Follow the actual view (including chase orbit) but
    // keep the eye inside the unblended region even in a tight turn.
    const localExtent=168;
    if (camera) {
      axis.set(0,0,-.58*localExtent).applyQuaternion(camera.quaternion).add(camera.position);
    } else axis.setScalar(0);
    if (gateWeight>0) focus.lerp(axis,1-gateWeight);
    else focus.copy(axis);
    // A district centre is not a distance to the wall. Rescaling the
    // cascade with every passing fitting makes silhouettes crawl over
    // the receiving plate. Lock it to a station-space grid at 10.94 cm.
    const extent=gateWeight>0
      ? THREE.MathUtils.lerp(localExtent,Math.max(126,range*.90),gateWeight)
      : localExtent;
    focus.applyMatrix4(light);
    const texel=2*extent/sizes[1];
    this.tiles[1].set(Math.round(focus.x/texel)*texel,Math.round(focus.y/texel)*texel,extent,sizes[1]);
    // Keep multi-kilometre surfaces off the 23 m/texel silhouette map
    // even when a nearby service panel pulls the first cascade very close.
    const span=1792;
    const pitch=2*span/sizes[2];
    this.tiles[2].set(Math.round(focus.x/pitch)*pitch,Math.round(focus.y/pitch)*pitch,span,sizes[2]);
    this.depth.draw(light,this.tiles);
  }

  dispose() {
    this.depth.dispose();
    for (const tex of this.maps) tex.dispose();
  }
}
