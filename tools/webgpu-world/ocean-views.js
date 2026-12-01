// Identical planet-local poses for program capture, the float gate and live shots.
export async function oceanPose(view) {
  const { universe, nav, starMap } = NMS._internals;
  const T = NMS._THREE;
  // Start the local-day search from the same clock, including the weather
  // atlas that streams for that hour on each independent boot.
  NMS.setTimeFrozen(true);
  NMS.setTime(0);
  let index = 0;
  if (view === 'tidal') {
    const star = starMap.globalCandidates().find((s) => s.id === 'MW-0493');
    nav.pos.copy(star.pos).add(new T.Vector3(0, 0, 3e11));
    const system = universe.setSystem(star, false, { fadeInPlanets: false });
    system.buildBody('planet-5');
    index = system.planets.findIndex((p) => p.bodyId === 'planet-5');
  }
  const p = universe.system.planets[index];
  const { homeBay } = await import('/src/coastal-approach.js');
  let dir = new T.Vector3(...homeBay.direction).normalize();
  let forward = new T.Vector3(...homeBay.landward).projectOnPlane(dir).normalize();
  let altitude = view === 'orbit' ? p.R * 0.13 : 1100;
  let pitch = view === 'orbit' ? -0.49 : -0.25;
  dir.addScaledVector(forward, -(view === 'orbit' ? 95000 : 2900) / p.R).normalize();
  if (view === 'sea') {
    dir.set(0.34669147556655305, 0.07291666666666663, -0.9351407276403421).normalize();
    forward = new T.Vector3(0, 1, 0).cross(dir).normalize();
    altitude = 3;
    pitch = -0.13;
  } else if (view === 'tidal') {
    const field = p.liquidMat.userData.oceanTidalField;
    dir.set(...field.up).multiplyScalar(p.seaRadius).addScaledVector(new T.Vector3(...field.axis), 900).normalize();
    forward.set(...field.axis).negate().projectOnPlane(dir).normalize();
    altitude = 160;
    pitch = -0.18;
  }
  const opts = { dir: dir.toArray(), forward: forward.toArray(), pitch, horizon: true };
  // The home ocean lies below the planet's nominal radius. A sea-relative
  // clearance places the eye at wave height even there.
  if (view === 'sea') opts.clearance = altitude;
  NMS.teleport(index, (p.seaLevel + altitude) / p.R, opts);
  NMS.setLocalSunAltitude(index, 32);
  if (view === 'tidal') {
    const { OCEAN_SECONDS_PER_WORLD_HOUR } = await import('/src/ocean-clock.js');
    const { period, epoch } = p.liquidMat.userData.oceanTidalField;
    const seconds = NMS.stats().cosmicHours * OCEAN_SECONDS_PER_WORLD_HOUR;
    const cycle = Math.round((seconds - epoch) / period - 0.5);
    // At phase 0.5 the real packet is centred at field.up at full amplitude.
    NMS.setTime((epoch + (cycle + 0.5) * period) / OCEAN_SECONDS_PER_WORLD_HOUR);
    // Let the moving-frame assist consume the orbital time jump before
    // placing the ship at the crest in the new planet frame.
    await new Promise(requestAnimationFrame);
    NMS.teleport(index, (p.seaLevel + altitude) / p.R, opts);
  }
  NMS.setContinuousAtmosphereAltitude(index, p.seaLevel + altitude, opts);
  const radius = p.seaRadius + altitude;
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
  const eye = p.group.worldToLocal(NMS._internals.camera.getWorldPosition(new T.Vector3()));
  const offset = eye.distanceTo(dir.multiplyScalar(radius));
  if (offset > 1) throw new Error(`${view}: camera is ${offset.toFixed(1)} m from requested ocean pose`);
  return { index, dir: opts.dir, radius };
}

export function oceanView(view) {
  if (!['sea', 'coast', 'orbit', 'tidal'].includes(view)) throw new Error('Unknown ocean view: ' + view);
  return `(${oceanPose})(${JSON.stringify(view)})`;
}
