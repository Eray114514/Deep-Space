// Giants wear the clouds they have in flight (webgpu/world/giant-atlas.js). Worlds with
// ground to stand on show their real land (atlas/chart-globe.js).
import * as THREE from 'three';
import { strHash32 } from './rng.js';
import { weatherHoursAt } from './world-clock.js';
import { atmosphereAppearance } from './atmosphere-chemistry.js';
import { bandTexture, paletteTexture, weatherTexture } from './giant-deck.js';
import { GiantWeather } from './giant-weather.js';
import { RING_SHADOW_GLSL, ringShadowUniforms } from './rings.js';
import { globeProgram } from './atlas/chart-globe.js';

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

const SPOTS = 6;
const bodyFragment = /* glsl */`
varying vec3 vLocal, vNormalW, vWorld;
uniform vec3 uLight[2], uFlux[2], uAir;
uniform float uHaze, uSeed;
uniform vec3 uSun;
${RING_SHADOW_GLSL}
${noise}
uniform samplerCube uMap;
uniform sampler2D uBands, uPalette;
uniform float uKnown;
uniform vec4 uVeil, uCenters[${SPOTS}], uShapes[${SPOTS}], uLooks[${SPOTS}];
vec4 bandAt(float y, float row) { return textureLod(uBands, vec2(asin(clamp(y,-1.0,1.0))/3.14159265 + 0.5, row), 0.0); }
vec3 dyed(float tone, float hue) {
  return textureLod(uPalette, vec2((clamp(tone,0.0,1.0)*31.0 + 0.5)/32.0, (clamp(hue,0.0,1.0)*3.0 + 0.5)/4.0), 0.0).rgb;
}
// Its bands and great spots, before the clouds are there
vec4 sketch(vec3 d) {
  vec3 a = field(d*vec3(5.0,11.0,5.0) + uSeed), b = field((d + a*0.05)*vec3(15.0,34.0,15.0) + uSeed*1.7), e = field((d + b*0.02)*vec3(47.0,121.0,47.0) - uSeed);
  float y = d.y + (0.012 + 0.030*bandAt(d.y,0.25).w)*(a.x*0.9 + b.x*0.62 + e.x*0.2);
  vec4 c = vec4(bandAt(y,0.25).z + 0.10*a.y + 0.07*b.y, 0.5 + 0.45*b.z + 0.4*e.y, clamp(bandAt(y,0.75).x + 0.2*a.z,0.0,0.7), 0.0);
  for (int i=0; i<${SPOTS}; ++i) {
    vec4 s = uCenters[i], shape = uShapes[i];
    if (dot(d,s.xyz) < 0.8) continue;
    vec3 east = normalize(vec3(-s.z,0.0,s.x));
    float r = length(vec2(dot(d,east), dot(d,cross(east,s.xyz))/shape.x))/s.w + 0.12*b.x;
    c = mix(c, vec4(uLooks[i].x, uLooks[i].w, uLooks[i].y, 0.0), (1.0 - smoothstep(0.7,1.0,r))*shape.w);
  }
  return c;
}
void main() {
  vec3 d = normalize(vLocal);
  vec3 N = normalize(vNormalW), V = normalize(cameraPosition - vWorld);
  float mu = clamp(dot(N,V),0.0,1.0);
  vec4 dye = uKnown < 1.0 ? sketch(d) : vec4(0.0);
  float shape = 1.0;
  if (uKnown > 0.0) {
    dye = mix(dye, textureCube(uMap, d), uKnown);
    // The tops that stand toward the light, in the body's own axes
    vec3 side = normalize(uSun - d*dot(uSun,d) + vec3(0.00001));
    vec4 next = textureCube(uMap, normalize(d + side*0.0045));
    shape += uKnown*clamp(1.5*(dye.y - next.y) + 0.35*(dye.x - next.x) + 0.3*(dye.w - next.w), -0.45, 0.5);
  }
  float young = smoothstep(0.06, 0.80, dye.w);
  vec3 color = mix(dyed(dye.x, dye.z), mix(dyed(1.0, dye.z), vec3(0.95,0.95,0.93), 0.6), 0.85*young);
  color *= (0.80 + 0.38*dye.y)*shape;
  color = mix(color, uVeil.rgb*(0.62 + 0.38*dye.x), uVeil.a)*0.94;
  float edge = pow(1.0-mu, 2.7);
  vec3 rgb = color * vec3(0.017,0.024,0.041) + vec3(0.003,0.005,0.009);
  for (int i=0; i<2; ++i) {
    vec3 L = uLight[i];
    float zenith = dot(N,L);
    float day = smoothstep(-0.105,0.12,zenith);
    float diffuse = max(zenith,0.0);
    float sun = day * (0.092 + pow(diffuse,0.81));
    // The preview sun subtends a large angle. Soften narrow ring
    // shadows near the equinox rather than sampling a subpixel slit.
    float incidence = abs(dot(uRingNormal,L));
    float shade = mix(1.0,ringShadowTransmission(N,L),0.60*smoothstep(0.018,0.18,incidence));
    vec3 lit = color * sun;
    float scatter = smoothstep(-0.27,0.41,zenith);
    lit += uAir * uHaze * scatter * (0.07 + edge*2.3);
    lit += vec3(1.0,0.55,0.27) * uHaze * day * exp(-abs(zenith)*9.0) * 0.12;
    rgb += uFlux[i] * (lit*shade + uAir*uHaze*edge*0.024);
  }
  gl_FragColor = vec4(rgb * (0.8+0.2*smoothstep(0.0,0.55,mu)), 1.0);
}`;

function giantUniforms(body, hours) {
  const weather = new GiantWeather(body.seed, body.type === 'iceGiant', body.equilibriumK), { climate } = weather;
  weather.setTime(weatherHoursAt(hours));
  const spots = weather.storms.slice(0, SPOTS);
  return {
    uMap: { value: null }, uKnown: { value: 0 }, uSun: { value: new THREE.Vector3(0, 1, 0) },
    uBands: { value: bandTexture(climate) }, uPalette: { value: paletteTexture(climate) },
    uVeil: { value: new THREE.Vector4(...climate.veilTint, climate.veil) },
    uCenters: { value: spots.map((v) => v.center) }, uShapes: { value: spots.map((v) => v.shape) }, uLooks: { value: spots.map((v) => new THREE.Vector4(...v.look)) },
  };
}

/** The clouds giant-atlas.js worked out ({ size, faces }), as this canvas can show them. */
export function giantClouds({ size, faces }) {
  const cube = new THREE.CubeTexture(faces.map((data) => { const t = new THREE.DataTexture(data, size, size); t.needsUpdate = true; return t; }));
  cube.minFilter = THREE.LinearMipmapLinearFilter; cube.magFilter = THREE.LinearFilter;
  cube.generateMipmaps = true; cube.flipY = false; cube.needsUpdate = true;
  return cube;
}

// What a world is before its map is there, and how much of it lies under cloud.
const PLAIN = { lush: 0x3b4c42, ocean: 0x24414f, desert: 0x9a6a45, ice: 0x9fb0bb, lava: 0x33211c, toxic: 0x7a6b4a, exotic: 0x5b4a63, barren: 0x66605a };
const CLOUDS = { lush: 0.8, ocean: 0.8, toxic: 0.82, desert: 0.16 };

export function chartMaterial(body, center, stars, hours, clock) {
  const air = atmosphereAppearance(body);
  const giant = body.type === 'gasGiant' || body.type === 'iceGiant';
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
  const shared = {
    ...ringShadowUniforms(),
    uLight: { value: directions }, uFlux: { value: flux },
    uPattern: { value: weatherTexture() }, uSeed: { value: strHash32(body.seed) % 49157 / 1024 },
    uAir: { value: new THREE.Color(air.atmoHex) }, uHaze: { value: air.visible ? air.opacity : 0 },
    uTime: clock,
  };
  if (giant) return giantProgram({ ...shared, ...giantUniforms(body, hours) });
  const material = globeProgram(noise, RING_SHADOW_GLSL, {
    ...shared, uPlain: { value: new THREE.Color(PLAIN[body.type] ?? PLAIN.barren) }, uGlow: { value: body.type === 'lava' ? 1 : 0 },
    uVapour: { value: body.type === 'toxic' ? new THREE.Color().setRGB(0.80, 0.76, 0.63) : new THREE.Color().setRGB(0.76, 0.81, 0.88) },
  });
  material.userData.clouds = air.visible ? CLOUDS[body.type] ?? 0 : 0;
  return material;
}

const giantProgram = (uniforms = {}) => new THREE.ShaderMaterial({ uniforms, vertexShader: sphereVertex, fragmentShader: bodyFragment });

// Keep one program reference per heavy shader while the map exists. Linking
// these on the galaxy layer overlaps the work with browsing and avoids
// driver recompiles when the last planet of a class leaves a system.
export function previewPrograms() {
  const group = new THREE.Group();
  // Normals are part of Three's program cache key, even for ShaderMaterial.
  const geometry = new THREE.SphereGeometry(1, 8, 6);
  const white = new THREE.Color(0xffffff);
  group.add(new THREE.Mesh(geometry, globeProgram(noise, RING_SHADOW_GLSL)), new THREE.Mesh(geometry, giantProgram()),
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
