// Reading the charts that CloudRelief keeps: how high the clouds stand round the
// place below the eye. Square charts lie inside each other, each with cells twice
// as wide as those of the one within. The cells are fixed in the frame of the wind,
// so a cloud keeps its shape however the eye moves: the charts scroll over them.
export const reliefSide = 2048;
export const reliefRings = 4;
// Metres across a cell of the innermost chart.
export const reliefCell = 250;
// The charts of the highest tops begin with blocks of so many cells.
export const reachBlock = 4;
export const reachLevels = 7;
// How far inside the outline of a cloud, or outside, its cells tell apart, metres.
export const reliefEdge = 400;
// Metres above the shell between which the clouds go over from their charts to whole
// columns, and from where on no chart is kept.
export const reliefHeights = [1.4e5, 3.2e5];
export const reliefCeiling = 4.2e5;
// Metres above their base, in the air of the home world, over which only towers are left.
const towerFoot = ['4200.0', '6400.0'];

// A chart is the stereographic view of the sphere from the point opposite its
// middle: true to shape, and neither way needs an angle.
export const reliefFrameWGSL = side => /* wgsl */`
struct ReliefChart {
  east: vec3f,
  layer: f32,
  north: vec3f,
  cell: f32,
  up: vec3f,
  ready: f32,
  first: vec2f, // the cell in the corner of the part that is in store
  spare: vec2f,
}


// Cells from the middle of a chart to where this direction meets it, and back.
fn chartPlace(chart: ReliefChart, u: vec3f) -> vec2f {
  return vec2f(dot(u, chart.east), dot(u, chart.north))
    * (2.0 * U.uShellBase / (chart.cell * (1.0 + dot(u, chart.up))));
}
fn chartDirection(chart: ReliefChart, cells: vec2f) -> vec3f {
  let xy = cells * (0.5 * chart.cell / U.uShellBase);
  let s = dot(xy, xy);
  return ((1.0 - s) * chart.up + 2.0 * (xy.x * chart.east + xy.y * chart.north)) / (1.0 + s);
}
// Cells passed per metre when moving along the tangent t at u.
fn chartCourse(chart: ReliefChart, u: vec3f, t: vec3f) -> vec2f {
  let k = 1.0 / (1.0 + dot(u, chart.up));
  let along = vec2f(dot(t, chart.east), dot(t, chart.north));
  let at = vec2f(dot(u, chart.east), dot(u, chart.north));
  return (along - at * (dot(t, chart.up) * k)) * (2.0 * k / chart.cell);
}
// Cells from there to the nearest border of what is in store, below zero outside.
fn chartRoom(chart: ReliefChart, cells: vec2f) -> f32 {
  let room = min(cells - chart.first, chart.first + ${side} - cells);
  return min(room.x, room.y);
}
// The cell in store at a texel of a texture with this many cells to the texel.
fn chartCell(chart: ReliefChart, texel: vec2f, size: f32) -> vec2f {
  let at = texel * size - chart.first;
  return chart.first + at - ${side} * floor(at / ${side});
}
`;

// first: the binding of the charts of the tops. The light on them, the highest tops,
// the frames of the charts and what floats above them follow.
export const reliefLookupWGSL = first => /* wgsl */`
${reliefFrameWGSL('reliefWidth()')}
@group(0) @binding(${first}) var tRelief: texture_2d_array<f32>;
@group(0) @binding(${first + 1}) var tReliefSun: texture_2d_array<f32>;
@group(0) @binding(${first + 2}) var tReliefReach: texture_2d_array<f32>;
@group(0) @binding(${first + 3}) var<storage, read> reliefCharts: array<ReliefChart, ${reliefRings}>;
@group(0) @binding(${first + 4}) var tReliefVeil: texture_2d_array<f32>;

// The finest chart that shows a place this wide and holds it, its cells from the
// middle there, and how far the next one has taken over, for a wider place or at
// the border.
struct ReliefSpot { ring: i32, share: f32, cells: vec2f }
fn reliefWidth() -> f32 { return 2.0 * f32(textureDimensions(tReliefSun).x); }
fn reliefSpot(u: vec3f, width: f32) -> ReliefSpot {
  let fit = clamp(log2(max(width, 1.0) / ${reliefCell}.0) + 0.2, 0.0, ${reliefRings - 1}.0);
  let first = i32(floor(fit));
  for (var ring = first; ring < ${reliefRings}; ring++) {
    let chart = reliefCharts[ring];
    if (chart.ready == 0.0 || dot(u, chart.up) < 0.0) { continue; }
    let cells = chartPlace(chart, u);
    let room = chartRoom(chart, cells);
    if (room > 4.0) {
      return ReliefSpot(ring, max(1.0 - smoothstep(4.0, 0.06 * reliefWidth(), room),
        select(0.0, smoothstep(0.6, 1.0, fract(fit)), ring == first)), cells);
    }
  }
  return ReliefSpot(-1, 0.0, vec2f(0.0));
}
fn reliefTexel(tex: texture_2d_array<f32>, ring: i32, cells: vec2f) -> vec4f {
  return textureSampleLevel(tex, sNoise, cells / reliefWidth(), i32(reliefCharts[ring].layer), 0.0);
}
// The same from both charts that share a spot at u, so many metres to the side.
fn reliefShared(tex: texture_2d_array<f32>, spot: ReliefSpot, u: vec3f, push: vec3f) -> vec4f {
  let here = reliefTexel(tex, spot.ring, spot.cells + chartCourse(reliefCharts[spot.ring], u, push));
  if (spot.share <= 0.0 || spot.ring >= ${reliefRings - 1}) { return here; }
  let wider = reliefCharts[spot.ring + 1];
  return mix(here, reliefTexel(tex, spot.ring + 1, chartPlace(wider, u) + chartCourse(wider, u, push)), spot.share);
}
`;

export const reliefTextures = {
  26: { uniform: 'tRelief', kind: '2d' },
  27: { uniform: 'tReliefSun', kind: '2d' },
  28: { uniform: 'tReliefReach', kind: '2d' },
  29: { uniform: 'tReliefCharts', kind: 'buffer' },
  30: { uniform: 'tReliefVeil', kind: '2d' },
};

// The remote clouds as the cloud pass draws them: a ray goes down through the charts
// until it meets one, and the charts say what stands between that place and a star.
export const reliefViewWGSL = /* wgsl */`
// The lumps that vapourInColumn() gives the skin of a cloud.
fn reliefFolds(q: vec3f, width: f32) -> f32 {
  if (width > 920.0) { return 0.0; }
  let fold = textureSampleLevel(uDetailNoise, sDetailNoise, cloudRotate2(q) / 4230.0, thermalLod(width, 3020.0));
  return (500.0 * churn(fold) + 180.0 * (fold.r - 0.5) + 84.0 * (fold.a - 0.46)) * (1.0 - smoothstep(325.0, 920.0, width));
}

struct ReliefPlace {
  field: f32,  // metres inside the cloud
  height: f32, // above the shell base
  texel: vec4f,
  spot: ReliefSpot,
}
fn reliefAt(q: vec3f, width: f32) -> ReliefPlace {
  let r = length(q);
  let u = q / r;
  var place = ReliefPlace(-1200.0, r - U.uShellBase, vec4f(0.0, -400.0, 0.0, 0.0), reliefSpot(u, width));
  if (place.spot.ring < 0) { return place; }
  place.texel = reliefShared(tRelief, place.spot, u, vec3f(0.0));
  // A chart knows one outline for the whole height of a cloud. Below its head the
  // sides are worn into billows, or they would hang down like curtains.
  // Up where only towers reach, the air beside them has to be worn in the same way, or
  // each cell of the chart would stand there as a pillar of its own.
  let under = place.texel.x - place.height;
  let tall = smoothstep(${towerFoot[0]}, ${towerFoot[1]}, place.height * 11000.0 / U.uShellDepth);
  let side = max(tall, smoothstep(100.0, 900.0, under) * step(-300.0, place.texel.y));
  if (side > 0.0) {
    let billow = textureSampleLevel(uDetailNoise, sDetailNoise, cloudRotate2(q) / 16800.0, thermalLod(width, 8400.0));
    let lump = textureSampleLevel(uDetailNoise, sDetailNoise, cloudRotate1(q) / 6100.0, thermalLod(width, 3000.0));
    let push = (billow.gbr - 0.495) * (2900.0 * max(tall, smoothstep(250.0, 2400.0, under))) + (lump.brg - 0.495) * (1700.0 * side);
    place.texel = reliefShared(tRelief, place.spot, u, push - u * dot(push, u));
  }
  place.field = min(place.texel.y, 0.75 * (place.texel.x - place.height));
  return place;
}

// How much of the light of a star passes over the clouds to a place, how much of the sky
// the clouds round about leave open there, and what a shield above lets through of both.
fn reliefLit(q: vec3f, star: vec3f, second: f32, width: f32, ahead: f32) -> vec3f {
  let v = q + star * ahead;
  let r = length(v);
  let u = v / r;
  let spot = reliefSpot(u, width);
  if (spot.ring < 0) { return vec3f(1.0); }
  let line = reliefShared(tReliefSun, spot, u, vec3f(0.0));
  let soft = 90.0 + 0.22 * reliefCharts[spot.ring].cell;
  let h = length(q) - U.uShellBase;
  let over = max(0.0, line.z - line.w * h);
  // A shield that floats above lengthens the way of the light by its own depth. A tower
  // comes out of its shade little by little.
  let high = dot(u, star);
  let shield = reliefTexel(tReliefVeil, spot.ring, spot.cells);
  let shaded = smoothstep(-150.0, 700.0, shield.y - h);
  var thin = 0.0;
  if (shaded > 0.0) {
    let above = v + star * (max(shield.y - h, 0.0) / max(high, 0.14));
    let place = reliefSpot(normalize(above), width);
    if (place.ring >= 0) { thin = shaded * reliefTexel(tReliefVeil, place.ring, place.cells).x / max(high, 0.25); }
  }
  return vec3f(smoothstep(-soft, soft, r - U.uShellBase - mix(line.x, line.y, second)), exp(-over / 1900.0), 1.0 / (1.0 + 0.073 * thin));
}

// Cosine between the face of a cloud and the way to a star. here: the field there.
fn reliefLean(q: vec3f, star: vec3f, here: f32, reach: f32, width: f32) -> f32 {
  let ahead = q + star * reach;
  let there = reliefAt(ahead, width).field + reliefFolds(ahead, width);
  return clamp((here - there) / (0.75 * reach), -1.0, 1.0);
}

// The raised sheet over a place: its optical depth and height, the ice above it.
fn veilAt(q: vec3f, width: f32) -> vec4f {
  let u = normalize(q);
  let spot = reliefSpot(u, width);
  if (spot.ring < 0) { return vec4f(0.0); }
  return reliefShared(tReliefVeil, spot, u, vec3f(0.0));
}
// How much more light than the level sheet its swells and ripples take, or less.
fn sheetTurn(q: vec3f, star: vec3f, w: Column, width: f32) -> f32 {
  let up = normalize(q);
  let high = max(dot(up, star), 0.0);
  let level = star - up * dot(up, star);
  let run = max(length(level), 0.05);
  // The top of a storm is known by its shape, down to its smaller heads.
  let storm = stormShare(w);
  let pace = mix(max(2600.0, 3.0 * width), max(mix(700.0, 500.0, gTufts), 1.4 * width), storm);
  let step = max(420.0, 1.1 * width);
  let here = veilAt(q, width).y;
  let swell = (veilAt(q + level * (pace / run), width).y - here) / pace;
  let ripple = (reliefFolds(q + level * (step / run), width) - reliefFolds(q, width)) / step;
  // Under a high star the light goes round in the hollows more than the plain slope
  // tells. Without that a wide shield would be one even white.
  let depth = 1.0 + 2.0 * shieldShare(w) * (1.0 - storm) * smoothstep(0.25, 0.8, high);
  let most = mix(0.6, 1.6, storm);
  let slope = clamp(mix(depth, mix(2.6, 1.3, gTufts), storm) * (swell + mix(0.55, 0.14 + 0.26 * gTufts, shieldShare(w)) * (1.0 - storm) * ripple), -most, most);
  let turned = clamp(0.5 + 0.5 * (high - slope * run) / max(high, 0.14), 0.25, 1.6);
  if (storm <= 0.0) { return turned; }
  // Its heads throw their shadows across it.
  let away = vec2f(max(2600.0, 3.0 * pace), max(7000.0, 7.0 * pace));
  let over = vec2f(veilAt(q + level * (away.x / run), width).y, veilAt(q + level * (away.y / run), width).y) - here - away * (high / run);
  let shade = smoothstep(vec2f(-40.0), vec2f(260.0, 420.0), over);
  let face = max(0.0, high - slope * run) / sqrt(1.0 + slope * slope);
  // It is of ice and thin for its width. The light comes through to its far side, and from
  // afar none of it is dark but where a tower stands in the way.
  let wide = smoothstep(200.0, 700.0, width);
  let lit = mix(turned, clamp((0.12 * high + 0.88 * face) / max(high, 0.14), mix(0.1, 0.5, wide), 2.0) * (1.0 - mix(0.75, 0.4, wide) * max(shade.x, shade.y)), storm);
  // The charts are too coarse for the single heads that break through it.
  let single = storm * smoothstep(0.03, 0.3, gTufts) * (1.0 - smoothstep(200.0, 420.0, width));
  if (single <= 0.0) { return lit; }
  let tropo = U.uShellDepth / 11000.0;
  let near = max(380.0, 1.2 * width);
  let far = vec2f(3.0, 7.0) * near;
  let offsets = vec4f(0.0, near, far);
  var crest = vec4f(0.0);
  for (var k = 0; k < 4; k++) {
    crest[k] = shieldAt(q + level * (offsets[k] / run), w, width).crest;
  }
  let next = (crest.y - crest.x) * tropo / near;
  let tilt = clamp(1.25 * next, -1.8, 1.8);
  let stands = (crest.zw - crest.x) * tropo - far * (high / run);
  let dark = smoothstep(vec2f(-60.0), vec2f(180.0, 260.0), stands);
  return mix(lit, clamp((0.18 * high + 0.82 * max(0.0, high - tilt * run) / sqrt(1.0 + tilt * tilt)) / max(high, 0.14), 0.12, 2.0) * (1.0 - 0.6 * max(dark.x, dark.y)), single);
}
// A shield lies flat and has less of the light than the sides of a heap. The light that
// went astray in it follows its slopes too, from one mile to the next.
const STORM_SHINE: f32 = 0.42;
fn stormShine(turned: f32) -> f32 {
  let share = clamp(turned / 0.78, 0.05, 1.6);
  return STORM_SHINE * mix(sqrt(share), max(0.3, share), smoothstep(0.03, 0.3, gTufts));
}
// Its lumps hold more water than the hollows between them. Under a high star that is
// all there is to see of them. The ice of a shield is nearly smooth.
fn sheetLumps(folds: f32, shield: f32) -> f32 { return exp2((1.4 - 0.95 * shield * (1.0 - gTufts)) * clamp(folds / 170.0, -1.2, 1.2)); }

// Light from a place in a remote cloud. d: how much water is there.
fn remoteMoment(rd: vec3f, ts: f32, d: f32) -> vec3f {
  let p = U.uCameraLocal + rd * ts;
  let q = U.uCloudMat * p;
  let compact = min(1.0, U.uShellDepth / 7000.0);
  let grain = momentWidth(ts);
  let filtered = grain.y;
  let w = thermalWeather(q);
  var lamps = lampsAt(p, w);
  let bare = lamps;
  let even = pavedPart(q, ts, w);
  var plain = vec3f(0.0);
  if (even > 0.0) {
    let v = q + normalize(q) * (420.0 * compact);
    let past = 1.3 * reliefCharts[0].cell;
    let field = reliefLit(v, lamps.sunward, 0.0, filtered, past);
    var other = field;
    if (lamps.apart) { other = reliefLit(v, lamps.other, 1.0, filtered, past); }
    plain = pavedLit(rd, ts, d, filtered, w, vec4f(90.0 * (1.0 - field.x), 90.0 * (1.0 - other.x), field.y, field.z));
    if (even >= 1.0) { return plain; }
  }
  let relief = reliefAt(q, filtered);
  let cell = reliefCharts[max(relief.spot.ring, 0)].cell;
  // The charts do not hold what floats over the clouds, nor the shield that lies on
  // the highest of them. A tower that stands out of it shows its sides. Its crest is
  // lit like the shield, or a line would run along it.
  let above = (relief.height - w.bounds.x) * 11000.0 / U.uShellDepth;
  var tower = smoothstep(-300.0, 100.0, relief.texel.y) * smoothstep(0.0, 500.0, relief.texel.x - relief.height);
  var aloft = smoothstep(150.0, 900.0, relief.height - relief.texel.x);
  // Close enough to tell, the cloud itself says which of them it is. The cells of the
  // chart would cut the one out of the other like paper.
  let told = 1.0 - smoothstep(75.0, 142.0, filtered);
  var within = 0.0;
  // (the heads that break through a shield are clouds like any other)
  var heads = 0.0;
  if (told > 0.0) {
    gTufts = 0.0;
    within = thermalShape(q, w, filtered);
    heads = told * smoothstep(0.3, 0.8, gTufts) * stormShare(w);
    tower = mix(tower, 1.0 - gAfloat, told);
    aloft = mix(aloft, gAfloat, told);
  }
  let raised = sheetShare(above, w) * shieldShare(w) * (1.0 - tower);
  let floats = max(aloft, raised);
  let sheet = max(aloft * (1.0 - smoothstep(855.0, 1870.0, abs(above - w.layers.w))), raised);
  let clear = normalize(q) * (300.0 * floats);
  // From below it is seen by the light that comes through all of its water.
  let zenith = normalize(q);
  let below = smoothstep(-0.04, 0.05, dot(U.uCloudMat * rd, zenith));
  let under = raised * below;
  var deep = 0.0;
  // Where a ray stops in the soft water of a sheet is chance. The light is taken at the
  // same depth under its face for all of them, or it would boil.
  var seat = q;
  if (sheet > 0.01) {
    let layer = raisedAt(q, w.layers.w, w, vec3f(0.0), 0.5, filtered);
    let level = (layer.middle + mix(0.4, -0.5, below) * layer.half) * U.uShellDepth / 11000.0;
    seat = mix(q, zenith * (U.uShellBase + w.bounds.x + level), sheet);
    // (its heads are full cloud where one can tell them apart, which the chart cannot)
    deep = veilAt(q, filtered).x * (1.0 + 2.4 * gTufts * tuftsSeen(filtered));
  }
  // Under a low sun a shield is dark a few steps below its face. Measured from where
  // each ray happens to stop in that soft water, the light would draw their lattice.
  let detail = told * max(1.0 - raised + under, heads);
  let deck = deckShare(w) * (1.0 - floats);
  let reach = max(min(1150.0, 193.0 + 1.24 * filtered) * compact, 0.8 * cell) * (1.0 + 0.5 * deck);
  let folds = reliefFolds(q, filtered);
  let here = relief.field + folds;
  // A thick cloud is as bright as its face is turned to the light. The folds that a
  // wide pixel no longer shows take some of it away as well.
  let far = smoothstep(15000.0, 60000.0, ts);
  var belly = 1.0;
  if (floats > 0.0 && sheet > 0.01 && w.storm > 0.0) {
    let height = (above - w.layers.w - gShield.crest) / gShield.half + 1.0;
    belly = 1.0 - 0.6 * (1.0 - below) * smoothstep(3.0, 12.0, deep) * (1.0 - smoothstep(-1.0, 0.3, height));
  }
  // Sample the same relief for both stars. When they lie together, the
  // second inherits the first star's slope, lighting and visibility.
  let open = lamps.solar;
  let past = max(1100.0 * compact, 1.3 * cell);
  var slopes = vec2f(0.0);
  var faces = vec2f(0.0);
  var field = vec3f(0.0);
  var other = vec3f(0.0);
  for (var k = 0; k < select(1, 2, lamps.apart); k++) {
    let toward = select(lamps.sunward, lamps.other, k == 1);
    let slope = reliefLean(q, toward, here, reach, filtered);
    var turned = 0.86 * (0.24 + 0.82 * sat(slope + 0.08));
    if (floats > 0.0) { turned = mix(turned, 0.78 * belly * sheetTurn(q, toward, w, filtered), floats); }
    slopes[k] = slope;
    faces[k] = turned;
    let sample = reliefLit(seat + clear, toward, f32(k), filtered, past);
    if (k == 0) { field = sample; } else { other = sample; }
  }
  if (!lamps.apart) { slopes.y = slopes.x; faces.y = faces.x; other = field; }
  let lean = slopes.x;
  let lean2 = slopes.y;
  let faced = faces.x;
  let shine = mix(1.0, stormShine(faced), floats * stormShare(w));
  lamps.solar *= mix(mix(1.0, faced, far), faced * mix(1.282, 1.0, far), floats);
  lamps.extra *= mix(mix(1.0, faces.y, far), faces.y * mix(1.282, 1.0, far), floats);
  var way = Way(0.0, 0.0, 0.0, 0.0, 0.0, 0.0, BOTTOMLESS);
  let sun = field.x;
  let sun2 = other.x;
  let through = other.z;
  // (the shield itself stands in the open)
  lamps.solar *= mix(field.z, 1.0, floats);
  lamps.extra *= mix(through, 1.0, floats);
  if (detail < 1.0) {
    let face = smoothstep(-0.49, 1.02, lean);
    way.tau = mix(0.65 + 9.0 * (1.0 - face), 1.3 + under * deep / max(dot(lamps.sunward, zenith), 0.2), floats);
    way.tau2 = way.tau;
    way.sky = mix(0.5 + 0.5 * face, 0.9 * exp(-0.33 * under * deep), floats);
  }
  if (detail > 0.0) {
    // Estimate where the view entered before probing towards the star.
    let surface = mix(q - (U.uCloudMat * rd) * min(max(0.0, within - 35.0), 0.11 * grain.x), seat, sheet * (1.0 - smoothstep(0.0, 0.25, heads)));
    // To the sky, to the star and to the other one. (A call is written out wherever it
    // stands, and this one is long: in a loop there is one of it, not three.)
    let ways = select(1, select(2, 3, lamps.apart), lamps.day);
    for (var k = 0; k < ways; k++) {
      let toward = select(select(lamps.sunward, lamps.other, k == 2), normalize(surface), k == 0);
      let cone = lightCone(surface, toward, w, d, select(max(filtered, 80.0 * deck), filtered, k == 2));
      if (k == 0) { way.sky = mix(way.sky, exp(-0.13 * cone), detail); continue; }
      if (k == 1) { way.tau = mix(way.tau, cone, detail); }
      way.tau2 = mix(way.tau2, cone, detail);
    }
  }
  way.tau += 90.0 * (1.0 - sun);
  way.tau2 += 90.0 * (1.0 - sun2);
  way.sky *= field.y * mix(0.25 + 0.75 * field.z, 1.0, floats);
  way.open = way.sky;
  // What shallow cloud does not give back goes on to the ground.
  let slab = mix(max(0.0, relief.texel.x - w.bounds.x - 200.0 * compact) * sat(0.5 + relief.texel.y / 800.0), 4000.0 * compact, floats);
  var whole = mix(1.0, 1.06 * slab / (slab + 420.0 * compact), smoothstep(15000.0, 90000.0, ts));
  // All that is out of the shade of the towers has only the glow of the shield, or a
  // bright line would run round each of them.
  let sight = abs(dot(U.uCloudMat * rd, zenith));
  let star = max(dot(lamps.sunward, zenith), 0.0);
  if (sheet > 0.01) {
    let lower = smoothstep(-300.0, 300.0, relief.texel.y);
    let depth = deep * sheetLumps(folds, shieldShare(w));
    let sheen = mix(raisedGlow(depth, w, lower, sight + star), shieldGlow(deep, max(sight, 0.12), star, 0.14 + 0.46 * lower), stormShare(w));
    whole *= mix(1.0, sheen, sat(2.5 * sheet) * (1.0 - below));
  }
  // From afar a sheet shows where it is deep and where it is shallow, more than its shape.
  let afar = smoothstep(40000.0, 140000.0, ts) * (1.0 - floats);
  if (afar > 0.0) { whole *= mix(1.0, deckShine(q, filtered), afar); }
  // Where clouds stand close together their sunny sides light the shady ones, and the
  // gaps between them are pale, not dark.
  // One that stands alone has only the sky to light its lee, and so has every one under
  // a low sun, which the clouds in front keep from the gaps.
  let crowd = smoothstep(0.3, 0.95, min(1.0, w.bounds.w)) * (1.0 - floats) * smoothstep(40000.0, 170000.0, ts)
    * smoothstep(0.12, 0.6, dot(lamps.sunward, zenith));
  // A tower has the bright clouds round its foot for the lower half of its sky.
  let aloof = smoothstep(1800.0, 5200.0, (relief.height - w.bounds.x) * 11000.0 / U.uShellDepth) * (1.0 - floats)
    * min(1.0, w.bounds.w) * smoothstep(0.12, 0.6, dot(lamps.sunward, zenith));
  let lent = open * field.z * (max(LENT * crowd, 0.11 * aloof) * (1.0 - sun * sat(1.1 * faced)));
  // (from high up its faces are those of whole heaps, and the knobs on them run together)
  gFacing = mix(3.25 * vec2f(lean, lean2), vec2f(3.28), max(far, floats));
  gTone = mix(TOWER_TONE, mix(SHEET_TONE, vec4f(0.4, 2.2, 0.85, 0.8), smoothstep(13000.0, 26000.0, ts)), deck);
  let lit = litCloud(rd, p, filtered, d, w, lamps, way) + lent * U.uCloudTint;
  return mix(whole * shine * skyHue(mix(drawnOut(ts, bare, lit, 1.0 - floats), lit, deck), bare), plain, even);
}
const LENT: f32 = 0.13;
// How bright a cloud is for its depth, against the deepest. More than deckLit() makes of
// it: that one has the light of the faces in its cover as well.
fn deckShine(q: vec3f, width: f32) -> f32 {
  let deck = deckAt(q, deckWeather(q), width);
  // (that one places the smaller clouds otherwise. Where it has none it says nothing of these)
  return mix(1.0, clamp(pow(1.16 * deckAlbedo(deck.tau, 0.6), 1.8), 0.5, 1.35), deck.cover);
}

// Thin layers above the clouds, as the ray crosses them: a raised sheet and the ice.
struct Veil { light: vec3f, opacity: f32, range: f32 }
fn veilTexel(p: vec3f, t: f32) -> vec4f { return veilAt(U.uCloudMat * p, t * U.uPixelAngle); }
fn iceVeil(rd: vec3f) -> Veil {
  let t = shellHits(U.uCameraLocal, rd, U.uShellTop + 0.255 * U.uShellDepth).x;
  if (t <= 0.0) { return Veil(vec3f(0.0), 0.0, 0.0); }
  let p = U.uCameraLocal + rd * t;
  let optical = veilTexel(p, t).z / max(abs(dot(rd, normalize(p))), 0.1);
  if (optical < 0.001) { return Veil(vec3f(0.0), 0.0, t); }
  return Veil(iceLight(rd, p), 1.0 - exp(-1.28 * optical), t);
}
fn sheetVeil(rd: vec3f, t0: f32, lower: f32) -> Veil {
  let ro = U.uCameraLocal;
  let height = veilTexel(ro + rd * t0, t0).y;
  var t = shellHits(ro, rd, U.uShellBase + height).x;
  var p = ro + rd * t;
  let found = veilTexel(p, t);
  t = shellHits(ro, rd, U.uShellBase + found.y).x;
  if (t <= 0.0 || found.x < 0.002) { return Veil(vec3f(0.0), 0.0, t0); }
  p = ro + rd * t;
  let width = t * U.uPixelAngle;
  let slant = max(abs(dot(rd, normalize(p))), 0.12);
  let q = U.uCloudMat * p;
  let w = thermalWeather(q);
  let shield = shieldShare(w);
  let deep = veilTexel(p, t).x;
  let lumps = sheetLumps(reliefFolds(q, width), shield);
  let optical = deep * pow(lumps, 1.0 - 0.8 * shield)
    / (slant * (1.0 + min(0.25 * width, 345.0) * U.uExtinction));
  var lamps = lampsAt(p, w);
  let past = 1.3 * reliefCharts[0].cell;
  let turned = 0.78 * sheetTurn(q, lamps.sunward, w, width);
  lamps.solar *= turned;
  lamps.extra *= turned;
  // Where it is thin it scatters less of the light than it lets through.
  let body = deep / (deep + 3.5);
  let sun = reliefLit(q + normalize(q) * (400.0 * shield), lamps.sunward, 0.0, width, past).x;
  var way = Way(1.3 + 90.0 * (1.0 - sun), 0.0, 0.9, 0.9, 0.0, 0.0, BOTTOMLESS);
  way.tau2 = way.tau;
  let both = slant + max(dot(lamps.sunward, normalize(q)), 0.0);
  let glow = mix(0.6 + 0.44 * body, raisedGlow(deep * lumps, w, lower, both), shield);
  var hides = 1.0 - exp(-optical);
  // Ice and drops send most light on nearly straight ahead. So one sees through far more of
  // the fringe of a storm than its depth tells, and it is as white as what it turns back.
  let storm = stormShare(w);
  var light = vec3f(glow);
  if (storm > 0.0) {
    light = mix(light, vec3f(stormShine(turned) * shieldGlow(deep, slant, both - slant, 0.14 + 0.46 * lower)), storm);
    hides = mix(hides, 1.0 - exp(-shieldSheer(deep) * deep / slant), storm);
  }
  gTone = TOWER_TONE;
  return Veil(light * litCloud(rd, p, width, 0.6, w, lamps, way), hides, t);
}

// (what cloudView() has met, once its light is known)
fn reliefView(rd: vec3f, t0: f32, clouds: FarView) -> FarView {
  var view = clouds;
  let sheet = sheetVeil(rd, t0, view.opacity);
  // Towers that rise through the sheet stand before it.
  let first = select(1.0, 1.0 - view.opacity, view.opacity > 0.0 && view.range < sheet.range);
  let part = sheet.opacity * first;
  let rest = view.opacity * select(1.0 - sheet.opacity, 1.0, first < 1.0);
  let ice = iceVeil(rd);
  let total = 1.0 - (1.0 - part - rest) * (1.0 - ice.opacity);
  if (total < 0.0005) { return FarView(vec3f(0.0), 0.0, t0); }
  let behind = 1.0 - ice.opacity;
  view.light = (ice.opacity * ice.light + behind * (part * sheet.light + rest * view.light)) / total;
  view.range = (ice.opacity * ice.range + behind * (part * sheet.range + rest * view.range)) / total;
  view.opacity = total;
  return view;
}

// The clouds of the charts, or from still farther away whole columns: how much of the second.
fn remoteDeck(rd: vec3f, t0: f32) -> f32 {
  let ro = U.uCameraLocal;
  let high = length(ro) - U.uShellBase;
  var share = smoothstep(${reliefHeights.map(h => h.toFixed(1)).join(', ')}, high);
  // Their heads still stand out against the sky for one who is hardly over them.
  share = max(share, smoothstep(2.4e5, 4.4e5, t0) * smoothstep(5.0e4, 1.3e5, high));
  if (reliefSpot(normalize(U.uCloudMat * (ro + rd * t0)), t0 * U.uPixelAngle).ring < 0) { share = 1.0; }
  return share;
}
fn remoteView(view: FarView, deck: FarView, share: f32, t0: f32) -> FarView {
  if (share <= 0.0) { return view; }
  if (share >= 1.0) { return deck; }
  let a = (1.0 - share) * view.opacity;
  let b = share * deck.opacity;
  let total = max(a + b, 0.00001);
  return FarView((a * view.light + b * deck.light) / total, a + b, (a * view.range + b * deck.range) / total + select(0.0, t0, a + b <= 0.00001));
}

// Where a ray meets them: up to three clouds, as shares of it and those times the distance.
fn cloudView(rd: vec3f, t0: f32, t1: f32, met: ptr<function, array<vec2f, 3>>) -> FarView {
  let o = U.uCloudMat * U.uCameraLocal;
  let c = U.uCloudMat * rd;
  var t = t0;
  var level = 3;
  var through = 1.0;
  // Where the ray was last in the clear, and the clouds that it has met.
  var clear = t0;
  var nodes = array<vec2f, 3>();
  var node = -1;
  var inside = false;
  for (var i = 0; i < 160 && t < t1; i++) {
    let q = o + c * t;
    let r = length(q);
    let u = q / r;
    let h = r - U.uShellBase;
    let width = t * U.uPixelAngle;
    let spot = reliefSpot(u, width);
    if (spot.ring < 0) { break; }
    let chart = reliefCharts[spot.ring];
    let course = chartCourse(chart, u, c);
    let climb = dot(u, c);
    let pace = max(max(abs(course.x), abs(course.y)), 1e-6);
    if (!inside) {
      let size = f32(${reachBlock} << u32(level));
      let block = floor(spot.cells / size);
      let many = f32(textureDimensions(tReliefReach, level).x);
      let most = textureLoad(tReliefReach, vec2i(block - many * floor(block / many)), i32(chart.layer), level).x + 260.0;
      if (h > most) {
        let edge = (block + step(vec2f(0.0), course)) * size;
        let away = (edge - spot.cells) / select(min(course, vec2f(-1e-9)), max(course, vec2f(1e-9)), course > vec2f(0.0));
        let leave = min(away.x, away.y) + 0.03 / pace;
        let bend = climb * climb - 2.0 * (h - most) / r;
        var fall = 1.0e9;
        if (climb < 0.0 && bend > 0.0) { fall = 2.0 * (h - most) / (sqrt(bend) - climb); }
        level = clamp(level + select(-1, 1, leave < fall), 0, ${reachLevels - 1});
        t += max(min(leave, fall), 1.0);
        clear = t;
        continue;
      }
      if (level > 0) { level--; continue; }
    }
    var place = reliefAt(q, width);
    let d = place.field + select(0.0, reliefFolds(q, width), place.field > -330.0);
    let blur = min(300.0, 0.4 * width);
    let across = min(0.7 / pace, 260.0 / max(abs(climb), 0.001));
    if (d < -0.5 * blur) {
      inside = false;
      t += max(across, -0.8 * d);
      clear = t;
      continue;
    }
    if (!inside) {
      // Find where the ray went in.
      var low = max(clear - across, t0);
      var high = t;
      for (var k = 0; k < 4; k++) {
        let mid = 0.5 * (low + high);
        let v = o + c * mid;
        let there = reliefAt(v, width).field + reliefFolds(v, width);
        if (there < -0.5 * blur) { low = mid; } else { high = mid; }
      }
      t = high;
      node = min(node + 1, 2);
      inside = true;
    }
    let ds = min(across, 340.0);
    // (what is small and all rims are a veil from here)
    let water = smoothstep(-blur, mix(112.0, 330.0, smoothstep(45.0, 120.0, width)) + blur, d);
    let tau = water * U.uExtinction * ds / (1.0 + min(0.25 * width, 345.0) * U.uExtinction);
    let share = through * (1.0 - exp(-tau));
    nodes[node] += share * vec2f(1.0, t + 0.4 * ds);
    through *= exp(-tau);
    t += ds;
    if (through < 0.02) { break; }
  }
  var view = FarView(vec3f(0.0), 1.0 - through, t0);
  if (view.opacity < 0.0005) { return FarView(vec3f(0.0), 0.0, t0); }
  var range = 0.0;
  for (var k = 0; k <= node; k++) { range += max(nodes[k].y, 0.0); }
  *met = nodes;
  view.range = range / view.opacity;
  return view;
}
`;
