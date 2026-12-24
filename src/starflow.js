// Starflow: the real catalogue and backdrop stars, drawn as capsules that can
// stretch along the direction of travel. At rest every capsule degenerates to
// the exact round point the old THREE.Points sprites drew. During a pulse or a
// warp the head of each capsule is the star's relativistically aberrated
// direction and the tail is the same star at a higher β, so stars gather
// toward the vanishing point and streak outward from it - the sky itself
// becomes the jump-to-lightspeed effect, not a screen overlay of lines.

import * as THREE from 'three';

// One set of uniform objects shared by every starflow material, so the game
// loop sets transit state once per frame.
export const starflowUniforms = {
  uFlowAxis: { value: new THREE.Vector3(0, 0, -1) }, // view-space travel direction
  uStreak: { value: 0 },
  uAberr: { value: 0 },
  uDoppler: { value: 0 },
  uTravel: { value: new THREE.Vector3() }, // view-space metres covered while the shutter is open
  uSky: { value: 1 }, // fades the real sky while the warp conduit carries the motion
  uViewport: { value: new THREE.Vector2(1920, 1080) }, // drawing-buffer pixels
};

export function setStarflowViewport(width, height) {
  starflowUniforms.uViewport.value.set(Math.max(1, width), Math.max(1, height));
}

// Converts a point cloud's attributes into an instanced capsule geometry.
// `attributes` maps the source attribute names to instanced copies.
export function buildStarflowGeometry(positions, attributes) {
  const geometry = new THREE.InstancedBufferGeometry();
  // corner.x: 0 tail .. 1 head, corner.y: -1 .. 1 across
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([
    0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0,
  ], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.setAttribute('aStar', new THREE.InstancedBufferAttribute(positions, 3));
  for (const [name, { array, itemSize }] of Object.entries(attributes)) {
    geometry.setAttribute(name, new THREE.InstancedBufferAttribute(array, itemSize));
  }
  geometry.instanceCount = positions.length / 3;
  return geometry;
}

// Shared vertex-shader core. `starSize` (pixels) and `starView` (view-space
// position) must be declared by the caller before `starflowVertex()`.
const STARFLOW_VERTEX_CORE = /* glsl */`
  uniform vec3 uFlowAxis;
  uniform float uStreak;
  uniform float uAberr;
  uniform float uDoppler;
  uniform vec3 uTravel;
  uniform vec2 uViewport;
  varying vec2 vSeg;      // x: pixels along from the tail (caps included), y: across
  varying float vLen;     // capsule core length in pixels
  varying float vHalf;    // capsule radius in pixels
  varying float vEnergy;  // brightness compensation for streaked light
  varying float vShift;   // -1 red .. +1 blue

  float starHash(vec3 p) {
    p = fract(p * vec3(.1031, .1030, .0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  // Relativistic aberration of a unit view direction for speed b along the axis.
  vec3 aberrate(vec3 d, float b) {
    float c = dot(d, uFlowAxis);
    vec3 perp = d - c * uFlowAxis;
    float pl = length(perp);
    if (pl < 1e-6) return d;
    float c2 = clamp((c + b) / (1.0 + b * c), -1.0, 1.0);
    return uFlowAxis * c2 + perp / pl * sqrt(max(0.0, 1.0 - c2 * c2));
  }

  // parallax: 1 for a star with a place, 0 for one at infinity.
  void starflowVertex(vec3 starView, float starSize, vec3 seed, float exposure, float parallax) {
    float dist = length(starView);
    vec3 d = starView / max(dist, 1e-6);
    float rnd = starHash(seed);
    float beta = clamp(uAberr, -0.6, 0.94);
    float shutter = exposure * uStreak * (.055 + .72 * rnd * rnd);
    float tailBeta = beta + (.978 - beta) * shutter;
    vec3 head = aberrate(d, beta);
    vec3 was = starView + uTravel * parallax;
    vec3 tail = aberrate(was / max(length(was), 1e-6), tailBeta);
    float range = dist;
    vec4 headClip = projectionMatrix * vec4(head * range, 1.0);
    vec4 tailClip = projectionMatrix * vec4(tail * range, 1.0);
    vShift = dot(d, uFlowAxis) * uDoppler;
    if (headClip.w <= 1e-4) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vSeg = vec2(0.0); vLen = 0.0; vHalf = 1.0; vEnergy = 0.0;
      return;
    }
    if (tailClip.w <= 1e-4) tailClip = headClip;
    vec2 halfVp = 0.5 * uViewport;
    vec2 hp = headClip.xy / headClip.w * halfVp;
    vec2 tp = tailClip.xy / tailClip.w * halfVp;
    vec2 axis = hp - tp;
    float len = length(axis);
    // Cap absurd lengths from stars sweeping across the frame edge.
    len = min(len, max(uViewport.x, uViewport.y) * 0.75);
    vec2 u = len > 1e-3 ? axis / max(length(axis), 1e-3) : vec2(1.0, 0.0);
    tp = hp - u * len;
    vec2 n = vec2(-u.y, u.x);
    float h = max(starSize * 0.5, 0.5);
    float ext = mix(h, max(3.0, min(h, 1.5) * 5.0), smoothstep(.0, 6.0, len));
    float along = position.x * (len + 2.0 * ext) - ext;
    vec2 pixel = tp + u * along + n * position.y * ext;
    gl_Position = vec4(pixel / halfVp * headClip.w, headClip.z, headClip.w);
    vSeg = vec2(along, position.y * ext);
    vLen = len;
    vHalf = h;
    // A streak spreads the same light over a longer path; keep it readable
    // without letting long trails turn into flat bars.
    vEnergy = inversesqrt(1.0 + len / (4.0 * h)) * (1.0 + 1.8 * exposure * uStreak);
  }
`;

const STARFLOW_FRAGMENT_CORE = /* glsl */`
  uniform float uSky;
  varying vec2 vSeg;
  varying float vLen;
  varying float vHalf;
  varying float vEnergy;
  varying float vShift;

  // 0 at the tail, 1 at the head (the star's current position). At rest the
  // capsule is a disc and every pixel counts as head.
  float starflowAlong() {
    return vLen > 1.0 ? clamp(vSeg.x / vLen, 0.0, 1.0) : 1.0;
  }

  // Integrate an intense point and its softer, tapered shutter trail.
  // The halo is broadest around the leading tip and dies before the quad edge.
  float trailLight() {
    float a = starflowAlong();
    float dx = max(0.0, max(-vSeg.x, vSeg.x - vLen));
    float rr = dx * dx + vSeg.y * vSeg.y;
    float width = max(.56, min(vHalf, 1.5) * (.42 + .48 * a));
    float q = rr / (width * width);
    float head = (vSeg.x - vLen) / (width * 2.5);
    float tip = exp(-head * head - q * .74);
    float light = (.15 + .85 * a * a) * smoothstep(.0, .45, a);
    return tip * .8 + light * (exp(-q * 1.25) + .105 * exp(-q * .135));
  }

  vec3 starflowShift(vec3 color) {
    vec3 blue = color * vec3(0.72, 0.92, 1.38) + vec3(0.02, 0.05, 0.12);
    vec3 red = color * vec3(1.25, 0.78, 0.55);
    vec3 shifted = vShift >= 0.0 ? mix(color, blue, clamp(vShift, 0.0, 1.0))
      : mix(color, red, clamp(-vShift, 0.0, 1.0));
    vec3 tail = mix(shifted, vec3(.14, .39, .87), .58);
    return mix(tail, shifted, starflowAlong());
  }
`;

// Catalogue stars: apparent size and brightness fall off with true distance.
export function makeStarflowStarMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...starflowUniforms,
      uDim: { value: 0 },
      uPixelRatio: { value: Math.min(typeof window !== 'undefined' ? window.devicePixelRatio : 1, 2) },
      uProj: { value: 600 },
    },
    vertexShader: /* glsl */`
      uniform float uPixelRatio;
      uniform float uProj;
      attribute vec3 aStar;
      attribute vec3 aColor;
      attribute float aSize;
      varying vec3 vColor;
      varying float vBright;
      ${STARFLOW_VERTEX_CORE}
      void main() {
        vColor = aColor;
        vec4 mv = modelViewMatrix * vec4(aStar, 1.0);
        float dist = length(mv.xyz);
        float discPx = 1.2e7 * aSize * uProj / max(dist, 1.0);
        float size = clamp(max(1.8 + aSize * 0.55, discPx), 1.8, 28.0) * uPixelRatio;
        vBright = clamp(2.2e10 / max(dist, 1.0), 0.42, 1.0)
          * (1.0 - smoothstep(7.5e10, 9.2e10, dist));
        starflowVertex(mv.xyz, size, aStar * 1e-9, .78, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform float uDim;
      varying vec3 vColor;
      varying float vBright;
      ${STARFLOW_FRAGMENT_CORE}
      void main() {
        float r = length(vSeg) / vHalf;
        float point = 1.0 - smoothstep(.15, 1.0, r);
        float a = mix(point, trailLight(), smoothstep(0.0, 6.0, vLen));
        if (a < .001) discard;
        vec3 c = starflowShift(vColor) * (1.0 + .5 * max(0.0, 1.0 - r));
        gl_FragColor = vec4(c, 1.0) * a * vBright * vEnergy * (1.0 - uDim) * uSky;
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

// Galactic backdrop: fixed pixel sizes and per-star alpha.
export function makeStarflowBackdropMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...starflowUniforms,
      uDim: { value: 0 },
    },
    vertexShader: /* glsl */`
      attribute vec3 aStar;
      attribute vec3 aColor;
      attribute float aSize;
      attribute float aAlpha;
      attribute float aDistant;
      varying vec3 vColor;
      varying float vAlpha;
      ${STARFLOW_VERTEX_CORE}
      void main() {
        vColor = aColor;
        vAlpha = aAlpha;
        vec3 view = (modelViewMatrix * vec4(aStar, 1.0 - aDistant)).xyz;
        if (aDistant > .5) view *= 7e10;
        starflowVertex(view, aSize, aStar * mix(3.7e-8, 41.0, aDistant), mix(.18, 1.0, aDistant), 1.0 - aDistant);
      }`,
    fragmentShader: /* glsl */`
      uniform float uDim;
      varying vec3 vColor;
      varying float vAlpha;
      ${STARFLOW_FRAGMENT_CORE}
      void main() {
        float point = 1.0 - smoothstep(.1, 1.0, length(vSeg) / vHalf);
        float a = mix(point, trailLight(), smoothstep(.0, 6.0, vLen));
        if (a < .001) discard;
        gl_FragColor = vec4(starflowShift(vColor) * .78,
          a * vAlpha * pow(vEnergy, 1.5) * (1.0 - uDim) * uSky);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}
