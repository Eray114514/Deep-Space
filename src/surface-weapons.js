import * as THREE from 'three';
import { createWeaponModel } from './weapon-models.js';
import { WeaponLighting } from './weapon-lighting.js';
import { WEAPON_FOREGROUND_LAYER } from './render-layers.js';
import { createPac9Viewmodel, PAC9_ADS_FOV, PAC9_VIEW_FOV, PAC9_SPEC } from './prototype/pac9-viewmodel.js';

// Directly ported ballistic profiles from futuristic-space-station. The two
// excluded entries are the VX-4 sidearm and GV-1 gravity projector.
// Per-weapon tuning fields replace hardcoded `def.id === 'M77'` branches:
//   flashDuration    — how long the muzzle flash material stays visible (s)
//   muzzleIntensity  — scales muzzle flash size and spark count
//   shotFovKickMul   — camera FOV kick multiplier on each shot
//   longCasing       — uses long-casing geometry for eject animation
//   hasScope         — weapon renders a scope view when ADS
// Slot 1 is the PAC-9 Longshore ported from the earlier prototype (src/prototype/): a
// `kind: 'viewmodel'` weapon whose geometry, gloved hands, keyframed reload,
// spring recoil and sway are driven by its own controller. It replaced the
// primitive-built KX-9 (still available from weapon-models.js).
export const SURFACE_WEAPONS = [
  { id: 'PAC9', name: 'PAC-9 LONGSHORE', short: 'PAC-9', kind: 'viewmodel', magSize: 30, reloadTime: 2.1, fireInterval: 60 / 720, auto: true, kick: 0, hipPos: [0, 0, 0], adsPos: [0, 0, 0], adsFov: PAC9_ADS_FOV, recoilP: 0, recoilY: 0, color: 0xffbe5c, tracerColor: 0xffd38a, tracerRadius: 0.014, tracerLife: 0.06, flashDuration: 0.05, muzzleIntensity: 26, shotFovKickMul: 0.5, longCasing: false, hasScope: false },
  { id: 'CX5', name: 'CX-5 MARAUDER', short: 'CX-5', magSize: 35, reloadTime: 1.35, fireInterval: 60 / 860, auto: true, kick: 0.68, hipPos: [0.31, -0.3, -0.64], adsPos: [0, -0.2745, -0.526], adsFov: 57, recoilP: 0.011, recoilY: 0.011, color: 0xffbe5c, tracerColor: 0xffd38a, tracerRadius: 0.011, tracerLife: 0.05, flashDuration: 0.06, muzzleIntensity: 26, shotFovKickMul: 1, longCasing: false, hasScope: false },
  { id: 'M77', name: 'M77 SENTINEL', short: 'M77', magSize: 12, reloadTime: 2.05, fireInterval: 60 / 310, auto: false, kick: 1.5, hipPos: [0.34, -0.31, -0.68], adsPos: [0, -0.315, -0.537], adsFov: 42, recoilP: 0.055, recoilY: 0.018, color: 0xffbe5c, tracerColor: 0xffd38a, tracerRadius: 0.026, tracerLife: 0.12, flashDuration: 0.1, muzzleIntensity: 42, shotFovKickMul: 1.35, longCasing: true, hasScope: true },
  { id: 'HLX3', name: 'HLX-3 PROSPECTOR', short: 'HLX-3', magSize: Infinity, fireInterval: 0, auto: true, kick: 0.08, hipPos: [0.38, -0.44, -0.92], adsPos: [0, -0.4, -0.86], adsFov: 54, color: 0x63efff, kind: 'laser', flashDuration: 0.06, muzzleIntensity: 26, shotFovKickMul: 1, longCasing: false, hasScope: false },
];

const axis = new THREE.Vector3(0, 1, 0);
const forward = new THREE.Vector3(0, 0, -1);
const SWITCH_TIME = 0.36;

export class SurfaceWeapons {
  constructor(scene, camera, dom, { canUse, onChange, onShot }) {
    this.scene = scene;
    this.camera = camera;
    this.canUse = canUse;
    this.onChange = onChange;
    this.onShot = onShot;
    this.index = 0;
    this.cooldown = 0;
    this.flashT = 0;
    this.kick = 0;
    this.trigger = false;
    this.justPressed = false;
    this.ads = false;
    this.pendingIndex = -1;
    this.switchT = 0;
    this.recoilP = 0;
    this.recoilY = 0;
    this.shotFovKick = 0;
    this.weaponSwayX = 0;
    this.weaponSwayY = 0;
    this.bobPhase = 0;
    this.bobAmt = 0;
    this.beamDistance = 120;
    this.laserWasFiring = false;
    this.boltT = 0;
    this.boltAnim = null;
    this.reloadT = 0;
    this.reloadDuration = 0;
    this.tracers = [];
    this.flashes = [];
    this.sparks = [];
    this.casings = [];
    this.tracerGlowGeometry = new THREE.CylinderGeometry(1, 1, 1, 8, 1);
    this.tracerCoreGeometry = new THREE.CylinderGeometry(1, 1, 1, 6, 1);
    this.worldFlashGeometry = new THREE.SphereGeometry(1, 8, 6);
    this.casingGeometry = new THREE.CylinderGeometry(0.012, 0.014, 0.055, 10);
    this.longCasingGeometry = new THREE.CylinderGeometry(0.012, 0.014, 0.075, 10);
    this.casingMaterial = new THREE.MeshStandardMaterial({ color: 0xb68636, metalness: 0.92, roughness: 0.22 });
    // Keep the source optic's 4.2-degree magnification, but use this game's
    // astronomical far plane so the 400 km sky dome is not clipped to black.
    this.scopeCamera = new THREE.PerspectiveCamera(4.2, 1, 0.01, camera.far);
    this.scopeTarget = new THREE.WebGLRenderTarget(512, 512, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
    });
    // This is an intermediate scene buffer, not a display image. Keeping it
    // linear lets either the direct renderer or OutputPass apply the single
    // final tone-map/colour-space conversion when the optic is composited.
    this.scopeTarget.texture.colorSpace = THREE.LinearSRGBColorSpace;

    this.rig = new THREE.Group();
    this.rig.layers.set(WEAPON_FOREGROUND_LAYER);
    this.lighting = new WeaponLighting(scene, camera);
    this.rig.renderOrder = 1000;
    // The weapon layer is drawn with its own camera: same transform as the
    // world camera, but a near plane that does not clip hands and optics, and
    // (for the prototype viewmodel) the fixed 54 deg fov its poses were authored
    // for. Other weapons follow the world fov so they look exactly as before.
    this.viewCamera = new THREE.PerspectiveCamera(camera.fov, camera.aspect, 0.01, 50);
    this.viewCamera.name = 'weapon-view-camera';
    camera.add(this.viewCamera);
    this.lookDelta = { dx: 0, dy: 0 };
    this.models = SURFACE_WEAPONS.map((def) => {
      if (def.kind === 'viewmodel') return this.createViewmodel(def);
      const group = createWeaponModel(def.id);
      group.visible = false;
      group.traverse((child) => {
        child.layers.set(WEAPON_FOREGROUND_LAYER);
        if (child.isMesh) { child.castShadow = false; child.receiveShadow = false; }
      });
      const flash = this.makeFlash(def.color, group.userData.muzzle);
      group.add(flash);
      const laser = def.kind === 'laser' ? this.makeLaserEffect(group.userData.muzzle) : null;
      if (laser) group.add(laser.root);
      if (group.userData.opticGlass?.material?.isMeshBasicMaterial) {
        group.userData.opticGlass.material.map = this.scopeTarget.texture;
        group.userData.opticGlass.material.needsUpdate = true;
      }
      this.rig.add(group);
      return {
        group,
        flash,
        laser,
        ammo: def.magSize,
        muzzle: group.userData.muzzle.clone(),
        eject: group.userData.eject?.clone(),
        bolt: group.userData.bolt,
        opticGlass: group.userData.opticGlass,
        magazine: group.userData.magazine,
        magazineHome: group.userData.magazineHome?.clone(),
      };
    });
    this.models[0].group.visible = true;
    this.lighting.register(this.rig);
    for (const { group } of this.models) {
      group.userData.onModelLoaded = (model) => this.lighting.register(model);
    }
    camera.add(this.rig);

    this.onMouseDown = (event) => {
      if (!this.canUse()) return;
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
      if (!document.pointerLockElement) {
        this.trigger = false;
        this.justPressed = false;
        this.ads = false;
      }
    };
    this.onBlur = () => {
      this.trigger = false;
      this.justPressed = false;
      this.ads = false;
    };
    this.onKey = (event) => {
      if (!this.canUse() || event.repeat) return;
      const slot = Number(event.key) - 1;
      if (slot >= 0 && slot < SURFACE_WEAPONS.length) {
        event.preventDefault();
        this.select(slot);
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
  }

  createViewmodel(def) {
    const shotPoint = new THREE.Vector3();
    const viewmodel = createPac9Viewmodel({
      camera: this.camera,
      viewCamera: this.viewCamera,
      emit: (type) => {
        if (type === 'weapon:fire') this.onShot?.(def);
      },
      // Surface shots have no hit model yet; aim at whatever is under the
      // crosshair (the same distance the old tracers used).
      shot: (eye, dir) => shotPoint.copy(eye).addScaledVector(dir, THREE.MathUtils.clamp(this.beamDistance, 1.5, 120)),
      tracer: (from, to) => this.addTracerSegment(def, from, to),
      shell: () => this.ejectCasing(),
      recoil: (pitch, yaw) => {
        this.recoilP = Math.min(0.13, this.recoilP + pitch);
        this.recoilY = THREE.MathUtils.clamp(this.recoilY + yaw, -0.045, 0.045);
      },
    });
    const group = viewmodel.root;
    group.visible = false;
    group.traverse((child) => child.layers.set(WEAPON_FOREGROUND_LAYER));
    this.rig.add(group);
    const flash = new THREE.Group(); // the viewmodel owns its muzzle flash
    return {
      group,
      flash,
      laser: null,
      viewmodel,
      ammo: viewmodel.ammo,
      muzzle: new THREE.Vector3().fromArray(PAC9_SPEC.muzzle),
      eject: new THREE.Vector3().fromArray(PAC9_SPEC.eject),
      bolt: null,
      opticGlass: null,
      magazine: viewmodel.magazine,
      magazineHome: null,
    };
  }

  makeFlash(color, muzzle) {
    const flash = new THREE.Group();
    const material = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    for (let i = 0; i < 2; i++) {
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 0.1), material);
      plane.rotation.z = i * Math.PI / 2;
      flash.add(plane);
    }
    flash.position.copy(muzzle);
    flash.visible = false;
    return flash;
  }

  select(index) {
    if (index === this.index || index === this.pendingIndex) return;
    this.cancelReload();
    this.pendingIndex = index;
    this.switchT = SWITCH_TIME;
    this.ads = false;
    this.laserWasFiring = false;
  }

  syncHud() {
    const def = SURFACE_WEAPONS[this.index];
    this.onChange?.({ index: this.index, weapon: def, ammo: this.models[this.index].ammo, reloading: this.reloadT > 0 });
  }

  fire() {
    const def = SURFACE_WEAPONS[this.index];
    const current = this.models[this.index];
    if (this.reloadT > 0) return false;
    if (current.ammo <= 0) return this.reload();
    current.ammo--;
    this.cooldown = def.fireInterval;
    this.flashT = def.flashDuration;
    this.recoilP = Math.min(0.13, this.recoilP + def.recoilP + Math.random() * 0.006);
    this.recoilY = THREE.MathUtils.clamp(this.recoilY + (Math.random() - 0.5) * def.recoilY, -0.045, 0.045);
    this.kick = def.kick;
    this.shotFovKick = def.shotFovKickMul;
    this.addTracer(def, this.beamDistance);
    this.addMuzzleBlast(def);
    this.ejectCasing();
    this.cycleBolt();
    this.onShot?.(def);
    this.syncHud();
    // Semi-auto: consume the pending press so the next click is required.
    if (!def.auto) this.justPressed = false;
    return true;
  }

  reload() {
    const def = SURFACE_WEAPONS[this.index];
    const current = this.models[this.index];
    if (current.viewmodel) {
      if (this.switchT > 0 || !current.viewmodel.reloadNow()) return false;
      this.syncViewmodelState(current);
      return true;
    }
    if (def.kind === 'laser' || current.ammo >= def.magSize || this.reloadT > 0 || this.switchT > 0) return false;
    this.reloadDuration = def.reloadTime;
    this.reloadT = def.reloadTime;
    this.trigger = false;
    this.justPressed = false;
    this.ads = false;
    this.syncHud();
    return true;
  }

  // Mirror the viewmodel controller's ammo/reload state into the fields the
  // HUD, test API and the rest of the game already read.
  syncViewmodelState(current) {
    const vm = current.viewmodel;
    const reloading = vm.isReloading();
    const duration = vm.reloadDuration();
    const remaining = reloading ? duration * (1 - vm.reloadProgress()) : 0;
    const changed = current.ammo !== vm.ammo || (this.reloadT > 0) !== reloading;
    current.ammo = vm.ammo;
    this.reloadDuration = duration;
    this.reloadT = remaining;
    if (changed) this.syncHud();
  }

  cancelReload() {
    const current = this.models[this.index];
    if (current?.viewmodel) {
      current.viewmodel.cancelReload();
      this.syncViewmodelState(current);
      return;
    }
    if (current?.magazine && current.magazineHome) {
      current.magazine.position.copy(current.magazineHome);
      current.magazine.rotation.set(0, 0, 0);
    }
    this.reloadT = 0;
    this.reloadDuration = 0;
  }

  updateReload(dt, current) {
    if (this.reloadT <= 0) return 0;
    this.reloadT = Math.max(0, this.reloadT - dt);
    const progress = 1 - this.reloadT / this.reloadDuration;
    const magazine = current.magazine;
    if (magazine && current.magazineHome) {
      const remove = THREE.MathUtils.smoothstep(progress, 0.12, 0.38);
      const insert = THREE.MathUtils.smoothstep(progress, 0.58, 0.86);
      const displacement = Math.max(0, remove - insert);
      magazine.position.copy(current.magazineHome);
      magazine.position.x += displacement * 0.075;
      magazine.position.y -= displacement * 0.42;
      magazine.position.z += displacement * 0.08;
      magazine.rotation.z = displacement * -0.18;
    }
    if (this.reloadT === 0) {
      current.ammo = SURFACE_WEAPONS[this.index].magSize;
      this.reloadDuration = 0;
      if (magazine && current.magazineHome) {
        magazine.position.copy(current.magazineHome);
        magazine.rotation.set(0, 0, 0);
      }
      this.syncHud();
      return 0;
    }
    return Math.sin(progress * Math.PI);
  }

  get lookScale() {
    return this.ads ? 0.68 : 1;
  }

  onLookDelta(movementX, movementY) {
    if (!this.canUse()) return;
    // Camera rotation this frame in radians (WalkControls turns 0.0024 rad/px).
    const turn = 0.0024 * this.lookScale;
    this.lookDelta.dx += movementX * turn;
    this.lookDelta.dy += movementY * turn;
    this.weaponSwayX = THREE.MathUtils.clamp(this.weaponSwayX - movementX * 0.00032, -0.035, 0.035);
    this.weaponSwayY = THREE.MathUtils.clamp(this.weaponSwayY - movementY * 0.00028, -0.026, 0.026);
  }

  cycleBolt() {
    const bolt = this.models[this.index].bolt;
    if (!bolt) return;
    // Use a dt-driven animation instead of setTimeout: paused state, page
    // visibility throttling and SurfaceWeapons disposal all stay consistent.
    this.boltAnim = { homeZ: bolt.position.z, travel: 0.08, duration: 0.058 };
    this.boltT = this.boltAnim.duration;
    bolt.position.z = this.boltAnim.homeZ + this.boltAnim.travel;
  }

  ejectCasing() {
    const model = this.models[this.index];
    if (!model.eject) return;
    const worldPosition = model.group.localToWorld(model.eject.clone());
    const position = this.camera.worldToLocal(worldPosition.clone());
    const casing = new THREE.Mesh(
      SURFACE_WEAPONS[this.index].longCasing ? this.longCasingGeometry : this.casingGeometry,
      this.casingMaterial,
    );
    casing.layers.set(WEAPON_FOREGROUND_LAYER);
    this.lighting.register(casing);
    casing.position.copy(position);
    casing.rotation.set(Math.random(), Math.random(), Math.random());
    this.camera.add(casing);
    this.casings.push({
      mesh: casing,
      velocity: new THREE.Vector3(1.5 + Math.random() * 0.7, 0.7 + Math.random() * 0.5, (Math.random() - 0.5) * 0.35),
      spin: new THREE.Vector3(8 + Math.random() * 7, 4 + Math.random() * 6, 8),
      life: 2.1,
    });
  }

  addMuzzleBlast(def) {
    const muzzle = this.models[this.index].group.localToWorld(this.models[this.index].muzzle.clone());
    const duration = def.flashDuration;
    const intensity = def.muzzleIntensity;
    const material = new THREE.MeshBasicMaterial({
      color: def.color,
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(this.worldFlashGeometry, material);
    const baseScale = THREE.MathUtils.clamp(0.08 + Math.sqrt(intensity) * 0.018 + 12 * 0.004, 0.12, 0.48);
    mesh.position.copy(muzzle);
    mesh.scale.setScalar(baseScale);
    this.scene.add(mesh);
    this.flashes.push({ mesh, life: duration, max: duration, baseScale });

    const positions = new Float32Array(5 * 3);
    const velocities = [];
    for (let i = 0; i < 5; i++) {
      positions[i * 3] = muzzle.x;
      positions[i * 3 + 1] = muzzle.y;
      positions[i * 3 + 2] = muzzle.z;
      velocities.push(new THREE.Vector3().randomDirection().multiplyScalar(6 * (0.3 + Math.random())));
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const points = new THREE.Points(
      geometry,
      new THREE.PointsMaterial({ color: 0xaaddff, size: 0.06, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.scene.add(points);
    this.sparks.push({ points, velocities, life: 0.45, max: 0.45 });
  }

  makeLaserEffect(muzzle) {
    const length = 120;
    const root = new THREE.Group();
    root.position.copy(muzzle);
    root.visible = false;

    const makeBeam = (radius, color, opacity, radialSegments = 10) => {
      const material = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, radialSegments, 1, true), material);
      mesh.position.z = -length * 0.5;
      mesh.quaternion.setFromUnitVectors(axis, forward);
      root.add(mesh);
      return mesh;
    };

    // A physically legible laser read: a nearly white energy core surrounded
    // by two progressively wider atmospheric-scatter envelopes.
    const haze = makeBeam(0.085, 0x23cfe2, 0.075, 12);
    const sheath = makeBeam(0.028, 0x45eaff, 0.34, 10);
    const core = makeBeam(0.006, 0xeaffff, 0.98, 8);

    const muzzleMaterial = new THREE.MeshBasicMaterial({
      color: 0xbffbff,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const muzzleGlow = new THREE.Mesh(new THREE.SphereGeometry(0.09, 16, 10), muzzleMaterial);
    root.add(muzzleGlow);

    const impact = new THREE.Group();
    impact.position.z = -length;
    root.add(impact);
    const impactGlow = new THREE.Mesh(new THREE.SphereGeometry(0.14, 16, 10), muzzleMaterial.clone());
    impact.add(impactGlow);
    const impactDisc = new THREE.Mesh(
      new THREE.CircleGeometry(0.25, 32),
      new THREE.MeshBasicMaterial({ color: 0x83f7ff, transparent: true, opacity: 0.48, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }),
    );
    impact.add(impactDisc);
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.18, 0.012, 8, 40),
      new THREE.MeshBasicMaterial({ color: 0xc8fdff, transparent: true, opacity: 0.72, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
    );
    ring.position.z = 0.008;
    impact.add(ring);

    const sparkPositions = new Float32Array(18 * 3);
    for (let i = 0; i < 18; i++) {
      const a = i * 2.399963;
      const radius = 0.08 + (i % 5) * 0.035;
      sparkPositions[i * 3] = Math.cos(a) * radius;
      sparkPositions[i * 3 + 1] = Math.sin(a) * radius;
      sparkPositions[i * 3 + 2] = 0.015 + (i % 3) * 0.018;
    }
    const sparkGeometry = new THREE.BufferGeometry();
    sparkGeometry.setAttribute('position', new THREE.BufferAttribute(sparkPositions, 3));
    const sparks = new THREE.Points(
      sparkGeometry,
      new THREE.PointsMaterial({ color: 0xd6ffff, size: 0.035, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
    );
    impact.add(sparks);

    root.traverse((child) => child.layers.set(0));
    return { root, core, sheath, haze, muzzleGlow, impact, impactGlow, impactDisc, ring, sparks, beams: [core, sheath, haze], baseLength: length, time: 0 };
  }

  updateLaser(laser, dt, firing, model, beamDistance) {
    laser.root.visible = firing;
    if (!firing) return;
    const crosshairDistance = THREE.MathUtils.clamp(beamDistance, 1.5, laser.baseLength);
    const targetInRig = new THREE.Vector3(0, 0, -crosshairDistance)
      .sub(this.rig.position)
      .applyQuaternion(this.rig.quaternion.clone().invert());
    const muzzleToTarget = targetInRig.sub(laser.root.position);
    const distance = muzzleToTarget.length();
    laser.root.quaternion.setFromUnitVectors(forward, muzzleToTarget.normalize());
    for (const beam of laser.beams) {
      beam.position.z = -distance * 0.5;
      beam.scale.y = distance / laser.baseLength;
    }
    laser.impact.position.z = -distance;
    laser.impact.visible = crosshairDistance < laser.baseLength - 0.5;
    laser.time += dt;
    const fast = laser.time * 47;
    const slow = laser.time * 8.5;
    const pulse = 0.92 + Math.sin(fast) * 0.055 + Math.sin(slow) * 0.025;
    laser.core.scale.x = laser.core.scale.z = pulse;
    laser.sheath.scale.x = laser.sheath.scale.z = 0.9 + Math.sin(fast * 0.73) * 0.12;
    laser.haze.material.opacity = 0.055 + (Math.sin(slow) + 1) * 0.018;
    laser.muzzleGlow.scale.setScalar(0.82 + Math.sin(fast * 1.17) * 0.13);
    laser.impact.rotation.z += dt * 2.8;
    laser.impactGlow.scale.setScalar(0.78 + Math.sin(fast * 0.61) * 0.18);
    laser.impactDisc.material.opacity = 0.34 + (Math.sin(fast * 0.47) + 1) * 0.1;
    laser.ring.scale.setScalar(0.86 + (Math.sin(slow * 1.4) + 1) * 0.11);
    laser.sparks.rotation.z -= dt * 5.2;
    laser.sparks.material.opacity = 0.55 + (Math.sin(fast * 0.37) + 1) * 0.2;
    for (let i = 0; i < (model.userData.energyMaterials?.length || 0); i++) {
      const material = model.userData.energyMaterials[i];
      if ('emissiveIntensity' in material) material.emissiveIntensity = 3.5 + pulse * 2.4;
    }
  }

  isMiningBeamRequested() {
    return this.trigger && SURFACE_WEAPONS[this.index]?.kind === 'laser';
  }

  addTracer(def, beamDistance) {
    const model = this.models[this.index];
    const from = model.group.localToWorld(model.muzzle.clone());
    const direction = this.camera.getWorldDirection(new THREE.Vector3());
    const pathLength = THREE.MathUtils.clamp(beamDistance, 1.5, 120);
    const streakLength = Math.min(pathLength, 1.35);
    const velocity = direction.clone().multiplyScalar(Math.max(0, pathLength - streakLength) / def.tracerLife);
    const streakCenter = from.clone().addScaledVector(direction, streakLength * 0.5);

    const glowMaterial = new THREE.MeshBasicMaterial({
      color: def.tracerColor,
      transparent: true,
      opacity: 0.2,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const glow = new THREE.Mesh(this.tracerGlowGeometry, glowMaterial);
    glow.position.copy(streakCenter);
    glow.scale.set(def.tracerRadius * 1.6, streakLength, def.tracerRadius * 1.6);
    glow.quaternion.setFromUnitVectors(axis, direction);
    this.scene.add(glow);
    this.tracers.push({ mesh: glow, life: def.tracerLife, max: def.tracerLife, velocity, baseOpacity: 0.2 });

    const coreMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.82,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const core = new THREE.Mesh(this.tracerCoreGeometry, coreMaterial);
    core.position.copy(streakCenter);
    core.scale.set(def.tracerRadius * 0.35, streakLength, def.tracerRadius * 0.35);
    core.quaternion.copy(glow.quaternion);
    this.scene.add(core);
    this.tracers.push({ mesh: core, life: def.tracerLife, max: def.tracerLife, velocity: velocity.clone(), baseOpacity: 0.82 });
  }

  updateLighting(radiance, environment = {}, worldUp = null) {
    this.lighting.update(radiance, environment, this.rig.visible, worldUp, { deferEnvironment: true });
  }

  prepareLighting() {
    this.lighting.prepareEnvironment();
  }

  update(dt, active, beamDistance = 120, motion = {}) {
    this.rig.visible = active;
    this.lighting.root.visible = active;
    if (!active) {
      this.trigger = false;
      this.justPressed = false;
      this.ads = false;
      this.lookDelta.dx = 0;
      this.lookDelta.dy = 0;
      this.updateTransientEffects(dt);
      return;
    }
    this.beamDistance = beamDistance;
    this.cooldown -= dt;
    if (this.switchT > 0) {
      this.switchT -= dt;
      if (this.pendingIndex >= 0 && this.switchT <= SWITCH_TIME * 0.5) {
        this.models[this.index].group.visible = false;
        this.index = this.pendingIndex;
        this.pendingIndex = -1;
        this.models[this.index].group.visible = true;
        this.syncHud();
      }
      if (this.switchT <= 0) this.switchT = 0;
    }
    const currentDef = SURFACE_WEAPONS[this.index];
    const current = this.models[this.index];
    if (current.viewmodel) {
      this.updateViewmodel(dt, currentDef, current, motion);
      this.updateTransientEffects(dt);
      return;
    }
    if (this.viewCamera.fov !== this.camera.fov || this.viewCamera.aspect !== this.camera.aspect) {
      this.viewCamera.fov = this.camera.fov;
      this.viewCamera.aspect = this.camera.aspect;
      this.viewCamera.updateProjectionMatrix();
    }
    const reloadWeight = this.updateReload(dt, current);
    const laserFiring = currentDef.kind === 'laser' && this.trigger;
    if (this.switchT <= 0 && this.reloadT <= 0 && currentDef.kind !== 'laser' && this.cooldown <= 0 && (currentDef.auto ? this.trigger : this.justPressed)) this.fire();
    if (laserFiring && !this.laserWasFiring) this.onShot?.(currentDef);
    this.laserWasFiring = laserFiring;
    // justPressed is consumed inside fire() for semi-auto weapons; auto
    // weapons never read it. We must NOT clear it here unconditionally or a
    // click landed during a weapon switch would be silently dropped.
    this.flashT = Math.max(0, this.flashT - dt);
    const flash = this.models[this.index].flash;
    flash.visible = currentDef.kind !== 'laser' && this.flashT > 0;
    if (flash.visible) {
      flash.rotation.z = Math.random() * Math.PI;
      const pulse = 0.75 + Math.random() * 0.5;
      flash.scale.setScalar(pulse);
      flash.traverse((child) => {
        if (child.isMesh) child.material.opacity = this.flashT / currentDef.flashDuration;
      });
    }

    // Bolt return animation: dt-driven replacement for the old setTimeout(58).
    if (this.boltT > 0) {
      this.boltT -= dt;
      const bolt = this.models[this.index].bolt;
      if (bolt && this.boltAnim) {
        const k = Math.max(0, this.boltT / this.boltAnim.duration);
        bolt.position.z = this.boltAnim.homeZ + this.boltAnim.travel * k;
      }
      if (this.boltT <= 0) {
        this.boltT = 0;
        this.boltAnim = null;
      }
    }

    const speed = Number.isFinite(motion.speed) ? motion.speed : 0;
    if (motion.grounded && speed > 0.5) {
      this.bobPhase += dt * (speed * 1.35);
      this.bobAmt = THREE.MathUtils.lerp(this.bobAmt, Math.min(1, speed / 6), Math.min(1, dt * 6));
    } else {
      this.bobAmt = THREE.MathUtils.lerp(this.bobAmt, 0, Math.min(1, dt * 6));
    }

    this.recoilP *= Math.pow(0.001, dt);
    this.recoilY *= Math.pow(0.001, dt);
    this.kick = laserFiring ? 0.06 + Math.sin(performance.now() * 0.035) * 0.018 : Math.max(0, this.kick - dt * 7);
    this.shotFovKick = Math.max(0, this.shotFovKick - dt * 10);
    this.weaponSwayX = THREE.MathUtils.lerp(this.weaponSwayX, 0, Math.min(1, dt * 9));
    this.weaponSwayY = THREE.MathUtils.lerp(this.weaponSwayY, 0, Math.min(1, dt * 9));

    const source = this.ads ? currentDef.adsPos : currentDef.hipPos;
    const targetPosition = new THREE.Vector3(source[0], source[1], source[2]);
    const switchProgress = this.switchT > 0 ? 1 - this.switchT / SWITCH_TIME : 1;
    const dipY = this.switchT > 0 ? -0.22 * (1 - switchProgress) - 0.1 : 0;
    const dipRotation = this.switchT > 0 ? -0.5 * (1 - switchProgress) : 0;
    targetPosition.z += this.kick * 0.06 * currentDef.kick;
    targetPosition.y += dipY + Math.sin(this.bobPhase * 2) * 0.008 * this.bobAmt * (this.ads ? 0.25 : 1);
    targetPosition.x += Math.cos(this.bobPhase) * 0.006 * this.bobAmt * (this.ads ? 0.25 : 1);
    targetPosition.x += this.weaponSwayX * (this.ads ? 0.35 : 1);
    targetPosition.y += this.weaponSwayY * (this.ads ? 0.35 : 1);
    targetPosition.x += reloadWeight * 0.11;
    targetPosition.y -= reloadWeight * 0.2;
    targetPosition.z += reloadWeight * 0.08;
    this.rig.position.lerp(targetPosition, Math.min(1, dt * 14));
    this.rig.rotation.x = THREE.MathUtils.lerp(this.rig.rotation.x, this.kick * 0.14 * currentDef.kick + dipRotation + reloadWeight * 0.28, Math.min(1, dt * 12));
    this.rig.rotation.y = THREE.MathUtils.lerp(this.rig.rotation.y, 0, Math.min(1, dt * 12));
    this.rig.rotation.z = THREE.MathUtils.lerp(this.rig.rotation.z, -this.weaponSwayX * 0.7 + reloadWeight * 0.2, Math.min(1, dt * 14));

    const cameraRecoil = new THREE.Quaternion().setFromEuler(new THREE.Euler(this.recoilP, this.recoilY, 0, 'XYZ'));
    this.camera.quaternion.multiply(cameraRecoil);
    const targetFov = (this.ads ? currentDef.adsFov : 62) + this.shotFovKick * 0.8;
    this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, dt * 9));
    this.camera.updateProjectionMatrix();
    if (this.models[this.index].laser) this.updateLaser(this.models[this.index].laser, dt, laserFiring, this.models[this.index].group, beamDistance);
    this.updateTransientEffects(dt);
  }

  updateViewmodel(dt, def, current, motion) {
    const vm = current.viewmodel;
    // the earlier prototype's gait was tuned for ~4 m/s walking and ~6.5 m/s sprinting;
    // our explorer walks at 7 and runs at 18. Remap so bob cadence stays human.
    const speed = Number.isFinite(motion.speed) ? motion.speed : 0;
    const gait = speed <= 7 ? speed * (4 / 7) : 4 + (speed - 7) * (2.5 / 11);
    this.camera.getWorldPosition(this._eye || (this._eye = new THREE.Vector3()));
    vm.update(dt, {
      fire: this.trigger && this.switchT <= 0,
      ads: this.ads && this.switchT <= 0,
      reload: false,
      move: motion.move || null,
      look: this.lookDelta,
      speed: gait,
      onGround: motion.grounded !== false,
      velY: Number.isFinite(motion.velY) ? motion.velY : 0,
      sprinting: !!motion.sprinting,
      crouching: false,
      eye: this._eye,
    });
    this.lookDelta.dx = 0;
    this.lookDelta.dy = 0;
    this.syncViewmodelState(current);

    // weapon switch: dip the whole rig like the other weapons
    const switchProgress = this.switchT > 0 ? 1 - this.switchT / SWITCH_TIME : 1;
    const dip = this.switchT > 0 ? 1 - switchProgress : 0;
    this.rig.position.set(0, this.switchT > 0 ? -0.22 * dip - 0.1 : 0, 0);
    this.rig.rotation.set(this.switchT > 0 ? -0.5 * dip : 0, 0, 0);

    if (this.viewCamera.fov !== PAC9_VIEW_FOV || this.viewCamera.aspect !== this.camera.aspect) {
      this.viewCamera.fov = PAC9_VIEW_FOV;
      this.viewCamera.aspect = this.camera.aspect;
      this.viewCamera.updateProjectionMatrix();
    }
    this.recoilP *= Math.pow(0.001, dt);
    this.recoilY *= Math.pow(0.001, dt);
    const cameraRecoil = new THREE.Quaternion().setFromEuler(new THREE.Euler(this.recoilP, this.recoilY, 0, 'XYZ'));
    this.camera.quaternion.multiply(cameraRecoil);
    // World zoom follows the viewmodel's own eased ADS blend so the sight and
    // the world arrive together.
    const targetFov = THREE.MathUtils.lerp(62, def.adsFov, vm.ads);
    this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, dt * 20));
    this.camera.updateProjectionMatrix();
  }

  // Rain wets the prototype viewmodel (beads + darker, glossier finish). Eased
  // so the gun dries off over a few seconds after the rain stops.
  setWetness(level, dt = 1 / 60) {
    const target = THREE.MathUtils.clamp(level || 0, 0, 1);
    this.wetness = THREE.MathUtils.lerp(this.wetness || 0, target, Math.min(1, dt * (target > (this.wetness || 0) ? 0.8 : 0.15)));
    for (const model of this.models) model.viewmodel?.setWetness(this.wetness);
  }

  addTracerSegment(def, from, to) {
    const direction = new THREE.Vector3().subVectors(to, from);
    const pathLength = THREE.MathUtils.clamp(direction.length(), 1.5, 120);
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
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const flash = this.flashes[i];
      flash.life -= dt;
      const fade = Math.max(0, flash.life / flash.max);
      flash.mesh.material.opacity = fade;
      flash.mesh.scale.setScalar(flash.baseScale * (1 + (1 - fade) * 0.45));
      if (flash.life <= 0) {
        this.scene.remove(flash.mesh);
        flash.mesh.material.dispose();
        this.flashes.splice(i, 1);
      }
    }
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const spark = this.sparks[i];
      spark.life -= dt;
      const positions = spark.points.geometry.attributes.position;
      for (let j = 0; j < spark.velocities.length; j++) {
        spark.velocities[j].y -= 3.2 * dt;
        positions.array[j * 3] += spark.velocities[j].x * dt;
        positions.array[j * 3 + 1] += spark.velocities[j].y * dt;
        positions.array[j * 3 + 2] += spark.velocities[j].z * dt;
      }
      positions.needsUpdate = true;
      spark.points.material.opacity = Math.max(0, spark.life / spark.max);
      if (spark.life <= 0) {
        this.scene.remove(spark.points);
        spark.points.geometry.dispose();
        spark.points.material.dispose();
        this.sparks.splice(i, 1);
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

  renderScopeView(renderer) {
    const model = this.models[this.index];
    const lens = model.opticGlass;
    if (!this.rig.visible || !SURFACE_WEAPONS[this.index].hasScope || !lens?.isMesh
      || lens.material?.map !== this.scopeTarget.texture) return;

    const objectivePosition = model.group.localToWorld(new THREE.Vector3(0, 0.315, -0.517));
    this.scopeCamera.position.copy(objectivePosition);
    this.scopeCamera.quaternion.copy(this.camera.getWorldQuaternion(new THREE.Quaternion()));
    this.scopeCamera.fov = 4.2;
    this.scopeCamera.aspect = 1;
    this.scopeCamera.far = this.camera.far;
    this.scopeCamera.updateProjectionMatrix();
    this.scopeCamera.updateMatrixWorld(true);

    const rigWasVisible = this.rig.visible;
    const lensWasVisible = lens.visible;
    const previousTarget = renderer.getRenderTarget();
    const previousFace = renderer.getActiveCubeFace(), previousMip = renderer.getActiveMipmapLevel();
    let failed = false;
    try {
      lens.visible = false;
      this.rig.visible = false;
      renderer.setRenderTarget(this.scopeTarget);
      renderer.clear();
      renderer.render(this.scene, this.scopeCamera);
    } catch (error) {
      failed = true;throw error;
    } finally {
      this.rig.visible = rigWasVisible;
      lens.visible = lensWasVisible;
      try { renderer.setRenderTarget(previousTarget, previousFace, previousMip); }
      catch (error) { if (!failed) throw error; }
    }
  }

  dispose() {
    this.lighting.dispose();
    for (const { group } of this.models) delete group.userData.onModelLoaded;
    window.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp, true);
    window.removeEventListener('keydown', this.onKey);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('contextmenu', this.onContextMenu);
    this.tracerGlowGeometry.dispose();
    this.tracerCoreGeometry.dispose();
    this.worldFlashGeometry.dispose();
    this.casingGeometry.dispose();
    this.longCasingGeometry.dispose();
    this.casingMaterial.dispose();
    this.scopeTarget.dispose();
    // Clear any in-flight transient effects so updateTransientEffects does
    // not keep touching GPU resources after dispose.
    for (const tracer of this.tracers) { this.scene.remove(tracer.mesh); tracer.mesh.material.dispose(); }
    for (const flash of this.flashes) { this.scene.remove(flash.mesh); flash.mesh.material.dispose(); }
    for (const spark of this.sparks) { this.scene.remove(spark.points); spark.points.geometry.dispose(); spark.points.material.dispose(); }
    this.tracers.length = 0;
    this.flashes.length = 0;
    this.sparks.length = 0;
    this.casings.length = 0;
  }
}
