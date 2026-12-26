import * as THREE from 'three';
import { resolveAtmosphereModel } from './atmosphere-chemistry.js';
import { levelAir } from './atmosphere-physics.js';
import {
  ATMOSPHERE_LUT_STEPS,
  atmosphereSampleBoundary,
} from './atmosphere-quadrature.js';

const LUT_WIDTH = 256;
const LUT_HEIGHT = 96;
const LUT_STEPS = ATMOSPHERE_LUT_STEPS;
const LUT_CACHE_LIMIT = 4;


function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function raySphereDistance(radius, radialCosine, sphereRadius) {
  const b = radius * radialCosine;
  const discriminant = b * b + sphereRadius * sphereRadius - radius * radius;
  if (discriminant < 0) return Infinity;
  const root = Math.sqrt(discriminant);
  const near = -b - root;
  const far = -b + root;
  if (near > 1e-6) return near;
  return far > 1e-6 ? far : Infinity;
}

function pathHitsGround(radius, radialCosine, groundRadius) {
  const b = radius * radialCosine;
  const discriminant = b * b + groundRadius * groundRadius - radius * radius;
  return discriminant >= 0 && -b - Math.sqrt(discriminant) > 1e-6;
}

function ozoneDensity(profile, altitude) {
  return Math.max(0,
    1 - Math.abs(altitude - profile.ozoneCenterMeters) / profile.ozoneHalfWidthMeters);
}

// Authored atmosphereHeight remains a gameplay/cloud envelope. It must not
// stretch the molecular scale heights used for optical scattering.
export function atmosphereRenderProfile(planet) {
  return resolveAtmosphereModel(planet);
}

export function opticalDepthCacheKey(profile) {
  return JSON.stringify([
    profile.groundRadiusMeters,
    profile.topAltitudeMeters,
    profile.rayleighScaleHeightMeters,
    profile.mieScaleHeightMeters,
    profile.ozoneCenterMeters,
    profile.ozoneHalfWidthMeters,
    profile.levelPath,
  ]);
}

// RGB stores normalized Rayleigh/Mie/ozone optical depth; alpha marks rays
// which reach space without intersecting the ground.
function computeAtmosphereOpticalDepthRows(data, profile, yStart, yEnd,
  width = LUT_WIDTH, height = LUT_HEIGHT, steps = LUT_STEPS) {
  for (let y = yStart; y < yEnd; y++) {
    const altitude = profile.topAltitudeMeters * (y / Math.max(1, height - 1)) ** 2;
    const radius = profile.groundRadiusMeters + altitude;
    for (let x = 0; x < width; x++) {
      const angularCoordinate = -1 + 2 * x / Math.max(1, width - 1);
      const mu = angularCoordinate * Math.abs(angularCoordinate);
      const offset = (y * width + x) * 4;
      const blocked = pathHitsGround(radius, mu, profile.groundRadiusMeters);
      // Retain a valid limiting optical depth on the shadow side. Zero RGB
      // texels mixed with lit neighbours falsely remove atmospheric extinction
      // exactly at sunset. Visibility is integrated separately in the shader.
      const horizonMu = -Math.sqrt(Math.max(0,
        1 - (profile.groundRadiusMeters / radius) ** 2));
      const opticalMu = Math.max(mu, horizonMu + 1e-7);
      const distance = raySphereDistance(radius, opticalMu, profile.topRadiusMeters);
      if (!Number.isFinite(distance)) {
        data[offset + 3] = 1;
        continue;
      }
      let rayleigh = 0;
      let mie = 0;
      let ozone = 0;
      let previous = 0;
      for (let i = 0; i < steps; i++) {
        const next = atmosphereSampleBoundary(0, distance, -radius * opticalMu, (i + 1) / steps);
        const stepLength = next - previous;
        const t = (previous + next) * 0.5;
        previous = next;
        const sampleRadius = Math.sqrt(radius * radius + t * t + 2 * radius * t * opticalMu);
        const sampleAltitude = Math.max(0, sampleRadius - profile.groundRadiusMeters);
        const path = stepLength * levelAir(profile.levelPath, (radius * opticalMu + t) / sampleRadius);
        rayleigh += Math.exp(-sampleAltitude / profile.rayleighScaleHeightMeters) * path;
        mie += Math.exp(-sampleAltitude / profile.mieScaleHeightMeters) * path;
        ozone += ozoneDensity(profile, sampleAltitude) * path;
      }
      data[offset] = rayleigh / profile.rayleighScaleHeightMeters;
      data[offset + 1] = mie / profile.mieScaleHeightMeters;
      data[offset + 2] = ozone / profile.ozoneHalfWidthMeters;
      data[offset + 3] = blocked ? 0 : 1;
    }
  }
}

export function createAtmosphereOpticalDepthLut(profile,
  width = LUT_WIDTH, height = LUT_HEIGHT, steps = LUT_STEPS) {
  const data = new Float32Array(width * height * 4);
  computeAtmosphereOpticalDepthRows(data, profile, 0, height, width, height, steps);
  return { data, width, height };
}

function makeLutTextureFromData(lut) {
  const half = new Uint16Array(lut.data.length);
  for (let i = 0; i < lut.data.length; i++) {
    half[i] = THREE.DataUtils.toHalfFloat(Math.min(65000, Math.max(-65000, lut.data[i])));
  }
  const texture = new THREE.DataTexture(
    half, lut.width, lut.height, THREE.RGBAFormat, THREE.HalfFloatType,
  );
  texture.name = 'atmosphere.optical-depth';
  // RGBA16F is guaranteed linear-filterable by core WebGL 2 / ES 3.0 without
  // optional float-linear extensions, replacing 4 manual shader taps with 1.
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

export function makeLutTexture(profile) {
  return makeLutTextureFromData(createAtmosphereOpticalDepthLut(profile));
}

export function prewarmOpticalDepth(pass, planet, { signal, sliceRows = 12 } = {}) {
  if (!planet?.atmoMesh) return Promise.resolve(false);
  const { profile } = atmosphereRenderProfile(planet);
  const cacheKey = opticalDepthCacheKey(profile);
  if (pass.profileCache.has(cacheKey)) return Promise.resolve(true);
  const data = new Float32Array(LUT_WIDTH * LUT_HEIGHT * 4);
  let y = 0;
  const schedule = typeof requestAnimationFrame === 'function'
    ? (fn) => requestAnimationFrame(fn)
    : (fn) => setTimeout(fn, 0);
  return new Promise((resolve) => {
    const step = () => {
      if (signal?.aborted) { resolve(false); return; }
      if (pass.profileCache.has(cacheKey)) { resolve(true); return; }
      const end = Math.min(LUT_HEIGHT, y + Math.max(1, sliceRows));
      computeAtmosphereOpticalDepthRows(data, profile, y, end, LUT_WIDTH, LUT_HEIGHT, LUT_STEPS);
      y = end;
      if (y < LUT_HEIGHT) {
        schedule(step);
        return;
      }
      if (signal?.aborted) { resolve(false); return; }
      if (!pass.profileCache.has(cacheKey)) {
        const cached = { texture: makeLutTextureFromData({ data, width: LUT_WIDTH, height: LUT_HEIGHT }) };
        pass.profileCache.set(cacheKey, cached);
        if (pass.profileCache.size > LUT_CACHE_LIMIT) {
          for (const [key, entry] of pass.profileCache) {
            if (entry === pass.activeCache) continue;
            entry.texture.dispose();
            entry.multiple?.dispose();
            pass.profileCache.delete(key);
            break;
          }
        }
      }
      resolve(true);
    };
    schedule(step);
  });
}

// Damp weather thickens the haze round a camera and dry air clears it. From
// higher up the view takes in more than one weather.
export function aerosolLoad(planet, altitude) {
  const near = 1 - THREE.MathUtils.smoothstep(altitude, 6500, 24000);
  return 1 + near * 0.5 * ((planet.surfaceAerosol ?? 0.9) - 0.9);
}

export function groundAlbedo(planet) {
  const palette = planet?.palU;
  if (!palette) return new THREE.Color(0.18, 0.2, 0.16);
  const average = (colors, count) => {
    const result = new THREE.Color(0, 0, 0);
    const total = Math.max(1, Math.min(colors?.length || 0, Math.round(count || 0)));
    for (let index = 0; index < total; index++) {
      result.add(colors?.[index] || new THREE.Color(0.18, 0.2, 0.16));
    }
    return result.multiplyScalar(1 / total);
  };
  const land = average(palette.landC, palette.landN);
  const combined = !palette.hasSea
    ? land
    : land.multiplyScalar(0.42).add(average(palette.seaC, palette.seaN).multiplyScalar(0.58));
  // Bound effective Bond albedo fed to multiple-scattering closure so bright
  // snow/ice planets never blow out into milky white fog.
  combined.r = clamp(combined.r, 0.04, 0.42);
  combined.g = clamp(combined.g, 0.04, 0.44);
  combined.b = clamp(combined.b, 0.04, 0.46);
  return combined;
}

// What the sky is lit by from below: the ground, and the white of the clouds
// over it. Half the cover is thin or full of gaps.
const CLOUD_WHITE = new THREE.Color(0.6, 0.6, 0.6);
export function floorAlbedo(planet) {
  return groundAlbedo(planet).lerp(CLOUD_WHITE, 0.5 * clamp(planet.cloudCoverage || 0, 0, 1));
}

// The air as the planet has it, for tables that outlast today's weather.
export function clearAir(uniforms, { activePlanet, profileState }) {
  const { scattering, extinction } = profileState.profile.mie;
  return {
    ...uniforms,
    uGroundAlbedo: { value: floorAlbedo(activePlanet) },
    uBetaMieScatter: { value: new THREE.Vector3().fromArray(scattering) },
    uBetaMieExtinction: { value: new THREE.Vector3().fromArray(extinction) },
  };
}

