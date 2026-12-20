// Run with node tools/universe-scale-audit.js. No catalogue traversal at startup.
import { mkdirSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { generateSystemSpec, TIME_SCALE } from '../src/astronomy.js';
import { CELL, flightCatalog, GalaxyCatalog, HOME_SYSTEM_ID } from '../src/galaxy-layout.js';
import { ACTIVE_GALAXY_ID as galaxyId, applySystemBodyTuning, getGalaxyConfig, resolveBodyTuning } from '../src/world-config.js';
import { ACTIVE_SCALE, giantFactor, DEFAULT_FADE_END, LIGHT_FADE_WIDTH, lightFadeEnd, outerRadius, SEED_ORBIT_CAP, stellarExtent } from '../src/universe-scale.js';
import { PORTS } from '../src/station/registry.js';
import { DRIVE, planGiantTransit } from '../src/flight-drive.js';

const seed = getGalaxyConfig(galaxyId).seed;
const km = m => Math.round(m / 10) / 100;
const giant = b => b.type === 'gasGiant' || b.type === 'iceGiant';
const near = b => b.orbit.renderRadius * (1 - b.orbit.eccentricity);
const far = b => b.orbit.renderRadius * (1 + b.orbit.eccentricity);
const sitesFor = systemId => PORTS.map(p => p.site).filter(s => s.systemId === systemId);

// Keep the raw and giant-only layouts for comparison with the live profile.
export function candidate(systemId, { layout = true, giantsOnly = false } = {}) {
  if (giantsOnly) return { ...ACTIVE_SCALE, radiusFor(body, spec) {
    if (!body.isMoon) return body.radius * giantFactor(body.type);
    const parent = spec.bodies.find(p => p.bodyId === body.parentId);
    return body.radius * (giantFactor(parent.type) > 1 ? 9 : 1);
  } };
  const portAltitudes = new Map();
  for (const site of sitesFor(systemId)) {
    portAltitudes.set(site.bodyId, Math.max(site.altitude, portAltitudes.get(site.bodyId) ?? 0));
  }
  return {
    stellarFactor: 7, orbitFactor: layout ? 7 : null,
    clearance: 100000, portAltitudes, preserveSpeed: false,
    radiusFor(body) {
      if (body.isMoon) return body.radius * 9;
      if (body.type === 'gasGiant') return body.radius * 10;
      if (body.type === 'iceGiant') return body.radius * 8.5;
      if (systemId === HOME_SYSTEM_ID && body.bodyId === 'planet-0') return 2400000;
      return Math.min(4500000, body.radius * 7);
    },
  };
}

function measure(spec, report) {
  const { systemId, binaryOrbit, stars, bodies } = spec;
  const check = (kind, gap, left, right) => {
    if (!Number.isFinite(gap)) throw new Error('Invalid gap in ' + systemId);
    if (gap <= 0) (report.risks[kind] ??= []).push({ systemId, left, right, gapKm: km(gap) });
    report.minGapKm[kind] = Math.min(report.minGapKm[kind] ?? Infinity, km(gap));
  };
  if (spec.isBlackHoleSystem) {
    return Math.max(...stars.map(s => far(s) + s.radiusRender));
  }
  if (binaryOrbit) check('binary', near({ orbit: binaryOrbit }) - stars[0].radiusRender - stars[1].radiusRender, 'A', 'B');
  const starEdge = stellarExtent(stars, binaryOrbit);
  let edge = starEdge, previous = null;
  if (bodies.filter(b => !b.isMoon && b.orbit.renderRadius === SEED_ORBIT_CAP).length > 1) {
    report.sharedCapSystems.push(systemId);
  }
  for (const b of bodies) {
    const kind = b.isMoon ? 'moon' : giant(b) ? b.type : 'rock';
    report.radiusKm[kind].push(b.radius / 1000);
    // Relative to the parent at pericentre, per real second of accelerated clock.
    const e = b.orbit.eccentricity;
    const speed = 2 * Math.PI * b.orbit.renderRadius / (3600 * b.orbit.periodHours)
      * Math.sqrt((1 + e) / (1 - e)) * TIME_SCALE;
    if (speed > report.maxSpeed[kind].mps) report.maxSpeed[kind] = { systemId, id: b.bodyId, mps: speed };
    if (b.isMoon) continue;
    if (systemId === HOME_SYSTEM_ID && b.bodyId === 'planet-0') report.homeKm = b.radius / 1000;
    if (giant(b) && b.ringSystem.present) report.ringedGiants++;
    if (systemId === 'MW-0002' && giant(b)) {
      report.transits.push({ id: b.bodyId, name: b.name, radiusKm: km(b.radius),
        currentDriveSeconds: 2 * b.radius / DRIVE.cruiseLimit,
        fastSeconds: planGiantTransit(2 * b.radius).seconds });
    }

    const sites = sitesFor(systemId).filter(s => s.bodyId === b.bodyId);
    let extent = outerRadius(b);
    for (const site of sites) {
      const centre = b.radius + site.altitude;
      extent = Math.max(extent, centre);
      report.ports.push({ systemId, id: site.id, orbitKm: km(centre) });
      if (b.ringSystem.present) check('portRing', Math.max(b.radius * b.ringSystem.innerRadiusRatio - centre,
        centre - outerRadius(b)), site.id, b.bodyId);
    }
    let moonEdge = 0, lastMoon;
    for (const moon of bodies.filter(m => m.parentId === b.bodyId)) {
      const inner = near(moon) - moon.radius, outer = far(moon) + moon.radius;
      check('moonParent', inner - b.radius, b.bodyId, moon.bodyId);
      if (b.ringSystem.present) check('moonRing', Math.max(inner - outerRadius(b),
        b.radius * b.ringSystem.innerRadiusRatio - outer), b.bodyId, moon.bodyId);
      for (const site of sites) {
        const centre = b.radius + site.altitude;
        check('portMoon', Math.max(inner - centre, centre - outer), site.id, moon.bodyId);
      }
      if (lastMoon) check('moons', inner - moonEdge, lastMoon, moon.bodyId);
      if (outer > moonEdge) {
        moonEdge = outer;
        lastMoon = moon.bodyId;
      }
    }
    extent = Math.max(extent, moonEdge);
    check('primaryStar', near(b) - extent - starEdge, 'stars', b.bodyId);
    if (previous) check('primarySystems', near(b) - extent - edge, previous, b.bodyId);
    if (far(b) + extent > edge) {
      edge = far(b) + extent;
      previous = b.bodyId;
    }
  }
  return edge;
}

export function auditScale() {
  const catalog = flightCatalog(new GalaxyCatalog(seed));
  // Keep the original report keys for comparison to phase one.
  const variants = { current: () => null, radiiOnly: id => candidate(id, { layout: false }),
    giantsFirst: id => candidate(id, { giantsOnly: true }), live: () => ACTIVE_SCALE, repacked: candidate };
  const reports = {};
  const core = getGalaxyConfig(galaxyId).blackHoleSystem;
  const records = [...catalog.records, { ...core, kind: 'blackHole' }];
  const raw = records.map(star => generateSystemSpec(seed, star));
  for (const [label, profile] of Object.entries(variants)) {
    const radiusKm = { moon: [], rock: [], gasGiant: [], iceGiant: [] };
    const maxSpeed = Object.fromEntries(Object.keys(radiusKm).map(k => [k, { mps: 0 }]));
    const report = reports[label] = { seed, systems: catalog.records.length, special: core.id,
      radiusKm, maxSpeed, ringedGiants: 0, beyondLegacyLight: [], beyondLight: [], largestOrbitKm: 0,
      ports: [], transits: [], sharedCapSystems: [], risks: {}, minGapKm: {}, interSystem: { pairs: 0, minCellFactor: 0 } };
    const edges = raw.map(spec => {
      const systemId = spec.systemId;
      const projected = applySystemBodyTuning(spec, bodyId =>
        resolveBodyTuning({ galaxyId, seed, systemId, bodyId }), profile(systemId));
      const edge = measure(projected, report);
      if (edge > DEFAULT_FADE_END - LIGHT_FADE_WIDTH) report.beyondLegacyLight.push(systemId);
      if (edge > lightFadeEnd(projected) - LIGHT_FADE_WIDTH + 1e-4) report.beyondLight.push(systemId);
      report.largestOrbitKm = Math.max(report.largestOrbitKm, km(edge));
      return edge;
    });
    for (const [kind, radii] of Object.entries(radiusKm)) {
      radii.sort((a, b) => a - b);
      radiusKm[kind] = { count: radii.length, min: radii[0], median: radii[radii.length >> 1],
        max: radii.at(-1), smallerThanHome: radii.filter(r => r < report.homeKm).length };
    }
    // A conservative spatial budget only. The runtime can switch active
    // systems independently of these enclosing spheres.
    const space = report.interSystem;
    for (const [i, a] of records.entries()) {
      const [x, y, z] = a.positionCells;
      for (let j = 0; j < i; j++) {
        const b = records[j];
        const pos = b.positionCells;
        const d = Math.hypot(x - pos[0], y - pos[1], z - pos[2]) * CELL;
        const factor = (edges[i] + edges[j]) / d;
        if (factor >= 1) space.pairs++;
        if (factor > space.minCellFactor) Object.assign(space, { minCellFactor: factor, closest: [a.id, b.id] });
      }
    }
  }
  return reports;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const data = auditScale();
  const dir = 'test-results/universe-scale';
  mkdirSync(dir, { recursive: true });
  writeFileSync(dir + '/audit.json', JSON.stringify(data, null, 2) + '\n');
  for (const [name, report] of Object.entries(data)) {
    console.log(name, report.systems, 'systems, shared cap:', report.sharedCapSystems.length,
      'risk counts:', Object.fromEntries(Object.entries(report.risks).map(([k, v]) => [k, v.length])),
      'beyond full light (legacy / projected):', report.beyondLegacyLight.length, report.beyondLight.length,
      'system envelopes:', report.interSystem);
  }
  console.table(data.live.transits);
  console.log(dir + '/audit.json');
}
