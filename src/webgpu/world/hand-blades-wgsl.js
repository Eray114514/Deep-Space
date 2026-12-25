// The skin and the light of a blade of grass within arm's reach
// (vegetation/procgen/hand-blades.js), for materials/scatter-wgsl.js. Everything is
// worked out from where on its leaf a pixel lies: u, -1 to 1 across it, and t, 0 at the
// foot to 1 at the tip. Each part fades to its own mean before it is finer than a
// pixel, and with the morph the whole of it into the light of the near mesh.
export const HAND_ATTRIBUTES = [['bladeSide', 'vec4f']];

export const HAND_VARYINGS_WGSL = /* wgsl */`
  @location(10) vFace: vec4f,   // the way the leaf's upper face looks, and how much of all this shows
  @location(11) vSide: vec4f,   // the way across it, and the leaf's own number
  @location(12) vLeaf: vec4f,   // its colour, and how much of the light gets there
  @location(13) vAt: vec4f,     // metres from the foot of its patch, and half the width of a broad leaf`;

export const HAND_VERTEX_WGSL = /* wgsl */`
// (what lies on the floor keeps to its own rule, and to the size it has close by)
fn handPosition(p: vec3f, endpoint: vec4f, code: f32, morph: f32, up: vec4f) -> vec3f {
  if (code >= 102400.0) {
    let q = mix(p, endpoint.xyz, morph);
    if (endpoint.w == 0.0) { return q; }
    // a broad leaf: in w what its plant goes by and where that shuts (hand-weeds.js), a byte each
    let kept = floor(endpoint.w / 65536.0); let x = floor((endpoint.w - kept * 65536.0) / 256.0); let z = endpoint.w - kept * 65536.0 - x * 256.0; let rosette = kept > 249.0;
    // (one patch has its flower three times over, of which each of its plants shows one)
    if (rosette && kept < 254.0 && floor(3.0 * fract(length(up.xyz) * 47.3)) != kept - 250.0) { return vec3f(x / 199.0 - 0.64, 0.0, z / 199.0 - 0.64); }
    return meadowPosition(q, vec4f(x / 199.0 - 0.64, select(0.012, 0.005, rosette), z / 199.0 - 0.64, select((kept - 1.0) / 100.0 - 1.0, 2.0, rosette)), 0.0, up);
  }
  return meadowPosition(p, endpoint, 0.0, up);
}
fn handLeaf(made: VOut, position: vec3f, face: vec3f, side: vec4f, tone: vec4f, code: f32, placed: mat4x4f, tint: vec3f) -> VOut {
  var out = made;
  let m = mat3x3f(placed[0].xyz, placed[1].xyz, placed[2].xyz);
  let lean = plantWind(placed, vec2f(placed[2].w, placed[3].w)) * U.uSway * U.uWind.z * (1.41 * smoothstep(0.0, 0.37, position.y));
  let turned = vec3f(face.x, face.y - dot(lean, face.xz), face.z);
  out.vFace = vec4f(normalize(object.normalMatrix * (mat3x3f(cross(m[1], m[2]), cross(m[2], m[0]), cross(m[0], m[1])) * turned)), select(0.0, 1.0 - placed[0].w, code >= 102400.0) * select(1.0, -1.0, code >= 204800.0));   // (less than nothing: a plume, which has a light of its own)
  out.vSide = vec4f(normalize(object.normalMatrix * (m * vec3f(side.x + lean.x * side.y, side.y, side.z + lean.y * side.y))), side.w);
  out.vLeaf = vec4f(tone.rgb * tint, tone.a);
  // A leaf goes round the eye that is in among them, a foot or more off it, as it would round a head:
  // the whole width of it by as much, or one alone would fill the view.
  if (frame.isOrthographic < 0.5 && code >= 102400.0 && code < 204800.0) {
    let here = -out.vViewPosition; let middle = here - object.normalMatrix * (m * side.xyz) * out.vMapUv.x; let far = length(middle);
    if (far < 0.45) { let there = here + middle * ((0.28 + 0.38 * far) / max(far, 0.01) - 1.0); out.vViewPosition = -there; out.vFogDepth = -there.z; out.position = frame.projectionMatrix * vec4f(there, 1.0); }
  }
  // (across a broad leaf goes in metres, and is shared out in the fragment: of its share alone each triangle would
  // make its own, and bend the veins at every row)
  out.vAt = vec4f(m * position, 1.0); if (side.w >= 2.0) { out.vAt.w = length(side.xyz); out.vMapUv.x *= out.vAt.w; }
  return out;
}
`;

export const HAND_SHADE_WGSL = /* wgsl */`
const BOUNCE = 0.40;   // and how much from its lit neighbours, over their colour
const VEIL = 1.15;   // how much of the sun comes through a leaf's neighbours to one who looks into it
fn handLot(a: f32, b: f32) -> f32 { return fract(sin(a * 12.9898 + b * 78.233) * 43758.5453); }
fn handNoise(p: vec2f) -> f32 {
  let i = floor(p); let f = p - i; let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(handLot(i.x, i.y), handLot(i.x + 1.0, i.y), w.x), mix(handLot(i.x, i.y + 1.0), handLot(i.x + 1.0, i.y + 1.0), w.x), w.y);
}
// What is left of the sun among the blades. Where it gets through it lies on a leaf for a
// few centimetres, less of it and shorter the deeper it is, with a thin blade's shadow
// across it here and there. at: a place, metres; open: the share of such places that is
// lit; wide: metres in a pixel.
fn handShade(at: vec3f, sun: vec3f, up: vec3f, open: f32, wide: f32) -> f32 {
  let side = normalize(cross(up, sun) + vec3f(0.0001, 0.0, 0.0)); let p = vec2f(dot(at, side), dot(at, cross(sun, side)));
  // (that of one blade is half dark: the sun is wider than it from a hand off)
  let thin = 0.42 * (1.0 - open); let deep = 0.52; let shut = clamp(1.0 - open / (1.0 - deep * thin), 0.002, 0.998);
  // (the level that share of the noise lies under)
  let level = 0.5 + 0.205 * (pow(shut, 0.135) - pow(1.0 - shut, 0.135)) / 0.1975; let soft = 0.15 + 6.0 * wide;
  let broad = smoothstep(level - soft, level + soft, handNoise(vec2f(p.x + 0.35 * p.y, p.y) * vec2f(31.0, 11.0)));
  if (wide > 0.0024 || broad <= 0.0) { return broad * (1.0 - deep * thin); }   // (a blade's shadow is narrower than a pixel)
  let x = (p.x - 0.42 * p.y) / 0.019; let bent = x + 0.34 * sin(x * 0.71) + 0.24 * sin(x * 1.93 + 2.0); let i = floor(bent);
  let r = handLot(i, floor(p.y / 0.13 + 7.0 * handLot(i, 3.0))); let edge = (0.0016 + wide) / 0.019;
  let bar = saturate((abs(bent - i - 0.3 - 0.4 * r) - thin * r) / edge + 0.5);
  return broad * mix(1.0, bar, deep * smoothstep(0.0, 0.05, thin));
}
// One branch of a plume: a thread, and to both sides of it by turns a spikelet every six millimetres, a
// grain of straw five long that points forward, out of a fan of hairs half as long again.
// x: across its strip, -1 to 1; t: along it; pixel: how much of both one spans.
// Returned is how much of the place is covered, and how much of that is hair and thread.
// A lot for every tenth of a millimetre of a strip, and so another one for each frame's own place in a
// pixel: what covers half of a pixel is half there once some frames have been laid together.
fn silkLot(x: f32, t: f32, lot: f32) -> f32 { return handLot(floor(x * 74.0) + 0.5 + 200.0 * lot, floor(t * 2050.0) * 0.731); }
fn silkSpikes(x: f32, t: f32, lot: f32, pixel: vec2f) -> vec3f {
  let many = 31.0; let step_ = 6.6; let wide = 7.4; let out = abs(x) * wide; let left = f32(x > 0.0);
  let at = t * many + 0.5 * left + 5.0 * lot; let near = max(pixel.x * wide, pixel.y * many * step_);   // millimetres to a pixel
  var cover = 0.0; var hair = 0.0;
  for (var k = 0; k < 3; k++) {
    let cell = floor(at) - f32(k); let own = handLot(cell + 61.0 * lot, left + 3.0); let y = (at - cell) * step_;
    let lean = 0.22 + 0.66 * own; let way = vec2f(sin(lean), cos(lean)); let p = vec2f(out - 0.45, y - 0.2 - 3.6 * fract(own * 7.0));
    // (no two as large, and here and there one has fallen)
    let grown = 0.74 + 0.44 * fract(own * 23.0); let stays = f32(fract(own * 41.0) > 0.12);
    // the grain
    let along = dot(p, way); let across = p.x * way.y - p.y * way.x; let s = clamp(along / (5.2 * grown), 0.0, 1.0); let body = 0.72 * sqrt(max(0.0, sin(3.1416 * (0.06 + 0.90 * s)))) * f32(along > -0.3 && along < 5.2 * grown) * stays;
    cover = max(cover, saturate((body - abs(across)) / max(near, 0.12) + 0.5) * f32(body > 0.0) * min(1.0, 1.44 / max(near, 0.1)));
    // its hairs, from its foot, that stand out all round it
    let r = length(p); let a = atan2(p.x, max(p.y, 0.001)); let fan = (a - 0.05) * 7.5 + 9.0 * own; let one = floor(fan);
    let long = (4.6 + 5.6 * handLot(one, cell + 17.0 * lot)) * (0.5 + 0.5 * grown) * (1.0 - 0.32 * abs(a - 0.65));
    // (in wisps, that part toward their ends)
    let gap = r / 7.5; let thick = 0.30 * (1.0 - 0.55 * r / long); let line = saturate((thick - abs(fract(fan) - 0.5) * gap) / max(near, 0.08) + 0.5) * min(1.0, 2.0 * thick / max(near, 0.10));
    let mean = min(1.0, 2.0 * thick / max(gap, 0.05)) * 0.50; let there = stays * f32(p.y > 0.0) * smoothstep(-0.02, 0.10, a) * (1.0 - smoothstep(1.05, 1.35, a)) * (1.0 - smoothstep(0.72 * long, long, r));
    hair = max(hair, there * mix(line, mean, smoothstep(0.7, 1.8, near)));
  }
  let thread = saturate((0.34 - out) / max(near, 0.1) + 0.5) * min(1.0, 0.68 / max(near, 0.1));
  return vec3f(max(max(cover, thread), hair), hair * (1.0 - max(cover, thread)), thread);
}
struct HandSkin {
  colour: vec3f,    // what comes back off it
  through: vec3f,   // and what comes through
  ripple: f32,      // how its veins turn the light across it
  along: f32,       // and along it
  dead: f32,
  foot: f32,        // how much of it is the dry sheath at the ground
}
// base: the leaf's colour; pixel: how much of u and of t one spans
fn handSkin(base: vec3f, u: f32, t: f32, number: f32, pixel: vec2f) -> HandSkin {
  // (silver grass, whose numbers begin at 1, has a white rib and pale edges, sharp with silica)
  let silver = f32(number >= 1.0); let lot = fract(number);
  let a = fract(lot * 7.13); let b = fract(lot * 13.71); let c = fract(lot * 29.33); let d = fract(lot * 53.9);
  let light = dot(base, vec3f(0.25, 0.68, 0.07)); let x = abs(u);
  // (a sward between green and straw is of one olive, and must not fall apart into the two)
  let greener = base.g / max(base.r, 1e-4); let warm = 1.0 - select(smoothstep(0.76, 1.16, greener), smoothstep(0.92, 1.06, greener), silver > 0.5); let vivid = max(silver, smoothstep(0.98, 1.30, greener));
  let dun = warm * (1.0 - silver) * smoothstep(0.76, 0.90, greener);
  var colour = base * mix(mix(vec3f(0.75, 0.96, 0.98), vec3f(1.13, 1.08, 0.77), a), vec3f(1.04, 0.97, 1.05), 0.8 * warm);
  // (last year's leaves are straw, whatever the ground makes of their colour)
  // and what is bluer than it is green is a flower (the heather's), which keeps its colour
  let flower = smoothstep(0.95, 1.25, base.b / max(base.g, 1e-4));
  let old = warm * (1.0 - flower); colour = mix(colour, light * vec3f(1.38, 1.02, 0.52) * (0.8 + 0.4 * a), 0.6 * old * (1.0 - dun));
  // the tip dries first, further down one leaf than another, and the edges before the middle
  let far_ = 0.015 + 0.40 * b * b * b * b * b * b; let edge = t + 0.09 * (x - 0.5) + 0.03 * sin(u * 5.0 + 40.0 * lot);
  let dry = smoothstep(1.0 - far_ - 0.09, 1.0 - 0.5 * far_, edge) * (1.0 - flower); let straw = light * mix(vec3f(1.70, 1.22, 0.58), vec3f(1.48, 1.29, 0.70), dun);
  // a leaf that is going turns yellow from its tip down
  let going = smoothstep(0.80, 0.97, c) * smoothstep(0.10, 0.75, t) * (1.0 - flower);
  colour = mix(colour, light * mix(vec3f(1.75, 1.32, 0.34), vec3f(1.52, 1.36, 0.58), dun), 0.75 * going); colour = mix(colour, straw, dry);
  // pale and closed at the sheath
  colour = mix(colour, light * vec3f(1.30, 1.22, 0.80), 0.55 * (1.0 - smoothstep(0.02, 0.20, t)));
  let dead = max(dry, old);
  // rust and bites, on some leaves
  if (d > 0.72 && pixel.y < 0.02) {
  let cell = vec2f(floor(t * 46.0 + 9.0 * d), floor(1.5 * u + 5.0 * d)); let spot = handLot(cell.x + 61.0 * d, cell.y);
  let off = length(vec2f((fract(t * 46.0 + 9.0 * d) - 0.5) * 1.3, fract(1.5 * u + 5.0 * d) - 0.5)); let mark = step(0.72, d) * step(0.86, spot) * (1.0 - smoothstep(0.18, 0.42, off)) * (1.0 - smoothstep(0.004, 0.02, pixel.y));
  colour = mix(colour, light * vec3f(1.05, 0.52, 0.22), 0.8 * mark);
  }
  let fine = 1.0 - smoothstep(0.05, 0.19, pixel.x); let veins = cos(6.28318 * (4.5 * x + 0.30 * sin(5.0 * u + 20.0 * lot))) * (0.75 + 0.45 * sin(u * 13.0 + 50.0 * lot)); let rib = exp(-(u * u) / (0.0060 + 0.5 * pixel.x * pixel.x)) * (1.0 - smoothstep(0.25, 0.9, pixel.x));
  let streak = 0.10 * sin(u * 23.0 + 90.0 * lot) * fine;
  let pale = silver * (1.0 - smoothstep(0.075, 0.11 + pixel.x, x)) * (1.0 - smoothstep(0.35, 1.1, pixel.x)) * (1.0 - 0.75 * t);
  let rim = silver * smoothstep(0.86 - pixel.x, 0.96, x) * fine * 0.45;
  var skin: HandSkin;
  skin.colour = colour * (1.0 + 0.13 * veins * fine + streak) + light * vec3f(0.62, 0.66, 0.30) * rib * (1.0 - 0.7 * t);
  skin.colour = mix(skin.colour, light * vec3f(2.35, 2.45, 1.75), 0.80 * pale) + light * vec3f(0.55, 0.60, 0.34) * rim;
  skin.through = colour * mix(mix(mix(vec3f(1.02, 0.98, 0.72), vec3f(1.33, 1.36, 0.56), vivid), mix(vec3f(0.86, 0.72, 0.44), vec3f(1.06, 0.98, 0.88), warm), dead), vec3f(1.20, 1.0, 1.05), flower) * (1.0 - 0.26 * veins * fine) * (1.0 - 0.55 * rib) * (1.0 - 0.5 * pale);
  // (the dark feet and what lies between them, made up for by the green)
  let even = mix(mix(vec3f(1.01, 1.10, 1.00), vec3f(1.02, 1.015, 1.12), warm), vec3f(1.0), max(silver, flower)); skin.colour *= even * mix(vec3f(1.0), vec3f(0.945, 0.985, 0.870), silver); skin.through *= even * mix(vec3f(1.0), vec3f(0.75, 0.82, 0.76), silver);
  // (no light comes through where they stand close, or up from the soil)
  let foot = smoothstep(-0.03, 0.15, t); let buried = (1.0 - smoothstep(0.02, 0.06 + 0.13 * c, t + 0.022 * sin(u * 4.0 + 50.0 * lot))) * (1.0 - flower);
  skin.colour = mix(skin.colour, max(light, 0.085) * vec3f(1.95, 1.50, 0.92), 0.85 * buried); skin.colour *= mix(0.72, 1.0, foot); skin.through *= mix(0.18, 1.0, foot) * (1.0 - buried); skin.foot = buried;
  skin.ripple = sin(x * 6.28318 * 4.5) * sign(u) * fine;
  skin.along = 0.0;
  skin.dead = dead;
  return skin;
}
// a line half_ wide to either side, in whatever x is measured in, that goes grey once it is finer than a pixel
fn handLine(x: f32, half_: f32, near: f32) -> f32 { return saturate((half_ - abs(x)) / max(near, 0.6 * half_) + 0.5) * min(1.0, 2.0 * half_ / max(near, 0.0001)); }
// The broad leaves and the flowers (hand-weeds.js): number is 2 more than which it is, and its lot.
fn weedSkin(tone: vec3f, u: f32, t: f32, number: f32, pixel: vec2f) -> HandSkin {
  // (a leaf as broad shows its colour, where a thin one is as dusty as the grass is)
  let least = min(tone.r, min(tone.g, tone.b)); let most = max(tone.r, max(tone.g, tone.b)); let bright = max(dot(tone, vec3f(0.25, 0.68, 0.07)), 0.0001);
  let base = select(tone, bright * pow(max(tone, vec3f(0.0001)) / bright, vec3f(1.0 + 0.62 * smoothstep(0.20, 0.42, least / max(most, 0.0001)))), number < 6.0);
  // (and among dry grass they are going too)
  let arid = smoothstep(0.62, 0.76, tone.r / max(tone.g, 0.0001)) * (1.0 - smoothstep(0.95, 1.1, tone.r / max(tone.g, 0.0001)));
  let kind = floor(number) - 2.0; let lot = round(fract(number) * 4096.0) / 4096.0; let a = fract(lot * 7.13); let b = fract(lot * 13.71); let c = fract(lot * 29.33); let d = fract(lot * 53.9);
  let light = dot(base, vec3f(0.25, 0.68, 0.07)); let x = abs(u); var skin: HandSkin;
  if (kind > 6.5) {
    // a stalk
    skin.colour = mix(base * mix(vec3f(1.15, 0.82, 0.72), vec3f(1.05, 1.02, 0.86), t), light * vec3f(1.10, 0.82, 0.44) * (0.55 + 0.7 * b), step(1.2 * base.g, base.r)); skin.through = skin.colour * vec3f(0.7, 0.75, 0.3); skin.ripple = 1.6 * u; return skin;
  }
  if (kind > 5.5) {
    // the heart of a flower: rings of florets, the inner ones shut and green
    let ring = t * 6.0; let row = floor(ring); let many = max(1.0, row * 6.0); let turn = (0.5 * u + 0.5) * many + 0.5 * row; let p = vec2f((fract(turn) - 0.5) * 1.0, fract(ring) - 0.5);
    let bud = 1.0 - smoothstep(0.18, 0.50, length(p)); let fine = 1.0 - smoothstep(0.12, 0.40, max(pixel.y * 6.0, pixel.x * many * 0.5));
    skin.colour = base * mix(vec3f(0.80, 0.98, 1.4), vec3f(1.08, 1.0, 0.8), smoothstep(0.15, 0.6, t)) * (1.0 + (1.1 * bud - 0.55) * fine); skin.through = skin.colour * 0.25; skin.ripple = -2.5 * p.x * fine; skin.along = -2.5 * p.y * fine; return skin;
  }
  if (kind > 4.5) {
    // a petal: two or three furrows down it, thin at its edge, green where it is held
    let fine = 1.0 - smoothstep(0.10, 0.40, pixel.x); let furrow = cos(u * 9.42 + 0.6 * sin(9.0 * lot));
    // (a white one is white, whatever the colour of its meadow leaves of it)
    let white = smoothstep(0.20, 0.34, base.b / max(base.g, 0.0001)) * (1.0 - smoothstep(0.12, 0.30, abs(base.r / max(base.g, 0.0001) - 1.0)));
    skin.colour = mix(base, light * vec3f(0.99, 0.985, 0.94), white) * mix(vec3f(0.74, 0.86, 0.52), vec3f(1.0), smoothstep(0.02, 0.26, t)) * (0.93 + 0.07 * furrow * fine) * (0.90 + 0.14 * a) * mix(vec3f(1.0), vec3f(1.0, 0.86, 0.90), smoothstep(0.82, 1.0, t) * smoothstep(0.6, 0.95, b));
    skin.through = skin.colour * vec3f(0.92, 0.90, 0.80); skin.ripple = 0.9 * sin(u * 9.42) * fine; return skin;
  }
  let cloud = handNoise(vec2f(u * 1.6 + 19.0 * lot, t * 5.0 + 31.0 * lot)) - 0.5; let mottle = (handNoise(vec2f(u * 6.0 + 7.0 * lot, t * 19.0 + 11.0 * lot)) - 0.5) * (1.0 - smoothstep(0.02, 0.07, pixel.y));
  let litter = kind > 3.5; var colour = base * mix(vec3f(0.84, 1.00, 0.86), vec3f(1.12, 1.06, 0.70), a) * mix(vec3f(1.16), vec3f(1.08, 0.94, 0.96), arid) * (1.0 + 0.42 * cloud + 0.30 * mottle); var vein = 0.0; var pale = vec3f(1.55, 1.62, 0.74);
  let rib = handLine(x, mix(0.075, 0.022, t) * select(1.0, 1.5, kind == 1.0), pixel.x);
  if (kind < 0.5) {
    // plantain: strings from its stalk to its point
    let s = x / 0.34; vein = handLine((s - round(s)) * 0.34, 0.020, pixel.x) * step(s, 2.45); let fine = 1.0 - smoothstep(0.05, 0.17, pixel.x);
    skin.ripple = 1.5 * sin(6.2832 * s) * sign(u) * fine * step(0.10, x); colour *= 1.0 - 0.16 * (0.5 + 0.5 * cos(6.2832 * s)) * fine;
    // a net of finer ones between them
    vein += 0.30 * handLine(fract(t * 34.0 + 2.6 * s + 2.0 * cloud) - 0.5, 0.07, pixel.y * 34.0 + pixel.x * 7.0);
  } else {
    // a feather of them: how many to a side, and how steeply they climb
    var many = 7.0; var climb = 1.5;
    if (kind == 1.0) { many = 8.0; climb = 0.75; } else if (kind == 2.0) { many = 15.0; climb = 4.4; } else if (kind == 3.0) { many = 5.5; climb = 1.9; }
    let run = t * many - x * climb * (1.0 - 0.28 * x) + 0.5 * step(0.0, u) + 0.5 * lot + 0.25 * cloud; let near = pixel.y * many + pixel.x * climb; let fine = 1.0 - smoothstep(0.12, 0.42, near);
    vein = handLine(fract(run) - 0.5, 0.055 * (1.0 - 0.55 * x), near) * (1.0 - 0.6 * x); let swell = sin(6.2832 * (run - 0.5));
    skin.along = -1.3 * swell * fine; skin.ripple = 0.55 * swell * fine * sign(u); colour *= 1.0 - 0.10 * cos(6.2832 * (run - 0.5)) * fine;
    // and between two of them others, that branch
    let twig = run * 3.0 + x * 5.0; vein += 0.28 * handLine(fract(twig) - 0.5, 0.09, near * 3.0 + pixel.x * 5.0);
  }
  // the net between those, whose cells swell a little
  if (pixel.y < 0.012) {
    let net = handNoise(vec2f(u * 12.0 + t * 9.0 + 23.0 * lot, t * 61.0 - u * 5.0 + 57.0 * lot)); let seen = 1.0 - smoothstep(0.004, 0.012, pixel.y); let line = 1.0 - smoothstep(0.02, 0.11, abs(net - 0.5));
    vein += 0.30 * line * seen; colour *= 1.0 + (0.06 - 0.17 * line) * seen; skin.ripple += 1.1 * (net - 0.5) * seen;
  }
  // the pale arrow of white clover
  if (kind == 2.0) { let s = t + 0.40 * x; let arrow = smoothstep(0.42, 0.50, s) * (1.0 - smoothstep(0.55, 0.70, s)) * (1.0 - smoothstep(0.86, 1.0, x)); colour = colour * vec3f(0.92, 0.95, 0.98) + light * vec3f(0.62, 0.74, 0.60) * arrow * (0.25 + 0.75 * b); pale = vec3f(1.2, 1.25, 1.1); }
  var dead = 0.0;
  if (litter) {
    colour = light * mix(vec3f(1.12, 0.64, 0.27), vec3f(0.80, 0.62, 0.38), a) * (0.62 + 0.6 * b) * (1.0 + 1.0 * cloud + 0.7 * mottle); dead = 1.0; pale = vec3f(0.92, 0.68, 0.38);
    colour = mix(colour, light * vec3f(0.34, 0.22, 0.12), 0.7 * smoothstep(0.12, 0.34, cloud + 0.35 * (x - 0.4)));
  } else {
    // yellow from the edges and the tip in, and brown behind that: one leaf in three, some of it only
    let patchy = handNoise(vec2f(u * 2.6 + 43.0 * lot, t * 11.0 + 23.0 * lot)) - 0.5; let worn = x * 0.42 + 0.52 * t + 1.5 * cloud + 0.9 * patchy + 0.35 * mottle; let ill = smoothstep(0.66 - 0.40 * arid, 0.97 - 0.25 * arid, c);
    colour = mix(colour, light * vec3f(1.80, 1.34, 0.36), 0.85 * ill * smoothstep(0.50, 1.10, worn)); let brown = max(ill, 0.45 * step(0.35, c)) * smoothstep(1.00, 1.18, worn + 0.12 * x); colour = mix(colour, light * vec3f(1.15, 0.66, 0.32), 0.85 * brown); dead = brown;
    if (kind == 1.0) { colour = mix(colour, light * vec3f(1.30, 0.72, 0.62), 0.6 * (1.0 - smoothstep(0.0, 0.35, t)) * (1.0 - smoothstep(0.0, 0.30, x))); }
  }
  skin.colour = mix(colour, light * pale * select(1.0, 0.9, litter), saturate(0.75 * rib + 0.34 * vein));
  skin.through = colour * mix(vec3f(1.12, 1.16, 0.38), vec3f(0.90, 0.68, 0.40), dead) * (1.0 - 0.45 * rib) * (1.0 - 0.40 * vein);
  // what has been eaten out of it, brown round the edge
  if (d > 0.60 && pixel.y < 0.05) {
    let at = vec2f(u * 2.0 + 3.0 * b, t * 6.0 + 5.0 * a); let cell = floor(at); let h = handLot(cell.x + 31.0 * lot, cell.y + 17.0 * d); let off = at - cell - 0.5 - 0.22 * vec2f(sin(40.0 * h), cos(57.0 * h));
    let gone = length(off * vec2f(1.0, 0.9)) + 0.22 * mottle; let size = step(0.86, h) * (0.07 + 0.34 * fract(h * 23.0) * fract(h * 23.0)); let soft = 0.02 + pixel.x * 2.0;
    let hole = smoothstep(size + soft, size - soft, gone) * step(0.01, size); let rim = smoothstep(size + 0.12, size + 0.02, gone) * step(0.01, size) * (1.0 - hole);
    skin.colour = mix(mix(skin.colour, light * vec3f(1.15, 0.70, 0.34), 0.75 * rim), vec3f(0.24, 0.20, 0.11) * light, hole); skin.through = mix(skin.through, vec3f(0.0), hole);
  }
  skin.dead = dead;
  return skin;
}
`;

// In the fragment stage once the near mesh's light is known. It stands for
// \`reflectedLight\`; \`beside\` is what of it came from other lights than the first sun.
export const HAND_FRAGMENT_WGSL = /* wgsl */`
  if (in.vFace.w > 0.0) {
    let show = in.vFace.w; let eye = geometryViewDir; let first = lights.directionalLights[0]; let sunWay = first.direction;
    let upWay = lights.hemisphereLights[0].direction; let upright = inverseTransformDirection(upWay, frame.viewMatrix);
    let half_wide = max(in.vAt.w, 0.00005); let u = clamp(in.vMapUv.x / half_wide, -1.0, 1.0); let t = (in.vMapUv.y * 127.0 - 399.0) / 200.0; let lot = in.vSide.w; let pixel = footprint * vec2f(1.0 / half_wide, 0.635);
    let broad = lot >= 2.0; var skin: HandSkin; if (broad) { skin = weedSkin(in.vLeaf.rgb, u, t, lot, pixel); } else { skin = handSkin(in.vLeaf.rgb, u, t, lot, pixel); }
    let open = in.vLeaf.a;
    // two halves that lean toward one another, less so the nearer the tip
    let across = normalize(in.vSide.xyz); let halves = u / sqrt(u * u + 0.02 + 0.3 * pixel.x * pixel.x);
    let plane = normalize(in.vFace.xyz);
    let leaf = normalize(plane - select(vec3f(0.0), across * 0.24 * skin.ripple + cross(plane, across) * 0.27 * skin.along, broad) - across * select(1.0, 0.0, broad) * ((0.30 + 0.42 * fract(lot * 17.7)) * (1.0 - 0.45 * t) * halves + 0.16 * skin.ripple));
    let facing = dot(leaf, eye); let seen = leaf * select(-1.0, 1.0, facing > 0.0); let toSun = dot(seen, sunWay);
    let mine = first.color * (sunShadow * RECIPROCAL_PI);
    // (a low sun goes a long way through the leaves: only their tops still get it)
    let high = max(dot(upWay, sunWay), 0.0); let sunny = pow(saturate(open / 1.18), 0.78 / pow(max(high, 0.12), 0.42));
    // (the shadows on a long leaf are those of leaves as broad)
    let grand = select(1.0, 0.40, lot >= 1.0 && lot < 2.0); let shade = handShade(in.vAt.xyz * grand, U.uFoliageSunDir, upright, sunny, in.vFogDepth * 0.0009 * grand); let lit = shade * max(1.18, open);
    // (tall leaves stand up to a low sun, where the near mesh lies open to it like a lawn)
    let tall = smoothstep(0.15, 0.60, dot(in.vAt.xyz, upright)); let into = pow(saturate(dot(-eye, sunWay)), 2.4);
    let back = saturate(0.92 * toSun + 0.08) * (1.45 - 0.28 * tall) * (1.0 - (0.24 - 0.17 * tall) * saturate(dot(eye, sunWay))); let come = saturate(0.92 * -toSun + 0.08) * 1.62 * (1.0 + (2.8 - 0.2 * tall - 0.7 * (1.0 - tall) * (1.0 - high)) * into);
    let wet = 1.0 - 0.28 * moisture;
    // (and the near mesh, which takes it as level ground does, is that much darker under one)
    var direct = mine * lit * wet * (0.36 + 0.70 * high) * (1.0 + 0.22 * tall * high * high) * (skin.colour * back * select(1.0, 0.82, broad) + skin.through * come);
    // (what no sun gets to is not dark against the light: it comes there through the leaves before it)
    direct += mine * wet * ((1.0 - shade) * (1.0 - saturate(open / 1.18)) * (0.06 + 0.34 * tall + VEIL * pow(saturate(dot(-eye, sunWay)), 1.6))) * skin.through;
    // (pale leaves light one another: the shade among straw is brown, not black)
    let straw = smoothstep(0.95, 1.35, in.vLeaf.r / max(in.vLeaf.g, 0.0001)); direct *= 1.0 - straw * (0.12 + 0.18 * (1.0 - high) * (1.0 - high));
    direct += mine * wet * (BOUNCE * (0.12 + 0.88 * high) * (0.30 + 0.70 * saturate(open))) * skin.colour * mix(in.vLeaf.rgb, vec3f(dot(in.vLeaf.rgb, vec3f(0.2126, 0.7152, 0.0722))), 0.35);
    // (its foot stands in the light that the ground about it has)
    direct = mix(direct, mine * wet * (high * (0.55 + 0.45 * shade)) * skin.colour * 1.15, 0.75 * skin.foot);
    // the wax on it: a streak of sun along the veins, and the sky where one looks along it
    let half_ = normalize(eye + sunWay); let gleam = pow(saturate(dot(seen, half_)), select(30.0, 70.0, broad)) * select(1.8, 3.4, broad) * (0.045 + 0.95 * pow(1.0 - saturate(dot(eye, half_)), 5.0)) * saturate(toSun);
    direct += mine * lit * gleam * (1.0 - 0.75 * skin.dead) * (1.0 + 2.0 * moisture);
    let graze = 1.0 - abs(facing); let sky = smoothstep(-0.15, 0.55, dot(reflect(-eye, seen), upWay));
    let round = normalize(0.55 * seen + 0.70 * upWay); var here = vec3f(0.0); var there = vec3f(0.0); var above = vec3f(0.0);
    for (var i = 0u; i < lights.numHemisphereLights; i++) { here += getHemisphereLightIrradiance(lights.hemisphereLights[i], round); there += getHemisphereLightIrradiance(lights.hemisphereLights[i], normal); above += lights.hemisphereLights[i].skyColor; }
    var indirect = reflectedLight.indirectDiffuse * (here + 0.0001) / (there + 0.0001) * (skin.colour / max(in.vLeaf.rgb, vec3f(0.0001))) * mix(vec3f(0.80, 1.02, 0.66), vec3f(1.02, 1.01, 0.86), saturate(open));
    indirect += above * wood.sky * (RECIPROCAL_PI * saturate(open) * sky * (0.009 + 0.16 * graze * graze * graze * graze) * (1.0 - 0.6 * skin.dead));
    indirect = mix(indirect, skin.colour * here * (RECIPROCAL_PI * 0.85), 0.75 * skin.foot);
    reflectedLight.directDiffuse = mix(reflectedLight.directDiffuse, beside + direct, show);
    reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse, indirect, show);
  }
`;
