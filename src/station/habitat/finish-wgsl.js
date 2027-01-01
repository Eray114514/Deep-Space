// The one material of the living ring, its lift and the shaft.
//
// Light comes in groups (ceiling, bed, desk, window ...). Each is baked by itself
// into the vertices and into a probe, and has a dial here, so a room can go from
// dark to fully lit and its reflections go with it. What moves is worked out in
// place of baked: the sun through the window, how far the shade is up, the glow
// that comes in by an open door, and the lamps of the shaft going by.
//
// Everything is shaded in the frame of the plan (tools/blender/tianque/habitat/
// habplan.py): x = u, y up, z = -w. The car has the same frame wherever it stops.

/** Finish ids: tools/blender/tianque/habitat/surfaces.py. roughness, metalness,
 * layer of the detail maps (-1 none), metres one tile covers | relief, share of
 * the detail in the colour, sheen of the nap, lacquer. Tiles divide 1.2 m. */
const FINISHES = [
  ['panel', .47, 0, 6, .30, .16, .25, 0, .25], ['dark', .44, 0, 6, .24, .22, .25, 0, .3], ['alloy', .31, 1, -1, 1, 0, 0, 0, 0], ['steel', .17, 1, -1, 1, 0, 0, 0, 0],
  ['seal', .74, 0, 5, .10, .35, .3, 0, 0], ['wood', .43, 0, 0, 1.2, .42, 1, 0, .35], ['linen', .88, 0, 1, .15, .75, .55, .35, 0], ['wool', .93, 0, 2, .20, 1.1, .75, .7, 0],
  ['canvas', .84, 0, 1, .10, 1.1, .6, .18, 0], ['leather', .46, 0, 3, .30, .75, .45, .08, .15], ['carpet', .97, 0, 4, .24, 1.2, .9, .55, 0], ['floor', .36, 0, 5, .40, .22, .35, 0, .5],
  ['paper', .90, 0, 6, .06, .22, .2, .06, 0], ['print', .52, 0, -1, 1, 0, 0, 0, 0], ['gloss', .085, 0, -1, 1, 0, 0, 0, 0], ['screen', .16, 0, -1, 1, 0, 0, 0, 0],
  ['lamp', .4, 0, -1, 1, 0, 0, 0, 0], ['signal', .4, 0, -1, 1, 0, 0, 0, 0], ['glass', .04, 0, -1, 1, 0, 0, 0, 0], ['void', 1, 0, -1, 1, 0, 0, 0, 0],
  ['leaf', .46, 0, 3, .30, .35, .45, .06, .2], ['ceramic', .16, 0, -1, 1, 0, 0, 0, .8], ['stone', .82, 0, 5, .12, 1.0, .9, 0, 0], ['sand', .95, 0, 4, .05, .7, .5, 0, 0],
  ['hull', .48, .15, 6, .60, .3, .3, 0, 0], ['photo', .30, 0, -1, 1, 0, 0, 0, .7], ['plastic', .52, 0, 5, .06, .20, .15, 0, .1], ['brass', .30, 1, -1, 1, 0, 0, 0, 0],
  ['felt', .96, 0, 2, .15, .8, .5, .8, 0], ['coat', .40, .35, 6, .60, .34, .45, 0, .3],
  ['lagging', .58, 0, 2, .24, .45, .40, .12, 0], ['iron', .50, .2, 6, .60, .45, .40, 0, 0], ['zinc', .40, 1, 6, .60, .30, .40, 0, 0],
];
export const FINISH = Object.fromEntries(FINISHES.map(([name], i) => [name, i]));
const f = (v) => (Number.isInteger(v) ? v + '.0' : String(v));
const row = (r, a) => `vec4f(${r.slice(a, a + 4).map(f).join(', ')})`;
const is = (name) => `abs(id - ${f(FINISH[name])}) < 0.5`;

export const layout = (groups) => [
  ['place', 'mat4x4f'], ['dials', 'vec4f'], ['ranges', 'vec4f'], ['tint', `array<vec4f, ${groups}>`], ['source', `array<vec4f, ${groups}>`],
  ['glow', 'array<vec4f, 3>'], ['tiles', 'array<vec4f, 3>'], ['room', 'array<vec4f, 6>'], ['pane', 'array<vec4f, 3>'],
  ['sun', 'vec4f'], ['flux', 'vec4f'], ['bounce', 'vec4f'], ['doorA', 'array<vec4f, 3>'], ['doorB', 'array<vec4f, 3>'], ['boxes', 'array<vec4f, 16>'], ['passing', 'vec4f'],
];

export const code = (groups, glazing) => /* wgsl */`
struct Room {
  place: mat4x4f,                 // this mesh in the frame of the plan
  dials: vec4f,                   // exposure, seconds, contrast, zone: 0 cabin, 1 hall, 2 car, 3 shaft
  ranges: vec4f,                  // what 1 stands for in each baked stream
  tint: array<vec4f, ${groups}>,          // colour and strength of each group; w: mean of the group
  source: array<vec4f, ${groups}>,        // where its light comes from; w: how far to trust that
  glow: array<vec4f, 3>,          // strength of the lenses, by group number
  tiles: array<vec4f, 3>,         // range of every tile of the probe sheet
  room: array<vec4f, 6>,          // low, high, eye of two rooms; low.w: first tile, high.w: x where the second takes over
  pane: array<vec4f, 3>,          // window: u0 y0 u1 y1 | radius, z inside, z outside, z of the shade | height the shade leaves open, 1 / full height, dust, 0
  sun: vec4f,                     // towards the sun; w: breadth of its penumbra per metre
  flux: vec4f,                    // its light; w: haze that shows the beam
  bounce: vec4f,                  // what a patch of sun gives back to the room
  doorA: array<vec4f, 3>,         // an open door: u0 y0 u1 y1 | z, side it shines to, 0, 0 | colour
  doorB: array<vec4f, 3>,
  boxes: array<vec4f, 16>,        // what stands in the sun: low, high; high.w > 0 in use
  passing: vec4f,                 // car: height of the lamp ring next by, ditto the one after, strength, daylight. shaft: 0, haze per metre, 0, daylight
}
@group(2) @binding(0) var<uniform> U: Room;
@group(2) @binding(1) var sheetMap: texture_2d_array<f32>;
@group(2) @binding(2) var sheetSampler: sampler;
@group(2) @binding(3) var wearMap: texture_2d<f32>;
@group(2) @binding(4) var probeMap: texture_2d<f32>;
@group(2) @binding(5) var probeSampler: sampler;
@group(2) @binding(6) var pageMap: texture_2d<f32>;
@group(2) @binding(7) var pageSampler: sampler;
@group(2) @binding(8) var grainMap: texture_2d<f32>;

const KIND = array<vec4f, ${FINISHES.length}>(${FINISHES.map((r) => row(r, 1)).join(',\n  ')});
const FEEL = array<vec4f, ${FINISHES.length}>(${FINISHES.map((r) => row(r, 5)).join(',\n  ')});
const LUMA = vec3f(0.2126, 0.7152, 0.0722);

fn hash2(p: vec2f) -> f32 { var q = fract(vec3f(p.x, p.y, p.x) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
fn vnoise(p: vec2f) -> f32 {
  let i = floor(p); let g = fract(p); let u = g * g * (3.0 - 2.0 * g);
  return mix(mix(hash2(i), hash2(i + vec2f(1.0, 0.0)), u.x), mix(hash2(i + vec2f(0.0, 1.0)), hash2(i + vec2f(1.0)), u.x), u.y);
}
fn fbm(p: vec2f) -> f32 { return (vnoise(p) * 0.5 + vnoise(p * 2.03 + vec2f(17.3, 9.1)) * 0.25 + vnoise(p * 4.11 + vec2f(3.7, 41.9)) * 0.125) / 0.875; }

struct Out {
  @builtin(position) position: vec4f,
  @location(0) pos: vec3f, @location(1) nrm: vec3f, @location(2) eyeVec: vec3f,
  @location(3) base: vec4f, @location(4) @interpolate(flat) kind: vec2f, @location(5) edge: f32, @location(6) sheet: vec2f,
  ${Array.from({ length: groups }, (_, i) => `@location(${7 + i}) light${i}: vec3f,`).join(' ')}
}
fn unpack(s: vec4f, range: f32) -> vec3f {
  let v = (s.x * 65280.0 + s.y * 255.0) / 65520.0;
  let hue = vec3f(s.z, max(1.0 - s.z - s.w, 0.0), s.w);
  return hue * (v * v * range / max(dot(hue, LUMA), 0.02));
}
@vertex fn vs(@location(0) position: vec3f, @location(1) normal: vec3f, @location(2) base: vec4f, @location(3) info: vec4f, @location(4) sheet: vec2f,
  ${Array.from({ length: groups }, (_, i) => `@location(${5 + i}) stream${i}: vec4f`).join(', ')}) -> Out {
  var out: Out;
  let mv = object.modelViewMatrix;
  var view = mv * vec4f(position, 1.0);
  let id = floor(info.x * 255.0 + 0.5);
  // printing lies on its panel: it is drawn a little nearer, along the ray to the eye
  let decal = select(0.0, 1.0, ${is('print')});
  view = vec4f(view.xyz - normalize(view.xyz) * (decal * min(0.0012, 0.0008 + 0.0004 * length(view.xyz))), 1.0);
  out.position = frame.projectionMatrix * view;
  let at = U.place * vec4f(position, 1.0);
  let inv = 1.0 / dot(mv[0].xyz, mv[0].xyz);
  let eye = -vec3f(dot(mv[0].xyz, mv[3].xyz), dot(mv[1].xyz, mv[3].xyz), dot(mv[2].xyz, mv[3].xyz)) * inv;
  out.pos = at.xyz;
  out.nrm = (U.place * vec4f(normal, 0.0)).xyz;
  out.eyeVec = (U.place * vec4f(eye, 1.0)).xyz - at.xyz;
  out.base = base;
  out.kind = vec2f(id, info.z);
  out.edge = info.y;
  out.sheet = sheet / 8192.0;
  ${Array.from({ length: groups }, (_, i) => `out.light${i} = unpack(stream${i}, U.ranges[${i}]);`).join('\n  ')}
  return out;
}

// ---- probes: a tile of 512 for each room and group, five levels of roughness one over the other
fn tileAt(tile: f32, dir: vec3f, level: f32) -> vec3f {
  let scale = exp2(-level); let w = 512.0 * scale; let h = 256.0 * scale;
  let u = atan2(dir.z, dir.x) * 0.15915494 + 0.5; let v = 0.5 - asin(clamp(dir.y, -1.0, 1.0)) * 0.31830989;
  let corner = vec2f(tile % 4.0, floor(tile / 4.0)) * 512.0;
  let st = corner + vec2f(clamp(u * w, 0.5, w - 0.5), 512.0 - 512.0 * scale + clamp(v * h, 0.5, h - 0.5));
  let s = textureSampleLevel(probeMap, probeSampler, st / vec2f(textureDimensions(probeMap)), 0.0).rgb;
  let i = u32(tile);
  return s * s * U.tiles[i / 4u][i % 4u];
}
fn seenIn(room: u32, pos: vec3f, r: vec3f, roughness: f32, share: array<f32, ${groups}>) -> vec3f {
  let lo = U.room[room * 3u].xyz; let hi = U.room[room * 3u + 1u].xyz; let eye = U.room[room * 3u + 2u].xyz;
  let origin = clamp(pos, lo + 0.02, hi - 0.02);
  let safe = r + (1.0 - abs(sign(r))) * 1e-5;
  let exits = max((hi - origin) / safe, (lo - origin) / safe);
  let dir = normalize(origin + r * min(exits.x, min(exits.y, exits.z)) - eye);
  let level = clamp((roughness - 0.06) / 0.12, 0.0, 1.0) + clamp((roughness - 0.18) / 0.17, 0.0, 1.0) + clamp((roughness - 0.35) / 0.25, 0.0, 1.0) + clamp((roughness - 0.6) / 0.4, 0.0, 1.0);
  let low = floor(level); let first = U.room[room * 3u].w;
  var sum = vec3f(0.0);
  for (var g = 0; g < ${groups}; g++) {
    let k = U.tint[g].rgb * share[g];
    if (max(k.r, max(k.g, k.b)) < 0.0005) { continue; }
    sum += k * mix(tileAt(first + f32(g), dir, low), tileAt(first + f32(g), dir, min(low + 1.0, 4.0)), level - low);
  }
  return sum;
}

// ---- light worked out in place
fn side(a: vec3f, b: vec3f) -> vec3f { let c = cross(a, b); let s = max(length(c), 1e-6); return c * (acos(clamp(dot(a, b), -0.99999, 0.99999)) / s); }
/** Share of the sky of a surface that an upright pane fills (Lambert). */
fn paneShare(p: vec3f, n: vec3f, r: vec4f, z: f32) -> f32 {
  let a = normalize(vec3f(r.x, r.y, z) - p); let b = normalize(vec3f(r.z, r.y, z) - p); let c = normalize(vec3f(r.z, r.w, z) - p); let d = normalize(vec3f(r.x, r.w, z) - p);
  let s = dot(side(a, b) + side(b, c) + side(c, d) + side(d, a), n) * 0.15915494;
  return max(s * select(-1.0, 1.0, p.z < z), 0.0);
}
fn byDoor(p: vec3f, n: vec3f, door: array<vec4f, 3>) -> vec3f {
  let away = (p.z - door[1].x) * door[1].y;
  if (door[2].w <= 0.0 || away < 0.004) { return vec3f(0.0); }
  return door[2].rgb * paneShare(p, n, door[0], door[1].x);
}
fn inPane(q: vec2f, soft: f32) -> f32 {
  let r = U.pane[0]; let mid = (r.xy + r.zw) * 0.5; let half = (r.zw - r.xy) * 0.5;
  let e = abs(q - mid) - half + U.pane[1].x;
  let d = length(max(e, vec2f(0.0))) + min(max(e.x, e.y), 0.0) - U.pane[1].x;
  return 1.0 - smoothstep(-soft, soft, d);
}
/** How much of the sun reaches a point through the window, the slot under the shade included. */
fn sunAt(p: vec3f) -> f32 {
  let d = U.sun.xyz;
  if (d.z > -0.02 || p.z < U.pane[1].z) { return 0.0; }
  let ti = (U.pane[1].y - p.z) / d.z; let to = (U.pane[1].z - p.z) / d.z; let ts = (U.pane[1].w - p.z) / d.z;
  let soft = 0.0012 + U.sun.w * max(ti, 0.0);
  let foot = p.y + d.y * ts - U.pane[0].y;
  // through a slot narrower than the penumbra only a part of the sun's disc is seen
  let open = clamp((U.pane[2].x - foot + soft) / (2.0 * soft), 0.0, 1.0) - clamp((-foot + soft) / (2.0 * soft), 0.0, 1.0);
  // (the lining of the window is in the sun too)
  let within = select(1.0, inPane(p.xy + d.xy * ti, soft), ti > 0.0);
  return within * inPane(p.xy + d.xy * to, soft) * select(1.0, max(open, 0.0), ts > 0.0);
}
fn hidden(p: vec3f, dir: vec3f) -> f32 {
  var clear = 1.0;
  for (var i = 0; i < 8; i++) {
    let lo = U.boxes[i * 2]; let hi = U.boxes[i * 2 + 1];
    if (hi.w <= 0.0) { break; }
    let a = (lo.xyz - p) / dir; let b = (hi.xyz - p) / dir;
    let near = min(a, b); let far = max(a, b);
    let t0 = max(max(near.x, near.y), max(near.z, 0.012)); let t1 = min(far.x, min(far.y, far.z));
    clear *= 1.0 - smoothstep(0.0, 0.003 + 0.010 * t0, t1 - t0);
  }
  return clear;
}

@fragment fn fs(i: Out) -> @location(0) vec4f {
  let id = i.kind.x; let tone = i.kind.y; let k = u32(id + 0.5);
  let gain = U.dials.x; let zone = U.dials.w;
  let pos = i.pos; let range = length(i.eyeVec); let v = i.eyeVec / max(range, 1e-4);
  let dx = dpdx(pos); let dy = dpdy(pos); let sx = dpdx(i.sheet); let sy = dpdy(i.sheet);
  var n = normalize(i.nrm);
  ${glazing ? '' : `if (${is('leaf')} && dot(n, v) < 0.0) { n = -n; }`}
  let flat = n;
  // an edge narrower than a pixel would glint and die from frame to frame: it is as rough as its normals are spread
  let nx = dpdx(flat); let ny = dpdy(flat); let spread = min(0.7 * (dot(nx, nx) + dot(ny, ny)), 0.30);
  let kind = KIND[k]; let feel = FEEL[k];
  let occlusion = i.base.a;

  // where the light of the groups comes to this point from
  var lights = array<vec3f, ${groups}>(${Array.from({ length: groups }, (_, g) => `i.light${g}`).join(', ')});
  var share = array<f32, ${groups}>(${Array.from({ length: groups }, () => '1.0').join(', ')});

  ${glazing ? '' : `// ---- the sheet it is made of
  let tile = max(kind.w, 0.01);
  let across = i.sheet / tile;
  let map = textureSampleGrad(sheetMap, sheetSampler, across, i32(max(kind.z, 0.0)), sx / tile, sy / tile).rgb;
  let has = step(-0.5, kind.z);
  let det = sx.x * sy.y - sy.x * sx.y;
  var tangent = (dx * sy.y - dy * sx.y) * sign(det); var bitangent = (dy * sx.x - dx * sy.x) * sign(det);
  let size = inverseSqrt(max(max(dot(tangent, tangent), dot(bitangent, bitangent)), 1e-24));
  tangent *= size; bitangent *= size;
  let bump = (map.xy * 2.0 - 1.0) * (feel.x * has);
  n = normalize(n + tangent * bump.x + bitangent * bump.y);

  // traces of use: clouds of handling, runs, scratches. They change the gloss first
  let w1 = textureSampleGrad(wearMap, sheetSampler, i.sheet * vec2f(0.61, -0.61) + tone * 7.0, sx * 0.61, sy * 0.61).rgb;
  let w2 = textureSampleGrad(wearMap, sheetSampler, i.sheet.yx * 0.23 + tone * 3.0, sx.yx * 0.23, sy.yx * 0.23).rg;
  let grain = textureSampleGrad(grainMap, sheetSampler, i.sheet * vec2f(1.1, 0.55) + tone * 5.0, sx * vec2f(1.1, 0.55), sy * vec2f(1.1, 0.55)).rgb;
  // (paint indoors is wiped down; nobody touches a ceiling)
  let kept = select(1.0, mix(0.50, 0.12, smoothstep(1.75, 2.25, pos.y)), (zone < 1.5 && (${is('panel')} || ${is('plastic')})) || ${is('dark')});
  let wipe = (w1.r * 0.6 + w2.r * 0.4 - 0.5) * kept; let runs = (w1.g * 0.5 + w2.g * 0.5 - 0.5) * kept;
  let hard = select(0.0, 1.0, ${['panel', 'dark', 'plastic', 'floor', 'hull', 'wood', 'coat', 'iron', 'lagging'].map(is).join(' || ')});
  let bare = select(0.0, 1.0, ${['alloy', 'steel', 'brass', 'zinc'].map(is).join(' || ')});
  let ground = select(0.0, 1.0, flat.y > 0.8 && pos.y < 0.02 && pos.y > -0.02);
  let height = max(pos.y, 0.0);

  var albedo = i.base.rgb * i.base.rgb;
  albedo *= mix(1.0, map.z * 2.0, feel.y * has);
  albedo *= 1.0 + (tone - 0.5) * 0.07 * hard;
  if (${is('wood')}) {
    // dark figure is also the warmer one, and closer to the oil
    let figure = clamp(map.z * 2.0, 0.0, 2.0);
    albedo *= mix(vec3f(0.92, 0.80, 0.66), vec3f(1.05, 1.03, 1.0), smoothstep(0.45, 1.25, figure)) * (0.92 + 0.22 * tone);
  }
  if (${is('photo')}) { let p = textureSampleGrad(pageMap, pageSampler, i.sheet, sx, sy).rgb; albedo = p * p * 0.82; }
  var roughness = kind.x; var metal = kind.y;
  roughness += has * (map.z - 0.5) * -0.22 * step(0.2, feel.y) + hard * (0.17 * wipe + 0.05 * runs + (grain.r - 0.5) * select(0.08, 0.03, ${is('dark')})) + bare * ((grain.r - 0.5) * 0.24 + 0.26 * wipe);
  albedo *= 1.0 + hard * (0.05 * wipe + 0.03 * runs * (1.0 - abs(flat.y)));
  // hands, shoes and cleaning cloths: what the corners keep, what an edge loses
  let corner = 1.0 - smoothstep(0.25, 0.80, occlusion);
  albedo *= mix(vec3f(1.0), vec3f(0.84, 0.81, 0.77), clamp(corner * (0.30 + 1.2 * wipe), 0.0, 1.0) * max(hard, bare));
  let scuffed = hard * (1.0 - smoothstep(0.03, 0.22, height)) * (1.0 - abs(flat.y)) * smoothstep(0.02, 0.20, wipe + 0.4 * (vnoise(i.sheet * vec2f(9.0, 31.0)) - 0.5));
  albedo *= 1.0 - 0.20 * scuffed; roughness += 0.12 * scuffed;
  let near = 1.0 - smoothstep(1.2, 5.0, range);
  let cuts = max(w1.b * 0.8, grain.g) * near;
  // (anodised frames take a hair scratch here and there; more than that reads as marble)
  let etched = cuts * select(1.0, 0.18, ${is('dark')});
  roughness = mix(roughness, roughness * 0.72, etched * hard); albedo = mix(albedo, albedo * 0.80, cuts * bare);
  let rub = smoothstep(0.42, 0.78, i.edge * (0.50 + 0.9 * vnoise(i.sheet * 37.0) + 1.2 * wipe)) * select(0.0, 1.0, ${['dark', 'panel', 'plastic'].map(is).join(' || ')});
  albedo = mix(albedo, albedo * 1.5 + vec3f(0.03), rub * 0.55); roughness = mix(roughness, 0.36, rub * 0.5);
  // boards and deck: dull where one walks, glossy along the walls
  let walked = ground * smoothstep(-0.16, 0.20, wipe + 0.25 * (vnoise(pos.xz * 1.3) - 0.45));
  roughness += ground * (0.10 * walked - 0.03); albedo *= 1.0 - 0.10 * ground * walked;
  if (${is('stone')}) { let m = fbm(i.sheet * 34.0); albedo *= 0.55 + 0.9 * m; roughness += 0.2 * (m - 0.5); }
  if (${is('leaf')}) {
    // side veins run out from the rib at a slant; the blade between them is a little proud
    let vein = abs(fract(i.sheet.x * 62.0 + abs(i.sheet.y - 0.06) * 34.0) - 0.5) * 2.0;
    let old = fbm(i.sheet * 21.0 + tone * 40.0);
    albedo *= (0.80 + 0.26 * smoothstep(0.0, 0.35, vein)) * (0.72 + 0.56 * old); roughness += 0.16 * (old - 0.5) + 0.06 * (1.0 - vein);
    n = normalize(n + tangent * (0.10 * (smoothstep(0.0, 0.3, vein) - 0.5)));
  }
  ${groups === 2 ? `// the shaft is seen from eight metres and more: what tells its paint there is broad, clouds of it and runs down the walls, and dust where it can lie
  if (zone > 2.5 && U.passing.y > 0.0) {
    let inside = smoothstep(0.0, 0.5, pos.y) * smoothstep(6.0, 5.5, pos.y);     // (a length ends like the next begins)
    let cloud = fbm(i.sheet * 1.3 + tone * 23.0) - 0.5; let run = fbm(vec2f((pos.x + pos.z) * 7.0, pos.y * 0.45) + tone * 9.0) - 0.5;
    albedo *= 1.0 + inside * (0.34 * cloud + 0.30 * run); roughness += inside * (0.26 * cloud + 0.16 * run);
    let dust = smoothstep(0.55, 0.95, flat.y) * (0.45 + 0.8 * cloud);
    albedo = mix(albedo, vec3f(0.115, 0.112, 0.105), dust * 0.55); roughness = mix(roughness, 0.85, dust * 0.7); metal *= 1.0 - dust * 0.6;
  }` : ''}
  if (${is('ceramic')}) { roughness += 0.10 * wipe; }
  if (${is('gloss')} || ${is('screen')}) { roughness += 0.10 * max(wipe + 0.05, 0.0) + 0.05 * cuts; }
  roughness = clamp(pow(pow(clamp(roughness, 0.05, 1.0), 4.0) + spread, 0.25), 0.05, 1.0);
  // sheet metal and lacquer are never quite flat
  let drawn = vec2f(vnoise(i.sheet * 2.1 + tone * 31.0), vnoise(i.sheet * 2.1 + tone * 57.0 + 9.0)) - 0.5;
  n = normalize(n + (tangent * drawn.x + bitangent * drawn.y) * 0.018 * (hard + bare));`}

  // ---- light
  ${groups === 4 ? `// the shade: light of the window comes in by what it leaves open
  let open = clamp(U.pane[2].x * U.pane[2].y, 0.0, 1.0);
  if (open < 0.995) {
    let full = paneShare(pos, flat, U.pane[0], U.pane[1].w);
    let part = paneShare(pos, flat, vec4f(U.pane[0].xyz, U.pane[0].y + U.pane[2].x), U.pane[1].w);
    let straight = part / max(full, 1e-4);
    lights[3] *= mix(open, straight, smoothstep(0.002, 0.03, full) * 0.85);
    share[3] = open;
  }` : ''}
  ${groups === 2 ? `if (zone > 1.5) {
    // lamps of the shaft pass behind the glass from bottom to top
    var pulse = 0.0;
    for (var j = 0; j < 2; j++) {
      let y = U.passing[j];
      // (eight metres off and round three walls; gone before the next frame is counted in its place)
      let band = paneShare(pos, flat, vec4f(-3.4, y - 0.3, 3.4, y + 0.3), 10.6);
      let whole = paneShare(pos, flat, vec4f(-0.93, 0.04, 0.93, 2.40), 2.62);
      pulse += band / (whole * 0.012 + 0.0012) * smoothstep(4.7, 0.8, abs(y - 1.2));
    }
    let k2 = U.passing.w + U.passing.z * min(pulse, 3.0);
    lights[1] *= k2; share[1] = min(k2, 1.5);
  }` : ''}
  var body = vec3f(0.0); var level = 0.0;
  for (var g = 0; g < ${groups}; g++) {
    let toward = normalize(U.source[g].xyz - pos + vec3f(1e-4));
    // relief is lit from the side its lamp is on; the bake knows only the smooth surface
    let a = 0.42 + 0.58 * max(dot(n, toward), 0.0); let b = 0.42 + 0.58 * max(dot(flat, toward), 0.0);
    let lit = lights[g] * U.tint[g].rgb;
    body += lit * mix(1.0, clamp(a / b, 0.35, 1.9), U.source[g].w);
    let own = dot(lights[g], LUMA) / max(U.tint[g].w, 1e-5);
    share[g] *= 0.16 + 0.84 * clamp(own * 1.8, 0.0, 1.0);
    level += dot(lit, LUMA);
  }
  body += (byDoor(pos, n, U.doorA) + byDoor(pos, n, U.doorB)) * (0.25 + 0.75 * occlusion);
  body += U.bounce.rgb * occlusion * (0.75 + 0.25 * n.y);

  let nv = clamp(dot(n, v), 0.0, 1.0);
  let r = reflect(-v, n);
  ${glazing ? 'let roughness = 0.05; let metal = 0.0; let albedo = i.base.rgb * i.base.rgb;' : ''}
  var seen = vec3f(0.0);
  ${groups === 2 ? `if (zone > 0.5 && zone < 1.5) {
    let other = smoothstep(-0.25, 0.25, abs(pos.x) - U.room[1].w);
    if (other < 0.99) { seen += seenIn(0u, pos, r, roughness, share) * (1.0 - other); }
    if (other > 0.01) { seen += seenIn(1u, pos, r, roughness, share) * other; }
  } else { seen = seenIn(0u, pos, r, roughness, share); }` : 'seen = seenIn(0u, pos, r, roughness, share);'}
  let hollow = clamp(pow(nv + occlusion, exp2(-16.0 * roughness - 1.0)) - 1.0 + occlusion, 0.0, 1.0);
  let f0 = mix(vec3f(0.04), albedo, metal);
  let dfg = vec4f(-1.0, -0.0275, -0.572, 0.022) * roughness + vec4f(1.0, 0.0425, 1.04, -0.04);
  let a004 = min(dfg.x * dfg.x, exp2(-9.28 * nv)) * dfg.x + dfg.y;
  let brdf = f0 * (dfg.z - 1.04 * a004) + max(1.04 * a004 + dfg.w, 0.0);
  ${glazing ? '' : `// nap: cloth is brighter where one looks along it
  let nap = feel.z * pow(1.0 - nv, 2.6) * 0.9;
  body *= 1.0 + nap;`}

  // ---- the sun
  var shaft = 0.0;
  if (U.flux.r + U.flux.g + U.flux.b > 0.0) {
    ${groups === 2 ? `if (${is('hull')}) { shaft = 1.0; } else if (zone > 1.5) { shaft = 0.0; } else` : ''} { shaft = sunAt(pos + flat * 0.003); if (shaft > 0.002) { shaft *= hidden(pos + flat * 0.004, U.sun.xyz); } }
  }
  let nl = max(dot(n, U.sun.xyz), 0.0);
  let h = normalize(v + U.sun.xyz); let nh = max(dot(n, h), 0.0);
  let al = max(roughness * roughness, 0.004); let dd = nh * nh * (al * al - 1.0) + 1.0;
  let glint = min(al * al / (3.14159 * dd * dd) * 0.25 / max(0.25, max(nl, nv)), 60.0);
  let direct = U.flux.rgb * (shaft * nl);
  var specular = seen * brdf * hollow + direct * brdf * glint;
  var radiance = albedo * (1.0 - metal) * (body + direct * ${glazing ? '1.0' : '(1.0 + nap)'}) + specular;
  var alpha = 1.0;

  ${glazing ? `// two panes, clean but not new: the room lies on them, and the sun finds the smears
  let f = 0.05 + 0.95 * pow(1.0 - nv, 5.0);
  let smear = textureSampleGrad(wearMap, sheetSampler, i.sheet * 0.7, sx * 0.7, sy * 0.7).r;
  let film = U.pane[2].z * (0.25 + 1.5 * max(smear - 0.42, 0.0));
  radiance = seen * f * 1.1 + U.flux.rgb * film * 0.010 * (1.0 + 7.0 * pow(max(dot(-v, U.sun.xyz), 0.0), 12.0)) + body * film * 0.02;
  alpha = clamp(f * 0.75 + 0.015, 0.0, 1.0);` : `if (${is('screen')}) {
    let p = textureSampleGrad(pageMap, pageSampler, i.sheet, sx, sy).rgb;
    // a panel is brightest to whoever sits before it, its black is never quite black, and its glass shows the room
    let facing = 0.42 + 0.58 * smoothstep(0.05, 0.95, nv);
    radiance = (p * p * (i.base.r * 2.0) + vec3f(0.0011, 0.0014, 0.0018)) * (U.glow[2].w * facing) + seen * (brdf * hollow + 0.022 * (1.0 - nv));
  } else if (${is('lamp')}) {
    let number = u32(tone * 16.0 + 0.5);
    let strength = U.glow[number / 4u][number % 4u];
    radiance = i.base.rgb * strength * (0.66 + 0.34 * nv) * (1.0 + 0.5 * i.base.rgb) + i.base.rgb * seen * 0.30 * (1.0 - clamp(strength, 0.0, 1.0));
  } else if (${is('signal')}) {
    radiance = i.base.rgb * 1.15;
  } else if (${is('void')}) {
    radiance = vec3f(0.0);
  } else if (${is('leaf')}) {
    // light that comes through from the other side is yellower
    radiance += albedo * vec3f(0.9, 1.1, 0.35) * (body * 0.35 + U.flux.rgb * shaft * max(-dot(flat, U.sun.xyz), 0.0) * 0.7);
  }`}
  ${groups === 2 ? `if (zone > 2.5 && U.passing.y > 0.0) {
    // air: a long shaft pales with its length
    let clear = exp(-U.passing.y * range);
    radiance = radiance * clear + (U.tint[0].rgb * vec3f(0.034, 0.038, 0.042) + U.tint[1].rgb * vec3f(0.0016, 0.0019, 0.0024)) * (1.0 - clear);
  }` : ''}
  radiance *= gain;

  // the beam itself: air that is lit between the eye and here
  if (U.flux.w > 0.0) {
    let steps = 14.0; let jig = fract(52.9829189 * fract(dot(floor(i.position.xy), vec2f(0.06711056, 0.00583715))));
    var lit = 0.0;
    for (var j = 0.0; j < steps; j += 1.0) {
      let q = pos + v * (range * (j + jig) / steps);
      if (q.z > U.pane[1].y + 0.0 && q.z < U.pane[2].w) { lit += sunAt(q); }
    }
    let toward = max(dot(-v, U.sun.xyz), 0.0);
    radiance += U.flux.rgb * (U.flux.w * gain * lit / steps * min(range, 6.0) * (0.30 + 1.6 * pow(toward, 5.0)) * alpha);
  }
  // the print is made for sunlight: give the lamps of a room their contrast back, by hue and all
  let grey = clamp(dot(radiance, LUMA), 0.0015, 1.2);
  let print = pow(grey / 0.18, U.dials.z);
  radiance *= print;
  ${glazing ? '' : `// what lies right under a lamp keeps its drawing: paper and brass come to white slowly
  if (id < 14.5 || id > 19.5) { let much = dot(radiance, LUMA); let over = max(much - 0.42, 0.0); radiance *= (much - over + over / (1.0 + 1.5 * over)) / max(much, 1e-4); }`}
  ${glazing ? '' : `if (id < 14.5 || id > 19.5) {
    // @lighting exportMaterial(normalize((object.modelViewMatrix * vec4f(transpose(mat3x3f(U.place[0].xyz, U.place[1].xyz, U.place[2].xyz)) * normalize(mix(n, flat, 0.7)), 0.0)).xyz), roughness + 0.12 * smoothstep(0.26, 0.42, roughness), metal, albedo * metal);
    // @lighting exportMade(true);
    // @lighting lightingEnvironment = packRadiance(seen * brdf * hollow * gain * print);
  }`}
  return vec4f(radiance, alpha);
}`;
