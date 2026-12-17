// System preview scene (星系预览): a data-driven twin of the hand-tuned
// reference UI. Every mesh, texture and orbit is generated from the real
// deterministic system spec — the preview is the same sky the player flies
// through, only framed like a survey chart.

import * as THREE from 'three';
import { EffectComposer } from '../vendor/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from '../vendor/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '../vendor/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from '../vendor/jsm/postprocessing/OutputPass.js';
import { makeRng, strHash32 } from './rng.js';
import { orbitalPosition } from './astronomy.js';
import { atmosphereAppearance } from './atmosphere-chemistry.js';
import { computeBlackHoleBasis, makeBlackHoleVolumeMaterial } from './black-hole.js';
import { resolveRingSpec, RING_PROFILE_GLSL } from './rings.js';
import { createOceanClimate, oceanVisualPalette } from './ocean-climate.js';

const ORBIT_PLANE_Y = 0.18;
const STAR_CENTER_Y = 1.12;

// ---------------------------------------------------------------------------
// deterministic JS-side value noise (texture generation)
// ---------------------------------------------------------------------------
function noise2(x, y, seed = 1) {
  const s = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return s - Math.floor(s);
}
function smoothNoise(x, y, seed = 1) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = noise2(ix, iy, seed), b = noise2(ix + 1, iy, seed);
  const c = noise2(ix, iy + 1, seed), d = noise2(ix + 1, iy + 1, seed);
  return THREE.MathUtils.lerp(THREE.MathUtils.lerp(a, b, u), THREE.MathUtils.lerp(c, d, u), v);
}
function fbm2(x, y, seed = 1) {
  let n = 0, a = 0.55, f = 1;
  for (let i = 0; i < 5; i++) { n += smoothNoise(x * f, y * f, seed + i * 13) * a; f *= 2.03; a *= 0.5; }
  return n;
}
function ridged2(x, y, seed = 1) {
  const n = fbm2(x, y, seed);
  return 1 - Math.abs(2 * n - 1);
}

function makeRadialTexture(size = 512, inner = '#fff', mid = 'rgba(255,170,60,.55)', outer = 'rgba(255,120,20,0)') {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, inner);
  g.addColorStop(0.18, mid);
  g.addColorStop(1, outer);
  x.fillStyle = g;
  x.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------------------------------------------------------------------------
// procedural body textures — one painter per world type, all seeded
// ---------------------------------------------------------------------------
const textureCache = new Map();
const TEXTURE_CACHE_LIMIT = 72;

function cachedTexture(key, builder) {
  if (textureCache.has(key)) return textureCache.get(key);
  const texture = builder();
  if (textureCache.size >= TEXTURE_CACHE_LIMIT) {
    const oldest = textureCache.keys().next().value;
    textureCache.get(oldest)?.dispose?.();
    textureCache.delete(oldest);
  }
  textureCache.set(key, texture);
  return texture;
}

function paintBodyTexture(body, w, h) {
  const rand = makeRng(body.seed + ':tex');
  const seedNum = 1 + (strHash32(body.seed) % 977);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(w, h);
  const d = img.data;
  const emissiveC = document.createElement('canvas');
  emissiveC.width = w;
  emissiveC.height = h;
  const ectx = emissiveC.getContext('2d');
  const eimg = ctx.createImageData(w, h);
  const ed = eimg.data;
  let hasEmissive = false;

  const type = body.type;
  // gas giants pick a band palette per seed so systems don't repeat themselves
  const gasPalettes = [
    [[152, 102, 76], [218, 168, 121], [232, 205, 168]],
    [[170, 148, 112], [226, 208, 172], [240, 228, 198]],
    [[86, 128, 142], [158, 196, 205], [214, 230, 228]],
    [[126, 96, 88], [196, 152, 128], [224, 188, 158]],
  ];
  const gasPalette = gasPalettes[Math.floor(rand() * gasPalettes.length)];
  const stormU = 0.55 + rand() * 0.3, stormV = 0.55 + rand() * 0.18;
  const hasStorm = rand() < 0.72;
  const oceanClimate = (type === 'lush' || type === 'ocean')
    ? createOceanClimate(body.seed, {
      type,
      equilibriumK: body.equilibriumK,
      oceanClass: body.tuning?.oceanClass || body.tuning?.oceanProfile || body.oceanProfile || null,
    })
    : null;
  const oceanPal = oceanClimate ? oceanVisualPalette(oceanClimate) : null;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = x / w, v = y / h, lat = Math.abs(v - 0.5) * 2;
      const n = fbm2(u * 8, v * 8, seedNum);
      const n2 = fbm2(u * 22, v * 12, seedNum + 33);
      const n3 = fbm2(u * 40, v * 24, seedNum + 91);
      const ridge = ridged2(u * 13, v * 9, seedNum + 57);
      let r, g, b, er = 0, eg = 0, eb = 0;

      if (type === 'gasGiant' || type === 'iceGiant') {
        const soft = type === 'iceGiant' ? 0.45 : 1;
        const bands = 0.5 + 0.5 * Math.sin(v * (type === 'iceGiant' ? 46 : 82) + fbm2(u * 3, v * 8, seedNum + 7) * 7);
        const [dark, mid, light] = gasPalette;
        const mixK = THREE.MathUtils.smoothstep(bands, 0.15, 0.85);
        r = THREE.MathUtils.lerp(dark[0], mid[0], mixK);
        g = THREE.MathUtils.lerp(dark[1], mid[1], mixK);
        b = THREE.MathUtils.lerp(dark[2], mid[2], mixK);
        const lightK = Math.pow(Math.max(0, bands - 0.62) / 0.38, 1.6) * soft;
        r = THREE.MathUtils.lerp(r, light[0], lightK);
        g = THREE.MathUtils.lerp(g, light[1], lightK);
        b = THREE.MathUtils.lerp(b, light[2], lightK);
        if (hasStorm) {
          const storm = Math.exp(-(((u - stormU) ** 2) / 0.007 + ((v - stormV) ** 2) / 0.014));
          r += (type === 'iceGiant' ? 40 : 55) * storm;
          g += (type === 'iceGiant' ? 44 : 22) * storm;
          b += (type === 'iceGiant' ? 46 : 12) * storm;
        }
        r += (n3 - 0.5) * 26 * soft; g += (n3 - 0.5) * 24 * soft; b += (n3 - 0.5) * 22 * soft;
      } else if (type === 'lush' || type === 'ocean') {
        // "Ocean" is a distinct pelagic world, not the lush painter with a
        // slightly shifted slider. Keep only rare volcanic archipelagos so it
        // reads as an almost entirely blue planet at system-view scale.
        const threshold = type === 'ocean' ? 1.02 : 0.56;
        const land = n + 0.16 * n2 - threshold;
        const ice = THREE.MathUtils.smoothstep(lat,
          type === 'ocean' ? 0.88 : 0.74, type === 'ocean' ? 0.985 : 0.95);
        if (land > 0) {
          const dry = THREE.MathUtils.clamp(0.5 + 0.5 * Math.sin(lat * 5.1 + n2 * 3.0), 0, 1);
          r = 52 + 52 * n + 44 * dry;
          g = 83 + 88 * n - 8 * dry;
          b = 50 + 43 * n - 18 * dry;
          if (land < 0.045) { r += 42; g += 34; b += 8; }       // sunlit shallows ring
        } else {
          const depth = THREE.MathUtils.clamp(-land * 4, 0, 1);
          const deepC = oceanPal?.sysDeep || [14, 38, 76];
          const midC = oceanPal?.sysMid || [26, 68, 118];
          const shallowC = oceanPal?.sysShallow || [58, 134, 152];
          const shelfMix = THREE.MathUtils.clamp(1 - depth, 0, 1);
          const baseR = shelfMix > 0.5
            ? THREE.MathUtils.lerp(midC[0], shallowC[0], (shelfMix - 0.5) * 2)
            : THREE.MathUtils.lerp(deepC[0], midC[0], shelfMix * 2);
          const baseG = shelfMix > 0.5
            ? THREE.MathUtils.lerp(midC[1], shallowC[1], (shelfMix - 0.5) * 2)
            : THREE.MathUtils.lerp(deepC[1], midC[1], shelfMix * 2);
          const baseB = shelfMix > 0.5
            ? THREE.MathUtils.lerp(midC[2], shallowC[2], (shelfMix - 0.5) * 2)
            : THREE.MathUtils.lerp(deepC[2], midC[2], shelfMix * 2);
          const varK = 0.84 + n * 0.32 + (n2 - 0.5) * 0.12;
          r = baseR * varK;
          g = baseG * varK;
          b = baseB * varK;
          if (oceanPal?.biolumGlow && shelfMix > 0.35 && n2 > 0.66) {
            const bioK = THREE.MathUtils.smoothstep(n2, 0.66, 0.92) * shelfMix * 0.55;
            er = oceanPal.biolumGlow[0] * bioK;
            eg = oceanPal.biolumGlow[1] * bioK;
            eb = oceanPal.biolumGlow[2] * bioK;
            hasEmissive = true;
          }
        }
        r = THREE.MathUtils.lerp(r, 214, ice);
        g = THREE.MathUtils.lerp(g, 223, ice);
        b = THREE.MathUtils.lerp(b, 220, ice);
      } else if (type === 'desert') {
        r = 168 + 48 * n; g = 128 + 42 * n; b = 88 + 30 * n;
        if (n2 < 0.44) { r *= 0.66; g *= 0.64; b *= 0.66; }      // maria
        const canyon = Math.pow(Math.max(0, 0.05 - Math.abs(ridge - 0.62)), 0.5) * 90;
        r -= canyon * 0.7; g -= canyon * 0.62; b -= canyon * 0.5;
        const polar = THREE.MathUtils.smoothstep(lat, 0.82, 0.98);
        r = THREE.MathUtils.lerp(r, 226, polar);
        g = THREE.MathUtils.lerp(g, 214, polar);
        b = THREE.MathUtils.lerp(b, 196, polar);
      } else if (type === 'ice') {
        r = 136 + 84 * n; g = 146 + 86 * n; b = 150 + 84 * n;
        const crack = Math.pow(Math.max(0, 0.08 - Math.abs(n2 - 0.48)), 0.55) * 118;
        r -= crack * 0.72; g -= crack * 0.4; b -= crack * 0.12;  // blue-shadowed cracks
        if (n3 > 0.62) { r -= 22; g -= 6; b += 10; }             // frozen mineral bloom
      } else if (type === 'lava') {
        r = 26 + 22 * n; g = 20 + 16 * n; b = 22 + 15 * n;
        const crack = Math.pow(Math.max(0, 0.085 - Math.abs(ridge - 0.5)) / 0.085, 1.7);
        const glow = THREE.MathUtils.clamp(crack * (0.55 + 0.45 * n2), 0, 1);
        r += glow * 70; g += glow * 14; b += glow * 4;
        er = 255 * glow; eg = 96 * glow; eb = 22 * glow;
        hasEmissive = true;
      } else if (type === 'toxic') {
        r = 106 + 42 * n; g = 118 + 46 * n; b = 52 + 26 * n;
        if (n2 > 0.6) { r *= 0.62; g *= 0.74; b *= 0.7; }
        const vein = Math.pow(Math.max(0, ridge - 0.88) / 0.12, 2);
        r += vein * 70; g += vein * 80; b += vein * 18;
      } else if (type === 'exotic') {
        const swirl = fbm2(u * 3 + n * 1.6, v * 6 - n2 * 1.2, seedNum + 11);
        r = 66 + 60 * swirl; g = 38 + 34 * swirl; b = 92 + 78 * swirl;
        const vein = Math.pow(Math.max(0, ridge - 0.86) / 0.14, 1.6);
        r += vein * 130; g += vein * 40; b += vein * 150;
        er = 120 * vein; eg = 30 * vein; eb = 150 * vein;
        hasEmissive = true;
      } else { // barren & fallback rock
        r = 76 + 96 * n; g = 68 + 82 * n; b = 63 + 68 * n;
        const crater = Math.pow(Math.max(0, 0.12 - Math.abs(n3 - 0.38)), 0.72) * 86;
        r -= crater; g -= crater; b -= crater;
      }

      const i = (y * w + x) * 4;
      d[i] = Math.max(0, Math.min(255, r));
      d[i + 1] = Math.max(0, Math.min(255, g));
      d[i + 2] = Math.max(0, Math.min(255, b));
      d[i + 3] = 255;
      ed[i] = er; ed[i + 1] = eg; ed[i + 2] = eb; ed[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  let emissiveMap = null;
  if (hasEmissive) {
    ectx.putImageData(eimg, 0, 0);
    emissiveMap = new THREE.CanvasTexture(emissiveC);
    emissiveMap.colorSpace = THREE.SRGBColorSpace;
    emissiveMap.wrapS = THREE.RepeatWrapping;
  }
  return { map, emissiveMap };
}

function bodyTextures(body, anisotropy) {
  const small = body.isMoon;
  // Preview worlds never occupy enough screen pixels to justify the old
  // 448px maps. Keeping the same seeded painter at a display-matched size
  // roughly halves the synchronous work performed when a system opens.
  const w = small ? 224 : 352, h = small ? 112 : 176;
  const key = `${body.seed}:${body.type}:${w}`;
  const tex = cachedTexture(key, () => paintBodyTexture(body, w, h));
  tex.map.anisotropy = anisotropy;
  return tex;
}

function makeCloudTexture(body) {
  const seedNum = 71 + (strHash32(body.seed) % 331);
  const key = `${body.seed}:cloud`;
  return cachedTexture(key, () => {
    const w = 352, h = 176;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(w, h), d = img.data;
    const threshold = { lush: 0.55, ocean: 0.5, toxic: 0.46, desert: 0.62, ice: 0.58 }[body.type] ?? 0.56;
    const tint = body.type === 'toxic' ? [204, 214, 148] : body.type === 'desert' ? [224, 204, 164] : [232, 239, 241];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const n = fbm2(x / w * 13, y / h * 9, seedNum);
        const a = Math.max(0, Math.min(1, (n - threshold) * 3.1));
        const i = (y * w + x) * 4;
        d[i] = tint[0]; d[i + 1] = tint[1]; d[i + 2] = tint[2]; d[i + 3] = a * 172;
      }
    }
    ctx.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  });
}

const CLOUD_TYPES = new Set(['lush', 'ocean', 'toxic', 'desert', 'ice']);

function atmosphereMaterial(color, opacity = 0.45) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.FrontSide, blending: THREE.AdditiveBlending,
    uniforms: { uColor: { value: new THREE.Color(color) }, uOpacity: { value: opacity } },
    vertexShader: `varying vec3 vN;varying vec3 vW;void main(){vN=normalize(mat3(modelMatrix)*normal);vec4 w=modelMatrix*vec4(position,1.);vW=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}`,
    fragmentShader: `uniform vec3 uColor;uniform float uOpacity;varying vec3 vN;varying vec3 vW;void main(){vec3 N=normalize(vN);vec3 V=normalize(cameraPosition-vW);vec3 L=normalize(vec3(0.0,1.12,0.0)-vW);float rim=pow(1.0-clamp(dot(V,N),0.0,1.0),3.0);float day=smoothstep(-0.32,0.45,dot(N,L));float a=rim*(0.12+0.88*day)*uOpacity;gl_FragColor=vec4(uColor*a,a);}`,
  });
}

function ringMaterial(body, innerR, outerR) {
  const spec = resolveRingSpec(body);
  return new THREE.ShaderMaterial({
    transparent: true, side: THREE.DoubleSide, depthWrite: false,
    uniforms: {
      uInnerR: { value: innerR },
      uOuterR: { value: outerR },
      uOpticalDepth: { value: spec.opticalDepth },
      uIceFraction: { value: spec.iceFraction },
      uSeed: { value: spec.seed },
      uGaps: { value: new THREE.Vector2(spec.gaps[0], spec.gaps[1]) },
    },
    vertexShader: `varying vec2 vRingXY;void main(){vRingXY=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `
      uniform float uInnerR, uOuterR, uOpticalDepth, uIceFraction, uSeed;
      uniform vec2 uGaps;
      varying vec2 vRingXY;
      ${RING_PROFILE_GLSL}
      void main() {
        float r = length(vRingXY);
        float u = (r - uInnerR) / max(uOuterR - uInnerR, 1e-4);
        if (u <= 0.001 || u >= 0.999) discard;
        float tau = ringOpticalDensityAt(u, uSeed, uGaps, uOpticalDepth);
        if (tau < 0.005) discard;
        float s1 = uSeed * 62.8318;
        float r1 = 0.5 + 0.5 * sin(u * 34.0 + s1);
        float r2 = 0.5 + 0.5 * sin(u * 89.0 - s1 * 1.73 + r1 * 1.4);
        vec3 rockA = vec3(0.46, 0.36, 0.28), rockB = vec3(0.68, 0.53, 0.39);
        vec3 midA = vec3(0.75, 0.66, 0.54), midB = vec3(0.88, 0.82, 0.72);
        vec3 iceA = vec3(0.74, 0.83, 0.93), iceB = vec3(0.92, 0.95, 0.99);
        vec3 loCol = uIceFraction < 0.5 ? mix(rockA, midA, uIceFraction * 2.0) : mix(midA, iceA, (uIceFraction - 0.5) * 2.0);
        vec3 hiCol = uIceFraction < 0.5 ? mix(rockB, midB, uIceFraction * 2.0) : mix(midB, iceB, (uIceFraction - 0.5) * 2.0);
        float bandMix = clamp(r1 * 0.45 + r2 * 0.35 + (u > uGaps.x ? 0.15 : 0.0) - (u < 0.21 ? 0.22 : 0.0), 0.0, 1.0);
        vec3 col = mix(loCol, hiCol, bandMix) * (1.0 - 0.32 * (1.0 - smoothstep(0.16, 0.25, u)));
        float alpha = clamp((1.0 - exp(-tau * 1.15)) * 0.78, 0.0, 0.82);
        gl_FragColor = vec4(col, alpha);
      }`,
  });
}

// ---------------------------------------------------------------------------
// star surface shader (animated granulation, parameterized by spectral color)
// ---------------------------------------------------------------------------
const starNoiseGLSL = `
float hash31(vec3 p){p=fract(p*.1031);p+=dot(p,p.yzx+33.33);return fract((p.x+p.y)*p.z);}
float n3(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);float n000=hash31(i+vec3(0,0,0));float n100=hash31(i+vec3(1,0,0));float n010=hash31(i+vec3(0,1,0));float n110=hash31(i+vec3(1,1,0));float n001=hash31(i+vec3(0,0,1));float n101=hash31(i+vec3(1,0,1));float n011=hash31(i+vec3(0,1,1));float n111=hash31(i+vec3(1,1,1));return mix(mix(mix(n000,n100,f.x),mix(n010,n110,f.x),f.y),mix(mix(n001,n101,f.x),mix(n011,n111,f.x),f.y),f.z);}
float fbm(vec3 p){float v=0.0,a=.5;for(int i=0;i<5;i++){v+=n3(p)*a;p=p*2.03+17.1;a*=.5;}return v;}`;

function starSurfaceMaterial(color) {
  const base = color.clone();
  const white = new THREE.Color(1, 1, 1);
  // Photosphere: near-white core, spectral colour towards the limb, darker
  // and redder right at the edge (limb darkening). Values above 1 feed bloom.
  const uniforms = {
    uTime: { value: 0 },
    uCore: { value: base.clone().lerp(white, 0.42).multiplyScalar(0.98) },
    uMid: { value: base.clone().multiplyScalar(0.86) },
    uLimb: { value: base.clone().multiplyScalar(0.5).lerp(new THREE.Color(0.5, 0.12, 0.03), 0.3) },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `varying vec3 vP;varying vec3 vWN;varying vec3 vWP;void main(){vP=normalize(position);vWN=normalize(mat3(modelMatrix)*normal);vec4 w=modelMatrix*vec4(position,1.0);vWP=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}`,
    fragmentShader: `precision highp float;varying vec3 vP;varying vec3 vWN;varying vec3 vWP;uniform float uTime;uniform vec3 uCore;uniform vec3 uMid;uniform vec3 uLimb;${starNoiseGLSL}
void main(){
  vec3 N=normalize(vWN);vec3 V=normalize(cameraPosition-vWP);
  float mu=clamp(dot(N,V),0.0,1.0);
  vec3 col=mix(uLimb,uMid,smoothstep(0.0,0.55,pow(mu,0.65)));
  col=mix(col,uCore,smoothstep(0.35,1.0,mu));
  // fine, low-contrast granulation that slowly boils; no blotches
  // convection cells: a coarse boiling mottle over fine granulation
  float cells=fbm(vP*9.0+vec3(uTime*.03,-uTime*.02,uTime*.025));
  float g=n3(vP*38.0+vec3(uTime*.05,-uTime*.04,uTime*.03))*0.6+n3(vP*80.0-vec3(uTime*.07))*0.4;
  col*=0.78+0.34*smoothstep(.28,.78,cells)+0.1*g;
  // faint supergranule brightening near the limb, keeps the disc alive
  float fac=smoothstep(.62,.9,fbm(vP*6.0+uTime*.015));
  col+=uMid*fac*0.08*(1.0-mu);
  gl_FragColor=vec4(col,1.0);
}`,
    toneMapped: false,
  });
  return { material, uniforms };
}

// Corona falloff baked into a sprite: flat inside the limb (hidden behind the
// photosphere by depth test), steep exponential skirt outside it.
function makeCoronaTexture(color, limbFraction, falloff, peak, size = 512) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  const tint = color.clone().lerp(new THREE.Color(1, 1, 1), 0.38);
  const rgb = `${Math.round(tint.r * 255)},${Math.round(tint.g * 255)},${Math.round(tint.b * 255)}`;
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    const d = Math.max(0, t - limbFraction) / Math.max(1e-3, 1 - limbFraction);
    const a = t <= limbFraction ? peak : peak * Math.exp(-d * falloff) * (1 - d) ** 1.5;
    g.addColorStop(t, `rgba(${rgb},${a.toFixed(4)})`);
  }
  x.fillStyle = g;
  x.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Limb flames: a camera-facing card around the photosphere that draws ragged,
// slowly boiling filaments just outside the limb. The disc itself hides the
// card's inner part, so only the fringe and its loops show.
function buildCoronaFlames(radius, color, seed = 0) {
  const extent = 1.75;
  const uniforms = {
    uTime: { value: 0 },
    uSeed: { value: (seed % 997) * 0.173 },
    uHot: { value: color.clone().lerp(new THREE.Color(1, 1, 1), 0.55) },
    uCool: { value: color.clone().multiplyScalar(0.9).lerp(new THREE.Color(1.0, 0.42, 0.12), 0.35) },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    // add light without touching canvas alpha: the chart's backdrop is CSS
    // behind a transparent canvas, and an opaque card would black it out
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
    toneMapped: false,
    vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
    fragmentShader: `precision highp float;
varying vec2 vUv;
uniform float uTime;
uniform float uSeed;
uniform vec3 uHot;
uniform vec3 uCool;
float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float v=0.0,a=0.5;for(int i=0;i<5;i++){v+=vn(p)*a;p=p*2.07+vec2(5.3,1.9);a*=0.5;}return v;}
void main(){
  vec2 c=(vUv-0.5)*2.0*${extent.toFixed(2)};
  float rr=length(c);
  if(rr<0.96) discard;
  vec2 dir=c/rr;
  float h=rr-1.0;
  // flame height varies around the limb; tongues lean and drift outward
  float body=fbm(dir*2.3+uSeed+vec2(uTime*0.02,-uTime*0.015));
  float reach=0.05+0.34*pow(body,2.4);
  float streak=fbm(dir*11.0+vec2(h*3.2-uTime*0.09,h*2.1+uSeed));
  float tongue=exp(-max(h,0.0)/max(reach*(0.55+streak),0.015));
  float fringe=smoothstep(0.96,1.0,rr);
  float wisps=pow(streak,2.0)*tongue;
  float intensity=(tongue*0.55+wisps*1.4)*fringe;
  vec3 col=mix(uCool,uHot,exp(-max(h,0.0)*9.0));
  gl_FragColor=vec4(col*intensity*0.9,0.0);
}`,
  });
  const size = radius * extent * 2;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size), material);
  mesh.renderOrder = 4;
  return { mesh, uniforms };
}

// ---------------------------------------------------------------------------
// gravity-well survey sheet: the chart's signature layer. One displaced polar
// mesh sagging under the star (and dimpled by every planet); its contour lines
// are drawn analytically per pixel so they never moire, and thin out where
// perspective packs them tighter than a few pixels.
// ---------------------------------------------------------------------------
const SHEET_MAX_MASSES = 24;

function buildGravitySheet(radius, masses, starColor, seed = 0) {
  const rings = 150;
  const segments = 256;
  const positions = new Float32Array((rings + 1) * segments * 3);
  for (let r = 0; r <= rings; r++) {
    const rr = Math.pow(r / rings, 1.55) * radius;
    for (let s = 0; s < segments; s++) {
      const a = s / segments * Math.PI * 2;
      const o = (r * segments + s) * 3;
      positions[o] = Math.cos(a) * rr;
      positions[o + 1] = 0;
      positions[o + 2] = Math.sin(a) * rr;
    }
  }
  const index = [];
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segments; s++) {
      const a = r * segments + s;
      const b = r * segments + (s + 1) % segments;
      const c = (r + 1) * segments + s;
      const d = (r + 1) * segments + (s + 1) % segments;
      index.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(index);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, -2, 0), radius * 1.05);

  const massData = [];
  for (let i = 0; i < SHEET_MAX_MASSES; i++) massData.push(new THREE.Vector4(0, 0, 0, 1));
  // Per-system asymmetry: the rings drift off the star towards the rim and the
  // whole field is stretched along one axis, so no two charts sag alike.
  const rng = makeRng('sheet:' + seed);
  const driftAngle = rng() * Math.PI * 2;
  const driftLength = radius * (0.08 + rng() * 0.07);
  const stretchAngle = rng() * Math.PI;
  // Contours follow rho^k: spacing widens away from the star, the classic read
  // of a well. Pick the step so rim lines sit ~radius/60 apart.
  const exponent = 0.7;
  const rimGap = Math.max(0.8, radius / 60);
  const spacing = exponent * Math.pow(radius * 0.75, exponent - 1) * rimGap;
  const uniforms = {
    uMass: { value: massData },
    uMassCount: { value: 0 },
    uStarCount: { value: 1 },
    uRadius: { value: radius },
    uBaseY: { value: ORBIT_PLANE_Y - 0.7 },
    uDepth: { value: 2.6 },
    uSpacing: { value: spacing },
    uExponent: { value: exponent },
    uWell: { value: new THREE.Vector2(3.0, 6.5) },
    uDrift: { value: new THREE.Vector2(Math.cos(driftAngle), Math.sin(driftAngle)).multiplyScalar(driftLength) },
    uStretch: { value: new THREE.Vector3(Math.cos(stretchAngle), Math.sin(stretchAngle), 1.1 + rng() * 0.1) },
    uSeed: { value: (seed % 1000) * 0.137 },
    uStarPos: { value: new THREE.Vector3(0, STAR_CENTER_Y, 0) },
    uLine: { value: new THREE.Color(0xd2d4cb) },
    uWarm: { value: starColor.clone().lerp(new THREE.Color(0xffffff), 0.3) },
    uTime: { value: 0 },
  };
  const common = `
uniform vec4 uMass[${SHEET_MAX_MASSES}];
uniform int uMassCount;
uniform int uStarCount;
uniform float uDepth;
float massTerm(int i,vec2 p){
  vec2 d=p-uMass[i].xy;
  float q=dot(d,d)/(uMass[i].w*uMass[i].w);
  // soft 1/r far field plus a tighter throat, so the star sits in a funnel
  return uMass[i].z*(0.72*inversesqrt(1.0+q)+0.28*exp(-q*1.6));
}
float wellAt(vec2 p){
  float f=0.0;
  for(int i=0;i<${SHEET_MAX_MASSES};i++){ if(i>=uMassCount) break; f+=massTerm(i,p); }
  return f;
}`;
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    extensions: { derivatives: true },
    vertexShader: `${common}
uniform float uBaseY;
varying vec2 vXZ;
varying vec3 vW;
void main(){
  vec3 p=position;
  p.y=uBaseY-wellAt(p.xz)*uDepth;
  vXZ=p.xz;
  vec4 w=modelMatrix*vec4(p,1.0);
  vW=w.xyz;
  gl_Position=projectionMatrix*viewMatrix*w;
}`,
    fragmentShader: `precision highp float;
${common}
uniform float uRadius;
uniform float uSpacing;
uniform float uExponent;
uniform vec2 uWell;
uniform vec2 uDrift;
uniform vec3 uStretch;
uniform float uSeed;
uniform vec3 uStarPos;
uniform vec3 uLine;
uniform vec3 uWarm;
varying vec2 vXZ;
varying vec3 vW;
float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float v=0.0,a=0.5;for(int i=0;i<4;i++){v+=vn(p)*a;p=p*2.03+vec2(7.1,3.7);a*=0.5;}return v;}
float contour(float v,float width){
  float fw=max(fwidth(v),1e-4);
  float d=abs(fract(v-0.5)-0.5)/fw;
  float line=1.0-smoothstep(width-0.5,width+0.5,d);
  // fade a contour family out before its lines crowd under ~3 px
  return line*(1.0-smoothstep(0.2,0.45,fw));
}
void main(){
  float r=length(vXZ);
  float t=clamp(r/uRadius,0.0,1.0);
  // the star's rings drift and stretch towards the rim; planets stay put
  vec2 axis=uStretch.xy;
  vec2 ps=vXZ-uDrift*pow(t,1.5);
  float along=dot(ps,axis);
  ps+=axis*along*(1.0/uStretch.z-1.0)*t;
  vec2 w=vXZ*0.03+uSeed;
  ps+=(vec2(fbm(w),fbm(w+5.2))-0.5)*(1.0+t*5.0);
  float fs=0.0, fp=0.0;
  for(int i=0;i<${SHEET_MAX_MASSES};i++){
    if(i>=uMassCount) break;
    if(i<uStarCount) fs+=massTerm(i,ps); else fp+=massTerm(i,vXZ);
  }
  // equal-radius rings from the star's own (inverted) profile, bent by planets
  float A=uWell.x, s=uWell.y;
  float q=A/max(fs+fp,1e-3);
  float rho=s*sqrt(max(q*q-1.0,0.0));
  float v=pow(rho+0.6,uExponent)/uSpacing;
  float minor=contour(v,0.6);
  float major=contour(v/5.0,0.8);
  // light: the wall that faces the star catches it; grazing sheet falls dark
  vec3 N=normalize(cross(dFdx(vW),dFdy(vW)));
  if(N.y<0.0) N=-N;
  vec3 L=uStarPos-vW;
  float dist=length(L);
  float lambert=clamp(dot(N,L/dist),0.0,1.0);
  float glow=exp(-dist*dist/(s*s*7.0));
  float shade=0.28+1.25*lambert*(0.45+0.55*exp(-dist/(uRadius*0.55)))+glow*1.6;
  vec3 col=mix(uLine,uWarm,clamp(glow*1.2+lambert*0.25,0.0,1.0));
  float rim=1.0-smoothstep(0.6,0.97,t);
  float a=(minor*0.045+major*0.03)*shade*rim;
  // faint warm pool where the star lights the sheet
  float pool=(0.03*glow+0.012*lambert*exp(-dist/(s*3.0)))*rim;
  vec3 outCol=col*a+uWarm*pool;
  float outA=max(a,pool);
  gl_FragColor=vec4(outCol/max(outA,1e-4),outA);
}`,
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.renderOrder = -2;
  mesh.frustumCulled = false;
  return { mesh, uniforms };
}

function createSelectionReticle(scene) {
  const group = new THREE.Group();
  const material = new THREE.LineBasicMaterial({
    color: 0x8abec7, transparent: true, opacity: 0.58, depthWrite: false, depthTest: false,
  });
  const arcLength = 0.48;
  for (let i = 0; i < 4; i++) {
    const center = i * Math.PI * 0.5 + Math.PI * 0.25;
    const pts = [];
    for (let j = 0; j <= 18; j++) {
      const a = center - arcLength * 0.5 + arcLength * j / 18;
      pts.push(new THREE.Vector3(Math.cos(a), Math.sin(a), 0));
    }
    const arc = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), material.clone());
    arc.renderOrder = 50;
    group.add(arc);
  }
  group.visible = false;
  group.renderOrder = 50;
  scene.add(group);
  return group;
}

// ---------------------------------------------------------------------------
// SystemView
// ---------------------------------------------------------------------------
export class SystemView {
  constructor({ host, labelHost, navArrow, nameTag, onSelect, describeBody, pixelRatioCap = 1.75 }) {
    this.host = host;
    this.labelHost = labelHost;
    this.navArrow = navArrow;
    this.nameTag = nameTag;
    this.onSelect = onSelect || (() => {});
    this.describeBody = describeBody || (() => '');
    this.pixelRatioCap = pixelRatioCap;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.rendererReady = false;
    this.rendererInitError = null;
    this.contextLost = false;
    this._onContextLost = (event) => {
      event.preventDefault();
      this.contextLost = true;
    };
    this._onContextRestored = () => {
      this.contextLost = false;
    };
    this.renderer.domElement.addEventListener('webglcontextlost', this._onContextLost, false);
    this.renderer.domElement.addEventListener('webglcontextrestored', this._onContextRestored, false);
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.pixelRatioCap));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.82;
    host.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x111717, 0.0045);
    this.camera = new THREE.PerspectiveCamera(37, 1, 0.1, 260);
    this.cameraTarget = new THREE.Vector3(0, 1.1, 0);
    this.defaultView = { azimuth: 0, elevation: 0.557, distance: 40 };
    this.cameraAzimuth = this.defaultView.azimuth;
    this.cameraElevation = this.defaultView.elevation;
    this.cameraDistance = this.defaultView.distance;
    this.responsiveFraming = 1;

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.3, 0.26, 0.82);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    // WebGLRenderer is synchronously ready; expose the same ready/await API
    // starmap.js relies on for switching into the system preview.
    this.rendererReady = true;
    this.readyPromise = Promise.resolve();

    this.scene.add(new THREE.HemisphereLight(0xa8b8bc, 0x0e1517, 0.62));
    this.fillLight = new THREE.DirectionalLight(0xe6edf2, 0.45);
    this.fillLight.position.set(-12, 8, 10);
    this.scene.add(this.fillLight);
    this.starLight = new THREE.PointLight(0xffe1b4, 860, 86, 1.6);
    this.starLight.position.set(0, STAR_CENTER_Y, 0);
    this.scene.add(this.starLight);

    this.world = new THREE.Group();
    this.scene.add(this.world);
    this.reticle = createSelectionReticle(this.scene);

    this.bodies = [];          // primary planet view-records
    this.moons = [];
    this.markers = [];
    this.pickMeshes = [];
    this.starUniformsList = [];
    this.selected = null;
    this.labelsVisible = true;
    this.preview = null;
    this.blackHoleRecord = null;
    this.timeHours = 0;
    this.retiredSystems = new Set();
    this.cleanupPromise = null;

    this._elapsed = 0;
    this._cameraTween = null;
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this._drag = null;
    this._bindInput();
    this.resize();
  }

  _bindInput() {
    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', (e) => {
      this._drag = { x: e.clientX, y: e.clientY, moved: 0 };
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (!this._drag) return;
      const dx = e.clientX - this._drag.x, dy = e.clientY - this._drag.y;
      this._drag.moved += Math.hypot(dx, dy);
      if (this._drag.moved > 2) this._cameraTween = null;
      this._drag.x = e.clientX;
      this._drag.y = e.clientY;
      this.cameraAzimuth -= dx * 0.0052;
      this.cameraElevation = THREE.MathUtils.clamp(this.cameraElevation + dy * 0.0038, 0.16, 1.22);
      this.updateCamera();
    });
    el.addEventListener('pointerup', (e) => {
      const drag = this._drag;
      this._drag = null;
      if (!drag || drag.moved > 5) return;
      this._pick(e);
    });
    el.addEventListener('pointercancel', () => { this._drag = null; });
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      this._cameraTween = null;
      this.cameraDistance *= Math.exp(e.deltaY * 0.00072);
      this.cameraDistance = THREE.MathUtils.clamp(this.cameraDistance, this.defaultView.distance * 0.55, this.defaultView.distance * 1.65);
      this.updateCamera();
    }, { passive: false });
  }

  _pick(event) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (!rect.width) return;
    this.pointer.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.pickMeshes, false);
    if (hits.length) {
      const record = hits[0].object.userData.record;
      if (record?.kind === 'planet') {
        this.onSelect(record.body);
        return;
      }
    }
    this.onSelect(null);
  }

  updateCamera() {
    const effectiveDistance = this.cameraDistance * this.responsiveFraming;
    const horizontal = Math.cos(this.cameraElevation) * effectiveDistance;
    this.camera.position.set(
      this.cameraTarget.x + Math.sin(this.cameraAzimuth) * horizontal,
      this.cameraTarget.y + Math.sin(this.cameraElevation) * effectiveDistance,
      this.cameraTarget.z + Math.cos(this.cameraAzimuth) * horizontal,
    );
    this.camera.lookAt(this.cameraTarget);
  }

  tweenCamera({
    fromAzimuth = this.cameraAzimuth, toAzimuth = this.cameraAzimuth,
    fromElevation = this.cameraElevation, toElevation = this.cameraElevation,
    fromDistance = this.cameraDistance, toDistance = this.cameraDistance,
    fromTarget = this.cameraTarget, toTarget = this.cameraTarget,
    duration = 0.42,
  } = {}) {
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || duration <= 0.01) {
      this._cameraTween = null;
      this.cameraAzimuth = toAzimuth;
      this.cameraElevation = toElevation;
      this.cameraDistance = toDistance;
      this.cameraTarget.copy(toTarget);
      this.updateCamera();
      return;
    }
    this._cameraTween = {
      startedAt: performance.now(),
      duration,
      fromAzimuth,
      toAzimuth,
      fromElevation,
      toElevation,
      fromDistance,
      toDistance,
      fromTarget: fromTarget.clone(),
      toTarget: toTarget.clone(),
    };
    this.cameraAzimuth = fromAzimuth;
    this.cameraElevation = fromElevation;
    this.cameraDistance = fromDistance;
    this.cameraTarget.copy(fromTarget);
    this.updateCamera();
  }

  beginIntro() {
    this.tweenCamera({
      fromAzimuth: this.defaultView.azimuth - 0.14,
      toAzimuth: this.defaultView.azimuth,
      fromElevation: Math.min(1.22, this.defaultView.elevation + 0.15),
      toElevation: this.defaultView.elevation,
      fromDistance: this.defaultView.distance * 1.72,
      toDistance: this.defaultView.distance,
      fromTarget: new THREE.Vector3(0, 1.1, 0),
      toTarget: new THREE.Vector3(0, 1.1, 0),
      duration: 0.56,
    });
  }

  beginOutro() {
    this.tweenCamera({
      toAzimuth: this.cameraAzimuth + 0.08,
      toElevation: Math.min(1.22, this.cameraElevation + 0.12),
      toDistance: this.cameraDistance * 1.48,
      toTarget: new THREE.Vector3(0, 1.1, 0),
      duration: 0.42,
    });
  }

  resetView({ immediate = false } = {}) {
    if (immediate) {
      this._cameraTween = null;
      this.cameraAzimuth = this.defaultView.azimuth;
      this.cameraElevation = this.defaultView.elevation;
      this.cameraDistance = this.defaultView.distance;
      this.cameraTarget.set(0, 1.1, 0);
      this.updateCamera();
      return;
    }
    this.tweenCamera({
      toAzimuth: this.defaultView.azimuth,
      toElevation: this.defaultView.elevation,
      toDistance: this.defaultView.distance,
      toTarget: new THREE.Vector3(0, 1.1, 0),
      duration: 0.38,
    });
  }

  setLabelsVisible(visible) {
    this.labelsVisible = visible;
    for (const marker of this.markers) marker.el.style.display = visible ? 'block' : 'none';
  }

  resize() {
    const w = Math.max(1, this.host.clientWidth || innerWidth);
    const h = Math.max(1, this.host.clientHeight || innerHeight);
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.pixelRatioCap));
    const aspect = w / h;
    this.responsiveFraming = 1 + Math.max(0, 1.55 - aspect) * 0.16;
    this.camera.fov = THREE.MathUtils.clamp(37 + Math.max(0, 1.55 - aspect) * 8, 37, 43);
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.updateCamera();
  }

  // -- system construction ---------------------------------------------------
  _disposeSystemObjects(objects) {
    for (const root of objects) root.traverse((object) => {
      // Sprite geometry is a shared Three.js singleton, not an owned buffer.
      // Destroying one halo's geometry invalidates every later Sprite draw.
      if (object.geometry && !object.isSprite) object.geometry.dispose();
      if (object.material) {
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of materials) {
          for (const value of Object.values(material.uniforms || {})) {
            if (value?.value?.isTexture) value.value.dispose();
          }
          if (material.map && !material.map.userData?.cached) material.map.dispose();
          material.dispose();
        }
      }
    });
  }

  _retireSystemObjects(objects) {
    if (!objects.length) return;
    this.retiredSystems.add({ objects });
  }

  clearSystem({ immediate = false } = {}) {
    const retiredObjects = [...this.world.children];
    this.world.clear();
    if (immediate) this._disposeSystemObjects(retiredObjects);
    else this._retireSystemObjects(retiredObjects);
    for (const marker of this.markers) marker.el.remove();
    this.markers = [];
    this.bodies = [];
    this.moons = [];
    this.pickMeshes = [];
    this.starUniformsList = [];
    this.selected = null;
    this.blackHoleRecord = null;
    this.sheet = null;
    this.sheetMasses = [];
    this.reticle.visible = false;
    if (this.navArrow) this.navArrow.style.display = 'none';
    if (this.nameTag) this.nameTag.style.display = 'none';
  }

  // StarMap switches its frame loop away from SystemView before calling this.
  // WebGL has no pending GPU work to fence, so we just release the retired
  // scene objects immediately and resolve. The method keeps a Promise shape
  // so starmap.js can `await` it the same way the old WebGPU path expected.
  suspend() {
    if (this.world.children.length || this.markers.length) this.clearSystem();
    if (this.cleanupPromise) return this.cleanupPromise;
    if (!this.retiredSystems.size) return Promise.resolve();
    this.cleanupPromise = Promise.resolve().then(() => {
      for (const retired of this.retiredSystems) this._disposeSystemObjects(retired.objects);
      this.retiredSystems.clear();
    }).finally(() => { this.cleanupPromise = null; });
    return this.cleanupPromise;
  }

  buildSystem(preview, timeHours) {
    this.clearSystem();
    this.preview = preview;
    this.timeHours = timeHours;
    const rand = makeRng(preview.star.id + ':sysview');
    const anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());

    this._buildBackdrop(rand);
    const primaryRecords = this._buildStars(preview, timeHours);
    this._buildOrbits(preview, timeHours, anisotropy, rand);
    const outermost = Math.max(14, this.starOrbitRadiusMax || 0, ...this.bodies.map((b) => b.orbitRadius));
    this._buildGravitySheet(preview, outermost);

    // frame the whole system: outermost orbit decides the default distance
    this.defaultView.elevation = preview.isBlackHoleSystem ? 0.21 : 0.557;
    this.defaultView.distance = THREE.MathUtils.clamp(outermost * 1.42, 34, 72);
    this.resetView({ immediate: true });
    return primaryRecords;
  }

  _sheetMasses(preview) {
    const masses = [];
    const stars = this.starRecords || [];
    if (preview.isBlackHoleSystem) {
      masses.push({ x: 0, z: 0, a: 3.4, s: 5.2 });
      for (const star of stars) {
        if (!star.orbitScale) continue;
        masses.push({ x: star.group.position.x, z: star.group.position.z, a: 0.5 + star.radius * 0.32, s: 1.6 + star.radius * 0.7, star });
      }
    } else {
      const total = preview.stars.reduce((sum, s) => sum + s.massSolar, 0) || 1;
      stars.forEach((star, i) => {
        const share = stars.length > 1 ? preview.stars[i].massSolar / total : 1;
        masses.push({ x: star.group.position.x, z: star.group.position.z, a: 3.0 * share, s: 6.5 * Math.sqrt(share) });
      });
    }
    for (const record of this.bodies) {
      if (record.body.type === 'blackHole') continue;
      masses.push({ x: record.group.position.x, z: record.group.position.z, a: 0.1 + record.radius * 0.12, s: 0.9 + record.radius * 0.55 });
    }
    masses.starCount = preview.isBlackHoleSystem ? 1 : stars.length;
    const out = masses.slice(0, SHEET_MAX_MASSES);
    out.starCount = masses.starCount;
    return out;
  }

  _buildGravitySheet(preview, outermost) {
    const color = new THREE.Color(preview.stars[0]?.color || 0xffffff);
    const masses = this._sheetMasses(preview);
    const sheet = buildGravitySheet(outermost * 1.34, masses, color, strHash32(preview.star.id));
    // The inversion reference sits above any summed peak (binaries, a planet
    // beside the star) so no region clips flat and creases the contours.
    const well = preview.isBlackHoleSystem ? new THREE.Vector2(3.4 * 1.5, 5.2) : new THREE.Vector2(3.0 * 1.5, 6.5);
    sheet.uniforms.uWell.value.copy(well);
    sheet.uniforms.uStarCount.value = masses.starCount || 1;
    sheet.uniforms.uStarPos.value.copy(this.starLight.position);
    this.sheetMasses = masses;
    this.sheet = sheet;
    this._syncSheetMasses();
    this.world.add(sheet.mesh);
  }

  _syncSheetMasses() {
    if (!this.sheet) return;
    const data = this.sheet.uniforms.uMass.value;
    this.sheetMasses.forEach((m, i) => {
      if (m.star) { m.x = m.star.group.position.x; m.z = m.star.group.position.z; }
      data[i].set(m.x, m.z, m.a, m.s);
    });
    this.sheet.uniforms.uMassCount.value = this.sheetMasses.length;
  }

  _buildBackdrop(rand) {
    // starfield
    const count = 4800;
    const pos = new Float32Array(count * 3), col = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const r = 58 + Math.pow(rand(), 0.28) * 98, a = rand() * Math.PI * 2, y = (rand() - 0.5) * 76;
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = y;
      pos[i * 3 + 2] = Math.sin(a) * r;
      const v = 0.40 + rand() * 0.48;
      col[i * 3] = v * 0.76;
      col[i * 3 + 1] = v * 0.84;
      col[i * 3 + 2] = v * 0.84;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const m = new THREE.PointsMaterial({
      size: 0.075, sizeAttenuation: true, vertexColors: true,
      transparent: true, opacity: 0.88, depthWrite: false,
    });
    this.world.add(new THREE.Points(g, m));

    // warm dust sheet under the orbital plane
    const dustTex = makeRadialTexture(768, 'rgba(255,232,198,.18)', 'rgba(174,139,103,.07)', 'rgba(70,55,40,0)');
    const dust = new THREE.Mesh(
      new THREE.PlaneGeometry(66, 55),
      new THREE.MeshBasicMaterial({ map: dustTex, transparent: true, opacity: 0.06, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    dust.rotation.x = -Math.PI / 2;
    dust.position.y = -2.55;
    dust.renderOrder = -3;
    this.world.add(dust);
  }

  _buildStars(preview, timeHours) {
    const records = [];
    const stars = preview.stars;
    const totalMass = stars.reduce((sum, star) => sum + star.massSolar, 0);
    let separation = null;
    if (!preview.isBlackHoleSystem && stars.length > 1 && preview.binaryOrbit) {
      separation = orbitalPosition(preview.binaryOrbit, timeHours, new THREE.Vector3());
    }
    const sepScale = stars.length > 1 && preview.binaryOrbit
      ? 7.4 / Math.max(preview.binaryOrbit.renderRadius, 1)
      : 0;
    const maxCapturedOrbit = preview.isBlackHoleSystem
      ? Math.max(...stars.map((star) => star.orbit?.renderRadius || 1))
      : 1;
    this.starOrbitRadiusMax = 0;

    stars.forEach((starSpec, index) => {
      const color = new THREE.Color(starSpec.color);
      const radius = preview.isBlackHoleSystem
        ? 1.1 + Math.min(0.65, starSpec.radiusRender / 2.8e7)
        : stars.length > 1
        ? 2.35 + Math.min(1.05, starSpec.radiusRender / 2.2e7)
        : 4.15;
      const group = new THREE.Group();
      group.position.set(0, STAR_CENTER_Y, 0);
      let capturedScale = 0;
      if (preview.isBlackHoleSystem && starSpec.orbit) {
        const orbitRadius = 19 + starSpec.orbit.renderRadius / maxCapturedOrbit * 22;
        capturedScale = orbitRadius / starSpec.orbit.renderRadius;
        this.starOrbitRadiusMax = Math.max(this.starOrbitRadiusMax, orbitRadius);
        const position = orbitalPosition(starSpec.orbit, timeHours, new THREE.Vector3());
        group.position.set(position.x * capturedScale, position.y * capturedScale + STAR_CENTER_Y, position.z * capturedScale);
        const points = [];
        for (let sample = 0; sample < 180; sample++) {
          const t = timeHours + starSpec.orbit.periodHours * sample / 180;
          const p = orbitalPosition(starSpec.orbit, t, new THREE.Vector3());
          points.push(new THREE.Vector3(p.x * capturedScale, p.y * capturedScale + STAR_CENTER_Y, p.z * capturedScale));
        }
        this.world.add(new THREE.LineLoop(
          new THREE.BufferGeometry().setFromPoints(points),
          new THREE.LineBasicMaterial({ color: 0xe1e6e5, transparent: true, opacity: 0.14 + (index % 3) * 0.02, depthWrite: false }),
        ));
      } else if (separation) {
        const share = (index === 0 ? -stars[1].massSolar : stars[0].massSolar) / totalMass;
        group.position.addScaledVector(separation, share * sepScale);
      }
      this.world.add(group);

      const { material, uniforms } = starSurfaceMaterial(color);
      this.starUniformsList.push(uniforms);
      const core = new THREE.Mesh(new THREE.IcosahedronGeometry(radius, 6), material);
      core.userData.record = { kind: 'star' };
      group.add(core);
      this.pickMeshes.push(core);

      // inner corona hugs the limb; the outer glow is a wide, faint bloom.
      const halo1 = new THREE.Sprite(new THREE.SpriteMaterial({
        map: makeCoronaTexture(color, 1 / 2.6, 4.6, 0.8), transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending, opacity: 0.6, toneMapped: false,
      }));
      halo1.scale.set(radius * 5.2, radius * 5.2, 1);
      group.add(halo1);
      const halo2 = new THREE.Sprite(new THREE.SpriteMaterial({
        map: makeCoronaTexture(color, 1 / 7, 3.6, 0.3, 256), transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending, opacity: 0.32, toneMapped: false,
      }));
      halo2.scale.set(radius * 14, radius * 14, 1);
      group.add(halo2);
      const prominences = new THREE.Group();
      group.add(prominences);
      const flames = buildCoronaFlames(radius, color, strHash32(preview.star.id + ':flame:' + index));
      group.add(flames.mesh);

      records.push({ group, core, halo1, halo2, prominences, flames, radius, uniforms, orbit: starSpec.orbit, orbitScale: capturedScale });
    });

    // light follows the primary, tinted by its spectral class
    const primaryColor = new THREE.Color(stars[0].color);
    this.starLight.color.copy(primaryColor).lerp(new THREE.Color(0xffffff), 0.42);
    if (preview.isBlackHoleSystem) {
      this.starLight.position.copy(records[0].group.position);
    } else if (stars.length > 1 && records[1]) {
      this.starLight.position.copy(records[0].group.position).lerp(records[1].group.position, 0.5);
    } else {
      this.starLight.position.set(0, STAR_CENTER_Y, 0);
    }
    this.starRecords = records;
    return records;
  }

  _visualPlanetRadius(body) {
    if (body.type === 'blackHole') return 2.7;
    const isGiant = body.type === 'gasGiant' || body.type === 'iceGiant';
    const maxVis = isGiant ? 2.35 : 1.98;
    return THREE.MathUtils.clamp(0.42 + Math.sqrt(body.radius / 250_000) * 0.85, 0.82, maxVis);
  }

  _moonOrbitExtent(moon, parentRadius, parentBodyRadius) {
    const scaleRef = Math.max((parentBodyRadius || 0) * 3.6, 1.3e6);
    return parentRadius + 0.65 + Math.min(1.4, (moon.orbit / scaleRef) * 1.15);
  }

  _buildOrbits(preview, timeHours, anisotropy, rand) {
    const primaries = preview.bodies.filter((body) => !body.isMoon);
    const moons = preview.bodies.filter((body) => body.isMoon);
    const maxOrbit = Math.max(...primaries.map((body) => body.orbit), 1);
    const bodyMeshes = new Map();

    // Compute non-overlapping visual orbit radii so enlarged rocky worlds
    // (such as the 1,200 km homeworld + its 3.6R moon) never intersect an
    // adjacent neighbour's sphere or moon track in the compressed chart.
    const starClearance = (this.starRecords || []).reduce(
      (maxR, s) => Math.max(maxR, (s.orbit?.renderRadius || 0) * (s.orbitScale || 0) + (s.radius || 2.5) * 1.45), 4.5);
    let minNextInner = starClearance + 1.2;
    const plannedOrbitRadii = primaries.map((body) => {
      if (body.type === 'blackHole') return 0;
      const baseOrbit = 9 + Math.log1p(body.orbit / 4e7) / Math.log1p(maxOrbit / 4e7) * 36;
      const visR = this._visualPlanetRadius(body);
      const childMoons = moons.filter((m) => m.parentSpec === body.index);
      const envelope = childMoons.reduce(
        (ext, m) => Math.max(ext, this._moonOrbitExtent(m, visR, body.radius) + 0.25),
        body.ringSystem?.present ? visR * 2.15 : visR,
      );
      const orbitR = Math.max(baseOrbit, minNextInner + envelope);
      minNextInner = orbitR + envelope + 1.15;
      return orbitR;
    });

    primaries.forEach((body, i) => this._buildPrimaryBody(body, i, {
      maxOrbit, plannedOrbitRadius: plannedOrbitRadii[i], timeHours, anisotropy, rand, bodyMeshes,
    }));
    // moons ride their parent's group so the whole system stays coherent
    for (const moon of moons) {
      const parent = bodyMeshes.get(moon.parentSpec);
      if (!parent) continue;
      this._buildMoon(moon, parent, { timeHours, anisotropy });
    }
  }

  // One primary body (star, planet, or black hole) with its orbit track,
  // mesh, clouds, atmosphere shell, ring and accretion structure. Black-hole
  // bodies short-circuit with `return` after assembling the compact-object
  // visual — the planet branch below only runs for non-black-hole primaries.
  _buildPrimaryBody(body, i, ctx) {
    const { maxOrbit, plannedOrbitRadius, timeHours, anisotropy, rand, bodyMeshes } = ctx;
    const isBlackHole = body.type === 'blackHole';
    const orbitRadius = isBlackHole ? 0
      : (plannedOrbitRadius ?? (9 + Math.log1p(body.orbit / 4e7) / Math.log1p(maxOrbit / 4e7) * 36));
    const k = isBlackHole ? 0 : orbitRadius / body.orbitSpec.renderRadius;
    let orbitLine = null;
    // true elliptical track, sampled from the same ephemeris the game uses
    if (!isBlackHole) {
      const pts = [];
      const samples = 200;
      for (let sIdx = 0; sIdx < samples; sIdx++) {
        const t = timeHours + body.orbitSpec.periodHours * sIdx / samples;
        const p = orbitalPosition(body.orbitSpec, t, new THREE.Vector3());
        pts.push(new THREE.Vector3(p.x * k, p.y * k + ORBIT_PLANE_Y, p.z * k));
      }
      const line = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: 0xe1e6e5, transparent: true, opacity: 0.26, depthWrite: false, depthTest: true }),
      );
      line.renderOrder = 1;
      this.world.add(line);
      orbitLine = line;
    }

    // Preserve the authored size hierarchy in the compressed system chart
    // while keeping terrestrial super-Earths distinct from gas giants.
    const visualRadius = this._visualPlanetRadius(body);
    const group = new THREE.Group();
    const pos = orbitalPosition(body.orbitSpec, timeHours, new THREE.Vector3());
    group.position.set(pos.x * k, pos.y * k + ORBIT_PLANE_Y, pos.z * k);
    this.world.add(group);

    if (isBlackHole) {
      group.position.set(0, STAR_CENTER_Y, 0);
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(visualRadius * 2.1, 24, 16),
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false }),
      );
      mesh.userData.record = { kind: 'planet', body };
      group.add(mesh);
      this.pickMeshes.push(mesh);

      const basis = computeBlackHoleBasis(body);
      const discOuter = visualRadius * 5.2;
      const volumeMaterial = makeBlackHoleVolumeMaterial({
        rs: visualRadius * 0.43,
        outerRadius: discOuter,
        spin: body.blackHole?.spin ?? 0.78,
        temperatureK: body.blackHole?.discTemperatureK || 4300,
        intensity: 0.92,
        discRight: basis.right,
        discNormal: basis.normal,
        discForward: basis.forward,
      });
      volumeMaterial.uniforms.uCenterWorld.value.copy(group.position);
      const volumeMesh = new THREE.Mesh(
        new THREE.SphereGeometry(discOuter * 1.24, 64, 48),
        volumeMaterial,
      );
      volumeMesh.frustumCulled = false;
      volumeMesh.renderOrder = 8;
      group.add(volumeMesh);

      const record = {
        kind: 'planet', body, group, mesh, volumeMaterial,
        cloud: null, radius: visualRadius, orbitRadius, spin: 0, moonPivots: [],
      };
      this.bodies.push(record);
      this.blackHoleRecord = record;
      bodyMeshes.set(body.index, record);
      this._addMarker(record);
      return;
    }

    const { map, emissiveMap } = bodyTextures(body, anisotropy);
    map.userData.cached = true;
    const material = new THREE.MeshStandardMaterial({
      map,
      roughness: body.type === 'ice' ? 0.72 : 0.9,
      metalness: 0,
    });
    if (emissiveMap) {
      emissiveMap.userData.cached = true;
      material.emissiveMap = emissiveMap;
      material.emissive = new THREE.Color(
        body.type === 'lava' ? 0xff7a26
          : (body.type === 'ocean' || body.type === 'lush') ? 0xffffff
          : 0xa04fd8,
      );
      material.emissiveIntensity = body.type === 'lava' ? 1.9
        : (body.type === 'ocean' || body.type === 'lush') ? 0.9
        : 0.6;
    }
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(visualRadius, 64, 44), material);
    mesh.rotation.y = rand() * Math.PI * 2;
    mesh.rotation.z = (body.axialTilt || 0) * 0.5;
    mesh.userData.record = { kind: 'planet', body };
    group.add(mesh);
    this.pickMeshes.push(mesh);

    let cloud = null;
    if (CLOUD_TYPES.has(body.type)) {
      const cloudTex = makeCloudTexture(body);
      cloudTex.userData.cached = true;
      cloud = new THREE.Mesh(
        new THREE.SphereGeometry(visualRadius * 1.018, 56, 38),
        new THREE.MeshStandardMaterial({ map: cloudTex, transparent: true, opacity: 0.62, depthWrite: false, roughness: 1 }),
      );
      group.add(cloud);
    }
    const atmoLook = atmosphereAppearance(body);
    if (atmoLook.visible && atmoLook.opacity > 0.02) {
      const shell = new THREE.Mesh(
        new THREE.SphereGeometry(visualRadius * 1.075, 48, 32),
        atmosphereMaterial(atmoLook.atmoHex, atmoLook.opacity),
      );
      group.add(shell);
    }
    const ringSpec = resolveRingSpec(body);
    if (ringSpec.present) {
      const innerR = visualRadius * Math.min(1.65, Math.max(1.28, ringSpec.innerRadiusRatio));
      const outerR = visualRadius * Math.min(2.85, Math.max(innerR / visualRadius + 0.55, ringSpec.outerRadiusRatio * 0.92));
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(innerR, outerR, 160, 2),
        ringMaterial(body, innerR, outerR),
      );
      ring.rotation.x = Math.PI / 2 + (Number.isFinite(body.axialTilt) ? Math.min(0.45, Math.max(-0.45, body.axialTilt * 0.7)) : 0.28);
      ring.rotation.z = (rand() - 0.5) * 0.35;
      group.add(ring);
    }

    const record = {
      kind: 'planet', body, group, mesh, cloud, radius: visualRadius,
      orbitRadius, orbitLine,
      spin: 0.00055 + (strHash32(body.seed) % 1000) / 1000 * 0.00025,
      moonPivots: [],
    };
    this.bodies.push(record);
    bodyMeshes.set(body.index, record);
    this._addMarker(record);
  }

  // One moon: pivot + mesh + faint orbit track. Rides the parent's group so
  // the whole system stays coherent as the primary moves along its ephemeris.
  _buildMoon(moon, parent, ctx) {
    const { timeHours, anisotropy } = ctx;
    const moonOrbit = this._moonOrbitExtent(moon, parent.radius, parent.body?.radius);
    const km = moonOrbit / moon.orbitSpec.renderRadius;
    const moonSize = 0.1 + Math.min(0.2, moon.radius / 300_000 * 0.2);
    const pivot = new THREE.Group();
    parent.group.add(pivot);
    const { map } = bodyTextures(moon, anisotropy);
    map.userData.cached = true;
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(moonSize, 32, 22),
      new THREE.MeshStandardMaterial({ map, roughness: 1, metalness: 0 }),
    );
    const pos = orbitalPosition(moon.orbitSpec, timeHours, new THREE.Vector3());
    mesh.position.set(pos.x * km, pos.y * km * 0.6, pos.z * km);
    pivot.add(mesh);
    // faint moon track
    const ringPts = [];
    for (let sIdx = 0; sIdx <= 72; sIdx++) {
      const t = timeHours + moon.orbitSpec.periodHours * sIdx / 72;
      const p = orbitalPosition(moon.orbitSpec, t, new THREE.Vector3());
      ringPts.push(new THREE.Vector3(p.x * km, p.y * km * 0.6, p.z * km));
    }
    const ring = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(ringPts),
      new THREE.LineBasicMaterial({ color: 0xc4d2d4, transparent: true, opacity: 0.14, depthWrite: false }),
    );
    pivot.add(ring);
    parent.moonPivots.push({ pivot, speed: 0.05 + (strHash32(moon.seed) % 100) * 0.001 });
    this.moons.push({ body: moon, mesh, parent });
  }

  _addMarker(record) {
    const el = document.createElement('div');
    el.className = record.body?.type === 'blackHole' ? 'worldLabel blackHole' : 'worldLabel';
    el.innerHTML = '<div class="diamond"></div><div class="wlText"><b></b><small></small></div>';
    el.querySelector('b').textContent = record.body?.name || '';
    el.querySelector('small').textContent = this.describeBody(record.body) || '';
    this.labelHost.appendChild(el);
    const yOffset = record.body?.type === 'blackHole' ? record.radius * 1.62 + 1.05 : record.radius + 0.78;
    this.markers.push({ record, el, offset: new THREE.Vector3(0, yOffset, 0) });
    el.style.display = this.labelsVisible ? 'block' : 'none';
  }

  selectBody(body) {
    this.selected = this.bodies.find((record) => record.body === body) || null;
    for (const marker of this.markers) {
      marker.el.classList.toggle('target', marker.record === this.selected);
    }
    for (const record of this.bodies) {
      if (!record.orbitLine) continue;
      const active = record === this.selected;
      record.orbitLine.material.opacity = active ? 0.62 : this.selected ? 0.16 : 0.26;
      record.orbitLine.material.color.set(active ? 0xf0ecdc : 0xe1e6e5);
    }
    if (!this.selected) {
      this.reticle.visible = false;
      if (this.navArrow) this.navArrow.style.display = 'none';
      if (this.nameTag) this.nameTag.style.display = 'none';
      if (this._cameraTween) this._cameraTween.toTarget.set(0, 1.1, 0);
      else if (this.cameraTarget.distanceToSquared(new THREE.Vector3(0, 1.1, 0)) > 0.01) {
        this.tweenCamera({ toTarget: new THREE.Vector3(0, 1.1, 0), duration: 0.34 });
      }
      return;
    }
    this.reticle.visible = true;
    if (this.navArrow) this.navArrow.style.display = 'block';
    // The marker itself now carries the name and type; the plated tag would
    // only repeat it.
    if (this.nameTag) this.nameTag.style.display = 'none';
    const pos = this.selected.group.position;
    const focusTarget = new THREE.Vector3(pos.x * 0.22, 1.1, pos.z * 0.22);
    if (this._cameraTween) {
      this._cameraTween.toTarget.copy(focusTarget);
    } else {
      this.tweenCamera({ toTarget: focusTarget, duration: 0.36 });
    }
  }

  frame(dt) {
    this._elapsed = (this._elapsed || 0) + dt;
    const t = this._elapsed;
    if (this._cameraTween) {
      const tw = this._cameraTween;
      const elapsed = (performance.now() - tw.startedAt) / 1000;
      const p = THREE.MathUtils.clamp(elapsed / Math.max(0.001, tw.duration), 0, 1);
      const ease = 1 - Math.pow(1 - p, 3);
      this.cameraAzimuth = THREE.MathUtils.lerp(tw.fromAzimuth, tw.toAzimuth, ease);
      this.cameraElevation = THREE.MathUtils.lerp(tw.fromElevation, tw.toElevation, ease);
      this.cameraDistance = THREE.MathUtils.lerp(tw.fromDistance, tw.toDistance, ease);
      this.cameraTarget.lerpVectors(tw.fromTarget, tw.toTarget, ease);
      this.updateCamera();
      if (p >= 1) this._cameraTween = null;
    }
    for (const uniforms of this.starUniformsList) uniforms.uTime.value = t;
    for (const star of this.starRecords || []) {
      star.core.rotation.y = t * 0.032;
      star.core.rotation.z = t * 0.012;
      star.prominences.rotation.y = t * 0.05;
      star.halo1.material.rotation = t * 0.018;
      star.halo2.material.rotation = -t * 0.012;
      if (star.flames) {
        star.flames.mesh.quaternion.copy(this.camera.quaternion);
        star.flames.uniforms.uTime.value = t;
      }
      if (star.orbit && star.orbitScale) {
        const position = orbitalPosition(star.orbit, this.timeHours + t * 18, new THREE.Vector3());
        star.group.position.set(position.x * star.orbitScale, position.y * star.orbitScale + STAR_CENTER_Y, position.z * star.orbitScale);
      }
    }
    if (this.sheet) {
      this.sheet.uniforms.uTime.value = t;
      if (this.preview?.isBlackHoleSystem) this._syncSheetMasses();
      this.sheet.uniforms.uStarPos.value.copy(this.starLight.position);
    }
    if (this.preview?.isBlackHoleSystem && this.starRecords?.[0]) {
      this.starLight.position.copy(this.starRecords[0].group.position);
    }
    for (const record of this.bodies) {
      record.mesh.rotation.y += record.spin * 60 * dt;
      if (record.volumeMaterial) {
        record.volumeMaterial.uniforms.uTime.value = t;
        record.group.getWorldPosition(record.volumeMaterial.uniforms.uCenterWorld.value);
      }
      if (record.cloud) record.cloud.rotation.y += record.spin * 80 * dt;
      for (const moon of record.moonPivots) moon.pivot.rotation.y += moon.speed * dt;
    }
    this._updateMarkers(t);
    if (!this.contextLost) this.composer.render();
  }

  _updateMarkers(t) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const w = rect.width, h = rect.height;
    if (!w || !h) return;
    const temp = new THREE.Vector3();
    const center = new THREE.Vector3();
    const view = new THREE.Vector3();
    for (const marker of this.markers) {
      center.copy(marker.record.group.position);
      view.copy(center).applyMatrix4(this.camera.matrixWorldInverse);
      center.project(this.camera);
      temp.copy(marker.record.group.position).add(marker.offset).project(this.camera);
      const x = (temp.x * 0.5 + 0.5) * w;
      const y = (-temp.y * 0.5 + 0.5) * h;
      const centerX = (center.x * 0.5 + 0.5) * w;
      const centerY = (-center.y * 0.5 + 0.5) * h;
      const visible = view.z < -this.camera.near && center.z > -1 && center.z < 1
        && centerX > 0 && centerX < w && centerY > 0 && centerY < h;
      marker.el.style.transform = `translate(${x}px,${y}px) translate(-50%,-50%)`;
      marker.el.style.opacity = visible ? '1' : '0';
    }
    if (this.selected) {
      const selR = this.selected.body?.type === 'blackHole'
        ? this.selected.radius * 1.48
        : this.selected.radius;
      this.reticle.position.copy(this.selected.group.position);
      this.reticle.quaternion.copy(this.camera.quaternion);
      this.reticle.scale.setScalar(selR * 1.30 * (1 + Math.sin(t * 1.35) * 0.006));

      temp.copy(this.selected.group.position)
        .add(new THREE.Vector3(0, -selR - 0.72, 0)).project(this.camera);
      if (this.navArrow) {
        this.navArrow.style.left = ((temp.x * 0.5 + 0.5) * w - 4) + 'px';
        this.navArrow.style.top = ((-temp.y * 0.5 + 0.5) * h - 4) + 'px';
      }
      temp.copy(this.selected.group.position)
        .add(new THREE.Vector3(selR * 0.72, -selR * 0.48, 0)).project(this.camera);
      if (this.nameTag) {
        this.nameTag.style.left = ((temp.x * 0.5 + 0.5) * w) + 'px';
        this.nameTag.style.top = ((-temp.y * 0.5 + 0.5) * h) + 'px';
      }
    }
  }

  dispose() {
    this.clearSystem();
    this.composer.dispose?.();
    for (const retired of this.retiredSystems) this._disposeSystemObjects(retired.objects);
    this.retiredSystems.clear();
    this.renderer.domElement.removeEventListener('webglcontextlost', this._onContextLost, false);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this._onContextRestored, false);
    this.renderer.dispose();
    this.renderer.forceContextLoss?.();
    this.renderer.domElement.remove();
  }
}
