// Text lookup for every player-facing string. Language files hold flat,
// meaningful keys; anything missing falls back to English, then Chinese.
import * as files from './languages.js';
import { gamePrefs } from '../game-prefs.js';

export const LANGUAGES = Object.values(files);
const byCode = Object.fromEntries(LANGUAGES.map(language => [language.code, language]));
const fallbacks = [byCode.en, byCode['zh-CN']];
// Node runs the test suite against the authored Chinese; its navigator says en-US.
const inNode = typeof process !== 'undefined' && !!process.versions?.node;
const hasPage = typeof document !== 'undefined' && !!document.documentElement;

export function matchLanguage(tag) {
  if (!tag) return null;
  const want = String(tag).toLowerCase();
  if (want === 'zh' || want.startsWith('zh-')) return byCode['zh-CN'].code;
  const exact = LANGUAGES.find(l => l.code.toLowerCase() === want);
  const near = exact || LANGUAGES.find(l => l.code.toLowerCase().split('-')[0] === want.split('-')[0]);
  return near ? near.code : null;
}

let override = !inNode && typeof location !== 'undefined'
  ? matchLanguage(new URLSearchParams(location.search).get('lang')) : null;
let choice = 'auto';

function resolve() {
  if (inNode || typeof window === 'undefined') return 'zh-CN';
  const picked = override || matchLanguage(choice === 'auto' ? null : choice);
  if (picked) return picked;
  for (const tag of navigator.languages || [navigator.language]) {
    const match = matchLanguage(tag);
    if (match) return match;
  }
  return 'en';
}

let current = byCode['zh-CN'];
let plurals = new Intl.PluralRules(current.code);
const listeners = new Set();
const missing = new Set();

export const lang = () => current.code;
export const isChinese = () => current.code.startsWith('zh');

function lookup(key) {
  for (const language of [current, ...fallbacks]) {
    const message = language.messages[key];
    if (message !== undefined && message !== '') return message;
  }
  if (!missing.has(key)) { missing.add(key); console.warn('Missing text: ' + key); }
  return '';
}

/** The text for `key`, with {name} placeholders filled; `vars.n` picks a plural form. */
export function t(key, vars) {
  let message = lookup(key);
  if (message && typeof message === 'object' && !Array.isArray(message)) {
    message = message[plurals.select(Number(vars?.n))] || message.other;
  }
  if (!vars || typeof message !== 'string') return message;
  return message.replace(/\{(\w+)\}/g, (_, name) => vars[name] ?? '');
}

export const formatNumber = (value, options) => value.toLocaleString(current.code, options);

// Text already in the page. `data-i18n` replaces the element's own words and
// leaves icons and keycaps beside them in place; `data-i18n-nodes` names one
// key per run of words between such children.
const textNodes = el => [...el.childNodes].filter(node => node.nodeType === 3 && node.data.trim());
function setRun(node, text) {
  const [, before, , after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(node.data);
  const next = before + text + after;
  if (node.data !== next) node.data = next;
}

export function applyDom(root = hasPage ? document : null) {
  if (!root?.querySelectorAll) return;
  for (const el of root.querySelectorAll('[data-i18n]')) {
    const text = t(el.dataset.i18n);
    if (!el.firstElementChild) { if (el.textContent !== text) el.textContent = text; continue; }
    const [node] = textNodes(el);
    if (node) setRun(node, text); else el.append(text);
  }
  for (const el of root.querySelectorAll('[data-i18n-nodes]')) {
    const nodes = textNodes(el);
    el.dataset.i18nNodes.split(/\s+/).forEach((key, i) => { if (nodes[i]) setRun(nodes[i], t(key)); });
  }
  for (const el of root.querySelectorAll('[data-i18n-html]')) el.innerHTML = t(el.dataset.i18nHtml);
  for (const [attribute, data] of [['aria-label', 'i18nAria'], ['placeholder', 'i18nPlaceholder'], ['alt', 'i18nAlt']]) {
    for (const el of root.querySelectorAll(`[data-${data.replace(/[A-Z]/g, c => '-' + c.toLowerCase())}]`)) {
      el.setAttribute(attribute, t(el.dataset[data]));
    }
  }
}

// Elements whose words the game writes at run time. A function is kept and run
// again on a language change; a plain string releases the element.
const bound = new Map();
export function say(el, text, property = 'textContent') {
  if (!el) return;
  const live = typeof text === 'function';
  if (property === 'textContent' && el.dataset?.i18n) delete el.dataset.i18n;
  // One element often holds several wordings, such as a placeholder and a label.
  const properties = bound.get(el) || new Map();
  if (live) properties.set(property, text);
  else properties.delete(property);
  if (properties.size) bound.set(el, properties);
  else bound.delete(el);
  const value = live ? text() : text;
  if (el[property] !== value) el[property] = value;
}
/** The words of a string or of a function that makes them. */
export const words = text => (typeof text === 'function' ? text() : text);

/** Runs after the page text has been replaced; returns an unsubscribe. */
export function onLanguageChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

function use(code) {
  const next = byCode[code];
  const changed = next !== current;
  current = next;
  plurals = new Intl.PluralRules(code);
  if (hasPage) document.documentElement.lang = code;
  if (!changed) return;
  applyDom();
  for (const [el, properties] of bound) {
    for (const [property, text] of properties) el[property] = text();
  }
  for (const fn of listeners) fn(code);
}

let first = true;
gamePrefs.subscribe((prefs) => {
  const next = prefs.game.language;
  if (!first && next === choice) return;
  // A choice made in Settings outranks the address bar.
  if (!first) override = null;
  first = false;
  choice = next;
  use(resolve());
});
if (!inNode && typeof window !== 'undefined') window.addEventListener?.('languagechange', () => use(resolve()));
