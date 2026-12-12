import * as THREE from 'three';
import { WEAPON_FOREGROUND_LAYER } from './render-layers.js';
import { WeaponSkyProbe } from './weapon-sky-probe.js';

// Outdoor first-person equipment shares the unified LightingFrame (atmospherically
// transmitted sun, moonlight at night, true sky/ground hemisphere, and the live
// outdoor PMREM probe) on WEAPON_FOREGROUND_LAYER so it matches terrain and ship
// without leaking unshadowed light into the ship cabin.
export class WeaponLighting {
  constructor(scene, camera, cascadeShadows = false, worldFill = null) {
    this.scene = scene;
    this.camera = camera;
    this.worldFill = worldFill;
    this.materials = new Set();
    this.origin = new THREE.Vector3();
    this.up = new THREE.Vector3(0, 1, 0);
    this.skyProbe = new WeaponSkyProbe();
    this.environmentFrame = null;
    this.root = new THREE.Group();
    this.root.name = 'weapon-lighting';
    this.root.visible = false;
    this.ambient = new THREE.AmbientLight(0xc4d9ef, 0);
    this.hemi = new THREE.HemisphereLight(0x88b4ef, 0x2a2e22, 0);
    this.suns = [new THREE.DirectionalLight(0xffffff, 0), new THREE.DirectionalLight(0xffffff, 0)];
    this.cascadeShadows = cascadeShadows;
    if (cascadeShadows) {
      const shadow = this.suns[0].shadow;
      shadow.useWorldCascades = true;
      Object.assign(shadow.camera, { left: -1.15, right: 1.15, bottom: -1.15, top: 1.15, near: 77, far: 83 });
    }
    for (const light of [this.ambient, this.hemi, ...this.suns]) {
      light.layers.set(WEAPON_FOREGROUND_LAYER);
      this.root.add(light);
    }
    for (const light of this.suns) this.root.add(light.target);
    scene.add(this.root);
  }

  register(root) {
    root.traverse((object) => {
      object.layers.set(WEAPON_FOREGROUND_LAYER);
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) {
        if (this.cascadeShadows && object.isMesh && material?.isMeshStandardMaterial
          && !material.transparent && material.depthWrite) object.castShadow = object.receiveShadow = true;
        if (!material?.isMeshStandardMaterial || this.materials.has(material)) continue;
        // Preserve authored metal/roughness and imported maps. Opt in to the
        // explicit environment lifecycle instead of relying on scene.environment.
        material.userData.sharedPbrEnvironment = true;
        material.userData.weaponEnvironmentIntensity ??= material.envMapIntensity ?? 1;
        this.materials.add(material);
      }
    });
  }

  update(radiance, environment = {}, active = false, worldUp = null, { deferEnvironment = false, keepProbeWarm = false } = {}) {
    this.root.visible = active;
    const lf = radiance?.lightingFrame || null;
    const day = THREE.MathUtils.clamp(lf?.day ?? environment.day ?? 1, 0, 1);
    const night = THREE.MathUtils.clamp(lf?.night ?? (1 - day), 0, 1);
    const daylight = day;
    const horizon = Number.isFinite(environment.solarElevation)
      ? THREE.MathUtils.smoothstep(environment.solarElevation, -0.2, 0.24) : daylight;
    this.camera.getWorldPosition(this.origin);
    this.up.copy(worldUp || lf?.worldUp || this.camera.up).normalize();

    const directOn = radiance?.components?.direct !== false;
    const indirectOn = radiance?.components?.indirect !== false;
    const reflOn = radiance?.components?.reflections !== false;

    if (lf) {
      // HemisphereLight uses its world position as a direction. A camera
      // translation must never tilt the dome relative to the terrain.
      this.hemi.position.copy(this.up);
      if (indirectOn && this.worldFill) {
        const { hemi, ambient } = this.worldFill;
        this.hemi.color.copy(hemi.color);
        this.hemi.groundColor.copy(hemi.groundColor);
        this.hemi.intensity = hemi.intensity;
        this.hemi.skyMoments = hemi.skyMoments;
        this.ambient.color.copy(ambient.color);
        this.ambient.intensity = ambient.intensity;
      } else if (indirectOn) {
        this.hemi.color.copy(lf.shadowTint);
        this.hemi.groundColor.copy(lf.groundBounce);
        this.hemi.intensity = 0.72;
        this.ambient.intensity = 0;
      } else {
        this.hemi.intensity = 0;
        this.ambient.intensity = 0;
      }

      // Primary directional key: atmospherically transmitted sun OR moonlight at night
      const primary = this.suns[0];
      primary.intensity = directOn ? lf.keyIntensity : 0;
      primary.color.copy(lf.keyColor);
      primary.position.copy(this.origin).addScaledVector(lf.keyDirectionWorld, 80);
      primary.target.position.copy(this.origin);

      // Secondary star (binary systems only, during day)
      const secondary = this.suns[1];
      const secSrc = radiance?.sources?.[1];
      secondary.intensity = directOn && secSrc && !lf.keyIsMoon
        ? Math.max(0, secSrc.irradiance ?? 0) * lf.radianceScale * 0.72 : 0;
      if (secSrc?.color) secondary.color.copy(secSrc.color);
      secondary.position.copy(this.origin);
      if (secSrc?.direction) secondary.position.addScaledVector(secSrc.direction, 80);
      secondary.target.position.copy(this.origin);

      // Other world props consume reflectionScale directly. Only the close
      // foreground gets the reduced sky share: its prefiltered probe already
      // contains diffuse sky and ground, also supplied by the hemisphere.
      const reflectionScale = !reflOn ? 0
        : THREE.MathUtils.clamp((radiance?.environmentIntensity ?? 0.65) * (1.28 + daylight * 0.35 + night * 0.25), 0.35, 1.85);
      this.reflectionScale = reflectionScale;
      const air = THREE.MathUtils.clamp((lf.atmosphere ?? 0) * 1.6, 0, 1);
      const skyShare = THREE.MathUtils.lerp(1, 0.105 + night * 0.22, air);
      for (const material of this.materials) {
        material.envMapIntensity = material.userData.weaponEnvironmentIntensity * reflectionScale * skyShare;
      }
    } else {
      // Standalone/unit-test path without LightingFrame
      this.hemi.intensity = 0;
      this.ambient.intensity = indirectOn ? 0.012 + daylight * 0.18 : 0;
      for (let i = 0; i < this.suns.length; i++) {
        const light = this.suns[i];
        const source = radiance?.sources?.[i];
        light.intensity = source && directOn
          ? Math.max(0, source.irradiance ?? 0)
            * (radiance.directScale ?? 1) * horizon * 1.6 : 0;
        if (source?.color) light.color.copy(source.color);
        light.position.copy(this.origin);
        if (source?.direction) light.position.addScaledVector(source.direction, 80);
        light.target.position.copy(this.origin);
      }
      const reflectionScale = !reflOn ? 0
        : (radiance?.environmentIntensity ?? 0) * (0.08 + daylight * 0.92);
      this.reflectionScale = reflectionScale;
      for (const material of this.materials) {
        material.envMapIntensity = material.userData.weaponEnvironmentIntensity * reflectionScale;
      }
    }

    // Simulation keeps lights and the latest environment current on every RAF.
    // PMREM generation belongs to the admitted GPU submission, not this clock.
    this.environmentFrame = { radiance, environment, daylight, keepProbeWarm, lf };
    if (!deferEnvironment) this.prepareEnvironment();
  }

  prepareEnvironment() {
    if (!this.environmentFrame) return;
    const { radiance, environment, daylight, keepProbeWarm, lf } = this.environmentFrame;
    // Prefer the shared outdoor PMREM already built by SceneRadianceState when available
    let texture = null;
    if (lf && radiance?.outdoorEnvironment) {
      texture = radiance.outdoorEnvironment;
    } else {
      const outdoor = (this.root.visible || keepProbeWarm)
        && (environment.atmosphere ?? 0) > 0.02
        && (Boolean(lf) || daylight > 0.02);
      const outdoorTexture = outdoor
        ? this.skyProbe.update(radiance?.renderer, environment, this.up, lf) : null;
      texture = outdoorTexture || radiance?.spaceEnvironment || null;
    }
    this.environmentTexture = texture;
    for (const material of this.materials) {
      if (material.envMap !== texture) {
        material.envMap = texture;
        material.needsUpdate = true;
      }
    }
  }

  dispose() {
    this.skyProbe.dispose();
    this.scene.remove(this.root);
    this.materials.clear();
    this.environmentFrame = null;
  }
}
