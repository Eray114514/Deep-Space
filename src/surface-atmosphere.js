import * as THREE from 'three';
import { namespacedAtmosphereUniforms } from './atmosphere-uniforms.js';
import { stellarOcclusionUniforms, bindStellarOcclusion } from './stellar-occlusion.js';
import { ringShadowUniforms, bindRingShadow } from './rings.js';
import { STARLIGHT } from './atmosphere-radiometry.js';
import { SUN_HEIGHTS, skyOnLand } from './sky-on-land.js';
const preparedSurfaces = new WeakSet();
let _fallbackMacroTex = null;
function fallbackMacroTerrainTexture() {
  if (!_fallbackMacroTex) {
    _fallbackMacroTex = new THREE.DataTexture(new Uint8Array([0, 128, 0, 255]), 1, 1);
    _fallbackMacroTex.colorSpace = THREE.NoColorSpace;
    _fallbackMacroTex.needsUpdate = true;
  }
  return _fallbackMacroTex;
}

function bindMacroTerrainUniforms(uniforms, planet) {
  if (!uniforms?.uMacroTerrainMap) return;
  uniforms.uMacroBodyR.value = planet?.R || 0;
  if (planet?.weatherField?.synoptic && planet.cloudWeatherHiTex) {
    uniforms.uMacroTerrainMap.value = planet.cloudWeatherHiTex;
    uniforms.uMacroTerrainRange.value = planet.weatherField.surfaceRangeMeters || 0;
  } else if (planet?.macroReliefTex) {
    uniforms.uMacroTerrainMap.value = planet.macroReliefTex;
    uniforms.uMacroTerrainRange.value = planet.macroReliefRange || 0;
  } else {
    uniforms.uMacroTerrainMap.value = fallbackMacroTerrainTexture();
    uniforms.uMacroTerrainRange.value = 0;
  }
}

// Light of a body seen from elsewhere. `planet.ownSun` is false only for the
// one underfoot, which the scene's lamps, fill and fog are set up for.
function ownLightUniforms() {
  return {
    uOwnSun: { value: 0 },
    uOwnStar0: { value: new THREE.Color(0, 0, 0) },
    uOwnStar1: { value: new THREE.Color(0, 0, 0) },
    uOwnRegolith: { value: 0 },
    uOwnShine: { value: new THREE.Color(0, 0, 0) },
    uOwnShineDir: { value: new THREE.Vector3(0, 1, 0) },
    uOwnFill: { value: 0 },
    uOwnDust: { value: new THREE.Vector3() },
    uOwnForward: { value: 0 },
    air_uTables: { value: 0 },
    uSkyOnLand: { value: Array.from({ length: SUN_HEIGHTS * 3 }, () => new THREE.Vector4()) },
  };
}

function bindOwnLight(uniforms, planet) {
  uniforms.uOwnSun.value = planet.ownSun ? 1 : 0;
  if (!planet.ownSun) return;
  const field = planet.stellarLightField;
  const scale = (field?.radianceScale ?? 3.2) * planet.starFade;
  for (let i = 0; i < 2; i++) {
    const source = field?.sources[i], star = uniforms['uOwnStar' + i].value;
    if (source) star.copy(source.colorValue).multiplyScalar(scale * (source.irradianceFraction ?? 1));
    else star.setRGB(0, 0, 0);
  }
  uniforms.uOwnRegolith.value = planet.regolith * planet.aloft;
  // With air the sky takes over from the fill on the way down.
  uniforms.uOwnFill.value = STARLIGHT * (planet.atmoMesh ? planet.aloft : 1);
  uniforms.uOwnShine.value.copy(planet.planetshine.color).multiplyScalar(planet.aloft);
  uniforms.uOwnShineDir.value.copy(planet.planetshine.directionLocal);
}

// Air of a body the atmosphere pass is not drawing: the recipe of its shell,
// evaluated in closed form instead of from the pass's tables. A body that gets
// atmosphereTransportUniforms of its own leaves this path by itself.
function bindOwnAir(uniforms, planet) {
  const shell = planet.ownSun && planet.atmoMesh?.material.uniforms;
  uniforms.air_uTables.value = 0;
  uniforms.air_uEnabled.value = shell ? 1 : 0;
  for (let i = 0; i < 2; i++) {
    const source = planet.stellarLightField?.sources[i];
    uniforms['air_uSunEnergy' + i].value = source?.irradianceFraction ?? 0;
    if (!source) continue;
    uniforms['air_uSunDirection' + i].value = source.localDirection;
    uniforms['air_uSunColor' + i].value = source.colorValue;
  }
  if (!shell) return;
  for (const [name, uniform] of Object.entries(shell)) {
    if (uniforms['air_' + name]) uniforms['air_' + name].value = uniform.value;
  }
  const density = shell.uDensityScale.value * shell.density.value;
  uniforms.air_uDensityScale.value = density;
  uniforms.air_uMultipleEnabled.value = 0;
  uniforms.air_uMoonEnergy.value = uniforms.air_uNightSkyEnergy.value = 0;
  uniforms.air_uGroundAlbedo.value = planet.meanAlbedo;
  uniforms.uOwnDust.value.copy(shell.uBetaMieScatter.value).multiplyScalar(density);
  uniforms.uOwnForward.value = shell.uMieAsymmetry.value;
}

function surfaceMediumUniforms(material, planet) {
  if (!material.userData.surfaceMedium) {
    const uniforms = {
      ...namespacedAtmosphereUniforms(),
      ...stellarOcclusionUniforms(),
      ...ringShadowUniforms(),
      uSurfaceCloudEnabled: { value: 1 },
      uSurfaceDepthOnly: { value: 0 },
      ...ownLightUniforms(),
      uSurfaceViewToLocal: { value: new THREE.Matrix3() },
      uMacroTerrainMap: { value: fallbackMacroTerrainTexture() },
      uMacroTerrainRange: { value: 0 },
      uMacroBodyR: { value: planet?.R || 0 },
    };
    bindMacroTerrainUniforms(uniforms, planet);
    bindRingShadow(uniforms, planet);
    material.userData.surfaceMedium = uniforms;
  }
  return material.userData.surfaceMedium;
}

// Register the receiver and draw binder before the first compile. Three calls
// material.onBeforeRender BEFORE compiling a cold material, so installation in
// onBeforeCompile is too late for the first receiver-depth draw's screen mode.
// Uniforms stay lazy: a planet's material predates its published cloud textures.
export function prepareSurfaceAtmosphere(material, planet) {
  if (!preparedSurfaces.has(material)) {
    const rotation = new THREE.Matrix4();
    const previous = material.onBeforeRender;
    let lastPassFrame = -1;
    let lastPassCamera = null;
    let lastPassTarget = null;
    let lastOccluders = null;
    material.onBeforeRender = function (renderer, scene, camera, geometry, object, group, passToken) {
      previous?.apply(this, arguments);
      const renderInfo = renderer?.info?.render;
      const currentTarget = typeof renderer?.getRenderTarget === 'function'
        ? renderer.getRenderTarget() : null;
      // WebGLRenderer increments render.frame. Native WGSL passes can also
      // render the same camera and target twice without a three render call.
      const passFrame = passToken ?? renderInfo?.frame;
      if (passFrame !== undefined && (passToken !== undefined || renderInfo?.calls > 0)
        && passFrame === lastPassFrame
        && camera === lastPassCamera
        && currentTarget === lastPassTarget
        && planet.stellarOccluders === lastOccluders
        && material.userData.surfaceMedium) {
        return;
      }
      const uniforms = surfaceMediumUniforms(material, planet);
      rotation.makeRotationFromQuaternion(planet._invFrame).multiply(camera.matrixWorld);
      uniforms.uSurfaceViewToLocal.value.setFromMatrix4(rotation);
      bindStellarOcclusion(uniforms, planet, material);
      bindRingShadow(uniforms, planet);
      bindMacroTerrainUniforms(uniforms, planet);
      const air = planet.atmosphereTransportUniforms;
      if (air) {
        for (const [name, uniform] of Object.entries(air)) {
          if (uniforms['air_' + name]) uniforms['air_' + name].value = uniform.value;
        }
        uniforms.air_uTables.value = 1;
      } else bindOwnAir(uniforms, planet);
      bindOwnLight(uniforms, planet);
      if (uniforms.air_uEnabled.value > 0.5) uniforms.uSkyOnLand.value = skyOnLand(planet, !planet.ownSun);
      if (renderInfo) {
        lastPassFrame = passFrame;
        lastPassCamera = camera;
        lastPassTarget = currentTarget;
        lastOccluders = planet.stellarOccluders;
      }
    };
    preparedSurfaces.add(material);
  }
  return material;
}

// Bind shared solar transmission, macro relief shadow, directional sky irradiance,
// and physical water sky/cloud reflection to world surfaces.
export function installSurfaceAtmosphere(material, planet, shader) {
  prepareSurfaceAtmosphere(material, planet);
  Object.assign(shader.uniforms, surfaceMediumUniforms(material, planet));
}
