// What the two corners of the flight HUD have to say, in words. Everything is
// read off the live world; hud-captions.js decides when to say it and draws it.
import { Vector3 } from 'three';
import { GEAR_PADS } from './vegetation/ship-hull-shape.js';
import { MAX_LANDING_SLOPE_DEG } from './ship-landing.js';
import { SHIP_WATERLINE_Y } from './ship-float.js';
import { GROUND_SPAN } from './hud-captions.js';
import { surfaceTemperatureK } from './surface-climate.js';
import { surfaceGravity } from './universe-scale.js';
import { voyagePhase } from './voyage-nav.js';
import { formatNumber, isChinese, t } from './i18n/index.js';
import { localName } from './i18n/names.js';

const LIGHT_SPEED = 299792458;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---- figures ------------------------------------------------------------------

/** Metres as { value, unit }: 940 m, 5,250 km, 31.1 万 km, 1.8 亿 km. */
export function distanceFigure(metres) {
  const d = Math.max(0, metres);
  if (d < 1000) return { value: String(Math.round(d)), unit: 'm' };
  if (d < 1e5) return { value: (d / 1000).toFixed(1), unit: 'km' };
  // The large steps are the language's own: 万 and 亿, or million and billion.
  const step = t('format.kmSteps').find(([km]) => d >= km * 1000);
  if (!step) return { value: formatNumber(Math.round(d / 1000)), unit: 'km' };
  const v = d / 1000 / step[0];
  return { value: v < 100 ? v.toFixed(1) : formatNumber(Math.round(v)), unit: step[1] };
}
export const distanceText = metres => Object.values(distanceFigure(metres)).join(' ');
/** From one star to another: 712 光年, 2,070 光年, 26,700 光年. */
export const starFigure = lightYears => ({ value: formatNumber(lightYears < 1 ? 0 : +lightYears.toPrecision(3)), unit: t('unit.lightYears') });
export const starDistanceText = lightYears => Object.values(starFigure(lightYears)).join(' ');

export function timeFigure(seconds) {
  const s = Math.max(1, Math.ceil(seconds));
  return s < 100 ? { value: String(s), unit: t('unit.seconds') } : { value: String(Math.ceil(s / 60)), unit: t('unit.minutes') };
}

function speedFigure(speed) {
  if (speed >= .1 * LIGHT_SPEED) {
    const c = speed / LIGHT_SPEED;
    return { value: c < 10 ? c.toFixed(1) : formatNumber(Math.round(c)), unit: t('unit.lightSpeed') };
  }
  return speed < 1000 ? { value: String(Math.round(speed)), unit: 'm/s' }
    : { value: speed < 1e5 ? (speed / 1000).toFixed(1) : formatNumber(Math.round(speed / 1000)), unit: 'km/s' };
}

const gravityFigure = metres => ({ value: (metres / 9.81).toFixed(2), unit: 'g' });
export const celsius = kelvin => ({ value: String(Math.round(kelvin - 273.15)).replace('-', '−').replace(/^−0$/, '0'), unit: '°C' });
export const clock = hours => {
  const minutes = Math.floor((hours % 24 + 24) % 24 * 60);
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
};

/** Hours of sunrise and sunset for a direction and a sun in the body's frame. */
export function daylight(direction, sun) {
  const lat = Math.asin(clamp(direction.y, -1, 1)), dec = Math.asin(clamp(sun.y, -1, 1));
  const half = Math.acos(clamp(-Math.tan(lat) * Math.tan(dec), -1, 1)) * 12 / Math.PI;
  return { rise: 12 - half, set: 12 + half };
}

// ---- names --------------------------------------------------------------------

const MOONS = ['lush', 'ocean', 'desert', 'ice', 'lava', 'barren', 'toxic', 'exotic'];
const WORLDS = [...MOONS, 'gasGiant', 'iceGiant', 'blackHole'];
export const worldKind = ({ type, isMoon }) => (!WORLDS.includes(type) ? t('world.unknown')
  : t(`world.${type}.${isMoon && MOONS.includes(type) ? 'moon' : 'planet'}`));

const starKind = code => (code in STAR_COLOURS ? t('star.' + code) : undefined);
const STAR_COLOURS = { O: '#a9c4ff', B: '#bcd2ff', A: '#dbe6ff', F: '#fff6e4', G: '#ffe6b0', K: '#ffc98f', M: '#ffa878', D: '#eef4ff', III: '#ffb27e' };
const starClass = star => (star?.spectralClass?.endsWith('III') ? 'III' : star?.spectralClass?.[0] ?? 'G');

const GASES = { 'N₂': 'N2', 'O₂': 'O2', Ar: 'Ar', 'CO₂': 'CO2', 'SO₂': 'SO2', 'CH₄': 'CH4', 'Cl₂': 'Cl2', Xe: 'Xe', 'H₂': 'H2', He: 'He' };
function air(atmosphere) {
  const [a, b] = (atmosphere?.composition || []).map(gas => GASES[gas] && t('gas.' + GASES[gas]));
  if (!a) return t('air.plain');
  // Chinese joins two one-character gases; longer names stand alone.
  const short = isChinese() && a.length === 1;
  if (b && (!isChinese() || (short && b.length === 1))) return t('air.pair', { a, b });
  return t(short ? 'air.oneShort' : 'air.oneLong', { a });
}

const GROUND = ['shore', 'stream', 'rock', 'grass', 'forest', 'dryland', 'snow', 'ice', 'sand', 'regolith', 'ember', 'ash', 'slime', 'weird'];
const SEAS = ['water', 'toxic', 'lava'];
/** The kind of country under a direction, or null where there is no word for it. */
export function groundName(planet, direction, height) {
  if (planet.hasLiquid && height < planet.seaLevel) {
    return planet.liquid === 'water' && planet.seaLevel - height < 160 ? t('sea.nearshore') : SEAS.includes(planet.liquid) ? t('sea.' + planet.liquid) : null;
  }
  const biome = planet.biomeAt?.(direction, height);
  if (biome === 'shore' && planet.hasLiquid && height < planet.seaLevel + 1.5) return t('ground.coast');
  return GROUND.includes(biome) ? t('ground.' + biome) : null;
}

/** What is coming down: that it starts or stops is worth a word, a cloud more or less is not. */
const fallingKind = weather => (!((weather?.precipitation || 0) > .06) || weather.precipitationKind === 'none' ? 'dry' : weather.precipitationKind);
const airless = planet => !((planet.atmosphere?.pressureBar ?? 1) >= .005);
export function skyName(planet, weather) {
  if (!weather || airless(planet)) return null;
  const wet = weather.precipitation || 0, kind = weather.precipitationKind;
  if (kind === 'snow' && wet > .06) return wet > .45 ? t('sky.heavySnow') : t('sky.snow');
  if (kind === 'rain' && wet > .06) return weather.storm > .55 ? t('sky.thunderstorm') : wet > .5 ? t('sky.heavyRain') : wet > .2 ? t('sky.rain') : t('sky.lightRain');
  if (weather.storm > .7) return t('sky.storm');
  // Clear is certain where there is nothing to make cloud of. How much of the sky
  // the rest covers hangs on more than its cover, and anyone can look up.
  return (weather.coverage ?? 0) < .12 ? t('sky.clear') : null;
}

// ---- left: here ---------------------------------------------------------------

/**
 * The world below, from orbit or deep in its air.
 * at: { direction, hours, weather, home }, `direction` in the body's own frame,
 * `home` the name of what it goes round.
 */
export function worldPlace(planet, { direction, hours, weather, home }) {
  const line = { kind: 'day', hour: hours, ...daylight(direction, planet.sunDirLocal) };
  const gravity = gravityFigure(planet.gravity), sky = planet.isGasGiant ? null : skyName(planet, weather);
  const pressure = planet.atmosphere?.pressureBar;
  const breath = planet.isGasGiant ? { value: t('reading.noSurface'), label: air(planet.atmosphere) }
    : airless(planet) ? { value: t('reading.vacuum'), label: t('air.plain') }
      : pressure == null ? { value: air(planet.atmosphere) }
        : { value: pressure.toFixed(pressure < 10 ? 2 : 0), unit: 'bar', label: air(planet.atmosphere) };
  const here = planet.isGasGiant ? surfaceTemperatureK(planet) : weather?.temperatureK ?? surfaceTemperatureK(planet);
  return {
    key: 'world:' + planet.bodyId, name: localName(planet.name),
    open: { eyebrow: [localName(home), worldKind(planet)].filter(Boolean), name: localName(planet.name), figure: { value: clock(hours), unit: t('reading.localTime') }, line,
      facts: [{ ...gravity, label: t('dossier.gravity') }, { ...celsius(surfaceTemperatureK(planet)), label: planet.isGasGiant ? t('reading.cloudTopTemp') : t('reading.meanTemp') }, breath] },
    rest: { name: localName(planet.name), figure: { value: clock(hours) }, line,
      facts: [gravity, celsius(here), sky && { value: sky }].filter(Boolean) },
  };
}

/** Low over the ground the country has a name of its own. */
export function groundPlace(planet, { direction, height, hours, weather }) {
  const name = groundName(planet, direction, height);
  if (!name) return null;
  const line = { kind: 'day', hour: hours, ...daylight(direction, planet.sunDirLocal) };
  const sky = skyName(planet, weather), figure = { value: clock(hours) };
  const facts = [celsius(weather?.temperatureK ?? surfaceTemperatureK(planet)),
    !airless(planet) && weather && { value: String(Math.round(weather.sustained || 0)), unit: 'm/s', before: t('reading.wind') }].filter(Boolean);
  return {
    key: 'ground:' + planet.bodyId, name, air: airless(planet) ? 'dry' : fallingKind(weather),
    mid: { eyebrow: [localName(planet.name), sky].filter(Boolean), name, figure, line, facts },
    rest: { name, figure, line, facts: sky ? [...facts, { value: sky }] : facts },
  };
}

/** Nothing near: the star system itself. */
export function systemPlace(system, position) {
  const { spec } = system, star = spec.stars[0], orbits = [];
  const sun = system.starViews[0]?.positionUniv;
  if (!sun) return null;
  for (const body of spec.bodies) if (!body.parentId) orbits.push(system.frames.get(body.bodyId).position.distanceTo(sun));
  const at = position.distanceTo(sun), kind = starClass(star);
  const what = spec.isBlackHoleSystem || spec.compactObjects?.length && !spec.bodies.length ? t('world.blackHole.planet') : starKind(kind);
  return {
    key: 'system:' + spec.systemId, name: localName(system.name),
    rest: { name: localName(system.name), figure: distanceFigure(at), line: { kind: 'system', orbits, at, colour: STAR_COLOURS[kind] ?? '#ffe6b0' },
      facts: [{ value: spec.companion ? t('reading.triple', { star: what }) : spec.stars.length > 1 ? t('reading.binary', { star: what }) : what }, orbits.length && { value: String(orbits.length), unit: t('reading.planets', { n: orbits.length }) }].filter(Boolean) },
  };
}

// ---- right: there -------------------------------------------------------------

/** What a goal is called, and what it is: { name, kind, facts }. */
export const goalWords = (goal) => target(goal);

function target(goal) {
  if (goal.port) return { name: localName(goal.port.site.name), kind: t('reading.station'), facts: [{ value: goal.port.bay.id, unit: t('reading.berth') }] };
  if (goal.hole) return { name: localName(goal.hole.name), kind: worldKind({ type: 'blackHole' }), facts: [] };
  if (goal.body) {
    const { body, destination: to } = goal, place = to?.label;
    // A spot picked on the map is where they are going; the world is only which one it is on.
    if (to?.place && place) return { name: place, kind: localName(body.name), on: localName(body.name), facts: [] };
    return { name: localName(body.name), kind: place || worldKind(body), facts: [gravityFigure(body.gravity), celsius(surfaceTemperatureK(body))] };
  }
  const { spec, bodyId } = goal, body = bodyId && spec.bodies.find(b => b.bodyId === bodyId);
  if (body) return { name: localName(body.name), kind: localName(spec.name), facts: [{ value: surfaceGravity(body.radius, body.isMoon, body.type).toFixed(2), unit: 'g' }, celsius(surfaceTemperatureK(body))] };
  if (bodyId) return { name: localName(goal.route.target.bodyName || spec.name), kind: worldKind({ type: 'blackHole' }), facts: [] };
  const worlds = spec.bodies.filter(b => !b.parentId).length;
  return { name: localName(spec.name), kind: starKind(starClass(spec.stars[0])), facts: worlds ? [{ value: String(worlds), unit: t('reading.planets', { n: worlds }) }] : [] };
}

/** A locked destination. `seconds` is the flight there when it is known; `lightYears`: how far its star is, when that is another. */
export function coursePlace(goal, { distance, lightYears = 0, seconds = null }) {
  const { name, kind, facts } = target(goal), line = { kind: 'route', progress: 0 }, figure = lightYears ? starFigure(lightYears) : distanceFigure(distance);
  const eta = seconds && { ...timeFigure(seconds), before: t('reading.about') }, action = t('prompt.depart');
  return {
    key: goal.label,
    mid: { eyebrow: [t('reading.course'), kind], name, figure, line, facts: [...facts, eta].filter(Boolean), action },
    rest: { name, figure, line, facts: eta ? [eta] : facts.slice(0, 1), action },
  };
}

/** A place on the world below. `flown`: the ship's program has her; `down`: metres until she should start down, by hand. */
export function wayPlace({ name, world, distance, seconds, share, down, flown }) {
  const figure = distanceFigure(distance), line = { kind: 'route', progress: clamp(share, 0, 1) };
  const eta = { ...timeFigure(seconds), before: flown ? t('reading.remaining') : t('reading.about') };
  const turn = !flown && down !== null && (down > 1000 ? { ...distanceFigure(down), before: t('reading.downIn') } : { value: t('reading.downNow') });
  const action = t(flown ? 'prompt.takeOver' : 'prompt.program'), facts = [turn, eta].filter(Boolean);
  return {
    key: 'way:' + name + flown, flying: flown,
    mid: { eyebrow: [flown ? t('reading.program') : t('reading.course'), world], name, figure, line, facts, action },
    rest: { name, figure, line, facts, action },
  };
}

// Between two systems she counts off the light years from the one star to the other.
function wayFigures(voyage, distance, lightYears) {
  const { plan, between, s } = voyage;
  if (!lightYears || !plan?.cross || !between && s >= plan.shift) return [distanceFigure(distance), speedFigure(voyage.shown)];
  if (!between) return [starFigure(lightYears), speedFigure(voyage.shown)];
  const each = lightYears / (plan.down - plan.shift);
  return [starFigure(each * (plan.down - s)), { value: starFigure(each * voyage.shown).value, unit: t('unit.lightYearsPerSecond') }];
}

/** On the way. The line runs with the clock, not the distance: that goes in the last seconds. */
export function voyagePlace(voyage, { distance = voyage.distance, lightYears = 0 } = {}) {
  const { goal, flying, plan } = voyage, { remaining } = voyage, to = target(goal);
  voyage.total = Math.max(voyage.total || 0, flying ? remaining : 0);
  const leaving = voyage.phase === 'drop' || voyage.phase === 'done';
  return {
    key: goal.label, flying,
    mid: { eyebrow: [voyagePhase(voyage), to.on].filter(Boolean), name: to.name,
      figure: plan && !leaving ? { before: flying ? t('reading.remaining') : t('reading.flightTime'), ...timeFigure(remaining) } : undefined,
      line: { kind: 'route', progress: leaving ? 1 : flying && voyage.total ? clamp(1 - remaining / voyage.total, 0, 1) : 0 },
      facts: wayFigures(voyage, distance, lightYears),
      action: voyage.between || leaving ? '' : flying ? t('prompt.exit') : t('prompt.cancel') },
  };
}

// ---- right, low down: the ground ----------------------------------------------

const STEP = 2, REACH = GROUND_SPAN + 4, STAND = 20;
const NOSE = -GEAR_PADS[0][1], MAIN = -GEAR_PADS[1][1], TRACK = GEAR_PADS[1][0];
const _up = new Vector3(), _ahead = new Vector3(), _side = new Vector3(), _at = new Vector3();

/**
 * The ground along the keel, in metres about `origin` (body frame), `ahead`
 * being where the bow points. Under the main legs it is the mean of the two
 * tracks, so that the drawn leg stands on the drawn ground.
 */
export function groundProfile(planet, origin, ahead) {
  const radius = origin.length();
  _up.copy(origin).divideScalar(radius);
  _ahead.copy(ahead).addScaledVector(_up, -ahead.dot(_up)).normalize();
  _side.crossVectors(_ahead, _up);
  const height = (m, x) => planet.surfaceRadius(_at.copy(origin).addScaledVector(_ahead, m).addScaledVector(_side, x).normalize()) - radius;
  const profile = [];
  for (let m = -REACH; m <= REACH; m += STEP) {
    const out = clamp((NOSE - m) / (NOSE - MAIN), 0, 1);
    profile.push([m, out > 0 ? (height(m, TRACK * out) + height(m, -TRACK * out)) / 2 : height(m, 0)]);
  }
  return profile;
}

/** Slope over the ship's own length and how far the ground strays from it. */
export function groundShape(profile) {
  const under = profile.filter(([m]) => Math.abs(m) <= STAND), n = under.length;
  const mx = under.reduce((s, p) => s + p[0], 0) / n, my = under.reduce((s, p) => s + p[1], 0) / n;
  const k = under.reduce((s, p) => s + (p[0] - mx) * (p[1] - my), 0) / under.reduce((s, p) => s + (p[0] - mx) ** 2, 0);
  return { middle: my, slope: Math.atan(Math.abs(k)) * 180 / Math.PI, rough: Math.max(...under.map(p => Math.abs(p[1] - my - k * (p[0] - mx)))) };
}

/**
 * Where the ship would come down. `pad` is what the landing search found, or
 * null; then it is the ground straight below, `below` in the body's frame.
 */
export function landingPlace(planet, { pad, below, ahead, weather }) {
  const eyebrow = [t('landing.below')];
  const bow = pad ? _side.set(0, 0, -1).applyQuaternion(pad.parkedLocalQuat).clone() : ahead;
  if (pad?.afloat) {
    const depth = Math.max(0, planet.seaRadius - planet.surfaceRadius(_at.copy(pad.padLocal).normalize()));
    return { mid: { eyebrow, name: t('landing.canSplash'), figure: { before: t('landing.depth'), value: depth < 10 ? depth.toFixed(1) : formatNumber(Math.round(depth)), unit: 'm' },
      line: { kind: 'ground', water: true, ship: { height: -SHIP_WATERLINE_Y, pitch: 0 }, profile: Array.from({ length: 2 * REACH / STEP + 1 }, (_, i) => [i * STEP - REACH, 0]) },
      facts: weather ? [{ value: String(Math.round(weather.sustained || 0)), unit: 'm/s', before: t('reading.wind') }] : [], action: t('prompt.landWater') } };
  }
  const origin = pad ? pad.padLocal : below.clone().setLength(planet.surfaceRadius(_at.copy(below).normalize()));
  const raw = groundProfile(planet, origin, bow), shape = groundShape(raw);
  const profile = raw.map(([m, h]) => [m, h - shape.middle]);
  const facts = [{ value: shape.rough.toFixed(1), unit: 'm', before: t('landing.relief') }];
  if (pad) {
    const pitch = Math.asin(clamp(bow.dot(_at.copy(origin).normalize()), -1, 1));
    return { mid: { eyebrow, name: t('landing.canLand'), figure: { before: t('landing.slope'), value: pad.slopeDeg.toFixed(1) + '°' },
      line: { kind: 'ground', profile, ship: { height: -shape.middle, pitch } }, facts, action: t('prompt.land') } };
  }
  const steep = [];
  for (let i = 1; i < profile.length; i++) {
    const [a, b] = [profile[i - 1], profile[i]];
    if (Math.atan2(Math.abs(b[1] - a[1]), b[0] - a[0]) * 180 / Math.PI > MAX_LANDING_SLOPE_DEG) steep.push([a, b]);
  }
  return { mid: { eyebrow, name: shape.slope > MAX_LANDING_SLOPE_DEG ? t('landing.tooSteep') : t('landing.tooRough'), figure: { before: t('landing.slope'), value: shape.slope.toFixed(1) + '°' },
    line: { kind: 'ground', profile, steep }, facts, action: t('prompt.hoverDrop') } };
}
