// What lies on the ground of a world with a solved landform: turf, straw,
// heath, scree, bare rock, sand or snow, decided at every pixel by height,
// slope, aspect, moisture and where water has cut (colours: palette.js).
import { Vector3 } from 'three';
import { CLAY, LAND, OWN, landPalette } from '../../../landform/palette.js';
import { SILTY } from '../../../landform/channel.js';

export const LAND_LAYOUT = [['uGroundPage', 'vec4f'], ['uLand', `array<vec3f, ${LAND.length}>`]];

export const landColours = (pal) => landPalette(pal).map((c) => new Vector3(...c));

export const LAND_COVER_WGSL = /* wgsl */`
const SILTY_THICK = ${SILTY.thick}; const SILTY_DIMS = vec3f(${SILTY.dims}); const SILTY_SHOWS = vec3f(${SILTY.shows}); const SILTY_MOUTH = vec3f(${SILTY.mouth});
${LAND.map(([name], i) => `const LAND_${name.toUpperCase()}: i32 = ${i};`).join('\n')}
struct LandCover {
  colour: vec3f,
  rock: f32, scree: f32, snow: f32,     // shares of the ground
  green: f32, dry: f32, heath: f32,     // of what grows on the rest
  strand: f32, stony: f32,              // on a beach, and how much of that is stones
  high: f32,                            // height over the local snow line
  pale: f32,                            // how pale the bed of rock here is
  bar: f32,                             // stones and silt of a river: its bed, and the bars beside it
  silt: f32,                            // how much of that is silt
  mire: f32,                            // bare peat of a marsh
  rubble: vec3f,                        // the colour of a loose stone here
  earth: vec3f,                         // and of bare soil
}

fn shed(v: f32, lo: f32, hi: f32, metres: f32) -> f32 { return (v - 0.5) * (1.0 - smoothstep(lo, hi, metres)); }

// \`n\` the ground's normal and \`up\` the vertical, both in the world's frame;
// \`metres\` what one pixel spans.
// terrainField, told where it is in two parts: by whole steps of 4096 metres, as uEyeFar has them (step_: how many of its cells
// one of those is, and what is over), and from there. In one number a place is off by a hand or two, each pixel its own way.
fn fieldBy(near: vec3f, far: vec3f, step_: vec2f) -> f32 {
  let n = round(far / 4096.0); let q = near + n * step_.y; let on = floor(q); let f = q - on; let cell = n * step_.x + on; let w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  let lo = vec4f(terrainHash(cell), terrainHash(cell + vec3f(0.0, 1.0, 0.0)), terrainHash(cell + vec3f(0.0, 0.0, 1.0)), terrainHash(cell + vec3f(0.0, 1.0, 1.0)));
  let hi = vec4f(terrainHash(cell + vec3f(1.0, 0.0, 0.0)), terrainHash(cell + vec3f(1.0, 1.0, 0.0)), terrainHash(cell + vec3f(1.0, 0.0, 1.0)), terrainHash(cell + vec3f(1.0)));
  let x = mix(lo, hi, w.x); let y = mix(x.xz, x.yw, w.y); return mix(y.x, y.y, w.z);
}
fn landCover(up: vec3f, n: vec3f, h: f32, g: GroundSample, metres: f32) -> LandCover {
  var out: LandCover; let p = up * U.uPlanetR;
  let level = max(dot(n, up), 0.05); let tilt = sqrt(max(0.0, 1.0 - level * level)) / level;
  let belt = beltAt(U.uBelts, up); let line = U.uSnowLine * (1.0 - 0.65 * smoothstep(0.45, 0.95, belt) - 0.33 * smoothstep(0.88, 0.99, belt)); out.high = h / line;
  // away from the sun's daily path it is colder and damper
  let shade = dot(n, (vec3f(0.0, 1.0, 0.0) - up * up.y) * sign(up.y));
  // country, slope, and hummock; each leaves before a pixel spans it
  let afar = smoothstep(110.0, 420.0, metres); let orbit = smoothstep(700.0, 2600.0, metres);
  var a = terrainFieldGradient(p * 0.00041 + 5.3); a = mix(a, vec4f(0.0, 0.0, 0.0, 0.5), orbit);
  var b = 0.5; if (afar < 1.0) { b = mix(terrainField(p.yzx * 0.0027 + a.w * 1.6), 0.5, afar); }
  var c = 0.5; if (!fromOrbit) { if (metres < 45.0) { c = mix(fieldBy(gFromFar.zxy * 0.017 + b * 1.3, U.uEyeFar.zxy, vec2f(69.0, 0.632)), 0.5, smoothstep(12.0, 45.0, metres)); } }
  var d = 0.5; if (!fromOrbit) { if (metres < 9.0) { d = mix(fieldBy(gFromFar * 0.094 + c * 1.1, U.uEyeFar, vec2f(385.0, 0.024)), 0.5, smoothstep(2.0, 9.0, metres)); } }
  let broken = (b - 0.5) * 0.55 + (c - 0.5) * 0.6 + (d - 0.5) * 0.45;
  // Provinces of rock and soil, a hundred kilometres and more across: what is
  // left of the ground's variety from orbit (landColourAt has the same two).
  let shield = terrainField(p * 0.0000031 + 2.1); let province = terrainField(p.yzx * 0.0000078 + (shield - 0.5) * vec3f(3.4, -2.6, 1.9) + 5.0);
  // Within them countries, districts and parishes: every border is frayed by the
  // next smaller, down to what a pixel can hold.
  let weave = shed(terrainField(p.zxy * 0.000027 + (province - 0.5) * 2.6), 12000.0, 30000.0, metres);
  let twill = shed(terrainField(p * 0.000071 + weave * 2.2), 4500.0, 12000.0, metres); let thread = shed(terrainField(p.yzx * 0.00019 + twill), 1700.0, 4600.0, metres);
  let torn = 0.55 * weave + 0.36 * twill + 0.22 * thread;

  // ---- rock: what the landform laid bare, and all that is too steep for soil
  // Roots and turf hold a slope that frost would strip further up.
  let cold = smoothstep(0.74, 1.04, out.high + broken * 0.22 + 0.10 * shade); let bareheaded = smoothstep(0.42, 0.90, out.high + 0.16 * (a.w - 0.5) - 0.25 * g.moist);
  // (and where it is wet they hold it best: there rock shows as whole cliffs, not on every rib)
  let rooted = smoothstep(-0.20, 0.20, g.moist); let hold = mix(mix(0.84, 1.06, rooted), 0.56, bareheaded);
  let steep = smoothstep(hold, hold + 0.36, tilt + broken * mix(0.62, 0.40, rooted * (1.0 - bareheaded)) + 0.08 * g.crease);
  let laid = g.rock * mix(mix(0.44, 0.16, rooted), 1.14, bareheaded);
  // a pixel that spans whole crags shows the share of it that they take
  out.rock = max(steep, mix(smoothstep(0.44, 0.78, laid + broken * 0.72 + 0.16 * g.crease), laid, afar));
  // rubble below it, and over the high ground where nothing holds the frost off
  // (rain and warmth keep a slope of forty degrees under grass and shrubs; there it slips only in patches)
  let sod = rooted * (1.0 - bareheaded);
  let fan = smoothstep(0.40 + 0.28 * sod, 0.62 + 0.36 * sod, tilt + broken * mix(0.3, 0.62, sod)) * (1.0 - steep);
  out.scree = (1.0 - out.rock) * saturate(max(fan * (0.35 + 0.65 * max(cold, smoothstep(0.1, 0.5, g.rock))) * (1.0 - 0.35 * sod), cold * (0.55 + 0.5 * broken)));

  // ---- what grows on the rest
  let moist = g.moist + 0.10 * shade - 0.10 * g.crease + 0.14 * broken;
  out.green = smoothstep(-0.26, 0.28, moist); out.dry = 1.0 - out.green;
  let bare = 1.0 - smoothstep(-0.72, -0.34, moist + 0.12 * torn);
  out.heath = smoothstep(0.52, 0.82, out.high + 0.25 * (a.w - 0.5) + 0.12 * broken);
  var turf = mix(U.uLand[LAND_STRAW], U.uLand[LAND_TURF], out.green);
  // (half straw, half green is a dull olive: straight between the two lies mustard)
  turf = mix(turf, vec3f(dot(turf, vec3f(0.2126, 0.7152, 0.0722))), 1.1 * out.green * out.dry);
  turf *= vec3f(1.0) + (a.w - 0.5) * vec3f(0.42, 0.28, 0.04) + (b - 0.5) * vec3f(0.27, 0.21, 0.11) + (province - 0.5 + 0.7 * torn) * vec3f(0.48, 0.35, 0.16);
  // where little grows the soil shows, pale and stony on the rises
  var soil = mix(U.uLand[LAND_EARTH], U.uLand[LAND_DESERT], 1.0 - smoothstep(-0.74, -0.44, moist));
  if (moist < 0.05) {
    // seas of sand, plains of stone gone dark in the sun, and red beds
    let tract = province + torn - 0.20 * min(g.rock, 0.5) + 0.10 * (a.w - 0.5);
    soil = mix(soil, soil * vec3f(1.16, 1.12, 1.04), smoothstep(0.52, 0.66, tract));
    soil = mix(soil, mix(U.uLand[LAND_RUST], U.uLand[LAND_DARK], 0.40), 0.72 * (1.0 - smoothstep(0.30, 0.50, tract)));
    soil *= mix(vec3f(1.0), vec3f(1.08, 0.86, 0.70), smoothstep(0.44, 0.74, shield + 0.3 * torn));
  }
  turf = mix(turf, soil, 0.55 * (1.0 - smoothstep(-0.46, 0.02, moist)));
  turf = mix(turf, U.uLand[LAND_HEATH] * (0.85 + 0.5 * b) * mix(vec3f(1.18, 0.98, 0.82), vec3f(0.94, 1.08, 0.86), out.green), out.heath * 0.85);
  soil = mix(soil, mix(U.uLand[LAND_RUST], U.uLand[LAND_PALE], a.w), 0.45 * smoothstep(-0.2, 0.7, g.crease + broken) * (1.0 - orbit));
  turf = mix(turf, soil * (0.86 + 0.28 * c), bare); out.earth = soil;

  // ---- rock by the bed it belongs to. The beds lie tilted and bent, so their
  // outcrops run round a mountain as lines, not as contours.
  let dip = 700.0 * (terrainField(p * 0.000043 + 2.7) - 0.5) + 170.0 * (a.w - 0.5) + 46.0 * (b - 0.5);
  let bed = (h + dip + dot(p, vec3f(0.031, -0.022, 0.026))) * 0.0061;
  let kind = mix(terrainField(vec3f(bed, a.w * 1.7, 4.1)), 0.5, smoothstep(45.0, 170.0, metres)); var fine = 0.5; if (!fromOrbit) { fine = terrainField(vec3f(bed * 5.3, b * 2.2, 9.7)); }
  let grain = mix(fine, 0.5, smoothstep(9.0, 34.0, metres)); let region = terrainField(p * 0.0000215 + 7.7);
  out.pale = smoothstep(0.26, 0.70, kind + 0.20 * (grain - 0.5) + 0.30 * (region - 0.5));
  var stone = mix(U.uLand[LAND_DARK], U.uLand[LAND_PALE], out.pale);
  stone = mix(stone, U.uLand[LAND_RUST], smoothstep(0.55, 0.80, region) * smoothstep(0.35, 0.65, kind) * 0.8);
  stone *= (0.80 + 0.40 * grain) * (0.90 + 0.2 * d) * (1.0 - 0.20 * saturate(-g.crease));
  stone *= mix(vec3f(1.0), vec3f(1.22, 0.92, 0.70), 0.75 * bare);   // desert varnish
  // where it rains rock wears lichen and moss, below the frost
  stone *= mix(vec3f(1.0), vec3f(0.72, 0.78, 0.66), (1.0 - cold) * smoothstep(-0.05, 0.45, moist) * (0.45 + 0.55 * c));
  let rubble = mix(stone, U.uLand[LAND_PALE], 0.12) * (0.94 + 0.20 * c);   // (it fell off the rock over it)
  out.colour = mix(mix(turf, rubble, out.scree), stone, out.rock); out.rubble = rubble;

  // ---- snow: it lies above the line, longest where it is shaded, sheltered
  // and not too steep. A pixel that spans a mountain sees all of it at once.
  let spread = 1.0 + metres / 320.0; let over = (h - line) / U.uSnowBand;
  // (a gully shelters it, the wide floor of a valley does not)
  let lying = (over + 0.75 * shade - 0.6 * clamp(g.crease, -0.8, 1.2) + 1.1 * broken) / spread;
  let lat = belt + (terrainField(up * 9.0) - 0.5) * 0.09 + 0.10 * out.high; let cap = smoothstep(U.uSnowCap - 0.02, U.uSnowCap + 0.05, lat);
  // gullies stay full long after the ribs between them have shed theirs
  let sheds = smoothstep(0.80, 1.34, tilt + 0.30 * clamp(g.crease, -0.8, 1.2) + 0.5 * (d - 0.5) + 0.4 * (c - 0.5) + 0.3 * (b - 0.5));
  out.snow = max(smoothstep(-0.35, 0.55, lying), cap) * (1.0 - 0.96 * sheds);

  // ---- beaches where the shore is low and the sea shallow, no wider than the
  // waves reach. The bed of a river lies as low a long way inland, between its own banks.
  // Its upper edge runs in and out by half its width. (shingle-bed.js has the rule twice more)
  let ashore = max(h, g.shore); if (ashore < 8.0) {
    let sheltered = terrainField(p * 0.00071 + 13.6); let top = mix(1.7, 6.0, 1.0 - sheltered);
    out.strand = (1.0 - smoothstep(top * 0.26, top * 1.12, ashore + broken * (1.6 + 0.9 * top))) * (1.0 - smoothstep(0.22, 0.46, tilt)) * min(1.0, 120.0 / metres)
      * max(smoothstep(30.0, 190.0, g.river * (1.0 + 1.1 * broken)), (1.0 - smoothstep(0.0, 0.9, h)) * smoothstep(-6.0, 70.0, g.river));
    out.stony = saturate(smoothstep(0.10, 0.26, tilt + 0.10 * (sheltered - 0.5)) + 0.8 * smoothstep(top * 0.3, top * 0.55, ashore) * smoothstep(0.5, 0.7, c));
    // Behind the beach bleached grass on sand; down at the water it stays wet, and
    // where the shore is flat and no surf gets at it, it is mud.
    let wash = 1.0 - smoothstep(0.02, 0.22, (ashore + broken) / top); let flat_ = smoothstep(0.42, 0.62, sheltered + 0.3 * (b - 0.5)) * (1.0 - smoothstep(0.04, 0.12, tilt));
    var sand = mix(U.uLand[LAND_BEACH] * (0.86 + 0.28 * c), rubble * 1.05, out.stony);
    sand = mix(sand, mix(U.uLand[LAND_BEACH], U.uLand[LAND_EARTH], 0.55) * (0.62 + 0.24 * c), flat_ * (1.0 - smoothstep(0.10, 0.62, (ashore + 1.6 * broken) / top))) * mix(1.0, 0.70, wash);
    out.colour = mix(mix(out.colour, U.uLand[LAND_STRAW] * (0.84 + 0.32 * d), 2.2 * out.strand * (1.0 - out.strand)), sand, smoothstep(0.12, 0.88, out.strand));
  }
  // What a river keeps bare with its floods: its bed, and beside it all that
  // stands low over the water. On the inside of a bend that is a whole beach
  // of stones, under a steep bank not a step (washed in river-bank.js).
  if (g.river < 60.0 && h > 0.3) {
    // (and whatever has water over it)
    let top = max(0.30 + 0.018 * clamp(g.river, 0.0, 45.0) + 0.5 * (c - 0.5) + 0.3 * (d - 0.5), 0.12 - g.river); let far_ = 1.0 - smoothstep(30.0, 120.0, metres);
    // where it has cut into its bank bare earth hangs over it, not stones
    let bank_ = (g.rel + 0.018) / (max(g.river, 0.0) + 0.15) + 0.22 * (d - 0.5); let near_ = 1.0 - smoothstep(4.0, 12.0, metres);
    // (the edge itself is too narrow for the page, which has how steep it is there)
    // (and a torrent's bed is as steep as it falls)
    let lean_ = tilt - g.fall; let edge_ = smoothstep(-0.45, -0.10, g.rel); let torn_ = max(smoothstep(0.50, 0.95, bank_), smoothstep(0.26, 0.42, lean_) * edge_) * (1.0 - smoothstep(0.9, 2.2, g.rel)) * near_;
    out.colour = mix(out.colour, U.uLand[LAND_EARTH] * (0.62 + 0.4 * d), 0.8 * torn_);
    out.bar = (1.0 - smoothstep(top - 0.10, top + 0.16, g.rel)) * far_ * (1.0 - max(smoothstep(0.15, 0.31, bank_), smoothstep(0.17, 0.32, lean_) * edge_) * near_);
    // (by the sea there is mud, no stones, and little but silt and dead leaves where a wood
    // stands over slow water: pale stones there would line it like a road)
    out.silt = max(1.0 - smoothstep(1.2, 5.0, h), 0.85 * (1.0 - smoothstep(0.0015, 0.009, g.fall)) * smoothstep(0.10, 0.45, g.trees));
    out.colour = mix(out.colour, mix(mix(U.uLand[LAND_PALE], U.uLand[LAND_BEACH], 0.12) * (0.50 + 0.34 * d), U.uLand[LAND_EARTH] * (0.62 + 0.35 * d), 0.85 * out.silt), 0.94 * out.bar);
    out.rock *= 1.0 - out.bar; out.scree *= 1.0 - out.bar;
  }
  // A marsh: sedge, red where moss has the better of it, on black peat, which shows
  // where the water comes and goes.
  if (g.marsh > 0.0) {
    let k = g.marsh; let red = smoothstep(0.46, 0.70, 0.50 * a.w + 0.35 * b + 0.45 * (c - 0.5) + 0.25 * (d - 0.5) + 0.07); let soft = marshRough(metres);
    let sedge = U.uLand[LAND_TURF] * mix(mix(vec3f(0.78, 1.02, 0.62), vec3f(1.16, 1.20, 0.66), c), vec3f(1.62, 1.02, 0.66), 0.75 * red) * (0.80 + 0.40 * d); let peat = U.uLand[LAND_EARTH] * vec3f(0.36, 0.32, 0.28) * (0.8 + 0.4 * d);
    // (under trees little of it is ever green)
    let wood = smoothstep(0.35, 0.80, g.trees); let top = mix(0.05, 0.42, wood); out.mire = k * (1.0 - smoothstep(top - 0.03 - soft, top + 0.05 + 0.30 * wood + soft, g.rel + 0.16 * (d - 0.5) + (0.08 + 0.20 * wood) * (c - 0.5)));
    out.colour = mix(out.colour, mix(sedge, peat, out.mire), k); out.earth = mix(out.earth, peat, k); out.green = mix(out.green, 1.0, k); out.dry *= 1.0 - k; out.heath *= 1.0 - k;
    out.rock *= 1.0 - k; out.scree *= 1.0 - k; out.bar *= 1.0 - k; out.strand *= 1.0 - k;
  }
  return out;
}

// What lies between stones where there is no turf, and the look of running
// water: of a world of minerals only (MINERAL_COVER_WGSL).
fn looseGround(cover: LandCover, ground: f32, grain: f32, lw: ptr<function, array<f32, NEAR_LAYERS>>) { (*lw)[NEAR_SCREE] += ground; }
// path: metres of water the light has come through, down to the bed and back.
// Blue-black in the hills, green further down, dark as tea from some soils; some
// rivers of the lowlands are full of mud, and all of them near the sea. calm:
// that of a lake, where the mud has sunk; not before it is well out from the
// shore, or what a river brings would end in a line. inside: metres from there.
// h: metres over the sea, as its shore counts them: far inland the mouth is not near.
fn runningWater(bed: vec3f, path: f32, up: vec3f, h: f32, calm: f32, inside: f32) -> vec3f {
  // (never the same amount of it from one bank to the other)
  let place = up * U.uPlanetR; let cloud = 0.6 * terrainField(place * 0.0093 + 7.7) + 0.4 * terrainField(place.zxy * 0.031 + 1.9) - 0.5;
  let murk = max(0.85 * smoothstep(0.58, 1.08, terrainField(place * 0.0000137 + 3.3) + 0.30 * (1.0 - smoothstep(60.0, 420.0, h)) + 0.45 * cloud), 1.0 - smoothstep(0.6, 2.8, h));
  let high = smoothstep(60.0, 420.0, h); let still = calm * smoothstep(20.0, 160.0, inside); let muddy = murk * (1.0 - 0.80 * still); let tea = smoothstep(0.40, 0.62, terrainField(place.yzx * 0.000031 + 5.1)) * (1.0 - high) * (1.0 - still);
  let dims = mix(mix(mix(vec3f(0.42, 0.17, 0.22), vec3f(0.60, 0.40, 0.66), still), vec3f(0.42, 0.13, 0.11), high), vec3f(0.34, 0.44, 0.95), tea);
  let shows = mix(mix(mix(vec3f(0.006, 0.018, 0.014), vec3f(0.017, 0.025, 0.015), still), vec3f(0.0030, 0.0100, 0.0120), high), vec3f(0.0085, 0.0070, 0.0030), tea);
  let left = exp(-mix(dims, SILTY_DIMS * mix(1.0 + SILTY_THICK, 1.0, smoothstep(0.5, 2.9, h)), muddy) * path);
  // (at its edge the stones are no darker than the wet ones above it. Further in
  // they wear a brown skin of their own; in the lowlands they lie under mud and weed)
  return bed * mix(vec3f(0.62), mix(vec3f(0.34, 0.33, 0.21), vec3f(0.38, 0.37, 0.28), smoothstep(30.0, 420.0, h)), smoothstep(0.0, 0.7, path)) * left + mix(shows, mix(SILTY_MOUTH, SILTY_SHOWS, smoothstep(0.5, 2.9, h)), muddy) * (1.0 - left);
}
// The water of a marsh is as brown as tea, and green where algae thrive. Where it is
// deep it shows nothing but the sky.
fn marshWater(bed: vec3f, path: f32, up: vec3f) -> vec3f {
  let place = up * U.uPlanetR; let green = smoothstep(0.42, 0.64, 0.6 * terrainField(place * 0.0041 + 2.9) + 0.4 * terrainField(place.zxy * 0.00083 + 6.1));
  let left = exp(-mix(vec3f(0.80, 1.25, 2.7), vec3f(1.45, 0.95, 1.9), green) * path);
  return bed * mix(vec3f(0.62), vec3f(0.44, 0.40, 0.27), smoothstep(0.0, 0.5, path)) * left + mix(vec3f(0.0105, 0.0080, 0.0034), vec3f(0.0085, 0.0140, 0.0052), green) * (1.0 - left);
}
fn seenFromAbove(scan: vec3f, slope: f32) -> vec3f { return scan; }

// The floor of the sea: sand in the bays, weed and dark stone off the rocky
// shores, mud below. The water in front dims it (ocean-wgsl.js); where a pixel
// is too wide for that, the floor is given the look of the water over it.
// lee: how far the land shuts it off from the open sea. There no surf washes
// the sand clean: the flats are mud, green with what grows in it.
fn seaFloor(up: vec3f, n: vec3f, depth: f32, metres: f32, lee: f32) -> vec3f {
  let p = up * U.uPlanetR; let level = max(dot(n, up), 0.05); let tilt = sqrt(max(0.0, 1.0 - level * level)) / level;
  let sheltered = terrainField(p * 0.00071 + 13.6);
  let bend = (terrainField(p.zxy * 0.0046 + 6.1) - 0.5) * (1.0 - smoothstep(45.0, 170.0, metres));
  var b = 0.5; if (!fromOrbit && metres < 90.0) { b = mix(terrainField(p * 0.011 + 3.1 + bend * vec3f(2.6, -2.1, 1.7)), 0.5, smoothstep(22.0, 90.0, metres)); }
  var c = 0.5; if (!fromOrbit) { if (metres < 7.0) { c = mix(terrainField(p.yzx * 0.12 + b * 1.4), 0.5, smoothstep(1.6, 7.0, metres)); } }
  // (weed grows in ragged beds that thin out to all sides)
  if (!fromOrbit) { if (metres < 30.0) { b += 0.42 * (mix(terrainField(p.zxy * 0.037 + 8.3), 0.5, smoothstep(8.0, 30.0, metres)) - 0.5); } }
  let stony = saturate(smoothstep(0.10, 0.30, tilt + 0.2 * (sheltered - 0.5)) + 0.72 * smoothstep(0.50, 0.80, b + 0.42 * (c - 0.5)) * smoothstep(1.0, 6.0, depth));
  let sand = U.uLand[LAND_BEACH] * (0.62 + 0.24 * c) * mix(1.0, 0.72, smoothstep(0.0, 1.5, depth));
  let reef = mix(U.uLand[LAND_DARK], vec3f(0.052, 0.058, 0.026), 0.62) * (0.8 + 0.5 * c);
  let mud = vec3f(0.095, 0.086, 0.062);
  // (sedge stands in the first hand of water, eelgrass from the knee down)
  // (mud lies off the same flats as on the land, landCover's: else the waterline is drawn as with a pen)
  let quiet = max(smoothstep(0.15, 0.65, lee), smoothstep(0.42, 0.62, sheltered + 0.3 * (b - 0.5)) * (1.0 - smoothstep(0.04, 0.12, tilt)) * (1.0 - smoothstep(0.4, 3.2, depth + 1.6 * (b - 0.5) + 1.2 * bend))) * (1.0 - smoothstep(9.0, 22.0, depth));
  let at = depth + 0.9 * (b - 0.5) + 0.5 * bend; let sedge = 1.0 - smoothstep(0.02, 0.34, at);
  // (a meadow of it is thick at its heart and thins out over a hundred paces, with bare
  // hollows in it: a bed cut out with one edge looks like camouflage from the air)
  let meadow = terrainField(p.yzx * 0.0017 + 21.4 + 0.5 * bend);
  let eel = smoothstep(0.45, 2.2, at) * smoothstep(-0.22, 0.62, 1.5 * (meadow - 0.5) + 0.75 * (b - 0.5) + 0.5 * bend + 0.35 * (c - 0.5));
  let silt = mix(mix(U.uLand[LAND_BEACH], U.uLand[LAND_EARTH], 0.52) * (0.44 + 0.22 * c + 0.20 * b), mix(U.uLand[LAND_TURF], U.uLand[LAND_EARTH], 0.45) * 0.62, 0.8 * sedge);
  let floor_ = mix(mix(mix(sand, mix(silt, vec3f(0.040, 0.054, 0.024) * (0.8 + 0.5 * c), 0.78 * eel), quiet), reef, stony), mud, smoothstep(14.0, 70.0, depth) * 0.8);
  let far = smoothstep(3.0, 24.0, metres);
  return mix(floor_, floor_ * exp(-vec3f(0.80, 0.24, 0.19) * depth) + vec3f(0.006, 0.026, 0.036) * (1.0 - exp(-0.3 * depth)), far);
}
`;

// The same for a world where nothing grows and hot springs, acid and dried-up
// lakes have made the ground what it is. Its ten colours stand in the places of
// the living world's: the names below say what each of them is here.
// mineralColourAt in palette.js is this, term by term.
export const MINERAL_COVER_WGSL = /* wgsl */`
${LAND.map(([name], i) => `const LAND_${name.toUpperCase()}: i32 = ${i};`).join('\n')}
const SLIME: i32 = 0; const SULPHUR: i32 = 1; const TUFF: i32 = 2; const OCHRE: i32 = 3; const SILT: i32 = 4;
const RHYOLITE: i32 = 5; const BASALT: i32 = 6; const IRON: i32 = 7; const SALT: i32 = 8; const BROOK: i32 = 9;
struct LandCover {
  colour: vec3f,
  rock: f32, scree: f32, snow: f32,
  green: f32, dry: f32, heath: f32,
  strand: f32, stony: f32,
  high: f32, pale: f32, bar: f32, silt: f32,
  rubble: vec3f, earth: vec3f,
  crust: f32, fine: f32,                // salts that have set hard, and silt
  mire: f32,
}

// The lattice that a noise is made on shows wherever the ground lies along it, as
// rows of squares: these stand turned to it, and to each other, so that nowhere do both.
fn askew(p: vec3f) -> vec3f { return vec3f(dot(p, vec3f(0.36, 0.48, -0.8)), dot(p, vec3f(-0.8, 0.6, 0.0)), dot(p, vec3f(0.48, 0.64, 0.6))); }
fn aslant(p: vec3f) -> vec3f { return vec3f(dot(p, vec3f(0.6, 0.0, 0.8)), dot(p, vec3f(0.48, 0.8, -0.36)), dot(p, vec3f(-0.64, 0.6, 0.48))); }
fn patchy(p: vec3f, k: f32, lift: f32) -> f32 { return 0.5 + 0.66 * (terrainField(askew(p) * k + lift) + terrainField(aslant(p) * (1.31 * k) + lift + 9.0) - 1.0); }
fn away(v: f32, lo: f32, hi: f32, metres: f32) -> f32 { return (v - 0.5) * (1.0 - smoothstep(lo, hi, metres)); }

fn landCover(up: vec3f, n: vec3f, h: f32, g: GroundSample, metres: f32) -> LandCover {
  var out: LandCover; let p = up * U.uPlanetR;
  let level = max(dot(n, up), 0.05); let tilt = sqrt(max(0.0, 1.0 - level * level)) / level; let crease = clamp(g.crease, -1.0, 1.0);
  // realms, countries, belts and districts, and patches down to a few paces; the
  // radius tells one world from the next, as no two are to a metre the same
  let own = fract(U.uPlanetR * vec3f(${OWN.join(', ')})) * 40.0;
  let turned = terrainField(askew(p) * 0.0000137 + own.zxy) - 0.5;
  let shield = terrainField(p * 0.0000031 + own.yzx + turned * vec3f(0.24, -0.24, 0.15)) - 0.5;
  let patch_ = 0.62 * (terrainField(p.yzx * 0.0000078 + shield * vec3f(1.6, -1.3, 1.0) + own.zxy) - 0.5) + 0.5 * turned; let q = patch_ * 1.4;
  let weave = away(terrainField(p.zxy * 0.000019 + q), 10000.0, 26000.0, metres);
  let realm = terrainField(up * 3.1 + own + vec3f(0.9 * shield, 0.13 * patch_ - 0.7 * shield, -shield)) - 0.5; let clime = terrainField(up * 1.27 + own.zxy + vec3f(0.5 * shield, -0.5 * shield, 0.08 * patch_)) - 0.5;
  // seen from space the great provinces tell, and what lies within one hardly
  let afield = smoothstep(1500.0, 6000.0, metres); let tall = afield * (clamp(h / 1500.0, 0.0, 1.6) - 0.5); let province = patch_ * (1.0 - 0.84 * afield); let belt = weave * (1.0 - 0.72 * afield);
  let district = away(terrainField(p.zxy * 0.000071 + weave * 1.7), 2600.0, 7000.0, metres); let vein = away(terrainField(p.yzx * 0.000063 + q + 17.7), 2900.0, 8000.0, metres);
  let a = away(terrainField(askew(p) * 0.00041 + 5.3), 500.0, 1500.0, metres); let e = away(terrainField(aslant(p) * 0.00057 + a * 1.9 + 11.9), 360.0, 1100.0, metres);
  var b = 0.0; if (metres < 420.0) { b = away(patchy(p, 0.0027, a * 1.6), 110.0, 420.0, metres); }
  var c = 0.0; if (!fromOrbit) { if (metres < 45.0) { c = away(patchy(p, 0.017, b * 1.3), 12.0, 45.0, metres); } }
  var d = 0.0; if (!fromOrbit) { if (metres < 9.0) { d = away(terrainField(askew(p) * 0.094 + c * 1.1), 2.0, 9.0, metres); } }
  let broken = b * 0.55 + c * 0.6 + d * 0.45; let far = smoothstep(400.0, 4000.0, metres); let soft = 0.07 * far + 0.05 * afield;
  let worn = 0.48 - 0.22 * tall + 0.5 * clime + 0.8 * realm + 0.8 * province + 0.4 * belt + 0.9 * district + 0.7 * a + 0.45 * broken;
  let iron = 0.38 + 0.22 * smoothstep(350.0, 1300.0, h) + 0.20 * tall - 0.6 * clime - 0.6 * realm + 1.0 * shield + 0.4 * belt + 1.0 * vein + 0.9 * e - 0.4 * broken - 0.08 * crease;
  // ---- the hills: sound tuff and rhyolite, clay where steam has been, and iron
  var hill = mix(U.uLand[TUFF], U.uLand[RHYOLITE], smoothstep(0.28 - soft, 0.60 + soft, worn));
  hill = mix(hill, U.uLand[RHYOLITE] * vec3f(${CLAY.map((v) => v.toFixed(3)).join(', ')}), 0.85 * smoothstep(0.58 - soft, 0.74 + soft, worn) * (1.0 - smoothstep(0.42 - soft, 0.56 + soft, iron)));
  hill = mix(hill, U.uLand[OCHRE], 0.9 * smoothstep(0.46 - soft, 0.60 + soft, iron)); hill = mix(hill, U.uLand[IRON], 0.85 * smoothstep(0.64 - soft, 0.80 + soft, iron));
  hill = mix(hill, U.uLand[BASALT], 0.85 * (1.0 - smoothstep(0.14 - soft, 0.27 + soft, worn)));
  // rain washes the ribs pale and carries the colour down the gullies
  hill = mix(hill, U.uLand[RHYOLITE], 0.24 * max(crease, 0.0)) * ((1.0 - 0.24 * max(-crease, 0.0)) * (1.0 + 0.24 * c));
  // ---- the plains: silt and the salts of dead lakes, sands and flows of basalt
  let low = 1.0 - smoothstep(120.0, 800.0, h); let tract = 0.5 - 0.10 * tall - 0.45 * afield * shield - 0.7 * realm - (0.8 * patch_ - 0.4 * weave) * (1.0 - 0.95 * afield) + 0.8 * vein + 0.35 * a + 0.35 * broken;
  let brine = 0.17 - afield * (0.10 + 0.22 * (1.0 - low)) - 0.5 * shield + 0.4 * province + 0.3 * belt + 0.7 * district + 0.7 * a + 0.5 * broken + 0.50 * low + 0.12 * g.moist;
  var plain = mix(U.uLand[SILT], U.uLand[OCHRE], 0.60 * smoothstep(0.40 - soft, 0.68 + soft, iron)); plain = mix(plain, U.uLand[TUFF], 0.7 * (1.0 - smoothstep(0.30 - soft, 0.52 + soft, worn)));
  let salt = smoothstep(0.60 - soft, 0.67 + soft, brine); let flow = smoothstep(0.56 - soft, 0.68 + soft, tract); let sulphur = smoothstep(0.50 - soft, 0.57 + soft, brine) * (1.0 - smoothstep(0.62 - soft, 0.68 + soft, brine));
  plain = mix(plain, U.uLand[SULPHUR], (0.8 - 0.4 * far) * sulphur); plain = mix(plain, U.uLand[SALT], 0.9 * salt); plain = mix(plain, U.uLand[BASALT], 0.92 * flow);
  // a river spreads dark sand over its valley, wide here and hardly any there (further off than
  // 200 m nobody can tell where it is), and slime keeps to the wet beside it
  let river = min(g.river, 9000.0); let spread = (1.0 - smoothstep(0.20, 1.0, river / (95.0 + 190.0 * clamp(0.5 + 1.7 * e + 0.9 * b, 0.0, 1.0)) + 0.9 * broken)) * (1.0 - far); let slime = 1.0 - smoothstep(6.0, 34.0, river + 40.0 * broken + metres * 0.5);
  plain = mix(plain, mix(U.uLand[BASALT], U.uLand[SILT], clamp(0.30 + 0.9 * b + 0.5 * c, 0.0, 0.8)), 0.8 * spread); plain = mix(plain, U.uLand[SLIME], 0.8 * slime);
  // (from far off nothing tells hills from plains but how high the country is)
  let hills = mix(smoothstep(0.05, 0.20, tilt + 0.10 * broken), 0.25 + 0.65 * smoothstep(150.0, 1500.0, h), far); out.colour = mix(plain, hill, hills);
  out.crust = (1.0 - hills) * max(salt, 0.8 * sulphur) * (1.0 - flow) * (1.0 - spread) * (1.0 - slime); out.fine = (1.0 - hills) * (1.0 - 0.8 * max(flow, spread)); out.earth = out.colour;
  // ---- rock, in beds that lie tilted and bent
  let afar = smoothstep(110.0, 420.0, metres); out.rock = max(smoothstep(0.66, 1.02, tilt + 0.5 * broken), mix(smoothstep(0.44, 0.78, g.rock * 0.8 + 0.6 * broken), 0.6 * g.rock, afar));
  let dip = 700.0 * (terrainField(p * 0.000043 + 2.7) - 0.5) + 170.0 * a + 46.0 * b; let bed = (h + dip + dot(p, vec3f(0.031, -0.022, 0.026))) * 0.0061;
  let kind = away(terrainField(vec3f(bed, a * 1.7, 4.1)), 45.0, 170.0, metres) + 0.5; out.pale = smoothstep(0.30, 0.62, kind);
  let beds = mix(mix(U.uLand[BASALT], U.uLand[RHYOLITE], out.pale), U.uLand[IRON], 0.8 * smoothstep(0.55, 0.75, iron)) * (0.62 + 0.3 * kind);
  out.colour = mix(out.colour, beds, 0.8 * out.rock); out.rubble = mix(beds, out.earth, 0.45);
  // ---- dust, in streaks as long as the winds that laid them
  if (afield > 0.0) {
    let lie = dot(p, vec3f(0.30, 1.0, -0.22)) * 0.0000155 + shield * 1.1 + realm * 1.6; let blown = afield * smoothstep(-0.10, 0.14, 0.7 * clime - realm - 0.4 * tall);
    let streak = away(terrainField(vec3f(up.x * 6.3 + own.x, lie, up.z * 6.3 + own.z)), 12000.0, 32000.0, metres) + 0.6 * away(terrainField(vec3f(up.x * 13.0 + own.y, lie * 2.6 + 7.1, up.z * 13.0 + own.x)), 4500.0, 12000.0, metres);
    out.colour = mix(out.colour, U.uLand[SILT], 0.42 * blown * smoothstep(0.06, 0.36, streak)) * (1.0 - 0.18 * blown * smoothstep(0.06, 0.36, -streak));
  }
  out.scree = (1.0 - out.rock) * smoothstep(0.34, 0.62, tilt + 0.3 * broken);
  // ---- shores: rings of salt, sulphur and iron where the water has stood
  if (h < 14.0) {
    let ring = h + broken * 4.0; let flat = (1.0 - smoothstep(0.25, 0.5, tilt)) * min(1.0, 160.0 / metres);
    let yellow = 1.0 - smoothstep(3.2, 5.0, ring); let white = 1.0 - smoothstep(1.6, 2.6, ring);
    out.colour = mix(mix(mix(out.colour, U.uLand[IRON], 0.75 * flat * (1.0 - smoothstep(6.0, 11.0, ring))), U.uLand[SULPHUR], flat * yellow), U.uLand[SALT], flat * white);
    out.strand = flat * yellow; out.stony = 0.25; out.crust = max(out.crust, flat * yellow); out.earth = out.colour;
  }
  // what a river lays beside itself: dark sand, and iron along the water
  if (g.river < 30.0) {
    out.bar = (1.0 - smoothstep(4.0, 26.0, g.river)) * (1.0 - smoothstep(0.12, 0.45, tilt)) * (1.0 - smoothstep(12.0, 55.0, metres));
    out.colour = mix(mix(out.colour, U.uLand[BASALT], 0.6 * out.bar), U.uLand[IRON], 0.8 * out.bar * (1.0 - smoothstep(1.0, 4.0, g.river)));
    out.rock *= 1.0 - out.bar; out.scree *= 1.0 - out.bar; out.crust *= 1.0 - out.bar;
  }
  return out;
}

// Crusts lie unbroken; silt has dried smooth, or there is grit on it; and what
// the hills shed is grit all over, with stones in the slack of it.
fn looseGround(cover: LandCover, ground: f32, grain: f32, lw: ptr<function, array<f32, NEAR_LAYERS>>) {
  let bar = ground * cover.bar; let crust = (ground - bar) * cover.crust; let rest = ground - bar - crust;
  let grit = mix(0.80, 0.30, cover.fine) + (0.5 - 0.3 * cover.fine) * (smoothstep(0.35, 0.65, grain) - 0.5);
  (*lw)[NEAR_SNOW] += crust; (*lw)[NEAR_SCREE] += rest * grit; (*lw)[NEAR_WET_SAND] += rest * (1.0 - grit);
  let silt = smoothstep(0.42, 0.80, grain); (*lw)[NEAR_SHINGLE] += bar * (1.0 - silt); (*lw)[NEAR_WET_SAND] += bar * silt;
}

// The scans of country seen from the air have moss and soil between their slabs:
// only their light and dark is of use here, and on level ground little of that.
fn seenFromAbove(scan: vec3f, slope: f32) -> vec3f {
  return mix(vec3f(1.0), mix(vec3f(dot(scan, vec3f(0.2126, 0.7152, 0.0722))), scan, 0.15), mix(0.3, 1.0, smoothstep(0.004, 0.05, slope)));
}

// Acid water keeps the iron and the sulphur it has taken from the rock: clear
// over the stones of a shallow, and soon as dark as wine or oil.
fn marshWater(bed: vec3f, path: f32, up: vec3f) -> vec3f { return mix(bed * 0.6 * exp(-U.uSeaAbsorption * path), U.uLand[SLIME] * 0.22, 1.0 - exp(-1.6 * path)); }
fn runningWater(bed: vec3f, path: f32, up: vec3f, h: f32, calm: f32, inside: f32) -> vec3f {
  let deep = 1.0 - exp(-0.3 * path);
  return mix(bed * 0.72 * exp(-U.uSeaAbsorption * (2.0 + 9.0 * deep)), U.uLand[BROOK] * 0.62, smoothstep(0.15, 0.95, deep));
}

// The floor of its lakes: salt has set on it, then sulphur, then iron.
fn seaFloor(up: vec3f, n: vec3f, depth: f32, metres: f32, lee: f32) -> vec3f {
  let p = up * U.uPlanetR;
  var b = 0.5; if (!fromOrbit && metres < 90.0) { b = mix(terrainField(p * 0.011 + 3.1), 0.5, smoothstep(22.0, 90.0, metres)); }
  var c = 0.5; if (!fromOrbit) { if (metres < 7.0) { c = mix(terrainField(p.yzx * 0.12 + b * 1.4), 0.5, smoothstep(1.6, 7.0, metres)); } }
  let at = depth + 5.0 * (b - 0.5) + 1.6 * (c - 0.5);
  let floor_ = mix(mix(U.uLand[SALT] * 0.72, U.uLand[SULPHUR] * 0.8, smoothstep(0.8, 2.6, at)), U.uLand[IRON] * (0.7 + 0.6 * c), smoothstep(3.0, 9.0, at));
  let far = smoothstep(3.0, 24.0, metres);
  return mix(floor_, floor_ * exp(-U.uSeaAbsorption * (2.2 * depth)) + U.uLand[BROOK] * 0.5 * (1.0 - exp(-0.3 * depth)), far);
}
`;
