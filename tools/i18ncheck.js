// Checks the language files against each other and against the keys the game
// asks for. With --new it writes an empty language file to translate into.
//
//   node tools/i18ncheck.js
//   node tools/i18ncheck.js --new ja "日本語"
import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as LANGUAGES from '../src/i18n/languages.js';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const languages = Object.values(LANGUAGES);
const byCode = Object.fromEntries(languages.map(language => [language.code, language]));
const en = byCode.en.messages;
const zh = byCode['zh-CN'].messages;

const forms = value => (typeof value === 'string' ? [value] : Array.isArray(value) ? [] : Object.values(value));
const placeholders = value => [...new Set(forms(value).flatMap(text => text.match(/\{\w+\}/g) || []))].sort().join(' ');
const kind = value => (Array.isArray(value) ? 'list' : typeof value === 'object' ? 'plural' : 'text');
const quote = text => `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;

function template(code, name) {
  if (!/^[a-z]{2,3}(-\w+)*$/i.test(code)) throw new Error(`not a language code: ${code}`);
  const file = join(SRC, 'i18n', `${code}.js`);
  if (existsSync(file)) throw new Error(`${file} already exists`);
  const lines = Object.entries(en).map(([key, value]) => {
    // Lists carry number formats, not words: start from the English ones.
    if (Array.isArray(value)) return `    // ${JSON.stringify(value)}\n    ${quote(key)}: ${JSON.stringify(value)},`;
    const source = typeof value === 'string' ? value : JSON.stringify(value);
    const empty = typeof value === 'string' ? "''" : `{ ${Object.keys(value).map(form => `${form}: ''`).join(', ')} }`;
    return `    // ${source.replace(/\n/g, '\\n')}\n    ${quote(key)}: ${empty},`;
  });
  writeFileSync(file, `// ${name}. Fill in each empty string; what stays empty is shown in English.
// The comment above each entry is the English text. See GLOSSARY.md.
export default {
  code: ${quote(code)},
  name: ${quote(name)},
  messages: {
${lines.join('\n')}
  },
};
`);
  console.log(`Wrote src/i18n/${code}.js. Register it with this line in src/i18n/languages.js:`);
  console.log(`export { default as ${code.replace(/-/g, '')} } from './${code}.js';`);
}

function sources(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'i18n' ? [] : sources(path);
    return entry.name.endsWith('.js') ? [path] : [];
  });
}

function check() {
  const errors = [], warnings = [];
  const keys = new Set([...Object.keys(en), ...Object.keys(zh)]);
  for (const { code, name, messages } of languages) {
    if (!name) errors.push(`${code}: no name`);
    for (const key of keys) {
      if (!(key in messages)) { errors.push(`${code}: missing ${key}`); continue; }
      const value = messages[key], reference = en[key] ?? zh[key];
      if (kind(value) === 'list') continue;
      // An empty string is a fair translation only where English or Chinese has one.
      if (forms(value).some(text => !text) && forms(reference).every(Boolean)) {
        (code === 'en' || code === 'zh-CN' ? errors : warnings).push(`${code}: empty ${key}`);
        continue;
      }
      if (kind(value) === 'plural' && !value.other) errors.push(`${code}: ${key} has no "other" form`);
      if (placeholders(value) !== placeholders(reference)) {
        errors.push(`${code}: ${key} takes [${placeholders(value)}], English takes [${placeholders(reference)}]`);
      }
    }
    for (const key of Object.keys(messages)) if (!keys.has(key)) errors.push(`${code}: unknown key ${key}`);
  }

  const known = [...keys];
  const need = (key, where) => { if (!keys.has(key)) errors.push(`${where}: no such key ${key}`); };
  const root = join(SRC, '..');
  for (const path of [...sources(SRC), join(root, 'index.html')]) {
    const text = readFileSync(path, 'utf8');
    const where = path.slice(root.length).replace(/\\/g, '/').replace(/^\//, '');
    for (const [, key] of text.matchAll(/(?<![\w.$])t\(\s*'([^'$]+)'\s*[,)]/g)) need(key, where);
    for (const [, key] of text.matchAll(/data-i18n(?:-html|-aria|-placeholder|-alt)?="([\w.-]+)"/g)) need(key, where);
    for (const [, list] of text.matchAll(/data-i18n-nodes="([^"]+)"/g)) for (const key of list.split(/\s+/)) need(key, where);
    // Keys built from a fixed beginning: at least one must start that way.
    for (const [, prefix] of text.matchAll(/(?<![\w.$])t\(\s*(?:`([\w.-]+\.)\$\{)/g)) {
      if (!known.some(key => key.startsWith(prefix))) errors.push(`${where}: no key begins ${prefix}`);
    }
    for (const [, prefix] of text.matchAll(/data-i18n(?:-\w+)?="([\w.-]+\.)\$\{/g)) {
      if (!known.some(key => key.startsWith(prefix))) errors.push(`${where}: no key begins ${prefix}`);
    }
  }

  // The settings rows ask for their words by row name, out of sight of the scan above.
  const menu = readFileSync(join(SRC, 'graphics-menu.js'), 'utf8');
  for (const [, row, spec] of menu.matchAll(/^  '([a-z]+\.\w+)': \[(.*)\],\r?$/gm)) {
    for (const part of /\}, true$/.test(spec) ? ['label', 'desc', 'tip'] : ['label', 'desc']) {
      need(`settings.${row}.${part}`, 'src/graphics-menu.js');
    }
  }

  for (const line of warnings) console.warn('warning:', line);
  for (const line of errors) console.error('error:', line);
  if (errors.length) process.exit(1);
  console.log(`i18n OK: ${languages.length} languages, ${keys.size} keys`);
}

const at = process.argv.indexOf('--new');
if (at >= 0) {
  const [code, name] = process.argv.slice(at + 1);
  if (!code || !name) throw new Error('usage: node tools/i18ncheck.js --new <code> "<its own name>"');
  template(code, name);
} else check();
