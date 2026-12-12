// Camera-centred warp medium. A formation front moves from the vanishing
// point over the hull. Stars and fog share that front on entry and exit.
import * as THREE from 'three';
import { webgpuPort } from './webgpu/registry.js';

export const CONDUIT_PERIOD = 36000.0;

const FORMATION = /* glsl */`
uniform float uEnter;   // 0..1 formation front
uniform float uExit;    // 0..1 opening front
uniform float uDMax;    // conduit length
uniform float uScale;   // radius / 60
// A soft front travelling equal ratios of depth per unit time. This gives
// both the distant opening and the last passing banks time on screen.
float formation(float d){
  float depth = clamp(d / uDMax, 0.0, 1.0);
  float phase = .83 - .68 * log2(1.0 + 48.0 * depth) / log2(49.0);
  return smoothstep(phase - .145, phase + .145, uEnter)
    * (1.0 - smoothstep(phase - .145, phase + .145, uExit));
}
// The axis wanders: the far conduit curves away, the near part stays on the
// heading so it lines up with the real sky at entry and exit.
uniform vec2 uBend;
vec2 bendAt(float d){
  float q = max(d, 0.0) / (1800.0 * uScale);
  return uBend * 1800.0 * uScale * q * q / (1.0 + q);
}
`;

// A back-facing box supplies one direction per visible pixel. The optical
// depth comes from samples in space, independent of the box faces.
const FOG_VERT = /* glsl */`
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vRay;
void main(){
  vRay = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}
`;

const FOG_FRAG = /* glsl */`
#include <common>
#include <logdepthbuf_pars_fragment>
precision highp sampler3D;
uniform sampler3D uCloud;
uniform float uDrift;
uniform float uR;
uniform vec3 uColThroat;
varying vec3 vRay;
${FORMATION}
vec3 cloud(vec3 uv){ return texture(uCloud, uv).rgb; }
void main(){
  #include <logdepthbuf_fragment>
  vec3 ray = normalize(vRay);
  vec2 aim = ray.xy - uBend * .63 * max(-ray.z, 0.0);
  float angle = length(aim);
  float face = smoothstep(.1, .9, -ray.z);
  // Ease into a finite integration distance. At the throat a 1/angle
  // step would skip whole cloud cells, producing concentric hard bands.
  float farZ = 2.45 * inversesqrt(angle * angle + .125 * .125);
  float stride = farZ / float(FOG_STEPS);
  float transmit = 1.0;
  vec3 scatter = vec3(.0);
  // March a ribbon of gas around a curved, hollow axis. Large masses
  // advect as a body; the boundary shears into fine illuminated filaments.
  // Fade fine structure before its footprint spans the distant throat.
  float resolve = smoothstep(.075, .32, angle);
  for (int i = 0; i < FOG_STEPS; i++) {
    float z = (float(i) + .5) * stride;
    float depth = -ray.z * z;
    vec2 xy = ray.xy * z - bendAt(depth * uR) / uR;
    float radius = length(xy);
    float spin = .94 * log2(1.0 + z * .47) - .42 * radius;
    vec2 spiral = vec2(cos(spin), sin(spin));
    vec2 crossSection = xy * spiral.x + vec2(-xy.y, xy.x) * spiral.y;
    vec3 uv = vec3(crossSection * .285, depth * .073 + uDrift);
    vec3 warp = cloud(uv * .5 + vec3(.38, .52, .11)) - vec3(.5);
    vec3 cell = cloud(uv + .35 * warp);
    vec3 fine = cloud(uv * 3.0 + .81 * warp + .29 * cell);
    cell = mix(vec3(.5), cell, .5 + .5 * resolve);
    float body = dot(cell, vec3(.44, .42, .14)) + .30 * warp.x
      + resolve * dot(fine - vec3(.5), vec3(.23, .14, .09));
    float inner = .87 + .52 * warp.y + .2 * cell.b;
    float height = radius - inner + (body - .5) * .96;
    float bank = smoothstep(-.25, .48, height) * (1.0 - smoothstep(1.0, 1.7, height));
    float sheet = exp(-abs(height - .045) * 8.0);
    float gas = smoothstep(.28, .74, body);
    float density = (bank * (.24 + 1.85 * gas) + 1.15 * sheet) * formation(depth * uR);
    float horizon = smoothstep(.024, .106, angle);
    float opacity = 1.0 - exp(-density * min(stride, .68) * horizon);
    // Blue reflected light, black extinction lanes and a warm, backlit
    // seam coexist in the same gas. Highlights only live on exposed folds.
    float lit = smoothstep(.34, .78, cell.x + .46 * warp.z + .2 * (fine.g - .5) * resolve);
    float rim = sheet * (.105 + 2.9 * lit * lit) + .24 * gas * lit * lit;
    float heat = smoothstep(.48, .85, cell.y - .36 * warp.x);
    vec3 ice = mix(vec3(.039, .095, .44), vec3(.17, .71, 1.28), lit);
    vec3 flame = mix(ice, vec3(1.75, .53, .16), heat * heat);
    vec3 radiance = vec3(.002, .004, .015) + vec3(.007, .015, .062) * gas
      + flame * rim * (.21 + 1.36 * smoothstep(.4, 7.5, depth));
    scatter += transmit * opacity * radiance;
    transmit *= 1.0 - opacity;
  }

  // An oblique veil close to the eye. A continuous projection gives its
  // torn edges detail without increasing the volume sample count.
  float range = .79 / max(length(ray.xy), .035);
  vec3 nearPoint = ray * range;
  float twist = .39 * log2(1.0 + range);
  vec2 plane = nearPoint.xy * cos(twist) + vec2(-nearPoint.y, nearPoint.x) * sin(twist);
  vec3 uv = vec3(plane * .59, -nearPoint.z * .16 + uDrift * 1.5);
  vec3 rolls = cloud(uv);
  vec3 shear = cloud(uv * 2.0 + rolls * .19);
  vec3 threads = cloud(uv * 4.0 + shear * .13 + rolls * .27);
  float torn = .53 * rolls.r + .27 * shear.x + .20 * threads.g;
  float veil = smoothstep(.16, .55, angle) * formation(-nearPoint.z * uR);
  float wisp = exp(-abs(torn - .62) * 22.0) * smoothstep(.4, .85, rolls.r);
  scatter *= 1.0 - .88 * veil * smoothstep(.33, .71, torn);
  scatter += veil * wisp * vec3(.046, .14, .25);
  // Opaque backing only behind the moving front. The opening's centre
  // shares the same bend and the star colour changes under full coverage.
  float backdrop = formation(min(uDMax, -ray.z * uR / max(angle, .012)));
  float light = .085 * exp(-angle * 5.5) + .73 * exp(-angle * 19.0) + 6.4 * exp(-angle * 89.0);
  vec3 sky = vec3(.002, .004, .018) + face * light * mix(vec3(.39, .68, 1.15), uColThroat, .62);
  float alpha = 1.0 - transmit * (1.0 - backdrop);
  vec3 color = scatter + transmit * backdrop * sky;
  color += backdrop * face * vec3(.08, .20, .48) * exp(-angle * 12.0);
  color += backdrop * face * uColThroat * .75 * exp(-abs(aim.y) * 195.0 - abs(aim.x) * 13.0);
  gl_FragColor = vec4(color / max(alpha, .001), alpha);
}
`;

// Preserve the full-resolution hull depth test when reconstructing filtered fog.
const FOG_LOOKUP_VERT = /* glsl */`
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vScreen;
void main(){
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  vScreen = gl_Position.xyw;
  #include <logdepthbuf_vertex>
}
`;

const FOG_LOOKUP_FRAG = /* glsl */`
#include <common>
#include <logdepthbuf_pars_fragment>
uniform sampler2D tFog;
varying vec3 vScreen;
void main(){
  #include <logdepthbuf_fragment>
  gl_FragColor = texture2D(tFog, .5 + .5*vScreen.xy/vScreen.z);
}
`;

// Periodic trilinear fields at three scales. Baked once so marching a ray
// costs texture fetches rather than dozens of procedural hashes per sample.
function cloudNoise() {
  const size = 72;
  const rnd = mulberry32(0x75edcb);
  const lattice = (n) => {
    const data = Float32Array.from({ length: n ** 3 }, rnd);
    const at = (x,y,z) => data[x % n + n * (y % n + n * (z % n))];
    const fade = (x) => x*x*(3-2*x);
    const mix = (a,b,t) => a+(b-a)*t;
    return (x,y,z) => {
      x *= n/size; y *= n/size; z *= n/size;
      const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
      const dx = fade(x-i), dy = fade(y-j), dz = fade(z-k);
      const row = (j,k) => mix(at(i,j,k),at(i+1,j,k),dx);
      return mix(mix(row(j,k),row(j+1,k),dy),mix(row(j,k+1),row(j+1,k+1),dy),dz);
    };
  };
  const broad = lattice(5), billow = lattice(13), fine = lattice(32);
  const data = new Uint8Array(size ** 3 * 4);
  let i = 0;
  for (let z = 0; z < size; z++) for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const a = broad(x,y,z), b = billow(x,y,z), c = fine(x,y,z);
    data[i++] = 255*(.82*a+.18*b);
    data[i++] = 255*(.17*a+.63*b+.20*c);
    data[i++] = 255*c;
    data[i++] = 255;
  }
  const volume = new THREE.Data3DTexture(data, size, size, size);
  volume.format = THREE.RGBAFormat;
  volume.minFilter = volume.magFilter = THREE.LinearFilter;
  volume.wrapS = volume.wrapT = volume.wrapR = THREE.RepeatWrapping;
  volume.needsUpdate = true;
  return volume;
}

// The old foreground star field now carries dust inside the passage only.
const STAR_VERT = /* glsl */`
#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec4 aSeed;   // r0, theta, z01, magnitude
attribute vec3 aColor;
uniform float uTravel;
uniform float uFieldNear;
uniform float uFieldLen;
uniform float uStreak;
uniform vec2 uRes;
uniform float uPx;
uniform float uR;
uniform float uGain;
uniform vec3 uColFil;
varying vec3 vColor;
varying float vAlpha;
varying vec2 vQ;
varying float vLen;
varying float vHW;
${FORMATION}
void main(){
  float r0 = aSeed.x;
  float th = aSeed.y;
  float mag = aSeed.w;
  float z = uFieldNear - uFieldLen + mod(aSeed.z * uFieldLen + uTravel, uFieldLen);
  float d = -z;
  // Only dust embedded in the luminous medium, never in front of a
  // planet or open sky. Keep the particles moving through full enclosure.
  float F = formation(d);
  float r = uR * (.54 + .46 * r0);
  vec2 axis = bendAt(d);
  vec3 head = vec3(cos(th) * r + axis.x, sin(th) * r + axis.y, z);
  float exposure = mix(.13, .8, mag);
  vec3 tail = head - vec3(0.0, 0.0, uStreak * exposure);
  tail.z = max(tail.z, uFieldNear - uFieldLen);

  vec4 hv = modelViewMatrix * vec4(head, 1.0);
  vec4 tv = modelViewMatrix * vec4(tail, 1.0);
  const float NZ = -0.5;
  vAlpha = 0.0; vQ = vec2(0.0); vLen = 0.0; vHW = 1.0; vColor = vec3(0.0);
  if (hv.z > NZ && tv.z > NZ) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  if (hv.z > NZ) hv = mix(tv, hv, (NZ - tv.z) / (hv.z - tv.z));
  else if (tv.z > NZ) tv = mix(hv, tv, (NZ - hv.z) / (tv.z - hv.z));
  vec4 ch = projectionMatrix * hv;
  vec4 ct = projectionMatrix * tv;
  vec2 sh = (ch.xy / ch.w * 0.5 + 0.5) * uRes;
  vec2 st = (ct.xy / ct.w * 0.5 + 0.5) * uRes;
  vec2 dv = sh - st;
  float lpx = length(dv);
  vec2 dir = lpx > 1e-3 ? dv / lpx : vec2(1.0, 0.0);
  vec2 nrm = vec2(-dir.y, dir.x);
  float hw = (0.51 + .49 * mag) * uPx;
  float ext = hw * 2.0;
  float along = position.x;
  float side = position.y;
  vec2 p = mix(st, sh, along) + dir * (along * 2.0 - 1.0) * ext + nrm * side * ext;
  vQ = vec2(along * lpx + (along * 2.0 - 1.0) * ext, side * ext);
  vLen = lpx;
  vHW = hw;
  float energy = pow(hw * 3.0 / (lpx + hw * 3.0), mix(0.35, 0.75, 1.0 - mag));
  float farFade = smoothstep(uFieldNear - uFieldLen, uFieldNear - uFieldLen + 150.0 * uScale, z);
  float fade = farFade * smoothstep(.08, .68, d / uR) * (1.0 - smoothstep(3.0, 10.0, d / uR));
  vAlpha = (.035 + 1.65 * mag * mag) * energy * fade * F * uGain;
  vColor = mix(aColor, uColFil, .66);
  vec4 cc = mix(ct, ch, along);
  gl_Position = vec4((p / uRes) * 2.0 - 1.0, cc.z / cc.w, 1.0);
  #ifdef USE_LOGDEPTHBUF
    vFragDepth = 1.0 + cc.w;
    vIsPerspective = 1.0;
  #endif
}
`;

const STAR_FRAG = /* glsl */`
#include <common>
#include <logdepthbuf_pars_fragment>
varying vec3 vColor;
varying float vAlpha;
varying vec2 vQ;
varying float vLen;
varying float vHW;
void main(){
  #include <logdepthbuf_fragment>
  if (vAlpha < 0.001) discard;
  float dx = max(0.0, max(-vQ.x, vQ.x - vLen));
  float dist2 = dx * dx + vQ.y * vQ.y;
  float prof = exp(-dist2 / (vHW * vHW) * 1.1);
  float t = clamp(vQ.x / max(vLen, 1e-3), 0.0, 1.0);
  float grad = mix(0.12, 1.0, pow(t, 1.3));
  grad = mix(1.0, grad, smoothstep(vHW * 1.5, vHW * 8.0, vLen));
  float a = prof * grad * vAlpha;
  if (a < 0.002) discard;
  gl_FragColor = vec4(vColor * a, a);
}
`;

// Palettes in sRGB; converted to linear on use.
export const CONDUIT_STYLES = Object.freeze({
  abyssal: { deep: '#020409', mid: '#0d2144', filament: '#a8ccff', rib: '#d6e6ff',
    throat: '#e4f0ff', edge: '#6fa4ff', light: '#cfe2ff', ambient: '#1a2c55' },
});

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export class WarpConduit {
  // radius: conduit radius in metres; layer: the render layer to draw on.
  constructor({ radius = 220, layer = 0, quality = 'medium', renderOrder = -40 } = {}) {
    this.radius = radius;
    this.scale = radius / 60;
    this.group = new THREE.Group();
    this.group.name = 'warp-conduit';
    // Draw the gas behind exhaust and canopy glass, even when the ship
    // renderer sorts transparent meshes by their parent group first.
    this.group.renderOrder = renderOrder;
    this.group.visible = false;
    const k = this.scale;
    this.shared = {
      uEnter: { value: 0 }, uExit: { value: 0 }, uDMax: { value: 4000 * k }, uScale: { value: k },
      uR: { value: radius },
      uBend: { value: new THREE.Vector2() },
      uColFil: { value: new THREE.Color() }, uColThroat: { value: new THREE.Color() },
    };
    this.setStyle(CONDUIT_STYLES.abyssal);
    const make = (vertexShader, fragmentShader, extra, blending, name) => {
      const material = new THREE.ShaderMaterial({
        vertexShader, fragmentShader, uniforms: { ...this.shared, ...extra },
        transparent: true, depthWrite: false, depthTest: true, side: THREE.DoubleSide, blending,
        toneMapped: false,
      });
      material.name = name;
      return material;
    };
    this.cloud = cloudNoise();
    this.fogDrift = { value: 0 };
    const bounds = new THREE.BoxGeometry(800*k, 800*k, 800*k);
    const volume = make(FOG_VERT, FOG_FRAG, { uCloud: { value: this.cloud }, uDrift: this.fogDrift },
      THREE.NormalBlending, 'conduit-volume');
    volume.side = THREE.BackSide;
    volume.defines = { FOG_STEPS: quality === 'low' ? 16 : 24 };
    if (quality === 'low' && !webgpuPort('conduit-volume')) {
      this.fogTarget = new THREE.WebGLRenderTarget(1, 1, {
        type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
        depthBuffer: false, stencilBuffer: false,
      });
      volume.transparent = false;
      volume.blending = THREE.NoBlending;
      volume.depthTest = false;
      this.lowVolume = new THREE.Mesh(bounds, volume);
      this.lowVolume.layers.enableAll();
      this.lowVolume.frustumCulled = false;
      const lookup = make(FOG_LOOKUP_VERT, FOG_LOOKUP_FRAG, { tFog: { value: this.fogTarget.texture } },
        THREE.NormalBlending, 'conduit-fog-reconstruction');
      lookup.side = THREE.BackSide;
      this.fog = new THREE.Mesh(bounds, lookup);
    } else {
      webgpuPort('conduit-volume')?.(volume);
      this.fog = new THREE.Mesh(bounds, volume);
    }
    this.starGeometry = this.#buildStars(quality === 'low' ? 480 : 900);
    this.starMaterial = make(STAR_VERT, STAR_FRAG, {
      uTravel: { value: 0 }, uFieldNear: { value: 60 * k }, uFieldLen: { value: 720 * k },
      uStreak: { value: 0 }, uRes: { value: new THREE.Vector2(1920, 1080) }, uPx: { value: 1 }, uGain: { value: 1 },
    }, THREE.CustomBlending, 'conduit-stars');
    // premultiplied additive: colour already carries its alpha
    this.starMaterial.blendSrc = THREE.OneFactor;
    this.starMaterial.blendDst = THREE.OneFactor;
    webgpuPort('conduit-stars')?.(this.starMaterial);
    this.stars = new THREE.Mesh(this.starGeometry, this.starMaterial);
    this.fog.renderOrder = renderOrder;
    this.stars.renderOrder = renderOrder + 1;
    for (const mesh of [this.fog, this.stars]) {
      mesh.frustumCulled = false;
      mesh.layers.set(layer);
      this.group.add(mesh);
    }
    this.travel = 0;
    this.state = { enclosure: 0, coverage: 0, glow: 0, ribPulse: 0 };
  }

  setStyle(style) {
    const s = this.shared;
    s.uColFil.value.set(style.filament);
    s.uColThroat.value.set(style.throat);
  }

  // Tint the far end toward the destination star (linear colour).
  setDestinationTint(color, amount = 0.3) {
    this.shared.uColThroat.value.set(CONDUIT_STYLES.abyssal.throat).lerp(color, amount);
  }

  setSize(width, height, pixelRatio) {
    this.starMaterial.uniforms.uRes.value.set(width, height);
    this.starMaterial.uniforms.uPx.value = pixelRatio;
    const scale = Math.min(.5, 800 / Math.max(1, width, height));
    this.fogTarget?.setSize(Math.max(1, Math.ceil(width*scale)), Math.max(1, Math.ceil(height*scale)));
  }

  renderLowFog(renderer, camera) {
    if (!this.lowVolume || !this.group.visible || !this.fog.visible) return;
    this.lowVolume.position.copy(this.group.position);
    this.lowVolume.quaternion.copy(this.group.quaternion);
    const target = renderer.getRenderTarget();
    const face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
    const autoClear = renderer.autoClear;
    try {
      renderer.autoClear = false;
      renderer.setRenderTarget(this.fogTarget);
      // The eye is inside the box. Its back faces overwrite every texel.
      renderer.render(this.lowVolume, camera);
    } finally {
      renderer.setRenderTarget(target, face, mip);
      renderer.autoClear = autoClear;
    }
  }

  #buildStars(count) {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    const seed = new Float32Array(count * 4);
    const color = new Float32Array(count * 3);
    const rnd = mulberry32(1337);
    const tint = [[0.72, 0.82, 1.0], [0.86, 0.91, 1.0], [1.0, 0.97, 0.93], [1.0, 0.86, 0.68], [1.0, 0.74, 0.55]];
    for (let i = 0; i < count; i++) {
      seed[i * 4] = rnd();
      seed[i * 4 + 1] = rnd() * Math.PI * 2;
      seed[i * 4 + 2] = rnd();
      seed[i * 4 + 3] = Math.pow(rnd(), 3.2);
      color.set(tint[Math.min(4, Math.floor(Math.pow(rnd(), 1.4) * 5))], i * 3);
    }
    geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
    geometry.setAttribute('aColor', new THREE.InstancedBufferAttribute(color, 3));
    geometry.instanceCount = count;
    return geometry;
  }

  // CPU mirror of the GLSL formation field.
  formationAt(d, enter, exit) {
    const depth = THREE.MathUtils.clamp(d / this.shared.uDMax.value, 0, 1);
    const phase = .83 - .68 * Math.log2(1 + 48 * depth) / Math.log2(49);
    return smooth(phase - .145, phase + .145, enter) * (1 - smooth(phase - .145, phase + .145, exit));
  }

  // Per frame. `frame` gives the conduit's world pose (camera-relative render
  // space, -Z along the heading); `params`: enter, exit (0..1 fronts), warp
  // (0..1 flow), speed (visual m/s), streak (metres), glow, bend (vec2).
  update(dt, frame, params) {
    const { enter = 0, exit = 0, warp = 0, speed = 0, streak = 0, starGain = 1, bend = null } = params;
    const k = this.scale;
    const active = enter > 0.0005 && exit < 0.9995;
    this.group.visible = active;
    this.group.position.copy(frame.position);
    this.group.quaternion.copy(frame.quaternion);
    this.group.updateMatrixWorld(true);
    this.travel += speed * dt;
    const s = this.shared;
    s.uEnter.value = enter;
    s.uExit.value = exit;
    if (bend) s.uBend.value.copy(bend);
    const enclosure = active ? this.formationAt(0, enter, exit) : 0;
    const coverage = Math.min(enter, 1 - exit);
    this.fog.visible = active;
    // Two wraps keep the half-frequency curl continuous across the repeat.
    this.fogDrift.value = (this.travel / this.radius * .0036) % 2;
    this.stars.visible = active && coverage > .01;
    const sm = this.starMaterial.uniforms;
    sm.uTravel.value = (this.travel * .14) % sm.uFieldLen.value;
    sm.uStreak.value = Math.min(streak, 12 * k);
    sm.uGain.value = starGain * smooth(.01, .4, coverage);
    const cloudPhase = this.travel / this.radius * .18;
    this.state.enclosure = enclosure;
    this.state.coverage = coverage;
    this.state.glow = .35 + .65 * smooth(.15, 1, warp);
    this.state.ribPulse = .5 + .32*Math.sin(cloudPhase) + .18*Math.sin(cloudPhase*.61);
    return this.state;
  }

  dispose() {
    this.group.removeFromParent();
    this.fog.geometry.dispose();
    this.cloud.dispose();
    this.fogTarget?.dispose();
    this.lowVolume?.material.dispose();
    this.starGeometry.dispose();
    for (const mesh of [this.fog, this.stars]) mesh.material.dispose();
  }
}
