// Conservative migration inventory. Keep generic .type hits in the output
// for review rather than silently dropping aliases or treating all as planets.
import { readdir, readFile } from 'node:fs/promises';
import { parse } from 'acorn';
import { fullAncestor } from 'acorn-walk';
import { TYPES } from '../src/planet.js';

function owner(file) {
  if (/^(planet|astronomy|universe-scale|galaxy|world-config|arrival-target)\./.test(file)) return 'formation and assembly';
  if (/^(sysview|starmap|ui|photo|hud|walkdial)/.test(file)) return 'map and UI';
  if (/^(vegetation|scatter|plant|rock|farflora|flora)/.test(file)) return 'ecology and rocks';
  if (/^(cloud|weather|atmosphere|ocean|water|ring|gas-giant)/.test(file)) return 'environment';
  if (/^(terrain|quadtree|webgpu|shader|material)/.test(file)) return 'terrain and rendering';
  return 'gameplay and integration';
}

export async function typeReads() {
  const labels = new Set([...Object.keys(TYPES), 'iceGiant', 'gasGiant', 'artificialHabitat']);
  const report = [];
  const files = (await readdir('src', { recursive: true })).filter(f => f.endsWith('.js')).sort();
  for (const name of files) {
    const file = name.replaceAll('\\', '/');
    const source = await readFile('src/' + file, 'utf8');
    const lines = source.split('\n'), hits = new Map();
    function add(node, reason) {
      const line = node.loc.start.line;
      if (!hits.has(line)) hits.set(line, { line, reasons: [], code: lines[line - 1].trim().slice(0, 230) });
      const hit = hits.get(line);
      if (!hit.reasons.includes(reason)) hit.reasons.push(reason);
    }
    const ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module', locations: true });
    fullAncestor(ast, (node, _, ancestors) => {
      const parent = ancestors.at(-2);
      if (node.type === 'Literal' && labels.has(node.value)) add(node, 'label');
      if (node.type === 'ObjectExpression' || node.type === 'ObjectPattern') {
        for (const prop of node.properties) {
          const key = prop.key?.name ?? prop.key?.value;
          if (labels.has(key)) add(prop, 'label-key');
          if (key === 'type' && node.type === 'ObjectPattern') add(prop, 'destructure');
        }
      }
      if (node.type === 'MemberExpression') {
        if (node.object.name === 'TYPES') add(node, 'type-table');
        if ((node.computed ? node.property.value : node.property.name) === 'type') {
          if (parent?.type === 'AssignmentExpression' && parent.left === node && parent.operator === '=') return;
          const object = source.slice(node.object.start, node.object.end);
          add(node, /planet|body|moon|nearest|^p$|^spec$/i.test(object) ? 'body-member' : 'generic-member');
        }
      }
      if (node.type === 'Identifier' && /^(type|planetType|bodyType)$/.test(node.name)) add(node, 'identifier');
    });
    if (hits.size) report.push({ file: 'src/' + file, owner: owner(file),
      hits: [...hits.values()].sort((a, b) => a.line - b.line) });
  }
  return { scanned: files.length, files: report };
}
