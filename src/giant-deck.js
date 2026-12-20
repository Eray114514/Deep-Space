import * as THREE from 'three';
import { makeRng } from './rng.js';
import { RING_SHADOW_GLSL, ringShadowUniforms } from './rings.js';
import { weatherFunctions, weatherUniformsGLSL } from './giant-cloud-belts.js';
import { webgpuPort } from './webgpu/registry.js';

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

const vertexShader = /* glsl */`
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vLocal, vSight;
void main() {
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  vLocal = position;
  vSight = mvPosition.xyz * mat3(modelViewMatrix);
  gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
}
`;

const fragmentShader = /* glsl */`
#include <common>
#include <logdepthbuf_pars_fragment>
varying vec3 vLocal, vSight;
${weatherUniformsGLSL}
${RING_SHADOW_GLSL}
${weatherFunctions(false)}
void main() {
  #include <logdepthbuf_fragment>
  vec3 d = normalize(vLocal);
  vec3 ray = normalize(vSight);
  float footprint = max(length(dFdx(d)), length(dFdy(d)));
  Deck deck = weatherDeck(d, footprint);
  vec3 color = remoteCloud(d, ray, deck.color);
  gl_FragColor = vec4(color * (giantSun(d * (1.0 + deck.height), ray, footprint) + vec3(0.008))
    + deckOval(d, ray, footprint), uAppear);
}
`;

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
  env.weather.storms.forEach((v, i) => {
    uniforms['uCenter' + i] = { value: v.center };
    uniforms['uShape' + i] = { value: v.shape };
  });
  const material = new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, transparent: fadeIn });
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
