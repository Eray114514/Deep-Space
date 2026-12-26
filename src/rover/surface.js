// The one surface ARGALI and STORK are drawn with. A vertex carries the number
// of its finish (finishes.js), the tone of its plate, how much light the bake
// let in and how proud its edge stands; the rest is worked out here, in the
// piece's own metres, so nothing tiles and nothing depends on texels.
//
// The body below is written once and serves both renderers (toWGSL).
import * as THREE from 'three';
import { webgpuPort } from '../webgpu/registry.js';
import { berthFunctions, berthGLSL, berthUniforms } from '../halcyon/ship/exterior-light.js';


const toWGSL = (source) => source
  .replace(/\bfloat (\w+) =/g, 'var $1 =').replace(/\bvec([234]) (\w+) =/g, 'var $2 =')
  .replace(/\bvec([234])\(/g, 'vec$1f(');
export const port = (source, wgsl) => (wgsl ? toWGSL(source) : source);

const signature = (wgsl, name, type, args) => {
  const t = (k) => (wgsl ? { float: 'f32', vec2: 'vec2f', vec3: 'vec3f', vec4: 'vec4f' }[k] : k);
  return wgsl ? `fn ${name}(${args.map(([n, k]) => `${n}: ${t(k)}`).join(', ')}) -> ${t(type)} `
    : `${type} ${name}(${args.map(([n, k]) => `${k} ${n}`).join(', ')}) `;
};

export const noiseFunctions = (wgsl) => signature(wgsl, 'rvHash', 'float', [['q', 'vec3']]) + port(`{
  vec3 p = fract(q * 0.3183099 + 0.1) * 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
`, wgsl) + signature(wgsl, 'rvNoise', 'float', [['x', 'vec3']]) + port(`{
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(rvHash(i), rvHash(i + vec3(1.0, 0.0, 0.0)), f.x),
                 mix(rvHash(i + vec3(0.0, 1.0, 0.0)), rvHash(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
             mix(mix(rvHash(i + vec3(0.0, 0.0, 1.0)), rvHash(i + vec3(1.0, 0.0, 1.0)), f.x),
                 mix(rvHash(i + vec3(0.0, 1.0, 1.0)), rvHash(i + vec3(1.0, 1.0, 1.0)), f.x), f.y), f.z);
}
`, wgsl) + (wgsl ? `
// cells with valleys between them, as hide has: 0 in a valley, 1 on a cushion
fn rvHide(q: vec2f) -> f32 {
  let c = floor(q); let f = q - c; var a = 8.0; var b = 8.0;
  for (var j = -1; j <= 1; j++) { for (var i = -1; i <= 1; i++) {
    let g = vec2f(f32(i), f32(j));
    let d = g + 0.10 + 0.80 * vec2f(rvHash(vec3f(c + g, 3.1)), rvHash(vec3f(c + g, 7.7))) - f;
    let l = dot(d, d); if (l < a) { b = a; a = l; } else if (l < b) { b = l; }
  } }
  return smoothstep(0.02, 0.40, sqrt(b) - sqrt(a));
}
` : '') + /* the height of a finish under the hand, in metres */ signature(wgsl, 'rvRelief', 'float', [['p', 'vec3'], ['n', 'vec3'], ['pitch', 'float'], ['height', 'float'], ['kind', 'float']]) + port(`{
  vec3 an = abs(n);
  vec2 q = p.xy;
  if (an.x > an.y && an.x > an.z) { q = p.zy; } else if (an.y > an.z) { q = p.xz; }
${wgsl ? `  // (eroded: the pits of a moulding tool)
  if (kind > 4.5) { return height * smoothstep(0.30, 0.62, rvNoise(p / pitch * 1.6)); }
  if (kind > 3.5) {
    let bent = q + (vec2f(rvNoise(p / pitch * 0.35), rvNoise(p / pitch * 0.35 + 9.0)) - 0.5) * pitch * 1.6;
    return height * (0.80 * rvHide(bent / pitch * vec2f(1.0, 0.82)) + 0.20 * rvNoise(p / pitch * 3.1));
  }
` : ''}  if (kind > 2.5) { return height * sin(q.x * 6.2832 / pitch) * sin(q.y * 6.2832 / pitch); }
  if (kind > 1.5) { return height * rvNoise(vec3(q.x / pitch * 0.09, q.y / pitch, 1.7)); }
  return height * (rvNoise(p / pitch) * 0.66 + rvNoise(p / pitch * 2.3 + 5.1) * 0.34);
}
`, wgsl);

// In:  rvA (colour, metal)  rvB (rough, pitch, height, wear)  rvC (dust, lamp, bare, relief)
//      rvPaint (tone, light, wear)  rvPos, rvNrm (own frame)  rvUp (up, in it)  rvFoot (metres a pixel covers)
//      uDust (colour, amount)  uWet
// Out: rvAlbedo, rvMetal, rvRough, rvHeight, rvFilm (how much of it is dust)
export const surfaceBody = (wgsl) => port(`
  vec3 rvAlbedo = rvA.rgb;
  float rvMetal = rvA.w;
  float rvRough = rvB.x;
  float rvNear = 1.0 - smoothstep(0.004, 0.020, rvFoot);
  float rvMid = 1.0 - smoothstep(0.03, 0.12, rvFoot);
  float rvBroad = rvNoise(rvPos * 1.9 + rvPaint.x * 7.0);
  float rvPatch = mix(0.5, rvNoise(rvPos * 9.0), rvMid);
  float rvFine = mix(0.5, rvNoise(rvPos * 57.0), rvNear);
  // no two plates left the shop the same, and none is even from end to end
  float rvPainted = step(0.04, dot(rvAlbedo, vec3(0.33, 0.34, 0.33))) * (1.0 - rvMetal);
  rvAlbedo *= 1.0 + (rvPaint.x - 0.5) * 0.13 * rvPainted + (rvBroad - 0.5) * 0.09 + (rvPatch - 0.5) * 0.06;
  rvRough += (rvPaint.x - 0.5) * 0.05 + (rvBroad - 0.5) * 0.20 + (rvPatch - 0.5) * 0.12 + (rvFine - 0.5) * 0.08;
  // what runs down a side wall in the wet and dries there
  float rvRun = mix(0.5, rvNoise(vec3(rvPos.x * 13.0, rvPos.y * 0.7, rvPos.z * 13.0)), rvMid);
  float rvSide = 1.0 - abs(dot(rvNrm, rvUp));
  rvAlbedo *= 1.0 - 0.13 * rvPainted * rvSide * smoothstep(0.55, 0.95, rvRun);
  // paint goes from edges that stand proud: first the coat, then what is under it
  float rvGrit = 0.55 * mix(0.5, rvNoise(rvPos * 83.0), rvNear) + 0.45 * mix(0.5, rvNoise(rvPos * 231.0), rvNear);
  // hands and cloth polish what stands proud long before the coat goes
  rvAlbedo *= 1.0 + 0.30 * rvPaint.z * rvPainted;
  rvRough -= 0.10 * rvPaint.z * rvPainted;
  float rvChip = smoothstep(0.42, 0.62, rvPaint.z * rvB.w * (0.55 + 0.75 * rvGrit + 0.55 * rvBroad));
  if (rvC.z > 0.5) {
    vec3 rvUnder = vec3(0.42, 0.42, 0.42);
    float rvUnderMetal = 0.95;
    float rvUnderRough = 0.36;
    if (rvC.z > 2.5) { rvUnder = rvAlbedo * 1.9 + 0.02; rvUnderMetal = 0.0; rvUnderRough = rvRough * 0.92; }
    else if (rvC.z > 1.5) { rvUnder = mix(vec3(0.115, 0.108, 0.098), vec3(0.40, 0.40, 0.40), smoothstep(0.72, 0.95, rvChip)); rvUnderMetal = 0.9 * smoothstep(0.72, 0.95, rvChip); rvUnderRough = 0.5; }
    rvAlbedo = mix(rvAlbedo, rvUnder, rvChip);
    rvMetal = mix(rvMetal, rvUnderMetal, rvChip);
    rvRough = mix(rvRough, rvUnderRough, rvChip);
  }
  // dust lies on what faces up, packs into what the light hardly reaches and is
  // thrown at everything low down; hands, air and rain keep the proud edges clean
  float rvLow = 1.0 - smoothstep(0.45, 1.95, rvPos.y);
  // a wheel throws off what does not wedge between its blocks and spokes
  float rvTurns = step(dot(rvUp, rvUp), 0.5);
  rvLow = mix(rvLow, 0.16 + 0.34 * smoothstep(0.42, 0.57, length(rvPos.yz)), rvTurns);
  float rvLie = smoothstep(0.15, 0.95, dot(rvNrm, rvUp));
  float rvPack = smoothstep(0.75, 0.15, rvPaint.y);
  float rvTake = 0.10 + 0.62 * rvLie + 0.90 * rvLow * rvLow + rvPack * mix(0.42 * (0.35 + 0.65 * rvLow), 0.95, rvTurns);
  float rvCloud = 0.45 * rvBroad + 0.35 * rvPatch + 0.20 * rvFine;
  float rvFilm = clamp(rvC.x * uDust.w * rvTake * (0.42 + 1.25 * rvCloud) - 0.34 * rvPaint.z * (1.0 - rvLow) - 0.05, 0.0, 1.0);
  rvFilm = rvFilm * (1.0 - 0.30 * rvSide * smoothstep(0.55, 0.95, rvRun)) * (1.0 - 0.75 * uWet);
  rvAlbedo = mix(rvAlbedo, uDust.rgb * (0.82 + 0.36 * rvFine), min(0.92, rvFilm * 1.05));
  rvMetal *= 1.0 - min(1.0, rvFilm * 1.6);
  rvRough = mix(rvRough, 0.94, min(1.0, rvFilm * 1.5));
  // rain: darker, and a skin of water over it
  rvAlbedo *= 1.0 - 0.28 * uWet * (1.0 - rvMetal);
  rvRough = mix(rvRough, 0.16 + 0.22 * rvPatch, 0.72 * uWet);
  rvRough = clamp(rvRough, 0.07, 0.97);
  float rvReach = rvB.y * 0.45;
  float rvHeight = 0.0;
  if (rvFoot < rvReach && rvC.w > 0.5) {
    float rvClose = 1.0 - smoothstep(rvReach * 0.35, rvReach, rvFoot);
    rvHeight = rvRelief(rvPos, rvNrm, rvB.y, rvB.z, rvC.w);
    // what lies low in hide or in a moulding is darker and duller than what the hand has gone over
    if (rvC.w > 3.5) {
      float rvDeep = (1.0 - rvHeight / max(rvB.z, 1e-6)) * rvClose;
      rvAlbedo *= 1.0 - (0.30 - 0.20 * step(4.5, rvC.w)) * rvDeep;
      rvRough = min(rvRough + 0.16 * rvDeep, 0.97);
    }
    rvHeight = rvHeight * rvClose * (1.0 - 0.6 * rvFilm);
  }
`, wgsl);

/** Uniforms one machine shares over all its pieces. */
export function surfaceUniforms() {
  return {
    uDust: { value: new THREE.Vector4(.25, .2, .15, .35) },
    uWet: { value: 0 },
    // light of the machine's own lamps on itself, one colour for each baked group
    uGlowA: { value: new THREE.Vector3() }, uGlowB: { value: new THREE.Vector3() },
    uGlowC: { value: new THREE.Vector3() }, uGlowD: { value: new THREE.Vector3() },
    uLampLow: { value: new THREE.Vector4() },  // none, head, work, tail
    uLampHigh: { value: new THREE.Vector4() }, // amber, cabin, legend, plume
    uUp: { value: new THREE.Vector3(0, 1, 0) }, // world
    uScreenGain: { value: 1 },
    uOpen: { value: 0 },                       // how far a door stands out of the place it was baked in
    uPane: { value: 1 },                       // what the panes between a piece and the day let through
    ...berthUniforms,
  };
}

const rowsGLSL = (rows) => `const vec4 RV[${rows.length}] = vec4[${rows.length}](${rows.map((r) => `vec4(${r.map((v) => v.toFixed(5)).join(',')})`).join(',')});`;


/** kind: 'body' | 'glass' | 'screen' */
export function createSurface({ rows, uniforms, kind = 'body', screen = null, turning = false, more = null }) {
  const glass = kind === 'glass';
  const material = new THREE.MeshStandardMaterial({
    name: 'rover-' + kind, color: 0xffffff, roughness: 1, metalness: 1, transparent: glass, depthWrite: !glass, premultipliedAlpha: glass,
    ...(kind === 'screen' ? { emissiveMap: screen, emissive: 0xffffff } : {}),
  });
  // on a wheel no side stays up long enough for dust to lie on it: its way up is
  // as short as makes no difference to dust, and still points (model.js)
  const own = turning ? { ...uniforms, uUp: { value: new THREE.Vector3(0, .01, 0) } } : more ? { ...uniforms, ...more } : uniforms;
  material.userData.rover = { rows, uniforms: own, kind };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, own);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
attribute vec4 _paint;
attribute vec4 _glow;
uniform vec3 uGlowA, uGlowB, uGlowC, uGlowD, uUp;
flat varying vec4 rvA, rvB, rvC;
varying vec3 rvPaint, rvPos, rvNrm, rvLit, rvUpward;
${rowsGLSL(rows)}`).replace('#include <begin_vertex>', `#include <begin_vertex>
  int row = int(_paint.y * 255.0 + 0.5) * 3;
  rvA = RV[row]; rvB = RV[row + 1]; rvC = RV[row + 2];
  rvPaint = _paint.xzw; rvPos = position; rvNrm = normal; rvUpward = uUp * mat3(modelMatrix);
  vec4 glow = _glow * _glow;
  rvLit = glow.x * uGlowA + glow.y * uGlowB + glow.z * uGlowC + glow.w * uGlowD;`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
flat varying vec4 rvA, rvB, rvC;
varying vec3 rvPaint, rvPos, rvNrm, rvLit, rvUpward;
uniform vec4 uDust, uLampLow, uLampHigh;
uniform vec3 uUp;
uniform float uWet, uScreenGain, uOpen, uPane;
${berthGLSL}
${berthFunctions(false)}
${noiseFunctions(false)}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
  float rvFoot = length(fwidth(rvPos));
  vec3 rvUp = rvUpward;
  ${surfaceBody(false)}
  diffuseColor.rgb = rvAlbedo;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = rvRough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = rvMetal;')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  {
    vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition), r1 = cross(sy, normal), r2 = cross(normal, sx);
    float det = dot(sx, r1);
    normal = normalize(abs(det) * normal - sign(det) * (dFdx(rvHeight) * r1 + dFdy(rvHeight) * r2));
  }`)
      .replace('#include <emissivemap_fragment>', kind === 'screen' ? `#include <emissivemap_fragment>
  totalEmissiveRadiance *= uScreenGain;` : `totalEmissiveRadiance = vec3(0.0);
  if (rvC.y > 0.5) totalEmissiveRadiance += rvA.rgb * (1.0 - 0.7 * rvFilm) * (rvC.y > 3.5 ? uLampHigh[int(rvC.y) - 4] : uLampLow[int(rvC.y)]);`)
      .replace('#include <lights_fragment_end>', `
  #if defined( RE_IndirectDiffuse ) && defined( RE_IndirectSpecular )
  {
    float tint = ${glass ? '0.45' : 'mix(0.22, 0.50, rvPaint.y)'}; vec3 grey = vec3(0.2126, 0.7152, 0.0722);
    irradiance = mix(vec3(dot(irradiance, grey)), irradiance, tint);
    radiance = mix(vec3(dot(radiance, grey)), radiance, ${glass ? 'tint' : '0.16 + 0.60 * tint'}) * ${glass ? '1.0' : 'mix(1.0, 0.42, smoothstep(0.55, 0.72, rvRough) * (1.0 - rvMetal) * rvPaint.y)'};
    #if NUM_DIR_LIGHTS > 0
    vec3 sky = normalize((viewMatrix * vec4(uUp, 0.0)).xyz);
    irradiance += uDust.rgb * directionalLights[0].color * (0.50 * max(dot(sky, directionalLights[0].direction), 0.0) * (0.5 - 0.5 * dot(normal, sky)));
    #endif
  }
  #endif
  #include <lights_fragment_end>
  {
    float open = ${glass ? '1.0' : 'max(mix(0.20, 1.0, pow(rvPaint.y, 0.72)), 0.62 * uOpen)'};
    float pocket = ${glass ? '1.0' : 'max(smoothstep(0.004, 0.05, rvPaint.y), uOpen)'};
    reflectedLight.directDiffuse *= pocket * uPane; reflectedLight.directSpecular *= pocket * uPane;
    if (uBerthLight.x > 0.0) {
      // Under a hall's roof no one lamp stands out: rows of wide ones overhead, lit walls, a dark deck.
      reflectedLight.directDiffuse *= 1.0 - uBerthLight.x; reflectedLight.directSpecular *= 1.0 - uBerthLight.x;
      vec3 p = uBerthOrigin + berthLocal(cameraPosition - vViewPosition * mat3(viewMatrix));
      vec3 facet = berthLocal(inverseTransformDirection(normal, viewMatrix));
      float over = max(facet.y, 0.0), under = max(-facet.y, 0.0);
      vec3 bounce = vec3(0.72, 0.715, 0.69) + vec3(0.82, 0.835, 0.84) * over - vec3(0.57, 0.55, 0.52) * under * (1.6 - 0.6 * under) + vec3(0.10, 0.05, -0.02) * facet.x - 0.10 * facet.z;
      reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse, material.diffuseContribution * bounce * uBerthLight.y, uBerthLight.x);
      // paint shows the room as a sheen; only bare metal and glass show what is in it
      float keen = max(smoothstep(0.30, 0.12, material.roughness), metalnessFactor);
      vec3 room = berthRadiance(p, inverseTransformDirection(reflect(-geometryViewDir, normal), viewMatrix), mix(max(material.roughness, 0.50), material.roughness, keen));
      room = mix(vec3(dot(room, vec3(0.2126, 0.7152, 0.0722))), room, 0.62 + 0.38 * keen); room *= 1.0 + 0.5 * (1.0 - keen); room /= 1.0 + 0.22 * (1.0 - keen) * room;
      reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, room * EnvironmentBRDF(normal, geometryViewDir, material.specularColorBlended, material.specularF90, material.roughness) * uBerthLight.z, uBerthLight.x);
    }
    float seen = clamp(dot(normal, geometryViewDir), 0.0, 1.0);
    float mirror = clamp(pow(seen + open, exp2(-9.0 * material.roughness - 0.6)) - 1.0 + open, 0.0, 1.0);
    reflectedLight.indirectDiffuse *= open * uPane;
    reflectedLight.indirectSpecular *= mirror * uPane;
    reflectedLight.indirectDiffuse += rvLit * mix(diffuseColor.rgb, material.specularColorBlended, 0.35 * metalnessFactor) * 0.31831;
  }`)
      .replace('#include <opaque_fragment>', glass ? `
  {
    float seen = clamp(dot(normal, geometryViewDir), 0.0, 1.0);
    float body = 1.0 - pow(0.56, 1.0 / max(seen, 0.35));
    float film = clamp(rvFilm * 0.55, 0.0, 0.7);
    gl_FragColor = vec4(totalSpecular + totalDiffuse * film, body + film * (1.0 - body));
  }` : '#include <opaque_fragment>');
  };
  material.customProgramCacheKey = () => `rover-surface-${kind}-${rows.length}`;
  material.defaultAttributeValues = { ...(material.defaultAttributeValues || {}), _paint: [.5, 0, 1, 0], _glow: [0, 0, 0, 0] };
  webgpuPort('rover-surface')?.(material);
  return material;
}

