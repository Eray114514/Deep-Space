import { makeGiantDeck, updateGiantLighting } from './giant-deck.js';
import { GIANT_ATMOSPHERE_RATIO, surfaceGravity } from './universe-scale.js';
import { giantRingLight } from './giant-light.js';
import { sampleGiantBank } from './giant-bank.js';
import { GiantEnvironment } from './giant-environment.js';
import { releaseGiantVolume, updateGiantVolume } from './giant-volume.js';
import * as THREE from 'three';
import { resolveAtmosphereModel } from './atmosphere-chemistry.js';
import { makeAtmosphereMaterialWebGL } from './atmosphere-webgl.js';
import { buildPlanetaryRing, bindRingShadow } from './rings.js';

// Immutable unit spheres use the same vertex and index buffers on both
// backends. Radius belongs to the mesh, never to the shared geometry.
let shell;
function giantShell(radius, material) {
  shell ??= new THREE.SphereGeometry(1, 192, 128);
  const mesh = new THREE.Mesh(shell, material);
  mesh.scale.setScalar(radius);
  return mesh;
}
const _camLocal = new THREE.Vector3();

export class GasGiant {
  constructor({
    seed, name, catalogName, posUniv, type, radius,
    atmosphere = null, equilibriumK = null, ringSystem = null, fadeIn = false,
  }) {
    this.seed = seed; this.name = name; this.catalogName = catalogName;
    this.type = type; this.isGasGiant = true; this.isMoon = false; this.landable = false;
    this.environment = new GiantEnvironment(seed, type, radius, equilibriumK);
    this.air = {};
    this.atmosphere = atmosphere;
    this.equilibriumK = Number.isFinite(equilibriumK) ? equilibriumK : null;
    this.ringSystem = ringSystem;
    this.posUniv = posUniv.clone(); this.R = radius;
    this.atmoHeight = radius * GIANT_ATMOSPHERE_RATIO;
    this.atmoDensity = type === 'iceGiant' ? 0.92 : 1.05;
    this.gravity = 9.81 * surfaceGravity(radius, false, type);
    this.hasLiquid = false; this.liquid = null; this.seaLevel = -1e9; this.seaRadius = 0;
    this.appear = fadeIn ? 0 : 1;

    const atmoModel = resolveAtmosphereModel(this);
    this.atmoModel = atmoModel;
    this.skyColor = new THREE.Color(atmoModel.appearance.skyHex);
    this.skyColorLin = this.skyColor.clone();   // Color(hex) already decoded to linear
    this.atmoColor = new THREE.Color(atmoModel.appearance.atmoHex);
    this.pal = { land: [{ c: this.skyColor.clone().multiplyScalar(0.35) }, { c: this.skyColor.clone() }, { c: this.skyColor.clone().multiplyScalar(0.55) }] };
    this.group = new THREE.Group(); this.group.name = `gas-giant:${name}`;
    this.sunDirLocal = new THREE.Vector3(0, 1, 0); this.sunDirWorld = new THREE.Vector3(0, 1, 0);
    this.terrainMaterial = makeGiantDeck(this, fadeIn);
    this.mesh = giantShell(radius, this.terrainMaterial);
    this.mesh.receiveShadow = true; this.group.add(this.mesh);

    const opticalR = atmoModel.profile.topRadiusMeters;
    this.hazeTopR = opticalR;
    this.hazeMaterial = makeAtmosphereMaterialWebGL(this.atmoColor, this.atmoDensity, radius, opticalR, atmoModel);
    this.hazeMaterial.fog = false;
    const haze = this.hazeMaterial.uniforms;
    haze.uShellScale.value = opticalR;
    // The deck already scatters through the unresolved weather below
    // the tropopause. Only the tenuous, Rayleigh-dominated cap belongs
    // on the outer shell. Integrating a second dense column here made
    // a white outline that disappeared on entering the volume.
    haze.uDensityScale.value *= .05;
    haze.uRayleighScaleHeight.value *= 1.55;
    haze.uMieScaleHeight.value *= .63;
    this.haze = giantShell(opticalR, this.hazeMaterial);
    this.haze.renderOrder = 1;
    this.haze.frustumCulled = false;
    this.group.add(this.haze);

    this.ring = buildPlanetaryRing(this, {
      planetTint: this.skyColor,
      atmoColor: this.atmoColor,
      hasAtmosphere: true,
    });
    if (this.ring) {
      this.ringMesh = this.ring.mesh;
      this.ringSpec = this.ring.spec;
      this.ringNormalLocal = this.ring.normalLocal;
      this.group.add(this.ring.mesh);
      this.group.add(this.ring.debris.mesh);
      bindRingShadow(this.terrainMaterial.uniforms, this);
    }

    this.frameOrientation = new THREE.Quaternion(); this._invFrame = new THREE.Quaternion();
    this.lod = { countChunks: () => 0 };
    if (this.appear < 1) this.applyAppear();
  }
  get typeLabel() { return this.type === 'iceGiant' ? '冰巨星' : '气态巨星'; }
  setFrame(orientation) {
    this.frameOrientation.copy(orientation);
    this._invFrame.copy(orientation).invert();
    this.group.quaternion.copy(orientation);
    this.sunDirLocal.copy(this.sunDirWorld).applyQuaternion(this._invFrame);
    if (this.stellarLightField?.sources) {
      for (const source of this.stellarLightField.sources) {
        source.localDirection.copy(source.worldDirection).applyQuaternion(this._invFrame);
      }
      this.syncLocalLights();
    } else {
      const u = this.hazeMaterial.uniforms;
      u.sunDir.value.copy(this.sunDirLocal);
      u.uStellarDirections0.value.copy(this.sunDirLocal);
      this.ring?.setStellarLights(null, this.sunDirLocal);
    }
  }
  setSunDir(worldDir) {
    this.sunDirWorld.copy(worldDir);
    this.sunDirLocal.copy(worldDir).applyQuaternion(this._invFrame);
    const u = this.hazeMaterial.uniforms;
    u.sunDir.value.copy(this.sunDirLocal);
    u.uStellarDirections0.value.copy(this.sunDirLocal);
    this.ring?.setStellarLights(null, this.sunDirLocal);
  }
  setStellarLights(field) {
    if (!field?.sources?.length) return this.setSunDir(this.sunDirWorld);
    const ordered = [...field.sources];
    const dominant = Math.max(0, Math.min(ordered.length - 1, field.dominantIndex ?? 0));
    if (dominant !== 0) [ordered[0], ordered[dominant]] = [ordered[dominant], ordered[0]];
    this.stellarLightField = {
      ...field,
      sources: ordered.map((source) => ({
        ...source,
        worldDirection: new THREE.Vector3().fromArray(source.direction).normalize(),
        localDirection: new THREE.Vector3().fromArray(source.direction)
          .applyQuaternion(this._invFrame).normalize(),
        colorValue: new THREE.Color().fromArray(source.color || [1, 1, 1]),
      })),
      dominantIndex: 0,
    };
    this.syncLocalLights();
  }
  syncLocalLights() {
    const primary = this.stellarLightField.sources[0];
    const secondary = this.stellarLightField.sources[1] || null;
    this.sunDirWorld.copy(primary.worldDirection);
    this.sunDirLocal.copy(primary.localDirection);
    const u = this.hazeMaterial.uniforms;
    u.uRadianceScale.value = this.stellarLightField.radianceScale ?? 3.2;
    u.sunDir.value.copy(primary.localDirection);
    u.uStellarDirections0.value.copy(primary.localDirection);
    u.uStellarRadiance0.value.copy(primary.colorValue);
    u.uStarIrradiance0.value = primary.irradianceFraction ?? 1;
    if (secondary) {
      u.uStellarDirections1.value.copy(secondary.localDirection);
      u.uStellarRadiance1.value.copy(secondary.colorValue);
      u.uStarIrradiance1.value = secondary.irradianceFraction ?? 0;
    } else {
      u.uStarIrradiance1.value = 0;
    }
    this.ring?.setStellarLights(this.stellarLightField, this.sunDirLocal);
  }
  setEclipseOccluder(occluder = null) {
    const u = this.hazeMaterial.uniforms;
    const block = this.terrainMaterial.uniforms.uOcculter.value;
    if (occluder) {
      const c = occluder.centerLocal;
      block.set(c.x / this.R, c.y / this.R, c.z / this.R, occluder.radius / this.R);
    } else block.w = 0;
    if (!occluder) { u.uEclipseEnabled.value = 0; return; }
    u.uEclipseCenter.value.copy(occluder.centerLocal);
    u.uEclipseRadius.value = Math.max(1, occluder.radius || 1);
    u.uEclipseStarAngle.value = Math.max(0, occluder.starAngularRadius || 0);
    u.uEclipseEnabled.value = 1;
  }
  worldOffsetToLocal(v, out = new THREE.Vector3()) { return out.copy(v).applyQuaternion(this._invFrame); }
  localOffsetToWorld(v, out = new THREE.Vector3()) { return out.copy(v).applyQuaternion(this.frameOrientation); }
  localPositionToWorld(v, out = new THREE.Vector3()) { return out.copy(v).applyQuaternion(this.frameOrientation).add(this.posUniv); }
  worldPositionToLocal(v, out = new THREE.Vector3()) { return out.copy(v).sub(this.posUniv).applyQuaternion(this._invFrame); }
  altitudeAt(worldOffset) { return worldOffset.length() - this.R; }
  setWeatherTime(hours) {
    this.environment.setTime(hours);
    this.terrainMaterial.uniforms.uPhase.value = this.environment.phase;
  }
  cloudTransit(worldOffset) {
    this.environment.sample(this.worldOffsetToLocal(worldOffset, _camLocal), null, this.air);
    if (this.cloudField) {
      sampleGiantBank(this.environment, this.air, _camLocal, this.cloudField,
        this.sunDirLocal, this.stellarLightField?.sources[1]);
    }
    if (this.air.sunlight > 0 && this.air.height < .06 * this.R) this.air.sunlight *= giantRingLight(this, _camLocal);
    return this.air.immersion;
  }
  /** The clouds of giant-atlas.js, once they are worked out: { map, wind }. Null gives them up. */
  setAtlas(atlas, atOnce = true) {
    this.atlas?.map.texture.destroy(); this.atlas?.wind.texture.destroy();
    this.atlas = atlas;
    const u = this.terrainMaterial.uniforms;
    u.uMap.value = atlas?.map ?? null; u.uGale.value = atlas?.wind ?? null; u.uKnown.value = !atlas ? 0 : atOnce ? 1 : .001;
  }
  applyAppear() {
    this.terrainMaterial.uniforms.uAppear.value = this.appear;
    this.hazeMaterial.uniforms.density.value = this.appear;
    this.ring?.setOpacity(this.appear);
  }
  update(camWorld, dt, focused, animDt = dt) {
    // Only the active body receives the current eclipse candidate.
    if (!focused && this.terrainMaterial.uniforms.uOcculter.value.w) this.setEclipseOccluder();
    // The ephemeris already rotates the group in its body frame.
    if (camWorld) {
      this.worldOffsetToLocal(camWorld, _camLocal);
      this.hazeMaterial.uniforms.uCameraLocal.value.copy(_camLocal);
      const wantedSide = _camLocal.length() < this.hazeTopR * 1.04 ? THREE.BackSide : THREE.FrontSide;
      if (this.hazeMaterial.side !== wantedSide) this.hazeMaterial.side = wantedSide;
      this.ring?.update(_camLocal, animDt);
    } else {
      this.ring?.update(null, animDt);
    }
    const known = this.terrainMaterial.uniforms.uKnown;
    if (known.value > 0 && known.value < 1) known.value = Math.min(1, known.value + dt / 1.6);
    if (this.appear < 1) { this.appear = Math.min(1, this.appear + dt / 1.2); this.applyAppear(); }
    if (focused || this.environment.interior.age < 1.25) {
      this.environment.interior.advance(animDt, focused && camWorld ? _camLocal : null, this.dimLightning);
    }
    updateGiantLighting(this);
    updateGiantVolume(this, camWorld ? _camLocal : null);
  }
  dispose() {
    this.disposed = true;
    for (const name of ['uBands', 'uPalette']) this.terrainMaterial.uniforms[name].value.dispose();
    this.setAtlas(null);
    this.terrainMaterial.dispose();
    this.hazeMaterial.dispose();
    releaseGiantVolume(this);
    if (this.ring) { this.ring.dispose(); this.ring = null; this.ringMesh = null; }
  }
}
