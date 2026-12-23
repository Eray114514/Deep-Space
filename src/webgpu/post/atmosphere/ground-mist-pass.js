// How much mist there is and where, and the light in it (ground-mist-wgsl.js).
// Three steps: fill the cells of the view, add them up from the eye outward, lay
// the sum over the picture. None is taken where the air is clear.
import * as THREE from 'three';
import { makeRng } from '../../../rng.js';
import { computeUniformLayout, packUniforms, WgslPass } from '../wgsl-pass.js';
import { LOOK } from '../common/look.js';
import { landHeightUniforms } from '../../world/land-sky.js';
import {
  GRAIN, MIST_GRID, mistDrawLayout, mistDrawTextures, mistDrawWGSL, mistGatherWGSL, mistInjectWGSL, mistLayout,
} from './ground-mist-wgsl.js';

const { clamp, smoothstep } = THREE.MathUtils;
// What a metre takes from a beam, at the densest: a hollow at dawn, damp air on
// any day, a bank of fog, the veil over a swamp.
export const MIST = { pool: 1 / 170, haze: 1 / 3800, bank: 1 / 210, mere: 1 / 150 };
const WOOD = 2.4;   // how much more of the second there is among trees

const _eye = new THREE.Vector3(), _up = new THREE.Vector3(), _axis = new THREE.Vector3(), _m = new THREE.Matrix4();
const _rotation = new THREE.Matrix4(), _q = new THREE.Quaternion(), _light = new THREE.Vector3();

function grainTexture(device) {
  const n = GRAIN.size, random = makeRng('ground-mist:grain'), mips = Math.log2(n) + 1;
  const texture = device.createTexture({ label: 'mist grain', size: [n, n, n], dimension: '3d', mipLevelCount: mips,
    format: 'r8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  let size = n, cells = Float32Array.from({ length: n ** 3 }, () => random());
  for (let level = 0; level < mips; level++) {
    device.queue.writeTexture({ texture, mipLevel: level }, Uint8Array.from(cells, v => Math.round(255 * v)),
      { bytesPerRow: size, rowsPerImage: size }, [size, size, size]);
    if (size === 1) break;
    const half = size / 2, next = new Float32Array(half ** 3), of = cells, wide = size;
    for (let z = 0; z < half; z++) for (let y = 0; y < half; y++) for (let x = 0; x < half; x++) {
      let sum = 0;
      for (let i = 0; i < 8; i++) sum += of[((2 * z + (i >> 2)) * wide + 2 * y + (i >> 1 & 1)) * wide + 2 * x + (i & 1)];
      next[(z * half + y) * half + x] = sum / 8;
    }
    size = half; cells = next;
  }
  return texture;
}

export class GroundMistPassWebGPU {
  constructor(renderer, camera) {
    this.renderer = renderer;
    this.camera = camera;
    this.active = false;
    this.amount = { pool: 0, haze: 0, bank: 0, mere: 0 };
    this.step = 0;
    this.uniforms = {
      uView: { value: new THREE.Vector4() }, uBeforeView: { value: new THREE.Vector4() },
      uCameraWorld: { value: new THREE.Matrix4() }, uBefore: { value: new THREE.Matrix4() },
      ...landHeightUniforms(), uKeep: { value: 0 },
      uGrainFrom: { value: new THREE.Vector3() }, uPool: { value: 0 },
      uGrainX: { value: new THREE.Vector3() }, uHaze: { value: 0 },
      uGrainY: { value: new THREE.Vector3() }, uBank: { value: 0 },
      uGrainZ: { value: new THREE.Vector3() }, uTurn: { value: 0 },
      uShift: { value: new THREE.Vector3() }, uSunHeight: { value: 0 }, uMere: { value: 0 },
    };
    this.last = null;
    this.draw = new WgslPass(renderer, { label: 'ground mist', code: mistDrawWGSL, layout: mistDrawLayout, textures: mistDrawTextures, loadOp: 'load',
      targets: [{ blend: { color: { srcFactor: 'one', dstFactor: 'src-alpha' }, alpha: { srcFactor: 'zero', dstFactor: 'one' } } }],
      uniforms: { tSceneDepth: { value: null }, tAir: { value: null }, uInvProjection: { value: new THREE.Matrix4() },
        uCameraFar: { value: 0 }, uTurn: { value: 0 }, uShow: { value: 0 } } });
  }

  #program(label, code) {
    const module = this.renderer.backend.device.createShaderModule({ label, code });
    return { label, layout: 'auto', compute: { module, entryPoint: 'main' } };
  }

  /** Compile ahead, while the game loads. Otherwise the first fall into the haze stops for it. */
  async prewarm() {
    const { device } = this.renderer.backend;
    const [inject, gather] = await Promise.all([
      device.createComputePipelineAsync(this.#program('mist cells', mistInjectWGSL)),
      device.createComputePipelineAsync(this.#program('mist gathered', mistGatherWGSL)),
      this.draw.prewarmAsync('rgba16float'),
    ]);
    this.inject ??= inject;
    this.gather ??= gather;
  }

  #allocate() {
    if (this.volumes) return;
    const { device } = this.renderer.backend, { width, height, depth } = MIST_GRID;
    const volume = label => device.createTexture({ label, size: [width, height, depth], dimension: '3d', format: 'rgba16float',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
    this.volumes = [volume('mist cells'), volume('mist cells before')];
    this.air = volume('mist gathered');
    this.views = [...this.volumes, this.air].map(t => t.createView());
    this.grain = grainTexture(device);
    this.clamped = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear' });
    this.repeated = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear',
      addressModeU: 'repeat', addressModeV: 'repeat', addressModeW: 'repeat' });
    this.layout = computeUniformLayout(mistLayout);
    this.buffer = device.createBuffer({ label: 'mist', size: this.layout.byteSize, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.inject ??= device.createComputePipeline(this.#program('mist cells', mistInjectWGSL));
    this.gather ??= device.createComputePipeline(this.#program('mist gathered', mistGatherWGSL));
    this.draw.uniforms.tAir.value = this.air;
  }

  // How far the eye stands among trees.
  #woodAt(planet, up, height) {
    if (!planet.woodlandCover || height > 6000) return 0;
    const land = planet.height(up, planet.fullMaxFreq), over = height + (planet.seaRadius || planet.R) - planet.R - land;
    return over > 120 ? 0 : planet.woodlandCover(up, planet.landT(land), planet.landMoisture(up), planet.fullMaxFreq) * (1 - smoothstep(over, 25, 120));
  }

  // How much of the land about the eye is a swamp.
  #swampAt(planet, up, height) {
    if (!planet.landform || height > 3000) return 0;
    let sum = 0;
    for (let k = 0; k < 5; k++) {
      _axis.set(-up.z, 0, up.x).normalize();
      if (k) _axis.applyAxisAngle(up, k * Math.PI / 2).multiplyScalar(160 / planet.R).add(up).normalize(); else _axis.copy(up);
      sum += planet.groundAt(_axis).marsh ?? 0;
    }
    return sum / 5;
  }

  // The hour and the weather decide. (The weather is asked now and then.)
  #weigh(planet, up, height, sunHeight, now) {
    const { amount } = this;
    if (this.planet !== planet || !(now < this.askAgain)) {
      const was = this.planet === planet ? this.wood : this.#woodAt(planet, up, height);
      this.wood = was + (this.#woodAt(planet, up, height) - was) * 0.2;
      const bog = this.planet === planet ? this.swamp : this.#swampAt(planet, up, height);
      this.swamp = bog + (this.#swampAt(planet, up, height) - bog) * 0.3;
      this.weather = planet.weatherAt?.(up) ?? null;
      this.planet = planet;
      this.askAgain = now + 0.5;
    }
    const w = this.weather, near = 1 - smoothstep(height, 2200, 4200);
    if (!w || !planet.hasLiquid || !(near > 0)) { amount.pool = amount.haze = amount.bank = amount.mere = 0; return; }
    const damp = smoothstep(w.humidity ?? 0.5, 0.26, 0.6), wind = w.wind?.speed ?? w.windSpeed ?? 4;
    const still = (1 - 0.8 * smoothstep(wind, 9, 26)) * (1 - smoothstep(w.precipitation ?? 0, 0.05, 0.4));
    amount.pool = near * MIST.pool * damp * still * (1 - smoothstep(sunHeight, 0.1, 0.31));
    amount.haze = near * MIST.haze * (0.35 + 0.65 * damp) * (1 - 0.6 * smoothstep(sunHeight, 0.3, 0.75))
      * (1 + WOOD * this.wood);
    amount.bank = near * MIST.bank * smoothstep(w.fog ?? 0, 0.5, 0.98);
    // (trees keep the wind off it)
    amount.mere = near * MIST.mere * this.swamp * (0.5 + 0.5 * damp) * (0.5 + 0.5 * still) * (0.08 + 0.92 * (1 - smoothstep(sunHeight, 0.20, 0.52)));
  }

  /** Before the picture is composed. valid: the frame before was of the same view; time in seconds */
  follow({ world, planet, underwater, valid, time }) {
    const { camera, uniforms: u } = this, shadow = world?.shadow, context = shadow?.light?.shadow.cascades;
    this.active = false;
    if (!LOOK.mist || !planet || underwater || !context?.active || context.body !== planet) { this.last = null; return; }
    _eye.setFromMatrixPosition(camera.matrixWorld).add(context.origin);
    planet.worldPositionToLocal(_eye, _eye);
    _up.copy(_eye).normalize();
    const sunHeight = _up.dot(planet.sunDirLocal), height = _eye.length() - (planet.seaRadius || planet.R);
    this.#weigh(planet, _up, height, sunHeight, time);
    const { pool, haze, bank, mere } = this.amount;
    if (!(pool + haze + bank + mere > 1e-6) || !shadow.landSky?.bindHeights(context, camera, u)) { this.last = null; return; }
    this.#allocate();
    u.uPool.value = pool; u.uHaze.value = haze; u.uBank.value = bank; u.uMere.value = mere;
    const { light } = shadow;   // (after dark it is a moon)
    _axis.setFromMatrixPosition(light.matrixWorld).sub(_light.setFromMatrixPosition(light.target.matrixWorld)).normalize();
    u.uSunHeight.value = planet.worldOffsetToLocal(_axis, _light).dot(_up);
    const e = camera.projectionMatrix.elements;
    u.uView.value.set(1 / e[0], 1 / e[5], e[8] / e[0], e[9] / e[5]);
    u.uCameraWorld.value.copy(camera.matrixWorld);
    // The grain lies fast on the ground, and drifts with the wind.
    _rotation.makeRotationFromQuaternion(_q.copy(planet.frameOrientation).invert()).multiply(_m.extractRotation(camera.matrixWorld));
    const metres = 1 / (GRAIN.cell * GRAIN.size), g = _rotation.elements, wrap = v => v - Math.floor(v);
    u.uGrainX.value.set(g[0], g[1], g[2]).multiplyScalar(metres);
    u.uGrainY.value.set(g[4], g[5], g[6]).multiplyScalar(metres);
    u.uGrainZ.value.set(g[8], g[9], g[10]).multiplyScalar(metres);
    _axis.set(-_up.z, 0, _up.x).normalize();
    const drift = 0.9 * time;
    u.uGrainFrom.value.set(wrap((_eye.x + _axis.x * drift) * metres), wrap((_eye.y + 0.12 * drift) * metres), wrap((_eye.z + _axis.z * drift) * metres));
    // Where each spot was a frame ago, on the same ground.
    const now = this.spare ?? { eye: new THREE.Vector3(), turn: new THREE.Matrix4(), view: new THREE.Vector4(), planet: null };
    now.eye.copy(_eye); now.turn.copy(_rotation); now.view.copy(u.uView.value); now.planet = planet;
    const { last } = this, known = valid && last?.planet === planet && last.eye.distanceTo(_eye) < 400;
    u.uKeep.value = known ? 0.93 : 0;
    if (known) {
      _axis.subVectors(_eye, last.eye);
      _m.copy(last.turn).transpose();
      u.uBefore.value.multiplyMatrices(_m, _rotation).setPosition(_axis.applyMatrix4(_m));
      u.uBeforeView.value.set(1 / last.view.x, 1 / last.view.y, last.view.z, last.view.w);
    }
    this.spare = last ?? undefined;
    this.last = now;
    // (a sequence that fills the cell evenly, however long it is watched)
    this.step = (this.step + 1) % 4096;
    const s = this.step;
    u.uShift.value.set((0.5 + s * 0.8191725134) % 1, (0.5 + s * 0.6710436067) % 1, 0);
    u.uTurn.value = (s * 0.61803398875) % 1;
    this.shadow = shadow;
    this.lights = world.lightsBuffer;
    this.active = true;
  }

  render(target, depthTexture) {
    if (!this.active) return false;
    const { device } = this.renderer.backend, { width, height, depth } = MIST_GRID, [now, before] = this.views;
    device.queue.writeBuffer(this.buffer, 0, packUniforms(this.layout, this.uniforms));
    const encoder = device.createCommandEncoder({ label: 'ground mist' });
    const run = (pipeline, resources, x, y, z) => {
      const pass = encoder.beginComputePass({ label: pipeline.label });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0),
        entries: resources.map((resource, binding) => ({ binding, resource })) }));
      pass.dispatchWorkgroups(Math.ceil(x), Math.ceil(y), Math.ceil(z));
      pass.end();
    };
    run(this.inject, [{ buffer: this.buffer }, { buffer: this.lights }, this.shadow.bindingView, this.shadow.sampler,
      this.uniforms.tLand.value, this.clamped, this.grain.createView(), this.repeated, before, now], width / 4, height / 4, depth / 4);
    run(this.gather, [{ buffer: this.buffer }, now, this.views[2]], width / 8, height / 8, 1);
    device.queue.submit([encoder.finish()]);
    [this.views[0], this.views[1]] = [before, now];
    const u = this.draw.uniforms;
    u.tSceneDepth.value = depthTexture;
    u.uInvProjection.value.copy(this.camera.projectionMatrixInverse);
    u.uCameraFar.value = this.camera.far;
    u.uTurn.value = this.uniforms.uTurn.value;
    this.draw.render(target);
    return true;
  }

  dispose() {
    for (const t of [...this.volumes ?? [], this.air, this.grain, this.buffer]) t?.destroy();
    this.draw?.dispose();
  }
}
