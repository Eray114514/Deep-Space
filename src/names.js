// What the systems, planets and moons are called. The names themselves are in
// celestial-names.js; this hands them out over the whole catalogue at once, so
// that no two systems share one and none needs a number behind it.

import { generateStellarSpec } from './astronomy.js';
import { buildGalaxyCatalog, HOME_SYSTEM_ID, outwardFromHome } from './galaxy-layout.js';
import { makeRng, strHash32 } from './rng.js';
import { CONSTELLATIONS, GREEK, HOME_NAMES, MOON_NAMES, STAR_NAMES, SYSTEM_NAMES, WORLD_THEMES } from './celestial-names.js';

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
const LEGACY_ONSET = ['ka', 've', 'ro', 'na', 'mi', 'la', 'so', 'da', 'he', 'io'];
// Around home every star has a proper name. Farther out most go by the letter
// of their constellation, as they do in any real catalogue.
const NEAR = 60, WORLDS = 9;

function pick(rand, arr) { return arr[Math.floor(rand() * arr.length) % arr.length]; }
function shuffled(items, rand) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

// Retained for random universe seed generation; it is never shown as a body name.
export function makeWord(rand, minSyl = 2, maxSyl = 3) {
  const n = minSyl + Math.floor(rand() * (maxSyl - minSyl + 1));
  let out = '';
  for (let i = 0; i < n; i++) out += pick(rand, LEGACY_ONSET);
  return out.charAt(0).toUpperCase() + out.slice(1);
}

export function catalogueId(starCell) {
  const id = typeof starCell === 'string' ? starCell : starCell.id;
  const h = strHash32(`catalogue:${id}`);
  const parsed = id.split(',').map(Number);
  const coordinateId = parsed.length === 3 && parsed.every(Number.isFinite);
  const [x, y, z] = coordinateId
    ? parsed
    : [((h >>> 0) & 255) - 128, ((h >>> 8) & 127) - 63, ((h >>> 15) & 255) - 128];
  const hh = String((Math.abs(x * 7 + z * 13) + (h % 24)) % 24).padStart(2, '0');
  const mm = String((h >>> 5) % 60).padStart(2, '0');
  const sign = y < 0 ? '-' : '+';
  const dd = String((Math.abs(y * 3) + ((h >>> 11) % 90)) % 90).padStart(2, '0');
  const dm = String((h >>> 17) % 60).padStart(2, '0');
  // The sky-coordinate-looking prefix is for flavour. Finite catalogue IDs
  // use their stable record key as the unique suffix; old world-lab cell IDs
  // retain the compact signed tuple form.
  const enc = (n) => `${n < 0 ? 'M' : 'P'}${Math.abs(n).toString(36).toUpperCase()}`;
  const suffix = coordinateId
    ? `${enc(x)}${enc(y)}${enc(z)}`
    : id.replace(/[^a-z0-9]+/gi, '').toUpperCase();
  return `AF J${hh}${mm}${sign}${dd}${dm}-${suffix}`;
}

// (the first two letters mostly belong to stars that have names)
function designations(rand) {
  return shuffled(CONSTELLATIONS.flatMap(([zh, latin]) => GREEK.slice(2).map(([letter, name]) => [zh + letter, `${name} ${latin}`, 'catalogue'])), rand);
}

let register = null;
// Outward from home: which name each system has, and out of which family its
// worlds are named. A family comes round again only after all the others.
function registerFor(seed) {
  if (register?.seed === seed) return register;
  const rand = makeRng(`${seed}:names:v3`), order = outwardFromHome(seed).slice(1);
  const proper = shuffled(SYSTEM_NAMES, rand), lettered = designations(rand), systems = new Map();
  const taken = WORLD_THEMES.map(() => 0);
  // The famous stars first, each to one that is of its kind.
  const famous = new Map(), records = new Map(buildGalaxyCatalog(seed).map((record) => [record.id, record]));
  const waiting = Object.fromEntries(Object.entries(STAR_NAMES).map(([kind, names]) => [kind, [...names]]));
  for (const id of order) {
    const code = generateStellarSpec(seed, records.get(id)).stars[0].spectralClass, names = waiting[code.endsWith('III') ? 'III' : code[0]];
    // (red dwarfs are so many that theirs would all lie next door)
    if (names?.length && (code[0] !== 'M' || code.endsWith('III') || rand() < 0.3)) famous.set(id, names.shift());
  }
  let round = [];
  for (const [i, id] of order.entries()) {
    const own = famous.get(id), share = proper.length / (order.length - i);
    const named = !own && proper.length > 0 && (i < NEAR || rand() < share);
    if (!round.length) round = shuffled(WORLD_THEMES.keys(), rand);
    const theme = round.pop(), family = WORLD_THEMES[theme], from = taken[theme];
    taken[theme] += WORLDS;
    systems.set(id, { name: own ?? (named ? proper.pop() : lettered.pop()), worlds: Array.from({ length: WORLDS }, (_, k) => family[(from + k) % family.length]) });
  }
  return register = { seed, systems };
}

function entryFor(seed, id) {
  if (id === HOME_SYSTEM_ID) return { name: HOME_NAMES.system, worlds: HOME_NAMES.bodies };
  const known = registerFor(seed).systems.get(id);
  if (known) return known;
  // (a star outside the catalogue, as the tests and the world lab make them)
  const rand = makeRng(`${seed}:names:v3:${id}`);
  return { name: designations(rand)[0], worlds: shuffled(pick(rand, WORLD_THEMES), rand) };
}

const named = ([zh, latin, category], displayName, appliesTo) => ({
  zh, latin, displayName, appliesTo, sourceCategory: category === 'catalogue' ? '恒星星座命名' : '神话、天文、航天与地理',
});

/** The names of one system. `system.proper`: it has a name of its own, not a letter. */
export function generateCelestialNames(seed, starCell, bodyCount, moonCount = 0) {
  const id = typeof starCell === 'string' ? starCell : starCell.id;
  const { name, worlds } = entryFor(seed, id), home = id === HOME_SYSTEM_ID;
  const system = { ...named(name, `${name[0]}星系`, ['system', 'star']), proper: name[2] !== 'catalogue', catalogId: catalogueId(id) };
  const bodies = Array.from({ length: bodyCount }, (_, i) => { const it = worlds[i % worlds.length]; return named(it, `${it[0]}星`, ['planet', 'moon']); });
  if (!moonCount) return { system, bodies, moons: [] };
  const pool = shuffled(MOON_NAMES, makeRng(`${seed}:names:v3:moons:${id}`)).filter(([zh]) => zh !== name[0]);
  if (home) pool.unshift(...HOME_NAMES.moons);
  const moons = Array.from({ length: moonCount }, (_, i) => { const it = pool[i % pool.length]; return named(it, it[0], ['moon']); });
  return { system, bodies, moons };
}

/**
 * Around a star that goes by its letter only the worlds one could live on have
 * been given names. The others are lettered after the star, their moons numbered.
 */
export function letterBodies(system, bodies) {
  if (system.proper) return;
  const living = (body) => body.type === 'lush' || body.type === 'ocean';
  const letter = (body, zh, latin) => Object.assign(body, { name: zh, properName: zh, latinName: latin, nameSourceCategory: system.sourceCategory });
  for (const body of bodies) {
    if (body.isMoon) continue;
    const mark = ` ${String.fromCharCode(98 + body.orbitIndex)}`;
    if (!living(body)) letter(body, system.zh + mark, system.latin + mark);
    bodies.filter((moon) => moon.parentId === body.bodyId).forEach((moon, i) => {
      const number = ` ${ROMAN[i] || i + 1}`;
      moon.catalogName = body.properName + number;
      if (!living(moon)) letter(moon, body.properName + number, body.latinName + number);
    });
  }
}

export { ROMAN };
