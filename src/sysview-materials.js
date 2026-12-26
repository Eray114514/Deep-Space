// The chart uses the flight weather lattice and giant cloud deck. Rocky
// surfaces are sampled on the sphere, without a UV seam or a CPU map bake.
import * as THREE from 'three';
import { makeRng, strHash32 } from './rng.js';
import { atmosphereAppearance } from './atmosphere-chemistry.js';
import { createOceanClimate, oceanVisualPalette } from './ocean-climate.js';
import { weatherTexture } from './giant-deck.js';
import { GiantWeather, GIANT_VORTICES } from './giant-weather.js';
import { weatherFunctions, weatherUniformsGLSL } from './giant-cloud-belts.js';
import { RING_SHADOW_GLSL, ringShadowUniforms } from './rings.js';

const sphereVertex = /* glsl */`
varying vec3 vLocal, vNormalW, vWorld;
void main() {
  vLocal = normal;
  vNormalW = mat3(modelMatrix) * normal;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

const noise = /* glsl */`
precision highp sampler3D;
uniform sampler3D uPattern;
vec3 field(vec3 p) {
  vec3 t = fract(p);
  vec3 q = floor(p) + t*t*(3.0-2.0*t);
  float pixel = max(length(dFdx(p)),length(dFdy(p)));
  vec3 n = textureLod(uPattern, (q+0.5)/32.0, 0.0).rgb - 0.5;
  return n * (1.0-smoothstep(0.28,1.56,pixel));
}
vec3 layers(vec3 p) {
  vec3 f = field(p);
  p = p.yzx * 2.07 + 8.3;
  f += field(p) * 0.53;
  p = p.zxy * 2.13 - 9.7;
  f += field(p) * 0.28;
  return f + field(p * 2.08) * 0.15;
}`;

const rock = /* glsl */`
${noise}
uniform float uSeed, uTime, uKind;
uniform vec3 uDeep, uShelf, uCoast, uBio;
void surface(vec3 d, out vec3 albedo, out float relief, out float water, out vec3 emission) {
  vec3 p = d * 3.35 + uSeed;
  vec3 land = layers(p);
  vec3 folds = layers(p * 3.6 + land * 2.2);
  vec3 fine = layers(p * 12.5 + folds * 1.85);
  float lat = abs(d.y);
  float level = land.r + 0.45 * folds.x + 0.22 * fine.x;
  float ridge = abs(folds.y + 0.4 * fine.y);
  float grit = fine.g + 0.44 * field(p * 49.0).r;
  float light = clamp(0.52 + 0.81*level + 0.48 * folds.z + 0.33 * grit, 0.0, 1.0);
  relief = 0.34 * level - 0.22 * ridge + 0.09 * grit;
  emission = vec3(0.0);
  water = 0.0;
  if (uKind == 1.0 || uKind == 2.0) {
    float h = level + (uKind == 2.0 ? -0.65 : -0.035);
    water = 1.0 - smoothstep(-0.02, 0.006, h);
    vec3 ocean = mix(uDeep, uShelf, smoothstep(-0.83, -0.06, h));
    ocean = mix(ocean, uCoast, smoothstep(-0.17, 0.0, h));
    vec3 terrain = mix(vec3(0.045,0.10,0.042), vec3(0.41,0.31,0.16),
      smoothstep(-0.24, 0.37, land.y + folds.z*0.5 + grit*0.4));
    terrain *= 0.6 + 0.85 * light;
    terrain += vec3(0.19,0.15,0.09) * (1.0 - smoothstep(0.0,0.065,h));
    albedo = mix(terrain, ocean, water);
    emission = uBio * water * smoothstep(0.22,0.64,folds.z) * smoothstep(-0.32,0.0,h) * 0.17;
    float polar = smoothstep(0.81,0.98,lat + level*0.23 + fine.x*0.09);
    albedo = mix(albedo, vec3(0.68,0.8,0.86), polar);
    relief *= 1.0 - water;
    water *= 1.0 - polar;
  } else if (uKind == 3.0) {
    albedo = mix(vec3(0.21,0.069,0.033),vec3(0.86,0.59,0.33),light);
    albedo *= 0.72 + 0.44*smoothstep(0.04,0.29,ridge);
    albedo = mix(albedo, vec3(0.84,0.8,0.7), smoothstep(0.93,1.02,lat + level*0.11));
  } else if (uKind == 4.0) {
    float cracks = (1.0-smoothstep(0.0,0.055,ridge))*smoothstep(-0.23,0.18,land.z);
    vec3 shade = mix(vec3(0.028,0.11,0.18),vec3(0.34,0.18,0.09),fract(uSeed));
    albedo = mix(shade, vec3(0.86,0.89,0.91), clamp(0.11+light*0.87-cracks*0.29,0.0,1.0));
  } else if (uKind == 5.0 || uKind == 7.0) {
    bool lava = uKind == 5.0;
    float vents = (1.0 - smoothstep(0.0,0.077,ridge)) * smoothstep(-0.21,0.24,level);
    albedo = mix(vec3(0.029,0.021,0.025),lava ? vec3(0.25,0.14,0.09) : vec3(0.35,0.14,0.48),light);
    emission = (lava ? vec3(2.4,0.31,0.019) : vec3(0.5,0.13,0.75)) * vents;
  } else if (uKind == 6.0) {
    // Pale clay, basalt and rust, and salt where water has dried up.
    albedo = mix(vec3(0.15,0.11,0.09), vec3(0.36,0.28,0.20), light);
    vec3 iron = mix(vec3(0.046,0.042,0.041), vec3(0.29,0.13,0.05), light);
    albedo = mix(albedo, iron, smoothstep(-0.04, 0.24, land.z + 0.45*folds.y));
    albedo = mix(albedo, vec3(0.60,0.57,0.50), 0.85*smoothstep(0.16, 0.40, 0.35*land.y - level + 0.2*grit));
  } else {
    vec3 basalt = mix(vec3(0.038,0.043,0.047), vec3(0.21,0.114,0.072),fract(uSeed));
    albedo = mix(basalt,vec3(0.55,0.48,0.41),light*light);
  }

  if (uKind == 1.0 || uKind == 2.0 || uKind == 6.0 || uKind == 3.0) {
    float a = d.y*0.81 + uTime*0.009;
    vec3 q = vec3(d.x*cos(a)-d.z*sin(a),d.y,d.z*cos(a)+d.x*sin(a))*6.2 + uSeed;
    vec3 wind = layers(q + 3.8);
    vec3 eddies = layers(q*2.1 + wind*1.35);
    float cirrus = layers(q*6.9 + eddies*1.65 + wind*4.8).y;
    float mass = wind.x + eddies.x*0.54 + cirrus*0.33;
    float cloud = smoothstep(-0.12,0.42,mass + (uKind == 6.0 ? 0.26 : 0.0));
    cloud *= uKind == 3.0 ? 0.21 : 0.91;
    vec3 vapor = uKind == 6.0 ? vec3(0.80,0.76,0.63) : vec3(0.76,0.81,0.88);
    albedo = mix(albedo * (1.0 - 0.19*smoothstep(-0.14,0.06,mass)), vapor*(0.89+0.29*cirrus), cloud);
    water *= 1.0 - cloud;
    relief += cloud * 0.042;
  }
}`;

const bodyFragment = /* glsl */`
varying vec3 vLocal, vNormalW, vWorld;
uniform vec3 uLight[2], uFlux[2], uAir;
uniform float uHaze;
#ifdef GIANT
uniform int uSamples;
#endif
${RING_SHADOW_GLSL}
#ifdef GIANT
${weatherUniformsGLSL}
uniform int uStormCount;
uniform vec4 uCenters[${GIANT_VORTICES}], uShapes[${GIANT_VORTICES}];
${weatherFunctions(false, { compact: true })}
#else
${rock}
#endif
void main() {
  vec3 d = normalize(vLocal);
  vec3 N = normalize(vNormalW), V = normalize(cameraPosition - vWorld);
  float mu = clamp(dot(N,V),0.0,1.0);
  vec3 color, emission = vec3(0.0);
  float water = 0.0, relief = 0.0;
  #ifdef GIANT
    vec3 du = dFdx(d), dv = dFdy(d);
    float pixel = max(length(du), length(dv));
    color = vec3(0.0);
    for (int j=0; j<uSamples; ++j) {
      vec3 offset = (j < 2 ? -0.25 : 0.25)*du + ((j%2) == 0 ? -0.25 : 0.25)*dv;
      color += weatherDeck(normalize(d+offset), pixel).color * 0.25;
    }
  #else
    surface(d, color, relief, water, emission);
  #endif
  // Scale relief by the visible footprint so small discs don't sparkle.
  vec3 dx = dFdx(vWorld), dy = dFdy(vWorld);
  vec3 gradient = normalize(dx) * dFdx(relief) + normalize(dy) * dFdy(relief);
  vec3 normal = normalize(N - gradient * 0.68);
  float edge = pow(1.0-mu, 2.7);
  vec3 rgb = color * vec3(0.017,0.024,0.041) + vec3(0.003,0.005,0.009);
  for (int i=0; i<2; ++i) {
    vec3 L = uLight[i];
    float zenith = dot(N,L);
    float day = smoothstep(-0.105,0.12,zenith);
    float diffuse = max(dot(normal,L),0.0);
    float sun = day * (0.092 + pow(diffuse,0.81));
    // The preview sun subtends a large angle. Soften narrow ring
    // shadows near the equinox rather than sampling a subpixel slit.
    float incidence = abs(dot(uRingNormal,L));
    float shade = mix(1.0,ringShadowTransmission(N,L),0.60*smoothstep(0.018,0.18,incidence));
    float specular = pow(max(dot(N,normalize(L+V)),0.0),96.0) * water;
    vec3 lit = color * sun + vec3(0.72,0.71,0.67) * specular*day;
    float scatter = smoothstep(-0.27,0.41,zenith);
    lit += uAir * uHaze * scatter * (0.07 + edge*2.3);
    lit += vec3(1.0,0.55,0.27) * uHaze * day * exp(-abs(zenith)*9.0) * 0.12;
    rgb += uFlux[i] * (lit*shade + uAir*uHaze*edge*0.024);
  }
  gl_FragColor = vec4(rgb * (0.8+0.2*smoothstep(0.0,0.55,mu)) + emission, 1.0);
}`;

function oceanUniforms(body) {
  const palette = oceanVisualPalette(createOceanClimate(body.seed, {
    type: body.type,
    equilibriumK: body.equilibriumK,
    water: body.tuning?.seaWater || body.seaWater,
    oceanClass: body.tuning?.oceanClass || body.tuning?.oceanProfile || body.oceanProfile || null,
  }));
  const linear = (rgb) => new THREE.Color().fromArray(rgb).multiplyScalar(1/255).convertSRGBToLinear();
  return {
    uDeep: { value: linear(palette.sysDeep) }, uShelf: { value: linear(palette.sysMid) },
    uCoast: { value: linear(palette.sysShallow) }, uBio: { value: linear(palette.biolumGlow || [0, 0, 0]) },
  };
}

function giantUniforms(body, hours) {
  const ice = body.type === 'iceGiant';
  const weather = new GiantWeather(body.seed, ice, body.equilibriumK);
  weather.setTime(hours);
  return {
    uSamples: { value: 4 }, uIce: { value: ice ? 1 : 0 }, uSeed: { value: makeRng(body.seed + ':giant-weather')() * Math.PI * 2 },
    uProfile: { value: weather.profile }, uDrift: { value: weather.drift },
    uStormCount: { value: weather.storms.length },
    uCenters: { value: weather.storms.map(v => v.center) },
    uShapes: { value: weather.storms.map(v => v.shape) },
  };
}

const kinds = ['barren', 'lush', 'ocean', 'desert', 'ice', 'lava', 'toxic', 'exotic'];

export function chartMaterial(body, center, stars, hours, clock) {
  const air = atmosphereAppearance(body);
  const giant = body.type === 'gasGiant' || body.type === 'iceGiant';
  const kind = Math.max(0, kinds.indexOf(body.type));
  const sources = stars.slice(0, 2);
  const directions = [new THREE.Vector3(0,1,0), new THREE.Vector3(0,1,0)];
  const flux = [new THREE.Color(0), new THREE.Color(0)];
  // Distance is compressed for the chart. Normalise exposure across orbits,
  // but keep each star's direction, relative contribution and spectral tint.
  const weights = sources.map(s => s.radius ** 2 / Math.max(1, s.group.position.distanceToSquared(center)));
  sources.forEach((star, i) => {
    directions[i].subVectors(star.group.position, center).normalize();
    flux[i].copy(star.color).lerp(new THREE.Color(0xffffff), 0.69)
      .multiplyScalar(1.29 * weights[i] / (weights[0] + (weights[1] || 0)));
  });
  return surfaceProgram(giant, {
    ...ringShadowUniforms(),
    uLight: { value: directions }, uFlux: { value: flux },
    uPattern: { value: weatherTexture() }, uSeed: { value: strHash32(body.seed) % 49157 / 1024 },
    uAir: { value: new THREE.Color(air.atmoHex) }, uHaze: { value: air.visible ? air.opacity : 0 },
    uTime: clock, uKind: { value: kind },
    ...(kind === 1 || kind === 2 ? oceanUniforms(body) : {}),
    ...(giant ? giantUniforms(body, hours) : {}),
  });
}

function surfaceProgram(giant, uniforms = {}) {
  return new THREE.ShaderMaterial({
    defines: giant ? { GIANT: 1 } : {},
    uniforms, vertexShader: sphereVertex, fragmentShader: bodyFragment,
  });
}

// Keep one program reference per heavy shader while the map exists. Linking
// these on the galaxy layer overlaps the work with browsing and avoids
// driver recompiles when the last planet of a class leaves a system.
export function previewPrograms() {
  const group = new THREE.Group();
  // Normals are part of Three's program cache key, even for ShaderMaterial.
  const geometry = new THREE.SphereGeometry(1, 8, 6);
  const white = new THREE.Color(0xffffff);
  group.add(new THREE.Mesh(geometry, surfaceProgram(false)), new THREE.Mesh(geometry, surfaceProgram(true)),
    new THREE.Mesh(geometry, photosphere(white, 0, { value: 0 })), corona(1, white, 0, { value: 0 }));
  return group;
}

export function photosphere(color, seed, clock) {
  const cool = color.b < 0.85;
  const edge = cool ? (color.g < 0.5 ? 0xff6a16 : 0xff8a15) : 0x569bff;
  return new THREE.ShaderMaterial({
    uniforms: {
      uPattern: { value: weatherTexture() }, uTime: clock, uSeed: { value: seed },
      uEdge: { value: new THREE.Color(edge) }, uBright: { value: color.clone().lerp(new THREE.Color(0xffffff), 0.24) },
    },
    vertexShader: sphereVertex,
    fragmentShader: /* glsl */`
      ${noise}
      varying vec3 vLocal, vNormalW, vWorld;
      uniform float uTime, uSeed;
      uniform vec3 uEdge, uBright;
      void main() {
        vec3 p = normalize(vLocal);
        float mu = clamp(dot(normalize(vNormalW), normalize(cameraPosition-vWorld)),0.0,1.0);
        vec3 q = p*4.8 + uSeed;
        vec3 convection = layers(q + uTime*0.028);
        vec3 flow = layers(q*2.7 + 1.87*convection - uTime*0.054);
        vec3 filaments = layers(q*8.6 + flow*2.57 + convection*3.8 + uTime*0.07);
        float granules = field(p*114.0 + flow*2.0 + uTime*0.14).x;
        float heat = 0.48 + 0.52*convection.r + 0.54*flow.y + 0.41*filaments.z + granules*0.23;
        float plage = 1.0 - smoothstep(0.0,0.12,abs(flow.g + filaments.g*0.5));
        float spots = smoothstep(0.34,0.57,convection.y + flow.r*0.34 + filaments.x*0.21);
        heat = clamp(heat + 0.142*plage + 0.19*mu - 0.34*spots,0.0,1.0);
        vec3 tint = mix(uEdge, uBright, smoothstep(0.26,1.14,heat));
        float radiance = (0.77 + heat*heat*2.08 + plage*0.22) * (0.66 + 0.51*mu);
        gl_FragColor = vec4(tint * radiance * (1.0 - 0.66*spots),1.0);
      }`,
  });
}

// A thin chromosphere and looping prominences at the apparent limb.
// Evaluate in Cartesian coordinates to keep the ribbon noise continuous.
export function corona(radius, color, seed, clock) {
  const tint = color.b < 0.85 ? (color.g < 0.5 ? 0xff5d14 : 0xffad39) : 0x79baff;
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: clock, uPattern: { value: weatherTexture() }, uSeed: { value: seed },
      uHot: { value: color }, uTint: { value: new THREE.Color(tint) },
    },
    vertexShader: `
      varying vec2 vDisk;
      void main() {
        vDisk = (uv - 0.5) * 3.1;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);
      }`,
    fragmentShader: /* glsl */`
      ${noise}
      varying vec2 vDisk;
      uniform float uTime, uSeed;
      uniform vec3 uHot, uTint;
      void main() {
        float r = length(vDisk);
        if (r < 0.96 || r > 1.48) discard;
        vec2 d = vDisk/r;
        float h = max(0.0,r-1.0);
        float t = uTime*0.12;
        vec3 drift = vec3(d*4.0, t*0.17+uSeed);
        vec3 large = layers(drift);
        vec3 curls = layers(vec3(d*22.0 + large.xy*1.7, h*13.0-t+uSeed));
        vec3 threads = layers(vec3(d*75.0 + curls.xy*1.9, h*34.0-t*2.3+uSeed));
        float reach = 0.022+0.072*smoothstep(-0.15,0.42,large.r)+0.04*curls.x;
        float spicules = exp(-h/max(0.008,reach)) * max(0.0,0.6+curls.y+threads.x*1.36);
        float loops = 0.0;
        for (int i=0; i<5; ++i) {
          float a = float(i)*2.39996 + uSeed + 0.08*sin(t*0.28+float(i));
          vec2 n = vec2(cos(a),sin(a));
          float width = 0.09+0.04*cos(a*7.0);
          vec2 q = vDisk - n*(1.015+0.024*sin(a*12.0));
          float arc = length(vec2(dot(q,n)*0.66,dot(q,vec2(-n.y,n.x))));
          float dist = abs(arc-width+0.029*curls.g+0.008*threads.z);
          loops += exp(-dist*128.0)*(0.43+0.88*threads.y+0.39*curls.x);
        }
        float power = (1.25*exp(-h*66.0) + spicules*1.4 + loops) * (1.0-smoothstep(0.2,0.45,h));
        gl_FragColor = vec4(mix(uTint,uHot,exp(-h*44.0))*power,1.0);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(radius * 3.1, radius * 3.1), material);
  mesh.renderOrder = 4;
  return mesh;
}
