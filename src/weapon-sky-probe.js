import * as THREE from 'three';
import { getSharedPmremGenerator, isSharedPmremGenerator } from './shared-pmrem.js';

const _up = new THREE.Vector3(0, 1, 0);
const _sun = new THREE.Vector3(0.4, 0.7, 0.5).normalize();
const _moon = new THREE.Vector3(-0.4, 0.7, 0.5).normalize();
const _zenith = new THREE.Color();
const _horizon = new THREE.Color();
const _horizonSun = new THREE.Color();
const _ground = new THREE.Color();
const _moonCol = new THREE.Color();
const _shine = new THREE.Color();
const _c = new THREE.Color();

// Shared directional outdoor radiance probe (sky zenith + horizon + sunset glow
// + moonlight halo + ground albedo bounce / orbital planetshine).
// Shared by ship exterior, first-person weapons, and surface equipment so every
// reflective/metallic material sits inside the exact same atmospheric sky dome.
export function weaponSkyPixels(environment = {}, up = _up, width = 64, height = 32, lightingFrame = null) {
  const data = new Float32Array(width * height * 4);
  const vertical = _up.copy(up || _up).normalize();
  const daylight = THREE.MathUtils.clamp(lightingFrame?.day ?? environment.day ?? 1, 0, 1);
  const air = THREE.MathUtils.clamp(lightingFrame?.atmosphere ?? environment.atmosphere ?? 0, 0, 1);
  const sky = Math.max(0, environment.skyIrradiance ?? daylight * air);
  const sunset = THREE.MathUtils.clamp(lightingFrame?.sunset ?? environment.sunset ?? 0, 0, 1);
  const night = THREE.MathUtils.clamp(lightingFrame?.night ?? (1 - daylight), 0, 1);
  const hasFrame = Boolean(lightingFrame);

  if (hasFrame) {
    // Rich linear HDR sky dome matching AtmospherePass & terrain irradiance
    const boost = 1.45;
    _zenith.copy(lightingFrame.skyZenith).multiplyScalar(boost);
    _horizon.copy(lightingFrame.skyHorizon).multiplyScalar(boost);
    _horizonSun.copy(lightingFrame.skyHorizonSun).multiplyScalar(boost * 1.15);
    _ground.copy(lightingFrame.groundBounce).multiplyScalar(1.35);
    _shine.copy(lightingFrame.planetShine);
    _sun.copy(lightingFrame.sunDirectionWorld).normalize();
    _moon.copy(lightingFrame.moonDirectionWorld).normalize();
    _moonCol.copy(lightingFrame.moonColor);

    const spaceFloor = (1 - air) * 0.011;
    const moonEnergy = lightingFrame.moonIntensity * (0.42 + 0.58 * air);
    const sunHaloEnergy = lightingFrame.sunIntensity * air * (0.09 + sunset * 0.22);

    for (let y = 0; y < height; y++) {
      const latitude = ((y + 0.5) / height - 0.5) * Math.PI;
      const cosLat = Math.cos(latitude);
      const dy = Math.sin(latitude);
      for (let x = 0; x < width; x++) {
        const longitude = ((x + 0.5) / width - 0.5) * Math.PI * 2;
        const dx = Math.cos(longitude) * cosLat;
        const dz = Math.sin(longitude) * cosLat;
        const elevation = dx * vertical.x + dy * vertical.y + dz * vertical.z;
        const sunDot = Math.max(0, dx * _sun.x + dy * _sun.y + dz * _sun.z);
        const moonDot = Math.max(0, dx * _moon.x + dy * _moon.y + dz * _moon.z);

        let r, g, b;
        if (elevation >= 0) {
          const zt = Math.pow(elevation, 0.55);
          // Blend anti-solar horizon toward solar-azimuth horizon glow
          const azim = Math.pow(sunDot, 1.8);
          const hr = _horizon.r + (_horizonSun.r - _horizon.r) * azim;
          const hg = _horizon.g + (_horizonSun.g - _horizon.g) * azim;
          const hb = _horizon.b + (_horizonSun.b - _horizon.b) * azim;
          r = hr + (_zenith.r - hr) * zt;
          g = hg + (_zenith.g - hg) * zt;
          b = hb + (_zenith.b - hb) * zt;
          // Broad atmospheric circumsolar scatter (never a hard solar disc mirror)
          if (sunHaloEnergy > 1e-4) {
            const mie = Math.pow(sunDot, 5.0) * sunHaloEnergy;
            r += lightingFrame.sunColor.r * mie;
            g += lightingFrame.sunColor.g * mie;
            b += lightingFrame.sunColor.b * mie;
          }
          // Moonlit sky glow & soft corona on night side
          if (moonEnergy > 1e-4) {
            const mGlow = (0.10 + Math.pow(moonDot, 6.0) * 0.65) * moonEnergy;
            r += _moonCol.r * mGlow;
            g += _moonCol.g * mGlow;
            b += _moonCol.b * mGlow;
          }
          // Subtle starlight floor in upper vacuum
          r += spaceFloor * 0.7;
          g += spaceFloor * 0.85;
          b += spaceFloor * 1.15;
        } else {
          // Lower hemisphere: planet ground bounce (in atmo) or orbital planetshine (in space)
          const hBlend = Math.exp(elevation * 10.0) * 0.42;
          const gr = _ground.r * air + _shine.r * (1 - air * 0.7);
          const gg = _ground.g * air + _shine.g * (1 - air * 0.7);
          const gb = _ground.b * air + _shine.b * (1 - air * 0.7);
          r = gr + (_horizon.r - gr) * hBlend;
          g = gg + (_horizon.g - gg) * hBlend;
          b = gb + (_horizon.b - gb) * hBlend;
        }

        const offset = (y * width + x) * 4;
        data[offset] = Math.max(0, r);
        data[offset + 1] = Math.max(0, g);
        data[offset + 2] = Math.max(0, b);
        data[offset + 3] = 1;
      }
    }
    return { data, width, height };
  }

  // Standalone fallback (unit tests & legacy callers without LightingFrame)
  const energy = daylight * air * (0.35 + sky * 1.45);
  const nightEnergy = night * air * 0.045;
  _zenith.setRGB(0.36, 0.58, 1.0);
  _horizon.setRGB(0.80, 0.89, 1.0);
  _horizon.lerp(_c.setRGB(1.0, 0.44, 0.16), sunset * 0.78);
  _ground.setRGB(0.18, 0.17, 0.13);
  for (let y = 0; y < height; y++) {
    const latitude = ((y + 0.5) / height - 0.5) * Math.PI;
    const cosLat = Math.cos(latitude);
    for (let x = 0; x < width; x++) {
      const longitude = ((x + 0.5) / width - 0.5) * Math.PI * 2;
      const elevation = Math.cos(longitude) * cosLat * vertical.x
        + Math.sin(latitude) * vertical.y + Math.sin(longitude) * cosLat * vertical.z;
      const color = elevation >= 0
        ? _c.copy(_horizon).lerp(_zenith, Math.sqrt(elevation))
        : _c.copy(_ground).lerp(_horizon, Math.exp(elevation * 12) * 0.35);
      const offset = (y * width + x) * 4;
      const nScale = elevation >= 0 ? (0.65 + 0.35 * (1 - elevation)) : 0.25;
      data[offset] = color.r * energy + 0.42 * nightEnergy * nScale;
      data[offset + 1] = color.g * energy + 0.62 * nightEnergy * nScale;
      data[offset + 2] = color.b * energy + 1.00 * nightEnergy * nScale;
      data[offset + 3] = 1;
    }
  }
  return { data, width, height };
}

export class WeaponSkyProbe {
  constructor() {
    this.generator = null;
    this.target = null;
    this.retired = null;
    this.key = '';
  }

  update(renderer, environment, up, lightingFrame = null) {
    if (!renderer) return null;
    const q = (value) => Math.round((value || 0) * 32);
    const keyParts = lightingFrame
      ? [
        q(lightingFrame.day), q(lightingFrame.night), q(lightingFrame.atmosphere),
        q(lightingFrame.sunset), q(lightingFrame.overcast), q(lightingFrame.moonIntensity),
        q(lightingFrame.proximity),
        q(lightingFrame.skyZenith.r), q(lightingFrame.skyZenith.g), q(lightingFrame.skyZenith.b),
        q(lightingFrame.skyHorizonSun.r), q(lightingFrame.skyHorizonSun.g),
        q(lightingFrame.groundBounce.r), q(lightingFrame.groundBounce.g),
        q(lightingFrame.worldUp.x), q(lightingFrame.worldUp.y), q(lightingFrame.worldUp.z),
        q(lightingFrame.sunDirectionWorld.x), q(lightingFrame.sunDirectionWorld.y), q(lightingFrame.sunDirectionWorld.z),
      ]
      : [
        q(environment.day), q(environment.atmosphere), q(environment.skyIrradiance),
        q(environment.sunset), q(up.x), q(up.y), q(up.z),
      ];
    const key = keyParts.join(':');
    if (this.target && key === this.key) return this.target.texture;
    this.renderer = renderer;
    this.generator ||= getSharedPmremGenerator(renderer);
    const pixels = weaponSkyPixels(environment, up, 64, 32, lightingFrame);
    const half = new Uint16Array(pixels.data.length);
    for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(pixels.data[i]);
    const source = new THREE.DataTexture(half, pixels.width, pixels.height,
      THREE.RGBAFormat, THREE.HalfFloatType);
    source.mapping = THREE.EquirectangularReflectionMapping;
    source.colorSpace = THREE.LinearSRGBColorSpace;
    source.minFilter = THREE.LinearFilter;
    source.magFilter = THREE.LinearFilter;
    source.needsUpdate = true;
    let next;
    // Both WebGPU targets stay valid for bind groups retained by node
    // materials. Queue order keeps the previous frame ahead of the next bake.
    const reusable = renderer.isWebGPURenderer ? this.retired : null;
    try { next = this.generator.fromEquirectangular(source, reusable); }
    finally { source.dispose(); }
    next.texture.name = 'outdoor-sky-pmrem';
    // Materials that pick the new probe up later in the frame (the camp props
    // update their envMap in their own update) still draw with the previous
    // one once: keep it alive until the next swap. On WebGPU a destroyed
    // texture invalidates the whole submit.
    if (!reusable) this.retired?.dispose();
    this.retired = this.target;
    this.target = next;
    this.key = key;
    return next.texture;
  }

  dispose() {
    this.target?.dispose();
    this.retired?.dispose();
    this.retired = null;
    if (this.generator && !isSharedPmremGenerator(this.renderer, this.generator)) {
      this.generator.dispose?.();
    }
    this.target = null;
    this.generator = null;
    this.renderer = null;
  }
}
