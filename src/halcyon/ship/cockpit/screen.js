import * as THREE from 'three';
import { shipAmbient } from '../surfaces.js';
import { webgpuPort } from '../../../webgpu/registry.js';

/* A flight-deck display as a physical object rather than a lit picture.
 *
 * The quad the model supplies is the outer face of the cover glass. Behind it,
 * in order: a black printed mask round the edge, an air gap, and the LCD cell.
 * What sells a screen is everything the picture is NOT:
 *
 *   - the pixels sit a few millimetres below the glass, so the image slides
 *     against the mask when the head moves;
 *   - each pixel is three coloured stripes in a black matrix. The mask is
 *     box-filtered analytically, so it resolves into stripes close up and
 *     averages to exactly the plain image at any distance (no moiré);
 *   - the backlight is not even: darker corners, faint clouding, light
 *     leaking in at the frame, and a black that is never quite black and
 *     lifts when the panel is seen from the side;
 *   - the glass reflects the room it is in (the zone's baked panorama, box
 *     projected like the canopy does) by Fresnel, so reflections are faint
 *     head-on and take over at a glancing angle, where fingerprints, wipe
 *     marks and dust show up as well.
 *
 * Output is linear scene radiance; bloom gives the spill onto the bezel.
 */

const VERT = /* glsl */`
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec2 vScreenUv;
void main() {
  vScreenUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}`;

const FRAG = /* glsl */`
precision highp float;
#include <common>
#include <logdepthbuf_pars_fragment>
uniform sampler2D uScreen, uCockpitProbe;
uniform vec3 uCorner, uAcross, uDown, uEye, uSun, uSunCol, uWinSky;
uniform vec2 uSize, uRes;
uniform float uCabinLight, uSeed, uPeak, uHasProbe;
varying vec2 vScreenUv;

const float GAP = 0.0042;      // cover glass plus air gap down to the cell, metres
const float BORDER = 0.0075;   // printed black mask round the active area, metres

float screenHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float screenNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(screenHash(i), screenHash(i + vec2(1.0, 0.0)), f.x),
             mix(screenHash(i + vec2(0.0, 1.0)), screenHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
// Share of the periodic interval [lo, hi) (period 1) inside the footprint
// [x - w/2, x + w/2]: an exact box filter of a pulse train.
float pulseCover(float x, float w, float lo, float hi) {
  float d = hi - lo;
  float a = x - 0.5 * w - lo, b = x + 0.5 * w - lo;
  float ia = floor(a) * d + min(fract(a), d);
  float ib = floor(b) * d + min(fract(b), d);
  return (ib - ia) / max(w, 1e-4);
}
// The flight deck as the zone panorama saw it, box projected from this point.
vec3 roomAlong(vec3 origin, vec3 ray) {
  const vec3 eye = vec3(0.0, 2.54, -7.42);
  const vec3 lo = vec3(-3.2, 1.04, -11.7);
  const vec3 hi = vec3(3.2, 3.95, -4.8);
  vec3 wall = mix(lo, hi, step(vec3(0.0), ray));
  vec3 reach = (wall - clamp(origin, lo + 0.001, hi - 0.001)) /
    (mix(vec3(-1.0), vec3(1.0), step(vec3(0.0), ray)) * max(abs(ray), vec3(0.0001)));
  float depth = min(reach.x, min(reach.y, reach.z));
  vec3 hit = origin + ray * depth;
  vec3 room = min(textureLod(uCockpitProbe, equirectUv(normalize(hit - eye)), 0.0).rgb, vec3(3.0)) * uHasProbe;
  // Above the sill the walls are glazing: what comes back from there is the sky.
  float glazing = smoothstep(2.05, 2.5, hit.y) * step(hit.z, -6.2) * (1.0 - step(3.9, hit.y) * step(-8.9, hit.z));
  return room * uCabinLight + uWinSky * glazing * 1.5;
}
// Fingerprints: sparse oval smears with papillary ridges that only resolve close up.
float fingerprints(vec2 g, float px) {
  const float cell = 0.085;
  vec2 id = floor(g / cell);
  float h = screenHash(id + uSeed);
  if (h > 0.42) return 0.0;
  vec2 c = (id + 0.25 + 0.5 * vec2(screenHash(id + 3.7), screenHash(id + 9.1))) * cell;
  float turn = screenHash(id + 5.3) * 6.2832;
  vec2 q = g - c;
  q = vec2(q.x * cos(turn) - q.y * sin(turn), q.x * sin(turn) + q.y * cos(turn)) * vec2(1.0, 0.72);
  float r = length(q);
  float blob = 1.0 - smoothstep(0.0055, 0.0105, r);
  float warp = screenNoise(q * 260.0 + id) * 2.4;
  float ridges = 0.5 + 0.5 * sin((r + q.x * 0.35) * 13500.0 + warp);
  float fine = 1.0 - smoothstep(0.00010, 0.00024, px);
  return blob * mix(0.55, 0.15 + 0.85 * ridges, fine) * (0.45 + 0.55 * h / 0.42);
}
float dust(vec2 g, float px, float cell, float density) {
  vec2 id = floor(g / cell);
  if (screenHash(id + uSeed * 1.7 + cell) > density) return 0.0;
  vec2 c = (id + 0.2 + 0.6 * vec2(screenHash(id + 2.0), screenHash(id + 8.0))) * cell;
  float r = cell * (0.02 + 0.05 * screenHash(id + 4.0));
  return (1.0 - smoothstep(r, r + px, length(g - c))) * min(1.0, 2.5 * r / px);
}

void main() {
  #include <logdepthbuf_fragment>
  vec3 T = normalize(uAcross), B = normalize(uDown);
  vec3 N = normalize(cross(B, T));
  vec3 P = uCorner + uAcross * vScreenUv.x + uDown * vScreenUv.y;
  vec3 V = normalize(uEye - P);
  if (dot(N, V) < 0.0) N = -N;
  float NdotV = clamp(dot(N, V), 0.0, 1.0);
  float graze = 1.0 - NdotV;
  vec2 glassM = vScreenUv * uSize;                       // metres on the glass
  float pxM = max(length(fwidth(glassM)), 1e-6);         // metres per screen pixel

  // ---- down to the cell: refract into the glass, then slide by the gap
  float cosIn = sqrt(1.0 - (1.0 - NdotV * NdotV) / 2.25);
  vec2 cellM = glassM - vec2(dot(V, T), dot(V, B)) / (1.5 * cosIn) * GAP;
  vec2 activeSize = uSize - 2.0 * BORDER;
  vec2 a = (cellM - BORDER) / activeSize;                // active-area coordinates
  vec2 aw = max(fwidth(a), vec2(1e-6));
  vec2 inside = clamp(a / aw + 0.5, 0.0, 1.0) * clamp((1.0 - a) / aw + 0.5, 0.0, 1.0);
  float lit = inside.x * inside.y;

  // ---- the picture, one texel per panel pixel
  vec2 pix = a * uRes;
  vec2 pw = max(fwidth(pix), vec2(1e-4));
  float resolved = 1.0 - smoothstep(0.30, 0.80, max(pw.x, pw.y));
  vec3 image = texture2D(uScreen, clamp(a, 0.0, 1.0)).rgb;
  if (resolved > 0.0) {
    vec3 crisp = textureLod(uScreen, (floor(pix) + 0.5) / uRes, 0.0).rgb;
    image = mix(image, crisp, resolved);
  }
  vec3 stripes = vec3(pulseCover(pix.x, pw.x, 0.03, 0.30),
                      pulseCover(pix.x, pw.x, 0.36, 0.63),
                      pulseCover(pix.x, pw.x, 0.69, 0.96));
  float rows = pulseCover(pix.y, pw.y, 0.07, 0.93);
  vec3 aperture = mix(vec3(1.0), stripes * rows / (0.27 * 0.86), 0.82);

  // ---- backlight: uneven, leaking at the frame, never fully off
  vec2 c = a - 0.5;
  float mura = (screenNoise(a * vec2(5.0, 3.0) + uSeed) - 0.5) * 0.07
             + (screenNoise(a * vec2(19.0, 11.0) + uSeed * 3.1) - 0.5) * 0.025;
  float backlight = 1.0 - 0.34 * dot(c, c) - 0.05 * c.y + mura;
  vec2 edgeM = min(a, 1.0 - a) * activeSize;
  float along = (edgeM.x < edgeM.y ? a.y * activeSize.y : a.x * activeSize.x) * 22.0;
  float leak = exp(-min(edgeM.x, edgeM.y) / 0.011) * smoothstep(0.35, 0.9, screenNoise(vec2(along, uSeed * 7.0)));
  vec3 glow = vec3(0.62, 0.80, 1.0) * (0.0075 + 0.055 * graze * graze + 0.030 * leak);
  // Off axis an LCD dims, its contrast collapses and it warms slightly.
  float dim = mix(1.0, 0.42, smoothstep(0.12, 0.92, graze));
  vec3 warm = mix(vec3(1.0), vec3(1.0, 0.95, 0.86), smoothstep(0.2, 0.9, graze));
  float level = uPeak * (0.58 + 0.42 * smoothstep(0.1, 1.0, uCabinLight));
  vec3 cell = (image * backlight * dim * warm + glow) * aperture * level * lit;
  // A hairline of backlight escapes between the cell and the mask.
  float rim = exp(-abs(min(edgeM.x, edgeM.y)) / 0.0007) * (1.0 - lit);
  cell += vec3(0.62, 0.80, 1.0) * rim * 0.02 * level;

  // ---- the cover glass
  float fresnel = 0.012 + 0.988 * pow(graze, 5.0);
  vec3 R = reflect(-V, N);
  vec3 room = roomAlong(P, R);
  vec3 soft = 0.25 * (roomAlong(P, normalize(R + T * 0.22)) + roomAlong(P, normalize(R - T * 0.22))
                    + roomAlong(P, normalize(R + B * 0.22)) + roomAlong(P, normalize(R - B * 0.22)));
  float prints = fingerprints(glassM, pxM) + fingerprints(glassM * 1.31 + 0.41, pxM) * 0.7;
  float wipe = smoothstep(0.55, 0.95, screenNoise(vec2(glassM.x * 9.0 + glassM.y * 3.0, glassM.y * 150.0 - glassM.x * 40.0) + uSeed))
             * screenNoise(glassM * 14.0 + uSeed * 2.0);
  float specks = dust(glassM, pxM, 0.0042, 0.035) + dust(glassM + 0.013, pxM, 0.0017, 0.02) * 0.7;
  float film = clamp(prints * 0.85 + wipe * 0.5, 0.0, 1.0);
  // Skin oil scatters broadly: it shows wherever a bright part of the room sits
  // near the mirror direction, and more so toward grazing.
  float sunward = pow(clamp(dot(R, normalize(uSun)), 0.0, 1.0), 24.0);
  vec3 haze = soft + uSunCol * sunward * 0.35;
  vec3 ambient = vec3(0.10, 0.105, 0.115) * uCabinLight + uWinSky * 0.6;
  vec3 glass = mix(room, soft, 0.6) * fresnel
             + haze * film * (0.022 + 0.30 * graze * graze)
             + (ambient * 0.8 + haze * 0.5 + uSunCol * sunward * 0.4) * specks * (0.03 + 0.6 * graze * graze);

  vec3 color = cell * (1.0 - fresnel) * (1.0 - 0.10 * film - 0.12 * min(specks, 1.0)) + glass;
  gl_FragColor = vec4(color, 1.0);
}`;

/**
 * One display. `page` is the canvas texture from displays.js; `size` is the
 * cover glass in metres. `cabinLight` is the canopy glass's own uniform so
 * the room in the reflection dims with the cabin.
 */
export function makeScreenMaterial(page, size, { name = 'screen', probes = null, cabinLight = null, seed = 1 } = {}) {
  const image = page.image;
  const material = new THREE.ShaderMaterial({
    name,
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      uScreen: { value: page },
      uCockpitProbe: { value: probes?.cockpitPanorama ?? null },
      uHasProbe: { value: probes?.cockpitPanorama ? 1 : 0 },
      uCorner: { value: new THREE.Vector3() },
      uAcross: { value: new THREE.Vector3(1, 0, 0) },
      uDown: { value: new THREE.Vector3(0, -1, 0) },
      uEye: { value: new THREE.Vector3(0, 0, 1) },
      uSun: { value: new THREE.Vector3(0.4, 0.7, 0.5) },
      uSunCol: { value: new THREE.Color(0) },
      uWinSky: shipAmbient.uShipWinSky,
      uSize: { value: new THREE.Vector2(size.x, size.y) },
      uRes: { value: new THREE.Vector2(image?.width || 1024, image?.height || 512) },
      uCabinLight: cabinLight ?? { value: 1 },
      uSeed: { value: seed },
      uPeak: { value: 1.8 },
    },
  });
  /* Ship code finds a display's page here (live redraw, canopy reflection),
     exactly where the standard material it replaces kept it. */
  material.map = page;
  webgpuPort('ship-screen')?.(material);
  return material;
}

const inverse = new THREE.Matrix4();
const toShip = new THREE.Matrix4();

/**
 * Tie a display quad to its material: every frame the shader gets the quad's
 * corners, the eye and the sun in ship space (the space the probe was baked
 * in). `shipSpace` is any node whose frame is the ship's own.
 */
export function bindScreen(mesh, material, shipSpace) {
  const uv = mesh.geometry.getAttribute('uv');
  const positions = mesh.geometry.getAttribute('position');
  const corners = [];
  for (const [u, v] of [[0, 0], [1, 0], [0, 1]]) {
    let i = 0;
    while (i < uv.count && (Math.abs(uv.getX(i) - u) > 0.01 || Math.abs(uv.getY(i) - v) > 0.01)) i++;
    if (i === uv.count) return false;
    corners.push(new THREE.Vector3().fromBufferAttribute(positions, i));
  }
  mesh.onBeforeRender = (_renderer, _scene, camera) => {
    const u = material.uniforms;
    inverse.copy(shipSpace.matrixWorld).invert();
    toShip.multiplyMatrices(inverse, mesh.matrixWorld);
    u.uCorner.value.copy(corners[0]).applyMatrix4(toShip);
    u.uAcross.value.copy(corners[1]).applyMatrix4(toShip).sub(u.uCorner.value);
    u.uDown.value.copy(corners[2]).applyMatrix4(toShip).sub(u.uCorner.value);
    u.uEye.value.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(inverse);
    u.uSun.value.copy(shipAmbient.uShipSunDirWorld.value).transformDirection(inverse);
    u.uSunCol.value.copy(shipAmbient.uShipSunColor.value);
    const image = u.uScreen.value?.image;
    if (image?.width) u.uRes.value.set(image.width, image.height);
  };
  return true;
}
