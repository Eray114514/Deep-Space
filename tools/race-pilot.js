// Somebody who rides a race with the keys and nothing else: for tools/racetest.js and
// tools/raceplaytest.js, which send it into the page as it is. No imports.
/** pull: how hard it may be turned, m/s2; turns: whether it spins in the air; lead: seconds
 * it looks ahead of its own turning, for what answers late to the bars. */
export function racePilot(race, { bold = .5, pull = 3 + 5 * bold, turns = true, lead = 0 } = {}) {
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a)); let wound = 0, was = 0, when = 0;
  /** The keys that are down now. */
  return () => {
    const { run, course, me } = race, { ride, ground } = run, down = []; if (race.state !== 'run' || !course) return down; const v = ride.speed, { line, chart } = course;
    // the way they go, on the chart
    const at = (d) => { const p = chart.fromLocal(ground.toLocal(ride.pos.clone().addScaledVector(ride.travel, d), ride.pos.clone())); return { x: p.x, z: p.z }; }, a = at(0), b = at(4), going = Math.atan2(-(b.x - a.x), -(b.z - a.z));
    const g = course.gates[me.gate], far = Math.max(8, v * .85), to = g && g.s - me.s < far * 1.5 ? g : line.at(me.s + far), turn = wrap(Math.atan2(-(to.x - a.x), -(to.z - a.z)) - going);
    if (!ride.grounded) { if (turns && ride.left > .9 && Math.abs(ride.spun) < Math.PI - .8) down.push('KeyD'); return down; }
    const dt = race.t - when, due = turn + (dt > 0 && dt < .2 ? lead * wrap(turn - was) / dt : 0); was = turn; when = race.t;
    if (due > .05) down.push('KeyA'); else if (due < -.05) down.push('KeyD');
    let k = 0; for (let d = 5; d < 20 + v * 1.8; d += 5) k = Math.max(k, line.bend(me.s + d)); const most = Math.min(12 + 26 * bold, Math.sqrt(pull / Math.max(k, 1e-3)));
    if (v > most + 1) down.push('KeyS'); else if (v < most - 2 && (Math.abs(turn) < .3 || lead && v < 4)) { down.push('KeyW'); if (ride.charge > .4 || wound) { wound = ride.charge > .06; down.push('ShiftLeft'); } }
    return down;
  };
}
