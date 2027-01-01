// The picture that stands over the wrist, in light: a globe with the relief of the
// real world on it, and flat things that hang about it (labels, tiles, rings, the
// beam). The eye is at the origin of every place here, and lengths are metres.
//
// Zoomed in, the globe grows about the place that faces the reader and is cut to a
// disc, so that it turns into a table of land without ever being changed for one.

const sceneWGSL = /* wgsl */`
diagnostic(off, derivative_uniformity);
struct Scene {
  right: vec4f,   // the view's axes, at one metre ahead to the picture's edge; w 1 / length squared
  up: vec4f,
  ahead: vec4f,   // a unit; w how wide a pixel is, in radians
  centre: vec4f,  // of the hologram; w the globe's radius unzoomed
  x: vec4f,       // the hologram's axes, z toward the reader; w zoom
  y: vec4f,       // w radius of the disc it is cut to
  z: vec4f,       // w relief: what a metre of height is, in radii of the globe
  east: vec4f,    // of the place in the middle, in the planet's own frame; w the highest land, in radii
  north: vec4f,   // w a texel of the globe's map, in radians
  here: vec4f,    // the place itself; w metres between contours
  sun: vec4f,     // in the planet's frame; w how dark night is drawn
  sheetEast: vec4f,   // the finer sheet: its axes; w how far it is faded in
  sheetNorth: vec4f,  // w a texel of it, in radians
  sheetHere: vec4f,   // its middle; w tangent of half its width
  air: vec4f,     // colour of the halo; w how opaque the sea is
  tone: vec4f,    // x gain, y how far it is built up, z seconds, w opacity
  depth: vec4f,   // the scene's depth to metres
  grid: vec4f,    // x radians between the lines of the graticule, y their strength
  floor_: vec4f,  // x the height, in metres, that lies on the table; y whether there is a sea
  veil: vec4f,    // what of the hologram's plane the world goes dim behind: half its width, half its height, its middle; w how far
}
@group(0) @binding(0) var<uniform> S: Scene;
@group(0) @binding(1) var tDepth: texture_depth_2d;
@group(0) @binding(2) var smooth_: sampler;
@group(0) @binding(7) var tNear: texture_depth_2d;   // of what is drawn over the scene in a depth of its own: the flight deck
const CYAN = vec3f(0.62, 0.82, 0.96);

// What stands nearer than the light hides it: a hand, a wall. (metres ahead)
fn nearness(map: texture_depth_2d, uv: vec2f) -> f32 {
  let dims = vec2f(textureDimensions(map, 0));
  let at = uv * dims - 0.5; let base = vec2i(floor(at)); let f = fract(at); let most = vec2i(dims) - 1;
  var sum = 0.0;
  for (var i = 0; i < 4; i++) {
    let o = vec2i(i & 1, i >> 1); let d = textureLoad(map, clamp(base + o, vec2i(0), most), 0);
    let w = mix(1.0 - f.x, f.x, f32(o.x)) * mix(1.0 - f.y, f.y, f32(o.y));
    // (mixed as nearness, which a plane has a straight line of)
    sum += w * -(S.depth.z * d + S.depth.w) / min(S.depth.x * d + S.depth.y, -1e-9);
  }
  return sum;
}
fn sceneAhead(uv: vec2f) -> f32 { return 1.0 / max(max(nearness(tDepth, uv), nearness(tNear, uv)), 1e-6); }
fn uncovered(uv: vec2f, ahead: f32) -> f32 {
  let seen = sceneAhead(uv);
  return smoothstep(ahead - 0.006, ahead + 0.002, seen);
}
`;

export const globeWGSL = sceneWGSL + /* wgsl */`
@group(0) @binding(3) var tHeight: texture_cube<f32>;
@group(0) @binding(4) var tColour: texture_cube<f32>;
@group(0) @binding(5) var tSheetHeight: texture_2d<f32>;
@group(0) @binding(6) var tSheetColour: texture_2d<f32>;

struct VsOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> VsOut {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return VsOut(vec4f(p * 2.0 - 1.0, 0.5, 1.0), vec2f(p.x, 1.0 - p.y));
}

// Where a direction lies on the sheet, and how far the sheet has the say there
fn onSheet(d: vec3f) -> vec3f {
  let c = dot(d, S.sheetHere.xyz);
  if (S.sheetEast.w <= 0.0 || c <= 0.1) { return vec3f(0.5, 0.5, 0.0); }
  let p = vec2f(dot(d, S.sheetEast.xyz), -dot(d, S.sheetNorth.xyz)) / (c * S.sheetHere.w);
  return vec3f(p * 0.5 + 0.5, S.sheetEast.w * (1.0 - smoothstep(0.86, 0.985, max(abs(p.x), abs(p.y)))));
}
fn heightAt(d: vec3f) -> f32 {
  let h = textureSampleLevel(tHeight, smooth_, d, 0.0).r; let s = onSheet(d);
  if (s.z <= 0.0) { return h; }
  return mix(h, textureSampleLevel(tSheetHeight, smooth_, s.xy, 0.0).r, s.z);
}
fn raised(d: vec3f) -> f32 { return (heightAt(d) - S.floor_.x) * S.z.w; }
fn colourAt(d: vec3f) -> vec4f {
  let c = textureSampleLevel(tColour, smooth_, d, 0.0); let s = onSheet(d);
  if (s.z <= 0.0) { return c; }
  return mix(c, textureSampleLevel(tSheetColour, smooth_, s.xy, 0.0), s.z);
}
// a line where v passes through a whole number: so many pixels wide, v growing so much to a pixel
fn ruled(v: f32, slope: f32, width: f32) -> f32 {
  let off = abs(fract(v + 0.5) - 0.5) / max(slope, 1e-6);
  return (1.0 - smoothstep(width * 0.5, width * 0.5 + 1.0, off)) * (1.0 - smoothstep(0.12, 0.35, slope));
}
fn hash(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(12.9898, 78.233))) * 43758.5453); }

@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let ndc = vec2f(in.uv.x * 2.0 - 1.0, 1.0 - in.uv.y * 2.0);
  let ray = S.ahead.xyz + ndc.x * S.right.xyz + ndc.y * S.up.xyz; let long = length(ray); let dir = ray / long;
  let zoom = S.x.w; let r0 = S.centre.w; let rad = r0 * zoom;
  let middle = S.centre.xyz - S.z.xyz * (r0 * (zoom - 1.0 / zoom));
  // into the globe's own space: a unit sphere, turned as the planet is
  let o = -middle / rad;
  let oh = vec3f(dot(o, S.x.xyz), dot(o, S.y.xyz), dot(o, S.z.xyz)); let dh = vec3f(dot(dir, S.x.xyz), dot(dir, S.y.xyz), dot(dir, S.z.xyz));
  let ro = S.east.xyz * oh.x + S.north.xyz * oh.y + S.here.xyz * oh.z; let rd = S.east.xyz * dh.x + S.north.xyz * dh.y + S.here.xyz * dh.z;
  let b = dot(ro, rd); let oo = dot(ro, ro); let top = 1.0 + S.east.w;
  let whole = 1.0 - smoothstep(1.02, 1.5, zoom);
  var light = vec3f(0.0); var cover = 0.0; var ahead = 0.0;
  let near2 = oo - b * b;                      // how close the ray comes to the middle, squared
  let over = b * b - (oo - top * top); let into = b * b - (oo - 1.0);
  var hit = -1.0; var land = false;
  if (over > 0.0 && b < 0.0) {
    let from_ = max(-b - sqrt(over), 0.0); let to_ = select(-b + sqrt(over), -b - sqrt(into), into > 0.0);
    // more steps where the ray runs along the ground
    let steps = i32(clamp((to_ - from_) / max(S.east.w, 1e-5) * 7.0, 10.0, 64.0)); let step = (to_ - from_) / f32(steps);
    var t = from_; var last = from_;
    for (var i = 0; i < steps; i++) {
      t = from_ + (f32(i) + 1.0) * step; let p = ro + rd * t; let r = length(p);
      if (r < 1.0 + raised(p / r)) {
        var lo = last; var hi = t;
        for (var k = 0; k < 6; k++) { let m = 0.5 * (lo + hi); let q = ro + rd * m; let l = length(q); if (l < 1.0 + raised(q / l)) { hi = m; } else { lo = m; } }
        t = hi; hit = t; land = true; break;
      }
      last = t;
    }
    if (!land && into > 0.0) { hit = -b - sqrt(into); }
  }
  let rim = S.air.rgb;
  if (hit > 0.0) {
    let p = ro + rd * hit; let d = normalize(p); let ph = oh + dh * hit;
    ahead = hit * rad / long;
    let facing = max(-dot(rd, d), 0.0);
    // a pixel over the ground here, in radians of the globe
    let foot = hit * S.ahead.w / max(facing, 0.12);
    var texel = S.north.w; let sheet = onSheet(d); texel = mix(texel, S.sheetNorth.w, step(0.5, sheet.z)); texel = max(texel, foot);
    let e1 = normalize(cross(vec3f(0.0, 1.0, 0.0), d) + vec3f(1e-6, 0.0, 0.0)); let e2 = cross(d, e1);
    let h = heightAt(d);
    let g = vec2f(heightAt(normalize(d + e1 * texel)) - heightAt(normalize(d - e1 * texel)), heightAt(normalize(d + e2 * texel)) - heightAt(normalize(d - e2 * texel))) / (2.0 * texel);
    let picture = colourAt(d); let wet = select(max(smoothstep(0.25, 0.75, picture.a), step(h, 1.0)), smoothstep(0.25, 0.75, picture.a) * step(h, 40.0), land) * S.floor_.y;
    let steep = g * S.z.w * (1.0 - wet); let n = normalize(d - e1 * steep.x - e2 * steep.y);
    // light from over the reader's left shoulder shows the relief, the real sun where it is day
    let key = normalize(S.east.xyz * -0.55 + S.north.xyz * 0.62 + S.here.xyz * 0.56);
    let shade = 0.30 + 0.92 * max(dot(n, key), 0.0); let sunlit = smoothstep(-0.10, 0.16, dot(d, S.sun.xyz));
    // (night on the table is a tint: it is there to be read)
    let day = mix(mix(1.25 * vec3f(0.46, 0.62, 0.90), S.sun.w * vec3f(0.75, 0.95, 1.25), whole), vec3f(1.0), sunlit);
    var c = pow(picture.rgb, vec3f(0.86)) * 1.9; c = mix(c, vec3f(dot(c, vec3f(0.25, 0.65, 0.1))) * vec3f(0.92, 1.0, 1.06), 0.08);
    var alpha = 0.95;
    if (wet > 0.5) {
      // the sea is thin light: dark glass, brighter over the shoals, and the far side shows in it
      let shoal = smoothstep(0.0, 0.12, picture.g);
      c = mix(vec3f(0.012, 0.030, 0.048), vec3f(0.07, 0.19, 0.24), shoal); alpha = S.air.w;
      if (whole > 0.0 && into > 0.0) {
        let q = normalize(ro + rd * (-b + sqrt(into))); let behind = textureSampleLevel(tHeight, smooth_, q, 0.0).r;
        c += whole * vec3f(0.022, 0.036, 0.046) * smoothstep(-20.0, 60.0, behind);
      }
      c *= 0.75 + 0.25 * shade;
    } else {
      c *= shade;
      // contours
      let per = S.here.w; let slope = length(g) * foot / per; c += CYAN * (0.045 * ruled(h / per, slope, 0.9) + 0.025 * ruled(5.0 * h / per, 5.0 * slope, 0.6) * (1.0 - whole)) * step(0.35 * per, h);
    }
    // the line of the coast
    let shore = abs(h) / max(length(g) * foot, 3.0); c += CYAN * 0.34 * S.floor_.y * (1.0 - smoothstep(0.5, 1.7, shore)) * select(0.6, 1.0, land);
    // the graticule, on the water only
    let lat = asin(clamp(d.y, -1.0, 1.0)); let lon = atan2(d.z, d.x); let flat = max(sqrt(1.0 - d.y * d.y), 0.05);
    let net = max(ruled(lat / S.grid.x, foot / S.grid.x, 0.7), ruled(lon / S.grid.x, foot / flat / S.grid.x, 0.7) * step(0.09, flat));
    c += CYAN * S.grid.y * net * wet;
    c *= day;
    // the edge of the world glows, more where the sun is on it
    let edge = pow(1.0 - facing, 3.0) * whole; c += rim * edge * (0.25 + 0.75 * sunlit); alpha = max(alpha, edge);
    // cut to a disc once it is larger than its place
    let off = length(ph.xy) * rad / S.y.w; let inside = 1.0 - smoothstep(0.955, 1.0, off);
    c += CYAN * 0.5 * smoothstep(0.93, 0.97, off) * inside * (1.0 - whole);
    light = c * inside; cover = alpha * inside;
    // built up from below, along a bright line
    let level = ph.y * 0.5 + 0.5; let line = S.tone.y * 1.25 - 0.08;
    let grain = hash(floor(in.pos.xy * 0.5)) * 0.10; let built = smoothstep(line + grain, line + grain - 0.03, level);
    light = light * built + CYAN * 1.6 * exp(-abs(level - line) * 70.0) * inside * (1.0 - smoothstep(0.96, 1.0, S.tone.y)); cover = cover * built;
  } else if (whole > 0.0 && b < 0.0) {
    let away = sqrt(max(near2, 0.0)) - 1.0; let q = normalize(ro - rd * b);
    let lit = mix(0.25, 1.0, smoothstep(-0.25, 0.3, dot(q, S.sun.xyz)));
    light = rim * 0.42 * exp(-max(away, 0.0) * 30.0) * lit * whole * smoothstep(0.35, 1.0, S.tone.y); cover = 0.0; ahead = -b * rad / long;
  }
  let seen = uncovered(in.uv, ahead) * S.tone.w;
  return vec4f(light * S.tone.x * seen, cover * seen);
}
`;

// Flat things, each a rectangle in space. What `kind` is: 0 a piece of the drawn
// sheet, 1 a ring, 2 a line, 3 a spot of light, 4 the beam, 5 a lozenge, 6 a ring of ticks,
// 7 the arrow that stands for the reader, 8 what they have before them
export const quadWGSL = sceneWGSL + /* wgsl */`
struct Quad { at: vec4f, u: vec4f, v: vec4f, uv: vec4f, tint: vec4f }
@group(0) @binding(3) var<storage, read> quads: array<Quad>;
@group(0) @binding(4) var tInk: texture_2d<f32>;
struct VsOut {
  @builtin(position) pos: vec4f, @location(0) p: vec2f, @location(1) uv: vec2f, @location(2) @interpolate(flat) id: u32, @location(3) ahead: f32,
}
@vertex fn vs(@builtin(vertex_index) i: u32, @builtin(instance_index) id: u32) -> VsOut {
  let q = quads[id]; let p = vec2f(f32(i & 1u), f32(i >> 1u)) * 2.0 - 1.0;
  let at = q.at.xyz + q.u.xyz * p.x + q.v.xyz * p.y; let w = dot(at, S.ahead.xyz);
  return VsOut(vec4f(dot(at, S.right.xyz) * S.right.w, dot(at, S.up.xyz) * S.up.w, 0.5 * w, w), p,
    mix(q.uv.xy, q.uv.zw, vec2f(p.x, -p.y) * 0.5 + 0.5), id, w);
}
// The air the light goes through, that is not quite clear anywhere
fn air(p: vec3f) -> f32 {
  let c = floor(p); let f = p - c; let w = f * f * (3.0 - 2.0 * f); var sum = 0.0;
  for (var k = 0; k < 8; k++) {
    let o = vec3f(f32(k & 1), f32((k >> 1u) & 1), f32(k >> 2u)); var q = fract((c + o) * vec3f(0.1031, 0.1030, 0.0973)); q += dot(q, q.yxz + 33.33); let s = mix(1.0 - w, w, o);
    sum += s.x * s.y * s.z * fract((q.x + q.y) * q.z);
  }
  return sum;
}
fn ink(uv: vec2f) -> vec4f {
  // drawn premultiplied in display light: taken apart, made linear, put together
  let c = textureSampleLevel(tInk, smooth_, uv, 0.0); if (c.a < 0.002) { return vec4f(0.0); }
  return vec4f(pow(c.rgb / c.a, vec3f(2.2)) * c.a, c.a);
}
@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let q = quads[in.id]; let kind = i32(q.at.w); let px = max(fwidth(in.p), vec2f(1e-5)); let r = length(in.p); let pr = max(fwidth(r), 1e-5);
  let dx = dpdx(in.uv); let dy = dpdy(in.uv);
  var c = vec4f(0.0); let soft = 1.0 - smoothstep(0.7, 1.0, r);
  switch (kind) {
    case 0: {
      c = 0.25 * (ink(in.uv + 0.25 * dx + 0.12 * dy) + ink(in.uv - 0.12 * dx + 0.25 * dy) + ink(in.uv - 0.25 * dx - 0.12 * dy) + ink(in.uv + 0.12 * dx - 0.25 * dy));
      c = vec4f(c.rgb * q.tint.rgb, c.a) * q.tint.a;
    }
    case 1: { // q.u.w: the inner edge
      let a = smoothstep(q.u.w - pr, q.u.w, r) * (1.0 - smoothstep(1.0 - pr, 1.0, r)); c = vec4f(q.tint.rgb * a, a * 0.6) * q.tint.a;
    }
    case 2: { let a = (1.0 - smoothstep(1.0 - 2.0 * px.x, 1.0, abs(in.p.x))) * mix(q.u.w, 1.0, in.p.y * 0.5 + 0.5); c = vec4f(q.tint.rgb * a, a * 0.5) * q.tint.a; }
    case 3: { let a = pow(max(1.0 - r, 0.0), 2.2); c = vec4f(q.tint.rgb * a * q.tint.a, 0.0); }
    case 4: {
      // The light on its way. Nothing has an edge in it: it is as dense as it is narrow, so it stands
      // over the glass and is gone before it gets to what it draws. A close part goes to the globe,
      // and a thin wide one to the sheet. uv: how each opens, how far behind the glass they meet, how long it is
      let on = q.at.xyz + q.u.xyz * in.p.x + q.v.xyz * in.p.y; let up = in.p.y * 0.5 + 0.5; let z = up * q.uv.z + q.uv.y; let x = in.p.x * q.u.w / z;
      let dust = 0.55 + 0.90 * air(on * 34.0 + vec3f(0.06, -0.20, 0.11) * S.tone.z) * (0.55 + 0.9 * air(on * 90.0 + vec3f(-0.09, -0.34, 0.05) * S.tone.z));
      let near = exp(-1.9 * x * x / (q.uv.x * q.uv.x)); let wide = exp(-2.2 * x * x / (q.uv.w * q.uv.w));
      let sum = (near + 0.30 * wide) * pow(q.uv.y / z, 1.25) * pow(1.0 - up, 1.6) * smoothstep(0.0, 0.05, up);
      c = vec4f(q.tint.rgb * sum * dust * q.tint.a, 0.0);
    }
    case 5: {
      let s = abs(in.p.x) + abs(in.p.y); let ps = max(fwidth(s), 1e-5); let body = 1.0 - smoothstep(0.62 - ps, 0.62, s); let line = smoothstep(0.78 - ps, 0.78, s) * (1.0 - smoothstep(0.98 - ps, 0.98, s));
      let a = max(body, line * q.u.w); c = vec4f(q.tint.rgb * a, a * 0.85) * q.tint.a;
    }
    case 7: { // a notched arrowhead, dark round its edge so that it stands off any land
      let x = abs(in.p.x); let side = dot(vec2f(x, in.p.y - 0.92), vec2f(0.931, 0.365)); let foot = dot(vec2f(x, in.p.y + 0.42), vec2f(-0.447, -0.894));
      let d = max(side, foot); let pd = max(fwidth(d), 1e-5); let whole = 1.0 - smoothstep(-pd, 0.0, d); let body = 1.0 - smoothstep(-0.13 - pd, -0.13, d);
      c = vec4f(q.tint.rgb * body, whole * 0.94) * q.tint.a;
    }
    case 8: {
      let off = abs(atan2(in.p.x, in.p.y)); let a = (1.0 - smoothstep(0.34, 0.62, off)) * pow(max(1.0 - r, 0.0), 1.2) * smoothstep(0.04, 0.16, r); c = vec4f(q.tint.rgb * a, a * 0.25) * q.tint.a;
    }
    default: {
      let turn = atan2(in.p.y, in.p.x) / 6.2831853 + 0.5; let n = q.u.w; let k = turn * n; let long = select(0.965, 0.93, fract(round(k) / 6.0) < 0.01);
      let wide = abs(fract(k + 0.5) - 0.5) / n * 6.2831853 * r / pr;
      let a = smoothstep(long - pr, long, r) * (1.0 - smoothstep(1.0 - pr, 1.0, r)) * (1.0 - smoothstep(0.4, 1.2, wide));
      let hoop = smoothstep(0.990 - pr, 0.990, r) * (1.0 - smoothstep(1.0 - pr, 1.0, r)); let s = max(a, 0.7 * hoop); c = vec4f(q.tint.rgb * s, s * 0.4) * q.tint.a;
    }
  }
  let uv = in.pos.xy / vec2f(S.grid.z, S.grid.w); let seen = uncovered(uv, in.ahead) * S.tone.w;
  return vec4f(c.rgb * S.tone.x, c.a) * seen;
}
`;

// The world behind it, out of focus: the eyes are on what is near. Four times smaller and
// without what stands before the light (rgb times its weight, and the weight), then smaller
// still, and grown again; laid back over the picture, dim where the sheet hangs.
const screenWGSL = /* wgsl */`
struct VsOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> VsOut { let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)); return VsOut(vec4f(p * 2.0 - 1.0, 0.5, 1.0), vec2f(p.x, 1.0 - p.y)); }
`;
export const farWGSL = sceneWGSL + screenWGSL + /* wgsl */`
@group(0) @binding(3) var tScene: texture_2d<f32>;
@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let px = 1.0 / vec2f(textureDimensions(tScene)); var sum = vec4f(0.0);
  for (var i = 0; i < 4; i++) {
    let uv = in.uv + (vec2f(f32(i & 1), f32(i >> 1)) * 2.0 - 1.0) * px; let c = textureSampleLevel(tScene, smooth_, uv, 0.0).rgb;
    let w = (smoothstep(0.55, 0.85, sceneAhead(uv)) + 1e-4) / (1.0 + 0.25 * max(c.r, max(c.g, c.b))); sum += vec4f(min(c, vec3f(60.0)) * w, w);
  }
  return sum * 0.25;
}`;
export const spreadWGSL = screenWGSL + /* wgsl */`
@group(0) @binding(0) var tFrom: texture_2d<f32>; @group(0) @binding(1) var smooth_: sampler;
@fragment fn down(in: VsOut) -> @location(0) vec4f {
  let h = 1.0 / vec2f(textureDimensions(tFrom)); var sum = 4.0 * textureSampleLevel(tFrom, smooth_, in.uv, 0.0);
  for (var i = 0; i < 4; i++) { sum += textureSampleLevel(tFrom, smooth_, in.uv + (vec2f(f32(i & 1), f32(i >> 1)) * 2.0 - 1.0) * h, 0.0); }
  return sum / 8.0;
}
@fragment fn up(in: VsOut) -> @location(0) vec4f {
  let h = 1.0 / vec2f(textureDimensions(tFrom)); var sum = vec4f(0.0);
  for (var i = 0; i < 4; i++) {
    let o = vec2f(f32(i & 1), f32(i >> 1)) * 2.0 - 1.0; sum += 2.0 * textureSampleLevel(tFrom, smooth_, in.uv + 0.5 * o * h, 0.0);
    sum += textureSampleLevel(tFrom, smooth_, in.uv + select(vec2f(0.0, o.x), vec2f(o.x, 0.0), i < 2) * vec2f(1.0) * h * select(1.0, -1.0, i == 2), 0.0);
  }
  return sum / 12.0;
}`;
export const veilWGSL = sceneWGSL + screenWGSL + /* wgsl */`
@group(0) @binding(3) var tSharp: texture_2d<f32>; @group(0) @binding(4) var tSoft: texture_2d<f32>;
@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let ndc = vec2f(in.uv.x * 2.0 - 1.0, 1.0 - in.uv.y * 2.0); let ray = S.ahead.xyz + ndc.x * S.right.xyz + ndc.y * S.up.xyz;
  // (the plane the sheet is in, which does not lean with the land)
  let out = -normalize(S.centre.xyz); let p = ray * (dot(S.centre.xyz, out) / dot(ray, out)) - S.centre.xyz;
  let q = abs(vec2f(dot(p, S.x.xyz), dot(p, cross(out, S.x.xyz)) - S.veil.z)) - S.veil.xy + 0.05;
  let off = length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - 0.05; let behind = 1.0 - smoothstep(-0.05, 0.24, off);
  let near = textureSampleLevel(tSharp, smooth_, in.uv, 0.0); let far = textureSampleLevel(tSoft, smooth_, in.uv, 0.0);
  let c = mix(near.rgb / max(near.a, 1e-5), far.rgb / max(far.a, 1e-5), 0.35 + 0.65 * behind);
  let a = S.veil.w * smoothstep(0.55, 0.85, sceneAhead(in.uv)); let grey = dot(c, vec3f(0.25, 0.65, 0.10));
  // the brighter it is the more is taken off, so that white letters stand before a noon sky
  let less = mix(0.80, 0.42 / (1.0 + 2.6 * grey / S.tone.x), behind);
  return vec4f(mix(c, vec3f(grey), 0.35 * behind) * less * a, a);
}`;
