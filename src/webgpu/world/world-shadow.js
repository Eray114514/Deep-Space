// Single-map lights and the surface sun share a depth array. The cameras
// keep GL light coordinates for material parity. Rasterization maps clip Z
// to WebGPU's [0, 1] and comparison sampling flips texture V.
import { collectWorldDraws } from './draw-groups.js';
import * as THREE from 'three/webgpu';
import { SurfaceShadowGrid } from '../../surface-shadow-grid.js';
import { LOOK } from '../post/common/look.js';
import { LandSky } from './land-sky.js';

const GL_BIAS = new THREE.Matrix4().set(
  0.5, 0.0, 0.0, 0.5,
  0.0, 0.5, 0.0, 0.5,
  0.0, 0.0, 0.5, 0.5,
  0.0, 0.0, 0.0, 1.0,
);
// Clip-space z from [-w, w] (GL) to [0, w] (WebGPU), x/y/w unchanged.
const GL_TO_GPU_Z = new THREE.Matrix4().set(
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 0.5, 0.5,
  0, 0, 0, 1,
);
const SHADOW_SIDE = { [THREE.FrontSide]: THREE.BackSide, [THREE.BackSide]: THREE.FrontSide, [THREE.DoubleSide]: THREE.DoubleSide };
const CULL = { [THREE.FrontSide]: 'back', [THREE.BackSide]: 'front', [THREE.DoubleSide]: 'none' };

const _projView = new THREE.Matrix4();
const _target = new THREE.Vector3();
const _direction = new THREE.Vector3();
const _local = new THREE.Vector3();
const _delta = new THREE.Vector3();
const _rotation = new THREE.Quaternion();
const _transform = new THREE.Matrix4();

export const SHADOW_FORMAT = 'depth32float';

function within(object, root) {
  for (let o = object; o; o = o.parent) if (o === root) return true;
  return false;
}

function staticStandard(object) {
  return object.material?.isMeshStandardMaterial && !object.isSkinnedMesh && !object.isInstancedMesh &&
    !object.morphTargetInfluences && !object.geometry.isInstancedBufferGeometry &&
    object.geometry.attributes.position?.usage === THREE.StaticDrawUsage;
}

// All slices of one view see the same rigid terrain. Group adjacent tiles
// without sorting them, transform their bounds once, and let a slice reject
// a whole run before it has to visit any of its meshes. Keep only numbers
// between views, never references to streamed geometry.
export class ShadowTiles {
  constructor() {
    this.blocks = [];
    this.spheres = [];
    this.diameters = [];
  }

  prepare(candidates, hull) {
    this.count = 0;
    let block;
    for (let i = 0; i < candidates.length; i++) {
      const mesh = candidates[i], g = mesh.geometry;
      if (!g?.isStreamedGrid || !mesh.castShadow || !mesh.frustumCulled ||
          !g.boundingSphere || mesh.boundingSphere !== undefined || mesh.plantField ||
          mesh.userData.cascadeCasterMin !== undefined ||
          mesh.onBeforeShadow !== THREE.Object3D.prototype.onBeforeShadow) continue;
      const material = mesh.material, desc = material?.userData?.wgslWorld;
      if (!desc?.terrainCaster || !desc.cascadeInvariant || desc.castShadow === false ||
          !material.visible || (hull && within(mesh, hull))) continue;
      if (!block || block.end !== i || i - block.start === 16) {
        block = this.blocks[this.count++] ??= { box: new THREE.Box3() };
        block.start = i;
        block.box.makeEmpty();
      }
      block.end = i + 1;
      const sphere = this.spheres[i] ??= new THREE.Sphere();
      sphere.copy(g.boundingSphere).applyMatrix4(mesh.matrixWorld);
      this.diameters[i] = staticStandard(mesh) ? 2 * sphere.radius : Infinity;
      block.box.expandByPoint(sphere.center);
      if (i === block.start) block.radius = sphere.radius;
      else block.radius = Math.max(block.radius, sphere.radius);
    }
    // Pad the broad phase outwards. Borderline tiles always use three's
    // original sphere test, including the same double precision transform.
    for (let i = 0; i < this.count; i++) {
      const block = this.blocks[i];
      block.box.expandByScalar(block.radius + 1e-4);
    }
    return this;
  }
}

/** Cull mode of a caster in the shadow pass, from its (three) material sides. */
export function shadowCullMode(material) {
  const side = material.shadowSide ?? SHADOW_SIDE[material.side ?? THREE.FrontSide];
  return CULL[side] ?? 'back';
}

class ShadowSlice {
  constructor() {
    // Private copy of the light's shadow camera in the GL convention, so
    // whatever three's own WebGPU shadow nodes do to light.shadow.camera
    // (coordinate system, reversed depth) never leaks in here.
    this.camera = new THREE.OrthographicCamera();
    this.projection = new THREE.Matrix4();   // WebGPU z range, for rasterising
    this.glMatrix = new THREE.Matrix4();     // directionalShadowMatrix
    this.frustum = new THREE.Frustum();
    this.casters = [];
    this.terrainVersions = [];
    this.ground = [];
    this.stats = { casters: 0, culled: 0 };
  }

  /** Place the shadow camera for `light` (LightShadow.updateMatrices, GL convention). */
  place(light) {
    const source = light.shadow.camera;
    const camera = this.camera;
    camera.left = source.left; camera.right = source.right;
    camera.top = source.top; camera.bottom = source.bottom;
    camera.near = source.near; camera.far = source.far;
    camera.zoom = source.zoom;
    camera.view = source.view ? { ...source.view } : null;
    camera.coordinateSystem = THREE.WebGLCoordinateSystem;
    camera.updateProjectionMatrix();
    camera.position.setFromMatrixPosition(light.matrixWorld);
    _target.setFromMatrixPosition(light.target.matrixWorld);
    camera.lookAt(_target);
    this.updateMatrices();
  }

  updateMatrices() {
    const camera = this.camera;
    camera.updateMatrixWorld();
    _projView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.glMatrix.multiplyMatrices(GL_BIAS, _projView);
    this.projection.multiplyMatrices(GL_TO_GPU_Z, camera.projectionMatrix);
    this.frustum.setFromProjectionMatrix(_projView, THREE.WebGLCoordinateSystem);
  }

  // An inactive layer still owns its light basis, but its depth has been
  // replaced. Its draw list can otherwise pin an entire previous landing.
  releaseCasters() {
    this.casters.length = this.ground.length = this.terrainVersions.length = 0;
  }

  /**
   * Casters for this frame: visible, castShadow, on a main-camera layer (as
   * WebGLShadowMap tests them), WGSL world material, inside the shadow frustum.
   */
  gather(candidates, tiles) {
    const casters = this.casters;
    casters.length = 0;
    this.stats.culled = 0;
    let next = 0;
    const minDiameter = this.sampleMatrix && this.outer ? 0.6 * this.texel : 0;
    let block = tiles?.count ? tiles.blocks[0] : null;
    for (let i = 0; i < candidates.length;) {
      if (block && i === block.start) {
        const { end, box } = block;
        block = ++next < tiles.count ? tiles.blocks[next] : null;
        if (this.only) {
          // The hull is excluded when these runs are built.
          i = end;
        } else if (!this.frustum.intersectsBox(box)) {
          this.stats.culled += end - i;
          i = end;
        } else for (; i < end; i++) {
          if (tiles.diameters[i] < minDiameter || !this.frustum.intersectsSphere(tiles.spheres[i])) this.stats.culled++;
          else casters.push(candidates[i]);
        }
        continue;
      }
      const object = candidates[i++];
      if (object.plantField?.shadowCount === 0) continue;
      if (this.skip && within(object, this.skip)) continue;
      if (this.only && !within(object, this.only)) continue;
      if (this.terrainOnly && !object.material?.userData?.wgslWorld?.terrainCaster) continue;
      if (this.sampleMatrix) {
        if (object.userData.cascadeCasterMin > this.split + this.treeReach) continue;
        // The camp disables colour-camera culling for its props. Rigid PBR
        // meshes still have exact geometry bounds in the light's frustum.
        if (staticStandard(object)) {
          if (!object.frustumCulled && !this.frustum.intersectsObject(object)) {
            this.stats.culled++;
            continue;
          }
          // Sub-texel bolts and fittings cannot resolve in a distant slice.
          // Keep the full set in the contact layer and closest world layer.
          const sphere = object.geometry.boundingSphere;
          if (this.outer && sphere && 2 * sphere.radius * object.matrixWorld.getMaxScaleOnAxis() < 0.6 * this.texel) {
            this.stats.culled++;
            continue;
          }
        }
      } else if (!object.castShadow) continue;
      collectWorldDraws(casters, object, this.frustum, 'shadow', this.stats);
    }
    this.stats.casters = casters.length;
    const { ground } = this;
    ground.length = 0;
    if (this.sampleMatrix && !this.terrainOnly) for (const caster of casters) {
      const mesh = caster.mesh || caster;
      if (mesh.userData.lodPeak !== undefined) ground.push(mesh, mesh.userData.lodMorph);
    }
    if (this.terrainOnly) {
      const versions = this.terrainVersions;
      versions.length = casters.length;
      for (let i = 0; i < casters.length; i++) {
        const mesh = casters[i].mesh || casters[i];
        versions[i] = mesh.geometry.attributes.aLodMorph?.version;
      }
    }
    return casters;
  }

  // Streaming can replace an old ridge by a lower bed while the sun and
  // camera remain fixed. Retaining its depth for another 32 frames projects
  // an opaque island straight onto the new surface. Check only objects
  // that actually contributed to this cached terrain layer.
  terrainChanged() {
    for (let i = 0; i < this.casters.length; i++) {
      const mesh = this.casters[i].mesh || this.casters[i];
      if (!mesh.visible || !mesh.parent ||
          mesh.geometry.attributes.aLodMorph?.version !== this.terrainVersions[i]) return true;
    }
    return false;
  }

  // A tile takes most of a second to settle from its parent's shape into its own,
  // by as much as metres. A map drawn before that has the ground standing where it
  // no longer is, and puts whole hillsides, with all that grows on them, in shade
  // until its turn comes again.
  groundMoved() {
    const { ground } = this, most = 0.4 * this.texel;
    for (let i = 0; i < ground.length; i += 2) {
      const mesh = ground[i], { lodMorph, lodPeak } = mesh.userData;
      if (!mesh.visible || !mesh.parent || Math.abs(lodMorph - ground[i + 1]) * lodPeak > most) return true;
    }
    return false;
  }
}

// How far the sun may go before a slice is drawn from where it stands. A ridge
// throws its shadow a hundred times further than a tree, and from one step to the
// next its edge crosses that much ground. As long as the step is less than the sun
// is across, all of that lies in half shade anyway.
const lightHold = (split, resolution) =>
  Math.min(0.006, Math.max(0.0002, (2.14 * split / resolution - 0.06) * 0.02));

class Cascade extends ShadowSlice {
  constructor() {
    super();
    this.grid = new SurfaceShadowGrid();
    this.originLocal = new THREE.Vector3();
    this.orientation = new THREE.Quaternion();
    this.lightLocal = new THREE.Vector3();
    this.upLocal = new THREE.Vector3(0, 1, 0);
    this.sampleMatrix = new THREE.Matrix4();
    this.snapLight = { position: this.camera.position, target: { position: new THREE.Vector3() },
      shadow: { camera: this.camera, mapSize: new THREE.Vector2() } };
  }

  // keep: from where the light last stood for this slice, wherever it is by now.
  prepare(context, light, split, resolution, refresh, keep = false) {
    const { body, origin } = context;
    const camera = this.camera;
    body.worldPositionToLocal(origin, _local);
    _direction.setFromMatrixPosition(light.matrixWorld).sub(_target.setFromMatrixPosition(light.target.matrixWorld)).normalize();
    body.worldOffsetToLocal(_direction, _delta);
    const radius = split * 1.07;
    // The sun moves a little every frame. Drawn from the new angle each time,
    // a map whose texel is a metre across lands differently on every leaf,
    // and the shade under a wood boils while the camera stands still. Each
    // slice holds the sun where it last drew it; redrawn from the same angle
    // on the same lattice, what stands still casts the same shadow. The
    // nearest slice has texels of a few centimetres and follows the sun
    // closely, so shadows at arm's length still glide. A distant one waits
    // until a tall tree's shade would have moved about a texel, and gives way
    // to the next little by little (WorldShadow.turnOver).
    const hold = lightHold(split, resolution);
    const turned = this.body !== body || this.resolution !== resolution ||
      !keep && this.lightLocal.distanceToSquared(_delta) > hold * hold;
    if (refresh || this.incomplete || turned || this.split !== split ||
        this.originLocal.distanceToSquared(_local) > (split * 0.045) ** 2) {
      // Transport the light basis with the planet. A world-Y up vector rolls
      // the map on every refresh even when the light is fixed relative to
      // the ground. Keep the previous tangent through a solar pole crossing.
      if (this.body !== body) this.upLocal.set(0, 1, 0);
      this.body = body;
      this.split = split;
      this.resolution = resolution;
      this.originLocal.copy(_local);
      this.orientation.copy(body.frameOrientation);
      if (turned) {
        this.lightLocal.copy(_delta).normalize();
        this.upLocal.projectOnPlane(this.lightLocal);
        if (this.upLocal.lengthSq() < 1e-6) {
          if (Math.abs(this.lightLocal.x) < 0.8) this.upLocal.set(1, 0, 0);
          else this.upLocal.set(0, 0, 1);
          this.upLocal.projectOnPlane(this.lightLocal);
        }
        this.upLocal.normalize();
      }
      body.localOffsetToWorld(this.upLocal, camera.up).normalize();
      body.localOffsetToWorld(this.lightLocal, _direction).normalize();
      const depth = Math.max(2200, radius + 18000);
      // The slice at hand sees as far up the light as the others, from nearer
      // by: 18 km from its eye places come in steps of two millimetres, as
      // much as a leaf stands clear of the next one, and lit faces stripe.
      const stand = split < 8 ? 1500 : depth;
      camera.position.copy(_direction).multiplyScalar(stand);
      camera.lookAt(this.snapLight.target.position);
      camera.near = 1 + stand - depth;
      camera.far = stand + radius + 80;
      this.snapLight.shadow.mapSize.setScalar(resolution);
      this.grid.update(this.snapLight, origin, body.posUniv, radius, resolution, body);
      camera.updateProjectionMatrix();
      this.updateMatrices();
      this.sampleMatrix.copy(this.glMatrix);
      this.texel = 2 * radius / resolution;
      return true;
    }
    this.carry(context);
    return false;
  }

  // The texture is in the body's frame at capture. Carry both rotation and
  // translation across floating-origin changes before sampling a cached layer.
  carry({ body, origin }) {
    body.worldPositionToLocal(origin, _local);
    _rotation.copy(body.frameOrientation).invert().premultiply(this.orientation);
    _delta.subVectors(_local, this.originLocal).applyQuaternion(this.orientation);
    _transform.makeRotationFromQuaternion(_rotation).setPosition(_delta);
    this.sampleMatrix.multiplyMatrices(this.glMatrix, _transform);
  }
}

// The ship moves under the maps that are kept from frame to frame: cast into one
// of those, its shadow stays on the ground until the next redraw and then jumps
// after it. It gets a small map of its own, drawn every frame about where it is.
class HullSlice extends ShadowSlice {
  // `light` gives the direction of the sun; the box takes in every caster of the hull.
  place(light, root, candidates) {
    const camera = this.camera;
    _target.setFromMatrixPosition(root.matrixWorld);
    let radius = 4;
    for (const object of candidates) {
      if (!object.castShadow || !within(object, root)) continue;
      const geometry = object.geometry;
      if (!geometry.boundingSphere) geometry.computeBoundingSphere();
      const sphere = object.isInstancedMesh ? (object.boundingSphere || geometry.boundingSphere) : geometry.boundingSphere;
      _local.copy(sphere.center).applyMatrix4(object.matrixWorld);
      radius = Math.max(radius, _local.distanceTo(_target) + sphere.radius * object.matrixWorld.getMaxScaleOnAxis());
    }
    // (in steps, so that a moving gear leg does not rescale the texels)
    radius = Math.ceil(radius / 2) * 2;
    _direction.setFromMatrixPosition(light.matrixWorld).sub(_delta.setFromMatrixPosition(light.target.matrixWorld)).normalize();
    camera.left = camera.bottom = -radius;
    camera.right = camera.top = radius;
    camera.near = 1;
    // the ground may lie this far below; above 7.2 km the sun throws no shadow at all
    camera.far = 2 * radius + 8000;
    camera.coordinateSystem = THREE.WebGLCoordinateSystem;
    camera.updateProjectionMatrix();
    camera.position.copy(_target).addScaledVector(_direction, radius + 1);
    camera.up.set(0, 1, 0).applyQuaternion(root.getWorldQuaternion(_rotation));
    if (Math.abs(camera.up.dot(_direction)) > 0.9) camera.up.set(0, 0, -1).applyQuaternion(_rotation);
    camera.lookAt(_target);
    this.updateMatrices();
    this.radius = radius;
    this.only = root;
  }
}

export class WorldShadow extends ShadowSlice {
  constructor(device) {
    super();
    this.device = device;
    this.size = [0, 0];
    this.cascades = [];
    this.formers = [];
    this.count = 0;
    this.frame = 0;
    this.dummy = device.createTexture({
      label: 'wgsl-world.shadow-dummy', size: [1, 1], format: SHADOW_FORMAT,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    this.dummyView = this.dummy.createView({ dimension: '2d-array' });
    this.sampler = device.createSampler({
      label: 'wgsl-world.shadow-compare', compare: 'less-equal',
      magFilter: 'linear', minFilter: 'linear',
      addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge',
    });
  }

  get bindingView() {
    return this.view || this.dummyView;
  }

  dispose() {
    this.texture?.destroy();
    this.dummy.destroy();
    this.landSky?.dispose();
    this.casters.length = 0;
    this.cascades.length = this.formers.length = 0;
    this.light = this.contact = this.hull = null;
  }

  allocate(width, height, layers) {
    if (this.size[0] === width && this.size[1] === height && this.targets?.length === layers) return false;
    this.texture?.destroy();
    this.texture = this.device.createTexture({
      label: 'wgsl-world.sun-shadow', size: [width, height, layers], format: SHADOW_FORMAT,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST,
    });
    this.view = this.texture.createView({ dimension: '2d-array' });
    this.targets = Array.from({ length: layers }, (_, baseArrayLayer) =>
      this.texture.createView({ dimension: '2d', baseArrayLayer, arrayLayerCount: 1 }));
    this.size = [width, height];
    return true;
  }

  // The preview has no render target or draw list. Keep the active
  // cascade's reprojection state intact across a short climb and return.
  approachingTerrain(light) {
    const context = light.shadow.cascades;
    const slice = this.preview ??= new Cascade();
    slice.prepare(context, light, context.terrainRange, context.resolution, true);
    slice.body = null;
    return slice.frustum;
  }

  // The slices whose light goes in steps are kept twice: as drawn last, and as drawn
  // one step before, which is what is seen when the new one is drawn. It gives way
  // as the sun goes the next step (slice.fade), so every shadow is always on its way
  // and none ever jumps. Returns the slice to draw.
  turnOver(i, context, light, split, back) {
    const slice = this.cascades[i], { body } = context, hold = lightHold(split, context.resolution);
    const former = this.formers[i] ??= new Cascade();
    former.back = back;
    _direction.setFromMatrixPosition(light.matrixWorld).sub(_target.setFromMatrixPosition(light.target.matrixWorld)).normalize();
    const gone = slice.lightLocal.distanceTo(body.worldOffsetToLocal(_direction, _delta)) / hold;
    // (after a jump of the sun, or on other ground, there is nothing to go on from)
    if (slice.body !== body || slice.split !== split || slice.resolution !== context.resolution || slice.incomplete || gone > 4) {
      former.body = null; slice.fade = 1; slice.rush = 0;
      return slice;
    }
    if (gone <= 1) {
      if (slice.hurry) slice.rush = Math.min(1, slice.rush + 1 / 12);
      slice.fade = former.body === body ? Math.min(1, gone + slice.rush) : 1;
      return slice;
    }
    this.cascades[i] = former;
    this.formers[i] = slice;
    slice.back = back;
    former.body = body; former.split = split; former.resolution = context.resolution;
    former.skip = slice.skip;
    former.lightLocal.copy(slice.lightLocal); former.upLocal.copy(slice.upLocal);
    former.weight = slice.weight; former.terrainOnly = slice.terrainOnly; former.outer = slice.outer; former.treeReach = slice.treeReach;
    former.fade = former.rush = 0; former.hurry = false;
    slice.due = this.frame + 4 * slice.period; slice.drawn = this.frame;
    const encoder = this.device.createCommandEncoder({ label: 'wgsl-world:former-shadow' });
    encoder.copyTextureToTexture({ texture: this.texture, origin: [0, 0, i] }, { texture: this.texture, origin: [0, 0, back] }, [...this.size, 1]);
    this.device.queue.submit([encoder.finish()]);
    return former;
  }

  // What the one before still shows has to be true as well, though it is seen less
  // and less. Under a fast ship it would have to be drawn all the time, so there it
  // gives way at once.
  keepFormer(i, context, light, candidates, render) {
    const slice = this.cascades[i], former = this.formers[i];
    if (slice.fade >= 1 || !former?.body) return;
    const changed = former.incomplete || this.frame >= former.due || (former.terrainOnly ? former.terrainChanged() : former.groundMoved());
    if (!former.prepare(context, light, former.split, former.resolution, changed, true)) return;
    if (!changed && this.frame - former.drawn < 20) slice.hurry = true;
    former.drawn = this.frame; former.due = this.frame + 4 * former.period;
    render(former, this.targets[former.back], candidates);
  }

  drawCascades(light, context, candidates, render) {
    const { resolution } = context, close = Number(context.close > 0);
    // Within reach of a hand a leaf's shadow has an edge: one more slice, a few
    // metres across, for what stands about the eye.
    const splits = close ? [context.close, ...context.splits] : context.splits;
    const hasTerrain = context.terrainRange > 0;
    this.contactIndex = splits.length + Number(hasTerrain);
    // the contact layer, the ship's, then the slices of one step before
    this.hullIndex = this.contactIndex + 1;
    const fresh = this.allocate(resolution, resolution, 2 * this.contactIndex - close + 1);
    if (fresh) for (const former of this.formers) if (former) former.body = null;
    this.frame++;
    this.count = splits.length + Number(hasTerrain && context.terrainWeight > 0);
    this.debug = context.debug;
    this.stats.cascades ??= [];
    this.stats.cascades.length = this.count;
    if (context.haste && !fresh && this.#hasten(light, context, splits, close, candidates, render)) return;
    for (let i = 0; i < this.count; i++) {
      let slice = this.cascades[i] ??= new Cascade();
      slice.terrainOnly = i === splits.length;
      slice.outer = i > 0;
      slice.treeReach = context.treeReach || 0;
      slice.skip = context.hull;
      const period = slice.period = slice.terrainOnly ? 32 : i > close ? 2 << i - close : 1;
      const split = slice.terrainOnly ? context.terrainRange : splits[i];
      if (i > close && !fresh && slice.weight) slice = this.turnOver(i, context, light, split, this.hullIndex + i - close);
      else { slice.fade = 1; if (this.formers[i]) this.formers[i].body = null; }
      slice.period = period;
      // A movement refresh also renews the periodic deadline. On fast
      // approaches the old fixed phase often redrew the 12 km map again
      // one frame later. Stagger initial deadlines; never extend a period.
      const refresh = fresh || !slice.weight || this.frame >= slice.due ||
        (slice.terrainOnly ? slice.terrainChanged() : slice.groundMoved());
      slice.weight = slice.terrainOnly ? context.terrainWeight : 1;
      if (slice.prepare(context, light, split, resolution, refresh)) {
        const phase = (i - this.frame % period + period) % period;
        slice.due = this.frame + (fresh && phase ? phase : period);
        render(slice, this.targets[i], candidates);
      }
      if (slice.fade < 1) this.keepFormer(i, context, light, candidates, render);
      this.stats.cascades[i] = slice.stats;
    }
    for (let i = this.count; i < this.cascades.length; i++) {
      this.cascades[i].weight = 0;
      this.cascades[i].releaseCasters();
      this.formers[i]?.releaseCasters();
    }
    this.hull = null;
    if (context.hull) {
      const slice = this.hull = this.hullSlice ??= new HullSlice();
      slice.place(light, context.hull, candidates);
      render(slice, this.targets[this.hullIndex], candidates);
    }
    if ((LOOK.landsky || LOOK.mist) && hasTerrain) (this.landSky ??= new LandSky(this.device, () => new Cascade())).update(context, candidates, render);
  }

  // While the sky is run forward (time-warp.js) the sun goes degrees from frame to frame,
  // and every map would be drawn anew for each. Two are, one of those at hand and one of
  // the far ones, turn and turn about: the shadows sweep on in steps no one can count.
  #hasten(light, context, splits, close, candidates, render) {
    for (let i = 0; i < this.count; i++) if (!this.cascades[i]?.weight || this.cascades[i].incomplete) return false;
    const near = close + 1, far = this.count - near;
    for (let i = 0; i < this.count; i++) {
      const slice = this.cascades[i], terrain = i === splits.length;
      slice.fade = 1; if (this.formers[i]) this.formers[i].body = null;
      slice.skip = context.hull; slice.treeReach = context.treeReach || 0;
      slice.weight = terrain ? context.terrainWeight : 1;
      this.stats.cascades[i] = slice.stats;
      const turn = i < near ? this.frame % near === i : this.frame % far === i - near;
      if (!turn) { slice.carry(context); continue; }
      slice.prepare(context, light, terrain ? context.terrainRange : splits[i], context.resolution, true);
      slice.due = this.frame + slice.period;
      render(slice, this.targets[i], candidates);
    }
    for (let i = this.count; i < this.cascades.length; i++) { this.cascades[i].weight = 0; this.cascades[i].releaseCasters(); }
    this.hull = null;
    if (context.hull) {
      const slice = this.hull = this.hullSlice ??= new HullSlice();
      slice.place(light, context.hull, candidates);
      render(slice, this.targets[this.hullIndex], candidates);
    }
    if ((LOOK.landsky || LOOK.mist) && context.terrainRange > 0) this.landSky?.update(context, candidates, render);
    return true;
  }

  drawContact(light, candidates, render) {
    const slice = this.contact ??= new ShadowSlice();
    slice.place(light);
    render(slice, this.targets[this.contactIndex], candidates);
    this.stats.contactCasters = slice.stats.casters;
  }

  attachment(light) {
    if (this.count) {
      for (const slice of this.cascades) slice.releaseCasters();
      for (const former of this.formers) former?.releaseCasters();
      this.contact?.releaseCasters();
    }
    this.count = 0;
    this.allocate(light.shadow.mapSize.x, light.shadow.mapSize.y, 1);
    return this.targets[0];
  }
}
