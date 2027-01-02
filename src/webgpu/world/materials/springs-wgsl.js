// The hot springs of src/landform/springs.js to the pixel: the pools with their
// rings of colour, the mats that grow in what runs off them, and the sinter they
// stand in. `springAt` takes a place of the chart (groundPlace) as a round number
// and the rest to it, so that a pool is as sharp a hand away as from the air.
import { CELL, REGION, SPLIT } from '../../../landform/springs.js';

export const SPRINGS_WGSL = /* wgsl */`
var<private> gSpring: Spring; var<private> gSpringAlong: vec3f; var<private> gSpringOver: vec3f;
struct Spring {
  floor: f32,       // how far one is in on the sinter
  water: f32,       // share of the pixel that is water, and how deep that is, 0 at its edge
  depth: f32,
  colour: vec3f, cover: f32,   // what mats, crust and water look like there, and how much of the ground that hides
  lean: vec2f,      // rise a metre of the little steps of the sinter, along the chart
  wet: f32,
  vent: f32,        // and on a hillside, where no water can lie, how near one is to where the steam comes out
}
fn springHash(x: i32, y: i32, key: i32) -> vec4f {
  var v = vec4u(u32(x), u32(y), u32(key), 77u) * 1664525u + 1013904223u; v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
  v = v ^ (v >> vec4u(16u)); v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z; return vec4f(v >> vec4u(16u)) / 65536.0;
}
fn springEdge(v: vec2f, r: f32, key: f32) -> f32 {
  let a = v / max(length(v), 1e-3);
  return r * (1.0 + 0.55 * (terrainField(vec3f(a * 0.9 + 3.0, key)) - 0.5) + 0.30 * (terrainField(vec3f(a * 2.7 + 9.0, key)) - 0.5) + 0.14 * (terrainField(vec3f(v / r * 5.1, key)) - 0.5));
}
// One pool: v from its middle and down the way its water runs off, in metres.
fn springPool(s: ptr<function, Spring>, v: vec2f, r: f32, key: f32, kind: f32, down: vec2f, metres: f32) {
  let far = length(v); if (far > 3.4 * r + 2.0) { return; }
  let seen = 1.0 - smoothstep(0.35 * r, 1.1 * r, metres); if (seen <= 0.0) { return; }
  let edge = springEdge(v, r, key); let clear = far - edge; let way = v / max(far, 1e-3); let soft = max(0.75 * metres, 0.012); let big = smoothstep(6.0, 22.0, r);
  // ---- in the water: a shelf, and the throat of the spring, off the middle
  let throat = length(v - r * 0.20 * vec2f(cos(key * 7.0), sin(key * 7.0))) / r; let rag = terrainField(vec3f(v / r * 3.1, key + 4.0)) - 0.5;
  let deep = 1.0 / (1.0 + exp((throat - 0.36 - 0.30 * rag) * 8.5)); let shelf = 1.0 - exp(min(clear, 0.0) * 4.4 / r);
  var deepC = vec3f(0.004, 0.060, 0.150); var midC = vec3f(0.012, 0.250, 0.310); var edgeC = vec3f(0.170, 0.390, 0.180);
  if (kind > 0.90) { deepC = vec3f(0.115, 0.022, 0.008); midC = vec3f(0.300, 0.075, 0.020); edgeC = vec3f(0.480, 0.210, 0.060); }            // iron
  else if (kind > 0.76) { deepC = vec3f(0.200, 0.440, 0.430); midC = vec3f(0.330, 0.560, 0.520); edgeC = vec3f(0.520, 0.600, 0.440); }      // milky with silica
  else if (kind > 0.58) { deepC = vec3f(0.005, 0.075, 0.062); midC = vec3f(0.020, 0.200, 0.120); edgeC = vec3f(0.260, 0.340, 0.085); }      // emerald, with sulphur
  var pool = mix(edgeC, midC, smoothstep(0.05, 0.85, shelf + 0.20 * rag)); pool = mix(pool, deepC, deep);
  // (ledges of the shelf show through, and the haze of what wells up)
  pool *= 1.0 + (1.0 - deep) * (1.0 - smoothstep(0.4, 1.8, metres)) * (0.16 * (terrainField(vec3f(v * 0.34, key + 14.0)) - 0.5) + 0.12 * (terrainField(vec3f(v * 1.3, key + 15.0)) - 0.5));
  pool = mix(vec3f(0.560, 0.430, 0.090), pool, smoothstep(0.0, 0.34, shelf + 0.05 * rag));
  // ---- beside it: mats in the run-off, yellow in the hot, orange, then rust and brown as it cools, in threads
  let turn = terrainField(vec3f(way * 1.7 + 5.0, key + 1.0)); let ray = terrainField(vec3f(way * mix(4.0, 9.0, big) + 2.0, key + 2.0)); let hair = terrainField(vec3f(way * mix(9.0, 31.0, big), key + 0.22 * far / r));
  let fall = dot(way, down); let reach = r * (0.16 + 0.95 * smoothstep(0.30, 0.80, turn + 0.30 * fall) * mix(0.35, 1.0, ray) + 0.55 * max(fall, 0.0) * ray) * (0.72 + 0.56 * hair);
  let out_ = clear / max(reach, 0.05); let blur = soft / max(reach, 0.05); let told = 1.0 - smoothstep(0.10, 0.50, metres); let grainy = (terrainField(vec3f(v * 0.83, key)) - 0.5) * (1.0 - smoothstep(0.3, 1.2, metres)) + 1.3 * (terrainField(vec3f(v * 0.16, key + 7.0)) - 0.5) * (1.0 - smoothstep(1.5, 6.0, metres));
  let t = out_ + 0.22 * grainy + 0.16 * (hair - 0.5);
  var mat = mix(vec3f(0.600, 0.420, 0.060), vec3f(0.560, 0.235, 0.028), smoothstep(0.10 - blur, 0.32 + blur, t)); mat = mix(mat, vec3f(0.300, 0.095, 0.026), smoothstep(0.34 - blur, 0.62 + blur, t)); mat = mix(mat, vec3f(0.130, 0.058, 0.030), smoothstep(0.60 - blur, 0.95 + blur, t));
  mat *= 1.0 + told * (0.44 * (terrainField(vec3f(v * 2.9, key + 3.0)) - 0.5) + 0.36 * (terrainField(vec3f(v * 13.0, key + 3.0)) - 0.5) * (1.0 - smoothstep(0.02, 0.10, metres)));
  let grown = (1.0 - smoothstep(0.42 - blur, 1.10 + blur, t + 0.18 * (terrainField(vec3f(v * 0.47, key + 13.0)) - 0.5))) * step(0.0, clear + soft); let water = 1.0 - smoothstep(-soft, soft, clear);
  // ---- and the lip: sinter in little scalloped steps, each holding its film of water
  let lip = 1.0 - smoothstep(0.10 * r + 0.3, 0.55 * r + 1.4, clear); let near_ = (1.0 - smoothstep(0.03, 0.14, metres)) * lip * (1.0 - water);
  let step_ = (clear + 0.9 * (terrainField(vec3f(v * 0.55, key + 8.0)) - 0.5) + 0.34 * (terrainField(vec3f(v * 1.9, key + 6.0)) - 0.5)) * 1.7; let saw = fract(step_); let worn = smoothstep(0.34, 0.66, terrainField(vec3f(v * 0.42, key + 12.0))); let brow = worn * smoothstep(0.55, 0.90, saw) * (1.0 - smoothstep(0.93, 1.0, saw));
  (*s).colour = mix((*s).colour, mix(mat, mat * 0.55 + vec3f(0.24, 0.22, 0.19), 0.40 * brow * near_), grown * seen); (*s).cover = max((*s).cover, grown * seen);
  (*s).colour = mix((*s).colour, pool, water * seen); (*s).cover = max((*s).cover, water * seen); (*s).water = max((*s).water, water * seen); (*s).depth = max((*s).depth, max(0.06, shelf) * water);
  (*s).lean += way * (-0.42 * brow * near_ * seen); (*s).wet = max((*s).wet, seen * max(water, 0.85 * grown + 0.5 * lip * (1.0 - brow)));
}
// chart + rest: the place on the face, 0 to 1. down: how the ground falls there along the chart.
fn springAt(face: i32, chart: vec2f, rest: vec2f, down: vec2f, metres: f32) -> Spring {
  var s = Spring(0.0, 0.0, 0.0, vec3f(0.0), 0.0, vec2f(0.0), 0.0, 0.0); let long = 1.5707963 * U.uPlanetR; let n = exp2(round(log2(long / ${CELL.toFixed(1)}))); let edge = long / n;
  let q = chart * n; let r = rest * n; let c = clamp(floor(q + r), vec2f(0.0), vec2f(n - 1.0)); let a = (q - c) + r; let cell = vec2i(c); let home = cell / ${REGION};
  let region = springHash(home.x, home.y, face * 8 + 1); if (region.x > 0.34) { s.floor = 0.05 * smoothstep(500.0, 2200.0, metres); return s; }
  let origin = vec2f(home * ${REGION}); let middle = (region.yz - 0.5) * 4.0 + ${(REGION / 2).toFixed(1)}; let wide = 3.0 + 2.6 * region.w; let p = (c - origin) + a; let far = length(p - middle) / wide;
  let uneven = terrainField(vec3f(p * 0.9 + vec2f(3.1, 7.7), region.w * 40.0)) - 0.5; let fine = terrainField(vec3f(p * 4.3 + vec2f(1.7, 9.1), region.w * 40.0 + 5.0)) - 0.5;
  s.floor = smoothstep(0.02, 0.30, 1.0 - far + 0.9 * uneven + 0.40 * fine); s.floor = mix(s.floor, 0.05, smoothstep(500.0, 2200.0, metres)); if (far > 1.4 || metres > 90.0) { return s; }
  let own = springHash(cell.x, cell.y, face * 8 + 2); var big = vec3f(0.0); let falls = down / max(length(down), 0.004) * smoothstep(0.0, 0.01, length(down));
  if (own.x < 0.62 * smoothstep(0.0, 0.45, 1.0 - length(c + 0.5 - origin - middle) / wide)) {
    let br = 0.030 + 0.125 * pow(own.y, 2.2); big = vec3f(0.5 + (own.zw * 2.0 - 1.0) * (0.49 - 2.3 * br), br); springPool(&s, (a - big.xy) * edge, br * edge, own.y * 91.0, fract(own.z * 17.0), falls, metres); s.vent = s.water * smoothstep(0.35, 0.97, s.depth);
  }
  let i = clamp(floor(a * ${SPLIT}.0), vec2f(0.0), vec2f(${SPLIT - 1}.0)); let id = cell * ${SPLIT} + vec2i(i); let small = springHash(id.x, id.y, face * 8 + 3); let mid = (i + 0.5) / ${SPLIT}.0;
  if (small.x < 0.36 * smoothstep(0.05, 0.5, 1.0 - length(c + mid - origin - middle) / wide) && (big.z == 0.0 || length(mid - big.xy) > 1.75 * big.z + 0.09)) {
    let sr = 0.028 + 0.12 * pow(small.y, 2.4); springPool(&s, (a * ${SPLIT}.0 - i - 0.5 - (small.zw * 2.0 - 1.0) * (0.49 - 2.3 * sr)) * (edge / ${SPLIT}.0), sr * edge / ${SPLIT}.0, small.y * 91.0, fract(small.z * 17.0), falls, metres);
  }
  return s;
}
`;

// What of it goes where in the shader of the ground (terrain-wgsl.js), at the marks of these names.
export const SPRINGS_AT = {
  // (water lies level: on a slope there are none, nor by a river or the sea)
  ground: /* wgsl */`{
      gSpringAlong = groundSpot.along; gSpringOver = groundSpot.over; gSpring = springAt(groundSpot.face, groundSpot.chart, groundSpot.rest, -vec2f(dot(ground.slope, groundSpot.along), dot(ground.slope, groundSpot.over)), pixelMetres);
      let lie = length(ground.slope); let dry = smoothstep(9.0, 16.0, hgt - U.uT0) * smoothstep(40.0, 110.0, ground.river); let level = (1.0 - smoothstep(0.05, 0.13, lie)) * dry * (1.0 - smoothstep(0.1, 0.5, cover.rock));
      gSpring.floor *= level; gSpring.cover *= level; gSpring.water *= level; gSpring.wet *= level; gSpring.lean *= level; let laid = 0.88 * gSpring.floor;
      let stain = terrainField(vLocalPos * 0.0043 + 2.0); let crusted = mix(U.uLand[SALT], vec3f(0.49, 0.455, 0.41), 0.6) * mix(vec3f(0.80, 0.70, 0.56), vec3f(1.04), smoothstep(0.30, 0.66, stain)) * (0.84 + 0.32 * terrainField(vLocalPos.yzx * 0.027 + 5.0));
      cover.colour = mix(mix(cover.colour, crusted, laid), gSpring.colour, gSpring.cover); cover.earth = cover.colour; cover.rubble = mix(cover.rubble, cover.colour, laid);
      cover.crust = max(cover.crust * (1.0 - laid), laid * (1.0 - gSpring.cover)); cover.fine = mix(cover.fine, 1.0, laid); cover.scree *= 1.0 - laid; cover.rock *= 1.0 - laid; cover.bar *= 1.0 - laid;
      // (what the steam of a vent has bleached, yellow where it comes out: fumes.js. It eats into the ground
      // in patches and lets that show through: laid on in one piece it is a plate that leans on the hill)
      let vent = gSpring.vent * dry * smoothstep(0.08, 0.15, lie) * (1.0 - smoothstep(0.65, 0.95, lie));
      if (vent > 0.0) {
        let patch_ = 1.9 * (terrainField(vLocalPos * 0.085 + 7.0) - 0.5) + 1.1 * (terrainField(vLocalPos * 0.37 + 3.0) - 0.5);
        let eaten = 0.62 * smoothstep(0.0, 0.45, vent) * smoothstep(0.35, 1.25, vent + patch_); let sulphur = 0.60 * smoothstep(0.75, 1.35, vent + 0.8 * patch_);
        cover.colour = mix(cover.colour, mix(mix(cover.colour, crusted, 0.75), vec3f(0.380, 0.290, 0.095), sulphur), eaten); cover.earth = cover.colour; cover.rubble = mix(cover.rubble, cover.colour, eaten);
      }
      // (salt and sinter are the colour near by that they are from afar)
      gHoar = cover.colour;
    }`,
  near: /* wgsl */`if (gSpring.cover > 0.003) { for (var i = 0; i < NEAR_LAYERS; i++) { lw[i] *= 1.0 - gSpring.cover; } lw[NEAR_WET_SAND] += ground * gSpring.cover; }`,
  // (a lid of cloud is mirrored through as much coloured air as it is seen through)
  veil: /* wgsl */`sky = mix(clear, sky, exp(-0.30 * U.air_uDensityScale / (rise + 0.05) * (U.air_uBetaRayleigh * U.air_uRayleighScaleHeight + U.air_uBetaMieExtinction * U.air_uMieScaleHeight)));`,
  // still water, but for the shiver of what wells up; and round it all is wet
  // (stone laid out many times its size, against repeats, reads as strokes of a brush where nothing grows on it)
  wide: /* wgsl */`
            far = vec4f(mix(U.uNearMean[i], far.rgb, 0.30), mix(0.5, far.a, 0.6));`,
  water: /* wgsl */`if (gSpring.wet > 0.003) {
    let up = normalize(vLocalPos); let water = gSpring.water; let close = 1.0 - smoothstep(0.05, 0.5, size); let damp = gSpring.wet * (1.0 - water);
    let lean = gSpringAlong * gSpring.lean.x + gSpringOver * gSpring.lean.y; normal = normalize(normal - lean * U.uTerrainViewToLocal);
    diffuseColor = vec4f(diffuseColor.rgb * (1.0 - 0.30 * damp), diffuseColor.a); roughnessFactor = mix(roughnessFactor, mix(0.55, 0.26, close), 0.85 * damp);
    if (water > 0.003) {
      let time = U.uGroundPage.z; let a = terrainFieldGradient(vec3f(plot.xy * 0.9, time * 0.55)).xy; let turn_ = mat2x2f(0.80, 0.60, -0.60, 0.80); let b = turn_ * terrainFieldGradient(vec3f((plot.xy * turn_) * 3.7 + 9.0, time * 1.3)).xy;
      let shiver = (a * 0.010 + b * 0.007 * (1.0 - smoothstep(0.03, 0.12, size))) * close; diffuseColor = vec4f(mix(diffuseColor.rgb, gSpring.colour, water), diffuseColor.a);
      normal = normalize(mix(normal, normalize((up + U.uScanFrame * vec3f(shiver, 0.0)) * U.uTerrainViewToLocal), smoothstep(0.0, 0.6, water)));
      gChop = 0.0012; gDepth = max(gDepth, 3.0); gStream = max(gStream, water); gParted = max(gParted, water); roughnessFactor = mix(roughnessFactor, sqrt(0.008 + 1.3 * gChop), water);
    }
  }`,
};
