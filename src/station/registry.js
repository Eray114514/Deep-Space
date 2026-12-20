// Every authored orbital port, by the body it orbits. A star system builds a
// port together with its body, so a deferred body brings its port with it.
// The classes implement the Port contract in port.js.
import { HomePort, TIANQUE } from './tianque.js';
import { A01, D04 } from './port.js';
import { ZhenhaiYard, ZHENHAI } from './zhenhai.js';

// ?twinport=1 stands a second copy of Tianque up at Zhenhai's site in place
// of the yard. It keeps A01's geometry under Zhenhai's berth label, which
// separates a fault in the multi-port flow from a fault in the yard itself.
const query = new URLSearchParams(globalThis.location?.search ?? '');
const twin = query.get('twinport') === '1';

/**
 * @typedef {object} PortEntry
 * @property {object} site      Site record: id, name, type, bodyId, altitude, anchor, systemId.
 * @property {string[]} [alias] Extra names accepted by findPort(), lower case.
 * @property {boolean} [opening] The campaign starts here. It becomes system.homePort.
 * @property {(planet:object, hours:number)=>import('./port.js').Port} create
 */

/** @type {PortEntry[]} */
export const PORTS = [
  { site: TIANQUE, alias: ['tianque', 'tq'], opening: true, create: (planet, hours) => new HomePort(planet, hours) },
  { site: ZHENHAI, alias: ['zhenhai', 'zh'], create: twin
    ? (planet, hours) => new HomePort(planet, hours, { site: ZHENHAI, bay: Object.freeze({ ...A01, id: D04.id }) })
    : (planet, hours) => new ZhenhaiYard(planet, hours) },
];

// The campaign always opens here, wherever the player last docked.
export const OPENING_SITE = PORTS.find(entry => entry.opening).site;

export function portEntriesFor(systemId, bodyId) {
  return PORTS.filter(({ site }) => site.systemId === systemId && site.bodyId === bodyId);
}

// Among live ports, the one named by a site id, callsign, name or alias.
export function findPort(ports, key) {
  if (!key || !ports) return null;
  const name = String(key).toLowerCase();
  return ports.find(({ site }) => site.id.toLowerCase() === name || site.name === key
    || site.callsign?.toLowerCase() === name
    || PORTS.some(entry => entry.site === site && entry.alias?.includes(name))) ?? null;
}

export function nearestPort(ports, position) {
  let best = null, range = Infinity;
  for (const port of ports || []) {
    const d = port.posUniv.distanceToSquared(position);
    if (d < range) { range = d; best = port; }
  }
  return best;
}
