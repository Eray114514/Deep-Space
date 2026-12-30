// A world on the star chart, with the land it really has: the maps from charts.js on a globe
// of one's own size, lit by the chart's suns. From far it is a planet under its clouds; from
// near a map in relief, that can be read by night too. (The chart draws with WebGL.)
import * as THREE from 'three';

const SHELL = 1.045, half = (from) => { if (typeof Float16Array === 'function') return new Uint16Array(new Float16Array(from).buffer); const to = new Uint16Array(from.length); for (let i = 0; i < to.length; i++) to[i] = THREE.DataUtils.toHalfFloat(Math.max(-60000, Math.min(60000, from[i]))); return to; };
const plate = (data, n, format, type, rows = n) => { const t = new THREE.DataTexture(data, n, rows, format, type); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t; };
const picture = (colour, n, rows) => { const t = plate(new Uint8Array(colour.buffer, colour.byteOffset, colour.length), n, THREE.RGBAFormat, THREE.UnsignedByteType, rows); t.colorSpace = THREE.SRGBColorSpace; return t; };
const heights = (height, n, rows) => plate(half(height), n, THREE.RedFormat, THREE.HalfFloatType, rows);
function cube(sides, type) {
  const t = new THREE.CubeTexture(sides); t.format = sides[0].format; t.type = type; t.colorSpace = sides[0].colorSpace;
  t.minFilter = t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; t.needsUpdate = true; return t;
}
let blankCube = null, blankPlate = null;
const blanks = () => { blankPlate ??= plate(new Uint8Array(4), 1, THREE.RGBAFormat, THREE.UnsignedByteType); blankCube ??= cube(Array.from({ length: 6 }, () => plate(new Uint8Array(4), 1, THREE.RGBAFormat, THREE.UnsignedByteType)), THREE.UnsignedByteType); };

const vertexShader = /* glsl */`
varying vec3 vWorld;
void main() {
  vec4 world = modelMatrix * vec4(position * ${SHELL.toFixed(3)}, 1.0);
  vWorld = world.xyz; gl_Position = projectionMatrix * viewMatrix * world;
}`;

// noise: field() and layers() of sysview-materials.js. ring: the shadow of rings.
const fragmentShader = (noise, ring) => /* glsl */`
${noise}
${ring}
varying vec3 vWorld;
uniform vec3 uLight[2], uFlux[2], uAir, uMapLight, uCentre, uPlain, uVapour, uSheetEast, uSheetNorth, uSheetHere;
uniform mat3 uToBody;
uniform mat4 projectionMatrix;
uniform samplerCube uHeight, uColour;
uniform sampler2D uSheetHeight, uSheetColour;
// uRise: radii to a metre, as they are drawn. uFloor, uTop: the lowest and highest ground, in radii so drawn
uniform float uHaze, uTime, uSeed, uRadius, uRise, uFloor, uTop, uTexel, uSheetTexel, uSheetHalf, uSheetTall, uSheetShare, uShown, uMap, uRead, uClouds, uLiquid, uPixel, uGlow;

vec3 onSheet(vec3 d) {
  float c = dot(d, uSheetHere);
  if (uSheetShare <= 0.0 || c <= 0.1) return vec3(0.5, 0.5, 0.0);
  vec2 p = vec2(dot(d, uSheetEast), -dot(d, uSheetNorth) / uSheetTall) / (c * uSheetHalf);
  return vec3(p * 0.5 + 0.5, uSheetShare * (1.0 - smoothstep(0.84, 0.985, max(abs(p.x), abs(p.y)))));
}
float heightAt(vec3 d) {
  float h = textureLod(uHeight, d, 0.0).r; vec3 s = onSheet(d);
  if (s.z > 0.0) h = mix(h, textureLod(uSheetHeight, s.xy, 0.0).r, s.z);
  return uLiquid > 0.5 ? max(h, 0.0) : h;
}
vec4 colourAt(vec3 d) {
  vec4 c = textureLod(uColour, d, 0.0); vec3 s = onSheet(d);
  return s.z > 0.0 ? mix(c, textureLod(uSheetColour, s.xy, 0.0), s.z) : c;
}
void main() {
  vec3 ro = uToBody * (cameraPosition - uCentre) / uRadius, rd = normalize(uToBody * (vWorld - cameraPosition));
  float b = dot(ro, rd), near2 = dot(ro, ro) - b * b, miss = sqrt(max(near2, 0.0)), foot = uPixel * -b;
  float low = 1.0 + uFloor, high = 1.0 + uTop, into = low * low - near2, over = high * high - near2, hit = -1.0;
  if (over > 0.0 && uTop - uFloor > foot * 0.7) {
    float from = -b - sqrt(over), to = into > 0.0 ? -b - sqrt(into) : -b + sqrt(over);
    int steps = int(clamp((to - from) / (uTop - uFloor) * 7.0, 8.0, 56.0)); float stride = (to - from) / float(steps), last = from;
    for (int i = 1; i <= steps; i++) {
      float t = from + float(i) * stride; vec3 p = ro + rd * t; float r = length(p);
      if (r < 1.0 + heightAt(p / r) * uRise) {
        float lo = last, hi = t;
        for (int k = 0; k < 6; k++) { float m = 0.5 * (lo + hi); vec3 q = ro + rd * m; float l = length(q); if (l < 1.0 + heightAt(q / l) * uRise) hi = m; else lo = m; }
        hit = hi; break;
      }
      last = t;
    }
    if (hit < 0.0 && into > 0.0) hit = to;
  } else if (1.0 - near2 > 0.0) hit = -b - sqrt(1.0 - near2);

  if (hit < 0.0) {
    // the air beyond the edge of the world
    float away = max(miss - 1.0, 0.0); vec3 q = normalize(ro - rd * b), light = vec3(0.0);
    for (int i = 0; i < 2; ++i) light += uFlux[i] * smoothstep(-0.34, 0.36, dot(q, uToBody * uLight[i]));
    vec3 glow = uAir * uHaze * light * 0.95 * exp(-away * 105.0) * (1.0 - smoothstep(0.026, 0.042, away));
    gl_FragColor = vec4(glow, 0.0); gl_FragDepth = 1.0;
    if (max(max(glow.r, glow.g), glow.b) < 0.0015) discard;
    return;
  }
  vec3 p = ro + rd * hit, d = normalize(p); float mu = clamp(-dot(rd, d), 0.0, 1.0), pixel = foot / max(mu, 0.2);
  float texel = max(mix(uTexel, uSheetTexel, step(0.5, onSheet(d).z)), pixel);
  vec3 e1 = normalize(cross(vec3(0.0, 1.0, 0.0), d) + vec3(1e-6, 0.0, 0.0)), e2 = cross(d, e1);
  float h = heightAt(d);
  vec2 slope = vec2(heightAt(normalize(d + e1*texel)) - heightAt(normalize(d - e1*texel)), heightAt(normalize(d + e2*texel)) - heightAt(normalize(d - e2*texel))) * uRise / (2.0*texel);
  vec4 seen = colourAt(d); float water = uLiquid * smoothstep(0.35, 0.8, seen.a);
  // the ground's own colours are those of ground at one's feet: from so far they are read a little lighter
  vec3 land = pow(seen.rgb, vec3(0.9)) * 1.75, ground = mix(land, seen.rgb * 1.5, water);
  float shown = smoothstep(0.0, 0.35, uShown * 1.35 - 0.35 * (0.5 + layers(d * 5.0 + uSeed).x));
  ground = mix(uPlain, ground, shown); slope *= shown; water *= shown;
  vec3 n = normalize(d - (e1*slope.x + e2*slope.y) * (1.0 - water));

  float cloud = 0.0, body_ = 0.0;
  if (uClouds > 0.0) {
    float a = d.y*0.81 + uTime*0.009;
    vec3 q = vec3(d.x*cos(a)-d.z*sin(a), d.y, d.z*cos(a)+d.x*sin(a))*6.2 + uSeed, wind = layers(q + 3.8), eddies = layers(q*2.1 + wind*1.35);
    float cirrus = layers(q*6.9 + eddies*1.65 + wind*4.8).y, mass = wind.x + eddies.x*0.54 + cirrus*0.33;
    cloud = smoothstep(-0.02, 0.5, mass) * uClouds; body_ = 0.89 + 0.29*cirrus;
    ground *= 1.0 - 0.19 * uClouds * smoothstep(-0.14, 0.06, mass);
  }
  // the side that is turned from the suns can still be read, on the world that is looked at
  float dayside = 0.0; for (int i = 0; i < 2; ++i) dayside = max(dayside, step(0.001, max(uFlux[i].r, uFlux[i].b)) * smoothstep(-0.16, 0.10, dot(d, uToBody * uLight[i])));
  float map = max(uMap, uRead * (1.0 - dayside));
  float edge = pow(1.0 - mu, 2.7);
  vec3 rgb = ground * mix(vec3(0.017,0.024,0.041), vec3(0.13,0.17,0.25) * (0.55 + 0.45*max(dot(n, normalize(vec3(0.0,1.0,0.0) - rd)), 0.0)), map) + vec3(0.003,0.005,0.009);
  for (int i = 0; i < 2; ++i) {
    vec3 L = uToBody * uLight[i]; float zenith = dot(d, L), day = smoothstep(-0.105, 0.12, zenith);
    // what stands between the ground and the sun
    float clear = 1.0;
    if (uTop - uFloor > foot && zenith > -0.05 && zenith < 0.7) {
      float reach = texel * 14.0;
      for (int k = 1; k <= 9; k++) { float s = reach * float(k*k) / 81.0; vec3 q = d * (1.0 + h*uRise) + L * s; float l = length(q); clear = min(clear, 1.0 + (l - 1.0 - heightAt(q/l)*uRise) / (s*0.16 + 1e-5)); }
      clear = clamp(clear, 0.0, 1.0);
    }
    float diffuse = max(dot(n, L), 0.0) * clear;
    float incidence = abs(dot(uRingNormal, uLight[i]));
    float shade = mix(1.0, ringShadowTransmission(normalize(vWorld - uCentre), uLight[i]), 0.60*smoothstep(0.018, 0.18, incidence));
    float halfway = max(dot(n, normalize(L - rd)), 0.0), glint = water * (1.0 - cloud) * (1.0 - map) * (0.62*pow(halfway, 190.0) + 0.03*pow(halfway, 60.0));
    vec3 surface = mix(ground * (day*0.092 + pow(diffuse, 0.86)), uVapour * body_ * day * (0.10 + 0.9*pow(max(zenith, 0.0), 0.8)), cloud);
    float scatter = smoothstep(-0.27, 0.41, zenith);
    surface += vec3(0.72,0.71,0.67) * glint * day + uAir * uHaze * scatter * (0.07*(1.0 - 0.6*map) + edge*1.9);
    surface += vec3(1.0,0.55,0.27) * uHaze * day * exp(-abs(zenith)*9.0) * 0.12 * (1.0 - map);
    rgb += uFlux[i] * (surface*shade + uAir*uHaze*edge*0.024);
  }
  // From near it is read as a map: lit from over the reader's left shoulder, a little cooler where it is night.
  if (map > 0.0) {
    float day = clamp(max(smoothstep(-0.14, 0.10, dot(d, uToBody * uLight[0])), smoothstep(-0.14, 0.10, dot(d, uToBody * uLight[1])) * step(0.01, uFlux[1].r)), 0.0, 1.0);
    vec3 sea = vec3(0.012, 0.034, 0.062) * water, lit = (ground + sea) * (0.20 + 1.16 * pow(max(dot(n, uMapLight), 0.0), 1.35)) * mix(vec3(0.44, 0.54, 0.76), vec3(1.0), day);
    rgb = mix(rgb, lit * 1.3 + uAir * uHaze * 0.012 * day, map * 0.88);
  }
  rgb += uGlow * vec3(1.9, 0.42, 0.06) * smoothstep(0.02, 0.20, seen.r - 2.2*seen.g) * shown;
  float cut = clamp((1.0 + uTop*step(foot, uTop) - miss) / max(foot, 1e-6), 0.0, 1.0);
  gl_FragColor = vec4(rgb * (0.8+0.2*smoothstep(0.0,0.55,mu)) * cut, cut);
  vec4 clip = projectionMatrix * viewMatrix * vec4(cameraPosition + (vWorld - cameraPosition) / length(vWorld - cameraPosition) * hit * uRadius, 1.0);
  gl_FragDepth = clip.z / clip.w * 0.5 + 0.5;
}`;

export function globeProgram(noise, ring, uniforms = {}) {
  blanks();
  return new THREE.ShaderMaterial({
    vertexShader, fragmentShader: fragmentShader(noise, ring), transparent: true, depthWrite: true,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendEquation: THREE.AddEquation,
    uniforms: {
      ...uniforms, uCentre: { value: new THREE.Vector3() }, uToBody: { value: new THREE.Matrix3() }, uRadius: { value: 1 },
      uHeight: { value: blankCube }, uColour: { value: blankCube }, uSheetHeight: { value: blankPlate }, uSheetColour: { value: blankPlate },
      uSheetEast: { value: new THREE.Vector3() }, uSheetNorth: { value: new THREE.Vector3() }, uSheetHere: { value: new THREE.Vector3() },
      uSheetHalf: { value: 1 }, uSheetShare: { value: 0 }, uSheetTall: { value: 1 }, uMapLight: { value: new THREE.Vector3(0, 1, 0) }, uSheetTexel: { value: 0.01 }, uTexel: { value: 0.03 },
      uRise: { value: 0 }, uFloor: { value: 0 }, uTop: { value: 0 }, uShown: { value: 0 }, uMap: { value: 0 }, uRead: { value: 0 }, uPixel: { value: 1e-3 }, uClouds: { value: 0 }, uLiquid: { value: 0 },
    },
  });
}

const _to = new THREE.Quaternion(), _turn = new THREE.Matrix4();

/** Keeps one globe's textures and dials. radius: of the sphere on the chart; size: of the world, in metres. */
export class ChartGlobe {
  constructor(material, { radius, size, liquid }) {
    this.material = material; this.radius = radius; this.size = size; this.liquid = liquid; this.serial = 0; this.sheet = null; this.own = [];
    material.uniforms.uRadius.value = radius; material.uniforms.uLiquid.value = liquid ? 1 : 0;
  }

  /** chart: from charts.js. near: 0 with the whole globe in view, 1 with its land filling the view. */
  frame(chart, mesh, { near, clouds, pixel, camera, read = 0 }, dt) {
    const u = this.material.uniforms;
    if (chart?.faces && chart.serial !== this.serial) {
      this.serial = chart.serial; this.#drop();
      const { faces, n } = chart;
      u.uHeight.value = this.#keep(cube(faces.map((f) => heights(f.height, n)), THREE.HalfFloatType));
      u.uColour.value = this.#keep(cube(faces.map((f) => picture(f.colour, n)), THREE.UnsignedByteType));
      u.uTexel.value = Math.PI / 2 / n; let low = 0; if (!this.liquid) for (const f of faces) for (const h of f.height) if (h < low) low = h;
      this.low = low; this.high = chart.highest;
    }
    if (chart?.faces) u.uShown.value = Math.min(1, u.uShown.value + dt / 0.7);
    // relief is drawn taller than it is, less so from near, where it is seen as it is
    const high = Math.max(this.high ?? 0, u.uSheetShare.value > 0 ? this.sheet.highest : 0), tallest = Math.max(1, this.high ?? 0) / this.size;
    const rise = Math.min(7 - 4.4 * near, 0.024 / tallest) / this.size;
    u.uRise.value = rise; u.uTop.value = Math.min(0.04, Math.max(0, high) * rise); u.uFloor.value = (this.low ?? 0) * rise;
    u.uMap.value = near; u.uRead.value += (read - u.uRead.value) * Math.min(1, dt * 5); u.uClouds.value = clouds; u.uPixel.value = pixel;
    mesh.getWorldPosition(u.uCentre.value); mesh.getWorldQuaternion(_to).invert(); u.uToBody.value.setFromMatrix4(_turn.makeRotationFromQuaternion(_to));
    u.uMapLight.value.set(-0.52, 0.56, 0.72).normalize().transformDirection(camera.matrixWorld).applyQuaternion(_to);
    const sheet = near > 0.25 ? chart?.sheet : null;
    if (sheet && sheet !== this.sheet) this.#lay(sheet);
    const want = sheet && this.sheet === sheet ? 1 : 0; u.uSheetShare.value += Math.sign(want - u.uSheetShare.value) * Math.min(Math.abs(want - u.uSheetShare.value), dt / 0.3);
  }

  #lay(sheet) {
    const u = this.material.uniforms, { east, north } = sheet.frame;
    if (this.sheet?.centre !== sheet.centre) u.uSheetShare.value = 0;
    this.sheet = sheet; this.plates?.forEach((t) => t.dispose()); this.plates = [heights(sheet.height, sheet.n, sheet.rows), picture(sheet.colour, sheet.n, sheet.rows)];
    [u.uSheetHeight.value, u.uSheetColour.value] = this.plates; u.uSheetEast.value.copy(east); u.uSheetNorth.value.copy(north); u.uSheetHere.value.copy(sheet.centre);
    u.uSheetHalf.value = Math.tan(sheet.span / 2); u.uSheetTexel.value = sheet.span / sheet.n; u.uSheetTall.value = sheet.rows / sheet.n;
  }

  #keep(texture) { this.own.push(texture); return texture; }
  #drop() { for (const t of this.own.splice(0)) t.dispose(); }
  dispose() { this.#drop(); this.plates?.forEach((t) => t.dispose()); this.plates = null; this.material.uniforms.uHeight.value = this.material.uniforms.uColour.value = blankCube; }
}
