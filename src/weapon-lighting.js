import * as THREE from 'three';
import { WEAPON_FOREGROUND_LAYER } from './render-layers.js';
import { WeaponSkyProbe } from './weapon-sky-probe.js';
import { skyUnder } from './vegetation/understorey-light.js';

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
    this.roof = 0;
    this.roofAt = 0;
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

  // `roof`: how closed the trees stand over the walker, 0..1. Hands under them
  // have no more of the sky than the ground and the trunks beside them.
  update(radiance, environment = {}, active = false, worldUp = null, { deferEnvironment = false, keepProbeWarm = false, roof = 0 } = {}) {
    this.root.visible = active;
    const now = performance.now();
    this.roof += (roof - this.roof) * (1 - Math.exp(-Math.min(0.25, (now - this.roofAt) / 1000) * 2));
    this.roofAt = now;
    const under = skyUnder(this.roof);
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
      if (this.roof > 0.001) {
        for (const c of [this.hemi.color, this.hemi.groundColor, this.ambient.color]) c.setRGB(c.r * under[0], c.g * under[1], c.b * under[2]);
        const sky = this.hemi.skyMoments;
        if (sky) this.hemi.skyMoments = { ...sky, horizon: sky.horizon.clone().multiplyScalar(under[1]), solar: sky.solar.clone().multiplyScalar(under[1]) };
      }

      // Primary directional key: atmospherically transmitted sun OR moonlight at night.
      // What comes through a closed crown comes through gaps narrower than the
      // sun looks, so a fleck of it on the hands is a good part dimmer than the
      // open sun; the eye is opened wide in there, and that much more was a glare.
      // The lower the sun, the longer its way through the stand.
      const primary = this.suns[0];
      const sunUp = Math.max(0.12, worldUp ? lf.keyDirectionWorld.dot(worldUp) : 1);
      const stopped = 1 - (1 - Math.min(0.999, this.roof)) ** (1 / sunUp);
      primary.intensity = directOn ? lf.keyIntensity * (lf.keyIsMoon ? 1 : 1 - 0.95 * stopped) : 0;
      primary.color.copy(lf.keyColor);
      primary.position.copy(this.origin).addScaledVector(lf.keyDirectionWorld, 80);
      primary.target.position.copy(this.origin);

      // Secondary star (binary systems only, during day)
      const secondary = this.suns[1];
      const secSrc = radiance?.sources?.[1];
      // As on the ground: one close by the first is told of in the first's light, and has its
      // shadows; alone it has none, and shone through the hills on the hands at dusk.
      let own = 1;
      if (secSrc?.direction && worldUp) {
        const { smoothstep } = THREE.MathUtils;
        own = smoothstep(secSrc.direction.dot(worldUp), -0.02, 0.14)
          * (1 - smoothstep(secSrc.direction.dot(lf.keyDirectionWorld), 0.64, 0.87) * smoothstep(lf.keyDirectionWorld.dot(worldUp), -0.06, 0.02));
      }
      secondary.intensity = directOn && secSrc && !lf.keyIsMoon
        ? Math.max(0, secSrc.irradiance ?? 0) * lf.radianceScale * 0.72 * own : 0;
      if (secSrc?.color) secondary.color.copy(secSrc.color);
      secondary.position.copy(this.origin);
      if (secSrc?.direction) secondary.position.addScaledVector(secSrc.direction, 80);
      secondary.target.position.copy(this.origin);

      const reflectionScale = !reflOn ? 0
        : THREE.MathUtils.clamp((radiance?.environmentIntensity ?? 0.65) * (1.28 + daylight * 0.35 + night * 0.25), 0.35, 1.85);
      // The prefiltered probe holds the diffuse sky and ground that the hemisphere
      // gives too, and up to eight times as much of it: in air both the hands and
      // whatever stands out there take only a share.
      const air = THREE.MathUtils.clamp((lf.atmosphere ?? 0) * 1.6, 0, 1);
      const skyShare = THREE.MathUtils.lerp(1, 0.105 + night * 0.22, air);
      this.reflectionScale = reflectionScale * skyShare;
      for (const material of this.materials) {
        material.envMapIntensity = material.userData.weaponEnvironmentIntensity * this.reflectionScale * under[1];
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
