// World data keeps its authored Chinese names: they come out of seeded rolls
// and some serve as identifiers. Only what the player reads is converted here.
import { designationLatin, HOME_NAMES, MOON_NAMES, STAR_NAMES, SYSTEM_NAMES, WORLD_THEMES } from '../celestial-names.js';
import { isChinese, lang, LANGUAGES, t } from './index.js';

const LATIN = new Map([...SYSTEM_NAMES, ...Object.values(STAR_NAMES).flat(), ...WORLD_THEMES.flat(), ...MOON_NAMES, HOME_NAMES.system, ...HOME_NAMES.bodies, ...HOME_NAMES.moons]);
// base, kind, then the pair it goes round, the letter of a star or world and the number of a moon
const GENERATED = /^(.+?)(星系|星)?((?: \(AB\))?(?: [A-Za-z])?(?: [IVX]+)?)$/;

// Authored names and survey terms are found by their Chinese wording.
let authored = null;
function authoredKey(name) {
  authored ??= new Map(Object.entries(LANGUAGES.find(language => language.code === 'zh-CN').messages)
    .filter(([key]) => key.startsWith('names.') || key.startsWith('term.'))
    .map(([key, zh]) => [zh, key]));
  return authored.get(name);
}

const cache = new Map();
let cachedFor = null;

function convert(name) {
  const key = authoredKey(name);
  if (key) return t(key);
  if (name.includes(' · ')) return name.split(' · ').map(convert).join(' · ');
  const m = GENERATED.exec(name);
  const latin = m && (LATIN.get(m[1]) ?? designationLatin(m[1]));
  if (!latin) return name;
  const [, , kind, suffix] = m;
  return kind === '星系' && !suffix ? t('name.system', { name: latin }) : latin + suffix;
}

/** The same as it is written on the boards of a port, whatever language the player reads. */
export function latinName(name) {
  const m = GENERATED.exec(name ?? ''), latin = m && (LATIN.get(m[1]) ?? designationLatin(m[1]));
  return latin ? latin + m[3] : name ?? '';
}

/** A world, star, system or place name in the player's language. */
export function localName(name) {
  if (!name || isChinese()) return name;
  if (cachedFor !== lang()) { cache.clear(); cachedFor = lang(); }
  let out = cache.get(name);
  if (out === undefined) cache.set(name, out = convert(name));
  return out;
}
