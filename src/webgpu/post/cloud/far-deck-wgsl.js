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

// reaches: how far along the light to look for cloud that casts a shadow, metres.
export const makeFarDeckWGSL = reaches => /* wgsl */`
struct Deck {
  cover: f32, // share of the footprint under water cloud
  tau: f32,   // optical depth where there is cloud
  top: f32,   // metres above the shell base
  base: f32,
  ice: f32,   // optical depth of the veil above
  folds: f32, // how far its face stands out or falls back here, in spreads of the noise
  shield: f32, // how far all this is the shield of a great storm, miles above the rest
  halo: f32,  // and the ice round its rim, as an optical depth
}

fn deckNoise(q: vec3f, period: f32, width: f32) -> vec4f {
  return (textureSampleLevel(uDetailNoise, sDetailNoise, q / period, log2(max(1.0, width * 96.0 / period)))
    - ${MEAN}) / ${SPREAD};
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

// How the air over a place turns over, before it is known what cloud that makes.
struct DeckAir {
  body: f32,   // above or below what the forecast has for the place, in spreads of the noise
  hidden: f32, // variance that is too fine to be seen at this width
  spread: f32,
  level: f32,  // the cover of the forecast, as a level of the noise
  middle: f32, // shares of the raised sheet, of the bank, of deep towers
  bank: f32,
  deep: f32,
  shelf: f32,
  lumps: f32,
  wide: vec4f,
  bands: vec4f,
  at: vec3f,   // where the wind has carried it from
  flow: vec3f,
  shield: f32, // of a great storm (stormLevel())
  clear: f32,  // how far the air sinks between two of them
}
// Share of the sky that is left to small clouds there.
const CLEARING: f32 = 0.27;
fn deckAir(q: vec3f, w: Column, width: f32) -> DeckAir {
  // How much of the column thermalShape() fills with towers, with the bank
  // under the inversion and with the middle layer.
  let dry = coverDeficit(w.bounds.w);
  let towers = deckBelow((w.bounds.z - dry) / 600.0 - 0.15);
  let bank = deckBelow((w.layers.x - dry - 300.0) / 430.0);
  let middle = deckBelow((0.66 * w.layers.z - 288.0) / 370.0);
  let sinks = 1.0 - smoothstep(-0.4, 0.03, w.storm);
  let full = 1.0 - (1.0 - towers) * (1.0 - bank) * (1.0 - middle);
  let share = mix(full, min(full, CLEARING), sinks);
  let level = coverLevel(share);
  let deep = smoothstep(0.95, 1.65, w.bounds.y) * towers;
  let shelf = middle * (1.0 - bank) * (1.0 - towers);
  // The eddies draw out the broad bands. Single cells live too short a time for
  // that, and are as round there as anywhere: noise that is bent by more than a
  // fraction of its own size turns from heads of cloud into hair. So the drawn
  // noise is never read finer than some ten kilometres.
  let flow = flowAt(q) + 0.6 * w.drift.xyz;
  let folds = foldedAir(flow);
  let wide = deckNoise(folds.at, 470000.0, max(width, 9000.0));
  let bands = deckNoise(0.7 * cloudRotate1(q) + 0.45 * folds.at + 17000.0 * wide.gba, 171000.0, max(width, 4500.0));
  let small = deckNoise(cloudRotate2(q) + 2400.0 * bands.gba, 41000.0, width);
  var grain = vec4f(0.0);
  if (width < 2600.0) { grain = deckNoise(cloudRotate1(q), 8300.0, width); }
  let cells = deckNoise(cloudRotate1(q) + 1800.0 * wide.gba + vec3f(1100.0, 900.0, 600.0) * small.rgb, 150000.0, width);
  let seen = vec4f(deckKept(171000.0, max(width, 4500.0)).x, deckKept(150000.0, width).y,
    deckKept(41000.0, width).z, deckKept(8300.0, width).y);
  // Under an inversion the air turns over in cells that touch, bright in the
  // middle with dark clefts between them.
  let shield = smoothstep(0.04, 0.4, w.storm);
  let sheet = max(smoothstep(300.0, 1500.0, w.layers.x - w.bounds.z), max(deep, shelf)) * smoothstep(0.3, 0.75, share) * (1.0 - sinks);
  // Ever smaller folds hold nearly as much of the water as the cells: what one
  // sees of the edge of a cloud depends on how closely one looks.
  let lumps = dot(vec4f(0.44, 0.3, 0.34, 0.3), small) + dot(vec4f(0.24, 0.2, 0.2, 0.16), grain);
  var body = 0.0;
  if (sheet > 0.0) {
    // Large in one region, small in the next. The spreading tops of towers join
    // into wide shields instead.
    let size = smoothstep(-0.7, 0.7, wide.r + 0.5 * wide.b);
    // Even where it closes the sky it is deep in some parts and torn open in others.
    let torn = smoothstep(0.75, 0.97, share);
    body = sheet * ((0.42 + 0.4 * torn) * wide.r + (0.4 + 0.45 * torn) * bands.r + 0.1 * bands.g + 0.12 * cells.r + 0.4 * lumps
      + mix((0.08 + 0.15 * size) * deckPlate(cells.g, seen.y)
        + (0.26 - 0.12 * size) * deckPlate(cells.b, deckKept(150000.0, width).z),
        0.12 * bands.r + 0.1 * cells.g, deep));
  }
  if (sheet < 1.0) {
    // Over open water cold air rises along the walls of wide clear cells instead,
    // and fair weather lines its small heads up along the wind.
    let rings = smoothstep(0.42, 0.62, w.drift.w) * (1.0 - smoothstep(0.8, 0.97, share));
    var free = 0.0;
    if (rings > 0.0) {
      free = rings * (0.26 * wide.r + 0.2 * bands.r - 0.62 * deckPlate(cells.g, seen.y) - 0.12 * cells.b + 0.66 * lumps);
    }
    if (rings < 1.0) {
      let rows = deckNoise(cloudRotate2(flow * vec3f(0.12, 1.0, 0.12) + 7000.0 * wide.bar), 118000.0, width);
      free += (1.0 - rings) * (0.36 * wide.r + 0.42 * bands.r + 0.24 * rows.r + 0.12 * rows.b + 0.14 * cells.r + 0.62 * lumps);
    }
    body += (1.0 - sheet) * free;
  }
  // The shield of a great storm is whole.
  body = mix(body, 1.3 + 0.3 * body, shield);
  // The noise of a sheet spreads less than that of broken cloud.
  let spread = 1.0 - 0.38 * sheet;
  let hidden = spread * spread * max(0.0, 1.0 - dot(mix(vec4f(0.09, 0.25, 0.46, 0.2), vec4f(0.28, 0.36, 0.26, 0.1), sheet), seen));
  return DeckAir(body, hidden, spread, level, middle, bank, deep, shelf, (lumps + 0.35 * cells.g) * (1.0 - 0.6 * shield), wide, bands, folds.at, flow, shield, sinks);
}

fn deckAt(q: vec3f, w: Column, width: f32) -> Deck {
  let air = deckAir(q, w, width);
  let body = air.body;
  let hidden = air.hidden;
  let level = air.level;
  let middle = air.middle;
  let deep = air.deep;
  let wide = air.wide;
  let bands = air.bands;
  // What the forecast holds beyond a closed sky: the depth of the cloud.
  let rich = max(0.0, w.bounds.w - 1.0);
  let wet = level * air.spread;
  // How far above its level of condensation the air is, in spreads of the noise.
  // Averaged over the noise the cover comes out as the forecast has it.
  var deck: Deck;
  deck.cover = 1.0 / (1.0 + exp(-1.7 * (wet + body) / sqrt(hidden + 0.22)));
  let thick = max(0.0, wet + body + 0.4 * sqrt(hidden));
  let tropo = U.uShellDepth / 11000.0;
  let low = 420.0 + 460.0 * (thick / (1.0 + 0.09 * thick)) + 0.3 * clamp(w.layers.x, 0.0, 2100.0) * air.bank;
  let tower = min(8480.0 * w.bounds.y, 10600.0) * (0.42 + 0.2 * (thick / (1.0 + 0.1 * thick)));
  deck.base = w.bounds.x;
  deck.top = w.bounds.x + mix(mix(low, tower, deep), max(tower * deep, w.layers.w), middle) * tropo;
  // The water in a column grows fast with its height. Most cloud lets some light
  // through; only the great towers and the heart of a front are solid white. A
  // closed sky says little about the depth of the sheet that closes it, but the
  // clefts between its cells no longer reach the ground.
  let open = min(wet, 0.8) + (1.0 - 0.3 * min(rich, 1.0)) * body + 0.4 * sqrt(hidden) + 0.2 * wide.r + 0.16 * bands.r + 0.8 * rich;
  let shut = level - 2.2 + 0.3 * wide.r + 0.3 * bands.r + rich;
  let link = max(0.0, 0.8 - abs(open - shut));
  let depth = clamp(max(open, shut) + link * link / 3.2, 0.0, 3.4);
  let water = mix(0.5, 0.9, deep) * mix(1.0, 0.6, air.shelf);
  deck.tau = 0.1 + min(90.0, water * (exp(1.4 * depth) - 1.0));
  // Ice falls out as fine threads that the wind draws along its own way: a thin
  // veil with a grain, never strokes of white.
  let comb = air.flow + safeZonal(normalize(air.flow)) * (1.4 * q.y);
  let strands = deckNoise(cloudRotate1(comb * vec3f(1.0, 2.2, 1.0)), 330000.0, max(width, 9000.0));
  let fibres = deckNoise(cloudRotate2(air.at * vec3f(0.6, 4.4, 0.6)) + 4000.0 * strands.gbr, 74000.0, width);
  let veil = smoothstep(-1.1, 2.3, 0.7 * strands.r + 0.3 * strands.g + 0.5 * wide.r + 0.25 * bands.r);
  deck.ice = 2.4 * w.layers.y * w.layers.y * veil * exp(0.3 * fibres.r + 0.28 * fibres.g + 0.2 * fibres.b - 0.1);
  deck.folds = air.lumps;
  // The shield of a great storm: thick round the core, frayed and thin at the rim.
  if (w.storm > 0.0) {
    let frayed = w.storm * (1.0 + 0.2 * bands.b + 0.16 * bands.a + 0.12 * strands.g + 0.05 * fibres.r + 0.04 * fibres.g);
    let solid = smoothstep(0.06, 0.32, frayed);
    deck.top = mix(deck.top, w.bounds.x + (9300.0 + 900.0 * smoothstep(0.5, 0.9, w.storm)) * tropo, solid);
    deck.tau = mix(deck.tau, 7.0 + 58.0 * pow(max(frayed, 0.0), 1.5), solid);
    deck.cover = mix(deck.cover, 1.0, solid);
    deck.shield = solid;
    deck.halo = 2.4 * smoothstep(0.0, 0.24, frayed) * (1.0 - smoothstep(0.3, 0.7, frayed));
    deck.ice += deck.halo;
  }
  return deck;
}

// Share of the light it takes out of a beam that a cloud of depth tau gives
// back, for droplets that absorb nothing and scatter forward (delta-Eddington,
// asymmetry 0.85). DECK_LOSS is what forward scattering leaves of the depth.
const DECK_LOSS: f32 = 0.2775;
fn deckAlbedo(tau: f32, mu: f32) -> f32 {
  let back = (0.15 * tau + (0.667 - mu) * (1.0 - exp(-DECK_LOSS * tau / max(mu, 0.03)))) / (1.333 + 0.15 * tau);
  return max(back, 0.0) / (1.0 - exp(-DECK_LOSS * tau));
}

// The folds in the face of a deep cloud catch the light on their crests and lose it
// between them, however deep it is.
fn deckFolds(deck: Deck) -> f32 { return exp(0.17 * clamp(deck.folds, -2.2, 2.0) * smoothstep(3.0, 18.0, deck.tau)); }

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

// Cosine at which starlight strikes the cloud here, less what stands in its way.
// The faces turned to a low star stay bright; high cloud farther along the ray
// throws its shadow over tens of kilometres.
fn deckFacing(q: vec3f, star: vec3f, w: Column, deck: Deck, width: f32) -> f32 {
  let up = normalize(q);
  let high = dot(up, star);
  let level = star - up * high;
  let run = max(length(level), 0.0001);
  let along = level / run;
  let pace = max(1400.0, 1.6 * width);
  let next = deckAt(q + along * pace, w, width);
  let slope = clamp(1.2 * (next.top * next.cover - deck.top * deck.cover) / pace, -1.0, 1.0);
  let face = (high - slope * run) / sqrt(1.0 + slope * slope);
  let open = mix(max(face, 0.0), deckTurrets(high), 0.24);
  var shade = 0.0;
  let reach = array<f32, ${reaches.length}>(${reaches.map(x => x.toFixed(1)).join(', ')});
  for (var i = 0; i < ${reaches.length}; i++) {
    let d = reach[i];
    let height = deck.top + d * high / run + d * d / (2.0 * U.uShellBase);
    if (height > U.uShellDepth || run < 0.3) { break; }
    let there = deckWeather(q + along * d);
    let cover = min(1.0, there.bounds.w);
    let deep = smoothstep(0.95, 1.65, there.bounds.y);
    let shield = smoothstep(0.04, 0.3, there.storm);
    let top = there.bounds.x + mix(mix(1500.0, 7600.0 * there.bounds.y, deep), 9300.0, shield) * (U.uShellDepth / 11000.0);
    shade = max(shade, max(cover * (1.0 - smoothstep(0.0, 0.5, -there.storm)), shield) * smoothstep(-400.0, 1300.0, top - height));
  }
  // Billows and towers stand in each other's light: a field of them sends back
  // less than a flat sheet would.
  let rough = mix(0.86, 0.72, smoothstep(0.95, 1.65, w.bounds.y) * deck.cover);
  return max(open, 0.0) * (1.0 - 0.8 * shade) * rough;
}
`;

// The columns of the forecast before the clouds gathered in them: the deck brings
// the same gatherings itself, down to those too small for the forecast.
export const deckWeatherWGSL = /* wgsl */`
// The storms differ so much from one texel of the forecast to the next that a straight
// line between two of them would show. This is a cubic through sixteen, in four looks.
fn stormAt(uv: vec2f) -> f32 {
  let size = vec2f(textureDimensions(tForecast, 0));
  let at = uv * size - 0.5;
  let f = fract(at);
  let e = 1.0 - f;
  let w0 = e * e * e / 6.0;
  let w3 = f * f * f / 6.0;
  let w1 = 0.6666667 - f * f * (1.0 - 0.5 * f);
  let low = w0 + w1;
  let high = 1.0 - low;
  let here = floor(at) + 0.5;
  let a = (here - 1.0 + w1 / low) / size;
  let b = (here + 1.0 + w3 / high) / size;
  let below = mix(textureSampleLevel(tForecast, sNoise, vec2f(b.x, a.y), 5, 0).w, textureSampleLevel(tForecast, sNoise, a, 5, 0).w, low.x);
  let above = mix(textureSampleLevel(tForecast, sNoise, b, 5, 0).w, textureSampleLevel(tForecast, sNoise, vec2f(a.x, b.y), 5, 0).w, low.x);
  return mix(above, below, low.y);
}
fn deckWeather(q: vec3f) -> Column {
  var w = thermalWeather(q);
  w.storm = stormAt(forecastUV(q));
  let whole = textureSampleLevel(tForecast, sNoise, forecastUV(q), 4, 0);
  w.bounds = vec4f(w.bounds.x, whole.xyz);
  w.layers.x = whole.w;
  return w;
}
`;

// The cloud pass's own use of it: one view ray from outside the cloud shell.
export const farViewWGSL = /* wgsl */`
struct FarView { light: vec3f, opacity: f32, range: f32 }

${makeFarDeckWGSL([9000, 23000, 56000, 125000])}
${deckWeatherWGSL}
// Starlight a cloud top sends back, plus the sky's. Units of sunAt().
fn deckLit(p: vec3f, w: Column, deck: Deck, width: f32) -> vec3f {
  let q = U.uCloudMat * p;
  let up = normalize(p);
  let star = normalize(U.uSunDirection0);
  let star1 = normalize(U.uSunDirection1);
  let eclipsing = U.uLocalOccluderCount > 0 || U.uEclipseEnabled >= 0.5;
  let ecl = select(1.0, eclipseVisibility(p, star), eclipsing);
  let veil = deck.ice / (deck.ice + 1.0);
  var lit = skyLight(max(0.0, length(p) - U.uGroundR), up) * (0.5 * mix(0.18, 1.0, ecl) * deckAlbedo(deck.tau, 0.6));
  let sun = U.uSunColor0 * U.uSunEnergy0 * U.uRadianceScale * sunAt(p, star) * ecl;
  if (any(sun > vec3f(0.0))) {
    let mu = mix(deckFacing(q, U.uCloudMat * star, w, deck, width), 0.72 * max(0.0, dot(up, star)) + 0.06, veil * (1.0 - deck.cover));
    lit += sun * (mu * deckAlbedo(deck.tau, mu) / PI);
  }
  if (U.uSunEnergy1 > 0.001) {
    let ecl1 = select(1.0, eclipseVisibility(p, star1), eclipsing);
    let sun1 = U.uSunColor1 * U.uSunEnergy1 * U.uRadianceScale * sunAt(p, star1) * ecl1;
    if (any(sun1 > vec3f(0.0))) {
      let mu = mix(deckFacing(q, U.uCloudMat * star1, w, deck, width), 0.72 * max(0.0, dot(up, star1)) + 0.06, veil * (1.0 - deck.cover));
      lit += sun1 * (mu * deckAlbedo(deck.tau, mu) / PI);
    }
  }
  lit *= deckFolds(deck);
  let night = nightShare(max(dot(up, star), select(-1.0, dot(up, star1), U.uSunEnergy1 > 0.001)));
  // An eye that has the day side in view makes little of the night side.
  let dark = vec3f(0.0032, 0.0048, 0.0085) + U.uMoonColor * (0.4 * U.uMoonEnergy);
  return (lit + dark * night) * U.uCloudTint;
}

fn farView(rd: vec3f, t0: f32, t1: f32) -> FarView {
  let ro = U.uCameraLocal;
  let slant = -dot(rd, normalize(ro + rd * t0));
  // A ray that only just touches the ground enters the shell at this slant.
  let graze = sqrt(2.0 * U.uShellDepth / U.uShellBase);
  let steep = smoothstep(1.4 * graze, 2.3 * graze, slant);
  var view = FarView(vec3f(0.0), 0.0, t0);
  if (steep > 0.0) {
    var t = shellHits(ro, rd, U.uShellBase + 1500.0).x;
    // Successive frames jitter the ray inside its pixel, so half of one is enough.
    let width = 0.55 * t * U.uPixelAngle / sqrt(max(slant, 0.1));
    // The shield of a great storm floats miles above all other cloud. The ray meets it
    // first, and by itself. Taken for one with what lies below, its near side would be
    // looked for where it is not: a hole with a white line round it.
    let high = shellHits(ro, rd, U.uShellBase + 9900.0 * U.uShellDepth / 11000.0).x;
    var p = ro + rd * high;
    var w = deckWeather(U.uCloudMat * p);
    var over = FarView(vec3f(0.0), 0.0, high);
    if (w.storm > 0.0) {
      let deck = deckAt(U.uCloudMat * p, w, width);
      over = FarView(deckLit(p, w, deck, width), mix(1.0 - exp(-0.55 * deck.halo / slant), deckHides(deck, slant), deck.shield), high);
    }
    if (over.opacity < 0.99) {
      // Looking down on the rest: one cloud top. Twice, for its height.
      p = ro + rd * t;
      w = deckWeather(U.uCloudMat * p);
      w.storm = min(w.storm, 0.0);
      var deck = deckAt(U.uCloudMat * p, w, width);
      t = shellHits(ro, rd, U.uShellBase + deck.top).x;
      p = ro + rd * t;
      w = deckWeather(U.uCloudMat * p);
      w.storm = min(w.storm, 0.0);
      deck = deckAt(U.uCloudMat * p, w, width);
      view = FarView(deckLit(p, w, deck, width), deckHides(deck, slant), t);
    }
    let through = (1.0 - over.opacity) * view.opacity;
    let whole = max(over.opacity + through, 0.00001);
    view = FarView((over.opacity * over.light + through * view.light) / whole, over.opacity + through,
      (over.opacity * over.range + through * view.range) / whole);
  }
  if (steep < 1.0) {
    // Along the limb: the ray passes over and through many columns.
    let cells = 8;
    let span = (t1 - t0) / f32(cells);
    var through = 1.0;
    var mean = 0.0;
    var light = vec3f(0.0);
    for (var i = 0; i < cells; i++) {
      let t = t0 + (f32(i) + 0.5) * span;
      let p = ro + rd * t;
      let rise = 0.5 * span * abs(dot(rd, normalize(p)));
      let width = max(t * U.uPixelAngle, 0.12 * span);
      let w = deckWeather(U.uCloudMat * p);
      let deck = deckAt(U.uCloudMat * p, w, width);
      let height = length(p) - U.uShellBase;
      let edge = max(rise, 350.0);
      let inside = smoothstep(-edge, edge, deck.top - height) * smoothstep(-edge, edge, height - deck.base);
      let passed = 1.0 - pow(1.0 - 0.98 * deck.cover * (1.0 - exp(-DECK_LOSS * deck.tau)), inside * clamp(span / 9000.0, 0.5, 6.0));
      let share = through * passed;
      if (share > 0.004) {
        light += share * deckLit(p, w, deck, width);
        mean += share * t;
        through *= 1.0 - passed;
      }
      if (through < 0.02) { break; }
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
