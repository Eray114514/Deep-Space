// Zhenhai Dockyard, berth D04: the player hangar interior.
//
// Geometry, lighting and the reflection probe come from
// tools/blender/zhenhai/hangar (see its README). Every vertex carries the
// light of all the modelled lamps, baked with Cycles, so nothing here is a
// run time light. The material adds what a bake cannot hold per vertex:
// surface detail, probe reflections, the door beacons, and daylight through
// the open door.
//
// Everything is shaded in berth-local space: origin at the centre of the door
// opening on the outer door plane, +Z out of the station, +Y up, metres.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { worldMaterialPort } from '../webgpu/registry.js';

const ASSETS = '/assets/zhenhai/';
const SURFACING = '/assets/halcyon/surfacing/';
// Scale from the baked lamp radiance to the game's exposure, where a sunlit
// white surface sits near 1.4.
const EXPOSURE = 0.32;
const PORTAL_HALF = 16;       // half height of the portal the leaves uncover

// Shared by both backends. Written in the subset of GLSL that the two small
// translators below turn into WGSL: one statement per declaration, float
// literals, no loops, no ternaries, no swizzle stores.
const helpers = /* glsl */`
float hash2(vec2 p) {
  vec3 q = fract(vec3(p.x, p.y, p.x) * 0.1031);
  q = q + dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (vec2(3.0) - 2.0 * f);
  float a = hash2(i);
  float b = hash2(i + vec2(1.0, 0.0));
  float c = hash2(i + vec2(0.0, 1.0));
  float d = hash2(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm(vec2 p) {
  float a = vnoise(p) * 0.5;
  float b = vnoise(p * 2.03 + vec2(17.3, 9.1)) * 0.25;
  float c = vnoise(p * 4.11 + vec2(3.7, 41.9)) * 0.125;
  float d = vnoise(p * 8.27 + vec2(71.2, 13.4)) * 0.0625;
  return (a + b + c + d) / 0.9375;
}
vec3 probeLevel(vec3 dir, float level) {
  float scale = exp2(-level);
  float w = 512.0 * scale;
  float h = 256.0 * scale;
  float row = 512.0 - 512.0 * scale;
  float u = arc(dir.z, dir.x) * 0.15915494 + 0.5;
  float v = 0.5 - asin(clamp(dir.y, -1.0, 1.0)) * 0.31830989;
  vec2 st = vec2(clamp(u * w, 0.5, w - 0.5), row + clamp(v * h, 0.5, h - 0.5)) / 512.0;
  return probeTexel(st);
}
vec3 probe(vec3 dir, float roughness) {
  // levels were filtered for roughness 0.06, 0.18, 0.35, 0.6 and 1
  float level = clamp((roughness - 0.06) / 0.12, 0.0, 1.0) + clamp((roughness - 0.18) / 0.17, 0.0, 1.0)
              + clamp((roughness - 0.35) / 0.25, 0.0, 1.0) + clamp((roughness - 0.6) / 0.4, 0.0, 1.0);
  float lo = floor(level);
  float hi = min(lo + 1.0, 4.0);
  return mix(probeLevel(dir, lo), probeLevel(dir, hi), level - lo);
}
`;

// Inputs: pos, nrm, eyeVec (to the eye, not normalised), base, lit, aux,
// sunLocal, flux, exterior, dials (door opening 0..1, warning, seconds, exposure).
// Outputs: radiance, alpha.
const shading = /* glsl */`
  float code = floor(base.a * 255.0 + 0.5);
  float id = floor(code / 16.0 + 0.001);
  float chipped = (code - id * 16.0) / 15.0;
  float seconds = dials.z;
  float range = length(eyeVec);
  vec3 v = eyeVec / max(range, 0.001);
  vec3 n = normalize(nrm);
  float upward = clamp(n.y, 0.0, 1.0);
  float level = smoothstep(0.8, 0.97, n.y);

  // ---- maps, sampled unconditionally (WGSL wants uniform control flow)
  vec2 deckUV = vec2(pos.x, -pos.z);
  vec3 coat = deckDetail(deckUV * 0.176);
  vec3 coatFar = deckDetail(deckUV * 0.039 + vec2(0.37, 0.11));
  vec3 coatN = deckNormal(deckUV * 0.176) * 2.0 - vec3(1.0);
  vec2 pixel = max(fwidth(deckUV), vec2(0.001));
  vec3 plate = treadDetail(deckUV * 1.6);
  vec3 plateN = treadNormal(deckUV * 1.6) * 2.0 - vec3(1.0);
  vec3 tri = abs(n);
  tri = tri * tri * tri;
  tri = tri / (tri.x + tri.y + tri.z);
  vec3 grainX = finishGrain(pos.zy * 0.31);
  vec3 grainY = finishGrain(pos.xz * 0.31);
  vec3 grainZ = finishGrain(pos.xy * 0.31);
  vec3 grain = grainX * tri.x + grainY * tri.y + grainZ * tri.z;

  // ---- baked light
  vec3 albedo = base.rgb * base.rgb;
  // dials.w brings the hall's own lamps to the game's exposure; daylight
  // arrives already in it
  vec3 lamp = lit.rgb * lit.rgb * (16.0 * dials.w);
  float occlusion = lit.a;
  float beaconLight = aux.r * aux.r * (4.0 * dials.w);
  float sky = aux.g * aux.g;
  float fill = aux.b * aux.b * 0.25;
  float doorSeen = aux.a;

  // ---- broad procedural breakup
  float cloudy = fbm(pos.xz * 0.045 + vec2(3.1, 7.7));
  float blotch = fbm(pos.xz * 0.21 + vec2(40.0, 2.0));
  float fine = fbm(pos.xz * 1.9);
  float along = pos.x * tri.z + pos.z * tri.x;
  float streak = fbm(vec2(along * 0.9, pos.y * 0.055));
  float streakFine = fbm(vec2(along * 4.3, pos.y * 0.16 + 9.0));
  float wall = 1.0 - smoothstep(0.25, 0.6, abs(n.y));

  float roughness = 0.5;
  float metal = 0.0;
  float f0 = 0.04;
  float emissive = 0.0;
  float alpha = 1.0;
  float hazardous = 0.0;

  if (id < 0.5) {
    // painted structural steel
    roughness = 0.46 + (grain.r - 0.5) * 0.24;
  } else if (id < 1.5) {
    roughness = 0.34;
  } else if (id < 2.5) {
    roughness = 0.36; metal = 0.85;
  } else if (id < 3.5) {
    roughness = 0.3 + (grain.r - 0.5) * 0.3; metal = 1.0;
  } else if (id < 4.5) {
    roughness = 0.82;
  } else if (id < 5.5) {
    roughness = 0.9;
  } else if (id < 6.5) {
    roughness = 0.46;
  } else if (id < 7.5) {
    roughness = 0.62 + (grain.r - 0.5) * 0.2;
  } else if (id < 8.5) {
    roughness = 0.5; hazardous = 1.0;
  } else if (id < 9.5) {
    emissive = 30.0;
  } else if (id < 10.5) {
    emissive = 1.0;
  } else if (id < 11.5) {
    emissive = 3.2;
  } else if (id < 12.5) {
    roughness = 0.06; alpha = 0.0;
  } else if (id < 13.5) {
    roughness = 0.55; metal = 0.5;
  } else {
    roughness = 1.0;
  }
  float isFloor = step(abs(id - 1.0), 0.5);
  float isTread = step(abs(id - 2.0), 0.5);
  float isPaint = step(abs(id - 6.0), 0.5);
  float isPanel = step(abs(id - 7.0), 0.5);
  float isSteel = step(id, 0.5);
  float isMetal = step(abs(id - 3.0), 0.5);
  float painted = max(isSteel, max(isPanel, hazardous));

  // hazard bars follow the object so they ride with the door leaves
  float bars = step(0.5, fract((pos.x + pos.y + pos.z) / 0.5));
  albedo = mix(albedo, vec3(0.014, 0.014, 0.016), hazardous * bars);

  // ---- deck coating: scan detail at two scales, traffic polish, stains
  vec2 padXZ = pos.xz - vec2(0.0, -104.0);
  float padR = length(padXZ);
  float laneSide = (abs(pos.x) - 43.0) / 5.0;
  float laneMid = pos.x / 9.0;
  float lanes = exp(-laneSide * laneSide) + 0.7 * exp(-laneMid * laneMid);
  float tyres = fbm(vec2(pos.x * 2.3, pos.z * 0.03)) * lanes;
  float traffic = clamp(lanes * 0.55 + tyres * 0.9 + blotch * 0.35 - 0.25, 0.0, 1.0);
  float soot = exp(-dot(padXZ - vec2(0.0, 9.0), padXZ - vec2(0.0, 9.0)) / 60.0)
             + exp(-dot(padXZ - vec2(7.0, -7.5), padXZ - vec2(7.0, -7.5)) / 34.0)
             + exp(-dot(padXZ - vec2(-7.0, -7.5), padXZ - vec2(-7.0, -7.5)) / 34.0);
  soot = clamp(soot * (0.45 + 0.9 * blotch) * (1.0 - smoothstep(24.0, 27.0, padR)), 0.0, 1.0);
  float spill = smoothstep(0.62, 0.78, fbm(pos.xz * 0.11 + vec2(9.0, 31.0))) * (0.4 + 0.6 * blotch);
  // The concrete is poured in 5 m sections, except for the segmented
  // turntable. Fade narrow joints by their coverage at grazing angles.
  vec2 panel = vec2(4.96, 5.059524);
  vec2 jointDist = abs(fract((pos.xz + vec2(62.0, 214.0)) / panel + vec2(0.5)) - vec2(0.5)) * panel;
  vec2 joint = (vec2(1.0) - smoothstep(vec2(0.0), pixel + vec2(0.034), jointDist)) * min(vec2(1.0), vec2(0.058) / pixel);
  float slab = smoothstep(25.95, 26.4, padR);
  float caulk = slab * max(joint.x, joint.y);
  float oxide = smoothstep(0.36, 0.91, coat.b * 0.61 + coatFar.b * 0.39 + blotch * 0.32 - 0.1);
  float deckTone = (0.28 + 1.44 * coat.r) * (0.5 + coatFar.r) * (0.56 + 0.88 * cloudy);
  float onDeck = max(isFloor, isPaint * level);
  vec3 deckBase = mix(albedo, vec3(0.033, 0.035, 0.038), isPaint);
  // markings wear through to the coating where traffic crosses them
  float worn = smoothstep(0.49, 0.92, oxide * 0.39 + fine * 0.25 + coat.r * 0.22 + traffic * 0.35) * isPaint * level;
  albedo = mix(albedo, deckBase * 1.25, worn * 0.82);
  albedo = mix(albedo, albedo * deckTone, onDeck);
  albedo = mix(albedo, albedo * vec3(0.38, 0.36, 0.34), onDeck * soot * 0.85);
  albedo = mix(albedo, albedo * 0.55, isFloor * spill * 0.6);
  albedo = mix(albedo, albedo * (0.75 + 0.32 * traffic) + vec3(0.03,0.023,0.017) * oxide, isFloor);
  // scuffs drag the coating pale along the lanes; dust lies where nothing moves
  float scuff = smoothstep(0.52, 0.85, fbm(vec2(pos.x * 1.3 + pos.z * 0.35, pos.z * 0.31))) * traffic;
  float grit = clamp((1.0 - occlusion) * 0.9 + smoothstep(0.55, 0.9, cloudy) * 0.35, 0.0, 1.0) * (1.0 - soot);
  albedo = mix(albedo, albedo + vec3(0.018, 0.0175, 0.016), isFloor * scuff);
  albedo = mix(albedo, vec3(0.1, 0.093, 0.082), isFloor * grit * 0.45);
  roughness = mix(roughness, clamp(0.51 - 0.21 * traffic - 0.31 * spill + 0.13 * soot + (coat.g - 0.5) * 0.6
    + (cloudy - 0.5) * 0.3 + grit * 0.28 + oxide * 0.18 + (coatFar.g - 0.5) * 0.36, 0.12, 0.86), isFloor);
  roughness = mix(roughness, 0.4 + 0.25 * worn + 0.2 * soot, isPaint * level);

  // ---- chequer plate
  albedo = mix(albedo, albedo * (0.55 + 0.9 * plate.g), isTread * level);
  roughness = mix(roughness, clamp(0.5 - 0.3 * plate.g + 0.2 * blotch, 0.2, 0.8), isTread);

  // ---- painted steel and cladding: scan grain, runs, dust, chipped edges
  float runs = smoothstep(0.5, 0.85, streak) * 0.5 + smoothstep(0.55, 0.8, streakFine) * 0.3;
  float kick = (1.0 - smoothstep(-15.9, -13.4, pos.y)) * (0.5 + 0.5 * blotch);
  float grime = clamp(wall * (runs * 0.55 + kick * 0.5) + (1.0 - occlusion) * 0.55 + upward * 0.25 * cloudy, 0.0, 1.0);
  albedo = mix(albedo, albedo * (0.77 + 0.42 * grain.r + 0.52 * grain.g), painted);
  albedo = mix(albedo, albedo * 0.5 + vec3(0.012, 0.011, 0.009), painted * grime * 0.75);
  roughness = mix(roughness, min(roughness + 0.3, 0.95), painted * grime);
  float chip = smoothstep(0.35, 0.75, chipped * (0.6 + 0.9 * fbm(pos.xy * 7.0 + pos.zz * 5.0)) + grain.g * 0.68);
  albedo = mix(albedo, vec3(0.2, 0.19, 0.18), painted * chip * 0.85);
  metal = mix(metal, 0.9, painted * chip * 0.85);
  roughness = mix(roughness, 0.34, painted * chip * 0.7);
  // bare metal: mill scale and handling marks
  albedo = mix(albedo, albedo * (0.6 + 0.7 * grain.r), max(isMetal, isTread * (1.0 - level)));
  // dust settles on everything that faces up
  float dust = upward * (0.25 + 0.5 * cloudy) * (1.0 - onDeck) * step(emissive, 0.0);
  albedo = mix(albedo, vec3(0.16, 0.15, 0.135), dust * 0.3);
  roughness = mix(roughness, 0.9, dust * 0.5);

  // ---- shading normal
  vec3 bump = vec3(coatN.x, 0.0, -coatN.y) * (0.58 * onDeck) + vec3(plateN.x, 0.0, -plateN.y) * (0.9 * isTread * level);
  float swell = (vnoise(pos.xz * 0.23) - 0.5) * 0.012 * isFloor;
  float swellZ = (vnoise(pos.xz * 0.23 + vec2(31.0, 5.0)) - 0.5) * 0.012 * isFloor;
  n = normalize(n + bump * (1.0 - smoothstep(18.0, 60.0, range)) + vec3(swell, 0.0, swellZ));
  float relief = (grain.b - 0.5) * 0.18 * max(painted, isMetal);
  n = normalize(n + (vec3(1.0) - tri) * relief * 0.5);

  // ---- daylight through the open door
  float open = dials.x;
  float opening = 16.0 * open;
  float parted = step(0.001, open);
  float reach = max(sunLocal.z, 0.0001);
  float travel = max(0.0, -0.9 - pos.z) / reach;
  vec2 strike = pos.xy + sunLocal.xy * travel;
  float soft = 0.06 + travel * 0.0093;
  float shaft = smoothstep(-soft, soft, 50.0 - abs(strike.x)) * smoothstep(-soft, soft, opening - abs(strike.y))
              * step(0.002, sunLocal.z) * step(pos.z, -1.44) * parted;
  shaft = shaft * smoothstep(0.02, 0.5, doorSeen);
  float sunFacing = max(dot(n, sunLocal), 0.0);
  // The hall is exposed for its lamps, a stop and a half over daylight: the sun
  // patch is let through that much hotter, so it reads on the dark deck.
  vec3 sunDiffuse = flux * (sunFacing * shaft * 3.0);
  float sunIn = max(sunLocal.z, 0.0) * open;
  vec3 daylight = exterior * ((sky + fill) * open) + flux * (sunIn * (fill * 2.6 + sky * 0.04));

  // ---- door alarm
  float sweep = 0.5 + 0.5 * sin(seconds * 5.4);
  float alarm = dials.y * (0.3 + 0.7 * sweep * sweep);
  vec3 beacon = vec3(1.0, 0.06, 0.03) * (beaconLight * alarm * 1.8);

  // Bounce warms the lower walls, leaving the overhead ribs cooler.
  lamp *= mix(vec3(1.13, 0.98, 0.83), vec3(0.87, 0.96, 1.06), smoothstep(-16.0, 15.0, pos.y));
  vec3 diffuse = albedo * (1.0 - metal) * (lamp + beacon + daylight + sunDiffuse);

  // ---- reflections: the baked probe, box projected onto the hall
  float nv = clamp(dot(n, v), 0.0, 1.0);
  vec3 r = reflect(-v, n);
  vec3 lo = vec3(-62.0, -16.0, -214.0);
  vec3 hi = vec3(62.0, 22.4, -1.5);
  vec3 origin = clamp(pos, lo + vec3(0.05), hi - vec3(0.05));
  vec3 safe = r + (vec3(1.0) - abs(sign(r))) * 0.00001;
  vec3 exits = max((hi - origin) / safe, (lo - origin) / safe);
  float hitT = min(exits.x, min(exits.y, exits.z));
  vec3 hit = origin + r * hitT;
  vec3 toHit = normalize(hit - vec3(0.0, 2.0, -104.0));
  vec3 seen = probe(toHit, roughness) * dials.w;
  // The probe looked up into the lamps overhead. A ray that reaches the roof
  // at a shallow angle meets them edge on, behind their reflector rims.
  float roofward = smoothstep(0.7, 1.0, min(exits.x, exits.z) / max(exits.y, 0.001)) * step(0.0, r.y);
  float edgeOn = clamp(r.y / max(toHit.y, 0.08), 0.0, 1.5);
  seen = seen * mix(1.0, edgeOn, roofward);
  // through the opening the probe gives way to what is outside
  float blur = 0.2 + roughness * hitT * 0.35;
  float outside = step(-1.55, hit.z) * smoothstep(-blur, blur, 50.0 - abs(hit.x)) * smoothstep(-blur, blur, opening - abs(hit.y)) * parted;
  seen = mix(seen, exterior * 2.0, outside);
  // a surface the lamps do not reach does not see them in its reflection either
  float lampLevel = dot(lamp, vec3(0.2126, 0.7152, 0.0722));
  float reached = clamp(lampLevel / (0.5 * dials.w), 0.0, 1.0);
  float specOcclusion = clamp(pow(nv + occlusion, exp2(-16.0 * roughness - 1.0)) - 1.0 + occlusion, 0.0, 1.0) * (0.25 + 0.75 * reached);
  vec3 specColor = mix(vec3(f0), albedo, metal);
  float fres = pow(1.0 - nv, 5.0);
  vec4 dfg = vec4(-1.0, -0.0275, -0.572, 0.022) * roughness + vec4(1.0, 0.0425, 1.04, -0.04);
  float a004 = min(dfg.x * dfg.x, exp2(-9.28 * nv)) * dfg.x + dfg.y;
  vec3 envBRDF = specColor * (dfg.z - 1.04 * a004) + vec3(max(1.04 * a004 + dfg.w, 0.0));
  // The probe includes the unattenuated lamp faces. On this rough deck
  // their integrated reflection swamps the diffuse paint at grazing angles.
  float polish = clamp(0.26 + 0.62 * traffic - 0.48 * oxide + (coat.r - 0.5) + 0.7 * spill, 0.08, 1.0);
  float reflectance = mix(1.0, 0.065 + 0.24 * polish, max(onDeck, hazardous * level));
  vec3 specular = seen * envBRDF * specOcclusion * reflectance;
  // sun glint in the shaft
  vec3 hv = normalize(sunLocal + v);
  float a2 = pow(max(roughness, 0.08), 4.0);
  float nh = max(dot(n, hv), 0.0);
  float dist = nh * nh * (a2 - 1.0) + 1.0;
  float ggx = a2 / (3.14159 * dist * dist);
  specular = specular + flux * specColor * (min(ggx, 60.0) * sunFacing * shaft * 0.25);
  // red alarm glints on glossy surfaces
  specular = specular + vec3(1.0, 0.06, 0.03) * specColor * (beaconLight * alarm * (1.0 - roughness) * 2.0);

  vec3 radiance = (diffuse + specular) * (1.0 - caulk * onDeck * 0.78);

  // HALCYON's three baked silhouettes (overhead, cool key, warm fill).
  // Each projected shadow moves and softens as the ship rises. The little
  // contact patches stay at the three feet until the gear lifts off.
  if (deck.z > 0.0 && pos.y < -15.75 && level > 0.0) {
    vec2 offset = pos.xz - vec2(0.0, deck.x);
    vec2 st = offset / 64.0 + vec2(0.5);
    float blur = 0.22 + deck.y * 0.215;
    float belly = shadowSample(st, blur).r;
    float key = shadowSample(st - vec2(0.553, 0.368) * (deck.y / 64.0), blur).g;
    float fillShade = shadowSample(st - vec2(-1.944, 1.833) * (deck.y / 64.0), blur).b;
    vec2 mainGear = vec2(abs(offset.x) - 6.15, offset.y + 9.7);
    vec2 noseGear = offset - vec2(0.0, 7.6);
    float feet = min(dot(mainGear, mainGear), dot(noseGear, noseGear));
    float shade = (0.46 * belly + 0.29 * key + 0.15 * fillShade) * exp(-deck.y * 0.14);
    radiance *= (1.0 - level * shade) * (1.0 - level * 0.91 * exp(-feet * 0.90 - deck.y * 2.4));
  }

  // ---- luminaires, displays, glazing
  if (id > 8.5 && id < 9.5) {
    radiance = base.rgb * (emissive * dials.w);
  } else if (id > 9.5 && id < 10.5) {
    radiance = base.rgb * ((0.05 + 26.0 * alarm) * dials.w);
  } else if (id > 10.5 && id < 11.5) {
    float flicker = 0.94 + 0.06 * sin(seconds * 7.0 + hash2(floor(pos.xy * 2.0)) * 40.0);
    radiance = base.rgb * (emissive * flicker * dials.w) + specular * 0.3;
  } else if (id > 11.5 && id < 12.5) {
    float glassF = 0.04 + 0.96 * fres;
    radiance = seen * glassF * 0.7 + vec3(0.01, 0.014, 0.016) * lampLevel;
    alpha = clamp(0.16 + glassF, 0.0, 1.0);
  } else if (id > 13.5) {
    radiance = vec3(0.0);
  }
  // air between the eye and the far wall
  float haze = 1.0 - exp(-range * 0.0011);
  radiance = mix(radiance, vec3(0.05, 0.055, 0.06) * ((0.6 + 0.4 * open) * dials.w), haze * 0.5);
`;

const layout = [['sunLocal', 'vec3f'], ['flux', 'vec3f'], ['exterior', 'vec3f'], ['dials', 'vec4f'], ['deck', 'vec3f']];

const wgslType = type => (type === 'float' ? 'f32' : type + 'f');
const signatures = code => code.replace(/\b(float|vec[234]) (\w+)\(([^)]*)\)\s*\{/g, (_, type, name, params) =>
  `fn ${name}(${params.split(',').map((param) => {
    const [kind, label] = param.trim().split(/\s+/);
    return `${label}: ${wgslType(kind)}`;
  }).join(', ')}) -> ${wgslType(type)} {`);
const mathWGSL = code => code.replace(/\b(float|vec[234]) (\w+) =/g, 'var $2 =').replace(/\b(vec[234])\(/g, '$1f(');

const wgsl = /* wgsl */`
struct Hall {
  ${layout.map(([key, type]) => key + ': ' + type + ',').join('\n  ')}
}
@group(2) @binding(0) var<uniform> U: Hall;
@group(2) @binding(1) var deckMap: texture_2d<f32>;
@group(2) @binding(2) var tileSampler: sampler;
@group(2) @binding(3) var deckNormalMap: texture_2d<f32>;
@group(2) @binding(4) var treadMap: texture_2d<f32>;
@group(2) @binding(5) var treadNormalMap: texture_2d<f32>;
@group(2) @binding(6) var grainMap: texture_2d<f32>;
@group(2) @binding(7) var probeMap: texture_2d<f32>;
@group(2) @binding(8) var probeSampler: sampler;
@group(2) @binding(9) var shadeTex: texture_2d<f32>;
@group(2) @binding(10) var shadeSampler: sampler;
fn shadowSample(st: vec2f, lod: f32) -> vec3f { return textureSampleLevel(shadeTex, shadeSampler, st, lod).rgb; }
fn deckDetail(st: vec2f) -> vec3f { return textureSample(deckMap, tileSampler, st).rgb; }
fn deckNormal(st: vec2f) -> vec3f { return textureSample(deckNormalMap, tileSampler, st).rgb; }
fn treadDetail(st: vec2f) -> vec3f { return textureSample(treadMap, tileSampler, st).rgb; }
fn treadNormal(st: vec2f) -> vec3f { return textureSample(treadNormalMap, tileSampler, st).rgb; }
fn finishGrain(st: vec2f) -> vec3f { return textureSample(grainMap, tileSampler, st).rgb; }
fn probeTexel(st: vec2f) -> vec3f { return textureSampleLevel(probeMap, probeSampler, st, 0.0).rgb; }
fn arc(y: f32, x: f32) -> f32 { return atan2(y, x); }
${mathWGSL(signatures(helpers))}
struct Out {
  @builtin(position) position: vec4f,
  @location(0) pos: vec3f,
  @location(1) nrm: vec3f,
  @location(2) eyeVec: vec3f,
  @location(3) base: vec4f,
  @location(4) lit: vec4f,
  @location(5) aux: vec4f,
}
@vertex fn vs(@location(0) position: vec3f, @location(1) normal: vec3f, @location(2) base: vec4f,
              @location(3) lit: vec4f, @location(4) aux: vec4f) -> Out {
  var out: Out;
  let mv = object.modelViewMatrix;
  var view = mv * vec4f(position, 1.0);
  // markings lie a few millimetres over the deck: draw them toward the eye
  // along the view ray, which moves depth and nothing else
  let code = floor(base.a * 255.0 + 0.5);
  let decal = step(95.5, code) * step(code, 111.5) + 0.6 * step(127.5, code) * step(code, 143.5);
  view = vec4f(view.xyz * (1.0 - decal * 0.0006) - normalize(view.xyz) * (decal * 0.006), 1.0);
  out.position = frame.projectionMatrix * view;
  let scale = dot(mv[0].xyz, mv[0].xyz);
  let eye = -vec3f(dot(mv[0].xyz, mv[3].xyz), dot(mv[1].xyz, mv[3].xyz), dot(mv[2].xyz, mv[3].xyz)) / scale;
  out.pos = position;
  out.nrm = normal;
  out.eyeVec = eye - position;
  out.base = base;
  out.lit = lit;
  out.aux = aux;
  return out;
}
@fragment fn fs(i: Out) -> @location(0) vec4f {
  let pos = i.pos;
  let nrm = i.nrm;
  let eyeVec = i.eyeVec;
  let base = i.base;
  let lit = i.lit;
  let aux = i.aux;
  let sunLocal = U.sunLocal;
  let flux = U.flux;
  let exterior = U.exterior;
  let dials = U.dials;
  let deck = U.deck;
  ${mathWGSL(shading)}
  return vec4f(radiance, alpha);
}`;

const vary = 'varying vec3 vPos, vNrm, vEye; varying vec4 vBase, vLit, vAux;';
const vertexShader = /* glsl */`
  #include <common>
  #include <logdepthbuf_pars_vertex>
  attribute vec4 aBase, aLight, aAux;
  ${vary}
  void main() {
    vec4 view = modelViewMatrix * vec4(position, 1.0);
    float code = floor(aBase.a * 255.0 + 0.5);
    float decal = step(95.5, code) * step(code, 111.5) + 0.6 * step(127.5, code) * step(code, 143.5);
    view.xyz = view.xyz * (1.0 - decal * 0.0006) - normalize(view.xyz) * (decal * 0.006);
    gl_Position = projectionMatrix * view;
    float scale = dot(modelViewMatrix[0].xyz, modelViewMatrix[0].xyz);
    vec3 eye = -vec3(dot(modelViewMatrix[0].xyz, modelViewMatrix[3].xyz), dot(modelViewMatrix[1].xyz, modelViewMatrix[3].xyz),
      dot(modelViewMatrix[2].xyz, modelViewMatrix[3].xyz)) / scale;
    vPos = position;
    vNrm = normal;
    vEye = eye - position;
    vBase = aBase;
    vLit = aLight;
    vAux = aAux;
    #include <logdepthbuf_vertex>
  }`;
const fragmentShader = /* glsl */`
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform sampler2D deckMap, deckNormalMap, treadMap, treadNormalMap, grainMap, probeMap;
  uniform vec3 sunLocal, flux, exterior, deck;
  uniform sampler2D shadeTex;
  uniform vec4 dials;
  ${vary}
  vec3 deckDetail(vec2 st) { return texture2D(deckMap, st).rgb; }
  vec3 deckNormal(vec2 st) { return texture2D(deckNormalMap, st).rgb; }
  vec3 treadDetail(vec2 st) { return texture2D(treadMap, st).rgb; }
  vec3 treadNormal(vec2 st) { return texture2D(treadNormalMap, st).rgb; }
  vec3 finishGrain(vec2 st) { return texture2D(grainMap, st).rgb; }
  vec3 probeTexel(vec2 st) { return textureLod(probeMap, st, 0.0).rgb; }
  vec3 shadowSample(vec2 st, float lod) { return textureLod(shadeTex, st, lod).rgb; }
  float arc(float y, float x) { return atan(y, x); }
  ${helpers}
  void main() {
    #include <logdepthbuf_fragment>
    vec3 pos = vPos;
    vec3 nrm = vNrm;
    vec3 eyeVec = vEye;
    vec4 base = vBase;
    vec4 lit = vLit;
    vec4 aux = vAux;
    ${shading}
    gl_FragColor = vec4(radiance, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

const port = worldMaterialPort((material, glazing) => {
  material.userData.wgslWorld = {
    code: wgsl, layout, uniforms: material.uniforms,
    attributes: [['position'], ['normal'], ['aBase'], ['aLight'], ['aAux']],
    textures: [{ binding: 1, uniform: 'deckMap', sampler: { binding: 2 } },
      { binding: 3, uniform: 'deckNormalMap' },
      { binding: 4, uniform: 'treadMap' },
      { binding: 5, uniform: 'treadNormalMap' },
      { binding: 6, uniform: 'grainMap' },
      { binding: 7, uniform: 'probeMap', sampler: { binding: 8 } },
      { binding: 9, uniform: 'shadeTex', sampler: { binding: 10 } }],
    // The hall surrounds the eye from the first frame after docking.
    phase: glazing ? 'transparent' : 'opaque', castShadow: false, firstDrawRequired: !glazing,
    state: { depthTest: true, depthWrite: !glazing, cullMode: 'none', blend: glazing ? 'alpha' : 'none' },
  };
  return material;
});

function tile(loader, name, directory = SURFACING) {
  const texture = loader.load(directory + name);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

function hallMaterials(probe, deckMap) {
  const loader = new THREE.TextureLoader();
  const textures = {
    deckMap: deckMap ?? tile(loader, 'deck.jpg', ASSETS), deckNormalMap: tile(loader, 'deck-normal.jpg', ASSETS),
    treadMap: tile(loader, 'tread-plate-detail.jpg'), treadNormalMap: tile(loader, 'tread-plate-normal.jpg'),
    grainMap: tile(loader, 'finish-grain.jpg'), probeMap: probe,
    shadeTex: loader.load('/assets/station/pad-shadow.png'),
  };
  textures.shadeTex.flipY = false;
  textures.grainMap.wrapS = textures.grainMap.wrapT = THREE.MirroredRepeatWrapping;
  const uniforms = {
    sunLocal: { value: new THREE.Vector3(0, 0, 1) }, flux: { value: new THREE.Vector3() },
    exterior: { value: new THREE.Vector3() }, dials: { value: new THREE.Vector4(0, 0, 0, EXPOSURE) },
    deck: { value: new THREE.Vector3() },
  };
  for (const [key, value] of Object.entries(textures)) uniforms[key] = { value };
  const make = glazing => port(new THREE.ShaderMaterial({
    name: glazing ? 'Zhenhai / D04 glazing' : 'Zhenhai / D04 hall',
    uniforms, vertexShader, fragmentShader, side: THREE.DoubleSide,
    transparent: glazing, depthWrite: !glazing,
  }), glazing);
  const hall = make(false);
  const glass = make(true);
  // The system tears down meshes and materials on warp. Shader uniforms
  // are not ordinary material map properties; retire these with the hall.
  hall.addEventListener('dispose', () => {
    // At the port the exterior owns the deck scan. The standalone preview
    // supplies no deckMap, so the hall owns its copy there.
    for (const texture of Object.values(textures)) if (texture !== deckMap) texture.dispose();
  });
  const dispose = () => {
    hall.dispose();
    glass.dispose();
  };
  return { hall, glass, uniforms, dispose };
}

async function loadProbe(assets) {
  const probe = await new HDRLoader().loadAsync(assets + 'hangar-probe.hdr');
  // Rows are addressed directly by the shader: keep the file's own order.
  probe.flipY = false;
  probe.wrapS = probe.wrapT = THREE.ClampToEdgeWrapping;
  probe.minFilter = probe.magFilter = THREE.LinearFilter;
  probe.generateMipmaps = false;
  probe.needsUpdate = true;
  return probe;
}

// Planet shine seen through the door when the caller gives no exterior
// radiance: a fraction of the sunlight, tinted by the ocean world below.
const PLANET_SHINE = new THREE.Vector3(0.055, 0.085, 0.13);

export async function loadZhenhaiHall({ assets = ASSETS, deckMap } = {}) {
  const gltf = new GLTFLoader();
  gltf.setMeshoptDecoder(MeshoptDecoder);
  const [manifest, probe, walk] = await Promise.all([
    fetch(assets + 'hangar.json').then(response => response.json()),
    loadProbe(assets),
    fetch(assets + 'hangar-walk.json').then(response => response.json()),
  ]);
  const parts = await Promise.all(manifest.files.map(file => gltf.loadAsync(assets + file)));
  const materials = hallMaterials(probe, deckMap);
  const group = new THREE.Group();
  group.name = 'Zhenhai D04 hall';
  const doors = { upper: null, lower: null };
  const geometries = [];
  for (const part of parts) {
    for (const mesh of [...part.scene.children]) {
      if (!mesh.isMesh) continue;
      const geometry = mesh.geometry;
      for (const [from, to] of [['color', 'aBase'], ['_light', 'aLight'], ['_aux', 'aAux']]) {
        geometry.setAttribute(to, geometry.getAttribute(from));
        geometry.deleteAttribute(from);
      }
      geometries.push(geometry);
      mesh.material.dispose();
      mesh.material = mesh.name === 'Glass' ? materials.glass : materials.hall;
      mesh.castShadow = mesh.receiveShadow = false;
      mesh.matrixAutoUpdate = true;
      if (mesh.name === 'Glass') mesh.renderOrder = 2;
      if (mesh.name === 'DoorUpper') doors.upper = mesh;
      if (mesh.name === 'DoorLower') doors.lower = mesh;
      group.add(mesh);
    }
  }
  const dials = materials.uniforms.dials.value;

  // state: { aperture 0..1, sunLocal, flux, warning 0..1, seconds, padZ?, lift?, exterior?, exposure? }
  // sunLocal and flux are in the berth frame; exterior is the mean radiance
  // seen out of the door (defaults to planet shine scaled by the sunlight).
  // The port owns the leaves: it places doors.upper and doors.lower before
  // this call, and the daylight follows the gap they actually leave.
  function update(state) {
    const gap = doors.upper && doors.lower
      ? Math.min(doors.upper.position.y, -doors.lower.position.y) / PORTAL_HALF
      : state.aperture ?? 0;
    const opening = THREE.MathUtils.clamp(gap, 0, 1);
    if (state.sunLocal) materials.uniforms.sunLocal.value.copy(state.sunLocal).normalize();
    if (state.flux) materials.uniforms.flux.value.copy(state.flux);
    const exterior = materials.uniforms.exterior.value;
    if (state.exterior) {
      exterior.copy(state.exterior);
    } else {
      const flux = materials.uniforms.flux.value;
      const level = (flux.x + flux.y + flux.z) / 3;
      exterior.copy(PLANET_SHINE).multiplyScalar(level).addScalar(0.002);
    }
    dials.set(opening, THREE.MathUtils.clamp(state.warning ?? 0, 0, 1), (state.seconds ?? 0) % 3600, state.exposure ?? EXPOSURE);
    materials.uniforms.deck.value.set(state.padZ ?? 0, state.lift ?? 0, state.padZ == null ? 0 : 1);
  }

  function dispose() {
    group.removeFromParent();
    for (const geometry of geometries) geometry.dispose();
    materials.dispose();
  }

  update({ aperture: 0 });
  return { group, doors, update, dispose, walk, manifest };
}
