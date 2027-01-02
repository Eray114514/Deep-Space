// Native WGSL world renderer (migration milestone C2, docs/engine-webgpu.md).
//
// World surfaces with heavy custom shading (terrain, water, cloud shells,
// stars, the space backdrop ...) are drawn by our own WebGPU pipelines while
// three.js keeps the scene graph: the mesh, its geometry and its transform
// stay ordinary three objects. A material opts in by carrying
// `material.userData.wgslWorld`; three's own render skips it (see the guard
// in ../frame.js) and WgslWorldRenderer draws it into the shared frame target.
//
// Temporal colour draws also write RG16F previousUV-currentUV (unjittered,
// upper-left origin), R8 reactive, R8 transparency and R32F surface depth.
// The temporal vertex variant evaluates the same material for both poses.
// Registered material ports rebuild this descriptor on Material.copy/clone.
// For factories used directly, wrap the factory with worldMaterialPort.
// Declare live userData or custom properties the factory needs as copy inputs.
// Material description (material.userData.wgslWorld):
//   code        WGSL with `vs` / `fs` entry points. Bindings:
//                 group 0, prepended (FRAME_WGSL + LIGHTS_WGSL, ./lights.js):
//                   @binding(0) frame: Frame      camera, viewport, time
//                   @binding(1) lights: Lights    three's light uniforms + fog
//                   @binding(2) directionalShadowMap, @binding(3) shadowSampler
//                   @binding(4) dfgLUT, @binding(5) dfgSampler
//                 group 1, prepended: @binding(0) object: Object
//                 group 2: @binding(0) U: <material uniforms, from layout>
//                          @binding(1..) textures / samplers, see `textures`,
//                          and storage buffers, see `buffers`
//               Declare only what you use; the layouts are explicit, so unused
//               bindings cost nothing.
//   layout      ordered [name, wgslType] list for U (wgsl-pass.js packing rules)
//   uniforms    the material's { name: { value } } objects (shared with JS code)
//   temporalConstants  optional WGSL override values for the FSR colour pass
//   bindingScope 'pass' opts in when all group-2 values and textures are
//               invariant for this material within one colour or shadow pass.
//               Object-specific hooks resume per-draw packing for the rest
//               of that pass. The default checks values after every draw hook.
//   beforeBind  optional refresh of shared material inputs immediately
//               before packing, including shadow passes.
//   attributes  [[name, shaderInputType?], ...] in @location order. Omit the
//               type for floating-point shader inputs, or give the WGSL type
//               (e.g. vec3f, vec2i, u32). Legacy float32xN spellings work.
//               The geometry supplies the storage: Float32, three Float16,
//               signed/unsigned 8/16/32-bit, plain or interleaved. Normalized
//               integers feed floats. Raw integers feed floats by numeric
//               conversion, or matching signed/unsigned WGSL integer inputs.
//               Missing attributes use material.defaultAttributeValues[name].
//               Unspecified lanes read (0,0,0,1). A declared width
//               permits zero-copy fetches of padded triples (HALCYON normals).
//               Misaligned fields, tight triples and instance divisors are
//               converted on source-version changes. Excess slots are packed
//               by step rate. InstancedMesh appends its four matrix columns.
//   instanceVertex optional entry point for InstancedMesh (defaults to vs).
//               For N geometry inputs, locations N..N+3 hold instanceMatrix.
//   instanceColorVertex optional colour-pass entry point with an extra
//               @location(N+4) vec3f after the matrix. Selected only if the
//               mesh supplies instanceColor (three's float32x3 RGB). Read it
//               as a linear multiplier for diffuse.rgb, not for emissive.
//               Shadows and meshes without colours use instanceVertex / vs.
//   pointSprites true routes THREE.Points to two triangles per point. In vs,
//               call worldPointSprite(clipPosition, sizeInPixels, vertexIndex)
//               with @builtin(vertex_index). Return its position and pass its
//               pointCoord to fs (upper-left origin). Geometry inputs are
//               fetched once per point, including indexed draw ranges.
//   deformation true enables skin and morph variants of vs. Initialize
//               var objectNormal and var transformed from normal/position,
//               then include /* world_deform_vertex */. The renderer adds
//               skinIndex/skinWeight inputs, vertex_index and group 3 only
//               when the mesh uses them. Optional skinVertex supplies code
//               for /* world_skin_vertex */ with skinMatrix in scope.
//               Group 3 holds the bind matrices,
//               morph weights, skeleton matrix palette and r185 morph atlas.
//   textures    [{ binding, uniform, kind?, sampleType?, sampler?: { binding,
//                  compare? }, texelData? }]. kind is a GPUTextureViewDimension
//               (default '2d', 'array' aliases '2d-array'). sampleType follows
//               the three texture. For an initially empty slot declare its
//               non-default sampleType: 'depth', 'sint', 'uint', or
//               'unfilterable-float'. Empty slots bind zero-initialized texels.
//               Depth comparison samplers accept a GPUCompareFunction or true
//               for 'less-equal'. three owns ordinary texture versioning/mips;
//               texelData uses the versioned mip-zero R8/RGBA8/RGBA32F table.
//   adapt       optional (code, device) => code: what a device that lacks a
//               feature is given instead.
//   buffers     { binding, count(device), of(world) }: the first binding of the
//               fragment stage's read-only storage buffers and how many there are.
//               `of` gives them for the pass; without them nothing is drawn.
//   phase       'background' (before everything) | 'opaque' (before three's
//               scene) | 'transparent' (after it, sorted back to front)
//   state       { depthTest, depthWrite, cullMode: 'none' | 'front' | 'back',
//                 depthBias, depthBiasSlopeScale (native reversed-depth units),
//                 blend: 'none' | 'alpha' | 'additive' | 'premultiplied' | GPUBlendState,
//                 topology: 'triangle-list' | 'line-list' | 'point-list',
//                 decal: true for what only shades the surface behind it }
//   firstDrawRequired  synchronously finish a cold pipeline if the geometry
//               must remain visible during streaming (terrain and water).
//   pendingCode  cheap colour shader with the same bindings and vertex ABI
//               while asynchronous compilation is still in flight.
//   chunkBundles  cache colour draw commands for indexed quadtree chunks.
//   depthFirst    empty fragment entry point of ground that plants cover: its
//                 depth is drawn first and its colours after them.
//   temporalWater  use the reprojected surface for opaque water and raise
//                  the composition mask over partially transparent shallows.
//   castShadow  false keeps a castShadow mesh out of the sun shadow map. By
//               default casters are drawn with the material's own `vs` (the
//               frame then holds the shadow camera) and no fragment stage;
//               `shadowEntry: 'fs_shadow'` adds a fragment stage (alpha test),
//               `shadowVertex: 'vs_shadow'` replaces the vertex stage (what
//               a customDepthMaterial did on WebGL).
//   shadowLocations  attribute indices read by the dedicated shadow vertex
//               shader, excluding instance matrix slots, which never move.
//   rigidDepth  position-only depth for non-instanced, undeformed opaque
//               geometry. The source material still controls sidedness.
//   cascadeInvariant  the shadow pipeline, vertex layout and material binding
//               of one mesh are identical across all slices of one sun.
//   gridShadowViewOnly  the streamed grid depth vertex entry reads only
//               modelViewMatrix and morph controls (requires cascadeInvariant).
//   onCompile   optional (material, renderer) => void, called once before the
//               first pipeline is built: the moment WebGL would compile and run
//               onBeforeCompile. Ports of patched materials create their
//               uniforms here (see runOnBeforeCompile in ./patch-uniforms.js).
//   version     bump to rebuild the shader module after changing code (state
//               changes need no bump: its fields are in the pipeline key)
//
// Per draw, the renderer calls object.onBeforeRender and
// material.onBeforeRender exactly like three does (object.onBeforeShadow
// for the shadow pass). Group 2 shares an uploaded snapshot across meshes
// with identical packed values. If a hook changes the values within the same
// submission, that mesh gets a private snapshot: queue writes must never
// overwrite data that an earlier encoded draw will read. Group 1 uses a dynamic object offset within the submitted pass.
//
// Conventions for translated GLSL: gl_FragCoord.xy is
// vec2f(position.x, frame.viewport.w - position.y); depth is reversed
// (1 = near, 0 = far, compare greater-equal) and logarithmic depth code is
// dropped; shadow coordinates are WebGL's (see shadowCompare).
import * as THREE from 'three/webgpu';
import { computeUniformLayout, packUniforms, sameWords } from '../post/wgsl-pass.js';
import { POINT_SPRITE_WGSL, maxPointSize, pointField } from './point-sprites.js';
import { constantVertexFields } from './default-attributes.js';
import { gridBands, writeGridMorph } from './grid-morph.js';
import { vertexField, shaderInput } from './vertex-formats.js';
import { packVertexSlots } from './pack-vertex-slots.js';
import { WorldDeformation } from './deformation.js';
import { resolveWorldMaterial } from '../registry.js';
import { collectColorDraws, orderTerrain, takeCoveredGround } from './draw-groups.js';
import { chunkBundle, chunkSlots, groundShade } from './chunk-bundle.js';
import { distantView, groundHits, groundResolve, groundResolveWGSL } from './ground-resolve.js';
import { TemporalGeometry, temporalStreams } from './temporal-geometry.js';
import { StreamBuffers } from './stream-buffers.js';
import { hasVolumeMotion, temporalFormats, temporalShader } from './temporal-material.js';
import { lightingFormats } from './lighting-surface.js';
import { previousObject, previousValues } from './temporal-inputs.js';
import { TexelData } from './texel-data.js';
import { LIGHTS_WGSL, LIGHTS_BYTES, WorldLights } from './lights.js';
import { WorldShadow, ShadowTiles, SHADOW_FORMAT, shadowCullMode } from './world-shadow.js';
import { visibleGround, drawGround } from '../../ground-visible.js';
import { packGroundLayout, packGroundSurface } from './ground-surface.js';
import { programsComing } from '../shader-lease.js';
import { groundView } from './ground-pages.js';
import { VegetationDraws } from './vegetation-draws.js';
import { PlantUniforms } from './plant-uniforms.js';
import { clusterInputs, clusterMode, clusterOcclusion, clusterSources, fixedSources } from '../../geometry-clusters.js';
import { RigidClusters } from './rigid-clusters.js';
import { HalfResTransparent } from './half-res-transparent.js';
import { DFG_LUT_DATA, DFG_LUT_SIZE } from './dfg-lut.js';

export const FRAME_WGSL = /* wgsl */`
struct Frame {
  projectionMatrix: mat4x4f,
  viewMatrix: mat4x4f,
  cameraPosition: vec3f,
  time: f32,
  // x, y, width, height of the target in pixels.
  viewport: vec4f,
  isOrthographic: f32,
  cameraNear: f32,
  cameraFar: f32,
  maxPointSize: f32,
}
struct Object {
  modelMatrix: mat4x4f,
  modelViewMatrix: mat4x4f,
  normalMatrix: mat3x3f,
  receiveShadow: f32,
  hasBands: f32,
  morphCenter: f32,
  waterCell: f32,
  morphEdges: vec4f,
  morphCorners: vec4f,
}
@group(0) @binding(0) var<uniform> frame: Frame;
@group(1) @binding(0) var<uniform> object: Object;
` + LIGHTS_WGSL;

// Opaque rigid hull panels share one depth pipeline regardless of finish.
// Only materials whose exact clip position uses this transform opt in.
const rigidDepth = {
  name: 'rigid-depth',
  userData: { wgslWorld: {
    code: /* wgsl */`
@vertex fn vs(@location(0) p: vec3f) -> @builtin(position) vec4f {
  let mv = object.modelViewMatrix * vec4f(p, 1);
  return frame.projectionMatrix * mv;
}`,
    attributes: [['position', 'vec3f']], bindingScope: 'pass', cascadeInvariant: true,
  } },
};

function shadowMaterial(material, instanced) {
  return !instanced && material.userData.wgslWorld.rigidDepth ? rigidDepth : material;
}

const shadowDepth = { format: SHADOW_FORMAT, sampleCount: 1 };
function pairedTile(mesh) {
  const { material, geometry } = mesh, desc = material.userData.wgslWorld;
  return desc.groundViewHook && material.onBeforeRender === desc.groundViewHook
    && desc.chunkBundles && desc.bindingScope === 'pass' && !desc.deformation && !desc.buffers
    && !material.transparent && !mesh.isInstancedMesh && !geometry.isInstancedBufferGeometry
    && mesh.userData.lodMorph !== undefined && !mesh.userData.voxels
    && mesh.onBeforeRender === THREE.Object3D.prototype.onBeforeRender
    && mesh.onAfterRender === THREE.Object3D.prototype.onAfterRender
    && mesh.onBeforeShadow === THREE.Object3D.prototype.onBeforeShadow;
}

const SINGLE_DRAW = [undefined];
const DOUBLE_DRAW = ['front', 'back']; // WebGLRenderer.renderObject: back faces first
// Populate near crown depth before shading the understory behind the
// trunks. The actual crown colour still waits for the grass depth.
const TREE_ORDER = { near: 0, mid: 1, voxels: 1.5, far: 3, horizon: 4, distant: 5 };
const plantRank = item => TREE_ORDER[(item.mesh || item).userData.vegetationKind] ?? 2;
const plantOrder = (a, b) => a.renderOrder - b.renderOrder || plantRank(a) - plantRank(b);
const FRAME_BYTES = 176;
const OBJECT_BYTES = 224; // still one 256-byte dynamic uniform slot
const PAIR_BYTES = OBJECT_BYTES * 2;
const BLEND = {
  alpha: { color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } },
  additive: { color: { srcFactor: 'src-alpha', dstFactor: 'one' }, alpha: { srcFactor: 'zero', dstFactor: 'one' } },
  premultiplied: { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } },
};
const STAGES = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
const EMPTY_FORMATS = {
  float: 'rgba8unorm', 'unfilterable-float': 'r32float', depth: 'depth32float', sint: 'r32sint', uint: 'r32uint',
};
const HIT_TARGET = { format: 'rgba32uint' };
const HIT_FORMATS = ['rgba32uint'];
const INTEGER_FORMATS = new Set([THREE.RedIntegerFormat, THREE.RGIntegerFormat, THREE.RGBIntegerFormat, THREE.RGBAIntegerFormat]);
const SIGNED_TYPES = new Set([THREE.ByteType, THREE.ShortType, THREE.IntType]);
const EMPTY_SAMPLING = { magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter };
const viewDimension = (slot) => slot.kind === 'array' ? '2d-array' : slot.kind || '2d';

const _mv = new THREE.Matrix4();
const _n = new THREE.Matrix3();
const _projView = new THREE.Matrix4();
const _frustum = new THREE.Frustum();
// One form of the ground's program: the same pipeline, told what it can leave out.
const groundForm = (source, form) => ({ ...source, label: `${source.label}:${form}`, fragment: { ...source.fragment,
  constants: { ...source.fragment.constants, distantLand: 1, ...(form === 'fromOrbit' ? { fromOrbit: 1 } : {}) } } });
// The least that a pixel can span, toward a corner of the picture, for every metre of distance.
function pixelSpan(camera, height) {
  if (!camera.isPerspectiveCamera) return 0;
  const across = 1 / camera.projectionMatrix.elements[0], up = 1 / camera.projectionMatrix.elements[5];
  return 2 * up / height / Math.hypot(1, across, up);
}
const overhead = (orbit, distance, camera, height) => distance > orbit.away && distance * pixelSpan(camera, height) > orbit.metres;
const _landBounds = new THREE.Sphere();
const _v = new THREE.Vector3();

function uniformScratch(size) {
  const buffer = new ArrayBuffer(size);
  return { buffer, bytes: new Uint8Array(buffer), f32: new Float32Array(buffer),
    i32: new Int32Array(buffer), u32: new Uint32Array(buffer) };
}

function wrap(mode) {
  return mode === THREE.RepeatWrapping ? 'repeat' : mode === THREE.MirroredRepeatWrapping ? 'mirror-repeat' : 'clamp-to-edge';
}

function validRanges(ranges, length) {
  for (const { start, count } of ranges) {
    if (!Number.isInteger(start) || start < 0 || !Number.isInteger(count)
        || count < 0 || start + count > length) return false;
  }
  return true;
}

// Renderers for the main camera, scope and portal share one GPUDevice.
const motionKey = (state, layout, desc, entryPoint, kind) =>
  [entryPoint, kind, layout.points, desc.temporalWater, state.attributes.join()].join('|');

// Cache only immutable GPU programs. Uniform snapshots stay with each view.
const devicePrograms = new WeakMap();

// A layer with its own look at the depth: 2 full pixels to one of its own, or 1
// where the eye is close enough to count them; 0 is an ordinary draw.
function layerScale({ mesh, material }, camera) {
  const desc = material.userData.wgslWorld;
  if (!desc?.halfRes) return 0;
  if (!desc.fullResWithin) return 2;
  const m = mesh.matrixWorld.elements, c = camera.matrixWorld.elements;
  return Math.hypot(m[12] - c[12], m[13] - c[13], m[14] - c[14]) < desc.fullResWithin ? 1 : 2;
}

// Keep the component type for future layouts and the original count for
// drawing. These private, immutable vertex buffers live for the lifetime
// of their port. Device loss restarts the entire world.
function releaseVertexCopy(source) {
  source.residentBytes = source.array.byteLength;
  source.array = new source.array.constructor(0);
}

export class WgslWorldRenderer {
  constructor(renderer, { deferPipelines = false } = {}) {
    this.renderer = renderer;
    const device = this.device = renderer.backend.device;
    this.rigid = clusterMode ? new RigidClusters(device) : null;
    this.vegetation = new URLSearchParams(globalThis.location?.search).get('gpuveg') === '0' ? null : new VegetationDraws(device);
    this.texelData = new TexelData(device);
    this.deferPipelines = deferPipelines;
    this.unfinished = new Set(); // programs of the ground that have only their short form yet
    this.attachmentViews = new WeakMap();
    this.materialLists = new WeakMap();
    let programs = devicePrograms.get(device);
    // A portal may compile a module before the main view needs its motion
    // variant. Keep the reverse lookup with the shared device cache too.
    if (!programs) devicePrograms.set(device, programs = {
      modules: new Map(), sources: new WeakMap(), variants: new WeakMap(), motions: new WeakMap(),
    });
    this.programs = programs.modules;
    this.sources = programs.sources;
    this.motions = programs.motions;
    // Set while a warm-up shares its frames with the player: one shader text a frame.
    this.unhurried = false;
    this.pipelineVariants = programs.variants;
    this.streams = new TemporalGeometry(device, PAIR_BYTES, attr => this.gpuBuffer(attr, GPUBufferUsage.VERTEX));
    this.deformation = new WorldDeformation(device, (code, label) => this.shaderModule(code, label));
    this.groupDraws = new WeakMap();
    this.objectBatches = [];
    this.pairBatches = [];
    this.floatFilterable = device.features.has('float32-filterable');
    // WebGL never clips at the far plane in practice (its float32 projection
    // rounds the far clip away), and the game places stars and the galactic
    // band beyond camera.far. Reversed-depth WebGPU would clip them: colour
    // pipelines draw unclipped instead, so beyond-far fragments clamp to
    // depth 0, the sky, which every pass already reads as 'nothing here'.
    this.unclippedDepth = device.features.has('depth-clip-control');
    this.frameBuffer = device.createBuffer({ size: FRAME_BYTES * 2 + 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.shadowFrameBuffer = device.createBuffer({ size: FRAME_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.lightsBuffer = device.createBuffer({ size: LIGHTS_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.frameData = new Float32Array(FRAME_BYTES / 4);
    this.frameWords = new Uint32Array(this.frameData.buffer);
    this.uploadedUniforms = new WeakMap();
    this.lights = new WorldLights();
    this.shadow = new WorldShadow(device);
    this.groupShadowTiles = true;
    this.shareGroundDraws = true;
    this.batchPlantUniforms = true;
    this.bundlePlants = true;
    this.indexDistant = true;
    this.materials = new WeakMap();   // material -> { version, module, layouts, pipelines }
    this.draws = new WeakMap();       // mesh -> per-mesh buffers and bind groups
    this.buffers = new WeakMap();     // BufferAttribute -> { buffer, version }
    this.staticGroups = new WeakMap();
    this.uploadBytes = 0;
    this.gridIndices = new Set();
    this.byteIndices = new WeakMap();
    this.samplers = new Map();
    this.textureSamplers = new WeakMap();
    this.emptyTextures = new Map();
    this.time = 0;
    this.passId = 0;
    // Replay tools turn the per-draw hooks off to keep captured uniform values.
    this.hooks = true;
    this.stats = { drawn: 0, culled: 0, shadowCasters: 0 };

    this.frameLayout = device.createBindGroupLayout({
      label: 'wgsl-world.frame',
      entries: [
        { binding: 0, visibility: STAGES, buffer: { type: 'uniform' } },
        { binding: 1, visibility: STAGES, buffer: { type: 'uniform' } },
        { binding: 2, visibility: STAGES, texture: { sampleType: 'depth', viewDimension: '2d-array' } },
        { binding: 3, visibility: STAGES, sampler: { type: 'comparison' } },
        { binding: 4, visibility: STAGES, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 5, visibility: STAGES, sampler: { type: 'filtering' } },
      ],
    });
    this.objectLayout = device.createBindGroupLayout({
      label: 'wgsl-world.object',
      entries: [{ binding: 0, visibility: STAGES, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: OBJECT_BYTES } }],
    });
    this.pairLayout = device.createBindGroupLayout({
      label: 'wgsl-world.object-pair',
      entries: [{ binding: 0, visibility: STAGES, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: PAIR_BYTES } }],
    });

    // three r185's DFG LUT (WebGL `dfgLUT`): 16x16 RG half floats, linear, clamp.
    this.dfg = device.createTexture({
      label: 'wgsl-world.dfg-lut', size: [DFG_LUT_SIZE, DFG_LUT_SIZE], format: 'rg16float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    device.queue.writeTexture({ texture: this.dfg }, DFG_LUT_DATA, { bytesPerRow: DFG_LUT_SIZE * 4 }, [DFG_LUT_SIZE, DFG_LUT_SIZE]);
    this.dfgView = this.dfg.createView();
    this.dfgSampler = device.createSampler({ label: 'wgsl-world.dfg', magFilter: 'linear', minFilter: 'linear' });

    // Read with arrayStride 0 by attributes a geometry lacks: WebGL's
    // constant default vertex attribute (0, 0, 0, 1).
    this.defaultVertexBuffer = device.createBuffer({ size: 16, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.defaultVertexBuffer, 0, new Float32Array([0, 0, 0, 1]));
    this.layouts = new WeakMap();     // geometry -> Map(material state -> vertex layout)
    this.streamBuffers = new StreamBuffers(device, this.buffers, this.streams.attributes, this.layouts);
    this.streams.streamBuffers = this.streamBuffers;

    this.frameGroup = null;
    // The shadow pass cannot sample the map it writes: its group 0 binds the dummy.
    this.shadowPassFrameGroup = this.#frameGroup(this.shadowFrameBuffer, this.shadow.dummyView);
  }

  #frameGroup(frameBuffer, shadowView, lightBuffer = this.lightsBuffer) {
    return this.device.createBindGroup({
      layout: this.frameLayout,
      entries: [
        { binding: 0, resource: { buffer: frameBuffer } },
        { binding: 1, resource: { buffer: lightBuffer } },
        { binding: 2, resource: shadowView },
        { binding: 3, resource: this.shadow.sampler },
        { binding: 4, resource: this.dfgView },
        { binding: 5, resource: this.dfgSampler },
      ],
    });
  }

  /* ---- resources */

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.vegetation?.dispose();
    this.rigid?.dispose();
    this.texelData.owners.dispose();
    this.deformation.owners.dispose();
    this.halfRes?.dispose(); this.wholeRes?.dispose();
    this.streamBuffers.dispose();
    this.plantUniforms?.dispose();
    this.streams.empty.destroy();
    for (const index of this.gridIndices) this.buffers.get(index)?.buffer.destroy();
    this.gridIndices.clear();
    for (const batch of this.objectBatches) batch.buffer?.destroy();
    for (const batch of this.pairBatches) batch.buffer?.destroy();
    for (const texture of this.emptyTextures.values()) texture.destroy();
    this.objectBatches.length = 0;
    this.pairBatches.length = 0;
    this.emptyTextures.clear();
    this.frameBuffer.destroy();
    this.shadowFrameBuffer.destroy();
    this.lightsBuffer.destroy();
    this.layerShadow?.lightBuffer?.destroy();
    this.layerShadow?.dispose();
    this.shadow.dispose();
    this.defaultVertexBuffer.destroy();
    this.dfg.destroy();
    this.groundHits?.texture.destroy();
    this.colorLists = null;
  }

  #bufferEntry(attribute, usage, mappedAtCreation = false, byteLength = attribute.array.byteLength || attribute.residentBytes || 0) {
    let entry = this.buffers.get(attribute);
    if (!entry || entry.byteLength !== byteLength || (entry.usage & usage) !== usage) {
      // An instance can first be drawn directly, then join a visibility
      // pass. STORAGE cannot be added to a live vertex buffer. Preserve
      // existing usages and republish the whole CPU mirror on promotion.
      if (entry) {
        usage |= entry.usage;
        entry.buffer.destroy();
        entry.buffer = null; // invalidate any grid layouts that retained this binding
      }
      const size = Math.max(4, Math.ceil(byteLength / 4) * 4);
      if (this.vegetation?.sources.has(attribute) || clusterInputs.has(attribute)) usage |= GPUBufferUsage.STORAGE;
      usage |= GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
      entry = { buffer: this.streamBuffers.allocate(attribute, { size, usage, mappedAtCreation }), usage, version: -1,
        byteLength, staged: 0, stagingVersion: -1 };
      this.buffers.set(attribute, entry);
    }
    return entry;
  }

  // Large immutable port streams can be requested by shadows before
  // their first colour draw. Keep the existing mapped first upload, but
  // publish it to the same cache as the colour pass and GPU cluster bounds.
  staticBuffer(attribute, usage) {
    if (this.buffers.has(attribute) || this.streamBuffers.owners.has(attribute)) return this.gpuBuffer(attribute, usage);
    const entry = this.#bufferEntry(attribute, usage, true);
    const data = attribute.array;
    new data.constructor(entry.buffer.getMappedRange(), 0, data.length).set(data);
    entry.buffer.unmap();
    entry.version = attribute.version;
    this.uploadBytes += data.byteLength;
    return entry.buffer;
  }

  // A grid layout owns fixed source slots until grid-cold or disposal.
  // Keep the resident entry, never just the GPUBuffer (it may be promoted).
  gridBuffer(layout, slot, source, usage) {
    const bindings = layout.gridBindings ??= [];
    const entry = bindings[slot];
    if (entry?.buffer && entry.version === source.version && (source.surfaceColumns || entry.array === source.array)) {
      return entry.buffer;
    }
    return this.gpuBuffer(source, usage, bindings, slot);
  }

  gpuBuffer(attribute, usage, bindings, slot) {
    if (attribute.landSource) {
      const source = attribute.landSource, bytes = source.count * 52;
      const entry = this.#bufferEntry(attribute, usage, false, bytes);
      if (entry.version !== attribute.version) {
        if (!(this.landScratch?.full.byteLength >= bytes)) {
          const full = new Float32Array(bytes / 4);
          this.landScratch = { full, half: new Float16Array(full.buffer) };
        }
        this.#uploadRange(entry.buffer, packGroundSurface(source, this.landScratch), 0, bytes);
        entry.version = attribute.version;
      }
      if (bindings) bindings[slot] = entry;
      return entry.buffer;
    }
    if (attribute.surfaceColumns) {
      const length = attribute.count * attribute.stride;
      const entry = this.#bufferEntry(attribute, usage, false, length * 4);
      if (entry.version !== attribute.version) {
        // writeBuffer copies synchronously. A cold tile can repeat the
        // upload without keeping its expanded material stream alive.
        if (!(this.surfaceScratch?.length >= length)) this.surfaceScratch = new Uint32Array(length);
        const words = attribute.expand(this.surfaceScratch.subarray(0, length));
        this.#uploadRange(entry.buffer, words, 0, words.byteLength);
        entry.version = attribute.version;
      }
      if (bindings) bindings[slot] = entry;
      return entry.buffer;
    }
    if (attribute.gridTopology && !attribute.version && attribute.array === attribute.gridTopology.array) {
      attribute = attribute.gridTopology;
      this.gridIndices.add(attribute);
    }
    const array = attribute.array;
    const entry = this.#bufferEntry(attribute, usage);
    if (entry.version !== attribute.version) {
      const ranges = attribute.updateRanges;
      if (attribute.liveVersion === attribute.version && attribute.liveComponents > 0
          && attribute.liveComponents <= array.length) {
        // Scanned plants and rocks publish every live instance together.
        // Leave capacity outside the draw untouched, even on first upload.
        const end = Math.ceil(attribute.liveComponents * array.BYTES_PER_ELEMENT / 4) * 4;
        this.#uploadRange(entry.buffer, array, 0, end);
      } else if (entry.version >= 0 && attribute.version === entry.version + 1 && ranges?.length
          && validRanges(ranges, array.length)) {
        // Queue writes cover whole four-byte words. Read their neighbours
        // from the same CPU mirror, including the last partial word.
        const unit = array.BYTES_PER_ELEMENT;
        ranges.sort((a, b) => a.start - b.start);
        let start = 0, end = 0;
        for (const range of ranges) {
          if (!range.count) continue;
          const lo = Math.floor(range.start * unit / 4) * 4;
          const hi = Math.ceil((range.start + range.count) * unit / 4) * 4;
          if (lo > end) {
            if (end > start) this.#uploadRange(entry.buffer, array, start, end);
            start = lo;
          }
          end = Math.max(end, hi);
        }
        if (end > start) this.#uploadRange(entry.buffer, array, start, end);
      } else {
        // A camera cut can outrun speculative uploads. Complete the same
        // buffer before binding it, restarting if the CPU mirror changed.
        const start = entry.stagingVersion === attribute.version ? entry.staged : 0;
        this.#uploadRange(entry.buffer, array, start, Math.ceil(array.byteLength / 4) * 4);
      }
      // Other consumers see an empty list and safely do a full upload. A
      // consumer that missed a version cannot use only the last dirty range.
      if (attribute.dropAfterUpload) releaseVertexCopy(attribute);
      attribute.clearUpdateRanges?.();
      entry.version = attribute.version;
    }
    if (bindings) {
      entry.array = array;
      bindings[slot] = entry;
    }
    return entry.buffer;
  }

  #uploadRange(buffer, array, start, end) {
    if (start === end) return;
    this.uploadBytes += end - start;
    if (end <= array.byteLength) {
      this.device.queue.writeBuffer(buffer, start, array.buffer, array.byteOffset + start, end - start);
    } else {
      const bytes = new Uint8Array(end - start);
      bytes.set(new Uint8Array(array.buffer, array.byteOffset + start, array.byteLength - start));
      this.device.queue.writeBuffer(buffer, start, bytes);
    }
  }

  // Only immutable vertex streams, never bones or instance transforms. A partially filled
  // buffer stays at version -1 and can never be mistaken for a drawable one.
  stageStaticGeometry(root, budget) {
    let work = this.staticGroups.get(root);
    if (!work) {
      work = [];
      const textures = new Set();
      root.traverse(mesh => {
        if (!mesh.isMesh || mesh.isInstancedMesh || Array.isArray(mesh.material) || !resolveWorldMaterial(mesh.material)) return;
        const state = this.meshState(mesh.material, mesh);
        for (const slot of state.textures) {
          const texture = state.descriptor.uniforms[slot.uniform]?.value;
          if (!slot.texelData && texture && !texture.isRenderTargetTexture && !texture.isDepthTexture
              && !texture.isFramebufferTexture) textures.add(texture);
        }
        const layout = this.vertexLayout(state, mesh.geometry);
        const queueLayout = stream => {
          // What stands in for a missing attribute is made for each draw.
          for (const source of stream.sources) if (source && source !== stream.constants?.source) work.push([source, GPUBufferUsage.VERTEX]);
          // Skin indices can require a format conversion. Do it before
          // consuming the versioned stream, never for a whole rig at once.
          if (stream.updates.length) work.push([stream.updates, 0]);
        };
        queueLayout(layout);
        if (mesh.isSkinnedMesh && mesh.castShadow && state.descriptor.shadowLocations) {
          queueLayout(this.vertexLayout(state, mesh.geometry, false, false, false, true));
        }
        if (mesh.geometry.index) work.push([mesh.geometry.index, GPUBufferUsage.INDEX]);
      });
      // Three owns image copies and mip generation. Give each new texture
      // its own turn, separate from both pipeline creation and buffer writes.
      for (const texture of textures) work.push([texture, 0]);
      this.staticGroups.set(root, work);
    }
    while (work.length && budget >= 4) {
      const [source, usage] = work[work.length - 1];
      if (!usage) {
        work.pop();
        if (Array.isArray(source)) {
          for (const update of source) update();
          return false;
        }
        if (this.renderer.backend.get(source).texture) continue;
        this.gpuTexture(source);
        return work.length === 0;
      }
      const entry = this.#bufferEntry(source, usage);
      if (entry.version < 0) {
        const start = entry.stagingVersion === source.version ? entry.staged : 0;
        const size = Math.ceil(source.array.byteLength / 4) * 4;
        const end = Math.min(size, start + Math.floor(budget / 4) * 4);
        this.#uploadRange(entry.buffer, source.array, start, end);
        entry.staged = end;
        entry.stagingVersion = source.version;
        budget -= end - start;
        if (end < size) return false;
        if (source.dropAfterUpload) releaseVertexCopy(source);
        entry.version = source.version;
      }
      work.pop();
    }
    return work.length === 0;
  }

  // A tree's first shadow and colour draw otherwise pack two large
  // static buffers at once. Stage one variant per grant, using the very
  // same layout and buffer identities that the draw path will consume.
  stageTreeGeometry(mesh, shadow) {
    const material = shadow ? shadowMaterial(mesh.material, true) : mesh.material;
    const state = this.meshState(material, mesh);
    const layout = this.vertexLayout(state, mesh.geometry, true, false, false, shadow);
    for (const update of layout.updates) update();
    for (const source of layout.sources) if (source) this.gpuBuffer(source, GPUBufferUsage.VERTEX);
    if (!shadow && mesh.geometry.index) this.gpuBuffer(mesh.geometry.index, GPUBufferUsage.INDEX);
  }

  gpuTexture(texture, texelData = false) {
    if (!texture) return null;
    if (texture.isCloudVolume) return texture.texture;
    if (texelData) return this.texelData.resolve(texture);
    // initTexture uses three's own version check, including mip generation and
    // external image copies. Render attachments are allocated by the target.
    const attachment = texture.isRenderTargetTexture || texture.isDepthTexture || texture.isFramebufferTexture;
    if (!attachment || !this.renderer.backend.get(texture).texture) this.renderer.initTexture(texture);
    return this.renderer.backend.get(texture).texture;
  }

  emptyTexture(sampleType, dimension) {
    const key = sampleType + '/' + dimension;
    let gpu = this.emptyTextures.get(key);
    if (!gpu) {
      gpu = this.device.createTexture({
        label: 'wgsl-world.empty.' + key,
        size: [1, 1, dimension.startsWith('cube') ? 6 : 1],
        dimension: dimension === '3d' ? '3d' : '2d',
        format: EMPTY_FORMATS[sampleType], usage: GPUTextureUsage.TEXTURE_BINDING,
      });
      this.emptyTextures.set(key, gpu);
    }
    return gpu;
  }

  sampler(texture, filtering = true, compare) {
    texture ||= EMPTY_SAMPLING;
    // three's anisotropy, as WebGL's EXT_texture_filter_anisotropic applies it
    // (capped at 16); WebGPU allows it only when every filter is linear.
    const allLinear = filtering && texture.magFilter === THREE.LinearFilter && texture.minFilter === THREE.LinearMipmapLinearFilter;
    const anisotropy = allLinear ? Math.max(1, Math.min(16, Math.floor(texture.anisotropy || 1))) : 1;
    const last = this.textureSamplers.get(texture);
    if (last && last.wrapS === texture.wrapS && last.wrapT === texture.wrapT && last.wrapR === texture.wrapR
      && last.magFilter === texture.magFilter && last.minFilter === texture.minFilter && last.filtering === filtering
      && last.anisotropy === anisotropy && last.compare === compare) return last.sampler;
    const key = [texture.wrapS, texture.wrapT, texture.wrapR, texture.magFilter, texture.minFilter, filtering, anisotropy, compare].join('|');
    let s = this.samplers.get(key);
    if (!s) {
      const nearest = (filter) => filter === THREE.NearestFilter || filter === THREE.NearestMipmapNearestFilter || filter === THREE.NearestMipmapLinearFilter;
      const mipLinear = texture.minFilter === THREE.LinearMipmapLinearFilter || texture.minFilter === THREE.NearestMipmapLinearFilter;
      s = this.device.createSampler({
        addressModeU: wrap(texture.wrapS), addressModeV: wrap(texture.wrapT), addressModeW: wrap(texture.wrapR),
        magFilter: filtering && !nearest(texture.magFilter) ? 'linear' : 'nearest',
        minFilter: filtering && !nearest(texture.minFilter) ? 'linear' : 'nearest',
        mipmapFilter: filtering && mipLinear ? 'linear' : 'nearest',
        maxAnisotropy: anisotropy, compare: compare === true ? 'less-equal' : compare || undefined,
      });
      this.samplers.set(key, s);
    }
    this.textureSamplers.set(texture, { wrapS: texture.wrapS, wrapT: texture.wrapT, wrapR: texture.wrapR,
      magFilter: texture.magFilter, minFilter: texture.minFilter, filtering, anisotropy, compare, sampler: s });
    return s;
  }

  sampleType(texture) {
    if (!texture) return 'float';
    if (texture.isDepthTexture) return 'depth';
    if (INTEGER_FORMATS.has(texture.format)) return SIGNED_TYPES.has(texture.type) ? 'sint' : 'uint';
    if (texture.type === THREE.FloatType && !this.floatFilterable) return 'unfilterable-float';
    return 'float';
  }

  /* ---- pipelines */

  // A temporal draw uses the rewritten text alone. Keep the original as a
  // shared source key until a shadow, a private view or a colour pass needs it.
  shaderModule(code, label, sourceOnly = false) {
    let source = this.programs.get(code);
    if (!source) {
      this.programs.set(code, source = { label: label || 'wgsl-world', sourceOnly: true });
      this.sources.set(source, code);
    }
    if (sourceOnly) return source;
    if (!source.module) {
      const module = source.module = this.device.createShaderModule({ label: source.label, code });
      this.sources.set(module, code);
      module.getCompilationInfo().then(info => {
        for (const m of info.messages) if (m.type === 'error') console.error(`WGSL world material "${label}" ${m.lineNum}:${m.linePos} ${m.message}`);
      });
    }
    return source.module;
  }

  // Warm-up meshes often have cloned materials. Explicit bind group layouts
  // with the same entries are compatible, including across those clones.
  variants(module, signature) {
    let layouts = this.pipelineVariants.get(module);
    if (!layouts) this.pipelineVariants.set(module, layouts = new Map());
    let pipelines = layouts.get(signature);
    if (!pipelines) layouts.set(signature, pipelines = new Map());
    return pipelines;
  }

  // The group-2 layout depends on the sample types of the bound textures.
  materialState(material) {
    const desc = material.userData.wgslWorld;
    if (desc.onCompile && !desc.compiled) {
      desc.compiled = true;
      desc.onCompile(material, this.renderer);
    }
    const textures = desc.textures || [];
    let state = this.materials.get(material);
    // A changed texture (including a streamed replacement) can reuse the
    // pipeline layout as long as every sample type is still compatible.
    if (state?.descriptor === desc && state.version === (desc.version || 0)
        && state.sampleTypes.length === textures.length) {
      let i = 0;
      for (; i < textures.length; i++) {
        const slot = textures[i], type = state.sampleTypes[i];
        const texture = desc.uniforms[slot.uniform]?.value;
        if ((slot.sampleType || (texture ? this.sampleType(texture) : type)) !== type) break;
      }
      if (i === textures.length) return state;
    }
    const types = textures.map((t, i) => {
      const texture = desc.uniforms[t.uniform]?.value;
      return t.sampleType || (texture ? this.sampleType(texture) : state?.sampleTypes[i] || 'float');
    }).join(',');
    const layout = computeUniformLayout(desc.layout || []);
    const code = desc.adapt ? desc.adapt(desc.code, this.device) : desc.code;
    const module = this.shaderModule(FRAME_WGSL + (desc.pointSprites ? POINT_SPRITE_WGSL : '') + code, material.name, true);
    const entries = [];
    if (layout.byteSize) entries.push({ binding: 0, visibility: STAGES, buffer: { type: 'uniform' } });
    const sampleTypes = types ? types.split(',') : [];
    textures.forEach((t, i) => {
      const sampleType = sampleTypes[i];
      entries.push({ binding: t.binding, visibility: STAGES, texture: { sampleType, viewDimension: viewDimension(t) } });
      if (t.sampler) {
        const type = sampleType === 'float' ? 'filtering' : sampleType === 'depth' && t.sampler.compare ? 'comparison' : 'non-filtering';
        entries.push({ binding: t.sampler.binding, visibility: STAGES, sampler: { type } });
      }
    });
    for (let i = 0; i < (desc.buffers?.count(this.device) ?? 0); i++) {
      entries.push({ binding: desc.buffers.binding + i, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } });
    }
    const materialLayout = this.device.createBindGroupLayout({ label: `wgsl-world:${material.name || 'material'}`, entries });
    const signature = JSON.stringify(entries);
    state = {
      material, descriptor: desc, version: desc.version || 0, types, sampleTypes, layout, module, materialLayout,
      pipelineLayout: this.device.createPipelineLayout({ bindGroupLayouts: [this.frameLayout, this.objectLayout, materialLayout] }),
      attributes: desc.attributes || [['position', 'float32x3']],
      inputs: (desc.attributes || [['position', 'float32x3']]).map(([, type]) => shaderInput(type)),
      textures, shared: {}, scratch: layout.byteSize ? uniformScratch(layout.byteSize) : null,
      signature, pipelines: this.variants(module, signature),
    };
    this.materials.set(material, state);
    return state;
  }

  meshState(material, mesh, drawing = false) {
    let base = this.materials.get(material);
    const desc = material.userData.wgslWorld;
    // drawState already resolved every group-2 texture in this pass. Its
    // sample types cannot change while the shared binding is still valid.
    if (!drawing || desc.bindingScope !== 'pass' || base?.descriptor !== desc
        || base.version !== (desc.version || 0) || base.bindingPass !== this.passId
        || base.varyingPass === this.passId || (this.hooks && (
          mesh.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender
          || mesh.onBeforeShadow !== THREE.Object3D.prototype.onBeforeShadow))) {
      base = this.materialState(material);
    }
    return base.descriptor.deformation
      ? this.deformation.variant(base, mesh, this.frameLayout, this.objectLayout, FRAME_WGSL, this) : base;
  }

  // Vertex buffers for a geometry under a material's attribute list: one
  // slot per plain attribute, one per interleaved buffer, one stride-0 slot
  // for every attribute the geometry lacks. Cached per geometry and material
  // (terrain chunks share one geometry between the surface and its underlay).
  vertexLayout(state, geometry, instanced = false, instanceColor = false, points = false, shadow = false) {
    let perGeometry = this.layouts.get(geometry);
    if (!perGeometry) {
      this.layouts.set(geometry, perGeometry = new WeakMap());
      if (geometry.isStreamedGrid) this.streamBuffers.watch(geometry);
    }
    let variants = perGeometry.get(state);
    if (!variants) perGeometry.set(state, variants = []);
    const instanceSlots = Number(instanced) + Number(instanceColor);
    // Keep shader locations (including the instance matrix) fixed, but
    // don't bind, pack or upload surface-only attributes for depth draws.
    const locations = shadow && state.descriptor.shadowLocations;
    const variant = locations ? 4 + instanceSlots : points ? 3 : instanceSlots;
    let layout = variants[variant];
    if (layout && (!points || layout.index === geometry.index)) {
      // Grid attributes are installed before publication and never swapped.
      // Per-frame morph updates still flow through gpuBuffer by version.
      if (geometry.isStreamedGrid) return layout;
      let i = 0;
      for (; i < layout.fields.length; i++) {
        const field = layout.fields[i], attribute = geometry.attributes[field.name];
        if (attribute !== field.attribute || attribute?.data !== field.data || attribute?.offset !== field.offset) break;
      }
      if (i === layout.fields.length) return layout;
    }

    const buffers = [], sources = [], updates = [];
    let maxInstances = Infinity;
    let constants;
    const fields = [];
    for (let i = 0; i < (locations || state.attributes).length; i++) {
      const location = locations ? locations[i] : i;
      if (instanced && state.descriptor.instanceAliases?.some(a => a.shaderLocation === location)) continue;
      const [name] = state.attributes[location];
      const attribute = geometry.getAttribute(name);
      const input = state.inputs[location];
      // A scalar zero supplies (0,0,0,1) under all three numeric types.
      const bands = geometry.gridMorph && (state.descriptor.terrainCaster || state.descriptor.oceanGrid);
      // Resolve the static band input before vertexField inspects .array.
      // Reading the dynamic attribute would materialize the CPU grid.
      const source = bands && name === 'aLodMorph' ? gridBands(geometry.gridMorph) : attribute;
      let field = source ? vertexField(source, input, this.device.limits.maxVertexBufferArrayStride)
        : { source: null, arrayStride: 0, offset: 0, format: input.type + '32', stepMode: 'vertex' };
      if (bands) {
        // The ocean shell never participates in the near patch pass.
        // Both inputs can use the shared zero buffer. The shader reads
        // shell spacing from the object record (including motion history).
        if (name === 'aNearPatchPass' || name === 'aWaterCell') {
          field.source = this.oceanZeros ??= { array: new Float32Array(2), version: 0 };
          field.arrayStride = 0;
          field.offset = name === 'aNearPatchPass' ? 0 : 4;
        }
      }
      if (!attribute && state.material.defaultAttributeValues) {
        constants ??= constantVertexFields(state.material, state.attributes);
        field = constants.field(name, location, input);
      }
      if (points) field = pointField(field, geometry.index);
      if (field.update) updates.push(field.update);
      if (field.stepMode === 'instance' && field.arrayStride) maxInstances = Math.min(maxInstances, field.count);
      let slot = sources.indexOf(field.source);
      if (slot < 0) {
        slot = sources.length;
        sources.push(field.source);
        buffers.push({ arrayStride: field.arrayStride, stepMode: field.stepMode, attributes: [] });
      }
      buffers[slot].attributes.push({ shaderLocation: location, offset: field.offset, format: field.format });
      fields.push({ name, attribute, data: attribute?.data, offset: attribute?.offset });
    }
    // The heaps at the feet of the stones too: in the wide format they alone would want
    // another build of the ground's shader, and the first of them held the picture for it.
    const packedLand = !shadow && (geometry.gridMorph || geometry.isStreamedGrid) && state.descriptor.groundPosition
      && packGroundLayout(geometry, sources, buffers, this.streamBuffers);
    const vertexSlots = state.descriptor.instanceAliases ? 1 : this.device.limits.maxVertexBuffers - instanceSlots;
    updates.push(...packVertexSlots(buffers, sources, vertexSlots));
    layout = { buffers, sources, packedLand, key: JSON.stringify(buffers), instanceSlot: buffers.length, maxInstances,
      instanced, instanceColor, points, constants, index: geometry.index, updates, fields };
    variants[variant] = layout;
    return layout;
  }

  pipeline(material, state, kind, colorFormat, depthFormat, instanced, layout, samples = 1, clipDepth = false, faceCull, frontFace = 'ccw', warming = false) {
    const desc = material.userData.wgslWorld;
    // state may be a getter (e.g. a shell flipping sides as the camera crosses
    // it): its fixed-function fields are part of the pipeline key.
    const st = desc.state || {};
    const shadow = kind === 'shadow';
    const cullMode = shadow ? faceCull ?? shadowCullMode(material) : layout.points ? 'none' : faceCull ?? st.cullMode ?? 'back';
    const alphaToCoverageEnabled = samples > 1 && material.alphaToCoverage === true;
    const blendKey = typeof st.blend === 'object' ? JSON.stringify(st.blend) : st.blend;
    const entryPoint = layout.instanceColor ? desc.instanceColorVertex : (shadow && desc.shadowVertex)
      || (instanced && desc.instanceVertex) || 'vs';
    const temporal = kind.startsWith('temporal');
    const halfRes = kind === 'half-res';
    // Keep the last resolved variant with the layout that defines the vertex
    // inputs. A double-sided transparent mesh alternates two cull modes.
    const slot = (temporal ? 3 : halfRes ? 6 : 0) + (shadow ? 0 : cullMode === 'front' ? 1 : 2);
    const hot = layout.recent?.[slot];
    if (hot && hot.entry.pipeline && !(warming === true && hot.entry.finish) && hot.colorFormat === colorFormat && hot.depthFormat === depthFormat
      && hot.samples === samples && hot.clipDepth === clipDepth && hot.frontFace === frontFace
      && hot.cullMode === cullMode && hot.coverage === alphaToCoverageEnabled && hot.blend === blendKey
      && hot.depthTest === st.depthTest && hot.depthWrite === st.depthWrite && hot.bias === st.depthBias
      && hot.slope === st.depthBiasSlopeScale && hot.topology === st.topology
      && hot.kind === kind && hot.vertex === entryPoint && hot.shadowEntry === desc.shadowEntry) return hot.entry.pipeline;
    const streamMask = temporal ? Number(kind.split(':')[1]) || 0 : 0;
    const lighting = temporal && kind.includes('-light');
    const fragment = lighting ? 'lightingFragment' : temporal ? 'temporalFragment'
      : halfRes ? (desc.halfResEntry || 'fs_half') : shadow ? desc.shadowEntry : 'fs';
    const key = [kind, colorFormat, depthFormat, samples, clipDepth, instanced, layout.instanceColor, layout.points,
      layout.key, cullMode, frontFace, alphaToCoverageEnabled, st.depthBias, st.depthBiasSlopeScale,
      st.depthTest, st.depthWrite, st.topology, blendKey, entryPoint, fragment].join('|');
    let entry = state.pipelines.get(key);
    if (!entry) state.pipelines.set(key, entry = {});
    const required = !warming && !entry.refused && (!this.deferPipelines || desc.firstDrawRequired);
    layout.recent ??= [];
    layout.recent[slot] = { entry, colorFormat, depthFormat, samples, clipDepth, frontFace,
      cullMode, coverage: alphaToCoverageEnabled, blend: blendKey, depthTest: st.depthTest,
      depthWrite: st.depthWrite, bias: st.depthBias, slope: st.depthBiasSlopeScale,
      topology: st.topology, vertex: entryPoint, shadowEntry: desc.shadowEntry, kind };
    // (what stands in for the whole program from orbit is not all that there is to wait for)
    if (warming === true && entry.finish) return entry.finish();
    if (entry?.pipeline) return entry.pipeline;
    if (!entry.ready || required) {
      const variantState = layout.recent[slot];
      const options = { desc, st, temporal, halfRes, instanced, streamMask, lighting, fragment, required, warming };
      if (warming && temporal
          && !this.motions.get(state.module)?.has(motionKey(state, layout, desc, entryPoint, kind))) {
        // The caller puts the material back as it was, so its state is read now.
        options.st = { ...st };
        const turn = this.unhurried ? this.#turn() : this.#batch();
        entry.ready = turn.then(() => entry.pipeline
          ?? this.#compilePipeline(material, state, layout, variantState, options));
        entry.ready.catch(() => {}); // the compile reports its own
        return entry.ready;
      }
      const result = this.#compilePipeline(material, state, layout, variantState, options);
      if (result || warming) return result;
    }
    if (warming) return entry.ready;
    if (!desc.pendingCode || shadow || halfRes) return null;
    // Keep the real entry pending. All bodies with this program share
    // the same temporary pipeline, including after a system change.
    if (!entry.preview) {
      const module = this.shaderModule(FRAME_WGSL + desc.pendingCode, material.name + '.preview');
      entry.preview = this.#compilePipeline(material, { ...state, module }, layout,
        { ...layout.recent[slot], entry: {} }, {
          desc, st, temporal, halfRes, instanced, streamMask, lighting, fragment, required: true, warming: false,
        });
    }
    return entry.preview;
  }

  // Enumeration owns the temporary material and layer state. Generating
  // new temporal programs only needs the snapshot taken above. Share one
  // time budget across concurrent preparation calls, without serialising
  // the driver's promises or waiting on a busy animation frame.
  #batch() {
    const next = () => {
      if (performance.now() < this.batchEnd) return;
      return (globalThis.scheduler?.yield?.() ?? new Promise(resolve => setTimeout(resolve, 0)))
        .then(() => { this.batchEnd = performance.now() + 12; });
    };
    return this.batches = (this.batches ?? Promise.resolve()).then(next);
  }

  // Writing one text can take ten milliseconds. A page in the background gets no frames.
  #turn() {
    const frame = () => new Promise(resolve => {
      const late = setTimeout(resolve, 60);
      requestAnimationFrame(() => { clearTimeout(late); setTimeout(resolve, 0); });
    });
    return this.turns = (this.turns ?? Promise.resolve()).then(frame);
  }

  #halfResPass(whole = false) {
    const module = (code, label) => this.shaderModule(code, label);
    return whole ? this.wholeRes ??= new HalfResTransparent(this.device, module, 1) : this.halfRes ??= new HalfResTransparent(this.device, module);
  }

  // A program made on the spot is handed over even if the driver had no memory for it, and
  // whatever pass it is used in then draws nothing. It is taken back and asked for in the
  // background, where it is tried again (shader-lease.js).
  #orRefused(entry, label, make, instead) {
    const { device } = this;
    device.pushErrorScope('internal'); device.pushErrorScope('out-of-memory');
    make();
    const made = entry.pipeline;
    Promise.all([device.popErrorScope(), device.popErrorScope()]).then((errors) => {
      const error = errors.find(Boolean); if (!error) return;
      console.error(label, error.message);
      entry.refused = true; if (entry.pipeline === made) entry.pipeline = null;
      instead?.();
    }, () => {});
  }

  // Keep the closures for asynchronous compilation out of the hot lookup.
  // The slot already captures the resolved (possibly dynamic) state.
  #compilePipeline(material, state, layout, variantState, {
    desc, st, temporal, halfRes, instanced, streamMask, lighting, fragment, required, warming,
  }) {
    const { entry, kind, colorFormat, depthFormat, samples, clipDepth, frontFace,
      cullMode, coverage: alphaToCoverageEnabled, vertex: entryPoint } = variantState;
    const buffers = layout.buffers.slice();
    if (instanced) {
      buffers.push({
        arrayStride: 64, stepMode: 'instance',
        attributes: [0, 1, 2, 3].map((c) => ({ shaderLocation: state.attributes.length + c, offset: c * 16, format: 'float32x4' }))
          .concat(desc.instanceAliases || []),
      });
    }
    if (layout.instanceColor) {
      buffers.push({ arrayStride: desc.patchWind ? 16 : 12, stepMode: 'instance',
        attributes: [{ shaderLocation: state.attributes.length + 4, offset: 0, format: desc.patchWind ? 'float32x4' : 'float32x3' }] });
    }
    let module = state.module;
    // Do not let a fully hidden ring or background keep rejecting cloud
    // history. A participating medium supplies alpha for both mask targets.
    const volumeMotion = temporal && hasVolumeMotion(this.sources.get(module));
    // Two frame textures and one additional array for the winning samples.
    const resolve = temporal && desc.fromOrbit && state.sampleTypes.length + 3 <= this.device.limits.maxSampledTexturesPerShaderStage;
    if (temporal) {
      // One text serves every material that shares the program.
      let texts = this.motions.get(module);
      if (!texts) this.motions.set(module, texts = new Map());
      const text = motionKey(state, layout, desc, entryPoint, kind);
      if (!texts.has(text)) {
        const code = temporalShader(this.sources.get(module), entryPoint, kind.startsWith('temporal-blend'),
          streamMask, state.attributes, layout.points, desc.temporalWater, lighting, resolve ? groundResolveWGSL : null);
        texts.set(text, this.shaderModule(code, material.name + '.motion'));
      }
      module = texts.get(text);
    } else if (module.sourceOnly) {
      module = module.module ?? this.shaderModule(this.sources.get(module), module.label);
    }
    const constants = temporal ? desc.temporalConstants : undefined;
    const vertex = { module, entryPoint: temporal ? 'temporalVertex' : entryPoint, buffers,
      constants: layout.packedLand ? { ...constants, packedLand: 1 } : constants };
    let descriptor;
    if (kind === 'shadow') {
      descriptor = {
        label: `wgsl-world-shadow:${material.name || 'material'}`,
        layout: state.pipelineLayout,
        vertex,
        fragment: desc.shadowEntry ? { module, entryPoint: desc.shadowEntry, targets: [] } : undefined,
        primitive: { topology: st.topology || 'triangle-list', cullMode, frontFace: 'ccw' },
        // Shadow maps keep WebGL's depth sense: near 0, far 1, LEQUAL.
        depthStencil: { format: depthFormat, depthWriteEnabled: true, depthCompare: 'less-equal' },
      };
    } else {
      const blend = typeof st.blend === 'object' ? st.blend : BLEND[st.blend] || undefined;
      // Navigation glows and other additive overlays emit light without
      // replacing the physical surface behind their billboard.
      const keepReceiver = lighting && st.depthWrite === false && blend?.color.dstFactor === 'one'
        && (blend.color.operation ?? 'add') === 'add';
      const receiverWrites = keepReceiver || st.decal ? 0 : GPUColorWrite.ALL;
      const halfLayout = halfRes ? (state.halfLayout ??= this.device.createPipelineLayout({
        bindGroupLayouts: [this.frameLayout, this.objectLayout, state.materialLayout,
          this.#halfResPass().depthBindLayout],
      })) : null;
      if (halfRes && warming) { this.halfRes.prewarm(colorFormat); if (desc.fullResWithin) this.#halfResPass(true).prewarm(colorFormat); }
      descriptor = {
        label: `wgsl-world:${material.name || 'material'}`,
        layout: halfLayout || (temporal ? this.#temporalLayout(state, streamMask) : state.pipelineLayout),
        vertex,
        fragment: { module, entryPoint: fragment, constants, targets: halfRes ? [
          { format: colorFormat, blend },
          { format: 'r16float', blend: {
            color: { operation: 'max', srcFactor: 'one', dstFactor: 'one' },
            alpha: { operation: 'max', srcFactor: 'one', dstFactor: 'one' },
          } },
        ] : [{ format: colorFormat, blend },
          ...(temporal ? temporalFormats.map((format, i) => ({ format, writeMask: i === 3 ? receiverWrites : GPUColorWrite.ALL,
            blend: !kind.startsWith('temporal-blend') || i === 3 ? undefined : i === 0 || volumeMotion ? BLEND.alpha : {
              color: { operation: 'max', srcFactor: 'one', dstFactor: 'one' },
              alpha: { operation: 'max', srcFactor: 'one', dstFactor: 'one' },
            } })) : []), ...(lighting ? lightingFormats.map(format => ({ format, writeMask: receiverWrites })) : [])] },
        multisample: { count: samples, alphaToCoverageEnabled },
        primitive: {
          topology: layout.points ? 'triangle-list' : st.topology || 'triangle-list', cullMode, frontFace,
          ...(this.unclippedDepth && !clipDepth && !layout.points ? { unclippedDepth: true } : {}),
        },
        ...(halfRes ? {} : { depthStencil: {
          format: depthFormat,
          depthWriteEnabled: st.depthWrite !== false,
          depthBias: st.depthBias || 0, depthBiasSlopeScale: st.depthBiasSlopeScale || 0,
          // Reversed depth: near is 1, far is 0.
          depthCompare: st.depthTest === false ? 'always' : 'greater-equal',
        } }),
      };
    }
    // Use current-frame coverage only. The colour draw still evaluates
    // both poses for motion and shares the same bindings and projection.
    const prepass = desc.depthEntry && temporal && st.depthWrite !== false && st.depthTest !== false
      ? { ...descriptor, label: descriptor.label + ':coverage',
          vertex: { ...vertex, entryPoint: desc.depthVertex ?? vertex.entryPoint },
          fragment: { module, entryPoint: desc.depthEntry,
          targets: descriptor.fragment.targets.map(({ format }) => ({ format, writeMask: 0 })) } }
      : null;
    // At this point only the winning depth may shade. Keep the cutout
    // test for coplanar leaves. The regular pipeline still handles draws
    // with no prepass, including standalone captures and grouped meshes.
    const covered = prepass && { ...descriptor, label: descriptor.label + ':covered',
      depthStencil: { ...descriptor.depthStencil, depthCompare: 'equal', depthWriteEnabled: false } };
    // Ground is shaded after the plants on it, against its own depth.
    const ahead = desc.depthFirst && temporal ? { ...descriptor, label: descriptor.label + ':depth',
      vertex: desc.groundPosition ? { ...vertex, entryPoint: desc.groundPosition } : vertex,
      fragment: { module, entryPoint: desc.depthFirst,
        targets: descriptor.fragment.targets.map(({ format }) => ({ format, writeMask: 0 })) } } : null;
    if (prepass || ahead) this.depthVariants ??= new WeakMap();
    const terrainVariants = (depth) => {
      const variants = { depth };
      if (desc.groundPosition) {
        // Preserve the colour slots so the two passes can lease one bundle's
        // bindings. Only the existing position, shape and band streams fetch.
        const inputs = new Set(desc.shadowLocations);
        const shape = buffers.map(buffer => {
          const attributes = buffer.attributes.filter(field => inputs.has(field.shaderLocation));
          return attributes.length ? { ...buffer, attributes } : null;
        });
        this.device.createRenderPipelineAsync({ ...ahead, label: descriptor.label + ':grid-depth',
          vertex: { ...vertex, buffers: shape, entryPoint: 'gridPosition' } }).then(
          pipeline => { variants.gridDepth = pipeline; },
          error => console.warn('Terrain grid depth unavailable', error),
        );
      }
      if (desc.distantLand) { variants.source = descriptor; variants.forms = {}; }
      if (resolve) variants.canResolve = true;
      return variants;
    };
    // Whoever's driver turns the whole program of the ground down is given its short form to
    // stand on, before anything else that is waiting, till the whole of it can be had.
    const depthAhead = (urgent) => this.device.createRenderPipelineAsync({ ...ahead, urgent }).catch((error) => { console.error(`${descriptor.label}:depth`, error); return null; });
    const standIn = ahead && desc.fromOrbit ? () => entry.standIn ??= Promise.all([
      this.device.createRenderPipelineAsync({ ...groundForm(descriptor, 'fromOrbit'), urgent: true }), depthAhead(true)]).then(([pipeline, depth]) => {
      if (depth) this.depthVariants.set(pipeline, { depth });   // (without its depth beforehand it is only slower)
      return entry.pipeline ??= pipeline;
    }) : null;
    if (required) {
      this.#orRefused(entry, descriptor.label, () => {
        entry.pipeline = this.device.createRenderPipeline(descriptor);
        if (prepass) this.depthVariants.set(entry.pipeline, {
          depth: this.device.createRenderPipeline(prepass),
          shade: this.device.createRenderPipeline(covered),
        });
        else if (ahead) this.depthVariants.set(entry.pipeline, terrainVariants(this.device.createRenderPipeline(ahead)));
      }, () => {
        if (!standIn) return;
        standIn().catch((error) => console.error(descriptor.label, error));
        entry.ready ??= Promise.all([this.device.createRenderPipelineAsync(descriptor), depthAhead()]).then(([pipeline, depth]) => {
          if (depth) this.depthVariants.set(pipeline, terrainVariants(depth));
          return entry.pipeline = pipeline;
        });
        entry.ready.catch((error) => console.error(descriptor.label, error));
      });
      return entry.pipeline;
    }
    // From high over a world its ground is drawn with the short form of its program, which
    // compiles in a quarter of the time. The whole one is made once the driver owes nothing
    // else, or as soon as it is wanted.
    const short = warming === 'orbit' && ahead && desc.fromOrbit;
    const compile = this.device.createRenderPipelineAsync(short ? groundForm(descriptor, 'fromOrbit')
      : standIn ? { ...descriptor, refused: () => { if (!entry.pipeline) standIn().catch(() => {}); } } : descriptor);
    entry.ready = (prepass
      ? Promise.all([compile, this.device.createRenderPipelineAsync(prepass),
          this.device.createRenderPipelineAsync(covered)]).then(([pipeline, depth, shade]) => {
          this.depthVariants.set(pipeline, { depth, shade });
          return pipeline;
        })
      : ahead ? Promise.all([compile, depthAhead()]).then(([pipeline, depth]) => {
          if (!depth) return pipeline;
          const variants = terrainVariants(depth);
          this.depthVariants.set(pipeline, variants);
          if (short) {
            variants.forms.fromOrbit = pipeline;
            let whole = null;
            const finish = () => {
              this.unfinished.delete(finish);
              if (!whole) {
                whole = this.device.createRenderPipelineAsync(descriptor).then(made => {
                  this.depthVariants.set(made, variants);
                  entry.finish = variants.finish = null;
                  return entry.pipeline = made;
                });
                whole.catch(error => console.error(descriptor.label, error));
              }
              return whole;
            };
            entry.finish = variants.finish = finish;
            this.unfinished.add(finish);
          }
          return pipeline;
        })
      : compile).then((pipeline) => {
      // (the whole of it takes the place of what stood in for it)
      if (!entry.pipeline || entry.standIn) entry.pipeline = pipeline;
      return entry.pipeline;
    }, (error) => {
      entry.refused = true;
      if (short) entry.ready = null;   // (it is asked for again when it is wanted)
      if (!standIn || short) throw error;
      console.error(descriptor.label, error);
      return standIn();
    });
    // Report failed speculative compiles even if nobody is awaiting a prewarm.
    entry.ready.catch(error => console.error(descriptor.label, error));
    return warming ? entry.ready : null;
  }

  // Enumerate the variants synchronously, while the caller owns the temporary
  // layer mask and visibility. Await only GPU compilation, after restoration.
  prewarm(scene, camera, target, { foreground, parked, temporal = false, lighting = false, programsOnly = false, orbital = false } = {}) {
    this.renderer.initRenderTarget(target);
    const color = this.gpuTexture(target.texture);
    const depth = this.gpuTexture(target.depthTexture || this.renderer._textures.get(target).depthTexture);
    const pending = new Set();
    if (foreground?.msaaSamples > 1 && !temporal && !lighting) {
      pending.add(this.#primePipeline(color.format, 'depth32float', foreground.msaaSamples, true));
    }
    const foregroundLayers = new THREE.Layers();
    foregroundLayers.disableAll();
    for (const layer of foreground?.layers || []) foregroundLayers.enable(layer);
    for (const layer of foreground?.layerCameras?.keys() || []) foregroundLayers.enable(layer);
    // A compile camera can itself be restricted to a foreground layer.
    // Its draws always clip depth, even for the parked interior. Only
    // layers also drawn in the world need a second, unclipped family.
    const worldLayers = new THREE.Layers();
    worldLayers.mask = camera.layers.mask & ~foregroundLayers.mask;
    for (const layer of parked?.layers || []) worldLayers.disable(layer);
    scene.traverse(mesh => {
      if (!(mesh.isMesh || mesh.isPoints || mesh.isSprite) || mesh.userData.voxels) return;
      const inWorld = mesh.layers.test(worldLayers);
      const inForeground = mesh.layers.test(foregroundLayers);
      const inParked = parked?.layers.some(layer => mesh.layers.isEnabled(layer));
      if (!inWorld && !inForeground && !inParked) return;
      const instanced = Boolean(mesh.isInstancedMesh);
      const streamMask = (temporal || lighting) ? temporalStreams(mesh) : 0;
      for (const material of [].concat(mesh.material || [])) {
        const desc = resolveWorldMaterial(material);
        if (!desc || (mesh.isPoints && !desc.pointSprites)) continue;
        const high = desc.fromOrbit && (orbital || overhead(desc.fromOrbit, desc.fromOrbit.over, camera, target.height));
        const state = this.meshState(material, mesh);
        if (!programsOnly) for (const slot of state.textures) {
          const texture = desc.uniforms[slot.uniform]?.value;
          if (texture) this.gpuTexture(texture, slot.texelData);
        }
        const useColor = Boolean(instanced && desc.instanceColorVertex && mesh.instanceColor);
        const layout = this.vertexLayout(state, mesh.geometry, instanced, useColor, !!mesh.isPoints);
        const split = !mesh.isPoints && material.transparent && material.side === THREE.DoubleSide && !material.forceSinglePass;
        const front = desc.phase === 'transparent' && mesh.matrixWorld.determinant() < 0 ? 'cw' : 'ccw';
        const baseKind = desc.phase === 'transparent' ? 'temporal-blend' : 'temporal';
        const kinds = [];
        if (!temporal) kinds.push('color');
        if (temporal) kinds.push(`${baseKind}:${streamMask}`);
        if (lighting) kinds.push(`${baseKind}-light:${streamMask}`);
        if (desc.halfRes) kinds.push('half-res');
        const warmColor = (kind, samples, clip) => {
          for (const side of split ? DOUBLE_DRAW : SINGLE_DRAW) {
            pending.add(this.pipeline(material, state, kind, color.format,
              kind === 'half-res' ? 'none' : depth.format, instanced, layout,
              samples, clip, side, front, high ? 'orbit' : true));
          }
        };
        const warmPass = () => {
          for (const kind of kinds) {
            const single = kind !== 'color';
            if (inWorld) warmColor(kind, single ? 1 : depth.sampleCount, false);
            if (!single && inForeground && foreground.msaaSamples > 1) warmColor(kind, foreground.msaaSamples, true);
            // Keeping scene depth or drawing with TemporalInputs selects the
            // single-sample HDR target even for multisampled foreground layers.
            if (inForeground || inParked) warmColor(kind, 1, true);
          }
        };
        warmPass();
        // Transparent coats that toggle depthWrite at runtime (e.g. canopy coat
        // fading as the camera crosses the glass) need both depth-write variants.
        if (desc.phase === 'transparent' && material.depthWrite === true) {
          material.depthWrite = false;
          try { warmPass(); } finally { material.depthWrite = true; }
        }
        if (mesh.castShadow && !mesh.isPoints && desc.castShadow !== false) {
          const caster = shadowMaterial(material, instanced);
          const shadowState = caster === material ? state : this.materialState(caster);
          const shadowLayout = this.vertexLayout(shadowState, mesh.geometry, instanced, false, false, true);
          pending.add(this.pipeline(caster, shadowState, 'shadow', null, SHADOW_FORMAT, instanced, shadowLayout,
            1, false, shadowCullMode(material), 'ccw', true));
          // Terrain cascades with a receiver-plane sample matrix use the
          // front surface even when the ordinary shadow pass culls it.
          if (desc.terrainCaster && shadowCullMode(material) !== 'back') {
            pending.add(this.pipeline(material, state, 'shadow', null, SHADOW_FORMAT, instanced, shadowLayout,
              1, false, 'back', 'ccw', true));
          }
        }
      }
    });
    return Promise.all(pending);
  }

  // Use only where every vertex is past the last scan transition. The
  // sphere already includes morphs and skirts. Allow for the lifted
  // forest (at most 64 m), the landing pad and rounding at the limb.
  groundDepth(own, mesh, camera, desc) {
    const variants = this.depthVariants?.get(own);
    const geometry = mesh.geometry;
    if (!variants?.gridDepth || !geometry.gridMorph || !geometry.boundingSphere) return variants?.depth;
    const surface = geometry.attributes.aExtra?.data;
    const wood = geometry.attributes.aExtra?.offset + 3, delta = geometry.attributes.aExtraDelta?.offset + 3;
    if (surface?.constantMask && (surface.constantMask & (1 << wood)) && (surface.constantMask & (1 << delta))
        && surface.read(0, wood) === 0 && surface.read(0, delta) === 0) return variants.gridDepth;
    const rise = desc.uniforms.uWoodRise.value;
    const sphere = _landBounds.copy(geometry.boundingSphere).applyMatrix4(mesh.matrixWorld);
    const distance = sphere.center.applyMatrix4(camera.matrixWorldInverse).length();
    const extent = sphere.radius + (2 + Math.abs(desc.uniforms.uLandingPad.value.w)) * mesh.matrixWorld.getMaxScaleOnAxis();
    return distance + extent < rise.x || distance - extent > rise.w ? variants.gridDepth : variants.depth;
  }

  // The ground has a program for each of three heights: the whole of it, one without what is
  // only seen from close by (distantLand), and one without all that a pixel from orbit is too
  // wide for (fromOrbit). They draw the same picture. Each is compiled when it is first wanted,
  // and until then the ground is drawn with what there is.
  distantPipeline(own, mesh, camera, desc, height) {
    const variants = this.depthVariants?.get(own);
    if (!variants?.source || !mesh.geometry.boundingSphere) return own;
    const sphere = _landBounds.copy(mesh.geometry.boundingSphere).applyMatrix4(mesh.matrixWorld);
    const margin = (128 + Math.abs(desc.uniforms.uLandingPad.value.w)) * mesh.matrixWorld.getMaxScaleOnAxis();
    const nearest = sphere.center.applyMatrix4(camera.matrixWorldInverse).length() - sphere.radius - margin;
    const orbit = desc.fromOrbit, clear = Math.max(nearest, orbit?.over ?? 0);
    if (orbit && overhead(orbit, clear, camera, height)) return this.#groundForm(variants, 'fromOrbit') || own;
    variants.finish?.();
    if (clear <= desc.distantLand) return own;
    return this.#groundForm(variants, 'distantLand') || own;
  }

  #groundForm({ source, forms }, form) {
    if (forms[form] === undefined) {
      forms[form] = null;
      this.device.createRenderPipelineAsync(groundForm(source, form)).then(
        pipeline => { forms[form] = pipeline; },
        error => console.warn('Distant terrain unavailable', form, error),
      );
    }
    return forms[form];
  }

  drawState(mesh, state, desc, group = null, temporal, camera) {
    let draws = this.draws;
    if (group) {
      draws = this.groupDraws.get(group);
      if (!draws) this.groupDraws.set(group, draws = new WeakMap());
    }
    let entry = draws.get(mesh);
    if (!entry) {
      entry = {};
      draws.set(mesh, entry);
    }
    if (desc.bindingScope === 'pass') {
      if (this.hooks && (mesh.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender
        || mesh.onBeforeShadow !== THREE.Object3D.prototype.onBeforeShadow)) state.varyingPass = this.passId;
      if (state.bindingPass === this.passId && state.varyingPass !== this.passId) {
        entry.materialGroup = state.passGroup;
        return entry;
      }
      state.bindingPass = this.passId;
    }
    if (this.hooks) desc.beforeBind?.();
    let binding = state.shared;
    if (temporal) {
      if (desc.bindingScope === 'pass' && state.varyingPass !== this.passId) binding = state.temporalShared ??= {};
      else {
        entry.temporalMaterials ??= new WeakMap();
        binding = entry.temporalMaterials.get(state);
        if (!binding) entry.temporalMaterials.set(state, binding = {});
      }
    }
    // Each cascade submits before the next one. Its pass-wide plant
    // constants can share a page, independently of colour and draw hooks.
    const plantShadow = !camera && !temporal && this.batchPlantUniforms
      && desc.bindingScope === 'pass' && desc.cascadeInvariant
      && state.varyingPass !== this.passId && mesh.userData.vegetationKind;
    if (plantShadow) binding = state.plantShadow ??= {};
    if (state.scratch) {
      packUniforms(state.layout, desc.uniforms, state.scratch);
      const words = state.scratch.u32;
      if (temporal) {
        const previous = previousValues(binding, camera, temporal.frame, words);
        binding.pair ??= new Uint32Array(words.length * 2);
        binding.pair.set(words);
        binding.pair.set(previous, words.length);
        if (this.batchPlantUniforms
            && mesh.userData.vegetationKind && desc.bindingScope === 'pass'
            && state.varyingPass !== this.passId) {
          this.plantUniforms ??= new PlantUniforms(this.device);
          this.plantUniforms.stage(binding, binding.pair, desc.phase);
        } else {
          if (binding.plantSlot) {
            binding.plantSlot = null;
            binding.materialGroup = null;
          }
          if (!binding.uniformBuffer) binding.uniformBuffer = this.device.createBuffer({ label: 'wgsl-world.material-pair',
            size: binding.pair.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
          this.#uploadUniforms(binding.uniformBuffer, binding.pair);
        }
      } else if (plantShadow) {
        this.plantUniforms ??= new PlantUniforms(this.device);
        this.plantUniforms.stage(binding, words, 'shadow');
      } else if (!sameWords(binding.words, words)) {
        if (binding.passId === this.passId) {
          // The shared snapshot is already referenced by this command buffer.
          if (entry.privateState !== state) {
            entry.privateBinding?.uniformBuffer?.destroy();
            entry.privateState = state;
            entry.privateBinding = {};
          }
          binding = entry.privateBinding;
        }
        if (binding === state.shared || !sameWords(binding.words, words)) {
          if (!binding.uniformBuffer) {
            binding.uniformBuffer = this.device.createBuffer({ label: 'wgsl-world.material',
              size: words.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
            binding.words = new Uint32Array(words.length);
          }
          this.device.queue.writeBuffer(binding.uniformBuffer, 0, words);
          binding.words.set(words);
        }
      }
      binding.passId = this.passId;
    }
    // Compare the actual GPU handles in place. Most draws only refresh
    // uniform contents and don't need a new array or a new bind group.
    const resources = binding.bound ??= [];
    let cursor = 0;
    for (let i = 0; i < state.textures.length; i++) {
      const slot = state.textures[i];
      const texture = desc.uniforms[slot.uniform]?.value;
      const gpu = this.gpuTexture(texture, slot.texelData) || this.emptyTexture(state.sampleTypes[i], viewDimension(slot));
      if (resources[cursor] !== gpu) binding.materialGroup = null;
      resources[cursor++] = gpu;
      if (slot.sampler) {
        const sampler = this.sampler(texture, state.sampleTypes[i] === 'float', slot.sampler.compare);
        if (resources[cursor] !== sampler) binding.materialGroup = null;
        resources[cursor++] = sampler;
      }
    }
    const buffers = desc.buffers?.of(this);
    if (buffers) for (const buffer of buffers) {
      if (resources[cursor] !== buffer) binding.materialGroup = null;
      resources[cursor++] = buffer;
    }
    if (!binding.materialGroup) {
      const entries = [];
      if (binding.plantSlot) entries.push({ binding: 0, resource: binding.plantSlot.resource });
      else if (binding.uniformBuffer) entries.push({ binding: 0, resource: { buffer: binding.uniformBuffer } });
      let index = 0;
      for (let i = 0; i < state.textures.length; i++) {
        const slot = state.textures[i];
        const aspect = state.sampleTypes[i] === 'depth' ? 'depth-only' : 'all';
        entries.push({ binding: slot.binding, resource: resources[index++].createView({ dimension: viewDimension(slot), aspect }) });
        if (slot.sampler) entries.push({ binding: slot.sampler.binding, resource: resources[index++] });
      }
      buffers?.forEach((buffer, i) => entries.push({ binding: desc.buffers.binding + i, resource: { buffer } }));
      binding.materialGroup = this.device.createBindGroup({ layout: state.materialLayout, entries });
    }
    if (desc.bindingScope === 'pass') state.passGroup = binding.materialGroup;
    entry.materialGroup = binding.materialGroup;
    return entry;
  }

  #temporalLayout(state, streams) {
    const key = streams ? 'streamLayout' : 'pairLayout';
    return state[key] ??= this.device.createPipelineLayout({ bindGroupLayouts: [
      this.frameLayout, streams ? this.streams.layout : this.pairLayout, state.materialLayout,
      ...(state.deformationLayout ? [state.deformationLayout] : []),
    ] });
  }

  // A draw hook can submit a nested view. Lease its CPU staging area and
  // group independently until the corresponding command buffer is submitted.
  #acquireObjects(count, temporal = false) {
    // Shadows, captures and single-frame passes do not read prior transforms.
    // Keep their shorter dynamic offsets separate from the temporal bindings.
    const pool = temporal ? this.pairBatches : this.objectBatches;
    const batch = pool.pop() || { capacity: 0, pool, bytes: temporal ? PAIR_BYTES : OBJECT_BYTES };
    batch.count = 0;
    if (count <= batch.capacity) return batch;
    const alignment = this.device.limits.minUniformBufferOffsetAlignment;
    batch.stride = Math.ceil(batch.bytes / alignment) * alignment;
    batch.capacity = Math.max(count, batch.capacity * 2);
    batch.buffer?.destroy();
    const size = batch.capacity * batch.stride;
    batch.buffer = this.device.createBuffer({ label: 'wgsl-world.objects', size,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    batch.group = this.device.createBindGroup({ layout: temporal ? this.pairLayout : this.objectLayout,
      entries: [{ binding: 0, resource: { buffer: batch.buffer, size: batch.bytes } }] });
    batch.data = new Float32Array(size / 4);
    batch.offsets = Uint32Array.from({ length: batch.capacity }, (_, i) => i * batch.stride);
    // Views belong to the staging allocation, not to an individual mesh.
    // Rebuild on growth and keep nested draws on their own leased batch.
    if (temporal) batch.current = Array.from(batch.offsets, offset =>
      new Float32Array(batch.data.buffer, offset, OBJECT_BYTES / 4));
    return batch;
  }

  #bindObject(pass, batch, mesh, view, temporal, camera, slot = batch.count) {
    _mv.multiplyMatrices(view, mesh.matrixWorld);
    _n.getNormalMatrix(_mv);
    batch.count = Math.max(batch.count, slot + 1);
    const o = batch.data, base = batch.offsets[slot] / 4;
    o.set(mesh.matrixWorld.elements, base);
    o.set(_mv.elements, base + 16);
    const n = _n.elements;
    o[base + 32] = n[0]; o[base + 33] = n[1]; o[base + 34] = n[2];
    o[base + 36] = n[3]; o[base + 37] = n[4]; o[base + 38] = n[5];
    o[base + 40] = n[6]; o[base + 41] = n[7]; o[base + 42] = n[8];
    o[base + 44] = mesh.receiveShadow ? 1 : 0;
    writeGridMorph(o, base, mesh.geometry);
    if (temporal) {
      this.objectHistory ??= new WeakMap();
      let record = this.objectHistory.get(mesh);
      if (!record) this.objectHistory.set(mesh, record = {});
      o.set(previousObject(record, camera, temporal.frame, batch.current[slot], mesh.userData.stands), base + OBJECT_BYTES / 4);
    }
    if (pass) pass.setBindGroup(1, batch.group, batch.offsets, slot, 1);
  }

  // Terrain shadows need the same grid weights as colour. Leave the
  // other fields untouched in this depth-only lease. Colour and general
  // shadow draws still populate the entire object record.
  #bindGridShadow(pass, batch, mesh, view, slot) {
    _mv.multiplyMatrices(view, mesh.matrixWorld);
    batch.data.set(_mv.elements, batch.offsets[slot] / 4 + 16);
    writeGridMorph(batch.data, batch.offsets[slot] / 4, mesh.geometry);
    batch.count = Math.max(batch.count, slot + 1);
    if (pass) pass.setBindGroup(1, batch.group, batch.offsets, slot, 1);
  }

  #submitObjects(encoder, pass, batch, hold = false) {
    pass.end();
    this.plantUniforms?.flush();
    if (batch.count) this.device.queue.writeBuffer(batch.buffer, 0, batch.data.buffer, 0,
      (batch.count - 1) * batch.stride + batch.bytes);
    const copies = this.streams.finishCopies();
    const draw = encoder.finish();
    this.device.queue.submit(copies ? [copies, draw] : [draw]);
    if (!hold) batch.pool.push(batch);
  }

  #writeFrame(buffer, projection, view, position, width, height, orthographic, near, far, temporal, camera) {
    const f = this.frameData;
    f.fill(0);
    f.set(projection.elements, 0);
    f.set(view.elements, 16);
    f[32] = position.x; f[33] = position.y; f[34] = position.z;
    f[35] = this.time;
    f[38] = width; f[39] = height;
    f[40] = orthographic ? 1 : 0;
    f[41] = near; f[42] = far; f[43] = this.maxPointSize || 1;
    if (temporal) {
      this.cameraPair ??= new Float32Array(92);
      const pair = this.cameraPair, j = temporal.jitter;
      pair.set(f);
      // The previous vertex evaluation uses an unjittered projection.
      f[8] += 2 * j.x / width;
      f[9] -= 2 * j.y / height;
      pair.set(previousValues(this, camera, temporal.frame, f), 44);
      pair[88] = j.x;
      pair[89] = j.y;
      // The material variant reserves z for the near-field diffuse fill fraction.
      pair[90] = temporal.diffuseShare || 0;
      this.#uploadUniforms(buffer, new Uint32Array(pair.buffer));
    } else this.#uploadUniforms(buffer, this.frameWords);
  }

  #uploadUniforms(buffer, words) {
    let uploaded = this.uploadedUniforms.get(buffer);
    if (sameWords(uploaded, words)) return;
    this.device.queue.writeBuffer(buffer, 0, words);
    if (!uploaded || uploaded.length !== words.length) this.uploadedUniforms.set(buffer, uploaded = new Uint32Array(words.length));
    uploaded.set(words);
  }

  #bindGeometry(pass, layout, mesh, instanced, group, entry, rigid, mask = 0) {
    const geometry = mesh.geometry;
    // (the shade of the plants is drawn from the list of those plants)
    const listed = mesh.userData.shadeOf ?? mesh;
    const plants = mesh.userData.vegetationKind && this.vegetation?.meshes.get(listed);
    for (const update of layout.updates) update();
    for (let slot = 0; slot < layout.sources.length; slot++) {
      let source = layout.sources[slot];
      if (layout.constants && source === layout.constants.source) source = layout.constants.forDraw(entry);
      if (plants?.aux && source === geometry.attributes.aRand) { pass.setVertexBuffer(slot,plants.aux); continue; }
      if (plants?.born && source === geometry.attributes.aBorn) { pass.setVertexBuffer(slot,plants.born); continue; }
      pass.setVertexBuffer(slot, source ? this.gpuBuffer(source, GPUBufferUsage.VERTEX) : this.defaultVertexBuffer);
    }
    let instances = instanced ? Math.min(mesh.count, layout.maxInstances) : 1;
    if (geometry.isInstancedBufferGeometry) {
      // three: instanceCount, capped by the per-instance attributes' length.
      instances = Math.min(geometry.instanceCount, layout.maxInstances);
      if (!Number.isFinite(instances)) instances = 1;
      if (instanced) instances = Math.min(instances, mesh.count);
    }
    if (layout.instanceColor) {
      const color = mesh.instanceColor;
      instances = Math.min(instances, color.count);
      pass.setVertexBuffer(layout.instanceSlot + 1, plants?.aux || this.gpuBuffer(color, GPUBufferUsage.VERTEX),
        plants?.region?.aux.offset ?? 0, plants?.region?.aux.size);
    }
    if (instances <= 0) return;
    if (instanced) pass.setVertexBuffer(layout.instanceSlot, plants?.matrix || this.gpuBuffer(mesh.instanceMatrix, GPUBufferUsage.VERTEX),
      plants?.block?.offset ?? 0, plants?.block?.size);
    const range = geometry.drawRange;
    const start = Math.max(range.start, group?.start ?? 0);
    const total = geometry.index?.count ?? geometry.attributes.position.count;
    const end = Math.min(total, range.start + range.count, group ? group.start + group.count : Infinity);
    if (end <= start) return;
    if (layout.points) {
      pass.draw(6, end - start, 0, start);
      return;
    }
    if (rigid) {
      pass.setIndexBuffer(rigid.output, 'uint32');
      pass.drawIndexedIndirect(rigid.args, 0);
    } else if (geometry.index) {
      let index = geometry.index;
      if (index.array instanceof Uint8Array) {
        let wide = this.byteIndices.get(index);
        if (!wide || wide.version !== index.version) {
          wide ||= { array: new Uint16Array(index.count), count: index.count };
          wide.array.set(index.array);
          wide.version = index.version;
          this.byteIndices.set(index, wide);
        }
        index = wide;
      }
      pass.setIndexBuffer(this.gpuBuffer(index, GPUBufferUsage.INDEX), index.array instanceof Uint32Array ? 'uint32' : 'uint16');
      const spans = mesh.userData.spans;
      if (plants) this.vegetation.draw(pass, listed, start, end - start, instances);
      // A static layer may name the stretches of its copies that are in view.
      else if (spans) for (let i = 0; i < spans.length; i += 2) pass.drawIndexed(end - start, spans[i + 1], start, 0, spans[i]);
      else if (mask) drawGround(pass, mask, end);
      else pass.drawIndexed(end - start, instances, start);
    } else {
      if (plants) this.vegetation.draw(pass, mesh, start, end - start, instances);
      else pass.draw(end - start, instances, start);
    }
  }

  /* ---- frame */

  /**
   * Once per frame and camera, before the first draw(): gather the lights
   * the WebGL renderer would use and draw the sun shadow map.
   */
  beginFrame(scene, camera) {
    // A camera three has not rendered with yet still has a GL projection;
    // give it WebGPU's (z in [0, 1], reversed) exactly as three's render does.
    this.renderer._updateCamera?.(camera);
    this.stats.shadowCasters = 0;
    this.recordingsLeft = 48;
    if (this.plantUniforms) this.plantUniforms.frame++;
    this.#updateLights(scene, camera, this.shadow);
  }

  // The ship's key light owns a different shadow camera and map from the
  // planet sun. Keep each target allocated across frames and render only
  // the casters visible to this foreground layer.
  beginLayer(scene, camera) {
    // A parked ship can leave its flight layer empty. Avoid allocating
    // and resolving full-screen motion/depth for a view with no draws.
    // Keep three's own materials, backgrounds and mixed groups conservative.
    const lists = this.#collectScene(scene, camera);
    if (!scene.background && !scene.overrideMaterial && !lists.threeDraw
        && !lists.background.length && !lists.opaque.length && !lists.transparent.length) {
      this.colorLists = null;
      return false;
    }
    this.#updateLights(scene, camera, this.layerShadow ??= new WorldShadow(this.device), lists);
    return true;
  }

  #collectScene(scene, camera) {
    _projView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _frustum.setFromProjectionMatrix(_projView, THREE.WebGPUCoordinateSystem, camera.reversedDepth);
    // The visibility mask consumes this list synchronously before Three
    // starts any nested render. Reuse its capacity across views of a scene.
    // The actual draw lists remain per pass (hooks can nest submissions).
    let materialObjects = this.materialLists.get(scene);
    if (!materialObjects) this.materialLists.set(scene, materialObjects = []);
    let materialCount = 0;
    const lists = { scene, camera, mask: camera.layers.mask, next: 'background',
      background: [], opaque: [], transparent: [], lights: [], shadowCandidates: [], materialObjects };
    scene.traverseVisible(object => {
      if (object.material) materialObjects[materialCount++] = object;
      if (!object.layers.test(camera.layers)) {
        // The ship coming down is drawn over the clouds, and still has its shadow on the ground.
        if (object.castShadow && object.isMesh && scene.userData.shadowLayers?.test(object.layers)) lists.shadowCandidates.push(object);
        return;
      }
      if (object.isLight) lists.lights.push(object);
      if (object.material && !object.material.userData?.wgslWorld) lists.threeDraw = true;
      if (!(object.isMesh || object.isPoints || object.isSprite)) return;
      if (this.rigid && !lists.rigid && clusterSources.has(object.geometry)) lists.rigid = true;
      if (this.vegetation && object.userData.vegetationKind) {
        if (!object.count) { if (object.userData.plantRoom) this.vegetation.reserve(object); return; }
        // (the shade of plants and the draw of those made of voxels have no list of their own)
        if (!object.userData.shadeOf && object.userData.vegetationKind !== 'voxels') this.vegetation.register(object);
      } else if (object.userData.shadeOf) return;
      if ((object.castShadow || object.userData.cascadeCasterMin !== undefined) && object.isMesh) lists.shadowCandidates.push(object);
      if (object.isPoints && object.material?.userData?.wgslWorld?.pointSprites) this.maxPointSize ??= maxPointSize();
      collectColorDraws(lists, object, _frustum, this.stats);
    });
    materialObjects.length = materialCount;
    return lists;
  }

  #stageTerrainShadow(light, candidates) {
    const frustum = this.shadow.approachingTerrain(light);
    // At 64 cells one pair is 149 KiB. Only use otherwise idle
    // bandwidth. A real draw always wins, even after a teleport.
    const limit = 1536 * 1024;
    for (const mesh of candidates) {
      if (this.uploadBytes >= limit) break;
      const g = mesh.geometry;
      if (!g.gridMorph || !mesh.material?.userData?.wgslWorld?.terrainCaster) continue;
      const { position, aLocal } = g.attributes;
      if (!aLocal?.data || this.buffers.has(position) || !frustum.intersectsObject(mesh)) continue;
      if (this.uploadBytes + position.array.byteLength + aLocal.data.count * aLocal.data.stride * 4 > limit) continue;
      this.streamBuffers.watch(g);
      this.gpuBuffer(position, GPUBufferUsage.VERTEX);
      this.gpuBuffer(aLocal.data, GPUBufferUsage.VERTEX);
    }
  }

  #updateLights(scene, camera, shadow, lists = this.#collectScene(scene, camera)) {
    this.colorLists = lists;
    if (shadow === this.shadow) {
      for (const light of lists.lights) {
        if (light.shadow?.cascades?.approaching) this.#stageTerrainShadow(light, lists.shadowCandidates);
      }
    }
    const worldSun = this.shadow.light;
    const borrowed = shadow !== this.shadow && this.shadow.count && worldSun?.shadow.cascades?.active
      ? lists.lights.find(l => l.shadow?.useWorldCascades) : null;
    const lights = this.lights.collect(scene, camera, lists.lights, borrowed);
    if (borrowed) {
      const maps = this.shadow;
      maps.drawContact(borrowed, lists.shadowCandidates,
        (slice, target, candidates) => this.#renderShadow(scene, camera, slice, target, maps.size, candidates));
      lights.writeShadow(maps, true);
      this.#bindLights(shadow, lights, maps.bindingView);
      return;
    }
    const sun = lights.sun;
    if (sun) {
      // The orbital sun and the parked ship both freeze their maps. Leave
      // needsUpdate for three to consume when it draws its own casters.
      if (shadow === this.shadow && sun.shadow.cascades?.active) {
        // Rigid hulls and tree fields keep their bindings across these
        // slices. Each still gets its own visible set and camera matrices.
        // Keep this cache local to the synchronous cascade draw.
        const cascadeDraws = new Map();
        const tiles = this.groupShadowTiles && lists.shadowCandidates.length >= 32
          ? (this.shadowTiles || new ShadowTiles()).prepare(lists.shadowCandidates, sun.shadow.cascades.hull) : null;
        this.shadowTiles = null;
        shadow.drawCascades(sun, sun.shadow.cascades, lists.shadowCandidates,
          (slice, target, candidates) => this.#renderShadow(scene, camera, slice, target, shadow.size, candidates, cascadeDraws, tiles));
        if (tiles) this.shadowTiles = tiles;
      } else if (shadow.count || shadow.incomplete || shadow.light !== sun || shadow.layers !== camera.layers.mask
          || sun.shadow.autoUpdate || sun.shadow.needsUpdate
          || shadow.size[0] !== sun.shadow.mapSize.x || shadow.size[1] !== sun.shadow.mapSize.y) {
        shadow.place(sun);
        const target = shadow.attachment(sun);
        this.#renderShadow(scene, camera, shadow, target, shadow.size, lists.shadowCandidates);
      }
      shadow.light = sun;
      shadow.layers = camera.layers.mask;
      lights.writeShadow(shadow);
    }
    this.#bindLights(shadow, lights);
  }

  #bindLights(shadow, lights, view = shadow.bindingView) {
    // The cockpit shares its camera with the world but sees different lights.
    // Keep the two blocks independent so a layer cannot evict the world data.
    shadow.lightBuffer ??= shadow === this.shadow ? this.lightsBuffer : this.device.createBuffer({
      label: 'wgsl-world.layer-lights', size: LIGHTS_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.#uploadUniforms(shadow.lightBuffer, lights.u32);
    if (shadow.frameGroupView !== view) {
      shadow.frameGroup = this.#frameGroup(this.frameBuffer, view, shadow.lightBuffer);
      shadow.frameGroupView = view;
    }
    this.frameGroup = shadow.frameGroup;
  }

  // Auxiliary scope calls can refresh camera-space lights using their last
  // world shadow, without rendering the casters a second time.
  updateLights(scene, camera) {
    const lists = this.colorLists = this.#collectScene(scene, camera);
    const lights = this.lights.collect(scene, camera, lists.lights);
    if (lights.sun === this.shadow.light && lights.sun) lights.writeShadow(this.shadow);
    this.#bindLights(this.shadow, lights);
  }

  #renderShadow(scene, mainCamera, shadow, target, size, candidates, cascadeDraws = null, tiles = null) {
    shadow.incomplete = false;
    const casters = shadow.gather(candidates, tiles);
    const camera = shadow.camera;
    this.#writeFrame(this.shadowFrameBuffer, shadow.projection, camera.matrixWorldInverse, camera.position,
      size[0], size[1], true, camera.near, camera.far);
    const encoder = this.device.createCommandEncoder({ label: 'wgsl-world:sun-shadow' });
    if (this.vegetation && casters.some(item => (item.mesh || item).userData.vegetationKind)) {
      this.vegetation.prepare(this,encoder,casters,camera,shadow.projection,size,null,null,true);
    }
    const pass = encoder.beginRenderPass({
      colorAttachments: [],
      depthStencilAttachment: { view: target, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
    });
    this.vegetation?.visibility?.voxels?.cast(pass);
    this.passId++;
    const objects = this.#acquireObjects(casters.length);
    const slots = cascadeDraws && chunkSlots(shadow, objects, casters, this.bundlePlants);
    const bundles = [];
    let activeFrame, activePipeline, activeMaterial;
    for (let i = 0; i < casters.length; i++) {
      const item = casters[i];
      const mesh = item.isMesh ? item : item.mesh;
      const material = item.material, group = item.isMesh ? null : item.group;
      if (mesh.userData.voxels) continue;
      if (this.hooks) mesh.onBeforeShadow?.(this.renderer, scene, mainCamera, camera, mesh.geometry, material, group);
      const instanced = Boolean(mesh.isInstancedMesh);
      const depth = shadowMaterial(material, instanced);
      const desc = depth.userData.wgslWorld;
      const reusable = cascadeDraws && desc.cascadeInvariant && !group
        && (!this.hooks || mesh.onBeforeShadow === THREE.Object3D.prototype.onBeforeShadow);
      // The terrain-only slice is last. Never retain one-shot draws for
      // the entire landscape in the inter-cascade cache.
      const draw = reusable && cascadeDraws.get(mesh);
      const grid = reusable && desc.gridShadowViewOnly && mesh.geometry.isStreamedGrid && !instanced;
      let state, layout, pipeline, entry;
      if (draw) {
        ({ state, layout, pipeline, entry } = draw);
      } else {
        state = this.meshState(depth, mesh, true);
        layout = this.vertexLayout(state, mesh.geometry, instanced, false, false, true);
        const cull = shadow.sampleMatrix && desc.terrainCaster ? 'back' : shadowCullMode(material);
        pipeline = this.pipeline(depth, state, 'shadow', null, SHADOW_FORMAT, instanced, layout, 1, false, cull);
        if (!pipeline) {
          shadow.incomplete = true;
          continue;
        }
        // A sprig with no blades here only asked for its shadow pipeline.
        if (mesh.userData.leavesOf && !mesh.userData.shown) continue;
        entry = this.drawState(mesh, state, desc, group);
        if (reusable && !shadow.terrainOnly) cascadeDraws.set(mesh, { state, layout, pipeline, entry });
      }
      const slot = slots ? slots[i] : objects.count;
      if (this.bundlePlants && slots && reusable && instanced && mesh.userData.vegetationKind && !state.deformationLayout) {
        const cached = this.vegetation?.bundle(this, mesh, entry, layout, objects, slot, objects.group,
          pipeline, null, null, shadowDepth, null, shadow);
        if (cached) {
          this.#bindObject(null, objects, mesh, camera.matrixWorldInverse, null, null, slot);
          bundles.push(cached.draw);
          continue;
        }
      }
      if (slots && reusable && desc.terrainCaster && mesh.geometry.isStreamedGrid && !instanced && !state.deformationLayout) {
        const bundle = chunkBundle(this, entry, mesh.geometry, layout, objects, pipeline, null,
          null, shadowDepth, null, objects.group, slot, shadow);
        if (bundle) {
          if (grid) this.#bindGridShadow(null, objects, mesh, camera.matrixWorldInverse, slot);
          else this.#bindObject(null, objects, mesh, camera.matrixWorldInverse, null, null, slot);
          bundles.push(bundle);
          continue;
        }
      }
      if (bundles.length) {
        pass.executeBundles(bundles);
        bundles.length = 0;
        activeFrame = activePipeline = activeMaterial = null;
      }
      if (!activeFrame) pass.setBindGroup(0, activeFrame = this.shadowPassFrameGroup);
      if (pipeline !== activePipeline) pass.setPipeline(activePipeline = pipeline);
      if (grid) this.#bindGridShadow(pass, objects, mesh, camera.matrixWorldInverse, slot);
      else this.#bindObject(pass, objects, mesh, camera.matrixWorldInverse, null, null, slot);
      if (entry.materialGroup !== activeMaterial) pass.setBindGroup(2, activeMaterial = entry.materialGroup);
      if (state.deformationLayout) this.deformation.bind(pass, state, mesh, entry, this.passId);
      this.#bindGeometry(pass, layout, mesh, instanced, group, entry);
    }
    if (bundles.length) pass.executeBundles(bundles);
    this.#submitObjects(encoder, pass, objects);
    this.stats.shadowCasters += casters.length;
  }

  #attachmentView(texture) {
    let view = this.attachmentViews.get(texture);
    if (!view) {
      view = texture.createView({ baseMipLevel: 0, mipLevelCount: 1 });
      this.attachmentViews.set(texture, view);
    }
    return view;
  }

  #primePipeline(format, depthFormat, samples, warming = false) {
    const module = this.shaderModule(`
        @group(0) @binding(0) var source: texture_2d<f32>;
        @vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
          return vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, f32(i & 2u) * 2.0 - 1.0, 0, 1);
        }
        @fragment fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f {
          return textureLoad(source, vec2i(p.xy), 0);
        }`, 'wgsl-world.foreground-prime');
    const variants = this.variants(module, 'prime');
    const key = format + '/' + depthFormat + '/' + samples;
    let entry = variants.get(key);
    if (entry?.pipeline) return entry.pipeline;
    if (entry && (warming || this.deferPipelines)) return warming ? entry.ready : null;
    const descriptor = { label: 'wgsl-world.foreground-prime', layout: 'auto',
      vertex: { module, entryPoint: 'vs' }, fragment: { module, entryPoint: 'fs', targets: [{ format }] },
      depthStencil: { format: depthFormat, depthCompare: 'always', depthWriteEnabled: false },
      multisample: { count: samples } };
    if (!entry) variants.set(key, entry = {});
    if (!warming && !this.deferPipelines) {
      entry.pipeline = this.device.createRenderPipeline(descriptor);
      return entry.pipeline;
    }
    entry.ready = this.device.createRenderPipelineAsync(descriptor).then(pipeline => (entry.pipeline ??= pipeline));
    entry.ready.catch(error => console.error(descriptor.label, error));
    return warming ? entry.ready : null;
  }

  // Broadcast scene colour and start the foreground depth in the same pass.
  primeMultisampleColor(source, target) {
    this.renderer.initRenderTarget(target);
    const { msaaTexture: attachment, texture: resolved } = this.renderer.backend.get(target.texture);
    const depth = this.gpuTexture(target.depthTexture);
    const pipeline = this.#primePipeline(attachment.format, depth.format, attachment.sampleCount);
    if (!pipeline) return false;
    const input = this.gpuTexture(source.texture);
    if (this.primeBinding?.input !== input || this.primeBinding.pipeline !== pipeline) {
      const group = this.device.createBindGroup({ layout: pipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: this.#attachmentView(input) }] });
      this.primeBinding = { input, pipeline, group };
    }
    const encoder = this.device.createCommandEncoder();
    const pass = encoder.beginRenderPass({ colorAttachments: [{
      view: this.#attachmentView(attachment), resolveTarget: this.#attachmentView(resolved),
      loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0],
    }], depthStencilAttachment: { view: this.#attachmentView(depth),
      depthLoadOp: 'clear', depthStoreOp: 'store', depthClearValue: this.renderer.getClearDepth() } });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, this.primeBinding.group);
    pass.draw(3);
    pass.end();
    this.device.queue.submit([encoder.finish()]);
    return true;
  }

  /** Draw every visible world mesh of `phase` into target (colour + depth texture). */
  draw(scene, camera, target, phase, { clipDepth = false, temporal = null } = {}) {
    if (!this.frameGroup) this.beginFrame(scene, camera);
    // only the eye's own pass resolves motion: probes and shadows do not
    if (temporal && !temporal.aside && phase === 'opaque') { groundView.focal = 0.5 * target.height * camera.projectionMatrix.elements[5]; groundView.camera = camera; }
    // Production calls background, opaque and transparent in order. A draw
    // issued on its own still sees current visibility and camera matrices.
    let lists = this.colorLists;
    if (!lists || lists.scene !== scene || lists.camera !== camera
        || lists.mask !== camera.layers.mask || lists.next !== phase) {
      lists = this.#collectScene(scene, camera);
      this.colorLists = phase === 'background' ? lists : null;
    }
    const items = lists[phase];
    lists.next = phase === 'background' ? 'opaque' : 'transparent';
    if (phase === 'transparent') this.colorLists = null;
    if (!items.length) return 0;
    if ((this.vegetation || lists.rigid) && phase === 'opaque') {
      // This phase owns its list. Compact it in place once, preserving
      // equal-priority order and the original draw count.
      const count = items.length, plants = [];
      const deferred = lists.rigid && clusterOcclusion && camera.reversedDepth ? [] : null;
      let kept = 0;
      for (let i = 0; i < count; i++) {
        const item = items[i];
        const mesh = item.mesh || item;
        if (this.vegetation && mesh.userData.vegetationKind) plants.push(item);
        else if (deferred && fixedSources.has(mesh.geometry)) deferred.push(item);
        else items[kept++] = item;
      }
      if (plants.length || lists.rigid) {
        items.length = kept;
        const ground = this.groundLast !== false && temporal && !clipDepth && camera.reversedDepth ? takeCoveredGround(items, plants) : null;
        const paired = this.shareGroundDraws && ground?.every(pairedTile) ? { runs: [] } : null;
        if (ground) this.#drawItems(ground,scene,camera,target,phase,clipDepth,temporal,{ ahead: true, paired });
        if (items.length) this.#drawItems(items,scene,camera,target,phase,clipDepth,temporal,{ clusters: lists.rigid });
        // Only use depth produced by this camera in this frame, before
        // foliage/transparent passes. Hidden clusters reappear on the same frame.
        if (deferred?.length) this.#drawItems(deferred,scene,camera,target,phase,clipDepth,temporal,{ clusters: true, occlusion: items.length > 0 || Boolean(ground) });
        if (plants.length) this.#drawItems(plants,scene,camera,target,phase,clipDepth,temporal,{ plants: true });
        if (ground) this.#drawItems(ground,scene,camera,target,phase,clipDepth,temporal,{ label: 'ground', paired });
        return count;
      }
    }
    if (phase === 'transparent' && target.width >= 32 && target.height >= 32
        && !this.renderer.backend.get(target.texture).msaaTexture
        && items.some(item => item.material.userData.wgslWorld?.halfRes)) {
      this.#sortTransparent(items, camera);
      for (let i = 0; i < items.length;) {
        const isHalf = layerScale(items[i], camera);
        let j = i + 1;
        while (j < items.length && layerScale(items[j], camera) === isHalf) j++;
        const run = items.slice(i, j);
        if (isHalf) this.#drawHalfRes(run, scene, camera, target, clipDepth, temporal, isHalf === 1);
        else this.#drawItems(run, scene, camera, target, phase, clipDepth, temporal, { presorted: true });
        i = j;
      }
      return items.length;
    }
    return this.#drawItems(items,scene,camera,target,phase,clipDepth,temporal);
  }

  #sortTransparent(items, camera) {
    // WebGLRenderLists.reversePainterSortStable, using the same projected
    // sphere centre as projectObject. View-space Z grows towards the eye.
    for (let i = 0; i < items.length; i++) {
      const item = items[i], mesh = item.mesh || item;
      const bounds = mesh.boundingSphere !== undefined ? mesh : mesh.geometry;
      if (!bounds.boundingSphere) bounds.computeBoundingSphere();
      const depth = _v.copy(bounds.boundingSphere.center).applyMatrix4(mesh.matrixWorld).applyMatrix4(camera.matrixWorldInverse).z;
      let ancestor = mesh.parent;
      while (ancestor && !(ancestor.isGroup && ancestor.layers.test(camera.layers))) ancestor = ancestor.parent;
      items[i] = { mesh, group: item.group, material: item.material, renderOrder: mesh.renderOrder,
        depth, id: mesh.id, groupOrder: ancestor?.renderOrder || 0 };
    }
    items.sort((a, b) => a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder || a.depth - b.depth || a.id - b.id);
  }

  #drawHalfRes(items, scene, camera, target, clipDepth, temporal, whole) {
    const colorTexture = this.gpuTexture(target.texture);
    const depthTexture = this.gpuTexture(target.depthTexture || this.renderer._textures.get(target).depthTexture);
    const half = this.#halfResPass(whole);
    if (!half.computeScissor(items, camera, target.width, target.height)) return 0;
    half.ensureTargets(target.width, target.height, colorTexture.format);
    this.#writeFrame(this.frameBuffer, camera.projectionMatrix, camera.matrixWorldInverse,
      _v.setFromMatrixPosition(camera.matrixWorld), half.width, half.height,
      Boolean(camera.isOrthographicCamera), camera.near, camera.far);

    const encoder = this.device.createCommandEncoder({ label: 'wgsl-world:half-res-transparent' });
    const fullDepthView = this.#attachmentView(depthTexture);
    half.encodeDownsample(encoder, fullDepthView);
    const pass = half.beginHalfPass(encoder);
    this.passId++;
    const objects = this.#acquireObjects(items.length);
    const passToken = {};
    let activeFrame, activePipeline, activeMaterial;
    for (const item of items) {
      const mesh = item.mesh || item;
      const material = item.material, group = item.group ?? null;
      const desc = material.userData.wgslWorld, geometry = mesh.geometry;
      if (this.hooks) {
        mesh.onBeforeRender?.(this.renderer, scene, camera, geometry, material, group);
        material.onBeforeRender?.(this.renderer, scene, camera, geometry, mesh, group, passToken);
      }
      const instanced = Boolean(mesh.isInstancedMesh);
      const state = this.meshState(material, mesh, true);
      const colorInstances = Boolean(instanced && desc.instanceColorVertex && mesh.instanceColor);
      const layout = this.vertexLayout(state, geometry, instanced, colorInstances, !!mesh.isPoints);
      const entry = this.drawState(mesh, state, desc, group, null, camera);
      const frontFace = mesh.matrixWorld.determinant() < 0 ? 'cw' : 'ccw';
      const pipeline = this.pipeline(material, state, 'half-res', colorTexture.format, 'none',
        instanced, layout, 1, clipDepth, undefined, frontFace);
      if (activeFrame !== this.frameGroup) pass.setBindGroup(0, activeFrame = this.frameGroup);
      this.#bindObject(pass, objects, mesh, camera.matrixWorldInverse);
      if (entry.materialGroup !== activeMaterial) pass.setBindGroup(2, activeMaterial = entry.materialGroup);
      if (state.deformationLayout) this.deformation.bind(pass, state, mesh, entry, this.passId);
      if (pipeline) {
        if (pipeline !== activePipeline) pass.setPipeline(activePipeline = pipeline);
        this.#bindGeometry(pass, layout, mesh, instanced, group, entry);
        this.stats.drawn++;
      }
      if (this.hooks) mesh.onAfterRender?.(this.renderer, scene, camera, geometry, material, group);
    }
    pass.end();
    if (objects.count) this.device.queue.writeBuffer(objects.buffer, 0, objects.data.buffer, 0,
      (objects.count - 1) * objects.stride + objects.bytes);
    half.encodeComposite(encoder, this.#attachmentView(colorTexture), colorTexture.format, fullDepthView, temporal);
    this.device.queue.submit([encoder.finish()]);
    objects.pool.push(objects);
    return items.length;
  }

  // The depth pass has already prepared the objects and validated every
  // binding. Keep its batch out of the pool until colour is submitted.
  // Streamed-in tiles without bundles stay in their exact draw positions.
  #shadeGround(pass, paired) {
    const { objects, runs } = paired;
    let activePipeline, activeMaterial, activeFrame;
    for (const run of runs) {
      if (Array.isArray(run)) {
        pass.executeBundles(run);
        activePipeline = activeMaterial = activeFrame = null;
        this.stats.drawn += run.length;
      } else {
        const { mesh, layout, entry, pipeline, objectGroup, slot, material, mask } = run;
        if (!activeFrame) pass.setBindGroup(0, activeFrame = this.frameGroup);
        if (pipeline !== activePipeline) pass.setPipeline(activePipeline = pipeline);
        pass.setBindGroup(1, objectGroup, objects.offsets, slot, 1);
        if (material !== activeMaterial) pass.setBindGroup(2, activeMaterial = material);
        this.#bindGeometry(pass, layout, mesh, false, null, entry, null, mask);
        this.stats.drawn++;
      }
    }
    pass.end();
  }

  #drawItems(items, scene, camera, target, phase, clipDepth, temporal,
    { plants, presorted, clusters, occlusion, ahead, label, paired } = {}) {
    if (phase === 'transparent') {
      if (!presorted) this.#sortTransparent(items, camera);
    } else if (plants) items.sort(plantOrder);
    else if (!paired || ahead) {
      items.sort((a, b) => a.renderOrder - b.renderOrder);
      if (phase === 'opaque') orderTerrain(items, camera, this.terrainRun ??= []);
      if (paired && ahead) {
        visibleGround(items, camera);
        paired.distant = distantView(items, camera);
      }
    }

    const colorTexture = this.gpuTexture(target.texture);
    const msaa = this.renderer.backend.get(target.texture).msaaTexture;
    // Auxiliary three-owned targets (scope RTT) can have an implicit depth.
    const depthTexture = this.gpuTexture(target.depthTexture || this.renderer._textures.get(target).depthTexture);
    this.#writeFrame(this.frameBuffer, camera.projectionMatrix, camera.matrixWorldInverse,
      _v.setFromMatrixPosition(camera.matrixWorld), target.width, target.height,
      Boolean(camera.isOrthographicCamera), camera.near, camera.far, temporal, camera);

    const encoder = this.device.createCommandEncoder({ label: `wgsl-world:${phase}` });
    const rigid = clusters ? this.rigid.prepare(this, encoder, items, camera, target, occlusion ? depthTexture : null) : null;
    if (plants) this.vegetation.prepare(this,encoder,items,camera,camera.projectionMatrix,
      [target.width,target.height],depthTexture,temporal,false);
    const visible = !ahead && paired?.visible;
    if (visible) {
      const maps = groundHits(this, colorTexture);
      const mark = encoder.beginRenderPass({ label: 'Land visibility', colorAttachments: maps.attachments,
        depthStencilAttachment: { view: this.#attachmentView(depthTexture), depthLoadOp: 'load', depthStoreOp: 'store' },
      });
      this.#shadeGround(mark, visible);
    }
    const pass = encoder.beginRenderPass({
      label: 'wgsl-world:' + (plants ? 'vegetation' : ahead ? 'ground depth' : label || phase),
      colorAttachments: [{ view: this.#attachmentView(msaa || colorTexture),
        resolveTarget: msaa ? this.#attachmentView(colorTexture) : undefined, loadOp: 'load', storeOp: 'store' },
        ...(temporal ? temporal.attachments() : [])],
      depthStencilAttachment: { view: this.#attachmentView(depthTexture), depthLoadOp: 'load', depthStoreOp: 'store' },
    });
    this.passId++;
    if (this.unfinished.size && !programsComing.count) this.unfinished.values().next().value();
    if (paired && !ahead) {
      if (visible) {
        pass.setPipeline(visible.resolve.read);
        pass.setBindGroup(0, this.frameGroup);
        pass.setBindGroup(1, visible.objectGroup, visible.objects.offsets, visible.slot, 1);
        pass.setBindGroup(2, visible.material);
        pass.setBindGroup(3, this.groundHits.group);
        pass.draw(3);
        this.stats.drawn++;
      }
      this.#shadeGround(pass, paired);
      this.device.queue.submit([encoder.finish()]);
      paired.objects.pool.push(paired.objects);
      return items.length;
    }
    const objects = this.#acquireObjects(items.length, temporal);
    if (paired) paired.objects = objects;
    // Surface bindings use this identity to share camera-dependent uniforms
    // across chunks. A nested draw receives its own identity.
    const passToken = {};
    let activeFrame, activePipeline, activeMaterial;
    const bundles = [];
    const crowns = plants ? [] : null;
    const temporalKinds = temporal?.kinds[phase];
    // Terrain chunks share the material group, pipeline and temporal
    // variant for this pass. Keep per-chunk vertex bindings and history.
    let gridDraw = null, preparedMaterial;
    const slots = phase === 'opaque' && !plants
      && chunkSlots(ahead ? (this.aheadSlots ??= {}) : temporal ? (this.temporalSlots ??= {}) : this, objects, items);
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const slot = slots ? slots[i] : objects.count;
      const mesh = item.mesh || item;
      const material = item.material, group = item.group ?? null;
      const desc = material.userData.wgslWorld, geometry = mesh.geometry;
      if (mesh.userData.voxels || (desc.buffers && !desc.buffers.of(this))) continue;
      // three's per-draw hooks keep driving the uniforms, as on WebGL.
      if (this.hooks && (!paired || preparedMaterial !== material)) {
        mesh.onBeforeRender?.(this.renderer, scene, camera, geometry, material, group);
        material.onBeforeRender?.(this.renderer, scene, camera, geometry, mesh, group, passToken);
        preparedMaterial = material;
      }
      const instanced = Boolean(mesh.isInstancedMesh);
      const streamMask = temporal ? temporalStreams(mesh) : 0;
      const kind = temporal ? temporalKinds[streamMask] : 'color';
      const split = !mesh.isPoints && material.transparent === true && material.side === THREE.DoubleSide && material.forceSinglePass === false;
      const grid = geometry.isStreamedGrid && desc.gridShadowViewOnly && phase === 'opaque'
        && !instanced && !group && !split && desc.bindingScope === 'pass'
        && mesh.onBeforeRender === THREE.Object3D.prototype.onBeforeRender
        && mesh.onBeforeShadow === THREE.Object3D.prototype.onBeforeShadow;
      const shared = grid && gridDraw?.material === material && gridDraw.kind === kind
        && gridDraw.state.descriptor === desc && gridDraw.state.version === (desc.version || 0)
        && gridDraw.state.bindingPass === this.passId && gridDraw.state.varyingPass !== this.passId;
      const state = shared ? gridDraw.state : this.meshState(material, mesh, true);
      const colorInstances = Boolean(instanced && desc.instanceColorVertex && mesh.instanceColor);
      const layout = this.vertexLayout(state, geometry, instanced, colorInstances, !!mesh.isPoints);
      const entry = this.drawState(mesh, state, desc, group, temporal, camera);
      const frontFace = phase === 'transparent' && mesh.matrixWorld.determinant() < 0 ? 'cw' : 'ccw';
      const own = shared && gridDraw.key === layout.key ? gridDraw.pipeline
        : this.pipeline(material, state, kind, colorTexture.format, depthTexture.format,
          instanced, layout, depthTexture.sampleCount, clipDepth, split ? DOUBLE_DRAW[0] : undefined, frontFace);
      if (grid && !shared && own) gridDraw = { material, state, kind, key: layout.key, pipeline: own };
      const first = ahead ? this.groundDepth(own, mesh, camera, desc)
        : grid && desc.distantLand ? this.distantPipeline(own, mesh, camera, desc, colorTexture.height) : own;
      const second = split ? this.pipeline(material, state, kind, colorTexture.format, depthTexture.format,
        instanced, layout, depthTexture.sampleCount, clipDepth, DOUBLE_DRAW[1], frontFace) : null;
      // The zero-count entries in the warm-up list only need the pipeline.
      // Their first visible draw will have its own placement and history.
      if (plants && mesh.userData.leavesOf && !mesh.userData.shown) continue;
      const objectGroup = streamMask
        ? this.streams.objectGroup(objects, mesh, entry, camera, temporal.frame, streamMask,
          (plants || mesh.userData.shadeOf) && this.vegetation.meshes.get(mesh.userData.shadeOf ?? mesh)?.prior)
        : objects.group;
      const mask = paired && ahead ? mesh.groundMask : 0;
      const coverage = plants && first && desc.depthEntry && !group && !split && this.depthVariants?.get(first);
      if (this.bundlePlants && temporal && instanced && (plants || mesh.userData.shadeOf)
          && !group && !split && !state.deformationLayout && !rigid
          && mesh.onAfterRender === THREE.Object3D.prototype.onAfterRender) {
        const cached = this.vegetation.bundle(this, mesh, entry, layout, objects, slot, objectGroup,
          coverage ? coverage.depth : first, coverage?.shade, colorTexture, depthTexture, temporal.formats);
        if (cached) {
          this.#bindObject(null, objects, mesh, camera.matrixWorldInverse, temporal, camera, slot);
          bundles.push(cached.draw);
          if (cached.late) crowns.push(cached);
          this.stats.drawn++;
          continue;
        }
      }
      if (desc.chunkBundles && mesh.userData.lodMorph !== undefined && !group && !instanced && !mesh.isPoints
          && !geometry.isInstancedBufferGeometry && !state.deformationLayout && (!split || second)
          && mesh.onBeforeRender === THREE.Object3D.prototype.onBeforeRender
          && mesh.onAfterRender === THREE.Object3D.prototype.onAfterRender) {
        const bundle = chunkBundle(this, entry, geometry, layout, objects, first, second, colorTexture, depthTexture, temporal?.formats, objectGroup, slot, null, ahead, mask);
        if (paired && own) {
          const pipeline = desc.distantLand ? this.distantPipeline(own, mesh, camera, desc, colorTexture.height) : own;
          const v = this.depthVariants?.get(own);
          const resolve = paired.distant && v?.canResolve && pipeline === v.forms.distantLand && camera.isPerspectiveCamera
            && depthTexture.sampleCount === 1 && (!paired.visible || paired.visible.material === entry.materialGroup)
            && groundResolve(this, v, pipeline);
          const target = resolve ? (paired.visible ??= { runs: [], resolve, slot, objectGroup, material: entry.materialGroup, objects }) : paired;
          const late = resolve ? resolve.mark : pipeline;
          const shade = bundle && (resolve
            ? groundShade(this, entry, objects, late, HIT_TARGET, depthTexture, HIT_FORMATS)
            : groundShade(this, entry, objects, late, colorTexture, depthTexture, temporal.formats));
          if (shade) {
            if (!target.batch) target.runs.push(target.batch = []);
            target.batch.push(shade);
          } else {
            target.batch = null;
            target.runs.push({ mesh, layout, entry, objectGroup, slot, pipeline: late, mask, material: entry.materialGroup });
          }
        }
        if (bundle) {
          this.#bindObject(null, objects, mesh, camera.matrixWorldInverse, temporal, camera, slot);
          bundles.push(bundle);
          this.stats.drawn += split ? 2 : 1;
          continue;
        }
      }
      if (bundles.length) {
        pass.executeBundles(bundles);
        bundles.length = 0;
        // executeBundles clears the render pass's pipeline and groups.
        activeFrame = activePipeline = activeMaterial = null;
      }
      if (activeFrame !== this.frameGroup) pass.setBindGroup(0, activeFrame = this.frameGroup);
      this.#bindObject(streamMask ? null : pass, objects, mesh, camera.matrixWorldInverse, temporal, camera, slot);
      if (streamMask) pass.setBindGroup(1, objectGroup, objects.offsets, slot, 1);
      if (entry.materialGroup !== activeMaterial) pass.setBindGroup(2, activeMaterial = entry.materialGroup);
      if (state.deformationLayout) this.deformation.bind(pass, state, mesh, entry, this.passId, temporal, camera);
      if (first) {
        if (coverage) crowns.push({ mesh, layout, entry, objectGroup, first: coverage.shade, slot: objects.count - 1 });
        const pipeline = coverage ? coverage.depth : first;
        if (pipeline !== activePipeline) pass.setPipeline(activePipeline = pipeline);
        this.#bindGeometry(pass, layout, mesh, instanced, group, entry, rigid?.get(mesh), mask);
        this.stats.drawn++;
      }
      if (second) {
        if (second !== activePipeline) pass.setPipeline(activePipeline = second);
        this.#bindGeometry(pass, layout, mesh, instanced, group, entry, rigid?.get(mesh));
        this.stats.drawn++;
      }
      if (this.hooks) mesh.onAfterRender?.(this.renderer, scene, camera, geometry, material, group);
    }
    // All close crowns now occlude distant leaves and one another. Shade
    // against that depth without re-running visibility, hooks or history.
    if (bundles.length && crowns?.length) {
      pass.executeBundles(bundles);
      bundles.length = 0;
      activeFrame = activePipeline = null;
    }
    if (crowns) for (const crown of crowns) {
      if (crown.late) {
        bundles.push(crown.late);
        this.stats.drawn++;
        continue;
      }
      if (bundles.length) {
        pass.executeBundles(bundles);
        bundles.length = 0;
        activeFrame = activePipeline = null;
      }
      const { mesh, layout, entry, objectGroup, first, slot } = crown;
      if (!activeFrame) pass.setBindGroup(0, activeFrame = this.frameGroup);
      pass.setBindGroup(1, objectGroup, objects.offsets, slot, 1);
      pass.setBindGroup(2, entry.materialGroup);
      if (first !== activePipeline) pass.setPipeline(activePipeline = first);
      this.#bindGeometry(pass, layout, mesh, true, null, entry);
      this.stats.drawn++;
    }
    if (bundles.length) pass.executeBundles(bundles);
    this.#submitObjects(encoder, pass, objects, paired);
    return items.length;
  }
}
