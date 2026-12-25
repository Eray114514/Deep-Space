// World data keeps its authored Chinese names: they come out of seeded rolls
// and some serve as identifiers. Only what the player reads is converted here.
import { BODY_NAMES, GREEK_ZH, SYSTEM_NAMES } from '../names.js';
import { isChinese, lang, LANGUAGES, t } from './index.js';

const LATIN = new Map([...SYSTEM_NAMES, ...BODY_NAMES].map(([zh, latin]) => [zh, latin]));
const GREEK_LATIN = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta', 'Eta', 'Theta'];
// base, survey qualifier, kind, component letter or moon numeral
const GENERATED = new RegExp(`^(.+?)(?: (${GREEK_ZH.join('|')})-(\\d{4}))?(星系|星)?((?: \\(AB\\))?(?: (?:[A-Za-z]|[IVX]+))?)$`);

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
  const latin = m && LATIN.get(m[1]);
  if (!latin) return name;
  const [, , greek, number, kind, suffix] = m;
  const base = greek ? `${latin} ${GREEK_LATIN[GREEK_ZH.indexOf(greek)]}-${number}` : latin;
  return kind === '星系' && !suffix ? t('name.system', { name: base }) : base + suffix;
}

/** A world, star, system or place name in the player's language. */
export function localName(name) {
  if (!name || isChinese()) return name;
  if (cachedFor !== lang()) { cache.clear(); cachedFor = lang(); }
  let out = cache.get(name);
  if (out === undefined) cache.set(name, out = convert(name));
  return out;
}
