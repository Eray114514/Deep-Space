// Procedural cinematic star rendering.
//
//   1. Photosphere: animated cellular granulation (domain-warped Worley cells
//      with bright upwelling centres and dark intergranular lanes), a slow
//      boiling macro-plasma layer, supergranular network faculae that brighten
//      toward the limb, sparse umbra/penumbra sunspots in the active belts and
//      chromatic limb darkening (the disc stays brightest at its centre and
//      deepens to a warm ember at the edge — there is no bright rim inside the
//      disc).
//   2. Corona: one BackSide sphere around the star. Every fragment reconstructs
//      its view ray's impact parameter b (in stellar radii) and evaluates an
//      analytic line-of-sight corona profile, so the halo starts exactly at the
//      true silhouette from any distance, including close skims, and fades
//      smoothly into space. Soft long streamers and a restrained anamorphic
//      streak ride on top.
//   3. Prominences: seeded magnetic plasma arches anchored in the active belts.
//
// All shaders include Three.js logarithmic depth buffer chunks and construct
// cleanly in pure Node (no DOM / canvas dependency).

import * as THREE from 'three';
import { makeRng, strHash32 } from './rng.js';
import { adaptedStellarRgb } from './stellar-radiometry.js';
import { webgpuPort } from './webgpu/registry.js';
import { STAR_RADIANCE, starRadianceScale } from './star-look.js';
import { seenStarRadius } from './astronomy.js';

// Artistic photosphere palettes anchored on effective temperature (sRGB hex).
// Interpolated in log-temperature so neighbouring spectral types blend.
const PALETTE = [
  { k: 2800, core: 0xffa868, mid: 0xff5f18, dark: 0x7a1503, chromo: 0xff3a14, corona: 0xff7a3c, flare: 0xffa070, prom: 0xff3c18 },
  { k: 4300, core: 0xffc888, mid: 0xff7418, dark: 0x8a2004, chromo: 0xff4a18, corona: 0xffa85a, flare: 0xffd0a0, prom: 0xff4a1c },
  { k: 5800, core: 0xffdc98, mid: 0xff9424, dark: 0xa02a06, chromo: 0xff5520, corona: 0xffd394, flare: 0xfff0d8, prom: 0xff5a26 },
  { k: 6900, core: 0xfffaf2, mid: 0xffd68e, dark: 0xb86a2c, chromo: 0xff6a3a, corona: 0xffe9c6, flare: 0xfff6ea, prom: 0xff6e44 },
  { k: 9500, core: 0xf6f9ff, mid: 0xcfdfff, dark: 0x5f7fc4, chromo: 0xff8aa8, corona: 0xdbe8ff, flare: 0xeef4ff, prom: 0xff7f9c },
  { k: 20000, core: 0xeef4ff, mid: 0xa9c3ff, dark: 0x3756b4, chromo: 0x9fb8ff, corona: 0xb6ceff, flare: 0xdce8ff, prom: 0xa0b8ff },
  { k: 40000, core: 0xe9f0ff, mid: 0x94b2ff, dark: 0x2945a4, chromo: 0x8aa8ff, corona: 0xa4c0ff, flare: 0xd2e2ff, prom: 0x8eaaff },
];

function paletteAt(temperatureK) {
  const t = Math.log(Math.max(2000, temperatureK || 5780));
  let lo = PALETTE[0];
  let hi = PALETTE[PALETTE.length - 1];
  for (let i = 0; i < PALETTE.length - 1; i++) {
    if (temperatureK <= PALETTE[i + 1].k) { lo = PALETTE[i]; hi = PALETTE[i + 1]; break; }
  }
  const span = Math.log(hi.k) - Math.log(lo.k);
  const f = span > 0 ? THREE.MathUtils.clamp((t - Math.log(lo.k)) / span, 0, 1) : 0;
  const out = {};
  for (const key of ['core', 'mid', 'dark', 'chromo', 'corona', 'flare', 'prom']) {
    out[key] = new THREE.Color(lo[key]).lerp(new THREE.Color(hi[key]), f);
  }
  return out;
}

function spectralProfile(spec, referenceK) {
  const base = new THREE.Color().fromArray(adaptedStellarRgb(spec.temperatureK, referenceK));
  const cls = (spec.spectralClass || 'G')[0];
  const pal = paletteAt(spec.temperatureK || 5780);

  // Convective envelopes: cool stars carry large, high-contrast cells; hot
  // radiative envelopes show only faint, fine mottling.
  let granuleScale = 110;
  let granuleAmp = 1.0;
  let spotStrength = 0.9;
  let spotDensity = 0.16;
  let limbU = [0.60, 0.80, 0.94];
  let intensity = 1.05;
  if (cls === 'M') {
    granuleScale = 72; spotStrength = 1.0; spotDensity = 0.22; limbU = [0.56, 0.80, 0.92];
  } else if (cls === 'K') {
    granuleScale = 90; spotDensity = 0.19; limbU = [0.54, 0.74, 0.90];
  } else if (cls === 'F') {
    granuleScale = 120; granuleAmp = 0.85; spotStrength = 0.6; spotDensity = 0.10; limbU = [0.46, 0.60, 0.74];
  } else if (cls === 'A') {
    granuleScale = 135; granuleAmp = 0.5; spotStrength = 0.25; spotDensity = 0.06; limbU = [0.42, 0.50, 0.58]; intensity = 1.1;
  } else if (cls === 'B' || cls === 'O') {
    granuleScale = 150; granuleAmp = 0.38; spotStrength = 0.12; spotDensity = 0.05; limbU = [0.40, 0.44, 0.50]; intensity = 1.15;
  } else if (cls === 'D') {
    granuleScale = 170; granuleAmp = 0.3; spotStrength = 0.0; spotDensity = 0.0; limbU = [0.40, 0.44, 0.50]; intensity = 1.2;
  }

  return {
    base,
    coreColor: pal.core,
    midColor: pal.mid,
    darkColor: pal.dark,
    chromoColor: pal.chromo,
    coronaColor: pal.corona,
    flareColor: pal.flare,
    promColor: pal.prom,
    granuleScale,
    granuleAmp,
    spotStrength,
    spotDensity,
    limbU: new THREE.Vector3(...limbU),
    intensity,
  };
}

function buildProminencesGeometry(radius, seedKey, archCount = 4) {
  const rand = makeRng(`${seedKey}:prominences:v1`);
  const segU = 28;
  const positions = [];
  const uvs = [];
  const phases = [];
  const indices = [];
  let vertOffset = 0;

  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  const mid = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const side = new THREE.Vector3();
  const cur = new THREE.Vector3();
  const next = new THREE.Vector3();

  for (let a = 0; a < archCount; a++) {
    const lon = (a / archCount) * Math.PI * 2 + (rand() - 0.5) * 0.9;
    const latSign = a % 2 === 0 ? 1 : -1;
    const lat = latSign * (0.14 + rand() * 0.42);
    const span = 0.24 + rand() * 0.22; // angular half-span on sphere
    const tilt = (rand() - 0.5) * 0.65;
    const archHeight = radius * (0.14 + rand() * 0.18);
    const ribbonHalfWidth = radius * (0.026 + rand() * 0.020);
    const phase = rand() * 100;

    // Two anchor footpoints on the photosphere (slightly embedded at 0.985 R)
    const cLat = Math.cos(lat), sLat = Math.sin(lat);
    const centerDir = new THREE.Vector3(cLat * Math.cos(lon), sLat, cLat * Math.sin(lon)).normalize();
    const east = new THREE.Vector3(-Math.sin(lon), 0, Math.cos(lon)).normalize();
    const north = new THREE.Vector3().crossVectors(centerDir, east).normalize();
    const axis = east.clone().multiplyScalar(Math.cos(tilt)).addScaledVector(north, Math.sin(tilt)).normalize();

    p0.copy(centerDir).multiplyScalar(Math.cos(span)).addScaledVector(axis, -Math.sin(span)).normalize().multiplyScalar(radius * 0.985);
    p1.copy(centerDir).multiplyScalar(Math.cos(span)).addScaledVector(axis, Math.sin(span)).normalize().multiplyScalar(radius * 0.985);
    mid.copy(centerDir).multiplyScalar(radius + archHeight);

    // Two crossed ribbons per arch keep volume from every viewing angle.
    for (let sheet = 0; sheet < 2; sheet++) {
      const sheetOffset = vertOffset;
      for (let i = 0; i <= segU; i++) {
        const t = i / segU;
        const omt = 1 - t;
        // Quadratic Bezier arch
        cur.set(0, 0, 0)
          .addScaledVector(p0, omt * omt)
          .addScaledVector(mid, 2 * omt * t)
          .addScaledVector(p1, t * t);
        const tNext = Math.min(1, t + 0.02);
        const omtN = 1 - tNext;
        next.set(0, 0, 0)
          .addScaledVector(p0, omtN * omtN)
          .addScaledVector(mid, 2 * omtN * tNext)
          .addScaledVector(p1, tNext * tNext);
        tangent.subVectors(next, cur);
        if (tangent.lengthSq() < 1e-8) tangent.copy(axis);
        tangent.normalize();

        if (sheet === 0) {
          side.crossVectors(tangent, centerDir).normalize();
        } else {
          side.copy(cur).normalize();
        }
        const width = ribbonHalfWidth * (0.55 + 0.65 * Math.sin(t * Math.PI));
        positions.push(
          cur.x - side.x * width, cur.y - side.y * width, cur.z - side.z * width,
          cur.x + side.x * width, cur.y + side.y * width, cur.z + side.z * width,
        );
        uvs.push(t, 0, t, 1);
        phases.push(phase, phase);
        if (i < segU) {
          const baseIdx = sheetOffset + i * 2;
          indices.push(baseIdx, baseIdx + 1, baseIdx + 2, baseIdx + 1, baseIdx + 3, baseIdx + 2);
        }
      }
      vertOffset += (segU + 1) * 2;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aArcPhase', new THREE.Float32BufferAttribute(phases, 1));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

const CORONA_EXTENT = 9;
const BRIGHTEST = 24000;    // (of what a half-float picture holds, with something to spare)

export function createStarVisual({ spec, referenceK, positionUniv, seed = '' }) {
  const R = spec.radiusRender;
  const seedKey = `${seed}:${spec.starId || spec.displayName || 'star'}`;
  const seedHash = strHash32(seedKey);
  const seedFloat = (seedHash % 10000) / 100;
  const seedRand = makeRng(`${seedKey}:photosphere:v2`);
  const seedOff = new THREE.Vector3(seedRand() * 61, seedRand() * 61, seedRand() * 61);
  const profile = spectralProfile(spec, referenceK);
  // WebGPU light-source look only (src/star-look.js); the GLSL programs do
  // not declare these uniforms, so WebGL output is unchanged.
  const radiance = STAR_RADIANCE * starRadianceScale(spec.temperatureK);
  const farTint = profile.base.clone().lerp(profile.coreColor, 0.45);
  farTint.multiplyScalar(1 / Math.max(1e-4, 0.2126 * farTint.r + 0.7152 * farTint.g + 0.0722 * farTint.b));

  const group = new THREE.Group();
  group.name = `star-${spec.starId || '0'}`;

  // 1. Photosphere sphere
  const photosphereGeo = new THREE.SphereGeometry(R, 128, 96);
  const photosphereMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSeedOff: { value: seedOff },
      uSpotStrength: { value: profile.spotStrength },
      uSpotDensity: { value: profile.spotDensity },
      uGranuleScale: { value: profile.granuleScale },
      uGranuleAmp: { value: profile.granuleAmp },
      uIntensity: { value: profile.intensity },
      uExtinction: { value: 0 },
      uCoreColor: { value: profile.coreColor.clone() },
      uMidColor: { value: profile.midColor.clone() },
      uDarkColor: { value: profile.darkColor.clone() },
      uLimbU: { value: profile.limbU.clone() },
      uRadiance: { value: radiance },
      uRadius: { value: R },
      uFarTint: { value: farTint },
    },
    fog: false,
    toneMapped: true,
  });
  webgpuPort('star-photosphere')?.(photosphereMat);
  const mesh = new THREE.Mesh(photosphereGeo, photosphereMat);
  mesh.name = 'star-photosphere';
  group.add(mesh);

  // 2. Solar prominence magnetic arches
  const cls = (spec.spectralClass || 'G')[0];
  const archCount = cls === 'D' ? 2 : cls === 'M' || cls === 'K' ? 4 : 3;
  const promGeo = buildProminencesGeometry(R, seedKey, archCount);
  const promMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 1 },
      uExtinction: { value: 0 },
      uRimColor: { value: profile.promColor.clone() },
      uCoreColor: { value: profile.coreColor.clone() },
      uRadiance: { value: radiance },
      uRadius: { value: R },
    },
    side: THREE.DoubleSide,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
    toneMapped: true,
  });
  webgpuPort('star-prominences')?.(promMat);
  const prominences = new THREE.Mesh(promGeo, promMat);
  prominences.name = 'star-prominences';
  group.add(prominences);

  // 3. Analytic corona + anamorphic streak on a BackSide sphere: back faces
  // cover every view ray that passes near the star, from outside or inside.
  const coronaGeo = new THREE.SphereGeometry(1, 48, 32);
  const coronaMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSeed: { value: seedFloat },
      uRadius: { value: R },
      uExtent: { value: CORONA_EXTENT },
      uOpacity: { value: 1 },
      uEclipse: { value: 1 },
      uExtinction: { value: 0 },
      uCloseFactor: { value: 0 },
      uGain: { value: 1 },
      uFar: { value: 0 },
      uCoronaColor: { value: profile.coronaColor.clone() },
      uChromoColor: { value: profile.chromoColor.clone() },
      uFlareColor: { value: profile.flareColor.clone() },
      uRadiance: { value: radiance },
    },
    side: THREE.BackSide,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    fog: false,
    toneMapped: true,
  });
  webgpuPort('star-corona')?.(coronaMat);
  const glow = new THREE.Mesh(coronaGeo, coronaMat);
  glow.name = 'star-corona';
  glow.scale.setScalar(R * CORONA_EXTENT);
  glow.frustumCulled = false;
  group.add(glow);

  const light = new THREE.PointLight(profile.base, 3.2, 0, 0);

  return {
    spec,
    group,
    mesh,
    glow,
    prominences,
    light,
    baseColor: profile.base.clone().multiplyScalar(4),
    glowBase: profile.coronaColor.clone(),
    glowExt: 1,
    eclipseVis: 1,
    seen: R,                   // how large it is drawn
    positionUniv: positionUniv.clone(),

    setExtinction(x) {
      this.glowExt = 1 - 0.72 * x;
      photosphereMat.uniforms.uExtinction.value = x;
      promMat.uniforms.uExtinction.value = x;
      coronaMat.uniforms.uExtinction.value = x;
    },

    /** pixel: radians to one. */
    update(timeSec, systemFade = 1, eclipseVisibility = 1, pixel = 0) {
      photosphereMat.uniforms.uTime.value = timeSec;
      promMat.uniforms.uTime.value = timeSec;
      coronaMat.uniforms.uTime.value = timeSec;

      const dist = group.position.length();
      const ratio = dist / Math.max(R, 1);
      // (a disc drawn in shines the harder: the glare around it stays. One thinner than a few pixels
      // would twinkle as it goes from one to the next)
      const seen = Math.max(seenStarRadius(spec, dist), Math.min(R, 1.3 * pixel * dist)), drawn = seen / R;
      this.seen = seen; mesh.scale.setScalar(drawn);
      prominences.scale.setScalar(drawn);
      for (const { uniforms } of [photosphereMat, promMat, coronaMat]) {
        uniforms.uRadius.value = seen;
        uniforms.uRadiance.value = Math.min(BRIGHTEST, radiance / (drawn > .4 ? drawn ** 1.4 : .4 ** -.6 * drawn ** 2));
      }
      // Close-up factor calms the wide corona and streak when skimming.
      const closeFactor = 1 - THREE.MathUtils.smoothstep(ratio, 1.8, 7.5);
      // Far away the disc shrinks to a few pixels; widen and lift the halo
      // so the star still reads as a radiant jewel instead of a dot.
      const farFactor = THREE.MathUtils.smoothstep(ratio, 8, 120);
      const extent = CORONA_EXTENT * (1 + 1.6 * farFactor);
      coronaMat.uniforms.uCloseFactor.value = closeFactor;
      coronaMat.uniforms.uExtent.value = extent;
      coronaMat.uniforms.uGain.value = 1;
      coronaMat.uniforms.uFar.value = farFactor;
      coronaMat.uniforms.uOpacity.value = systemFade;
      coronaMat.uniforms.uEclipse.value = eclipseVisibility;
      glow.scale.setScalar(seen * extent);
      promMat.uniforms.uOpacity.value = systemFade;
      this.eclipseVis = eclipseVisibility;
    },

    dispose() {
      photosphereGeo.dispose();
      photosphereMat.dispose();
      promGeo.dispose();
      promMat.dispose();
      coronaGeo.dispose();
      coronaMat.dispose();
    },
  };
}
