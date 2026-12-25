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

const LIGHT_SPEED = 299792458;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---- figures ------------------------------------------------------------------

/** Metres as { value, unit }: 940 m, 5,250 km, 31.1 万 km, 1.8 亿 km. */
export function distanceFigure(metres) {
  const d = Math.max(0, metres);
  if (d < 1000) return { value: String(Math.round(d)), unit: 'm' };
  if (d < 1e5) return { value: (d / 1000).toFixed(1), unit: 'km' };
  if (d < 1e7) return { value: Math.round(d / 1000).toLocaleString('en-US'), unit: 'km' };
  const [v, unit] = d < 1e11 ? [d / 1e7, '万 km'] : [d / 1e11, '亿 km'];
  return { value: v < 100 ? v.toFixed(1) : Math.round(v).toLocaleString('en-US'), unit };
}
export const distanceText = metres => Object.values(distanceFigure(metres)).join(' ');

export function timeFigure(seconds) {
  const s = Math.max(1, Math.ceil(seconds));
  return s < 100 ? { value: String(s), unit: '秒' } : { value: String(Math.ceil(s / 60)), unit: '分' };
}

function speedFigure(speed) {
  if (speed >= .1 * LIGHT_SPEED) {
    const c = speed / LIGHT_SPEED;
    return { value: c < 10 ? c.toFixed(1) : Math.round(c).toLocaleString('en-US'), unit: '倍光速' };
  }
  return speed < 1000 ? { value: String(Math.round(speed)), unit: 'm/s' }
    : { value: speed < 1e5 ? (speed / 1000).toFixed(1) : Math.round(speed / 1000).toLocaleString('en-US'), unit: 'km/s' };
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

const WORLDS = {
  lush: ['繁茂类地行星', '繁茂卫星'], ocean: ['海洋行星', '海洋卫星'], desert: ['荒漠行星', '荒漠卫星'],
  ice: ['冰封行星', '冰封卫星'], lava: ['火山行星', '火山卫星'], barren: ['贫瘠行星', '贫瘠卫星'],
  toxic: ['剧毒行星', '剧毒卫星'], exotic: ['异象行星', '异象卫星'],
  gasGiant: ['气态巨行星'], iceGiant: ['冰巨行星'], blackHole: ['黑洞'],
};
export const worldKind = ({ type, isMoon }) => WORLDS[type]?.[isMoon ? 1 : 0] ?? WORLDS[type]?.[0] ?? '未知天体';

const STARS = { O: '蓝巨星', B: '蓝白主序星', A: '白色主序星', F: '黄白主序星', G: '黄矮星', K: '橙矮星', M: '红矮星', D: '白矮星' };
const STAR_COLOURS = { O: '#a9c4ff', B: '#bcd2ff', A: '#dbe6ff', F: '#fff6e4', G: '#ffe6b0', K: '#ffc98f', M: '#ffa878', D: '#eef4ff' };
const starClass = star => star?.spectralClass?.[0] ?? 'G';

const GASES = { 'N₂': '氮', 'O₂': '氧', 'Ar': '氩', 'CO₂': '二氧化碳', 'SO₂': '二氧化硫', 'CH₄': '甲烷', 'Cl₂': '氯', 'Xe': '氙', 'H₂': '氢', He: '氦' };
function air(atmosphere) {
  const [a, b] = (atmosphere?.composition || []).map(gas => GASES[gas]);
  if (!a) return '大气';
  return (a.length === 1 && b?.length === 1 ? a + b : a.length === 1 ? a + '质' : a) + '大气';
}

const GROUND = {
  shore: '河岸', stream: '河道', rock: '裸岩山地', grass: '疏林草地', forest: '林地', dryland: '旱地草原', snow: '雪原',
  ice: '冰原', sand: '沙地', regolith: '碎石荒原', ember: '熔岩地', ash: '火山灰原', slime: '菌沼', weird: '异象荒原',
};
const SEAS = { water: '开阔海面', toxic: '毒海', lava: '熔岩海' };
/** The kind of country under a direction, or null where there is no word for it. */
export function groundName(planet, direction, height) {
  if (planet.hasLiquid && height < planet.seaLevel) {
    return planet.liquid === 'water' && planet.seaLevel - height < 160 ? '近海' : SEAS[planet.liquid] ?? null;
  }
  const biome = planet.biomeAt?.(direction, height);
  if (biome === 'shore' && planet.hasLiquid && height < planet.seaLevel + 1.5) return '海岸';
  return GROUND[biome] ?? null;
}

const airless = planet => !((planet.atmosphere?.pressureBar ?? 1) >= .005);
export function skyName(planet, weather) {
  if (!weather || airless(planet)) return null;
  const wet = weather.precipitation || 0, kind = weather.precipitationKind;
  if (kind === 'snow' && wet > .06) return wet > .45 ? '大雪' : '雪';
  if (kind === 'rain' && wet > .06) return weather.storm > .55 ? '雷雨' : wet > .5 ? '大雨' : wet > .2 ? '雨' : '小雨';
  if (weather.storm > .7) return '风暴';
  const cover = weather.coverage ?? 0;
  return cover < .12 ? '晴' : cover < .38 ? '少云' : cover < .7 ? '多云' : '阴';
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
  const breath = planet.isGasGiant ? { value: '无固体地表', label: air(planet.atmosphere) }
    : airless(planet) ? { value: '近真空', label: '大气' }
      : pressure == null ? { value: air(planet.atmosphere) }
        : { value: pressure.toFixed(pressure < 10 ? 2 : 0), unit: 'bar', label: air(planet.atmosphere) };
  const here = planet.isGasGiant ? surfaceTemperatureK(planet) : weather?.temperatureK ?? surfaceTemperatureK(planet);
  return {
    key: 'world:' + planet.bodyId, name: planet.name,
    open: { eyebrow: [home, worldKind(planet)].filter(Boolean), name: planet.name, figure: { value: clock(hours), unit: '当地' }, line,
      facts: [{ ...gravity, label: '重力' }, { ...celsius(surfaceTemperatureK(planet)), label: planet.isGasGiant ? '云顶气温' : '平均气温' }, breath] },
    rest: { name: planet.name, figure: { value: clock(hours) }, line,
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
    !airless(planet) && weather && { value: String(Math.round(weather.sustained || 0)), unit: 'm/s', before: '风' }].filter(Boolean);
  return {
    key: 'ground:' + planet.bodyId, name,
    mid: { eyebrow: [planet.name, sky].filter(Boolean), name, figure, line, facts },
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
  const what = spec.isBlackHoleSystem || spec.compactObjects?.length && !spec.bodies.length ? '黑洞' : STARS[kind];
  return {
    key: 'system:' + spec.systemId, name: system.name,
    rest: { name: system.name, figure: distanceFigure(at), line: { kind: 'system', orbits, at, colour: STAR_COLOURS[kind] ?? '#ffe6b0' },
      facts: [{ value: (spec.stars.length > 1 ? '双星 ' : '') + what }, orbits.length && { value: String(orbits.length), unit: '颗行星' }].filter(Boolean) },
  };
}

// ---- right: there -------------------------------------------------------------

function target(goal) {
  if (goal.port) return { name: goal.port.site.name, kind: '空间站', facts: [{ value: goal.port.bay.id, unit: '泊位' }] };
  if (goal.hole) return { name: goal.hole.name, kind: worldKind({ type: 'blackHole' }), facts: [] };
  if (goal.body) {
    const { body } = goal, place = goal.destination?.label;
    return { name: body.name, kind: place || worldKind(body), facts: [gravityFigure(body.gravity), celsius(surfaceTemperatureK(body))] };
  }
  const { spec, bodyId } = goal, body = bodyId && spec.bodies.find(b => b.bodyId === bodyId);
  if (body) return { name: body.name, kind: spec.name, facts: [{ value: surfaceGravity(body.radius, body.isMoon, body.type).toFixed(2), unit: 'g' }, celsius(surfaceTemperatureK(body))] };
  if (bodyId) return { name: goal.route.target.bodyName || spec.name, kind: worldKind({ type: 'blackHole' }), facts: [] };
  const worlds = spec.bodies.filter(b => !b.parentId).length;
  return { name: spec.name, kind: STARS[starClass(spec.stars[0])], facts: worlds ? [{ value: String(worlds), unit: '颗行星' }] : [] };
}

/** A locked destination. `seconds` is the flight there when it is known; `key` hides the key where there is none. */
export function coursePlace(goal, { distance, seconds = null, key = true }) {
  const { name, kind, facts } = target(goal), line = { kind: 'route', progress: 0 }, figure = distanceFigure(distance);
  const eta = seconds && { ...timeFigure(seconds), before: '约' }, action = key ? '[G] 出发' : '';
  return {
    key: goal.label,
    mid: { eyebrow: ['航标', kind], name, figure, line, facts: [...facts, eta].filter(Boolean), action },
    rest: { name, figure, line, facts: eta ? [eta] : facts.slice(0, 1), action },
  };
}

/** On the way. The line runs with the clock, not the distance: that goes in the last seconds. */
export function voyagePlace(voyage, { distance = voyage.distance, key = true } = {}) {
  const { goal, flying, plan } = voyage, { remaining } = voyage;
  voyage.total = Math.max(voyage.total || 0, flying ? remaining : 0);
  const leaving = voyage.phase === 'drop' || voyage.phase === 'done';
  return {
    key: goal.label, flying,
    mid: { eyebrow: [voyagePhase(voyage)].filter(Boolean), name: target(goal).name,
      figure: plan && !leaving ? { before: flying ? '剩余' : '航程', ...timeFigure(remaining) } : undefined,
      line: { kind: 'route', progress: leaving ? 1 : flying && voyage.total ? clamp(1 - remaining / voyage.total, 0, 1) : 0 },
      facts: [distanceFigure(distance), speedFigure(voyage.shown)],
      action: !key || voyage.between || leaving ? '' : flying ? '[G] 退出' : '[G] 取消' },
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
export function landingPlace(planet, { pad, below, ahead, weather, key = true }) {
  const eyebrow = ['下方落点'];
  const bow = pad ? _side.set(0, 0, -1).applyQuaternion(pad.parkedLocalQuat).clone() : ahead;
  if (pad?.afloat) {
    const depth = Math.max(0, planet.seaRadius - planet.surfaceRadius(_at.copy(pad.padLocal).normalize()));
    return { mid: { eyebrow, name: '可以降落', figure: { before: '水深', value: depth < 10 ? depth.toFixed(1) : Math.round(depth).toLocaleString('en-US'), unit: 'm' },
      line: { kind: 'ground', water: true, ship: { height: -SHIP_WATERLINE_Y, pitch: 0 }, profile: Array.from({ length: 2 * REACH / STEP + 1 }, (_, i) => [i * STEP - REACH, 0]) },
      facts: weather ? [{ value: String(Math.round(weather.sustained || 0)), unit: 'm/s', before: '风' }] : [], action: key ? '[L] 水面降落' : '' } };
  }
  const origin = pad ? pad.padLocal : below.clone().setLength(planet.surfaceRadius(_at.copy(below).normalize()));
  const raw = groundProfile(planet, origin, bow), shape = groundShape(raw);
  const profile = raw.map(([m, h]) => [m, h - shape.middle]);
  const facts = [{ value: shape.rough.toFixed(1), unit: 'm', before: '起伏' }];
  if (pad) {
    const pitch = Math.asin(clamp(bow.dot(_at.copy(origin).normalize()), -1, 1));
    return { mid: { eyebrow, name: '可以着陆', figure: { before: '坡度', value: pad.slopeDeg.toFixed(1) + '°' },
      line: { kind: 'ground', profile, ship: { height: -shape.middle, pitch } }, facts, action: key ? '[L] 着陆' : '' } };
  }
  const steep = [];
  for (let i = 1; i < profile.length; i++) {
    const [a, b] = [profile[i - 1], profile[i]];
    if (Math.atan2(Math.abs(b[1] - a[1]), b[0] - a[0]) * 180 / Math.PI > MAX_LANDING_SLOPE_DEG) steep.push([a, b]);
  }
  return { mid: { eyebrow, name: shape.slope > MAX_LANDING_SLOPE_DEG ? '坡度过大' : '地面崎岖', figure: { before: '坡度', value: shape.slope.toFixed(1) + '°' },
    line: { kind: 'ground', profile, steep }, facts, action: key ? '[L] 悬停跳伞' : '' } };
}
