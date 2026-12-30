// The cloud tops of a giant, for the far disk and for the volume that takes over from it.
// Colour comes out of the weather worked out in giant-atlas.js; until that is done, and
// where a material has none, out of the same bands without it.
export const atlasLayout = [['uVeil', 'vec4f'], ['uEmber', 'vec4f'], ['uKnown', 'f32'], ['uContrast', 'f32'], ['uSprays', 'f32'], ['uDrawn', 'f32']];

export const atlasTextures = (first) => [
  { binding: first, uniform: 'uMap', kind: 'cube', sampler: { binding: first + 1 } },
  { binding: first + 2, uniform: 'uGale', kind: 'cube' },
  { binding: first + 3, uniform: 'uBands', kind: '2d', sampler: { binding: first + 4 } },
  { binding: first + 5, uniform: 'uPalette', kind: '2d' },
];

export const atlasWGSL = (first) => /* wgsl */`
@group(2) @binding(${first}) var uMap: texture_cube<f32>;
@group(2) @binding(${first + 1}) var uMapSampler: sampler;
@group(2) @binding(${first + 2}) var uGale: texture_cube<f32>;
@group(2) @binding(${first + 3}) var uBands: texture_2d<f32>;
@group(2) @binding(${first + 4}) var uBandsSampler: sampler;
@group(2) @binding(${first + 5}) var uPalette: texture_2d<f32>;
// Of this latitude: wind (radii a unit of time, along +longitude), zone or belt, tone, unrest
fn bandAt(y: f32) -> vec4f {
  return textureSampleLevel(uBands, uBandsSampler, vec2f(asin(clamp(y, -1.0, 1.0)) / 3.14159265 + 0.5, 0.25), 0.0);
}
fn bandHue(y: f32) -> f32 {
  return textureSampleLevel(uBands, uBandsSampler, vec2f(asin(clamp(y, -1.0, 1.0)) / 3.14159265 + 0.5, 0.75), 0.0).x;
}
fn dyed(tone: f32, hue: f32) -> vec3f {
  return textureSampleLevel(uPalette, uBandsSampler, vec2f((clamp(tone, 0.0, 1.0) * 31.0 + 0.5) / 32.0, (clamp(hue, 0.0, 1.0) * 3.0 + 0.5) / 4.0), 0.0).rgb;
}
`;

export const deckWGSL = /* wgsl */`
struct Deck { color: vec3f, height: f32, density: f32, }
struct Cloud { dye: vec4f, wind: vec3f, turning: f32, }

// Without the weather: the bands and the great spots, ruffled where the winds are unquiet.
fn sketch(d: vec3f, pixel: f32) -> Cloud {
  let key = vec3f(U.uSeed * 4.7, U.uProfile.y * 2.3, U.uSeed); let own = bandAt(d.y);
  let stir = 0.012 + 0.030 * own.w;
  let a = weatherNoise(d * vec3f(5.0, 11.0, 5.0) + key).xyz;
  let b = weatherNoise((d + a * 0.05) * vec3f(15.0, 34.0, 15.0) + key.yzx).xyz;
  let e = weatherNoise((d + b * 0.02) * vec3f(47.0, 121.0, 47.0) + key.zxy).xyz;
  let y = d.y + stir * (a.x * 0.9 + b.x * 0.62 + e.x * 0.2);
  let band = bandAt(y);
  var c = vec4f(band.z + 0.10 * a.y + 0.09 * b.y * (0.4 + own.w), 0.5 + 0.45 * b.z + 0.5 * e.y, clamp(bandHue(y) + 0.2 * a.z, 0.0, 0.7), 0.0);
  for (var i = 0u; i < 6u; i++) {
    let s = U.uCatalog[i * 2u]; let shape = U.uCatalog[i * 2u + 1u]; if (dot(d, s.xyz) < 0.8) { continue; }
    let e_ = normalize(vec3f(-s.z, 0.0, s.x)); let r = length(vec2f(dot(d, e_), dot(d, cross(e_, s.xyz)) / shape.x)) / s.w + 0.12 * b.x;
    let look = U.uLooks[i]; let ring = 0.5 + 0.5 * sin(r * 21.0);
    c = mix(c, vec4f(look.x + 0.1 * (ring - 0.5), look.w, look.y, look.z * ring), smoothstep(1.0, 0.7, r) * shape.w);
  }
  return Cloud(c, vec3f(-d.z, 0.0, d.x) * own.x, 0.0);
}
fn grain() -> f32 { return 0.576 * f32(textureDimensions(uMap).x); }      // texels of the map to a radian
fn cloudAt(d: vec3f, pixel: f32) -> Cloud {
  if (U.uKnown <= 0.0) { return sketch(d, pixel); }
  let gale = textureSampleLevel(uGale, uMapSampler, d, 0.0);
  let c = Cloud(textureSampleLevel(uMap, uMapSampler, d, max(0.0, log2(max(pixel, 0.000001) * grain()))), gale.xyz, gale.w);
  if (U.uKnown >= 1.0) { return c; }
  let s = sketch(d, pixel);
  return Cloud(mix(s.dye, c.dye, U.uKnown), mix(s.wind, c.wind, U.uKnown), c.turning * U.uKnown);
}
// Threads finer than the map: small noise gathered along the streamline through this place,
// so it lies in combed strands that bend, part and roll up with the wind. The gathering
// window slides downwind with time, and the strands with it. x, y: two of them; z: loose grain
fn threads(d: vec3f, cloud: Cloud, pixel: f32, stir: f32) -> vec4f {
  let octave = clamp(log2(0.34 / max(pixel, 0.00002) / 150.0), 0.0, 5.0); let level = floor(octave); let f = 150.0 * exp2(level);
  let key = vec3f(U.uSeed, U.uProfile.y, U.uProfile.x); let gap = 0.5 / f; let beat = 6.283185307 * fract(U.uPhase * 20.0 / 6.283185307);
  var sum = vec3f(0.0); var weight = 0.0;
  for (var side = -1.0; side < 2.0; side += 2.0) {
    var p = d; var wind = cloud.wind; var ruffle = vec3f(0.0);
    for (var i = 0; i < 9; i++) {
      let at = side * f32(i);
      let w = (0.62 + 0.38 * cos(at * 0.37 - beat)) * (1.0 - abs(at) / 9.5) * select(1.0, 0.5, i == 0);
      let a = weatherNoise(p * f + key); let b = weatherNoise(p.zxy * (2.0 * f) + key.yzx);
      sum += w * vec3f(mix(a.x, b.x, octave - level), mix(a.y, b.y, octave - level), 0.0); weight += w;
      if (i % 2 == 0) { ruffle = (weatherNoise(p * 83.0 + key.zxy).xyz + 0.5 * weatherNoise(p.yzx * 211.0 + key).xyz) * (0.10 + 0.55 * stir) * (0.12 + length(wind)); }
      let v = wind + cross(p, ruffle);
      p = normalize(p + normalize(v + vec3f(0.00001)) * (gap * side));
      if (U.uKnown > 0.0 && i % 3 == 2) { wind = textureSampleLevel(uGale, uMapSampler, p, 0.0).xyz; }
    }
  }
  sum /= weight; let loose = weatherNoise(d * f * 1.7 + key.zxy + sum * 3.0);
  return vec4f(2.0 * sum.xy, loose.z, 1.0 / (150.0 * exp2(octave)));
}
fn weatherDeck(d: vec3f, pixel: f32) -> Deck {
  let cloud = cloudAt(d, pixel); var c = cloud.dye; let own = bandAt(d.y);
  let stir = clamp(0.35 * own.w + 1.1 * abs(cloud.turning), 0.0, 1.0);
  let near = 1.0 - smoothstep(0.0022, 0.0075, pixel); var fine = vec4f(0.0);
  if (near > 0.0) {
    fine = threads(d, cloud, pixel, stir) * vec4f(vec3f(near), 1.0);
    // The strands draw every edge of the map out along the wind, finer than its own grain
    if (U.uKnown > 0.0) {
      let across = cross(d, normalize(cloud.wind + vec3f(0.00001)));
      let at = normalize(d + across * (min(0.0062, 1.5 * fine.w) * (0.35 + 0.65 * stir) * (fine.x + 0.35 * fine.y)));
      c = mix(c, textureSampleLevel(uMap, uMapSampler, at, max(0.0, log2(max(pixel, 0.000001) * grain()))), U.uKnown);
    }
  }
  // Close to, the strands loosen into the grain of single clouds
  let close = smoothstep(0.0009, 0.0002, pixel); let live = (0.45 + 0.55 * stir) * (1.0 - 0.5 * close);
  let tone = c.x + (0.11 * fine.x + (0.04 + 0.05 * close) * fine.z) * live * (0.35 + 0.65 * U.uContrast);
  let relief = c.y + 0.34 * fine.x * live + 0.16 * fine.y * (1.0 - 0.5 * close) + 0.22 * close * fine.z;
  // Which way the tops lean, and what stands between them and the sun
  let mu = dot(d, U.uSunA); let toward = normalize(U.uSunA - d * mu + vec3f(0.00001)); let low = sqrt(max(0.0, 1.0 - mu * mu));
  let reach = max(0.0016, 1.3 * pixel); var lit = 0.0;
  if (U.uKnown > 0.0) {
    let lod = max(0.0, log2(reach * grain())); let e = textureSampleLevel(uMap, uMapSampler, normalize(d + toward * reach), lod); let g = textureSampleLevel(uMap, uMapSampler, normalize(d + toward * reach * 3.6), lod + 0.6);
    let top = c.y + 0.22 * c.w + 0.35 * c.x;
    lit = 1.15 * (top - e.y - 0.22 * e.w - 0.35 * e.x) - 0.8 * max(0.0, g.y + 0.22 * g.w + 0.35 * g.x - top - 0.03);
  }
  let shade = clamp(1.0 + lit * (0.35 + 0.9 * low), 0.45, 1.6);
  var color = dyed(tone, c.z + 0.10 * fine.y);
  let young = smoothstep(0.06, 0.80, c.w * (1.0 + 1.1 * fine.x + 0.6 * fine.y + 0.5 * fine.z));
  color = mix(color, mix(dyed(1.0, c.z), vec3f(0.95, 0.95, 0.93), 0.6), 0.85 * young);
  color *= (0.80 + 0.38 * relief) * shade;
  // Haze above it all: it mutes, and thickens toward the poles
  let polar = smoothstep(0.75, 0.99, abs(d.y));
  color = mix(color, U.uVeil.rgb * (0.62 + 0.38 * tone), U.uVeil.w * (0.75 + 0.25 * polar));
  return Deck(color, 0.0012 * (relief - 0.5) + 0.002 * young, 0.8 + 0.4 * relief);
}
`;
