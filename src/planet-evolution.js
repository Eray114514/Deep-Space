// Compact, deterministic game model. Physical radii and orbits in this module
// never depend on presentation radii, nav speed or the ephemeris clock.
import { makeRng } from './rng.js';
import { clamp, smoothstep } from './noise.js';

const G = 6.6743e-11, earthKg = 5.9722e24, solarKg = 1.98847e30;
const AU = 149597870700, sigma = 5.670374419e-8;
const unit = x => clamp(x, 0, 1);
const blend = (a, b, t) => a + t * (b - a);

// Synchronous eccentricity tide, orbit averaged, fixed effective k2/Q.
// Bound the heating proxy as strong dissipation damps the eccentricity.
export function tidalFlux(parentKg, radiusM, orbitM, eccentricity, loss) {
  const n = Math.sqrt(G * parentKg / orbitM ** 3);
  const flux = (10.5 / (4 * Math.PI)) * loss * G * parentKg ** 2 * radiusM ** 3
    * n * eccentricity ** 2 / orbitM ** 6;
  return 18 * flux / (18 + flux);
}

function inventory(body, parent, disk, rank) {
  const rng = makeRng(body.seed + ':inventory:1');
  const giant = !body.landable;
  const massKg = body.massEarth * earthKg;
  const orbitAU = parent ? parent.orbit.semiMajorAU : body.orbit.semiMajorAU;
  const birthplaceAU = parent ? parent.formation.birthplaceAU : orbitAU * (.68 + 1.8 * rng() ** 2);
  const cold = smoothstep(.44, 1.35, birthplaceAU / disk.snowLine);
  const captured = !!parent && rng() < .18;
  // Radial fractionation in a circumplanetary disk. Captures sample their
  // original reservoir instead. No surface label participates in this draw.
  const source = parent && !captured ? unit(.58 * cold + .54 * rank - .51) : cold;
  const metal = unit(.32 + disk.metallicity * .21 + (rng() - .5) * .23);
  const delivery = rng();
  const gas = giant ? .5 + .42 * rng() : 0;
  const condensed = unit(source * (.16 + .57 * delivery) + .13 * delivery ** 3);
  const ice = condensed * (1 - gas), rock = 1 - gas - ice;
  const density = giant ? 780 + 970 * rng() : (1 / (rock / (3060 + 2790 * metal) + ice / 1250))
    * (1 + .26 * Math.log1p(body.massEarth));
  const radiusM = Math.cbrt(3 * massKg / (4 * Math.PI * density));
  const escape = Math.sqrt(2 * G * massKg / radiusM);
  const retention = unit(escape / (1650 + 9 * body.equilibriumK));
  return { massKg, radiusM, density, rock, ice, gas, metal, delivery, retention, birthplaceAU,
    satelliteFormation: parent ? captured ? 'capture' : 'coaccretion' : 'primary' };
}

// Pack outside the fluid disruption limit and the ring edge. Keep neighbouring
// radial envelopes disjoint even at opposite apsides. Resolve compact legacy
// systems by moving the physical host orbit, never the navigation orbit.
function pack(host, moons, stellarKg, previousEdge) {
  const f = host.formation;
  const rocheRing = host.ringSystem?.present ? host.ringSystem.outerRadiusRatio : 1;
  let edge = rocheRing * f.radiusM;
  for (const moon of moons) {
    const m = moon.formation, rng = makeRng(moon.seed + ':migration:1');
    const initialE = .008 + rng() * .11;
    const eccentricity = initialE * (.001 + (.03 + .11 * Math.exp(-m.ageGyr / 4)) * rng() ** 3);
    const disruptionM = f.radiusM * 2.45 * Math.cbrt(f.density / m.density);
    const inner = Math.max(disruptionM, edge + m.radiusM, 2.8 * f.radiusM);
    const orbitM = inner * (moons.length === 1 ? 1.42 + 2.45 * rng() : 1.34 + .55 * rng()) / (1 - eccentricity);
    const periodS = 2 * Math.PI * Math.sqrt(orbitM ** 3 / (G * (m.massKg + f.massKg)));
    m.orbit = { orbitM, periodS, initialE, eccentricity, disruptionM };
    edge = orbitM * (1 + eccentricity) + m.radiusM;
  }
  const eccentricity = host.orbit.eccentricity;
  const hillRatio = Math.cbrt(f.massKg / (3 * stellarKg));
  const pericentre = Math.max(host.orbit.semiMajorAU * AU * (1 - eccentricity),
    edge / (.42 * hillRatio), previousEdge + edge * 1.1);
  const orbitM = pericentre / (1 - eccentricity);
  f.orbit = { orbitM, eccentricity, hillM: pericentre * hillRatio,
    periodS: 2 * Math.PI * Math.sqrt(orbitM ** 3 / (G * (stellarKg + f.massKg))) };
  return orbitM * (1 + eccentricity) + edge;
}

function evolve(body, parent, disk) {
  const f = body.formation, p = parent?.formation;
  const orbit = f.orbit;
  const irradiation = disk.fluxAtAU / ((p ?? f).orbit.orbitM / AU) ** 2;
  const ratio = p ? p.radiusM / orbit.orbitM : 0;
  const eclipse = ratio ? Math.asin(ratio) / Math.PI * Math.max(.1, 1 - Math.abs(body.orbit.inclination) / ratio) : 0;
  const reflected = p ? irradiation * p.albedo * ratio ** 2 * .25 : 0;
  const thermal = p ? (p.heat.absorbed + p.heat.internal) * ratio ** 2 * .25 : 0;
  const tides = p ? tidalFlux(p.massKg, f.radiusM, orbit.orbitM, orbit.eccentricity, .00065 + .004 * f.ice) : 0;
  const size = f.radiusM / 6371000;
  const radiogenic = .062 * f.rock * size * Math.exp(-f.ageGyr / 7);
  const cooling = body.landable ? .16 * size * Math.exp(-f.ageGyr / 3.8) : 25 * Math.exp(-f.ageGyr / 4);
  const internal = cooling + radiogenic + tides;
  const cold = 1 - smoothstep(178, 262, body.equilibriumK);
  const albedo = body.landable ? .17 + .53 * cold * smoothstep(.035, .46, f.ice) : .42;
  const absorbed = (1 - albedo) * (irradiation * (1 - eclipse) * .25 + reflected) + thermal;
  const effectiveK = ((absorbed + internal) / sigma) ** .25;
  const activity = unit(.12 + .76 * internal / (.055 + internal) + .16 * f.metal);
  const recycling = smoothstep(.025, .48, internal);
  const freeze = 1 - smoothstep(179, 246, effectiveK);
  const frost = freeze * unit(f.ice * 2.45 + .22 * f.retention - .36 * recycling);
  const mantle = makeRng(body.seed + ':mantle:1');
  const ridges = mantle(), extension = mantle();
  Object.assign(f, {
    albedo, effectiveK, frost, recycling, ridges, extension,
    lockTarget: parent ? parent.bodyId : body.tidallyLocked ? body.host : null,
    heat: { irradiation, eclipse, reflected, thermal, absorbed, tides, cooling, radiogenic, internal },
    crustAgeGyr: f.ageGyr * (1 - .93 * recycling),
    tectonicActivity: body.landable ? activity : 0,
    volcanicActivity: body.landable ? unit(recycling * .75 + .25 * activity) : 0,
    climateBands: !parent && body.tidallyLocked ? 'day-night' : effectiveK < 220 ? 'polar'
      : effectiveK > 430 ? 'hot' : 'temperate',
  });
  // Rock delivery and retained volatiles have separate histories. Near
  // the snow line, retention can vary between otherwise similar orbits.
  const delivered = blend(.32 + .95*f.volatileDraw, .038, smoothstep(.49, .65, f.volatileDraw));
  const retained = unit((delivered + .18*f.delivery) * f.retention + .7*f.ice);
  f.waterInventory = retained * (1 - smoothstep(290, 475, effectiveK));
  f.erosion = unit(.12 + f.waterInventory * (.72 - .58 * freeze) + f.ageGyr * .011);
  f.impactRetention = unit((.37 + f.impactRate) * (1 - .78 * recycling) * (1 - .42 * f.erosion));
  f.landmarkWeights = { impactBasin: f.impactRetention, shieldVolcano: f.volcanicActivity,
    riftValley: activity * extension, canyon: f.erosion, polarCap: frost,
    dryBasin: (1 - f.waterInventory) * f.erosion, archipelago: f.waterInventory * activity };
}

export function evolveSystem(bodies, stellar, diskMass, snowLine) {
  const disk = { snowLine, metallicity: stellar.formation?.metallicity ?? 0,
    fluxAtAU: 1361 * stellar.totalLuminosity, rockKg: 0, iceKg: 0, gasKg: 0 };
  let edge = 0;
  for (let i = 0; i < bodies.length;) {
    const host = bodies[i++], moons = [];
    while (bodies[i]?.parentId === host.bodyId) moons.push(bodies[i++]);
    const family = [host, ...moons];
    for (const [j, b] of family.entries()) {
      const inventoryFields = inventory(b, j ? host : null, disk, j / Math.max(1, moons.length));
      Object.assign(b.formation, inventoryFields);
      for (const k of ['rock', 'ice', 'gas']) disk[k + 'Kg'] += inventoryFields.massKg * inventoryFields[k];
    }
    edge = pack(host, moons, solarKg * stellar.totalMass, edge);
    for (const b of family) evolve(b, b === host ? null : host, disk);
  }
  const assembledKg = disk.rockKg + disk.iceKg + disk.gasKg;
  const efficiency = blend(.12, .43, unit(diskMass / 1.65));
  return { ...disk, assembledKg, initialKg: assembledKg / efficiency, dispersedKg: assembledKg * (1 / efficiency - 1) };
}
