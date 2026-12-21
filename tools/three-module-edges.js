// Module edge parsing shared by the static build and the import regression test.
// Both must agree on what counts as a module URL; any drift between them would
// let the build leave a URL unversioned while the test never looks at it.
import { parse } from 'acorn';
import { simple as walk } from 'acorn-walk';

// r188 ships five ESM bundles: core (shared math/scene/material primitives),
// module (WebGLRenderer), nodes (shared Node/TSL graph), tsl, and webgpu.
export const THREE_VENDOR_FILES = [
  'three.core.js',
  'three.module.js',
  'three.nodes.js',
  'three.tsl.js',
  'three.webgpu.js',
];

export const IMPORT_MAP_RE = /<script type="importmap">\s*([\s\S]*?)\s*<\/script>/;

export function stripQuery(specifier) {
  return specifier.split(/[?#]/)[0];
}

export function isRelativeSpecifier(specifier) {
  return specifier.startsWith('./') || specifier.startsWith('../');
}

function moduleString(node) {
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node?.type === 'TemplateLiteral' && !node.expressions.length) return node.quasis[0].value.cooked;
  return null;
}

function isImportMetaProperty(node, prop) {
  return node?.type === 'MemberExpression'
    && !node.computed
    && node.object?.type === 'MetaProperty'
    && node.object.meta?.name === 'import'
    && node.object.property?.name === 'meta'
    && node.property?.type === 'Identifier'
    && node.property.name === prop;
}

// Every string-literal module URL in a module, in source order:
//   static  - import / export ... from
//   dynamic - import(...)
//   resolve - import.meta.resolve(...)
//   worker  - new URL('./x.js', import.meta.url), the module worker entry form
// start/end cover the literal including its quotes so callers can rewrite it.
export function collectModuleEdges(text) {
  const tree = parse(text, { ecmaVersion: 'latest', sourceType: 'module' });
  const edges = [];
  const add = (kind, node) => {
    const value = moduleString(node);
    if (value !== null) edges.push({ kind, value, start: node.start, end: node.end });
  };
  const fromSource = (node) => add('static', node.source);
  walk(tree, {
    ImportDeclaration: fromSource,
    ExportNamedDeclaration: fromSource,
    ExportAllDeclaration: fromSource,
    ImportExpression: (node) => add('dynamic', node.source),
    CallExpression(node) {
      if (isImportMetaProperty(node.callee, 'resolve')) add('resolve', node.arguments[0]);
    },
    NewExpression(node) {
      if (node.callee?.type !== 'Identifier' || node.callee.name !== 'URL' || node.arguments.length !== 2) return;
      const [url, base] = node.arguments;
      if (!isImportMetaProperty(base, 'url')) return;
      const clean = stripQuery(moduleString(url) || '');
      if (isRelativeSpecifier(clean) && clean.endsWith('.js')) add('worker', url);
    },
  });
  return edges.sort((a, b) => a.start - b.start);
}

export function groupEdges(edges) {
  const grouped = { static: [], dynamic: [], resolve: [], worker: [] };
  for (const { kind, value } of edges) grouped[kind].push(value);
  return grouped;
}

// './a.js?x=1#h' -> './a.js?x=1&v=<version>#h'; an existing v is replaced.
export function withVersion(specifier, version) {
  const url = new URL(specifier, 'https://build.invalid/');
  url.searchParams.set('v', version);
  return stripQuery(specifier) + url.search + url.hash;
}

export function replaceEdges(text, edits) {
  for (const { start, end, value } of [...edits].sort((a, b) => b.start - a.start)) {
    text = text.slice(0, start) + JSON.stringify(value) + text.slice(end);
  }
  return text;
}
