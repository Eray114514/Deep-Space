// Salt left where a lake went into the air. It grows as it dries and has nowhere to go,
// so it breaks into plates and heaves up along their seams, and that is all there is to
// see for miles: six-sided plates two strides across. Where brine still stands on them it is
// a finger deep and lies still as glass. Wants spot(), grain(), lumps() and bareHash() of the ground.

export const SALT_WGSL = /* wgsl */`
struct Salt { colour: vec3f, slope: vec2f, open: f32, rough: f32, brine: f32, stir: vec2f }
// The nearest seam between plates in rows set off by half: the way to it, how far off it is in cells, and two numbers of the plate's own.
struct Plate { way: vec2f, off: f32, next: f32, own: vec2f }
fn plateAt(s: Spot, key: i32) -> Plate {
  var points: array<vec2f, 9>; var best = 1e9; var mine = vec2f(0.0); var out: Plate;
  for (var i = 0; i < 9; i++) {
    let at = vec2i(i % 3 - 1, i / 3 - 1); let c = s.cell + at; let h = bareHash(c, key); let p = vec2f(at) + vec2f(0.5 * f32(c.y & 1) - 0.25, 0.0) + 0.5 + 0.58 * (h.xy - 0.5) - s.at;
    points[i] = p; let d = dot(p, p); if (d < best) { best = d; mine = p; out.own = h.zw; }
  }
  out.off = 1e9; out.next = 1e9;
  for (var i = 0; i < 9; i++) {
    let b = points[i] - mine; let l = length(b); if (l < 1e-4) { continue; }
    let r = dot(points[i] + mine, b) / (2.0 * l); if (r < out.off) { out.next = out.off; out.off = r; out.way = b / l; } else { out.next = min(out.next, r); }
  }
  return out;
}
// How a ridge stands along such a seam: how high here, and how steeply it rises to it. What is thinner than a
// pixel is spread over it, and a seam that runs away from the eye is made out much further than one across.
struct Ridge { high: f32, rise: f32 }
fn ridgeAt(off: f32, way: vec2f, wide: f32, dx: vec2f, dy: vec2f) -> Ridge {
  let blur = 0.55 * (abs(dot(dx, way)) + abs(dot(dy, way))); let w = sqrt(wide * wide + blur * blur); let t = off / w; let high = exp(-t * t) * wide / w; return Ridge(high, 2.0 * t / w * high);
}
// texel: metres across one of the page. dx, dy: a pixel, in metres along du and dv. wet: from 0, dry, to 1, under brine.
fn saltAt(g: BareGround, texel: f32, dx: vec2f, dy: vec2f, wet: f32, soil: vec3f, key: i32) -> Salt {
  let pixel = max(length(dx), length(dy)); let across = sqrt(length(dx) * length(dy)); let k = i32(round(log2(2.1 / texel))); let size = texel * exp2(f32(k)); var out: Salt;
  let broad = grain(spot(g, vec2i(k + 8), vec2f(0.0)), key).x; let wide = grain(spot(g, vec2i(k + 5), vec2f(broad * 30.0)), key + 1).x; let mid = grain(spot(g, vec2i(k + 2), vec2f(0.0)), key + 2); let small = grain(spot(g, vec2i(k - 1), vec2f(0.0)), key + 3); let fine = grain(spot(g, vec2i(k - 3), vec2f(0.0)), key + 4);
  let bend = (vec2f(mid.x, small.x) - 0.5) * vec2f(1.1, 0.5) / texel * 0.62 + (vec2f(small.y, fine.x) - 0.5) * 0.16 / texel;
  let shown = 1.0 - smoothstep(0.22, 0.75, across / size); var high = 0.0; var slope = vec2f(0.0); var own = 0.5; let near = 1.0 - smoothstep(0.02, 0.09, pixel);
  if (shown > 0.0) {
    let p = plateAt(spot(g, vec2i(k), bend), key + 5); let stands = (0.35 + 0.9 * small.x) * (0.55 + 0.9 * fine.x); own = mix(0.5, p.own.x, shown);
    let r = ridgeAt(p.off * size, p.way, 0.085 + 0.05 * mid.x, dx, dy); let r2 = ridgeAt(p.next * size, p.way, 0.10, dx, dy).high; high = max(r.high * stands, r2 * 0.6 * stands) * shown; slope += p.way * (r.rise * 0.062 * stands * shown);
    // (and each is cracked again, more finely and not so deep)
    let shownSmall = 1.0 - smoothstep(0.2, 0.7, across / (0.25 * size)); if (shownSmall > 0.0) {
      let q = plateAt(spot(g, vec2i(k - 2), bend * 1.3), key + 6); let c = ridgeAt(q.off * size * 0.25, q.way, 0.026, dx, dy); let has = smoothstep(0.42, 0.66, small.x * 0.6 + 0.4 * p.own.y) * shownSmall; high = max(high, 0.45 * c.high * has); slope += q.way * (c.rise * 0.009 * has);
    }
  }
  // crumbs of it, as big as popcorn, and crystals between
  var crumb = 0.0;
  if (pixel < 0.10) {
    let one = exp2(f32(k - 5)); let a = lumps(spot(g, vec2i(k - 5), fine.yz * (0.35 * one)), key + 7); let b = lumps(spot(g, vec2i(k - 6), a.yz * (0.10 * one)), key + 8) * (1.0 - smoothstep(0.012, 0.04, pixel)); let c = lumps(spot(g, vec2i(k - 8), b.yz * (0.03 * one)), key + 11) * (1.0 - smoothstep(0.004, 0.012, pixel)); let rugged = near * (0.45 + 0.9 * high + 0.5 * mid.x);
    slope += (a.yz * 0.16 + b.yz * 0.17 + c.yz * 0.13) * rugged; crumb = (a.x + 0.8 * b.x + 0.5 * c.x) * rugged;
  }
  slope += (small.yz * 0.020 + fine.yz * 0.026) * (1.0 - smoothstep(0.1, 0.5, pixel));
  // clean on the ridges, dull with dust between them, and duller in some parts than in others
  let clean = saturate(0.42 + 0.9 * (broad - 0.5) + 0.7 * (wide - 0.5) + 0.35 * (mid.x - 0.5) + 0.17 * (own - 0.5) + 0.55 * high + 0.35 * crumb);
  let dusty = mix(vec3f(0.36, 0.335, 0.30), mix(soil, vec3f(dot(soil, vec3f(0.2126, 0.7152, 0.0722))), 0.35), 0.28); let white = vec3f(0.665, 0.655, 0.635); out.colour = mix(dusty, white, smoothstep(0.0, 0.85, clean)) * (1.0 + 0.35 * min(crumb, 0.0));
  // brine fills the plates before it covers the ridges
  let level = wet + 0.20 * (wide - 0.5) + 0.16 * (mid.x - 0.5) + 0.05 * (small.x - 0.5); let damp = smoothstep(0.02, 0.34, level); let over = level - 0.34 - 0.46 * high * (1.0 - smoothstep(0.62, 1.0, wet)) - 0.05 * crumb; out.brine = smoothstep(0.0, 0.05 + 0.25 * smoothstep(0.3, 2.0, pixel), over);
  out.colour *= mix(vec3f(1.0), vec3f(0.70, 0.68, 0.66), damp * (1.0 - 0.55 * high)); out.rough = mix(0.86, 0.46, damp * (1.0 - high)); out.open = saturate(1.0 - 0.20 * (1.0 - high) * shown * 0.4 + 0.5 * min(crumb, 0.0));
  let deep = saturate(over * 1.6); out.colour = mix(out.colour, out.colour * mix(vec3f(0.92, 0.95, 0.96), vec3f(0.62, 0.76, 0.80), deep), out.brine); out.open = mix(out.open, 1.0, out.brine);
  // a breath of wind here and there
  let breath = smoothstep(0.45, 0.8, 0.6 * wide + 0.4 * broad); let a = grain(spot(g, vec2i(k - 3, k - 4), mid.yz * 3.0), key + 9).yz; let b = grain(spot(g, vec2i(k - 2, k - 1), vec2f(0.0)), key + 10).yz; let still = 1.0 - smoothstep(0.02, 0.2, pixel);
  out.stir = (a * 0.010 * still + b * 0.004) * mix(0.10, 1.0, breath); out.slope = slope * (1.0 - out.brine) + out.stir * out.brine; out.rough = mix(out.rough, 0.055 + 0.05 * breath, out.brine); return out;
}
`;
