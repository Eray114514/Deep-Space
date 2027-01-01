import { LAND } from '../../../landform/palette.js';
import { BELTS_WGSL } from '../../../climate-belts.js';
import { OWN_AIR_WGSL } from './surface-atmosphere-wgsl.js';

const own = Object.fromEntries(LAND.map(([name], i) => [name, i]));

// Keep the full vertex morph and landing offset. A streamed page supplies
// the slope, tree cover and water channels; its parent or mesh covers cache misses.
export function compactGroundFragment(land, mineral = false) {
  return OWN_AIR_WGSL + BELTS_WGSL + /* wgsl */`
override distantLand: bool = false;
fn waterNoise(uv: vec2f) -> f32 {
  let base = floor(uv);
  let f = fract(uv);
  let t = f*f*(3.0-2.0*f);
  // Integer corner keys agree on shared edges even millions of metres from the origin.
  let cell = bitcast<vec2u>(vec2i(base));
  let key = cell.x * 1597334677u + cell.y * 3812015801u;
  var bits = key + vec4u(0u,1597334677u,3812015801u,1114383182u);
  bits = (bits ^ (bits >> vec4u(16u))) * 2246822519u;
  bits = bits ^ (bits >> vec4u(13u));
  let h = vec4f(bits >> vec4u(8u)) * (1.0/16777216.0);
  return mix(mix(h.x,h.y,t.x),mix(h.z,h.w,t.x),t.y);
}
@fragment fn fs(in: VOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
  let up = normalize(in.vLocalPos);
  var localNormal = normalize(in.vLocalNrm);
  let p = U.uTerrainViewToLocal * -in.vViewPosition;
  var trees = clamp(in.vExtra.w, 0.0, 1.0);
  var stone = 0.0;
  var water = 0.0;
  var wet = 0.0;
  var depth = 0.0;
  let px = dpdx(p); let py = dpdy(p);
  let footprint = max(length(px),length(py));
  ${land ? `let spot = groundNear(p, dpdx(p), dpdy(p), U.uEyeFar, U.uEyeNear, U.uGroundHome);
  let ground = groundAt(spot, up);
  let faceNormal = normalize(cross(dpdx(p), dpdy(p)));
  let slopeCos = min(abs(dot(faceNormal,up)),dot(localNormal,up));
  localNormal = normalize(mix(localNormal, normalize(up - ground.slope),
    ground.weight * smoothstep(240.0,700.0,length(p))));
  trees = mix(trees, ground.trees, ground.weight);
  stone = ground.rock * ground.weight;
  wet = ground.marsh * ground.weight;
  depth = max(0.0,-ground.rel);
  let bank = clamp(footprint * 0.55,0.08,0.7);
  let stream = 1.0-smoothstep(-bank,bank,ground.river);
  let pool = 1.0-smoothstep(-0.075,0.075,ground.rel);
  let channel = stream * (1.0-smoothstep(-0.02,0.08,ground.rel));
  let swamp = pool * smoothstep(0.975,0.998,slopeCos);
  water = mix(channel,swamp,smoothstep(0.03,0.25,ground.marsh)) * ground.weight
    * smoothstep(0.88,0.976,slopeCos)
    * smoothstep(-0.45,-0.35,in.vSurfaceHeight-U.uT0);` : ''}
  let h = in.vSurfaceHeight;
  let band = pow(clamp((h - U.uT0) / max(1.0, U.uTSpan), 0.0, 1.0), U.uTCurve);
  var color = U.uLandC[0];
  for (var k = 1u; k < u32(U.uLandN); k++) {
    color = mix(color, U.uLandC[k], saturate((band - U.uLandT[k-1u].x) / max(0.0001,U.uLandT[k].x-U.uLandT[k-1u].x)));
  }
  let slope = 1.0 - saturate(dot(up,localNormal));
  stone = max(stone,smoothstep(U.uSlopeLo,U.uSlopeHi,slope));
  ${land && !mineral ? `{
    // landCover's straw, turf, heath and soils, by the same moisture and height.
    let north = dot(localNormal,(vec3f(0.0,1.0,0.0) - up*up.y)*sign(up.y));
    let damp = ground.moist + 0.10*north - 0.10*ground.crease;
    let belt = beltAt(U.uBelts, up); let line = U.uSnowLine * (1.0 - 0.65*smoothstep(0.45,0.95,belt) - 0.33*smoothstep(0.88,0.99,belt));
    let high = (h-U.uT0) / max(1.0,line);
    let green = smoothstep(-0.26,0.28,damp);
    let region = waterNoise((up.xz + up.y*vec2f(0.61,-0.37))*U.uPlanetR*0.0000078 + 40.0);
    var turf = mix(U.uLand[${own.straw}],U.uLand[${own.turf}],green);
    turf = mix(turf,vec3f(dot(turf,vec3f(0.2126,0.7152,0.0722))),1.1*green*(1.0-green)) * (1.0 + (region-0.5)*vec3f(0.48,0.35,0.16));
    var soil = mix(U.uLand[${own.earth}],U.uLand[${own.desert}],1.0-smoothstep(-0.74,-0.44,damp));
    soil = mix(soil,mix(U.uLand[${own.rust}],U.uLand[${own.dark}],0.40),0.72*(1.0-smoothstep(0.30,0.50,region))*(1.0-smoothstep(-0.05,0.10,damp)));
    turf = mix(turf,soil,0.55*(1.0-smoothstep(-0.46,0.02,damp)));
    turf = mix(turf,U.uLand[${own.heath}]*1.08,0.85*smoothstep(0.52,0.82,high));
    turf = mix(turf,soil,1.0-smoothstep(-0.72,-0.34,damp));
    // (a world seen from another has no pages yet: middling damp)
    color = mix(color,turf,0.85+0.15*ground.weight);
  }` : ''}
  // (from far off a wood shows the dark between its trees)
  color = mix(color, U.uForestC * mix(1.0,0.62,smoothstep(8.0,60.0,footprint)), saturate(trees) * 0.82 * U.uEarthLike);
  color = mix(color,U.uRockC,stone);
  ${land ? `// Follow landCover's sea-relative snow line and polar cap without its detail fields.
  let latitude = beltAt(U.uBelts, up);
  let line = U.uSnowLine * (1.0 - 0.65 * smoothstep(0.45,0.95,latitude) - 0.33 * smoothstep(0.88,0.99,latitude));
  let height = h - U.uT0;
  let shade = dot(localNormal, (vec3f(0.0,1.0,0.0) - up * up.y) * sign(up.y));
  let shelter = 0.75 * shade - 0.6 * clamp(ground.crease,-0.8,1.2) * ground.weight;
  let lying = ((height-line) / max(1.0,U.uSnowBand) + shelter) / (1.0 + footprint / 320.0);
  let cap = smoothstep(U.uSnowCap-0.02,U.uSnowCap+0.05,latitude + 0.10 * height / max(line,1.0));
  let cover = max(smoothstep(-0.35,0.55,lying),cap);
  // Wooded slopes keep their litter showing through the last patches of snow.
  let wood = smoothstep(0.04,0.42,trees) * U.uEarthLike;
  let cold = smoothstep(0.18,1.1,lying) + smoothstep(U.uSnowCap,U.uSnowCap+0.07,latitude);
  let clearing = cover * mix(1.0, saturate(cold), wood);
  var settled = clearing;
  if (clearing > 0.4 && clearing < 0.99 && footprint < 6.0) {
    let drift = waterNoise(in.vLocalPos.xz * 0.17 + in.vLocalPos.y * vec2f(0.03,-0.05));
    let tufts = smoothstep(0.67,0.84,clearing + (drift-0.5)*0.43);
    settled = mix(tufts,clearing,smoothstep(1.0,6.0,footprint));
  } else if (clearing <= 0.4) {
    settled = clearing * smoothstep(1.0,6.0,footprint);
  }
  let snow = U.uSnowK * settled * (1.0-smoothstep(0.22,0.40,slope));`
    : `let snowLine = U.uSnowLine * (1.0 - 0.65 * smoothstep(0.45,0.95,abs(up.y)));
  let snow = U.uSnowK * max(smoothstep(U.uSnowCap,U.uSnowCap+0.07,abs(up.y)),
    smoothstep(-0.25,0.75,(h-snowLine)/max(1.0,U.uSnowBand))) * (1.0-smoothstep(0.22,0.58,slope));`}
  color = mix(color,U.uSnowColor,snow);
  let material = select(select(select(0,2,U.uEarthLike<0.5),4,stone>0.5),7,snow>0.5);
  let chart = (p * U.uScanFrame).xy * U.uScanPhase[0].w + U.uScanPhase[0].xy;
  let grain = textureSampleGrad(uNearColor,uNearColorSampler,chart,material,dpdx(chart),dpdy(chart)).rgb;
  let luma = vec3f(0.2126,0.7152,0.0722);
  let near = U.uNearReady * (1.0 - smoothstep(75.0,420.0,length(in.vViewPosition)));
  color *= mix(1.0,clamp(dot(grain,luma)/max(0.02,dot(U.uNearMean[material],luma)),0.48,1.65),near);
  color = mix(color * (1.0 - 0.24*wet), U.uSeaC[0],select(0.0,1.0,U.uHasSea>0.5 && h<U.uT0));
  let n = normalize(transpose(U.uTerrainViewToLocal)*localNormal);
  let sun = lights.directionalLights[0];
  var shadow = 1.0;
  if (lights.numDirectionalShadows>0u) {
    let shadowCoord = groundShadow(in);
    var position = shadowCoord.xyz / max(0.00001,shadowCoord.w);
    var bias = -lights.directionalLightShadows[0].shadowBias;
    var weight = 1.0;
    if (lights.cascadeCount>0u) {
      position = (lights.cascadeMatrices[0]*shadowCoord).xyz;
      // A filtered comparison spans one texel of the receiver. Cover the depth
      // change across it, particularly on river banks lit at a grazing angle.
      let params = lights.cascadeParams[0];
      let cosine = abs(dot(n,sun.direction));
      let tangent = min(4.0,sqrt(saturate(1.0-cosine*cosine))/max(cosine,0.001));
      bias = params.y * params.z * (0.18 + 1.25*tangent);
      weight = params.w * (1.0-smoothstep(0.85*params.x,params.x,length(p)));
    }
    if (weight>0.0 && all(position>=vec3f(0.0)) && all(position<=vec3f(1.0))) {
      shadow = mix(1.0,shadowCompare(position.xy,position.z-bias),weight);
    }
  }
  // High over the ground its star is a light at its own place, and the one that
  // casts shadows is out.
  var stars = vec3f(0.0);
  for (var i = 0u; i < lights.numPointLights; i++) {
    let star = getPointLightInfo(lights.pointLights[i],-in.vViewPosition);
    stars += star.color * saturate(dot(n,star.direction));
  }
  let fill = getAmbientLightIrradiance(lights.ambientLightColor) + lights.hemisphereLights[0].skyColor * 0.55;
  var lit = color * max(vec3f(0.001),fill + stars + sun.color * saturate(dot(n,sun.direction))*shadow) * 0.31831;
  ${land ? `if (water > 0.001) {
    // The scan anchor preserves metre-scale wave and leaf positions as the camera moves.
    let uv = (chart + U.uScanTile[0].xy) / max(0.001,U.uScanPhase[0].w);
    let time = U.uGroundPage.z;
    let drift = uv*0.57 + time*vec2f(0.17,-0.11);
    let shear = vec2f(waterNoise(drift),waterNoise(drift.yx+19.2));
    let rough = uv*3.1 + 1.8*shear + time*vec2f(-0.42,0.61);
    let longWave = (shear-0.5)*0.14;
    let wave = longWave + (vec2f(waterNoise(rough),waterNoise(rough.yx+11.7))-0.5)
      * (0.25*(1.0-smoothstep(0.08,0.60,footprint)));
    var wake = vec3f(0.0);
    var foam = 0.0;
    if (U.uStirOn.x + U.uStirOn.y > 0.0 && length(p) < 400.0) {
      let moved = stirAt(p,px,py);
      wake = U.uStirE.xyz * moved.lean.x + U.uStirN.xyz * moved.lean.y;
      foam = moved.white;
    }
    let ripple = normalize(up + U.uScanFrame * vec3f(wave,0.0) - wake);
    let eye = normalize(U.uTerrainViewToLocal * in.vViewPosition);
    let reflected = reflect(-eye,ripple);
    let sunDir = normalize(U.uCanopySun);
    let day = smoothstep(-0.13,0.14,dot(up,sunDir));
    let elevation = saturate(dot(reflected,up));
    let warm = (1.0-smoothstep(0.0,0.35,dot(up,sunDir))) * pow(saturate(dot(reflected,sunDir)),12.0);
    let high = saturate(dot(up,sunDir));
    let horizon = mix(vec3f(0.27,0.36,0.43),vec3f(1.05,0.67,0.32),warm);
    var sky = mix(horizon,vec3f(0.06,0.145,0.25)*(0.45+0.9*high),sqrt(elevation))*day + vec3f(0.002,0.004,0.008);
    // A river lies between its banks, and shows them wherever it is looked along.
    sky = mix(sky,vec3f(0.021,0.032,0.015)*(0.05+day)*(0.4+high),(1.0-smoothstep(0.02,0.25,ground.marsh))*(1.0-smoothstep(0.12,0.62,elevation)));
    let viewAngle = saturate(dot(ripple,eye));
    let fresnel = 0.024 + 0.976 * pow(1.0-viewAngle,5.0);
    let align = saturate(dot(reflected,sunDir));
    let glint = (3.8*pow(align,1100.0)+0.23*pow(align,48.0))*day;
    let shallow = exp(-1.6*depth);
    let mud = mix(vec3f(0.036,0.050,0.028),lit*0.52,0.55);
    let through = mix(vec3f(0.005,0.021,0.020)*(0.04+0.25*day+0.8*high),mud,shallow);
    var surface = mix(through,sky,fresnel) + sun.color * (0.95*glint*shadow);
    // One seed per cell keeps small split discs clear at the near bank and filtered at distance.
    if (wet > 0.06 && footprint < 0.22) {
      let q = uv*2.2;
      let cell = floor(q);
      let seed = vec2f(waterNoise(cell),waterNoise(cell+vec2f(71.0,23.0)));
      let d = fract(q)-0.5-(seed-0.5)*0.46;
      let r = 0.16+0.22*seed.x;
      let a = 6.283*seed.y;
      let axis = vec2f(cos(a),sin(a));
      let cut = abs(dot(d,vec2f(-axis.y,axis.x)))-0.18*dot(d,axis);
      let edge = min(r-length(d),cut);
      let aa = max(0.004,footprint*1.35);
      let leaf = smoothstep(-aa,aa,edge)*smoothstep(0.39,0.69,seed.y + 0.32*(waterNoise(cell*0.17)-0.5))*smoothstep(0.06,0.31,wet)*(1.0-smoothstep(0.08,0.22,footprint));
      let vein = smoothstep(0.012,0.035,abs(dot(d,vec2f(-axis.y,axis.x))));
      let blade = mix(vec3f(0.055,0.13,0.034),vec3f(0.18,0.26,0.066),seed.x) * (0.82+0.18*vein);
      surface = mix(surface,blade*(0.15+0.85*day*shadow),leaf);
    }
    surface = mix(surface,vec3f(0.45,0.49,0.48)*(0.05+day),smoothstep(0.12,0.8,foam));
    lit = mix(lit,surface,water*(1.0-snow));
  }` : ''}
  return vec4f(ownAirOver(lit,up,normalize(U.uTerrainViewToLocal * in.vViewPosition)),1.0);
}
`;
}
