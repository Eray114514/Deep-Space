// Clouds seen from so far that a pixel holds whole towers. Nothing is marched:
// the forecast says how much of a column is cloudy, how deep and how high that
// cloud is, and noise finer than the forecast breaks it into banks and cells.
// The cloud pass fades into this as its pixels grow, and the cloud shells of all
// other worlds are drawn with it, so a world looks the same whichever draws it.
// Needs forecast columns (thermalForecastWGSL) and the two noise volumes.

// Mean and spread of thermalNoise(), and the noise cells of its channels per tile.
const MEAN = 'vec4f(0.5, 0.496, 0.493, 0.494)';
const SPREAD = 'vec4f(0.173, 0.196, 0.2, 0.199)';
const CELLS = 'vec4f(5.0, 6.0, 12.0, 24.0)';

export const deckVeilWGSL = /* wgsl */`
fn deckNoise(q: vec3f, period: f32, width: f32) -> vec4f {
  return (textureSampleLevel(uDetailNoise, sDetailNoise, q / period, log2(max(1.0, width * 96.0 / period)))
    - ${MEAN}) / ${SPREAD};
}

// What the storms and fronts of a country have thrown up, and the wind aloft has combed
// out. It lies over hundreds of miles, whole in one place and torn in the next, and ties
// together all that stands below it. x: the depth of that veil, y: of the threads of ice
// that fall out by themselves anywhere.
fn deckVeil(q: vec3f, w: Column, flow: vec3f, width: f32) -> vec2f {
  if (w.layers.y < 0.02) { return vec2f(0.0); }
  let comb = flow + safeZonal(normalize(flow)) * (1.4 * q.y);
  let broad = deckNoise(cloudRotate2(comb * vec3f(1.0, 1.5, 1.0)), 1130000.0, width);
  let strands = deckNoise(cloudRotate1((comb + 13000.0 * broad.gba) * vec3f(1.0, 1.9, 1.0)), 330000.0, width);
  // (bent by more than a fraction of their width the fibres would be marble)
  let fibres = deckNoise(cloudRotate2(comb * vec3f(0.4, 2.0, 0.4)) + 2400.0 * strands.gbr, 78000.0, width);
  let threads = deckNoise(cloudRotate1(comb * vec3f(0.42, 1.4, 0.42)) + 1100.0 * fibres.gbr, 21000.0, width);
  // (it hangs in tufts and is dappled: threads alone would be a smear)
  let tufts = deckNoise(cloudRotate2(q) + 3000.0 * fibres.gbr, 57000.0, width);
  let combed = exp(dot(vec4f(0.24, 0.24, 0.26, 0.2), fibres) + dot(vec3f(0.24, 0.26, 0.24), threads.rgb) + dot(vec4f(0.24, 0.3, 0.26, 0.2), tufts) - 0.4);
  // Each great storm feeds it, most of all down to a few miles from its shield.
  let fed = select(0.0, exp(3.0 * min(w.storm, 0.0)), w.storm > -1.0);
  let whole = dot(broad, vec4f(0.55, 0.45, 0.35, 0.0)) + 0.35 * strands.r + 0.3 * strands.g + 0.2 * strands.b;
  let sheet = smoothstep(0.1, 0.85, w.layers.y) * smoothstep(-0.9, 2.3, whole + 1.0 * fed);
  let loose = smoothstep(0.6, 2.7, 0.7 * strands.r + 0.4 * strands.g + 0.3 * strands.b + 0.5 * broad.b);
  // (thick, it is level and grey. Its grain shows where it is thin)
  return vec2f(3.0 * sheet * sheet * mix(combed, 1.0, 0.6 * sheet), 1.1 * w.layers.y * loose * combed) * (1.0 - 0.6 * smoothstep(-0.02, 0.2, w.storm));
}
`;

// reaches: how far along the light to look in the forecast for cloud that casts a shadow, metres.
export const makeFarDeckWGSL = reaches => /* wgsl */`
${deckVeilWGSL}struct Deck {
  cover: f32, // share of the footprint under water cloud
  tau: f32,   // optical depth where there is cloud
  top: f32,   // metres above the shell base
  base: f32,
  ice: f32,   // optical depth of the veil above
  loose: f32, // how much of it is single small clouds, 0 to 1
}

// Share of each channel's variance that a mip of this width still shows.
fn deckKept(period: f32, width: f32) -> vec4f {
  return 1.0 / (1.0 + pow(width * ${CELLS} / (0.62 * period), vec4f(2.6)));
}

// Share of a normal distribution below x.
fn deckBelow(x: f32) -> f32 { return 1.0 / (1.0 + exp(-1.7 * x)); }

// A cell of a sheet: level on top, with a narrow cleft all round. Zero on average.
fn deckPlate(v: f32, kept: f32) -> f32 {
  return (smoothstep(-2.0, 0.5, v) - 0.72) / 0.3 * kept;
}

// The air over a place, before it is known what cloud that makes.
struct DeckAir {
  level: f32,  // the cover of the forecast, as a level of the noise
  spread: f32,
  middle: f32, // shares of the raised sheet, of the bank, of deep towers
  bank: f32,
  deep: f32,
  shelf: f32,
  sheet: f32,  // how far the cloud is one sheet, not separate heaps
  torn: f32,   // how far that sheet closes the sky
  rings: f32,  // how far the heaps stand round wide clear cells
  rich: f32,   // what the forecast holds beyond a closed sky: the depth of the cloud
  raise: f32,  // metres that the bank lifts its top
  wide: vec4f,
  at: vec3f,   // where the wind has carried it from
  place: vec3f,
  flow: vec3f,
  // How it turns over there, for each spot (deckTurn).
  body: f32,   // above or below what the forecast has for the place, in spreads of the noise
  hidden: f32, // variance that is too fine to be seen at this width
  afar: f32,   // how far it is seen from orbit
  blend: f32,  // how far one no longer sees between clouds that crowd
  damp: f32,   // how much moisture the weather has brought to the whole country
  throng: f32, // of clouds that stand apart: from open sea, 0, to where they crowd, 1
  rows: vec4f, // drawn out along the wind
  net: f32,    // the clefts between the cells of a sheet
  kept2: vec4f,
  kept3: vec4f,
  bands: vec4f,
  small: vec4f,
  grain: vec4f,
  paved: f32,  // how far it is that deck instead which has no gaps, and how that lies there
  paving: Paving,
  moist: f32,  // what a front or a low has brought there, as the forecast has it, 0 to 1
  strand: vec4f, // drawn out for hundreds of miles along the winds of a low
  // Noise of a hundred miles, of thirty and of seven, for the view from orbit alone.
  folds: vec4f,
  crumb: vec4f,
  haze: f32,   // how far the single heads of cloud run together
  mote: vec4f,
  left: vec2f, // what the sieve has left of the cells of folds and of crumb
  fair: f32,   // how far the air sinks there
}
fn deckPlace(q: vec3f, w: Column, width: f32) -> DeckAir {
  var air: DeckAir;
  air.paved = pavedShare(w);
  air.afar = smoothstep(110.0, 420.0, width);
  air.blend = smoothstep(180.0, 700.0, width);
  air.damp = smoothstep(0.05, 0.6, w.layers.y);
  // How much of the column thermalShape() fills with towers, with the bank
  // under the inversion and with the middle layer.
  let dry = coverDeficit(w.bounds.w);
  let towers = deckBelow((w.bounds.z - dry) / 600.0 - 0.15);
  air.bank = deckBelow((w.layers.x - dry - 300.0) / 430.0);
  air.middle = deckBelow((0.66 * w.layers.z - 288.0) / 370.0);
  let share = 1.0 - (1.0 - towers) * (1.0 - air.bank) * (1.0 - air.middle);
  air.level = coverLevel(share);
  air.deep = smoothstep(0.95, 1.65, w.bounds.y) * towers;
  air.shelf = air.middle * (1.0 - air.bank) * (1.0 - towers);
  // Under an inversion the air turns over in cells that touch, bright in the
  // middle with dark clefts between them.
  air.sheet = max(smoothstep(300.0, 1500.0, w.layers.x - w.bounds.z), air.shelf) * smoothstep(0.3, 0.75, share) * (1.0 - air.deep);
  // Even where it closes the sky it is deep in some parts and torn open in others.
  air.torn = smoothstep(0.75, 0.97, share);
  air.rings = smoothstep(0.42, 0.62, w.drift.w) * (1.0 - air.torn);
  // The noise of a sheet spreads less than that of broken cloud.
  air.spread = 1.0 - 0.38 * air.sheet;
  air.rich = max(0.0, w.bounds.w - 1.0);
  air.raise = 0.3 * clamp(w.layers.x, 0.0, 2100.0) * air.bank;
  // The eddies draw out the broad bands.
  air.flow = flowAt(q) + 0.6 * w.drift.xyz;
  air.at = foldedAir(air.flow).at;
  air.place = q;
  air.wide = deckNoise(air.at, 470000.0, max(width, 9000.0));
  air.rows = deckNoise(cloudRotate1((air.flow + safeZonal(normalize(air.flow)) * (1.1 * q.y)) * vec3f(0.19, 1.0, 0.19))
    + 2600.0 * air.wide.gba, 61000.0, width);
  if (air.afar > 0.0) {
    air.moist = w.layers.y;
    air.haze = smoothstep(400.0, 1300.0, width);
    // Whole countries lie under air that sinks: no crumb of cloud in them.
    let sinks = deckNoise(cloudRotate1(q) + vec3f(1370000.0, 2210000.0, 410000.0), 5300000.0, 9000.0);
    air.fair = smoothstep(-0.5, 1.1, sinks.r + 0.5 * sinks.g) * (1.0 - smoothstep(0.35, 0.8, w.layers.y));
    air.strand = deckNoise(cloudRotate2((air.flow + safeZonal(normalize(air.flow)) * (1.1 * q.y)) * vec3f(0.24, 1.0, 0.24))
      + 21000.0 * air.wide.gba, 330000.0, width);
  }
  return air;
}
// Single cells live too short a time to be drawn out, and are as round there as
// anywhere: noise that is bent by more than a fraction of its own size turns from
// heads of cloud into hair.
fn deckTurn(q: vec3f, air: ptr<function, DeckAir>, width: f32) {
  if ((*air).afar > 0.0) {
    // (nothing that is less than some pixels wide: that would be sand)
    let sieve = width * (1.0 + 1.3 * (*air).haze);
    (*air).folds = deckNoise(cloudRotate2(q) + 5000.0 * (*air).wide.rgb, 163000.0, sieve);
    (*air).crumb = deckNoise(cloudRotate1(q) + 1100.0 * (*air).folds.rgb, 52000.0, sieve);
    if (width < 1600.0) { (*air).mote = deckNoise(cloudRotate2(q) + 300.0 * (*air).crumb.rgb, 11700.0, sieve); }
    (*air).left = vec2f(deckKept(163000.0, sieve).z, deckKept(52000.0, sieve).y);
    if ((*air).afar >= 1.0) { return; }
  }
  if ((*air).paved > 0.0) {
    (*air).paving = pavingAt(q, (*air).paved, width);
    if ((*air).paved >= 0.7) { return; }
  }
  let wide = (*air).wide;
  let sheet = (*air).sheet;
  let bands = deckNoise(cloudRotate1(q) + 2600.0 * wide.gba, 171000.0, width);
  let dim = width * (1.0 + 0.2 * (*air).afar * (1.0 - sheet));
  let small = deckNoise(cloudRotate2(q) + 700.0 * bands.gba, 41000.0, dim);
  let kept1 = deckKept(171000.0, width);
  let kept2 = deckKept(41000.0, dim);
  var grain = vec4f(0.0);
  var kept3 = vec4f(0.0);
  if (width < 2600.0) {
    grain = deckNoise(cloudRotate1(q) + 180.0 * small.gba, 8300.0, dim);
    kept3 = deckKept(8300.0, dim);
  }
  // Each step down in size holds less of the water. In a sheet it falls off fast: that
  // is one body with a worn edge. Great towers are heads upon heads. Separate heaps are
  // the more the smaller they are.
  let deep = (*air).deep;
  var whole = 0.0;
  if (sheet > 0.0) {
    // Large cells in one region, small ones in the next.
    let size = smoothstep(-0.7, 0.7, wide.r + 0.5 * wide.b);
    // (where two bubbles meet, the noise lies lower than its own blur)
    let blur = deckNoise(cloudRotate1(q) + 2600.0 * wide.gba, 171000.0, max(2.0 * width, 5000.0));
    let clefts = smoothstep(vec2f(0.12, 0.16), vec2f(0.7, 0.9), blur.gb - bands.gb);
    (*air).net = mix(clefts.y, max(clefts.x, 0.5 * clefts.y), size);
    whole = (0.5 + 0.3 * (*air).torn) * wide.r + (0.36 + 0.3 * (*air).torn) * bands.r
      + (0.1 + 0.16 * size) * deckPlate(bands.g, kept1.y) + (0.28 - 0.12 * size) * deckPlate(bands.b, kept1.z)
      + 0.16 * bands.a + dot(vec4f(0.08, 0.14, 0.14, 0.12), small) + dot(vec4f(0.03, 0.08, 0.07, 0.05), grain);
  }
  // Cold air that has spread from old showers lifts the next heaps along its rims: arcs
  // and lines with clear sky inside. Over a warm sea they are the walls of wide cells.
  let arcs = mix(1.35 * (0.8 - abs(bands.r + 0.35 * bands.b)) * kept1.x, -deckPlate(bands.g, kept1.y), (*air).rings);
  let crumbs = 0.45 + 0.75 * smoothstep(-0.9, 0.9, bands.b + 0.7 * wide.g);
  let apart = 0.48 * wide.r + 0.27 * wide.b + 0.33 * arcs + dot(vec4f(0.1, 0.0, 0.32, 0.18), bands)
    + dot(vec4f(0.2, 0.26, 0.3, 0.22 * crumbs), small) + crumbs * dot(vec4f(0.22, 0.14, 0.2, 0.16), grain);
  let heads = 0.52 * wide.r + dot(vec4f(0.34, 0.2, 0.42, 0.42), bands)
    + dot(vec4f(0.18, 0.32, 0.22, 0.14), small) + dot(vec4f(0.14, 0.08, 0.07, 0.05), grain);
  (*air).body = mix(mix(apart, heads, deep), whole, sheet);
  // From far away nearly all of them are specks, a mile across or less. They line up along
  // the same arcs and along the wind, and leave the sea clear between.
  // (broken and wide in one place, thin in the next, or they would be drawn with a pen)
  let worn = 0.5 * small.r + 0.35 * small.g + 0.5 * wide.g;
  let line = ((1.0 - smoothstep(0.0, 0.5, abs(bands.r + 0.35 * bands.b + 0.12 * small.g))) * smoothstep(-0.9, 1.0, worn) - 0.12) * kept1.x;
  let rows = (*air).rows;
  // (their outline is that of the turbulent air, down to a mile: bubbles would make round herds)
  let crowd = 0.5 * wide.r + 0.24 * wide.b + (0.3 * arcs + line * (1.0 - (*air).rings)) * (1.0 - 0.8 * (*air).blend) + dot(vec4f(0.14, 0.0, 0.2, 0.1), bands) + 0.38 * small.r + 0.16 * grain.r
    + smoothstep(-0.6, 0.9, wide.g - 0.4 * wide.a) * (0.45 * rows.r + 0.3 * rows.b + 0.22 * rows.a);
  let level = (*air).level;
  // (from orbit it is the weather of a country that one sees, and dry air holds few of them)
  (*air).throng = smoothstep(0.0, 2.4, 1.8 * crowd + min(level, 0.63 + 0.3 * level) + 0.62 - 0.25 * (*air).afar * (1.0 - (*air).damp));
  (*air).kept2 = kept2;
  (*air).kept3 = kept3;
  (*air).hidden = dot(mix(mix(vec4f(0.12, 0.0, 0.1, 0.03), vec4f(0.12, 0.04, 0.18, 0.18), deep), vec4f(0.2, 0.03, 0.05, 0.03), sheet), 1.0 - kept1)
    + dot(mix(mix(vec4f(0.026, 0.04, 0.09, 0.048), vec4f(0.03, 0.1, 0.05, 0.02), deep), vec4f(0.01, 0.02, 0.02, 0.015), sheet), 1.0 - kept2)
    + dot(mix(mix(vec4f(0.048, 0.02, 0.04, 0.026), vec4f(0.02, 0.006, 0.005, 0.003), deep), vec4f(0.0, 0.007, 0.005, 0.003), sheet), 1.0 - kept3);
  (*air).bands = bands;
  (*air).small = small;
  (*air).grain = grain;
}
fn deckAir(q: vec3f, w: Column, width: f32) -> DeckAir {
  var air = deckPlace(q, w, width);
  deckTurn(q, &air, width);
  return air;
}

// Clouds that stand apart come in all sizes, and most of them are small. Each size is one
// set of bubbles of the noise, and only their crowns show: few and narrow where the air is
// dry, wide and close where it rises. Share of the sky, metres to their tops, their depth.
fn deckHeaps(air: DeckAir, throng: f32) -> vec3f {
  let few = 1.0 - throng;
  let small = air.small;
  let grain = air.grain;
  let kept2 = air.kept2;
  let kept3 = air.kept3;
  // (no two have come equally far)
  let ages = vec4f(0.55 * small.r + 0.25 * grain.r, 0.5 * grain.r - 0.2 * small.r, 0.45 * grain.r, 0.5 * small.r + 0.3 * small.a);
  let loss = sqrt(vec4f(1.36, 1.28, 1.24, 1.38) - vec4f(kept2.w, kept3.y, kept3.z, kept2.z) - vec4f(0.3 * kept2.x, 0.24 * kept3.x, 0.2 * kept3.x, 0.25 * kept2.x + 0.09 * kept2.w));
  // (their crowns alone are specks. Only where it is most crowded they run together)
  let over = vec4f(small.a, grain.g, grain.b, small.b) + ages - vec4f(1.45, 1.35, 1.2, 1.8) - vec4f(1.6, 1.4, 1.2, 2.6) * few
    + vec4f(0.75, 0.6, 0.6, 0.8) * smoothstep(0.72, 1.0, throng) * mix(0.15, 0.5, air.blend);
  let afar = air.afar;
  // (from orbit a cloud is a tuft of grains: what is wider than one falls apart into some)
  let split = afar * vec4f(0.6 * grain.g + 0.5 * grain.b - 0.35, 0.4 * grain.b + 0.3 * grain.a, 0.3 * grain.a, 0.6 * grain.g + 0.5 * grain.b - 0.2);
  let share = 1.0 / (1.0 + exp(-1.7 * (over + split) / loss));
  // How far the crowns stand over that, on the mean: thin all round, white in the middle.
  // Where they crowd they stand on each other's shoulders, the highest in the midst.
  // Here and there one of these herds has grown into a real storm of towers.
  let mound = smoothstep(0.45, 1.05, throng) * (2000.0 * smoothstep(-1.2, 1.4, small.r + 0.6 * small.g)
    + 3400.0 * smoothstep(0.5, 2.0, air.bands.b + 0.5 * air.bands.r + 0.8 * small.r) * (1.0 - air.sheet));
  let crown = -log(max(vec4f(0.0001), 1.0 - share)) * loss / (1.7 * share + 0.0001);
  let rise = vec4f(300.0, 260.0, 180.0, 450.0) + vec4f(800.0, 620.0, 360.0, 1700.0) * crown + mound;
  // (from afar one sees how thin they are at their rims, and the smallest all over)
  let deep = mix(vec4f(0.8), vec4f(0.3), afar) + vec4f(9.0, 8.0, 6.0, 12.0) * mix(vec4f(1.0), share * mix(vec4f(0.18), vec4f(0.55), vec4f(kept2.w, kept3.y, kept3.z, kept2.z)), afar) * crown * (0.5 + crown);
  // And a few great ones in the midst of a crowd.
  let lost = sqrt(1.3 - 1.12 * kept2.y - 0.09 * kept2.w - 0.05 * kept3.y);
  let far = small.g + 0.35 * small.b + 0.3 * small.a + 0.2 * grain.g - 1.35 - 3.4 * few;
  let great = 1.0 / (1.0 + exp(-1.7 * far / lost));
  let high = 1500.0 + 2600.0 * max(0.0, far + 0.4 * lost) + 0.6 * mound;
  let clear = 1.0 - share;
  let all = dot(share, vec4f(1.0)) + great + 0.0001;
  let cover = 1.0 - clear.x * clear.y * clear.z * clear.w * (1.0 - great);
  return vec3f(cover, (dot(share, rise) + great * high) / all, (dot(share, deep) + great * 0.013 * high) / (cover + 0.0001));
}

// The cloud that this air makes, but for the shields of the great storms and the ice.
fn deckForm(w: Column, air: DeckAir) -> Deck {
  if (air.afar <= 0.0) { return deckClose(w, air); }
  let far = deckOrbit(w, air);
  if (air.afar >= 1.0) { return far; }
  let near = deckClose(w, air);
  let cover = mix(near.cover, far.cover, air.afar);
  let part = air.afar * far.cover / max(cover, 0.0001);
  return Deck(cover, mix(near.tau, far.tau, part), mix(near.top, far.top, part), near.base, 0.0, mix(near.loose, far.loose, part));
}
// The same from orbit, where a pixel is a mile and more. No cloud of its own is left to be
// seen, only how deep the cloud of a country is, from a breath of it over dark sea to solid
// white, and how it is made there: that is not the same in any two climates.
fn deckOrbit(w: Column, air: DeckAir) -> Deck {
  let tropo = U.uShellDepth / 11000.0;
  // (the damp air near the equator, of which the cover alone tells nothing)
  let deep = max(air.deep, smoothstep(0.48, 0.72, w.bounds.y));
  let folds = air.folds;
  let crumb = air.crumb;
  let large = 0.75 * air.wide.r + 0.35 * air.wide.b;
  let middle = 0.6 * folds.r + 0.3 * folds.g + 0.25 * folds.b;
  // A front, the arms of a low: sheets on sheets, miles deep, combed out along the wind.
  // Towards the heart of it they close to one smooth white face, outwards they thin to a
  // gauze that the sea shows through.
  let heart = smoothstep(0.5, 0.95, air.moist);
  let combed = 0.5 * air.strand.r + 0.35 * air.strand.b + 0.2 * air.rows.r;
  let front = 4.4 * air.moist - 3.1 - 1.6 * deep - 0.8 * air.fair + (1.0 - 0.75 * heart) * (0.6 * combed + 0.4 * middle) + 0.5 * large;
  // (not in the damp tropics: thinned out there it lay on the sea like smoke)
  let sheets = 6.0 * (1.0 - deep) * exp(min(1.2 * front, 0.7 + 0.7 * front)) * smoothstep(-3.0, 0.2, front);
  // Under a lid the air turns over in cells: closed ones, white and round with narrow clefts
  // between them, and where the deck gives out open ones, dark, with walls of cloud. In the
  // midst of it they are drowned in one white blanket.
  let big = smoothstep(-0.6, 0.8, air.wide.a + 0.6 * air.wide.g);
  let cells = (1.0 - 0.55 * air.haze) * mix(deckPlate(crumb.g, air.left.y), deckPlate(folds.b, air.left.x), big);
  let grain = 0.45 * crumb.r + 0.3 * crumb.g + 0.35 * crumb.b + 0.25 * crumb.a + dot(air.mote, vec4f(0.25, 0.25, 0.16, 0.1))
    + air.haze * (0.35 * folds.a + 0.3 * crumb.r);
  let bed = 4.6 * air.paved - 2.5 - 0.7 * air.fair + 0.6 * large + 0.45 * middle;
  let midst = smoothstep(-0.1, 1.7, bed);
  let rough = 1.0 - 0.75 * midst;
  let lid = bed + 0.45 * grain;
  var blanket = 4.0 * exp(1.1 * midst + 0.4 * large + 0.3 * middle + rough * (mix(0.25, -0.5, 1.0 - midst) * cells + 0.35 * grain)) * smoothstep(0.02, 0.2, air.paved);
  // (its rim is a mile or two of thin cloud, and no edge)
  blanket *= pow(smoothstep(-1.8, 1.8, lid - 0.3 * (1.0 - midst) * cells), 1.0 + air.haze);
  // Where the air is unstable to a great height it breaks through in clumps of all sizes,
  // each under the ice that it has thrown up and the wind draws out. The great ones are one
  // white shield. The small ones stand about them, and hardly any out in the open.
  let crowd = 1.5 * (min(w.bounds.w, 1.0) - 0.8) - 1.2 * (1.0 - air.moist) - 0.5 * air.fair;
  let mass = 0.9 * air.wide.g + 0.45 * folds.r + 0.2 * middle + crowd - 0.15;
  let clump = vec2f(mass + 0.16 * grain, 0.6 * folds.g + 0.3 * folds.a + 0.45 * grain - 1.05 + 0.8 * clamp(mass + 0.3, -1.5, 0.7));
  let grown = smoothstep(vec2f(0.0), vec2f(1.1, 1.4), clump);
  let core = grown.x * grown.x;
  // (the ice is thick by the clumps and gives out down the wind, in threads with sky between)
  let ice = max(clump.x, clump.y - 0.1) + 0.8 * combed + 0.35 * folds.a;
  let plume = 1.5 * exp(1.3 * clamp(ice, 0.0, 1.2)) * smoothstep(-0.25, 1.1, ice);
  let towers = deep * (plume + dot(grown * grown, vec2f(36.0, 26.0)) * exp(0.3 * grain * (1.0 - 0.8 * core)));
  // Fair weather: crumbs in patches and rows, most of them smaller than can be seen.
  let some = air.level + 0.55 * large + 0.6 * middle - 0.5 * deckPlate(folds.b, air.left.x) + 0.8 * grain - 1.1 - 2.2 * air.fair;
  let share = 0.6 * deckBelow(some / 0.7);
  let heaps = share * (1.2 + 7.0 * smoothstep(0.0, 2.4, some));
  let solid = sheets + blanket + towers;
  let tau = solid + heaps;
  var deck: Deck;
  deck.cover = 1.0 - (1.0 - smoothstep(0.0, 0.5, solid)) * (1.0 - share);
  deck.tau = tau / max(deck.cover, 0.02);
  deck.base = w.bounds.x;
  // Its shape is that of the great swells. What is finer is a shade of the water in it.
  let lift = 2800.0 * large + 2100.0 * middle;
  let high = 3800.0 + 2800.0 * air.moist + 700.0 * front + lift * (1.0 - 0.5 * heart) + 220.0 * grain * (1.0 - heart);
  let low = 1500.0 + 0.36 * lift + rough * (420.0 * cells + 260.0 * grain);
  let tall = 5000.0 + 4600.0 * grown.x + 2600.0 * grown.y * (1.0 - core) + 0.5 * lift * core + 420.0 * grain * (1.0 - 0.8 * core);
  let puff = 900.0 + 1500.0 * max(some, 0.0);
  deck.top = w.bounds.x + max(300.0, (sheets * high + blanket * low + towers * tall + heaps * puff) / max(tau, 0.001)) * tropo;
  deck.ice = 0.0;
  deck.loose = heaps / max(tau, 0.001);
  return deck;
}
fn deckClose(w: Column, air: DeckAir) -> Deck {
  if (air.paved <= 0.0) { return deckBroken(w, air); }
  let made = air.paving;
  // From afar its border is where the lid gives out, over tens of miles: it thins, and the
  // sea comes through. Cut along each of its cells it would be a sheet of torn paper.
  let mean = 3.3 * air.paved - 1.0 - 2.3 * (1.0 - smoothstep(0.0, 0.35, air.paved));
  let margin = made.margin - 0.6 * air.afar * (made.margin - mean);
  let share = 1.0 / (1.0 + exp(-1.7 * (margin + 0.15) / sqrt(made.hidden + 0.03 + 0.5 * air.afar)));
  let own = Deck(share, made.deep * mix(1.0, 0.03 + 0.97 * smoothstep(-0.7, 1.7, margin), air.afar), w.bounds.x + (300.0 + made.rise) * U.uShellDepth / 11000.0, w.bounds.x, 0.0, 0.0);
  if (air.paved >= 0.7) { return own; }
  var deck = deckBroken(w, air);
  let rest = (1.0 - share) * deck.cover * pavedOver(air.paved);
  let whole = share + rest;
  let part = rest / max(whole, 0.0001);
  return Deck(whole, mix(own.tau, deck.tau, part), mix(own.top, deck.top, part), own.base, 0.0, deck.loose * part);
}
fn deckBroken(w: Column, air: DeckAir) -> Deck {
  let rich = air.rich;
  // Towers never stand shoulder to shoulder. What closes the sky between them is a thin
  // sheet that they leave behind.
  let wet = min(air.level, mix(-0.25, 3.0, air.sheet)) * air.spread;
  let body = air.body;
  let hidden = air.hidden;
  let fuzz = 0.4 * sqrt(hidden);
  // How far above its level of condensation the air is, in spreads of the noise.
  // Averaged over the noise the cover comes out as the forecast has it.
  var deck: Deck;
  deck.loose = 0.0;
  deck.cover = 1.0 / (1.0 + exp(-1.7 * (wet + body) / sqrt(hidden + 0.03 + 0.2 * air.afar)));
  let thick = max(0.0, wet + body + fuzz);
  let tropo = U.uShellDepth / 11000.0;
  // A sheet is level under its lid. Heaps are as high as they are wide.
  let low = mix(330.0 + 900.0 * (thick / (1.0 + 0.12 * thick)), 420.0 + 760.0 * (thick / (1.0 + 0.09 * thick)), air.sheet) + air.raise;
  let tower = min(8480.0 * w.bounds.y, 10600.0) * (0.36 + 0.26 * (thick / (1.0 + 0.1 * thick)));
  deck.base = w.bounds.x;
  deck.top = w.bounds.x + mix(mix(low, tower, air.deep), max(tower * air.deep, w.layers.w + 260.0 * body), air.middle) * tropo;
  // Heaps and towers are deep right behind their edge. What a closed sky adds to them
  // is the sheet that closes it, not more water in each.
  let depth = clamp(min(wet, 0.45) + body + fuzz + 0.4 * rich, 0.0, 2.6);
  let heads = 4.5 * (exp(1.35 * depth) - 1.0);
  // Most of a sheet is thin enough to be grey, some of it solid white. Its depths are
  // spread evenly over the octaves, not over the metres.
  // (grey and blue where it is about to break, over many miles)
  let edge = smoothstep(-0.3, 1.1 + 1.3 * air.afar, wet + body);
  let layer = edge * exp(0.6 + 1.7 * body + 0.75 * air.wide.g + 0.75 * air.bands.r + 0.35 * air.rows.b + 0.5 * rich - 0.4 * air.shelf - 1.1 * air.net);
  deck.top += (900.0 * (0.6 * air.bands.r + 0.5 * air.bands.b) - 420.0 * air.net) * air.sheet * tropo;
  deck.tau = 0.1 + min(90.0, mix(heads, layer, air.sheet));
  let between = air.deep * smoothstep(0.9, 2.0, air.level);
  if (between > 0.0) {
    deck.cover = max(deck.cover, between);
    deck.tau = max(deck.tau, between * exp(body + 0.5 * air.wide.g + 0.4 * rich));
  }
  // All other cloud is heaps by the thousand. A sheet frays into them too, and more of them
  // stand on it wherever the air below has broken through.
  let one = max(air.sheet, air.deep);
  let rim = air.sheet * smoothstep(-1.5, -0.2, wet + body) * (1.0 - 0.85 * smoothstep(0.0, 0.9, wet + body));
  let throng = max(air.throng * (1.0 - air.deep), 0.72 * rim);
  if (throng > 0.02) {
    let some = deckHeaps(air, throng);
    let own = deck.cover * smoothstep(0.0, 0.5, one);
    var share = some.x;
    // Where they crowd, thin cloud that they have left behind hangs between them, combed
    // by the wind.
    // (from orbit it is what makes one patch of a hundred of them)
    let left = (1.0 - one) * smoothstep(0.7 - 0.32 * air.blend, 1.0, throng) * mix(smoothstep(-0.5, 1.0, air.wide.a + 0.5 * air.bands.g), 1.0, 0.6 * air.afar);
    let film = left * exp(-0.3 + 0.8 * air.rows.b + 0.6 * air.rows.a + 0.5 * air.bands.a);
    let whole = own + (1.0 - own) * share;
    let rest = (1.0 - own) * share / max(whole, 0.0001);
    let on = share * air.sheet;
    deck.loose = rest;
    deck.top = mix(deck.top + 0.6 * on * some.y * tropo, deck.base + some.y * tropo, rest);
    deck.tau = mix(deck.tau + on * some.z, some.z, rest);
    if (air.afar > 0.0 && film > 0.0) {
      // (it only fills in between them: no cloud is greyer for the film that it stands in)
      let fill = (1.0 - whole) * mix(min(1.0, 3.0 * left), 0.5 * (1.0 - exp(-film)), air.afar);
      deck.tau = (whole * deck.tau + fill * mix(film, max(film, 1.0), air.afar)) / max(whole + fill, 0.0001);
      deck.cover = whole + fill;
    } else if (film > 0.02) {
      let sky = whole + (1.0 - whole) * min(1.0, 3.0 * left);
      deck.tau = (whole * deck.tau + (sky - whole) * film) / max(sky, 0.0001);
      deck.cover = sky;
    } else {
      deck.cover = whole;
    }
  } else {
    deck.cover *= smoothstep(0.0, 0.5, one);
  }
  deck.ice = 0.0;
  return deck;
}

// The shield of a great storm.
fn deckShield(q: vec3f, w: Column, width: f32) -> Deck {
  let form = shieldAt(q, w, width);
  let tropo = U.uShellDepth / 11000.0;
  var deck: Deck;
  deck.loose = 0.0;
  let afar = smoothstep(110.0, 420.0, width);
  deck.cover = smoothstep(-0.6 * width, max(0.6 * width, 0.2 * w.seat.w * afar), form.rim);
  deck.top = w.bounds.x + (w.layers.w + form.crest) * tropo;
  deck.base = deck.top - 2.0 * form.half * tropo;
  // (all of its lee is a veil, seen from there)
  // (and where it is but some pixels long, white in the midst alone: with a rim to it, it is a
  // chip of stone)
  let small = 1.0 - smoothstep(100.0, 350.0, w.seat.w / width);
  let within = smoothstep(-0.02, 0.2 + 0.4 * w.seat.z + 0.4 * small, form.rim / w.seat.w);
  deck.tau = max(form.tau * mix(1.0, mix(0.03 + 0.97 * within, within * within, small), afar), 0.01);
  deck.ice = 0.0;
  return deck;
}

// All of it as one layer.
fn deckAt(q: vec3f, w: Column, width: f32) -> Deck { return deckWhole(q, w, deckAir(q, w, width), width); }
fn deckWhole(q: vec3f, w: Column, air: DeckAir, width: f32) -> Deck {
  var deck = deckForm(w, air);
  let veil = deckVeil(q, w, air.flow, width);
  deck.ice = 0.55 * (veil.x + veil.y);
  if (w.storm > 0.0) {
    let over = deckShield(q, w, width);
    let hides = over.cover * (1.0 - exp(-DECK_LOSS * over.tau));
    deck.top = mix(deck.top, over.top, hides);
    deck.tau = mix(deck.tau * deck.cover, over.tau, hides) / max(mix(deck.cover, 1.0, hides), 0.02);
    deck.cover = mix(deck.cover, 1.0, hides);
  }
  return deck;
}

// Share of the light it takes out of a beam that a cloud of depth tau gives
// back, for droplets that absorb nothing and scatter forward (delta-Eddington,
// asymmetry 0.85). DECK_LOSS is what forward scattering leaves of the depth.
const DECK_LOSS: f32 = 0.2775;
// (at the rim of a cloud the depth goes to nothing, and what it takes out rounds to none:
// one over that was a spark, or a black speck, wherever such a rim lay)
fn deckAlbedo(tau: f32, mu: f32) -> f32 {
  let deep = max(tau, 0.0005);
  let back = (0.15 * deep + (0.667 - mu) * (1.0 - exp(-DECK_LOSS * deep / max(mu, 0.03)))) / (1.333 + 0.15 * deep);
  return max(back, 0.0) / (1.0 - exp(-DECK_LOSS * deep));
}

// Turrets too small to see still turn a side to a low star.
fn deckTurrets(high: f32) -> f32 {
  return 0.35 * high + 0.55 * sqrt(max(0.0, 1.0 - high * high));
}
// Mean cosine of the light on a level field of them.
fn deckOpen(high: f32) -> f32 {
  return max(0.0, mix(max(high, 0.0), deckTurrets(high), 0.24));
}
// Share of what is behind it that a deck hides from a slanted view, which also
// meets the sides of the clouds.
fn deckHides(deck: Deck, slant: f32) -> f32 {
  let water = pow(1.0 - deck.cover * (1.0 - exp(-DECK_LOSS * deck.tau / sqrt(slant))), inverseSqrt(slant));
  return 1.0 - water * exp(-0.55 * deck.ice / slant);
}

// Metres above the shell base to the face of the cloud, or to the open air beside it.
fn deckFace(deck: Deck) -> f32 { return mix(deck.base, deck.top, deck.cover); }
// Of which part: the shields of the great storms, all but them, or the whole.
const DECK_REST: i32 = 0;
const DECK_SHIELD: i32 = 1;
const DECK_WHOLE: i32 = 2;
fn deckRise(q: vec3f, w: Column, air: ptr<function, DeckAir>, width: f32, part: i32) -> f32 {
  var face = 0.0;
  if (part != DECK_SHIELD) {
    deckTurn(q, air, width);
    face = deckFace(deckForm(w, *air));
    if (part == DECK_REST || w.storm <= 0.0) { return face; }
  }
  let over = deckShield(q, deckStorm(q, w), width);
  return select(mix(face, over.top, over.cover), over.top, part == DECK_SHIELD);
}

// How the clouds lie along the way to a star: the slope of the face here, and how high
// they stand a few kilometres on.
struct DeckLie { along: vec3f, slope: f32, near: f32, far: f32 }
const DECK_NEAR: f32 = 3400.0;
const DECK_FAR: f32 = 9000.0;
fn deckLie(q: vec3f, star: vec3f, w: Column, air: DeckAir, face: f32, width: f32, part: i32) -> DeckLie {
  let up = normalize(q);
  let level = star - up * dot(up, star);
  let along = level / max(length(level), 0.0001);
  let pace = max(750.0 + 450.0 * air.afar, (1.5 + 0.7 * air.afar) * width);
  var there = air;
  let steps = vec3f(pace, max(DECK_NEAR, 2.2 * pace), max(DECK_FAR, 5.0 * pace));
  let widths = vec3f(width * (1.0 + 0.8 * air.afar), max(width * (1.0 + 0.8 * air.afar), 1100.0), max(width, 2900.0));
  var rise = vec3f(0.0);
  for (var k = 0; k < 3; k++) { rise[k] = deckRise(q + along * steps[k], w, &there, widths[k], part); }
  // (the wider the view, the greater the swells that show it: light on each head of cloud, a
  // pixel or two wide, would be sand)
  let slope = mix((rise.x - face) / pace, (rise.y - rise.x) / (steps.y - steps.x), air.afar * smoothstep(400.0, 1300.0, width));
  return DeckLie(along, slope, rise.y, rise.z);
}

// Cosine at which starlight strikes the cloud here, less what stands in its way.
// The faces turned to a low star stay bright; high cloud farther along the ray
// throws its shadow over tens of kilometres.
// (how far they are specks too small to have sides, or to hide one another)
var<private> gSpecks: f32 = 0.0;
// Near the edge of night, seen from orbit, each heap would be a spark or a hole in the dark, and
// all of it rust. There the light dies away over the whole of a weather system.
fn deckDusk(high: f32, width: f32) -> f32 { return smoothstep(110.0, 420.0, width) * (1.0 - smoothstep(0.04, 0.36, high)); }
fn deckFacing(q: vec3f, star: vec3f, w: Column, lie: DeckLie, top: f32, width: f32, steep: f32, soft: f32) -> f32 {
  let up = normalize(q);
  let high = dot(up, star);
  let level = star - up * high;
  let run = max(length(level), 0.0001);
  let dusk = deckDusk(high, width);
  let slope = clamp(steep * (1.0 - 0.72 * dusk) * lie.slope * dot(lie.along, level / run), -1.5, 1.5);
  let face = (high - slope * run) / sqrt(1.0 + slope * slope);
  let open = mix(max(face, 0.0), deckTurrets(high), mix(soft, max(soft, 0.62), dusk));
  let pace = max(1100.0, 1.5 * width);
  let tropo = U.uShellDepth / 11000.0;
  var under = 1.0;
  let fall = w.bounds.x + STORM_LEVEL * tropo - top;
  if (fall > 1500.0 * tropo) {
    let there = deckStorm(q + level * (fall / max(high, 0.05)), w);
    let deep = 0.02 + shieldFill(there, shieldEdge(there)).y;
    if (there.storm > 0.0) {
      under = 1.0 - deckAlbedo(deep, high) * (1.0 - exp(-DECK_LOSS * deep));
    }
  }
  let steps = vec2f(max(DECK_NEAR, 2.2 * pace), max(DECK_FAR, 5.0 * pace));
  let over = vec2f(lie.near, lie.far) - top - steps * (high / run);
  let hides = smoothstep((-0.05 - 0.2 * dusk) * steps - 60.0, (0.16 + 0.45 * dusk) * steps + 120.0, over) * (smoothstep(0.1, 0.3, run) * (1.0 - 0.35 * dusk));
  var shade = 0.0;
  let reach = array<f32, ${reaches.length}>(${reaches.map(x => x.toFixed(1)).join(', ')});
  for (var i = 0; i < ${reaches.length}; i++) {
    let d = reach[i];
    let height = top + d * high / run + d * d / (2.0 * U.uShellBase);
    if (height > U.uShellDepth || run < 0.3) { break; }
    let there = deckWeather(q + level / run * d);
    let cover = min(1.0, there.bounds.w);
    let deep = smoothstep(0.95, 1.65, there.bounds.y);
    let above = there.bounds.x + mix(1500.0, 7600.0 * there.bounds.y, deep) * tropo;
    // (a front is a wall of cloud six miles high)
    let front = there.bounds.x + (3200.0 + 4200.0 * there.layers.y) * tropo;
    shade = max(shade, max(cover * smoothstep(-400.0, 1300.0, above - height),
      smoothstep(0.35, 0.8, there.layers.y) * smoothstep(-900.0, 1600.0, front - height)));
  }
  return max(open, 0.0) * under * (1.0 - 0.8 * shade) * (1.0 - (0.8 - 0.5 * gSpecks) * max(hides.x, hides.y)) * 0.92;
}
`;

// The columns of the forecast before the clouds gathered in them: the deck brings
// the same gatherings itself, down to those too small for the forecast.
export const deckWeatherWGSL = /* wgsl */`
fn deckStorm(q: vec3f, w: Column) -> Column {
  let uv = forecastUV(q);
  return stormedAt(w, q, uv, textureSampleLevel(tForecast, sNoise, uv, 5, 0).w);
}
// How far a place lies under a closed deck, on the mean of so many metres round it: the
// winds have folded its border into the narrow strip that one sees close by.
fn deckLid(q: vec3f, w: Column, round: f32) -> f32 {
  let up = normalize(q);
  let east = safeZonal(up);
  let north = cross(up, east);
  let here = pavedShare(w);
  var lid = 0.2 * here;
  for (var k = 0; k < 4; k++) {
    let way = select(east, north, k > 1) * select(round, -round, (k & 1) > 0);
    lid += 0.2 * max(0.0, textureSampleLevel(tForecast, sNoise, forecastUV(q + way), 1, 0).w - 1.0);
  }
  // (an islet of it stays, thinner: its shadow lies on the sea)
  return max(lid, 0.55 * here);
}
fn deckWeather(q: vec3f) -> Column {
  var w = thermalWeather(q);
  let whole = textureSampleLevel(tForecast, sNoise, forecastUV(q), 4, 0);
  w.bounds = vec4f(w.bounds.x, whole.xyz);
  w.layers.x = whole.w;
  return w;
}
`;

// The cloud pass's own use of it: one view ray from outside the cloud shell.
export const farViewWGSL = /* wgsl */`
// Most of the light goes straight on through a thin cloud: it hides less than its depth
// tells, and is as bright as what it sends back. Share of the one that is left.
fn deckSheer(tau: f32) -> f32 { return mix(clamp(deckAlbedo(tau, 0.7), 0.3, 1.0), 1.0, 1.0 - exp(-DECK_LOSS * tau)); }
struct FarView { light: vec3f, opacity: f32, range: f32 }

${makeFarDeckWGSL([13000, 34000, 90000])}
${deckWeatherWGSL}
const DECK_SHINE: f32 = 1.22;
const DECK_DRAWN: f32 = 0.7;
const DECK_SKY: f32 = 0.85;
// Starlight a cloud top sends back, plus the sky's. Units of sunAt().
fn deckLit(p: vec3f, w: Column, air: DeckAir, deck: Deck, width: f32, part: i32) -> vec3f {
  let q = U.uCloudMat * p;
  let up = normalize(p);
  let star = normalize(U.uSunDirection0);
  let star1 = normalize(U.uSunDirection1);
  let eclipsing = U.uLocalOccluderCount > 0 || U.uEclipseEnabled >= 0.5;
  let ecl = select(1.0, eclipseVisibility(p, star), eclipsing);
  let face = select(deckFace(deck), deck.top, part == DECK_SHIELD);
  let soft = select(0.36, 0.15, part == DECK_SHIELD);
  // (a cloud no wider than a pixel or two is a white speck. It has no sides to show)
  gSpecks = select(deck.loose * smoothstep(150.0, 500.0, width), 0.0, part == DECK_SHIELD);
  let dusk = deckDusk(dot(up, star), width);
  let steep = select(mix(1.7, 0.35, gSpecks) * (1.0 + 0.9 * air.afar), mix(1.4, 1.0, smoothstep(220.0, 620.0, width)), part == DECK_SHIELD);
  let lie = deckLie(q, U.uCloudMat * star, w, air, face, width, part);
  // What the air has taken out of the beam comes down with the light of the sky. Without
  // that every low cloud would be yellow.
  var lit = skyLight(max(0.0, length(p) - U.uGroundR), up) * (DECK_SKY * mix(0.18, 1.0, ecl) * deckAlbedo(deck.tau, 0.6));
  var sun = vec3f(0.0);
  for (var k = 0; k < select(1, 2, U.uSunEnergy1 > 0.001); k++) {
    let toward = select(star1, star, k == 0);
    var beam = select(U.uSunColor1 * U.uSunEnergy1, U.uSunColor0 * U.uSunEnergy0, k == 0) * U.uRadianceScale * sunAt(p, toward);
    if (k == 0) { beam *= ecl; sun = beam; } else if (eclipsing) { beam *= eclipseVisibility(p, toward); }
    if (all(beam <= vec3f(0.0))) { continue; }
    beam = mix(beam, vec3f(1.13, 1.0, 0.84) * dot(beam, vec3f(0.2126, 0.7152, 0.0722)), 0.55 * dusk);
    // (a shield is of ice and thin for its width: its far side is not dark)
    let through = select(0.0, 0.55 * smoothstep(700.0, 2500.0, width) * max(dot(up, star), 0.0), part == DECK_SHIELD && k == 0);
    let mu = max(through, deckFacing(q, U.uCloudMat * toward, w, lie, face, width, steep, soft));
    lit += beam * (mu * deckAlbedo(deck.tau, mu) / PI);
  }
  // A print holds all that is bright in a narrow range. Seen from afar, where nothing else
  // tells of its shape, a cloud needs the shades of its faces drawn out, or a sea of
  // clouds is cut from white paper.
  let high = max(dot(up, star), 0.05);
  let sky = skyLight(max(0.0, length(p) - U.uGroundR), up) * (0.74 * DECK_SKY);
  let full = dot(sky + sun * (0.24 * mix(high, deckTurrets(high), 0.45)), vec3f(0.2126, 0.7152, 0.0722));
  let share = clamp(dot(lit, vec3f(0.2126, 0.7152, 0.0722)) / max(full, 1.0e-6), 0.12, 1.3);
  lit *= DECK_SHINE * (1.0 + 0.24 * smoothstep(110.0, 420.0, width) * smoothstep(0.55, 1.0, share)) * pow(share, DECK_DRAWN * smoothstep(0.02, 0.15, dot(up, star)));
  let night = nightShare(max(dot(up, star), select(-1.0, dot(up, star1), U.uSunEnergy1 > 0.001)));
  // An eye that has the day side in view makes little of the night side.
  let dark = vec3f(0.0032, 0.0048, 0.0085) + U.uMoonColor * (0.4 * U.uMoonEnergy);
  return (lit + dark * night) * U.uCloudTint * mix(vec3f(1.0), PAVED_HUE, select(smoothstep(0.1, 0.7, air.paved), 0.0, part == DECK_SHIELD));
}

// The weather where the ray comes down on the shields: the veil hangs there too.
var<private> gAloft: Column;
var<private> gAloftAt: f32 = -1.0;
fn lookAloft(rd: vec3f) {
  gAloftAt = shellHits(U.uCameraLocal, rd, U.uShellBase + 9900.0 * U.uShellDepth / 11000.0).x;
  gAloft = deckWeather(U.uCloudMat * (U.uCameraLocal + rd * gAloftAt));
}

// The veil hangs before all else. share: how far the ray meets the far deck, which has no
// other ice.
fn deckVeiled(view: FarView, rd: vec3f, share: f32) -> FarView {
  let ro = U.uCameraLocal;
  let t = gAloftAt;
  if (t <= 0.0) { return view; }
  let p = ro + rd * t;
  let q = U.uCloudMat * p;
  let w = gAloft;
  let slant = max(-dot(rd, normalize(p)), 0.12);
  let depth = deckVeil(q, w, flowAt(q) + 0.6 * w.drift.xyz, 0.55 * t * U.uPixelAngle / sqrt(slant));
  // (the charts of the relief bring their own threads of ice)
  let hides = 1.0 - exp(-0.3 * (depth.x + share * depth.y) / slant);
  if (hides < 0.001) { return view; }
  let rest = (1.0 - hides) * view.opacity;
  let whole = hides + rest;
  return FarView((hides * deckGlow(p) + rest * view.light) / whole, whole, (hides * t + rest * view.range) / whole);
}

fn farView(rd: vec3f, t0: f32, t1: f32) -> FarView {
  let ro = U.uCameraLocal;
  let slant = -dot(rd, normalize(ro + rd * t0));
  // A ray that only just touches the ground enters the shell at this slant.
  let graze = sqrt(2.0 * U.uShellDepth / U.uShellBase);
  let steep = smoothstep(1.4 * graze, 2.3 * graze, slant);
  var view = FarView(vec3f(0.0), 0.0, t0);
  let high = gAloftAt;
  var p = ro + rd * high;
  var q = U.uCloudMat * p;
  var w = gAloft;
  if (steep > 0.0) {
    var t = shellHits(ro, rd, U.uShellBase + 1500.0).x;
    // Successive frames jitter the ray inside its pixel, so half of one is enough.
    let width = 0.55 * t * U.uPixelAngle / sqrt(max(slant, 0.1));
    // The shield of a great storm floats miles above all other cloud. The ray meets it
    // first, and by itself. Taken for one with what lies below, its near side would be
    // looked for where it is not: a hole with a white line round it.
    var over = FarView(vec3f(0.0), 0.0, high);
    if (w.storm > 0.0) {
      let deck = deckShield(q, w, width);
      var air: DeckAir;
      if (deck.cover > 0.0) {
        let sheer = deckSheer(deck.tau);
        over = FarView(deckLit(p, w, air, deck, width, DECK_SHIELD) / sheer,
          sheer * (1.0 - pow(1.0 - deck.cover * (1.0 - exp(-DECK_LOSS * deck.tau / sqrt(slant))), inverseSqrt(slant))), high);
      }
    }
    if (over.opacity < 0.985) {
      // Looking down on the rest: one cloud top. Twice, for its height.
      p = ro + rd * t;
      q = U.uCloudMat * p;
      w = deckWeather(q);
      let lid = deckLid(q, w, 30000.0 * smoothstep(110.0, 420.0, width));
      w.drift.w = mix(min(w.drift.w, 1.0), 1.0, smoothstep(0.0, 0.1, lid)) + lid;
      let star = U.uCloudMat * normalize(U.uSunDirection0);
      var turned = deckPlace(q, w, width);
      var air: DeckAir;
      var deck: Deck;
      var rise = 0.0;
      var small = 0.0;
      var dark = 0.0;
      var at = q;
      // Roughly, then where its top is, then the cloud toward the star that keeps the sun from
      // the sea there. (One loop: written out three times it takes the card's compiler so much
      // the longer.)
      for (var k = 0; k < 3; k++) {
        deckTurn(at, &turned, select(width, max(width, 700.0), k == 2));
        let form = deckForm(w, turned);
        if (k == 0) {
          t = shellHits(ro, rd, U.uShellBase + form.top).x;
          p = ro + rd * t;
          q = U.uCloudMat * p;
          at = q;
        } else if (k == 1) {
          air = turned;
          deck = form;
          // The charts of the ground hold no cloud of a mile's width from this far. Beside each
          // lies its shadow on the sea, away from the star.
          rise = dot(q, star) / length(q);
          small = smoothstep(200.0, 380.0, width) * smoothstep(0.04, 0.2, rise) * (1.0 - smoothstep(2500.0, 5000.0, width));
          if (small <= 0.0 || deckSheer(form.tau) * deckHides(form, slant) >= 0.9) { break; }
          at = q + (star - q * (rise / length(q))) * (mix(1300.0, 3600.0, air.afar) * U.uShellDepth / 11000.0 / max(rise, mix(0.2, 0.08, air.afar)));
        } else {
          dark = (0.5 + 0.35 * air.afar) * small * form.cover * (1.0 - exp(-DECK_LOSS * form.tau / max(rise, 0.2)));
        }
      }
      let sheer = deckSheer(deck.tau);
      view = FarView(deckLit(p, w, air, deck, width, DECK_REST) / sheer, sheer * deckHides(deck, slant), t);
      if (dark > 0.0) {
        let whole = view.opacity + (1.0 - view.opacity) * dark;
        view.light *= view.opacity / max(whole, 0.0001);
        view.opacity = whole;
      }
      // (under a great shield the sea lies darker than those charts make it)
      if (view.opacity < 0.95 && rise > 0.05) {
        let above = deckStorm(q + (star - q * (rise / length(q))) * ((STORM_LEVEL - 900.0) * U.uShellDepth / 11000.0 / max(rise, 0.12)), w);
        if (above.storm > 0.0) {
          let dark = 0.34 * smoothstep(0.05, 0.2, rise) * (1.0 - exp(-DECK_LOSS * shieldFill(above, shieldEdge(above)).y));
          let whole = view.opacity + (1.0 - view.opacity) * dark;
          view.light *= view.opacity / max(whole, 0.0001);
          view.opacity = whole;
        }
      }
    }
    let through = (1.0 - over.opacity) * view.opacity;
    let whole = max(over.opacity + through, 0.00001);
    view = FarView((over.opacity * over.light + through * view.light) / whole, over.opacity + through,
      (over.opacity * over.range + through * view.range) / whole);
  }
  if (steep < 1.0) {
    // Along the limb: the ray passes over and through many columns. Steps as wide as a
    // storm would show a tower as a pile of plates. Most of them end in the clear air above
    // all cloud, which the column tells.
    let cells = 28;
    let span = (t1 - t0) / f32(cells);
    let tropo = U.uShellDepth / 11000.0;
    var through = 1.0;
    var mean = 0.0;
    var light = vec3f(0.0);
    for (var i = 0; i < cells && through > 0.02; i++) {
      let t = t0 + (f32(i) + 0.5) * span;
      let p = ro + rd * t;
      let q = U.uCloudMat * p;
      let height = length(p) - U.uShellBase;
      let edge = max(0.5 * span * abs(dot(rd, normalize(p))), 350.0);
      let width = max(t * U.uPixelAngle, 0.12 * span);
      let w = deckWeather(q);
      var air: DeckAir;
      for (var part = select(DECK_REST, DECK_SHIELD, w.storm > 0.0); part >= DECK_REST; part--) {
        var deck: Deck;
        var share = 0.0;
        if (part == DECK_SHIELD) {
          // The shield is a thin lens with clear air below.
          deck = deckShield(q, w, width);
          let within = max(0.0, min(height + edge, deck.top) - max(height - edge, deck.base)) / (2.0 * edge);
          share = through * deck.cover * (1.0 - exp(-DECK_LOSS * deck.tau * within * span / (deck.top - deck.base)));
        } else {
          let most = max(3200.0, max(select(0.0, 11000.0, w.bounds.y > 0.95), select(0.0, w.layers.w + 700.0, w.layers.z > RAISED_LEAST)));
          if (height - edge > w.bounds.x + most * tropo) { break; }
          air = deckAir(q, w, width);
          deck = deckForm(w, air);
          let inside = smoothstep(-edge, edge, deck.top - height) * smoothstep(-edge, edge, height - deck.base);
          share = through * (1.0 - pow(1.0 - 0.98 * deck.cover * (1.0 - exp(-DECK_LOSS * deck.tau)), inside * clamp(span / 9000.0, 0.15, 6.0)));
        }
        if (share > 0.004) {
          light += share * deckLit(p, w, air, deck, width, part);
          mean += share * t;
          through -= share;
        }
      }
    }
    let opacity = 1.0 - through;
    let limb = FarView(light / max(opacity, 0.0001), opacity, mean / max(opacity, 0.0001));
    let share = steep * view.opacity;
    let other = (1.0 - steep) * limb.opacity;
    let total = max(share + other, 0.00001);
    view = FarView((share * view.light + other * limb.light) / total, share + other,
      select(t0, (share * view.range + other * limb.range) / total, share + other > 0.00001));
  }
  return view;
}
`;
