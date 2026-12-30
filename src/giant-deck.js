import * as THREE from 'three';
import { makeRng } from './rng.js';
import { ringShadowUniforms } from './rings.js';
import { webgpuPort } from './webgpu/registry.js';
import { HUES, JET_CELLS, TONES } from './giant-climate.js';
import { GIANT_VORTICES } from './giant-weather.js';

// A single 128 KiB periodic lattice for every giant, including their near
// volumes. Local billows still use the more expensive lite cloud noise.
let lattice;
export function weatherTexture() {
  if (!lattice) {
    const rng = makeRng('giant:weather-lattice');
    const data = new Uint8Array(32 * 32 * 32 * 4);
    for (let i = 0; i < data.length; i++) data[i] = Math.floor(rng() * 256);
    lattice = new THREE.Data3DTexture(data, 32, 32, 32);
    lattice.name = 'giant.circulation';
    lattice.minFilter = lattice.magFilter = THREE.LinearFilter;
    lattice.wrapS = lattice.wrapT = lattice.wrapR = THREE.RepeatWrapping;
    lattice.needsUpdate = true;
  }
  return lattice;
}

// The bands of this one world and the colours of its clouds, as the shaders read them.
const half = (data, width, height, name) => {
  const texture = new THREE.DataTexture(Uint16Array.from(data, THREE.DataUtils.toHalfFloat), width, height, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.name = name; texture.minFilter = texture.magFilter = THREE.LinearFilter; texture.needsUpdate = true;
  return texture;
};
export function bandTexture({ table, hue }) {
  const data = new Float32Array(JET_CELLS * 8); data.set(table);
  hue.forEach((h, i) => { data[(JET_CELLS + i) * 4] = h; });
  return half(data, JET_CELLS, 2, 'giant.bands');
}

export const paletteTexture = ({ palette }) => half(palette, TONES, HUES, 'giant.palette');

export function makeGiantDeck(giant, fadeIn) {
  const env = giant.environment;
  const uniforms = {
    ...ringShadowUniforms(),
    uRadius: { value: giant.R }, uIce: { value: env.ice ? 1 : 0 },
    uSeed: { value: env.seed }, uPhase: { value: env.phase }, uAppear: { value: giant.appear },
    uEye: { value: new THREE.Vector3() }, uPattern: { value: weatherTexture() },
    uSunA: { value: giant.sunDirLocal }, uSunB: { value: new THREE.Vector3() },
    uFluxA: { value: new THREE.Color() }, uFluxB: { value: new THREE.Color(0) },
    uProfile: { value: env.weather.profile }, uDrift: { value: env.weather.drift },
    uOcculter: { value: new THREE.Vector4(0, 0, 0, 0) }, uStarSize: { value: new THREE.Vector2(.005, .005) },
  };
  const { climate } = env, looks = new Float32Array(GIANT_VORTICES * 4);
  Object.assign(uniforms, {
    uMap: { value: null }, uGale: { value: null }, uKnown: { value: 0 }, uDrawn: { value: climate.deform },
    uBands: { value: bandTexture(climate) }, uPalette: { value: paletteTexture(climate) },
    uVeil: { value: new THREE.Vector4(...climate.veilTint, climate.veil) }, uEmber: { value: new THREE.Vector4(...climate.ember, 0) },
    uContrast: { value: climate.contrast }, uSprays: { value: climate.sprays }, uLooks: { value: looks },
  });
  env.weather.storms.forEach((v, i) => {
    looks.set(v.look, i * 4);
    uniforms['uCenter' + i] = { value: v.center };
    uniforms['uShape' + i] = { value: v.shape };
  });
  const material = new THREE.ShaderMaterial({ uniforms, transparent: fadeIn });
  webgpuPort('gas-giant')?.(material);
  return material;
}

export function updateGiantLighting(giant) {
  const u = giant.terrainMaterial.uniforms;
  const [a, b] = giant.stellarLightField?.sources ?? [];
  if (a) u.uFluxA.value.copy(a.colorValue).multiplyScalar(a.irradianceFraction ?? 1);
  else u.uFluxA.value.setRGB(1, 1, 1);
  if (b) {
    u.uSunB.value.copy(b.localDirection);
    u.uFluxB.value.copy(b.colorValue).multiplyScalar(b.irradianceFraction ?? 0);
  } else u.uFluxB.value.setRGB(0, 0, 0);
  u.uStarSize.value.set((a?.radius || 0) / (a?.distance || 1), (b?.radius || 0) / (b?.distance || 1));
}
