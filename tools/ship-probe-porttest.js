// Exercise the actual WebGL shader injection chain without a browser or assets.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createSurfaceLibrary, shipAmbient } from '../src/halcyon/ship/surfaces.js';
import { applyInteriorIrradiance } from '../src/halcyon/gfx/interior-irradiance.js';
import { applyProbeParallax, probeFrame } from '../src/halcyon/gfx/probe-parallax.js';
import { portStandardMaterial } from '../src/webgpu/world/standard-wgsl.js';
import { shipFinish } from '../src/webgpu/world/materials/ship-finish-chunks.js';
import { skinFunctions } from '../src/halcyon/ship/skin.js';

const resolve = createSurfaceLibrary();
function inject(material) {
  const lib = material.isMeshPhysicalMaterial ? THREE.ShaderLib.physical : THREE.ShaderLib.standard;
  const shader = { vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader, uniforms: {} };
  material.onBeforeCompile(shader);
  assert.match(shader.vertexShader, /vShipPaint = aPaint\.rgb/);
  assert.match(shader.fragmentShader, /roughnessFactor = clamp\(roughnessFactor \+ finishRough/);
  assert.doesNotMatch(shader.fragmentShader, /iblIrradiance|textureCubeUV|ENVMAP_TYPE_CUBE_UV/);
  return shader;
}

// Only the diffuse environment term gets the resin scale. Preserve both the
// light map and the clearcoat specular contribution in three's live chunk.
const paint = new THREE.MeshStandardMaterial({ name: 'carbon-laminate' });
for (const wing of [false, true]) {
  const { fragmentShader, uniforms } = inject(resolve(paint, wing));
  assert.equal(uniforms.uBerthLight, shipAmbient.uBerthLight);
  assert.match(fragmentShader, /berthRadiance\(p, cr, material.clearcoatRoughness\)/);
  assert.match(fragmentShader, /reflectedLight.indirectSpecular \*= visibleSky/);
  assert.match(fragmentShader, /irradiance \+= 0\.1310 \* getIBLIrradiance\( geometryNormal \)/);
  assert.match(fragmentShader, /irradiance \+= lightMapIrradiance/);
  assert.match(fragmentShader, /clearcoatRadiance \+= getIBLRadiance/);
  assert.match(fragmentShader, /material\.specularF90 = 0\.08/);
  assert.match(fragmentShader, /clearcoatSpecularIndirect = hullBounce/);
}

// Plates and tiles tilt the normal before the clearcoat copies it, in both
// languages. The generated WGSL must not keep any GLSL declarations.
THREE.TextureLoader.prototype.load = () => new THREE.Texture();   // no DOM here
const belly = inject(resolve(new THREE.MeshStandardMaterial({ name: 'hot-ceramic' }))).fragmentShader;
for (const code of [belly, Object.values(shipFinish({ tint: 0, grime: 0, rough: 0, noise: 0, panels: 1, plates: 1, tiles: true })).join('\n')]) {
  assert.match(code, /laidTile = shipTiles\(vShipPos, skinN, footprint\) \* under/);
  assert.match(code, /normal = shipTilt\(-vViewPosition, normal, vShipPos, shipSlope\);\s*nonPerturbedNormal = normal;/);
}
for (const name of ['shipPlateSlope', 'shipTiles', 'shipTilt']) {
  assert.match(skinFunctions(false), new RegExp('vec[34] ' + name + '\\('));
  assert.match(skinFunctions(true), new RegExp('fn ' + name + '\\('));
}
assert.doesNotMatch(skinFunctions(true), /\b(float|vec[234]) \w+|\bvec[234]\(/);

const panel = resolve(new THREE.MeshStandardMaterial({ name: 'service-ink' }));
assert.match(inject(panel).fragmentShader, /#include <lights_fragment_maps>/);
assert.match(THREE.ShaderChunk.envmap_common_pars_fragment, /uniform samplerCube envMap/);
const keys = new Set();
for (const zone of ['cockpit', 'cabin']) {
  const material = applyProbeParallax(applyInteriorIrradiance(panel.clone()), zone);
  keys.add(material.customProgramCacheKey());
  const { vertexShader, fragmentShader, uniforms } = inject(material);
  assert.doesNotMatch(fragmentShader, /berthRadiance|uBerthLight|shipTilt/);
  assert.equal(uniforms.uWorldToShip, probeFrame.uWorldToShip);
  assert.equal(uniforms.uProbeSky, shipAmbient.uShipWinSky);
  material.envMap = new THREE.CubeTexture();
  assert.equal(uniforms.uProbeCubeX.value, -1);
  material.envMap.isRenderTargetTexture = true;
  assert.equal(uniforms.uProbeCubeX.value, 1);
  assert.match(vertexShader, /vProbeWorld = /);
  assert.match(fragmentShader, /vCabinIrradiance \* uCabinIndirect/);
  assert.match(fragmentShader, /probeCubeDir\(probeLocalDir\(worldNormal\)\), ENVMAP_MAX_LOD/);
  assert.match(fragmentShader, /return probeRadiance\(reflectVec, roughness\)/);
  assert.match(fragmentShader, /textureLod\(envMap, probeCubeDir\(sampleDir\), roughnessToMip\(roughness\)\)/);
  assert.match(fragmentShader, /vec3 getAnisotropyBentNormal/);
  assert.doesNotMatch(fragmentShader, /envMapRotation|#include <envmap_physical_pars_fragment>/);
  assert.equal(fragmentShader.includes('fromCentre.z'), zone === 'cockpit');
}
assert.equal(keys.size, 2);

// Destination streaming can add or remove a map after the initial port.
// Force shader generation for each layout rather than just inspecting metadata.
for (const sheen of [0, 0.6]) {
  for (const environment of [true, false]) {
    const material = portStandardMaterial(new THREE.MeshPhysicalMaterial({ sheen }), environment);
    const port = material.userData.wgslWorld;
    for (const map of [null, new THREE.Texture(), null]) {
      material.map = map;
      const code = port.code;
      assert.equal(code.includes('var map: texture_2d<f32>'), !!map);
      assert.equal(code.includes('var envMap: texture_cube<f32>'), environment);
      for (const slot of port.textures) {
        const type = slot.uniform === 'envMap' ? 'cube' : '2d';
        assert.equal(slot.kind ?? '2d', type);
        assert.ok(code.includes(`@binding(${slot.binding}) var ${slot.uniform}: texture_${type}<f32>`));
      }
    }
  }
}
console.log('PASS: HALCYON coated paint, cabin irradiance and box-projected PMREM hooks');
