import * as THREE from 'three';
import { webgpuPort } from './webgpu/registry.js';
import { makeRng } from './rng.js';
import { getSharedPmremGenerator } from './shared-pmrem.js';

const PI2 = Math.PI * 2;

function hash3(x, y, z, seed) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263)
    ^ Math.imul(z | 0, 2147483647) ^ seed;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function fade(t) { return t * t * t * (t * (t * 6 - 15) + 10); }
function mix(a, b, t) { return a + (b - a) * t; }

function noise3(x, y, z, seed) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = fade(x - ix), fy = fade(y - iy), fz = fade(z - iz);
  const x00 = mix(hash3(ix, iy, iz, seed), hash3(ix + 1, iy, iz, seed), fx);
  const x10 = mix(hash3(ix, iy + 1, iz, seed), hash3(ix + 1, iy + 1, iz, seed), fx);
  const x01 = mix(hash3(ix, iy, iz + 1, seed), hash3(ix + 1, iy, iz + 1, seed), fx);
  const x11 = mix(hash3(ix, iy + 1, iz + 1, seed), hash3(ix + 1, iy + 1, iz + 1, seed), fx);
  return mix(mix(x00, x10, fy), mix(x01, x11, fy), fz);
}

function fbm3(x, y, z, seed, octaves = 4) {
  let value = 0, amplitude = 0.56, norm = 0;
  for (let octave = 0; octave < octaves; octave++) {
    value += noise3(x, y, z, seed + octave * 1013) * amplitude;
    norm += amplitude;
    x = x * 2.03 + 7.1;
    y = y * 2.03 - 4.7;
    z = z * 2.03 + 2.9;
    amplitude *= 0.48;
  }
  return value / norm;
}

function seedInt(seed) {
  let h = 2166136261;
  for (const c of String(seed)) {
    h ^= c.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return h | 0;
}

function fingerprint(values) {
  let hash = 2166136261;
  const stride = Math.max(4, Math.floor(values.length / 8192 / 4) * 4);
  for (let i = 0; i < values.length; i += stride) {
    hash ^= Math.round(Math.min(1, values[i]) * 65535);
    hash = Math.imul(hash, 16777619);
    hash ^= Math.round(Math.min(1, values[i + 1]) * 65535);
    hash = Math.imul(hash, 16777619);
    hash ^= Math.round(Math.min(1, values[i + 2]) * 65535);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function generateSpaceRadianceData(seed, width = 512, height = Math.round(width / 2)) {
  const data = new Float32Array(width * height * 4);
  const rand = makeRng(`${seed}:space-radiance:v2`);
  const nSeed = seedInt(`${seed}:space-radiance:v2`);
  const plane = new THREE.Vector3((rand() - 0.5) * 0.36, 1, (rand() - 0.5) * 0.36).normalize();
  const coreDir = new THREE.Vector3(rand() - 0.5, 0, rand() - 0.5).normalize();
  const tintShift = rand();
  let total = 0, totalBand = 0, totalOutside = 0, bandSamples = 0, outsideSamples = 0;
  let minLuma = Infinity, maxLuma = 0;

  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    const latitude = (v - 0.5) * Math.PI;
    const cosLat = Math.cos(latitude);
    for (let x = 0; x < width; x++) {
      const longitude = ((x + 0.5) / width - 0.5) * PI2;
      const dx = Math.cos(longitude) * cosLat;
      const dy = Math.sin(latitude);
      const dz = Math.sin(longitude) * cosLat;

      const low = fbm3(dx * 1.65 + 4.2, dy * 1.65 - 1.8, dz * 1.65 + 8.3, nSeed, 4);
      const warp = (fbm3(dx * 3.4 - 5.4, dy * 3.4 + 9.7, dz * 3.4 + 1.2,
        nSeed ^ 0x6ac1e743, 3) - 0.5) * 0.16;
      const signedPlane = dx * plane.x + dy * plane.y + dz * plane.z + warp;
      const absPlane = Math.abs(signedPlane);

      // Tight, crisp galactic plane — leaving the rest of the cosmos pure deep black
      const band = Math.exp(-Math.pow(absPlane / 0.082, 1.85));
      const coreAlign = Math.max(0, dx * coreDir.x + dy * coreDir.y + dz * coreDir.z);
      const bulge = 0.65 + 0.85 * Math.pow(coreAlign, 2.2);
      const floor = 0.65 + low * 0.70;
      let galaxy = 0;
      let warm = 0.32;
      if (band > 1e-6) {
        const filament = fbm3(dx * 10.5 + 17.0, dy * 10.5 - 2.0, dz * 10.5 + 6.0,
          nSeed ^ 0x2c9277b5, 4);
        const fineCloud = fbm3(dx * 22.0 - 4.1, dy * 22.0 + 3.7, dz * 22.0 + 11.2,
          nSeed ^ 0x71b3d291, 3);
        // Dark interstellar dust rift slicing along the galactic equator
        const dustField = fbm3(dx * 14.5 + 2.3, dy * 14.5 - 6.1, dz * 14.5 + 8.4, nSeed ^ 0x51ed270b, 4);
        const dust = absPlane < 0.056
          ? Math.pow(1 - absPlane / 0.056, 1.5) * Math.pow(Math.max(0, dustField * 1.35 - 0.18), 1.8)
          : 0;
        const density = 0.18 + Math.pow(filament, 1.8) * 0.95 + Math.pow(fineCloud, 2.4) * 0.55;
        galaxy = band * bulge * density * Math.max(0.08, 1 - dust * 0.86);
        warm = 0.25 + 0.55 * Math.pow(coreAlign, 1.6) + 0.20 * fbm3(dx * 5.2, dy * 5.2, dz * 5.2,
          nSeed ^ 0x3141592, 3);
      }

      // True cinema deep-space black floor (~0.00014 linear -> ~0-2/255 sRGB)
      // with a restrained, high-contrast Milky Way river that never fogs the sky.
      let r = 0.00012 * floor + galaxy * (0.0058 + warm * 0.0068);
      let g = 0.00015 * floor + galaxy * (0.0056 + warm * 0.0040);
      let b = 0.00024 * floor + galaxy * (0.0094 - warm * 0.0022);
      if (tintShift > 0.5) {
        r *= 0.96; b *= 1.04;
      } else {
        r *= 1.03; b *= 0.98;
      }
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 1;
      const luma = r * 0.2126 + g * 0.7152 + b * 0.0722;
      total += luma;
      minLuma = Math.min(minLuma, luma);
      maxLuma = Math.max(maxLuma, luma);
      if (band > 0.5) { totalBand += luma; bandSamples++; }
      if (band < 0.08) { totalOutside += luma; outsideSamples++; }
    }
  }

  return {
    data,
    width,
    height,
    stats: Object.freeze({
      minLuma,
      maxLuma,
      meanLuma: total / (width * height),
      bandMeanLuma: totalBand / Math.max(1, bandSamples),
      outsideMeanLuma: totalOutside / Math.max(1, outsideSamples),
      fingerprint: fingerprint(data),
    }),
  };
}

function toHalfTexture(generated, scale = 1, floorAdd = 0, keepAlpha = false) {
  const half = new Uint16Array(generated.data.length);
  for (let i = 0; i < half.length; i += 4) {
    half[i] = THREE.DataUtils.toHalfFloat(generated.data[i] * scale + floorAdd * 0.8);
    half[i + 1] = THREE.DataUtils.toHalfFloat(generated.data[i + 1] * scale + floorAdd * 0.95);
    half[i + 2] = THREE.DataUtils.toHalfFloat(generated.data[i + 2] * scale + floorAdd * 1.25);
    half[i + 3] = THREE.DataUtils.toHalfFloat(keepAlpha ? generated.data[i + 3] : 1);
  }
  const texture = new THREE.DataTexture(
    half, generated.width, generated.height, THREE.RGBAFormat, THREE.HalfFloatType,
  );
  texture.name = scale === 1 ? 'space-radiance-equirect' : 'space-radiance-ibl-source';
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.LinearSRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

export class SpaceRadiance {
  constructor(renderer, seed, { width = 1024, visible = true } = {}) {
    const generated = generateSpaceRadianceData(seed, width, Math.round(width / 2));
    this.stats = generated.stats;
    this.texture = toHalfTexture(generated, 1, 0);
    // Keep a slightly lifted starlight-energy reflection probe for metallic hulls
    // in deep space while keeping the visible cosmic background pure velvet black.
    const iblSource = toHalfTexture(generated, 3.2, 0.0022);
    const pmrem = getSharedPmremGenerator(renderer);
    const target = pmrem.fromEquirectangular(iblSource);
    iblSource.dispose();
    this.environmentMap = target.texture;
    this.environmentMap.name = 'space-radiance-pmrem';
    this.environmentTarget = target;

    this.material = new THREE.ShaderMaterial({
      name: 'SpaceRadianceMaterial',
      uniforms: {
        uMap: { value: this.texture },
        uDim: { value: 0 },
        uSkyMode: { value: 0 },
        uLight: { value: this.texture },
        uCap: { value: this.texture },
        uPhase: { value: 0 },
        uHalo: { value: 0 },
      },
      vertexShader: /* glsl */`
        varying vec3 vDirection;
        void main() {
          vDirection = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */`
        uniform sampler2D uMap;
        uniform float uDim;
        uniform float uSkyMode;
        uniform sampler2D uLight;
        uniform sampler2D uCap;
        uniform float uPhase;
        uniform float uHalo;
        varying vec3 vDirection;
        const float RECIP_PI = 0.31830988618;
        const float RECIP_PI2 = 0.15915494309;
        vec3 plate(vec2 uv) {
          // Choose the short derivative across the longitude seam.
          vec2 dx = dFdx(uv), dy = dFdy(uv);
          dx.x -= floor(dx.x + .5);
          dy.x -= floor(dy.x + .5);
          return textureGrad(uMap, uv, dx, dy).rgb;
        }
        void main() {
          vec3 dir = normalize(vDirection);
          vec2 uv = vec2(atan(dir.z, dir.x) * RECIP_PI2 + 0.5,
            asin(clamp(dir.y, -1.0, 1.0)) * RECIP_PI + 0.5);
          vec3 radiance;
          if (uSkyMode < .5) {
            radiance = plate(uv);
          } else if (uSkyMode < 1.5) {
            vec3 c = plate(vec2(uv.x, (uv.y - .5) * (8.0 / 3.0) + .5));
            radiance = c * c * .25;
          } else {
            vec4 light = textureLod(uLight, uv, 0.0);
            float lat = (uv.y - .5) / RECIP_PI + light.a;
            float warp = .07 * (dir.z * cos(13.0 * uPhase) + dir.x * sin(13.0 * uPhase));
            float v = .5 + .85 * (lat + warp * .48);
            float w = .5 - .92 * (lat - warp - .06);
            vec3 a = plate(vec2(uv.x + uPhase, v));
            vec3 b = plate(vec2(uv.x - uPhase * .71 + .24, w));
            // Neutral plate exposure is 0.012, encoded as sqrt(4 * L).
            // Two independently moving sheets soften edge-on extinction
            // when the observer can look down on the spiral arms.
            vec3 dust = mix(a, b, .24 + uHalo * .28) / vec3(.209, .225, .238);
            // Stereographic caps preserve point shapes at both poles.
            float spin = uPhase * 6.2831853;
            vec2 p = dir.xz * (.497 / (1.0 + abs(dir.y)));
            vec2 capUV = vec2(p.x * cos(spin) - p.y * sin(spin), p.x * sin(spin) + p.y * cos(spin));
            vec3 cap = texture2D(uCap, .5 + capUV).rgb / vec3(.209, .225, .238);
            float blend = max(.94 * uHalo, smoothstep(.19, .41, abs(lat)));
            dust = mix(dust, cap, blend);
            radiance = light.rgb * dust * dust;
          }
          if (uSkyMode > .5) radiance += vec3(.00016, .0002, .00032);
          gl_FragColor = vec4(radiance * (1.0 - uDim), 1.0);
        }`,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      fog: false,
      toneMapped: true,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(5e10, 40, 24), this.material);
    this.mesh.name = 'space-radiance-background';
    this.mesh.renderOrder = -30;
    this.mesh.frustumCulled = false;
    this.mesh.visible = visible;
    // WebGPU: drawn by the WGSL world renderer (src/webgpu/world/).
    webgpuPort('space-radiance')?.(this);
  }

  setDimming(value) {
    this.material.uniforms.uDim.value = THREE.MathUtils.clamp(value, 0, 1);
  }

  setSkyView(view) {
    this.view = view;
    this.bindSkyView(view);
  }

  bindSkyView(view) {
    const u = this.material.uniforms;
    u.uSkyMode.value = view?.light ? 2 : view ? 1 : 0;
    u.uMap.value = view?.map || this.texture;
    // Both skies can be encoded in one frame. Each owns a distinct light
    // field until its stars retire. Alpha carries the latitude correction.
    if (view?.light) view.columns ||= toHalfTexture(view.light, 1, 0, true);
    u.uLight.value = view?.columns || this.texture;
    u.uCap.value = view?.cap || this.texture;
    u.uPhase.value = view?.light?.phase ?? 0;
    u.uHalo.value = view?.light?.halo ?? 0;
  }

  // Generate at most one probe per arrival in the admitted preparation
  // pass. WebGPU can refresh the target in place. WebGL only re-sizes its
  // shared scratch surfaces on allocation, and the outdoor probe may have
  // used another size since the last jump. Keep one old target for late draws.
  prepareEnvironment(renderer) {
    if (!this.view) return this.environmentMap;
    if (this.view.light) {
      if (this.probeId !== this.view.id) {
        const source = toHalfTexture(this.view.light, 1.85, .0022);
        const reusable = renderer.isWebGPURenderer ? this.discTarget : null;
        let next;
        try { next = getSharedPmremGenerator(renderer).fromEquirectangular(source, reusable); }
        finally { source.dispose(); }
        if (!reusable) {
          this.retiredDiscTarget?.dispose();
          this.retiredDiscTarget = this.discTarget;
        }
        this.discTarget = next;
        this.discTarget.texture.name = 'galactic-disc-pmrem';
        this.probeId = this.view.id;
      }
      return this.discTarget.texture;
    }
    if (!this.homeTarget) {
      const { width, height } = this.texture.image;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      const h = height * 3 / 8;
      ctx.drawImage(this.material.uniforms.uMap.value.image, 0, (height - h) / 2, width, h);
      const pixels = ctx.getImageData(0, 0, width, height).data;
      const data = new Float32Array(pixels.length);
      for (let i = 0; i < pixels.length; i++) data[i] = .25 * (pixels[i] / 255) ** 2;
      const source = toHalfTexture({ data, width, height }, 2.4, .0022);
      try { this.homeTarget = getSharedPmremGenerator(renderer).fromEquirectangular(source); }
      finally { source.dispose(); }
      this.homeTarget.texture.name = 'home-spur-pmrem';
    }
    return this.homeTarget.texture;
  }

  setVisible(value) { this.mesh.visible = Boolean(value); }

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.texture.dispose();
    this.homeTarget?.dispose();
    this.discTarget?.dispose();
    this.retiredDiscTarget?.dispose();
    this.environmentTarget.dispose();
  }
}
