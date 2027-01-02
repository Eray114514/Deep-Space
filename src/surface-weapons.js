import * as THREE from 'three';
import { WeaponLighting } from './weapon-lighting.js';
import { registerPadSurface } from './pad-state.js';
import { WEAPON_FOREGROUND_LAYER } from './render-layers.js';
import { createPac9Viewmodel, PAC9_ADS_FOV, PAC9_VIEW_FOV, PAC9_SPEC } from './weapons/pac9-viewmodel.js';
import { setLensEnvironment } from './weapons/viewmodel-kit.js';
import { createSurfaceMaterials } from './surface/materials.js';

// Triplanar scale per library material for first-person weapon viewmodels.
const VIEWMODEL_MATERIAL_SCALE = { anodized_black: 2, gunmetal: 2, brass: 4, rubber: 4 };

// What whoever walks can draw. There is the one: the rifles, the shotgun, the pistol and the
// grenades that stood beside it were retired (2027-01), and a surveyor's tool is to take this place.
export const SURFACE_WEAPONS = [
  {
    id: 'PAC9', name: 'PAC-9 LONGSHORE', short: 'PAC-9', kind: 'viewmodel', create: createPac9Viewmodel,
    spec: PAC9_SPEC, viewFov: PAC9_VIEW_FOV, magSize: 30, adsFov: PAC9_ADS_FOV,
    tracerColor: 0xffd38a, tracerRadius: 0.014, tracerLife: 0.06,
    damage: 26, impulse: 5,
  },
];

const axis = new THREE.Vector3(0, 1, 0);
const BASE_FOV = 62;
const _tmpZenith = new THREE.Color();
const _tmpHorizon = new THREE.Color();
const _tmpHorizonAway = new THREE.Color();
const _tmpSunCol = new THREE.Color();
const _kickQuat = new THREE.Quaternion();
const _kickEuler = new THREE.Euler();

export class SurfaceWeapons {
  // onEvent(type, data, def): 'weapon:fire' | 'weapon:reload' {phase} | 'weapon:dry'
  constructor(scene, camera, dom, {
    canUse,
    onChange,
    onShot,
    onEvent,
    shotResolver = null,
    renderer = null,
    cascadeShadows = false,
    worldFill = null,
  }) {
    this.scene = scene;
    this.camera = camera;
    this.canUse = canUse;
    this.onChange = onChange;
    this.onShot = onShot;
    this.onEvent = onEvent;
    this.shotResolver = shotResolver;
    this.index = 0;
    this.trigger = false;
    this.justPressed = false;
    this.ads = false;
    this.recoilP = 0;
    this.recoilY = 0;
    this.beamDistance = 120;
    this.reloadT = 0;
    this.reloadDuration = 0;
    this.wetness = 0;
    this.wasActive = false;
    // Nobody walks about with a gun up. One comes out when it is asked for (its number,
    // the holster key, the controller's wheel) and stays out until it is put away or
    // the walk is over.
    this.armed = false;
    this.tracers = [];
    this.casings = [];
    this.lookDelta = { dx: 0, dy: 0 };
    this._eye = new THREE.Vector3();
    this.tracerGlowGeometry = new THREE.CylinderGeometry(1, 1, 1, 8, 1);
    this.tracerCoreGeometry = new THREE.CylinderGeometry(1, 1, 1, 6, 1);
    this.casingGeometry = new THREE.CylinderGeometry(0.0048, 0.0048, 0.045, 10);
    this.casingMaterial = new THREE.MeshStandardMaterial({ color: 0xb68636, metalness: 0.92, roughness: 0.22 });
    this.rig = new THREE.Group();
    this.rig.layers.set(WEAPON_FOREGROUND_LAYER);
    this.lighting = new WeaponLighting(scene, camera, cascadeShadows, worldFill);
    this.rig.renderOrder = 1000;
    this.viewCamera = new THREE.PerspectiveCamera(SURFACE_WEAPONS[0].viewFov, camera.aspect, 0.01, 50);
    this.viewCamera.name = 'weapon-view-camera';
    camera.add(this.viewCamera);

    this.materials = null;
    if (renderer) {
      const texSize = 1024;
      try { this.materials = createSurfaceMaterials({ renderer, params: { tex: texSize, wet: 0 } }); }
      catch (error) { console.warn('[weapons] material library unavailable', error); }
    }

    this.models = SURFACE_WEAPONS.map((def) => this.createViewmodel(def));
    if (this.materials) {
      const st = this.materials.stats();
      console.info(`[weapons] surface materials: ${st.sets} texture sets baked in ${st.genMs} ms (${st.textureMB} MB)`);
    }
    this.models[0].group.visible = true;
    this.lighting.register(this.rig);
    camera.add(this.rig);

    this.onMouseDown = (event) => {
      if (!this.canUse() || !this.armed) return;
      if (event.button === 0) {
        this.trigger = true;
        this.justPressed = true;
      }
      if (event.button === 2) this.ads = true;
    };
    this.onMouseUp = (event) => {
      if (event.button === 0) this.trigger = false;
      if (event.button === 2) this.ads = false;
    };
    this.onPointerLockChange = () => {
      if (!document.pointerLockElement) this.releaseInput();
    };
    this.onBlur = () => this.releaseInput();
    this.onKey = (event) => {
      if (!this.canUse() || event.repeat) return;
      // (by the key's place: with Shift held to run, "2" arrives as "@")
      const slot = Number(/^(?:Digit|Numpad)(\d)$/.exec(event.code)?.[1] ?? event.key) - 1;
      if (slot >= 0 && slot < SURFACE_WEAPONS.length) {
        event.preventDefault();
        this.take(slot);
      }
      if (event.code === 'KeyG') {
        event.preventDefault();
        this.toggleHolster();
      }
      if (event.code === 'KeyR') {
        event.preventDefault();
        this.reload();
      }
    };
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp, true);
    window.addEventListener('keydown', this.onKey);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    window.addEventListener('blur', this.onBlur);
    this.onContextMenu = (event) => { if (this.canUse()) event.preventDefault(); };
    window.addEventListener('contextmenu', this.onContextMenu);
    this.syncHud();
    // The controller's quick wheel.
    registerPadSurface('weapons', {
      usable: () => this.canUse(),
      current: () => this.index,
      holstered: () => {
        const vm = this.models[this.index].viewmodel;
        return vm.isHolstered() || vm.isHolstering();
      },
      list: () => SURFACE_WEAPONS.map((def, i) => ({
        name: def.short || def.name, full: def.name,
        ammo: this.models[i].ammo, mag: def.magSize,
      })),
      choose: (index) => { if (this.canUse()) this.take(index); },
      holster: () => { if (this.canUse()) this.toggleHolster(); },
    });
  }

  // Have it in hand, whether it was there already or the hands were empty.
  take(index) {
    if (!SURFACE_WEAPONS[index]) return;
    const current = this.models[this.index];
    this.armed = true;
    if (this.wasActive) current.viewmodel.draw();
    this.syncViewmodelState(current);
    this.syncHud();
  }

  releaseInput() {
    this.trigger = false;
    this.justPressed = false;
    this.ads = false;
  }

  createViewmodel(def) {
    const shotPoint = new THREE.Vector3();
    const viewmodel = def.create({
      camera: this.camera,
      viewCamera: this.viewCamera,
      material: (name) => this.materials?.get(name, {
        triplanar: true, vertexColors: true, scale: VIEWMODEL_MATERIAL_SCALE[name] || 1,
      }) || null,
      emit: (type, data) => {
        if (type === 'weapon:fire') this.onShot?.(def);
        this.onEvent?.(type, data, def);
      },
      shot: (eye, dir) => {
        if (this.shotResolver) {
          const hit = this.shotResolver(eye, dir, def);
          if (hit) return hit;
        }
        return shotPoint.copy(eye).addScaledVector(dir, THREE.MathUtils.clamp(this.beamDistance, 1.5, 120));
      },
      tracer: (from, to) => this.addTracerSegment(def, from, to),
      shell: () => this.ejectCasing(),
      recoil: (pitch, yaw) => {
        this.recoilP = Math.min(0.14, this.recoilP + pitch);
        this.recoilY = THREE.MathUtils.clamp(this.recoilY + yaw, -0.05, 0.05);
      },
    });
    const group = viewmodel.root;
    group.visible = false;
    group.traverse((child) => child.layers.set(WEAPON_FOREGROUND_LAYER));
    this.rig.add(group);

    return {
      group,
      viewmodel,
      ammo: viewmodel.ammo,
      eject: new THREE.Vector3().fromArray(def.spec?.eject || def.eject || [0.02, 0.01, -0.04]),
      magazine: viewmodel.magazine,
    };
  }

  syncHud() {
    const def = SURFACE_WEAPONS[this.index];
    const current = this.models[this.index];
    const vm = current.viewmodel;
    const holstered = vm.isHolstered() || vm.isHolstering();
    this.onChange?.({
      index: this.index,
      weapon: def,
      ammo: current.ammo,
      reloading: this.reloadT > 0,
      holstered,
    });
  }

  reload() {
    const current = this.models[this.index];
    if (!current.viewmodel.reloadNow()) return false;
    this.syncViewmodelState(current);
    return true;
  }

  syncViewmodelState(current) {
    const vm = current.viewmodel;
    const reloading = vm.isReloading();
    const holstered = vm.isHolstered() || vm.isHolstering();
    const duration = vm.reloadDuration();
    const remaining = reloading ? duration * (1 - vm.reloadProgress()) : 0;
    const changed = current.ammo !== vm.ammo
      || (this.reloadT > 0) !== reloading
      || current.holstered !== holstered;
    current.ammo = vm.ammo;
    current.holstered = holstered;
    this.reloadDuration = duration;
    this.reloadT = remaining;
    if (changed) this.syncHud();
  }

  get lookScale() {
    return this.ads ? 0.68 : 1;
  }

  onLookDelta(movementX, movementY) {
    if (!this.canUse()) return;
    const turn = 0.0024 * this.lookScale;
    this.lookDelta.dx += movementX * turn;
    this.lookDelta.dy += movementY * turn;
  }

  ejectCasing() {
    const model = this.models[this.index];
    const position = this.camera.worldToLocal(model.group.localToWorld(model.eject.clone()));
    const casing = new THREE.Mesh(this.casingGeometry, this.casingMaterial);
    casing.layers.set(WEAPON_FOREGROUND_LAYER);
    this.lighting.register(casing);
    casing.position.copy(position);
    casing.rotation.set(Math.random(), Math.random(), Math.PI / 2);
    this.camera.add(casing);
    this.casings.push({
      mesh: casing,
      velocity: new THREE.Vector3(1.3 + Math.random() * 0.6, 0.9 + Math.random() * 0.5, (Math.random() - 0.5) * 0.3),
      spin: new THREE.Vector3(8 + Math.random() * 7, 4 + Math.random() * 6, 8),
      life: 1.4,
    });
  }

  addTracerSegment(def, from, to) {
    const direction = new THREE.Vector3().subVectors(to, from);
    const pathLength = THREE.MathUtils.clamp(direction.length(), 1.5, 180);
    direction.normalize();
    const streakLength = Math.min(pathLength, 1.35);
    const velocity = direction.clone().multiplyScalar(Math.max(0, pathLength - streakLength) / def.tracerLife);
    const streakCenter = from.clone().addScaledVector(direction, streakLength * 0.5);
    const quaternion = new THREE.Quaternion().setFromUnitVectors(axis, direction);
    for (const [radius, color, opacity, geometry] of [
      [def.tracerRadius * 1.6, def.tracerColor, 0.2, this.tracerGlowGeometry],
      [def.tracerRadius * 0.35, 0xffffff, 0.82, this.tracerCoreGeometry],
    ]) {
      const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
        color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
      }));
      mesh.position.copy(streakCenter);
      mesh.scale.set(radius, streakLength, radius);
      mesh.quaternion.copy(quaternion);
      this.scene.add(mesh);
      this.tracers.push({ mesh, life: def.tracerLife, max: def.tracerLife, velocity: velocity.clone(), baseOpacity: opacity });
    }
  }

  setWetness(level, dt = 1 / 60) {
    const target = THREE.MathUtils.clamp(level || 0, 0, 1);
    this.wetness = THREE.MathUtils.lerp(this.wetness, target, Math.min(1, dt * (target > this.wetness ? 0.8 : 0.15)));
    for (const model of this.models) model.viewmodel.setWetness(this.wetness);
    if (this.materials) this.materials.uniforms.wet.value = this.wetness;
  }

  // `opened`: how far the exposure has opened for the dark, which these colours of
  // a lit sky must not be multiplied by
  updateLighting(radiance, environment = {}, worldUp = null, { keepProbeWarm = false, opened = 1, roof = 0 } = {}) {
    this.lighting.update(radiance, environment, this.rig.visible, worldUp, { deferEnvironment: true, keepProbeWarm, roof });
    // L-7: keep optic lens reflections synced with real-time unified LightingFrame
    const lf = radiance?.lightingFrame || null;
    if (lf) {
      const held = 1 / Math.max(1, opened);
      _tmpZenith.copy(lf.skyZenith).multiplyScalar(1.25 * held);
      _tmpHorizon.copy(lf.skyHorizonSun).multiplyScalar(1.35 * held);
      _tmpHorizonAway.copy(lf.skyHorizon).multiplyScalar(1.15 * held);
      _tmpSunCol.copy(lf.keyColor).multiplyScalar(Math.min(1.6, Math.max(0.15, lf.keyIntensity * 0.45)) * held);
      setLensEnvironment({
        sunDir: lf.keyDirectionWorld,
        sunColor: _tmpSunCol,
        skyZenith: _tmpZenith,
        skyHorizon: _tmpHorizon,
        skyHorizonAway: _tmpHorizonAway,
        worldUp: lf.worldUp,
        held,
      });
      return;
    }
    const primary = radiance?.sources?.[0];
    const day = Number.isFinite(environment.day) ? environment.day : 0.85;
    const atmo = Number.isFinite(environment.atmosphere) ? environment.atmosphere : 1;
    const sky = environment.skyColor || environment.zenithColor || null;
    if (sky?.isColor) {
      _tmpZenith.copy(sky).multiplyScalar(0.32 * day * atmo + 0.02);
      _tmpHorizon.copy(sky).lerp(_tmpSunCol.setRGB(1.0, 0.68, 0.42), 0.35 * (1 - day * 0.5)).multiplyScalar(0.62 * day * atmo + 0.04);
      _tmpHorizonAway.copy(sky).multiplyScalar(0.24 * day * atmo + 0.02);
    } else {
      _tmpZenith.setRGB(0.055 * day + 0.01, 0.095 * day + 0.012, 0.16 * day + 0.02).multiplyScalar(atmo + 0.05);
      _tmpHorizon.setRGB(0.45 * day + 0.03, 0.42 * day + 0.03, 0.46 * day + 0.04).multiplyScalar(atmo + 0.05);
      _tmpHorizonAway.setRGB(0.14 * day + 0.01, 0.18 * day + 0.015, 0.25 * day + 0.02).multiplyScalar(atmo + 0.05);
    }
    if (primary?.color?.isColor) _tmpSunCol.copy(primary.color);
    else _tmpSunCol.setRGB(1, 0.88, 0.72);
    setLensEnvironment({
      sunDir: primary?.direction || null,
      sunColor: _tmpSunCol,
      skyZenith: _tmpZenith,
      skyHorizon: _tmpHorizon,
      skyHorizonAway: _tmpHorizonAway,
      worldUp,
    });
  }

  prepareLighting() {
    this.lighting.prepareEnvironment();
  }

  toggleHolster() {
    const current = this.models[this.index];
    const vm = current.viewmodel;
    this.armed = !this.armed;
    if (!this.armed) this.releaseInput();
    const ok = this.armed ? this.wasActive && vm.draw() : vm.holster();
    this.syncViewmodelState(current);
    return ok;
  }

  update(dt, active, beamDistance = 120, motion = {}) {
    const current = this.models[this.index], vm = current.viewmodel;
    if (motion.paused) {
      this.releaseInput();
      this.lookDelta.dx = 0;
      this.lookDelta.dy = 0;
      return;
    }
    if (active !== this.wasActive) {
      this.wasActive = active;
      if (!active) vm.holster();
      else if (this.armed) vm.draw();
    }
    // A swim only puts it away for as long as it lasts.
    if (!active && !motion.onFoot) this.armed = false;
    const shown = active ? !vm.isHolstered() : vm.isHolstering();
    this.rig.visible = shown;
    this.lighting.root.visible = shown;
    if (!active) this.releaseInput();
    if (!shown) {
      this.releaseInput();
      this.lookDelta.dx = 0;
      this.lookDelta.dy = 0;
      if (active) {
        const hipFov = Number.isFinite(motion.baseFov) ? motion.baseFov : BASE_FOV;
        this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, hipFov, Math.min(1, dt * 18));
        this.camera.updateProjectionMatrix();
      }
      this.updateTransientEffects(dt);
      return;
    }
    this.beamDistance = beamDistance;
    const def = SURFACE_WEAPONS[this.index];
    const speed = Number.isFinite(motion.speed) ? motion.speed : 0;
    const gait = Math.min(6.5, speed * 1.15);
    this.camera.getWorldPosition(this._eye);
    const fireNow = active && (this.trigger || this.justPressed);
    if (fireNow || !active) this.justPressed = false;
    vm.update(dt, {
      fire: fireNow,
      ads: active && this.ads,
      reload: false,
      move: motion.move || null,
      look: this.lookDelta,
      speed: gait,
      onGround: motion.grounded !== false,
      velY: Number.isFinite(motion.velY) ? motion.velY : 0,
      sprinting: !!motion.sprinting,
      crouching: !!motion.crouching,
      eye: this._eye,
    });
    this.lookDelta.dx = 0;
    this.lookDelta.dy = 0;
    this.syncViewmodelState(current);
    if (vm.isHolstered()) {
      this.rig.visible = false;
      this.lighting.root.visible = false;
    }

    if (this.viewCamera.fov !== def.viewFov || this.viewCamera.aspect !== this.camera.aspect) {
      this.viewCamera.fov = def.viewFov;
      this.viewCamera.aspect = this.camera.aspect;
      this.viewCamera.updateProjectionMatrix();
    }
    this.recoilP *= Math.pow(0.001, dt);
    this.recoilY *= Math.pow(0.001, dt);
    _kickQuat.setFromEuler(_kickEuler.set(this.recoilP, this.recoilY, 0, 'XYZ'));
    this.camera.quaternion.multiply(_kickQuat);
    if (active) {
      const hipFov = Number.isFinite(motion.baseFov) ? motion.baseFov : BASE_FOV;
      const targetFov = THREE.MathUtils.lerp(hipFov, Math.min(def.adsFov, hipFov), vm.ads);
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, dt * 20));
      this.camera.updateProjectionMatrix();
    }
    this.updateTransientEffects(dt);
  }

  updateTransientEffects(dt) {
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const tracer = this.tracers[i];
      tracer.life -= dt;
      tracer.mesh.position.addScaledVector(tracer.velocity, dt);
      tracer.mesh.material.opacity = tracer.baseOpacity * Math.max(0, tracer.life / tracer.max);
      if (tracer.life <= 0) {
        this.scene.remove(tracer.mesh);
        tracer.mesh.material.dispose();
        this.tracers.splice(i, 1);
      }
    }
    for (let i = this.casings.length - 1; i >= 0; i--) {
      const casing = this.casings[i];
      casing.life -= dt;
      casing.velocity.y -= 9.81 * dt;
      casing.mesh.position.addScaledVector(casing.velocity, dt);
      casing.mesh.rotation.x += casing.spin.x * dt;
      casing.mesh.rotation.y += casing.spin.y * dt;
      casing.mesh.rotation.z += casing.spin.z * dt;
      if (casing.life <= 0) {
        this.camera.remove(casing.mesh);
        this.casings.splice(i, 1);
      }
    }
  }

  dispose() {
    this.lighting.dispose();
    window.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp, true);
    window.removeEventListener('keydown', this.onKey);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('contextmenu', this.onContextMenu);
    this.tracerGlowGeometry.dispose();
    this.tracerCoreGeometry.dispose();
    this.casingGeometry.dispose();
    this.casingMaterial.dispose();
    this.materials?.dispose();
  }
}
