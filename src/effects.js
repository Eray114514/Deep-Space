import { weatherFilm } from './weather/precipitation.js';
// Warp-flight visuals. The old world-space LineSegments and a separate DOM
// pulse overlay never formed one image: lines crossed depth layers while the
// screen tint sat above the ship. This shader is inserted before the foreground
// ship pass, so warp and local pulse share one coherent camera-space tunnel.

import * as THREE from 'three';
import { SHIP_INTERIOR_LAYER, SKY_BACKDROP_LAYER } from './render-layers.js';
import { webgpuPort } from './webgpu/registry.js';

import { createFlightFlow } from './halcyon/ship/flight-flow.js';
import { createSpaceMotes } from './space-motes.js';
import { createVoyageWake } from './voyage-wake.js';
import { hullSampler } from './voyage-shell.js';
import { createEntryPlasma, prepareEntryField, entrySparks } from './entry-plasma.js';
import { assembleShip } from './halcyon/ship/model.js';
import { installCabinFitout } from './halcyon/ship/cabin-props.js';
import { shipAmbient, shipEngine } from './halcyon/ship/surfaces.js';
import { applyInteriorIrradiance, bakeInteriorIrradiance } from './halcyon/gfx/interior-irradiance.js';
import { applyProbeParallax, probeFrame } from './halcyon/gfx/probe-parallax.js';
import { HALCYON, VACUUM_SWEEP_DEG } from './halcyon/ship/ships/halcyon.js';
import { setMaterialEnvironmentIntensity } from './pbr-materials.js';
import { CHASE_MOUNT_Y, CHASE_MOUNT_Z } from './ship-view.js';
import { ShipWeight } from './ship-weight.js';
import { SEAT_SLIDE, seatSlideAt, seatTurnAt } from './seat-move.js';
import { t } from './i18n/index.js';

const Y = new THREE.Vector3(0, 1, 0);
const X = new THREE.Vector3(1, 0, 0);
const SKY_SUNSET_TINT = new THREE.Color(1.35, 0.22, 0.035);
// Orbital planetshine on the hull's paint: gain over the frame's planetShine
// term, and the ceiling a snowball world's glare levels off at.
const PLANET_FILL_GAIN = 36;
const PLANET_FILL_CAP = 3.3;
const COCKPIT_FILL = 2.9;
// How far the lowered ramp's baked light rises under a full daytime sky.
const RAMP_DAYLIGHT = 7;
// How far the stepped edge of the starboard pressure-door leaf reaches past the middle (tools/blender/halcyon/doors.py).
const DOOR_TONGUE = 0.115;
const _fallbackSunColor = new THREE.Color(1.0, 0.93, 0.84);

// The hero ship is authored in Blender (tools/blender/build_halcyon.py) and
// shipped as assets/halcyon/halcyon.glb. main.js awaits loadShipModel() under
// the loading veil and hands the parsed glTF to the Ship constructor, so
// construction itself stays synchronous.

// One authored size contract drives landing clearance and fallback walk collision.
// Values follow the Isobath HALCYON VII hull (tools/blender/halcyon/isobath.py):
// Metres, +Y up, cabin floor at zero. The deployed shoes reach y = -2.26.
export const SHIP_LANDING_PROFILE = Object.freeze({
  scale: 1,
  bounds: Object.freeze({
    minY: -2.26, maxY: 4.25, halfX: 18.2, halfZ: 20.8,
  }),
  groundClearance: 0.55,
  footprint: [[0,-20.75],[-3.9,-14.0],[3.9,-14.0],[-5.9,-9.0],[5.9,-9.0],[-9.5,0],[9.5,0],[-10.35,5.0],[10.35,5.0],[-8.9,14.5],[8.9,14.5],[0,19.6]],
  colliders: [
    // Pointed nose & forward sensor keel (z = -20.5 .. -13.0)
    { center: [0, 0.35, -16.75], half: [2.20, 2.00, 3.75] },
    // Forward hull & cockpit flanks (z = -13.0 .. -3.5)
    { center: [0, 1.30, -8.25], half: [5.60, 2.85, 4.75] },
    // Main mid-fuselage & cabin body (z = -3.5 .. 15.15)
    { center: [0, 1.05, 5.82], half: [9.00, 2.65, 9.33] },
    // Aft dorsal brow above the cargo ramp portal (z = 15.15 .. 18.5)
    { center: [0, 2.80, 16.82], half: [2.70, 0.45, 1.68] },
    // Port & starboard aft nacelle pods and swept wings
    ...[-1, 1].flatMap((s) => [
      { center: [s * 5.85, 1.25, 16.65], half: [2.75, 2.30, 1.85] },
      { center: [s * 12.60, 0.50, 4.30], half: [5.50, 0.45, 6.40] },
    ]),
  ],
});

// Fast initial descent with a long, readable touchdown settle.
export function landingDescentProgress(t) {
  const k = THREE.MathUtils.clamp(t, 0, 1);
  return 1 - Math.pow(1 - k, 2.35);
}

// ============================================================================
// Sky dome: a camera-centred gradient hemisphere — horizon glow, zenith
// depth, a sun halo — blended in by atmosphere density and daylight.
// Painted first with no depth test, so it sits behind the world but over
// the stars (which fade out via their own dimming).
// ============================================================================

export class SkyDome {
  constructor(scene) {
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uUp: { value: new THREE.Vector3(0, 1, 0) },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uHorizon: { value: new THREE.Color(0x88bbff) },
        uZenith: { value: new THREE.Color(0x224488) },
        uSunTint: { value: new THREE.Color(1.0, 0.92, 0.78) },
        uSecondarySunDir: { value: new THREE.Vector3(0, -1, 0) },
        uSecondarySunTint: { value: new THREE.Color(1.0, 0.92, 0.78) },
        uSecondarySunEnergy: { value: 0 },
        uAlpha: { value: 0 },
        uHorizonOnly: { value: 0 },
        uSunset: { value: 0 },
      },
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      fog: false,
    });
    webgpuPort('sky-dome')?.(this.mat);
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(4e5, 48, 32), this.mat);
    this.mesh.renderOrder = -7;
    this.mesh.layers.set(SKY_BACKDROP_LAYER);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  update(up, sunDir, horizon, zenith, alpha, sunset = 0, horizonOnly = 0,
    stellarField = null) {
    const u = this.mat.uniforms;
    u.uUp.value.copy(up);
    u.uSunDir.value.copy(sunDir);
    u.uHorizon.value.copy(horizon);
    u.uZenith.value.copy(zenith);
    u.uAlpha.value = alpha;
    u.uHorizonOnly.value = horizonOnly;
    u.uSunset.value = sunset;
    const primary = stellarField?.sources?.[0];
    const secondary = stellarField?.sources?.[1];
    if (primary?.colorValue) {
      u.uSunTint.value.copy(primary.colorValue).lerp(SKY_SUNSET_TINT, sunset * 0.82);
    }
    else u.uSunTint.value.setRGB(1.0, 0.92 - sunset * 0.6, 0.78 - sunset * 0.68);
    if (secondary) {
      u.uSecondarySunDir.value.copy(secondary.worldDirection || sunDir);
      if (secondary.colorValue) u.uSecondarySunTint.value.copy(secondary.colorValue);
      u.uSecondarySunEnergy.value = secondary.irradianceFraction || 0;
    } else {
      u.uSecondarySunEnergy.value = 0;
    }
    this.mesh.visible = alpha > 0.01;
  }
}

/** Thin air does not hang her on her jets. */
const smoothAir = air => THREE.MathUtils.smoothstep(air, .05, .6);

// ============================================================================
// The ship: the HALCYON VII corvette flies just ahead of the camera whenever
// you're in flight — banks into turns, engines burn with thrust, fades out
// when you step onto a planet. We are no longer a disembodied camera.
// ============================================================================

const _sq = new THREE.Quaternion();
const _sv = new THREE.Vector3();
const _sf = new THREE.Vector3();
const _su = new THREE.Vector3();
const _sr = new THREE.Vector3();

export const SHIP_FOREGROUND_LAYER = 3;
export { SHIP_INTERIOR_LAYER } from './render-layers.js';

export class Ship {
  constructor(scene, { anisotropy = 1, renderer = null, radiance = null, model = null, probes = null, yieldTask = null } = {}) {
    this.probes = probes;
    const g = new THREE.Group();
    g.layers.set(SHIP_FOREGROUND_LAYER);
    this.group = g;
    this.foregroundOnly = true;
    this.flightFormationBlend = 1;
    this.formationTime = 0.48;      // seconds it takes to come in; longer out of a hangar
    scene.add(g);

    this.smQuat = new THREE.Quaternion();
    this.roll = 0;
    this.lookYaw = 0;
    this.lookPitch = 0;
    this.anisotropy = anisotropy;
    this.heroLoaded = false;
    this.heroLoadSettled = false;
    this.heroLoadFailed = false;

    // The flown vessel. HALCYON VII — long range exploration corvette.
    this.def = HALCYON;
    this.rampT = 0;
    this.rampTarget = 0;
    this.enginePower = 0.1;
    this.t = 0;

    this.mountShip(scene, renderer, radiance, model, yieldTask);

    // when you land, the ship sets down on a pad beside you and waits
    this.parkedPosUniv = null;
    this.parkedQuat = new THREE.Quaternion();
    this.parkAmt = 0;
    this.landingPose = null;
    this.hoverMode = null; // null | 'high' | 'extract'
    this.afloat = false;   // parked on open water: gear stays stowed (ship-float.js)
    this.orbitalStandby = false;
    this.gearOffsets = [0, 0, 0];
    this.suppressHoverSway = false;
    // Hero start cinematic: a camera-relative offset that fades to zero as the
    // pull-back runs, so the ship slides into formation from off-screen.
    this.introOffset = new THREE.Vector3();
  }

  /** The plain hull with its wings swept, as the voyage drive's skin knows it. */
  voyageHull() {
    const { group, farHull, wings } = this.ext, parts = [], inverse = new THREE.Matrix4();
    for (const wing of wings) wing.rotation.y = (wing.name.endsWith('port') ? 1 : -1) * THREE.MathUtils.degToRad(VACUUM_SWEEP_DEG);
    group.updateWorldMatrix(true, true);
    inverse.copy(group.matrixWorld).invert();
    for (const root of [farHull, ...wings]) root.traverse((object) => {
      if (object.isMesh && !object.material.transparent) parts.push({ geometry: object.geometry, matrix: inverse.clone().multiply(object.matrixWorld) });
    });
    return parts;
  }

  /**
   * Build the hull, dress it with the baked-PBR material library, bake the
   * cavity shadow attribute over the finished assembly, and stand up the
   * ship-scoped lighting rig.
   *
   * Everything (materials included) lives on the foreground layer so the
   * main scene pass never pays for it and the ship's lights never leak onto
   * planets or terrain.
   */
  mountShip(scene, renderer, radiance = null, model = null, yieldTask = null) {
    if (!model) throw new Error('Ship needs the loaded HALCYON model (loadShipModel)');
    this.separateInterior = Boolean(radiance?.enabled);
    const built = assembleShip(model, this.def, this.probes);
    this.mats = built.mats;
    this.ext = built.ext;
    this.int = built.int;
    this.bakedLight = built.bakedLight;
    // nozzle positions come from the model (engine-N empties), not the def
    this.def.engines = this.ext.engines;

    this.wake = createVoyageWake(this.voyageHull());
    this.ext.group.add(this.wake.mesh);
    const field = this.wake.shell.uniforms.uHull.value, hull = hullSampler(field);
    if (yieldTask) {
      this.entryReady = yieldTask().then(() => prepareEntryField(hull, yieldTask)).then(textures => {
        this.plasma = createEntryPlasma(field, hull, textures);
      });
    } else this.plasma = createEntryPlasma(field, hull);
    this.flow = createFlightFlow(entrySparks(hull, 260));
    this.ext.group.add(this.flow.mesh);
    this.motes = createSpaceMotes();
    this.ext.group.add(this.motes.mesh);
    this.group.add(this.ext.group);
    this.group.add(this.int.group);
    /* night watch lighting: dim red fill that takes over when the cabin
       lights are switched down (see toggleCabinLights) */
    for (const [x, y, z, intensity] of [[0, 1.85, -7.4, 1.6], [0, 2.0, -3.0, 2.4], [0, 2.3, 2.6, 3.2]]) {
      const light = new THREE.PointLight(0xff2a12, intensity, 6.5, 2);
      light.position.set(x, y, z);
      light.userData.night = true;
      this.int.group.add(light);
    }
    this.cabinNight = false;
    this.cabinLightT = 1;
    this.animT = 0;
    this.interiorLights = [];
    this.int.group.traverse((object) => {
      if (!object.isLight) return;
      object.userData.radianceBaseIntensity = object.intensity;
      this.interiorLights.push(object);
    });

    this.zoneMaterials = new Set();
    this.exteriorMaterials = new Set();
    this.cabinMaterials = new Set();
    this.cockpitMaterials = new Set();
    this.rampMaterials = new Set();
    if (radiance?.enabled) {
      // the cabin's light is baked in Blender; the runtime estimate is only
      // the fallback for a model exported without it
      if (!this.bakedLight) bakeInteriorIrradiance(this.int.group);
      this.configureMaterialZones(radiance);
    } else {
      this.ext.group.traverse((object) => {
        const list = Array.isArray(object.material) ? object.material
          : object.material ? [object.material] : [];
        for (const material of list) if (material.envMapIntensity !== undefined) {
          this.exteriorMaterials.add(material);
        }
      });
    }

    this.group.traverse((object) => {
      object.layers.set(SHIP_FOREGROUND_LAYER);
    });
    for (const { pool } of this.ext.approachLamps || []) pool.layers.enable(0);
    this.int.group.traverse((object) => object.layers.set(
      this.separateInterior ? SHIP_INTERIOR_LAYER : SHIP_FOREGROUND_LAYER));

    // The interior spotlight rigs are rigid relative to the hull they light,
    // so their shadow maps are frame-invariant: render once and freeze.
    // This removes two 1024² shadow passes from every frame at zero visual
    // cost (see the perf note in the halcyon port plan).
    this.group.traverse((object) => {
      if (object.isSpotLight && object.castShadow) {
        object.shadow.autoUpdate = false;
        object.shadow.needsUpdate = true;
      }
    });

    this.buildShipLights(scene);
    this.buildHardpoints();

    // The cabin's fitted props (chair, workstation display) are separate files.
    // The ship counts as loaded once they are in, so the pipeline warm-up
    // covers them; a slow or missing file must not hold the game back.
    const settle = () => {
      this.heroLoaded = true;
      this.heroLoadSettled = true;
    };
    Promise.race([
      installCabinFitout(this),
      new Promise((resolve) => setTimeout(resolve, 6000)),
    ]).catch((error) => console.warn('[ship] cabin fit-out:', error?.message || error)).then(settle);
  }

  configureMaterialZones(radiance) {
    const cloneZone = (root, environment, target, isCockpit = false) => {
      const clones = new WeakMap();
      const visit = (object) => {
        // The flight deck hangs inside the cabin group but is a zone of its own.
        // A copy of a copy loses its shader patches, and with them the baked light.
        if (!isCockpit && object === this.int.cockpit.group) return;
        dress(object);
        object.children.forEach(visit);
      };
      const dress = (object) => {
        if (!object.isMesh || !object.material) return;
        const clone = (source) => {
          if (!source?.isMeshStandardMaterial && !source?.isMeshPhysicalMaterial) return source;
          if (this.rampMaterials.has(source)) return source;
          if (!clones.has(source)) {
            const material = source.clone(isCockpit ? 'cockpit' : 'cabin');
            material.envMap = environment;
            material.userData.baseEnvMapIntensity = material.envMapIntensity ?? 1;
            // (seen from outside, the hold is no part of the sunlit land: lighting-surface.js)
            material.userData.roofed = target !== this.rampMaterials;
            if (material.userData.cockpitWindowUniform) {
              material.userData.cockpitWindowUniform.value = isCockpit ? 1 : 0;
            }
            applyInteriorIrradiance(material);
            if (this.probes) applyProbeParallax(material, isCockpit ? 'cockpit' : 'cabin');
            if (!material.userData.wgslWorld) webgpuPort('standard-material')?.(material, true);
            clones.set(source, material);
            this.zoneMaterials.add(material);
            target.add(material);
          }
          return clones.get(source);
        };
        object.material = Array.isArray(object.material)
          ? object.material.map(clone) : clone(object.material);
      };
      visit(root);
    };

    this.ext.group.traverse((object) => {
      const list = Array.isArray(object.material) ? object.material
        : object.material ? [object.material] : [];
      for (const material of list) {
        if (material.envMapIntensity === undefined) continue;
        material.envMap = radiance.spaceEnvironment;
        material.userData.baseEnvMapIntensity ??= material.envMapIntensity;
        this.exteriorMaterials.add(material);
      }
    });
    // The ramp's inner face is baked with the hold, ramp closed. Lowered under a
    // sky it is outdoors, so it gets its own copies whose baked light can be
    // raised to daylight (updateAmbient) without lifting the hold with it.
    if (this.ext.rampLiner) {
      cloneZone(this.ext.rampLiner, this.probes?.cabin ?? radiance.cabinProbe?.texture, this.rampMaterials, false);
    }
    cloneZone(this.int.group, this.probes?.cabin ?? radiance.cabinProbe?.texture, this.cabinMaterials, false);
    cloneZone(this.int.cockpit.group, this.probes?.cockpit ?? radiance.cockpitProbe?.texture, this.cockpitMaterials, true);
    this.radiance = radiance;
  }

  setSpaceEnvironment(environment) {
    this._spaceEnvironment = environment;
    for (const material of this.exteriorMaterials) {
      material.envMap = environment;
      material.needsUpdate = true;
    }
  }

  setExteriorEnvironment(environment) {
    if (!environment || environment === this._activeExteriorEnv) return;
    this._activeExteriorEnv = environment;
    for (const material of this.exteriorMaterials) {
      if (material.envMap !== environment) {
        material.envMap = environment;
        material.needsUpdate = true;
      }
    }
  }

  /**
   * Ship-scoped lighting: a key light with a tight shadow frustum that
   * follows the hull, a cool fill from the opposite side, and a weak
   * ambient. 深空's own sun/terrain lights are planet-scale and live on the
   * default layer, so they can neither shadow nor tint the foreground ship;
   * these are driven
   * each frame by the active star instead of a fixed world direction.
   */
  buildShipLights(scene) {
    this.sun = new THREE.DirectionalLight(0xffffff, 1.4);
    this.sun.userData.shipSun = true;
    this.sun.shadow.useWorldCascades = true;
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 140;
    this.sun.shadow.camera.left = this.sun.shadow.camera.bottom = -20;
    this.sun.shadow.camera.right = this.sun.shadow.camera.top = 20;
    this.sun.shadow.bias = -0.0002;
    this.sun.shadow.normalBias = 0.05;
    this.sun.shadow.autoUpdate = false;
    this.sun.shadow.needsUpdate = true;
    this._lastShipSunLocal = new THREE.Vector3();
    this._lastShipSunPos = new THREE.Vector3(Infinity, 0, 0);
    this._lastShipSunQuat = new THREE.Quaternion(0, 0, 0, 0);
    this._lastShipArtic = -1;
    this.sun.layers.set(SHIP_FOREGROUND_LAYER);
    this.sun.target.layers.set(SHIP_FOREGROUND_LAYER);
    scene.add(this.sun, this.sun.target);

    this.secondarySun = new THREE.DirectionalLight(0xffffff, 0);
    this.secondarySun.userData.shipSun = true;
    this.secondarySun.castShadow = false;
    this.secondarySun.layers.set(SHIP_FOREGROUND_LAYER);
    this.secondarySun.target.layers.set(SHIP_FOREGROUND_LAYER);
    scene.add(this.secondarySun, this.secondarySun.target);

    /* Ambient and fill are deliberately weak. Neither casts, and a
       non-shadowing light lights every surface facing it regardless of what
       is in front of it — so inside the hull they would flood the cabin with
       unoccluded light no wall could block (see the materials.ts review).
       They only keep the exterior's shadow side from going to black. */
    this.ambient = new THREE.AmbientLight(0x4a5f7a, 0.20);
    this.ambient.layers.set(SHIP_FOREGROUND_LAYER);
    scene.add(this.ambient);
    this.fill = new THREE.DirectionalLight(0x5f86c8, 0.40);
    this.fill.layers.set(SHIP_FOREGROUND_LAYER);
    this.fill.target.layers.set(SHIP_FOREGROUND_LAYER);
    scene.add(this.fill, this.fill.target);
  }

  /** Weapon hardpoints: the muzzles of the two underwing cannon. */
  buildHardpoints() {
    this.hardpoints = [];
    for (const sx of [-1, 1]) {
      const hp = new THREE.Object3D();
      hp.position.set(sx * 5.2, 0.10, 0.78);
      hp.name = sx > 0 ? 'hardpoint-stbd' : 'hardpoint-port';
      hp.layers.set(SHIP_FOREGROUND_LAYER);
      this.group.add(hp);
      this.hardpoints.push(hp);
    }
  }

  /**
   * The hemisphere the hull sits in: sky above, ground bounce or planetshine
   * below. Driven by the unified LightingFrame so golden hour, twilight,
   * midnight, desert, ice, and orbital space all match the world layer.
   */
  updateAmbient(environment, up, proximity = 0, lightingFrame = null) {
    // Departure.illuminate opts back in only while a berth covers the hull.
    shipAmbient.uBerthLight.value.x = 0;
    const sky = shipAmbient.uShipHemiSky.value, ground = shipAmbient.uShipHemiGround.value;
    const winSky = shipAmbient.uShipWinSky.value;
    const planetCol = shipAmbient.uShipPlanetColor.value;
    const planetFill = shipAmbient.uShipPlanetFill.value;
    const sunCol = shipAmbient.uShipSunColor.value;
    // When parked on the ground (Layer 0), world hemi/ambient already illuminate
    // the hull; scale the custom hull hemisphere to act only as subtle directional
    // ground-bounce / sky-sheen without double-lighting the parked ship.
    this.airDensity = lightingFrame?.atmosphere ?? 0;
    shipAmbient.uHullAir.value = THREE.MathUtils.smoothstep(this.airDensity, 0, 0.65)
      * (lightingFrame?.day ?? 0);
    // A wide, sunlit ice or sand field still fills the shaded stern beyond
    // the ship's own footprint. Keep the existing floor on dark sites.
    const reflectedDay = THREE.MathUtils.smoothstep(lightingFrame?.surfaceAlbedoLuma ?? 0, 0.09, 0.62)
      * (lightingFrame?.day ?? 0);
    const grounded = 0.28 + 0.45 * reflectedDay;
    const parkedScale = this.foregroundOnly ? THREE.MathUtils.lerp(1, (grounded + 0.4) * (this.cloudShade ?? 1), this.worldShare ?? 0) : grounded;
    // Direction from ship toward the nearest planet (-up), used for both orbital
    // planetshine reflection and live cockpit window illumination.
    if (up) shipAmbient.uShipPlanetDirWorld.value.copy(up).negate();
    else shipAmbient.uShipPlanetDirWorld.value.set(0, -1, 0);
    // proximity is R / distance = sin of the planet's angular radius
    shipAmbient.uShipPlanetCos.value = up && proximity > 0
      ? Math.sqrt(Math.max(0, 1 - Math.min(1, proximity) ** 2)) : 1.01;

    if (lightingFrame) {
      shipAmbient.uShipHemiUp.value.copy(lightingFrame.worldUp);
      shipAmbient.uShipSunDirWorld.value.copy(lightingFrame.keyDirectionWorld);
      const air = Math.min(1, Math.max(0, lightingFrame.atmosphere));
      // Sky hemisphere: atmospheric sky zenith/horizon in air, crisp starlight floor in space
      sky.copy(lightingFrame.shadowTint).multiplyScalar(0.55 * air);
      sky.r += 0.012 * (1 - air) + lightingFrame.nightSkyZenith.r * 0.45 * air;
      sky.g += 0.016 * (1 - air) + lightingFrame.nightSkyZenith.g * 0.45 * air;
      sky.b += 0.024 * (1 - air) + lightingFrame.nightSkyZenith.b * 0.45 * air;
      // Cockpit dome sky/planet radiance (unscaled when parked so landed cockpit
      // catches full outdoor sky & sunset bounce through the canopy glass).
      winSky.copy(lightingFrame.skyHorizon).lerp(lightingFrame.skyZenith, 0.35).multiplyScalar(0.45 * air);
      winSky.r += lightingFrame.skyHorizonSun.r * 0.22 * air + lightingFrame.nightSkyZenith.r * 0.42 * air + 0.010 * (1 - air);
      winSky.g += lightingFrame.skyHorizonSun.g * 0.22 * air + lightingFrame.nightSkyZenith.g * 0.42 * air + 0.014 * (1 - air);
      winSky.b += lightingFrame.skyHorizonSun.b * 0.22 * air + lightingFrame.nightSkyZenith.b * 0.42 * air + 0.020 * (1 - air);
      // what the canopy mirrors is the same overcast that lights the hull
      if (this.foregroundOnly) winSky.multiplyScalar(THREE.MathUtils.lerp(1, this.cloudShade ?? 1, this.worldShare ?? 0));
      // Phase-lit planetshine (strong over sunlit planet in orbit, blends into ground bounce in air)
      planetCol.copy(lightingFrame.planetShine).multiplyScalar(1.35 * (1 - air * 0.55));
      planetCol.r += lightingFrame.groundBounce.r * 0.45 * air;
      planetCol.g += lightingFrame.groundBounce.g * 0.45 * air;
      planetCol.b += lightingFrame.groundBounce.b * 0.45 * air;
      // What the hull's paint receives from the planet. A sunlit world, from
      // orbit or from the air above it, lights a face turned toward it nearly as
      // strongly as the sun lights a raked one; planetShine alone is far short of
      // that because it carries no sun intensity, and its hue ignores the cloud
      // deck. Parked, the hull stands over its own shadow.
      const shine = lightingFrame.planetShine;
      const shineLuma = shine.r * 0.21 + shine.g * 0.72 + shine.b * 0.07;
      const lift = shineLuma > 1e-5
        ? parkedScale * PLANET_FILL_CAP * (1 - Math.exp(-shineLuma * PLANET_FILL_GAIN / PLANET_FILL_CAP)) / shineLuma : 0;
      planetFill.setRGB(
        planetCol.r + (shine.r * 0.3 + shineLuma * 0.7) * lift,
        planetCol.g + (shine.g * 0.3 + shineLuma * 0.7) * lift,
        planetCol.b + (shine.b * 0.3 + shineLuma * 0.7) * lift,
      );
      // Direct solar/star radiance entering the canopy glass
      const sunGain = Math.min(2.4, lightingFrame.keyIntensity * (air > 0.05 ? 0.52 : 0.42));
      sunCol.copy(lightingFrame.keyColor).multiplyScalar(sunGain);

      sky.multiplyScalar(parkedScale);
      // Lower hemisphere: ground bounce in air, phase-lit planetary albedo bounce in orbit
      ground.copy(lightingFrame.groundBounce).multiplyScalar(0.75 * air);
      ground.r += lightingFrame.planetShine.r * (1 - air * 0.60) + 0.008 * (1 - air);
      ground.g += lightingFrame.planetShine.g * (1 - air * 0.60) + 0.010 * (1 - air);
      ground.b += lightingFrame.planetShine.b * (1 - air * 0.60) + 0.014 * (1 - air);
      ground.multiplyScalar(parkedScale);
      return;
    }
    const day = environment?.day ?? 1;
    const air = Math.min(1, environment?.skyIrradiance ?? 0);
    if (up) shipAmbient.uShipHemiUp.value.copy(up);
    sky.setRGB((0.012 + air * 0.24) * parkedScale, (0.016 + air * 0.30) * parkedScale, (0.024 + air * 0.42) * parkedScale);
    const shine = up ? Math.min(1, proximity * proximity) * day : 0;
    ground.setRGB((0.008 + shine * 0.26) * parkedScale, (0.010 + shine * 0.24) * parkedScale, (0.014 + shine * 0.22) * parkedScale);
    winSky.setRGB(0.012 + air * 0.24, 0.016 + air * 0.30, 0.024 + air * 0.40);
    planetCol.setRGB(shine * 0.28, shine * 0.32, shine * 0.38);
    planetFill.copy(planetCol);
    sunCol.setRGB(day * 0.85, day * 0.80, day * 0.72);
  }

  updateLighting(radiance) {
    if (!this.sun) return;
    const origin = this.group.position;
    const lf = radiance?.lightingFrame || null;
    const lights = [this.sun, this.secondarySun];
    for (let i = 0; i < lights.length; i++) {
      const light = lights[i], source = radiance?.sources?.[i];
      let intensity = 0;
      if (i === 0 && lf) {
        // Exact unified key light (transmitted sun in day/dusk, moonlight at night,
        // zero in orbital umbra). Calibrated for the Isobath livery: lacquer
        // around 4% albedo has to read as dark paint in full sun, not as a
        // silhouette (the old 0.5-0.7 scale was set for an ivory hull).
        const spaceScale = 1.6;
        intensity = radiance?.components?.direct === false ? 0
          : lf.keyIntensity * THREE.MathUtils.lerp(spaceScale, this.cloudShade ?? 1, this.worldShare ?? 0);
        light.color.copy(lf.keyColor);
        light.position.copy(origin).addScaledVector(lf.keyDirectionWorld, 80);
      } else if (source) {
        intensity = (i === 0 ? 1.50 : 0.95 * (1 - (this.worldShare ?? 0))) * source.irradiance * (radiance.directScale ?? 1);
        if (source.color) light.color.copy(source.color);
        if (source.direction) light.position.copy(origin).addScaledVector(source.direction, 80);
      }
      light.intensity = intensity > 0.001 ? intensity : 0;
      light.target.position.copy(origin);
      // Keep light visibility bound strictly to foreground ownership so
      // entering/exiting planetary umbra never changes NUM_DIR_LIGHTS or
      // USE_SHADOWMAP across the 7 Halcyon PBR materials (~1.6 s recompile).
      light.visible = this.foregroundOnly;
      if (light.shadow) {
        const keyDir = (i === 0 && lf) ? lf.keyDirectionWorld : source?.direction;
        if (!this.foregroundOnly || intensity <= 0.001) {
          light.shadow.autoUpdate = false;
        } else if (!light.shadow.map) {
          light.shadow.autoUpdate = false;
          light.shadow.needsUpdate = true;
        } else if (keyDir) {
          // Dirty-gate the ship's 2048^2 directional shadow map: only re-render
          // when ship-local key angle, hull pose, or articulated parts change.
          _sv.copy(keyDir).applyQuaternion(_sq2.copy(this.group.quaternion).invert());
          const artic = (this.gearT || 0) * 10 + (this.rampT || 0) * 100 + (this.roll || 0) * 2;
          const sunMoved = _sv.distanceToSquared(this._lastShipSunLocal) > 2e-6;
          const posMoved = origin.distanceToSquared(this._lastShipSunPos) > 1e-4;
          const quatMoved = Math.abs(this.group.quaternion.dot(this._lastShipSunQuat)) < 0.999999;
          const articMoved = Math.abs(artic - this._lastShipArtic) > 1e-3;
          light.shadow.autoUpdate = false;
          if (sunMoved || posMoved || quatMoved || articMoved) {
            this._lastShipSunLocal.copy(_sv);
            this._lastShipSunPos.copy(origin);
            this._lastShipSunQuat.copy(this.group.quaternion);
            this._lastShipArtic = artic;
            light.shadow.needsUpdate = true;
          }
        }
      }
    }
    this.ambient.intensity = radiance?.exteriorAmbient ?? 0.015;
    if (lf) {
      this.ambient.color.copy(lf.atmosphere > 0.02 ? lf.shadowTint : _fallbackSunColor);
    }
    // Disable the legacy fixed-direction blue fill light so midnight and
    // golden-hour hulls are never washed out by fake studio floodlighting.
    // Deep space has no sky to light the shadow side, and the dark lacquer then
    // reads as a hole in the stars. A faint cool starlight fill (the galactic
    // disc, distant stars) keeps its panels and edges legible away from planets.
    const vacuum = 1 - THREE.MathUtils.clamp((lf?.atmosphere ?? 0) / 0.05, 0, 1);
    this.fill.intensity = (radiance?.exteriorFill ?? 0)
      + (radiance?.components?.indirect === false ? 0 : 0.22 * vacuum);
    this.fill.color.setRGB(0.72, 0.80, 1.0);
    this.ambient.visible = this.foregroundOnly;
    this.fill.visible = this.foregroundOnly;
    _sv.set(0.62, -0.26, 0.80).normalize();
    this.fill.position.copy(origin).addScaledVector(_sv, 60);
    this.fill.target.position.copy(origin);
    if (radiance?.outdoorEnvironment || radiance?.spaceEnvironment) {
      this.setExteriorEnvironment(radiance.outdoorEnvironment || radiance.spaceEnvironment);
    }
    const envScale = THREE.MathUtils.clamp(
      (radiance?.environmentIntensity ?? 0.45) * 1.38, 0.38, 1.38,
    ) * (this.foregroundOnly ? THREE.MathUtils.lerp(1, this.cloudShade ?? 1, this.worldShare ?? 0) : 1);
    for (const material of this.exteriorMaterials) {
      setMaterialEnvironmentIntensity(material,
        radiance?.components?.reflections === false ? 0 : envScale);
    }
    const cabin = this.cabinLightT ?? 1;
    const cabinEnv = radiance?.components?.reflections === false ? 0 : THREE.MathUtils.lerp(0.12, 1, cabin);
    const cabinInd = (radiance?.components?.indirect === false ? 0 : 1) * THREE.MathUtils.lerp(0.10, 1, cabin);
    const lampScale = THREE.MathUtils.lerp(0.04, 1, cabin);
    const updateZoneMats = (set, fill = 1) => {
      if (!set) return;
      for (const material of set) {
        setMaterialEnvironmentIntensity(material, cabinEnv);
        if (material.userData?.interiorIndirectScale) {
          material.userData.interiorIndirectScale.value = cabinInd * fill;
        }
        if (material.userData.lampBase !== undefined && /^lamp(Warm|Cool|Strip|Hab)$/.test(material.name)) {
          material.emissiveIntensity = material.userData.lampBase * lampScale;
        }
        // Panel legends: a trace of glow by day, brought up as the cabin lights go down.
        if (material.userData.backlit) {
          material.emissiveIntensity = material.userData.backlit * THREE.MathUtils.lerp(7, 1, cabin);
        }
      }
    };
    updateZoneMats(this.cabinMaterials);
    // The flight deck's own lamps are few and small; its baked light is lifted so
    // the seat, the consoles and the aft bulkhead read instead of sinking to black.
    updateZoneMats(this.cockpitMaterials, COCKPIT_FILL);
    const skyCol = shipAmbient.uShipHemiSky.value;
    const daylight = THREE.MathUtils.clamp((skyCol.r * 0.21 + skyCol.g * 0.72 + skyCol.b * 0.07) / 0.07, 0, 1);
    const rampOpen = THREE.MathUtils.clamp((this.rampT || 0) / 0.7, 0, 1);
    updateZoneMats(this.rampMaterials, 1 + RAMP_DAYLIGHT * daylight * rampOpen * rampOpen);
    for (const light of this.interiorLights || []) {
      const level = light.userData.night ? 1 - cabin : THREE.MathUtils.lerp(0.08, 1, cabin);
      light.intensity = (light.userData.radianceBaseIntensity ?? light.intensity)
        * (radiance?.components?.localLights === false ? 0 : 1) * level;
    }
  }

  setParked(posUniv, quat) {
    this.parkedPosUniv = posUniv.clone();
    this.parkedQuat.copy(quat);
  }

  setLandingPose(posUniv, quat, progress) {
    this.landingPose ??= {
      posUniv: new THREE.Vector3(),
      quat: new THREE.Quaternion(),
      progress: 0,
    };
    this.landingPose.posUniv.copy(posUniv);
    this.landingPose.quat.copy(quat);
    this.landingPose.progress = THREE.MathUtils.clamp(progress, 0, 1);
  }

  finishLanding() {
    this.landingPose = null;
    this.parkAmt = 1;
  }

  /**
   * The canopy's outer coat blends over the flight deck, and layers are drawn
   * one after another: it has to ride whichever layer draws the deck behind it.
   */
  setCanopyBehindDrawn(drawn) {
    const layer = drawn && this.separateInterior ? SHIP_INTERIOR_LAYER
      : this.foregroundOnly ? SHIP_FOREGROUND_LAYER : 0;
    if (this.canopyCoatLayer === layer) return;
    this.canopyCoatLayer = layer;
    this.group.traverse((object) => {
      if (object.name === 'canopy-coat' || object.name === 'canopy-back') object.layers.set(layer);
    });
  }

  setForegroundOnly(enabled) {
    if (this.foregroundOnly === enabled) return;
    this.foregroundOnly = enabled;
    const layer = enabled ? SHIP_FOREGROUND_LAYER : 0;
    this.group.layers.set(layer);
    this.ext?.group.traverse((object) => object.layers.set(layer));
    // (drawn apart from the world in flight, she still lights the ground with them)
    for (const { pool } of this.ext?.approachLamps || []) pool.layers.enable(0);
    for (const hardpoint of this.hardpoints || []) hardpoint.layers.set(layer);
    this.int?.group.traverse((object) => object.layers.set(
      this.separateInterior ? SHIP_INTERIOR_LAYER : layer));
    this.canopyCoatLayer = null;
    this.setCanopyBehindDrawn(!enabled);
    // the light rig is absent on headless test doubles
    this.sun?.layers.set(layer);
    this.sun?.target.layers.set(layer);
    this.secondarySun?.layers.set(layer);
    this.secondarySun?.target.layers.set(layer);
    this.fill?.layers.set(layer);
    this.fill?.target.layers.set(layer);
    this.ambient?.layers.set(layer);
    const exteriorRigVisible = enabled;
    if (this.sun) this.sun.visible = exteriorRigVisible;
    if (this.secondarySun) this.secondarySun.visible = exteriorRigVisible;
    if (this.fill) this.fill.visible = exteriorRigVisible;
    if (this.ambient) this.ambient.visible = exteriorRigVisible;
  }

  /**
   * Engine power for the plume / halo / core emissive, mapped from 深空's
   * flight state onto a 0..1.7 throttle-power scale.
   */
  updateEngineFx(dt, warp, boost) {
    // the FX rig is absent on headless test doubles
    if (!this.ext) return;
    // The flight deck already owns a scripted pose while the ship is
    // stationary and the ramp is still retracting.
    const parked = this.parkAmt > .98 && !this.hoverMode && (!this.landingPose || this.onFlightDeck || this.scriptIdle < 0);
    // Cruise inertia, strafing and reversing must not light the aft drive.
    const burn = this.ext.jets?.forward ?? Math.max(0, this.lastInput?.throttle || 0);
    // Keep hot idle at the calibrated 10% for instruments and audio.
    // The drive rig independently fades exhaust as the throttle closes.
    const targetPower = parked ? 0 : THREE.MathUtils.clamp(
      Math.max(.1 + .48 * burn, boost + warp * 1.12), .1, 1.7);
    // Turbopumps spool up quickly and decay with stored pressure.  Smoothing
    // the render state removes single-frame flame pops without delaying input
    // or feeding anything back into the flight simulation.
    const prevPower = this.enginePower;
    const powerResponse = targetPower > this.enginePower ? 9.5 : (burn || boost > .1 ? 3.2 : 7.5);
    const power = THREE.MathUtils.lerp(this.enginePower, targetPower,
      1 - Math.exp(-Math.max(0, dt) * powerResponse));
    this.enginePower = power;
    /* Short pressure ignition flare whenever the pilot punches thrust/boost upward */
    const surgeKick = Math.max(0, (power - prevPower) * 7.5);
    this.engineSurge = Math.min(1, Math.max(surgeKick, (this.engineSurge ?? 0) * Math.exp(-Math.max(0, dt) * 4.5)));
    const boostNorm = THREE.MathUtils.clamp(boost + warp * 1.1, 0, 1);
    this.engineBoostSmoothed = THREE.MathUtils.lerp(
      this.engineBoostSmoothed ?? 0, boostNorm, 1 - Math.exp(-Math.max(0, dt) * 6.5));
    // All plume phase multipliers are integer cycles, so a 2π wrap is visually
    // seamless and keeps the GPU uniform precise during arbitrarily long runs.
    this.t = (this.t + Math.max(0, dt)) % (Math.PI * 2);
    const t = this.t;
    /* Drive exhaust (halcyon/ship/exhaust.js): plume volumes, the lamps that
       put their light on the stern, and the brightness of the emitter slits.
       The far end of the plume trails behind a turning hull. */
    const exhaust = this.ext.exhaust;
    if (exhaust) {
      const input = this.exhaustInput ??= {};
      input.power = power + .38 * (this.lastInput?.field || 0);
      input.boost = this.engineBoostSmoothed;
      // What burns is what pushes: at her top speed there is little left to do.
      const { kick = 0, work = 1 } = this.lastInput || {}, share = this.engineWork = THREE.MathUtils.lerp(this.engineWork ?? 1, Math.max(work, kick), 1 - Math.exp(-Math.max(0, dt) * 7));
      if (burn > .01 || boost > .1) {
        input.power = .1 + (input.power - .1) * (.22 + .78 * share);
        input.boost *= .3 + .7 * share;
      }
      input.kick = Math.max(kick, .55 * this.engineSurge * (boost > .1 ? 1 : .5));
      // The gas packed round her in an entry pinches the plumes long before the air is thick.
      input.air = Math.max(this.airDensity ?? 0, this.lastInput?.heat || 0);
      // The voyage drive carries the ship itself; the engines only glow, and kick once.
      const voyage = this.lastInput?.voyage;
      if (voyage?.phase === 'run') {
        input.power = THREE.MathUtils.lerp(input.power, .13 + .34 * voyage.surge, voyage.rush);
        input.boost *= 1 - voyage.rush;
      }
      input.parked = parked;
      input.deflectX = THREE.MathUtils.clamp(-((this.lookYaw ?? 0) * 14.0), -0.58, 0.58);
      input.deflectY = THREE.MathUtils.clamp(-((this.lookPitch ?? 0) * 12.0), -0.45, 0.45);
      exhaust.update(dt, input);
    }
    const injector = this.mats['drive-slit'];
    // The exhaust lights its own slits and bells: cold, they are dark metal.
    if (injector) injector.emissiveIntensity = exhaust ? 0 : parked ? 0 : 0.22 + power * 0.18;
    const liner = this.mats['ion-liner'];
    if (liner && injector) liner.emissiveIntensity = injector.emissiveIntensity * 0.52;
    // A dim locator for the closed entry on the ground, full work lights as it unseats.
    const locator = 0.24 * THREE.MathUtils.smoothstep(this.gearT ?? 0, 0.60, 0.99);
    const boarding = THREE.MathUtils.lerp(locator, 1, THREE.MathUtils.smoothstep(this.rampT, 0.02, 0.56));
    for (const lamp of this.ext.boardingLights) {
      lamp.intensity = lamp.userData.power * boarding;
      // Seen from inside, the hull is drawn on a layer of its own. The lamps
      // light the ground from there too.
      if (this.foregroundOnly && lamp.intensity > 0) lamp.layers.enable(0);
      else if (this.foregroundOnly) lamp.layers.disable(0);
    }
    const strip = this.mats['boarding-strip'];
    if (strip) strip.emissiveIntensity = 0.06 + 1.2 * boarding;
    // Two quick flashes and a pause, for as long as the ramp is on the move.
    const beacon = this.mats['ramp-beacon'], beat = t % 0.95;
    if (beacon) beacon.emissiveIntensity = this.rampMoving && (beat < 0.11 || beat > 0.22 && beat < 0.33) ? 9 : 0.05;
    shipEngine.uShipEnginePower.value = power;

    /* strobes — kept modest so the bloom chain never saturates */
    const blink = (t % 1.3) < 0.09 ? 3.2 : 0.05;
    for (const s of this.ext.strobes) s.material.emissiveIntensity = blink;
    for (const glow of this.ext.strobeGlows || []) glow.material.opacity = blink > 1 ? 0.95 : 0;

    const fog = Math.max(weatherFilm.uMist.value.w, weatherFilm.uFilm.value.y * 0.27);
    for (const { sprite, source, gain } of this.ext.mistLights || []) {
      const energy = source ? (source.visible ? source.material.opacity : 0) : (parked ? 0 : power);
      sprite.material.opacity = fog * energy * gain;
      sprite.visible = sprite.material.opacity > 0.002 && !this.onFlightDeck;
    }

    /* cargo-ramp containment field seals vacuum when open in space, and powers
       down once landed in atmosphere so the ramp doorway is unobstructed */
    const bm = this.int.barrier.material;
    bm.uniforms.uTime.value = t;
    const vacuumField = 1 - THREE.MathUtils.smoothstep(this.parkAmt, 0.65, 0.92);
    bm.uniforms.uOpen.value = THREE.MathUtils.clamp((this.rampT - 0.15) / 0.6, 0, 1) * vacuumField;
    this.int.barrier.visible = bm.uniforms.uOpen.value > 0.01;

  }

  /** Landing gear follows the parking blend: stowed inside the belly in
   *  flight, extended for the last half of the descent. */
  updateGear(dt) {
    if (!this.ext?.gear) return;
    const want = this.hoverMode || this.afloat ? 0 : THREE.MathUtils.smoothstep(this.parkAmt, 0.35, 0.85);
    const goingDown = want > 0.5;
    if (this.gearGoingDown !== undefined && goingDown !== this.gearGoingDown) {
      this.emit(goingDown ? 'gear-down' : 'gear-up', [0, -0.8, -2.5]);
    }
    this.gearGoingDown = goingDown;
    const gearRate = this.landingPose ? 5.2 : 3.2;
    this.gearT = THREE.MathUtils.lerp(this.gearT ?? want, want, 1 - Math.exp(-Math.max(0, dt) * gearRate));
    /* bay doors swing first, then the leg drops and unfolds; retraction runs
       the same timeline backwards, so the doors shut behind the stowed leg */
    const doorT = THREE.MathUtils.smoothstep(this.gearT, 0.0, 0.35);
    const legT = THREE.MathUtils.smoothstep(this.gearT, 0.3, 1.0);
    for (let legIdx = 0; legIdx < this.ext.gear.length; legIdx++) {
      const leg = this.ext.gear[legIdx];
      const stowed = 1 - legT;
      leg.visible = doorT > 0.04;
      /* two joints: the strut swings up about the trunnion while the lower
         leg folds back at the knee, then the whole leg rises into the bay */
      const swing = THREE.MathUtils.smoothstep(stowed, 0.0, 0.75);
      const knee = THREE.MathUtils.smoothstep(stowed, 0.15, 0.9);
      leg.position.y = leg.userData.deployedY + THREE.MathUtils.smoothstep(stowed, 0.6, 1.0) * 0.38;
      if (!leg.userData.lower) leg.position.y += (this.gearOffsets?.[legIdx] || 0) * legT;
      if (leg.userData.nose) leg.rotation.set(swing * 1.25, 0, 0);
      else leg.rotation.set(0, 0, -leg.userData.side * swing * 1.2);
      const lower = leg.userData.lower;
      if (lower) {
        if (leg.userData.nose) lower.rotation.set(-knee * 1.9, 0, 0);
        else lower.rotation.set(0, 0, leg.userData.side * knee * 1.7);
        if (lower.userData.baseY !== undefined) {
          const padOffset = (this.gearOffsets?.[legIdx] || 0) * legT * (1 - knee);
          lower.position.y = lower.userData.baseY + padOffset;
        }
      }
      for (const door of leg.userData.doors) {
        // The hinges sit on the outer edges. Swing down and slightly out
        // to clear the skid instead of lifting both leaves into the fuselage.
        _gq.setFromAxisAngle(_gz, door.userData.side * 1.73 * doorT);
        door.quaternion.copy(door.userData.baseQuat).premultiply(_gq);
      }
    }
  }

  /** Geometry is authored in the atmosphere configuration with the gear deployed. */
  updateMotion(dt, state, boosting) {
    if (!this.ext) return;
    this.animT = (this.animT ?? 0) + Math.max(0, dt);
    const hover = !!this.hoverMode || !!this.landingPose || state === 'takeoff' || state === 'landing';
    const parked = !hover && this.parkAmt > 0.6;
    const mode = parked ? 'parked' : hover ? 'hover' : boosting ? 'boost'
      : this.airDensity > 0.025 ? 'atmosphere' : 'vacuum';
    this.exteriorMode = mode;
    const radians = THREE.MathUtils.degToRad;
    const slew = (value, target, rate) => value + THREE.MathUtils.clamp(target - value, -rate * dt, rate * dt);
    // Wings spread whenever there is air to fly in: cruising, hovering and parked
    // on a world with an atmosphere. Leave a swept outer panel visible in
    // cruise instead of burying the wing tips behind the drives.
    const inAir = this.airDensity > 0.025;
    const burning = state === 'space' && this.lastInput?.heat > .12;
    const target = !inAir || burning ? VACUUM_SWEEP_DEG
      : mode === 'boost' ? 30 : mode === 'hover' ? 10 : 0;
    // Close the heat shutters before leaving their protected cruise configuration.
    const sweepTarget = inAir && this.radiatorOpen > 0.16 ? this.sweepAngle : target;
    this.sweepAngle = slew(this.sweepAngle ?? target, sweepTarget, inAir ? 29 / 3.8 : VACUUM_SWEEP_DEG / 4.2);
    for (const wing of this.ext.wings) {
      wing.rotation.y = (wing.name.endsWith('port') ? 1 : -1) * radians(this.sweepAngle);
    }
    const opening = Number(mode === 'vacuum' && this.sweepAngle > VACUUM_SWEEP_DEG - 3);
    this.radiatorOpen = slew(this.radiatorOpen ?? opening, opening, 0.8);
    for (const shutter of this.ext.louvers) {
      const delay = shutter.userData.openDelay;
      // Ajar is enough to vent. Any wider and the chase camera sees a row of boxes.
      shutter.rotation.x = -0.30 * THREE.MathUtils.smoothstep(this.radiatorOpen, delay, 0.832 + delay);
    }
    const approach = mode === 'hover' ? 1 : mode === 'parked' ? 0.24 : 0;
    this.approachLight = slew(this.approachLight ?? approach, approach, 1.4);
    // (out of doors whoever keeps the lamps has them: ship-lights.js)
    if (!this.lampsKept) for (const { pool, sprite } of this.ext.approachLamps) {
      pool.visible = sprite.visible = this.approachLight > 0;
      pool.intensity = this.approachLight * 54; pool.distance = 15; pool.userData.cone = null;
      sprite.material.opacity = this.approachLight * 0.65; sprite.scale.setScalar(1.1);
    }
    const liftTarget = Number(mode === 'hover' || (this.liftDemand || 0) > 0.02);
    this.liftOpen = slew(this.liftOpen ?? liftTarget, liftTarget, 0.75);
    this.poseLifts(this.liftOpen);
  }

  /** switch the cabin between normal and night-watch lighting */
  toggleCabinLights() {
    this.cabinNight = !this.cabinNight;
    this.emit('switch', [-1.14, 1.24, 5.72]);
    this.emit(this.cabinNight ? 'lights-down' : 'lights-up', [0, 2.0, -2.0]);
    return this.cabinNight;
  }

  /** queue a sound event at a ship-local position (ShipAudio drains it) */
  emit(type, pos = null, detail = null) {
    (this.events ??= []).push({ ...detail, type, pos });
    if (this.events.length > 16) this.events.shift();
  }

  /**
   * Things the walker can use with F, nearest first within reach.  Each has
   * a ship-local deck position (x, z), a reach, a prompt and an action.
   */
  get interactables() {
    return this._interactables ??= [
      { id: 'lights', x: -1.11, y: 1.284, z: 5.58, faceZ: 1, reach: 1.55,
        prompt: () => this.cabinNight ? t('cabin.lightsOn') : t('cabin.lightsNight'),
        act: () => this.toggleCabinLights() },
      ...[[-1,'port'],[1,'stbd']].map(([sign,side]) => ({
        id: 'locker-' + side, x: sign * 1.50, z: 7.4, reach: 2.45,
        prompt: () => this.lockerOpen?.[side] ? t('cabin.closeLocker') : t('cabin.openLocker'),
        act: () => this.toggleLocker(side),
      })),
      { id: 'bunk', x: -1.70, z: -1.36, reach: 0.83,
        // On the way somewhere it is a bed: `sleep` is set by whoever flies the ship.
        prompt: () => this.sleep?.prompt() || (this.bunkLampsOn ? t('cabin.lampOff') : t('cabin.lampOn')),
        act: () => { if (this.sleep?.prompt()) return this.sleep.go(); this.bunkLampsOn = !this.bunkLampsOn; this.emit('switch', [-1.94,1.39,-1.77]); } },
      { id: 'berth-curtain', x: -1.45, z: 0.62, reach: 0.80,
        prompt: () => this.berthCurtain?.drawn ? t('cabin.openCurtain') : t('cabin.closeCurtain'),
        act: () => this.berthCurtain?.toggle() },
    ];
  }

  toggleLocker(side) {
    this.lockerOpen ??= { stbd: false, port: false };
    this.lockerOpen[side] = !this.lockerOpen[side];
    this.emit(this.lockerOpen[side] ? 'locker-open' : 'locker-close', [side === 'stbd' ? 1.6 : -1.6, 0.55, 7.4]);
  }

  /** The lift nozzles: 0 behind their covers .. 1 out in the stream. */
  poseLifts(open) {
    for (const lift of this.ext.lifts) {
      const travel = THREE.MathUtils.smoothstep(open, 0.56, 1);
      lift.position.y = lift.userData.stowedY - travel * 0.30;
      for (const cover of lift.userData.covers) {
        const side = cover.name.endsWith('right') ? 1 : -1;
        cover.position.x = cover.userData.closedX + side * 0.74 * THREE.MathUtils.smoothstep(open, 0, 0.56);
      }
    }
  }

  /** One leaf of the pocket door at `t` of its travel, 0 shut and 1 home in the bulkhead. */
  poseDoor(door, t) {
    const open = THREE.MathUtils.smootherstep(t, 0.2, 1) * door.userData.travel;
    door.position.x = door.userData.closedX + door.userData.side * open;
    if (door.userData.side < 0) return;
    // A quarter turn lets the bolts go before anything moves.
    if (this.int?.doorLock) this.int.doorLock.rotation.z = -Math.PI / 2 * THREE.MathUtils.smoothstep(t, 0, 0.18);
    // The tongue on this leaf reaches past the middle, so it is what one would walk into.
    (this.doorway ??= { z: door.position.z, clear: 0 }).clear = open - DOOR_TONGUE;
  }

  /**
   * The pressure door between the cabin and the field bay. It opens for whoever
   * comes towards it, the sooner the faster they come, so that somebody walking
   * is never held up; what stops a sprinter short of it is ShipView.walk.
   */
  updateDoors(step, walker) {
    const doors = this.int.doors || [], z = doors[0]?.position.z;
    if (z === undefined) return;
    const off = walker ? walker.z - z : 0;
    const coming = walker ? Math.max(0, -Math.sign(off) * (this.doorWalker === undefined || !step ? 0 : (walker.z - this.doorWalker) / step)) : 0;
    this.doorWalker = walker?.z;
    this.doorComing = THREE.MathUtils.lerp(this.doorComing ?? 0, Math.min(6, coming), 1 - Math.exp(-step * 14));
    const reach = 2.1 + this.doorComing * 0.45 + (this.doorNear ? 0.35 : 0);
    const near = !!walker && Math.hypot(walker.x * 0.8, off) < reach;
    if (this.doorNear !== undefined && near !== this.doorNear) this.emit(near ? 'door-open' : 'door-close', [0, 1.1, z]);
    this.doorNear = near;
    const was = this.doorT ?? 0;
    this.doorT = near ? Math.min(1, was + step / 0.85) : Math.max(0, was - step / 1.5);
    for (const door of doors) this.poseDoor(door, this.doorT);
    // Its two displays are drawn only while there is something to tell.
    const shown = Math.round(this.doorT * 24) / 24;
    if (shown === this.doorShown) return;
    this.doorShown = shown;
    for (const { map } of this.int.doorSigns || []) map.userData.redraw({ door: shown, closing: !near });
  }

  /**
   * Everything inside that moves: doors that open for the walker, fans,
   * the crane hook swinging with the ship, the light switch, the stick and
   * throttle, and the live displays.
   */
  updateInterior(dt, view, telemetry = null) {
    if (!this.int) return;
    const step = Math.max(0, dt);
    this.cabinLightT = THREE.MathUtils.lerp(this.cabinLightT ?? 1, this.cabinNight ? 0 : 1, 1 - Math.exp(-step * 2.5));
    this.mats.glass.uniforms.uCabinLight.value = 0.10 + 0.90 * this.cabinLightT;
    const walking = !!view?.shipwalk;
    const p = view?.walkPos;
    this.updateDoors(step, walking ? p : null);
    for (const fan of this.int.fans || []) fan.rotation.y += step * 11;
    // crane hook: a damped pendulum driven by the hull's apparent motion
    if (this.int.hook) {
      const h = this.hookState ??= { x: 0, z: 0, vx: 0, vz: 0 };
      const tx = THREE.MathUtils.clamp(-(this.thrustPose ?? 0) * 0.35 + (this.lookPitch ?? 0) * 6, -0.5, 0.5);
      const tz = THREE.MathUtils.clamp(this.roll * .9, -0.5, 0.5);
      for (const [a, v, target] of [['x', 'vx', tx], ['z', 'vz', tz]]) {
        h[v] += ((target - h[a]) * 9.0 - h[v] * 0.6) * step;
        h[a] += h[v] * step;
      }
      this.int.hook.rotation.set(h.x, 0, h.z);
    }
    if (this.int.lightSwitch) this.int.lightSwitch.rotation.z = THREE.MathUtils.lerp(-0.65, 0.65, this.cabinLightT);
    // locker doors swing outward into the aisle on their outer hinges (leaf 0 at z=6.39, leaf 1 at z=8.49)
    for (const leaf of this.int.lockers || []) {
      const group = this.lockerOpen?.[leaf.userData.side > 0 ? 'stbd' : 'port'] ? 1 : 0;
      const t = THREE.MathUtils.lerp(leaf.userData.openT ?? 0, group, 1 - Math.exp(-step * 5));
      leaf.userData.openT = t;
      const swing = t * t * (3 - 2 * t) * 1.65;
      leaf.rotation.y = -leaf.userData.side * (leaf.userData.leaf === 0 ? swing : -swing);
    }
    this.berthCurtain?.update(step);
    // bunk lamps fade on and off
    for (const lamp of this.int.bunkLamps || []) {
      const t = THREE.MathUtils.lerp(lamp.userData.onT ?? 0, this.bunkLampsOn ? 1 : 0, 1 - Math.exp(-step * 8));
      lamp.userData.onT = t;
      lamp.userData.light.intensity = t * 1.4;
      lamp.traverse((object) => { if (object.isMesh) object.material.emissiveIntensity = 0.15 + t * 2.4; });
    }
    const moving = view && view.seatT < 1;
    const exitPhase = moving ? view.seatPhase() : Number(walking);
    // Empty, the seat stands at the back of its rails turned to face the cabin.
    const travel = seatSlideAt(exitPhase);
    const turn = seatTurnAt(exitPhase);
    const { seat, cassette } = this.int.cockpit;
    const swivel = seat.userData.swivel;
    if (swivel) swivel.rotation.y = Math.PI * turn;
    const onRail = moving && ((travel > .001 && travel < .999) || (turn > .001 && turn < .999));
    if (onRail !== !!seat.userData.onRail) {
      this.emit(onRail ? 'seat-drive' : 'seat-latch', [0, this.def.dims.seatY, seat.position.z]);
      seat.userData.onRail = onRail;
    }
    seat.position.z = seat.userData.drivingZ + travel * SEAT_SLIDE;
    cassette.rotation.x = -travel * 0.45;
    const input = this.lastInput;
    const cockpit = this.int.cockpit;
    if (cockpit?.stick) {
      const sx = THREE.MathUtils.clamp(input?.pitch || 0, -1, 1), sz = THREE.MathUtils.clamp(input?.yaw || 0, -1, 1);
      this.stickPose = this.stickPose ?? new THREE.Vector2();
      this.stickPose.lerp(_sv2.set(sx, sz), 1 - Math.exp(-step * 12));
      cockpit.stick.rotation.set(this.stickPose.x * 0.22, 0, -this.stickPose.y * 0.22);
    }
    if (cockpit?.throttle) {
      const thrust = THREE.MathUtils.clamp((input?.throttle || 0) * 0.5 + (this.thrustPose ?? 0) * 0.5, -1, 1);
      cockpit.throttle.rotation.x = THREE.MathUtils.lerp(cockpit.throttle.rotation.x, -thrust * 0.45, 1 - Math.exp(-step * 8));
    }
    this.updateDisplays(step, telemetry, walking || view?.isCockpit?.());
  }

  /** redraw the cockpit pages from live telemetry, a page at a time */
  updateDisplays(dt, telemetry, active) {
    const pages = (this.mats?.screens || []).filter((material) => material.map?.userData?.redraw && !this.int.doorSigns?.includes(material));
    if (!active || !pages.length) return;
    this.displayClock = (this.displayClock ?? 0) + dt;
    if (this.displayClock < 0.1) return;
    this.displayClock = 0;
    this.displayTick = (this.displayTick ?? 0) + 1;
    const attitude = pages.find((material) => material.name === 'screen-attitude');
    const others = pages.filter((material) => material !== attitude);
    const page = attitude && this.displayTick % 2 === 0 ? attitude : others[(this.displayTick >> 1) % others.length];
    if (!page) return;
    page.map.userData.redraw({ ...(telemetry || {}), power: this.enginePower, time: this.animT });
  }

  // Use the final camera, after photo-mode and ship pose overrides. The
  // authored distant hull only replaces a sub-pixel cross section. Preserve
  // the stepped deck and louvers through the cluster selection range.
  chooseHull(camera, outputHeight) {
    if (!this.ext) return;
    const distance = this.group.position.distanceTo(camera.position);
    const focal = .5 * outputHeight * camera.projectionMatrix.elements[5];
    const far = distance > focal * (this.ext.farHull.visible ? 4.5 : 6);
    this.ext.hull.visible = !far;
    this.ext.farHull.visible = far;
    // The pressurised cabin is behind glazing and a separate airlock.
    // Once a cabin fitting projects below a pixel, keep only the hull.
    // Never retire it earlier than the original walk-up distance.
    const cabin = this.int.group;
    cabin.visible = distance < (cabin.visible ? Math.max(165,.44*focal) : Math.max(145,.36*focal));
  }

  /** The dust she flies through: what there is of it here, and what light falls on it. */
  updateMotes(dt, input) {
    if (!this.motes) return;
    const told = this.moteInput ??= { sun: new THREE.Vector3(), light: new THREE.Color() };
    const { smoothstep } = THREE.MathUtils, voyage = input?.voyage, rush = voyage?.rush ?? 0;
    told.velocity = input?.travel ?? null;
    if (input) {
      // Air has none of it, nor has the last of the way down to bare ground.
      const open = (1 - smoothstep(this.airDensity ?? 0, .01, .09)) * smoothstep(input.altitude ?? Infinity, 500, 6000);
      const field = (input.field || 0) * (input.ice ?? 1);
      told.amount = Math.max(open * (.55 + .45 * smoothstep(input.travel?.length() ?? 0, 20, 320)), field * .6)
        * Math.max(0, 1 - (input.heat || 0) * 2.5) * (1 - (voyage?.deep ?? 0));
      told.dense = (input.dust ?? .5) * (.42 + .58 * smoothstep(input.travel?.length() ?? 0, 10, 520));
      told.glow = Math.max(field * .5, rush);
      told.cockpit = !!input.lens?.cockpit;
      told.sun.copy(shipAmbient.uShipSunDirWorld.value);
      // (in the shadow of a world there is still the sky to see them by)
      const key = shipAmbient.uShipSunColor.value, most = Math.max(key.r, key.g, key.b);
      told.light.copy(key).multiplyScalar(2.1 * Math.min(1, most * 2) / Math.max(1e-4, most));
      told.light.r += .07; told.light.g += .09; told.light.b += .13;
    } else told.amount = 0;
    this.motes.update(dt, told);
  }

  update(dt, nav, state, speed, warp, boost = 0, flightInput = null, camera = null) {
    this.frameNo = (this.frameNo ?? 0) + 1;
    if (this.orbitalStandby && !this.landingPose) {
      this.group.visible = false;
      return;
    }
    // debugHidden: NMS.shipVisible(false) for test captures of the bare world.
    this.group.visible = !this.debugHidden;
    const scriptedHull = !!this.landingPose;
    const wantsPark = (state === 'walk' || state === 'skydive' || state === 'landing' || state === 'landed' || state === 'boarding' || state === 'shipwalk') && !!this.parkedPosUniv;
    if (!scriptedHull && !wantsPark && this.parkedPosUniv
        && this.parkedPosUniv.distanceToSquared(nav.pos) > 400 * 400) {
      this.parkedPosUniv = null;
      this.parkAmt = 0;
    }
    if (scriptedHull) this.parkAmt = this.landingPose.progress;
    else this.parkAmt += ((wantsPark ? 1 : 0) - this.parkAmt) * (1 - Math.exp(-dt * 2.0));
    // Keep the hull on SHIP_FOREGROUND_LAYER throughout all active flight,
    // airborne high-hover (`hoverMode === 'high'`), and scripted manoeuvres
    // so half-res volumetric/lite cloud history never composites over the
    // cockpit or open bay; main.js preserves scene depth on ForegroundPass
    // during exterior scripted surface manoeuvres so terrain still occludes.
    const foregroundOnly = this.onFlightDeck || ['space', 'warp', 'takeoff'].includes(state)
      || (this.hoverMode === 'high' && ['landing', 'landed', 'shipwalk'].includes(state))
      || (state === 'shipwalk' && !this.parkedPosUniv)
      || this.eyeAboard
      || scriptedHull;
    // Watched from the ground it is part of the world: under its hills and
    // clouds, and with its own shadow beneath it.
    this.setForegroundOnly(foregroundOnly && !(scriptedHull && this.inWorld));

    // Use one body-rate response. Positive mouse X/Y means right/down,
    // both negative rotations in ship space. Only deliberate translation
    // should roll the hull or displace it as if firing the trim jets.
    const yaw = flightInput?.yaw || 0;
    const pitch = flightInput?.pitch || 0;
    const throttleInput = flightInput?.throttle || 0;
    const air = THREE.MathUtils.clamp(this.airDensity || 0, 0, 1);
    const response = 1 - Math.exp(-dt * 5.4);
    const weight = this.weight ??= new ShipWeight();
    const flown = !scriptedHull && (state === 'space' || state === 'warp') && flightInput;
    weight.update(dt, flown ? { yaw, pitch, push: flown.push || 0, kick: flown.kick || 0, work: flown.work || 0, speed, air: smoothAir(air),
      strafe: flown.strafeCommand || 0, lift: flown.liftCommand || 0 } : undefined);
    this.lookYaw += (-yaw * .018 - this.lookYaw) * response;
    this.lookPitch += (-pitch * .014 - throttleInput * .005 - this.lookPitch) * response;
    this.roll = weight.roll.x;
    const slipX = THREE.MathUtils.clamp(flightInput?.slipX || 0, -1, 1);
    const slipY = THREE.MathUtils.clamp(flightInput?.slipY || 0, -1, 1);
    this.slipOffsetX = THREE.MathUtils.lerp(this.slipOffsetX ?? 0, -.62 * slipX, response);
    this.slipOffsetY = THREE.MathUtils.lerp(this.slipOffsetY ?? 0, -.42 * slipY, response);

    // smQuat is now the passive frame anchor. All visible lag is a bounded
    // local offset below, so it cannot feed back into the navigation state.
    this.smQuat.copy(nav.quat);
    _sf.set(0, 0, -1).applyQuaternion(nav.quat);   // forward
    _su.set(0, 1, 0).applyQuaternion(nav.quat);
    this.thrustPose = this.thrustPose ?? 0;
    const driveThrust = Math.max(boost, warp * 1.12, Math.max(0, throttleInput) * 0.28);
    this.thrustPose += (driveThrust - this.thrustPose) * (1 - Math.exp(-dt * 5.2));
    // Keep the neutral eye shared with takeoff, view changes and terrain following.
    const rumbleT = this.animT ?? 0;
    const rumbleAmp = Math.max(0, this.thrustPose - 0.35) * .006;
    // Ease the flight-only offsets in after takeoff releases the authored hull.
    const formation = THREE.MathUtils.smootherstep(this.flightFormationBlend ?? 1, 0, 1);
    if (state === 'space' && this.flightFormationBlend < 1) {
      this.flightFormationBlend = Math.min(1, this.flightFormationBlend + dt / this.formationTime);
      if (this.flightFormationBlend >= 1) this.formationTime = 0.48;
    }
    _sv.copy(_sf).multiplyScalar(CHASE_MOUNT_Z + (this.thrustPose * 1.4 + weight.run.x) * formation)
      .addScaledVector(_su, -CHASE_MOUNT_Y + (-this.thrustPose * 0.14 + Math.sin(rumbleT * 43.0) * rumbleAmp) * formation);
    _sr.set(1, 0, 0).applyQuaternion(nav.quat);
    _sv.addScaledVector(_sr, (weight.side.x + this.slipOffsetX + Math.sin(rumbleT * 37.0) * rumbleAmp) * formation)
      .addScaledVector(_su, (weight.rise.x + this.slipOffsetY) * formation);
    // Start cinematic: slide in from off-screen until the offset decays to 0.
    if (this.introOffset) {
      _sv.addScaledVector(_sr, this.introOffset.x)
        .addScaledVector(_su, this.introOffset.y)
        .addScaledVector(_sf, this.introOffset.z);
    }
    const formQuat = _sq2.copy(nav.quat)
      .multiply(_sq.setFromAxisAngle(Y, weight.yaw.x * formation))
      .multiply(_sq.setFromAxisAngle(X, weight.pitch.x * formation))
      .multiply(_sq.setFromAxisAngle(_sr.set(0, 0, 1), this.roll * formation));

    if (scriptedHull) {
      // During landing and liftoff the hull follows an authored planet-local
      // trajectory in universe space while the camera rides cockpit or chase.
      this.group.position.copy(this.landingPose.posUniv).sub(nav.pos);
      this.group.quaternion.copy(this.landingPose.quat);
    } else if (this.parkedPosUniv && this.parkAmt > 0.002) {
      // glide between flying formation and the landing/hover anchor
      _sp.copy(this.parkedPosUniv).sub(nav.pos);      // camera-relative pad
      if (this.hoverMode && !this.suppressHoverSway && state === 'walk') {
        const hoverBob = Math.sin((this.animT ?? 0) * 1.9) * 0.055;
        _su.set(0, 1, 0).applyQuaternion(this.parkedQuat);
        _sp.addScaledVector(_su, hoverBob);
      }
      const e = this.parkAmt * this.parkAmt * (3 - 2 * this.parkAmt);
      this.group.position.lerpVectors(_sv, _sp, e);
      this.group.quaternion.copy(formQuat).slerp(this.parkedQuat, e);
    } else {
      this.group.position.copy(_sv);
      this.group.quaternion.copy(formQuat);
    }

    this.lastInput = flightInput;
    this.ext?.jets?.update(dt, flightInput,
      state === 'space' && !flightInput?.folding && !scriptedHull && !this.hoverMode);
    const effectiveBoost = this.hoverMode || (scriptedHull && !this.onFlightDeck) ? Math.max(boost, this.scriptIdle ?? 0.34) : boost;
    this.updateEngineFx(dt, warp, Number.isFinite(flightInput?.berthSpeed) ? (flightInput.berthBoost || 0) : effectiveBoost);
    this.updateGear(dt);
    this.updateMotion(dt, state, state === 'warp' || warp > 0.05 || boost > 0.6);
    this.flow?.update(dt, state === 'space' ? flightInput : null, this.sweepAngle);
    this.updateMotes(dt, state === 'space' ? flightInput : null);
    this.plasma?.update(dt, state === 'space' ? flightInput : null);
    this.wake?.update(dt, state === 'space' ? flightInput?.voyage : null, flightInput?.lens, this.sweepAngle);
    // the cabin probes are baked in ship space: turn them with the hull,
    // and publish live ship-up / ship-forward vectors for cockpit window light.
    shipAmbient.uShipUpWorld.value.set(0, 1, 0).applyQuaternion(this.group.quaternion);
    shipAmbient.uShipFwdWorld.value.set(0, 0, -1).applyQuaternion(this.group.quaternion);
    if (this.probes) {
      _probeEuler.setFromQuaternion(_sq.copy(this.group.quaternion).invert());
      for (const material of this.cabinMaterials) material.envMapRotation.copy(_probeEuler);
      for (const material of this.cockpitMaterials) material.envMapRotation.copy(_probeEuler);
      for (const material of this.rampMaterials) material.envMapRotation.copy(_probeEuler);
      this.group.updateMatrixWorld();
      probeFrame.uWorldToShip.value.copy(this.group.matrixWorld).invert();
    }

    // Sun-shadow cadence: live while flying; while parked the hull cannot
    // move under its own power, so the map re-renders only often enough to
    // track the planet's slow rotation (the parked ship still gets crisp
    // self-shadowing, software rasterisers get three fewer ship passes).
    if (this.sun) {
      // live while the hull can actually move (flight states, the landing
      // descent, or an interior walk mid-flight); frozen + periodic refresh
      // once it is parked on a pad
      const flying = ['space', 'warp', 'takeoff', 'landing'].includes(state)
        || (state === 'shipwalk' && !this.parkedPosUniv);
      if (this.sun.shadow.autoUpdate !== flying) {
        this.sun.shadow.autoUpdate = flying;
        this.sun.shadow.needsUpdate = true;
      } else if (!flying && this.frameNo % 90 === 0) {
        this.sun.shadow.needsUpdate = true;
      }
    }
  }
}
const _sq2 = new THREE.Quaternion();
const _gq = new THREE.Quaternion();
const _gz = new THREE.Vector3(0, 0, 1);
const _sv2 = new THREE.Vector2();
const _probeEuler = new THREE.Euler();
const _sp = new THREE.Vector3();

// ============================================================================
// Twin energy cannons. Bolts live in universe coordinates and are packed into
// one instanced draw each frame, so holding LMB does not allocate meshes or
// create a draw call per projectile.
// ============================================================================

const _weaponForward = new THREE.Vector3();
const _weaponRight = new THREE.Vector3();
const _weaponUp = new THREE.Vector3();
const _weaponPos = new THREE.Vector3();
const _weaponDir = new THREE.Vector3();
const _weaponQuat = new THREE.Quaternion();
const _weaponScale = new THREE.Vector3();
const _weaponMatrix = new THREE.Matrix4();
const WEAPON_AXIS = new THREE.Vector3(0, 0, 1);

export class ShipWeapons {
  constructor(scene, maxBolts = 40) {
    this.maxBolts = maxBolts;
    this.cursor = 0;
    this.shotsFired = 0;
    this.bolts = Array.from({ length: maxBolts }, () => ({
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      life: 0,
      maxLife: 1,
      length: 1,
    }));

    // A short, needle-like tracer reads as a projectile. The previous tapered
    // cylinder could stretch to almost 100 m and looked like an energy cone.
    const glowGeometry = new THREE.BoxGeometry(0.12, 0.12, 3.4);
    const glowMaterial = new THREE.MeshBasicMaterial({
      color: 0x32dfff,
      transparent: true,
      opacity: 0.62,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.glowMesh = new THREE.InstancedMesh(glowGeometry, glowMaterial, maxBolts);
    this.glowMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.glowMesh.frustumCulled = false;
    this.glowMesh.renderOrder = 4;
    this.glowMesh.count = 0;
    scene.add(this.glowMesh);

    const coreGeometry = new THREE.BoxGeometry(0.035, 0.035, 2.8);
    const coreMaterial = new THREE.MeshBasicMaterial({
      color: 0xf4feff,
      transparent: true,
      opacity: 0.98,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.coreMesh = new THREE.InstancedMesh(coreGeometry, coreMaterial, maxBolts);
    this.coreMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.coreMesh.frustumCulled = false;
    this.coreMesh.renderOrder = 5;
    this.coreMesh.count = 0;
    scene.add(this.coreMesh);
  }

  fire(nav, speedScale, ship, weaponPower = 1) {
    // Bind the hardpoints to the rendered ship, including its smoothing, bank
    // and acceleration lunge. Universe position = camera + relative ship pose.
    const shipQuat = ship?.group?.quaternion || nav.quat;
    _weaponForward.set(0, 0, -1).applyQuaternion(shipQuat).normalize();
    _weaponRight.set(1, 0, 0).applyQuaternion(shipQuat).normalize();
    _weaponUp.set(0, 1, 0).applyQuaternion(shipQuat).normalize();
    _weaponPos.copy(nav.pos);
    if (ship?.group) _weaponPos.add(ship.group.position);
    const muzzleSpeed = Math.max(780, speedScale * 10.5) * weaponPower;

    // The HALCYON's named wing hardpoints win when present; the legacy
    // formation-relative offsets stay as the fallback.
    const hardpoints = ship?.hardpoints;
    if (Array.isArray(hardpoints) && hardpoints.length === 2) {
      for (let i = 0; i < 2; i++) {
        const bolt = this.bolts[this.cursor];
        this.cursor = (this.cursor + 1) % this.maxBolts;
        hardpoints[i].updateWorldMatrix(true, false);
        bolt.pos.copy(_weaponPos)
          .add(_weaponDir.setFromMatrixPosition(hardpoints[i].matrixWorld));
        bolt.vel.copy(nav.vel).addScaledVector(_weaponForward, muzzleSpeed);
        bolt.life = bolt.maxLife = 1.65 * Math.max(.65, weaponPower);
        bolt.length = THREE.MathUtils.clamp(muzzleSpeed * 0.0018, 1.0, 2.4);
      }
      this.shotsFired++;
      return;
    }
    // The rebuilt hull's paired emitters sit just inboard of the wingtips.
    _weaponPos.addScaledVector(_weaponForward, 1.35).addScaledVector(_weaponUp, -0.15);

    for (const side of [-1, 1]) {
      const bolt = this.bolts[this.cursor];
      this.cursor = (this.cursor + 1) % this.maxBolts;
      bolt.pos.copy(_weaponPos).addScaledVector(_weaponRight, side * 2.5);
      bolt.vel.copy(nav.vel).addScaledVector(_weaponForward, muzzleSpeed);
      bolt.life = bolt.maxLife = 1.65 * Math.max(.65, weaponPower);
      bolt.length = THREE.MathUtils.clamp(muzzleSpeed * 0.0018, 1.0, 2.4);
    }
    this.shotsFired++;
  }

  update(dt, nav, planet = null) {
    let active = 0;
    for (const bolt of this.bolts) {
      if (bolt.life <= 0) continue;
      bolt.life -= dt;
      if (bolt.life <= 0) continue;
      bolt.pos.addScaledVector(bolt.vel, dt);
      if (planet) {
        _weaponPos.copy(bolt.pos).sub(planet.posUniv);
        // Cheap ocean/core interception only. Sampling procedural terrain for
        // every projectile at 60 fps would cost more than the weapon itself.
        if (_weaponPos.length() <= planet.R + Math.max(0, planet.seaLevel || 0)) {
          bolt.life = 0;
          continue;
        }
      }
      _weaponPos.copy(bolt.pos).sub(nav.pos);
      _weaponDir.copy(bolt.vel).normalize();
      _weaponQuat.setFromUnitVectors(WEAPON_AXIS, _weaponDir);
      const fade = THREE.MathUtils.clamp(bolt.life / 0.16, 0, 1);
      _weaponScale.set(fade, fade, bolt.length);
      _weaponMatrix.compose(_weaponPos, _weaponQuat, _weaponScale);
      this.glowMesh.setMatrixAt(active, _weaponMatrix);
      this.coreMesh.setMatrixAt(active++, _weaponMatrix);
    }
    this.glowMesh.count = active;
    this.coreMesh.count = active;
    if (active) {
      this.glowMesh.instanceMatrix.needsUpdate = true;
      this.coreMesh.instanceMatrix.needsUpdate = true;
    }
    return active;
  }
}
