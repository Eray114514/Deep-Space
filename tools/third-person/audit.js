// What pictures do not show, for tools/third-person-lab.mjs with AUDIT=1:
// boots that slide while they bear, or go into the ground, joints that jump,
// and how the knees and hips bend beside what is measured on people.
// The least distance between two straight pieces.
function apart(p, p1, q, q1) {
  let best = 9; const n = 12, x = new window.tp.THREE.Vector3(), y = x.clone(), d = x.clone().subVectors(q1, q), l = d.lengthSq();
  for (let k = 0; k <= n; k++) { x.lerpVectors(p, p1, k / n); const t = Math.max(0, Math.min(1, y.subVectors(x, q).dot(d) / l)); best = Math.min(best, y.copy(q).addScaledVector(d, t).distanceTo(x)); }
  return best;
}
window.audit = ({ begin = {}, script, until, after = .3, trace = null, angles = false }) => {
  const { THREE, figure, steps, mover, height } = window.tp, V3 = THREE.Vector3, dt = 1 / 60, { bones } = figure.rig, at = figure.rig.at;
  const worst = {}, lines = [], feet = [], was = [{}, {}], spin = [], turn = [], angle = [[], []], points = [[0, -.095, .066], [0, -.071, -.125]].map((p) => new V3(...p));
  let now = 0, head = null, headV = null, hipV = null, hip = null;
  const note = (kind, value, what = '') => { if (now > after && value > (worst[kind]?.value ?? 0)) worst[kind] = { value, at: now, what }; };
  const a = new V3(), b = new V3(), m = new THREE.Matrix4(), q = new THREE.Quaternion();
  window.tp.begin(begin);
  window.tp.run(script, until, (t) => {
    now = t;
    for (let i = 0; i < 2; i++) {
      const boot = steps.boots[i], foot = bones[25 + i * 7], bears = !boot.swing && mover.grounded && figure.wAir < .02;
      let low = 9;
      points.forEach((p, k) => {
        const w = p.clone().applyMatrix4(foot.matrixWorld), over = w.y - height(w.x, w.z), old = was[i][k];
        low = Math.min(low, over);
        if (bears && old && was[i].bears && over < .012 && old.over < .012) note('slip m/s', Math.hypot(w.x - old.w.x, w.z - old.w.z) / dt, `${'LR'[i]}${k ? 'ball' : 'heel'}`);
        was[i][k] = { w, over };
      });
      const toe = new V3(0, -.024, -.089).applyMatrix4(bones[26 + i * 7].matrixWorld); low = Math.min(low, toe.y - height(toe.x, toe.z));
      // every boot down (+) and up (-): when, and how far before the body along its way
      if (mover.grounded && boot.swing !== was[i].swing && t > (begin.quiet ?? after)) { const v = Math.hypot(mover.s.vx, mover.s.vz) || 1, ux = v > .1 ? mover.s.vx / v : -Math.sin(mover.s.yaw), uz = v > .1 ? mover.s.vz / v : -Math.cos(mover.s.yaw), x = boot.at.x - mover.s.x, z = boot.at.z - mover.s.z; feet.push(`${t.toFixed(2)}${boot.swing ? '-' : '+'}${'LR'[i]}(${(x * ux + z * uz).toFixed(2)},${(x * -uz + z * ux).toFixed(2)})`); }
      was[i].swing = boot.swing;
      was[i].bears = bears;
      if (low > -.42) note('under cm', -low * 100, 'LR'[i]); // more is a wall beside it
      if (bears) { a.copy(at.ankle[i]).add(figure.root.position); note('short cm', a.distanceTo(boot.ankle) * 100, 'LR'[i]); }
      a.subVectors(at.knee[i], at.hip[i]); b.subVectors(at.ankle[i], at.knee[i]);
      const knee = a.angleTo(b) * 57.3, yaw = mover.s.yaw, thigh = Math.atan2(-a.x * Math.sin(yaw) - a.z * Math.cos(yaw), -a.y) * 57.3;
      angle[i].push({ p: (steps.phase + i * .5) % 1, knee, thigh });
    }
    // legs through each other: how much nearer than their girth lets them, and boots on the wrong side
    if (mover.grounded && figure.wAir < .02) {
      const L = [0, 1].map((i) => [[at.hip[i], at.knee[i], .075], [at.knee[i], at.ankle[i], .062]]);
      for (const [p0, p1, r] of L[0]) for (const [q0, q1, t2] of L[1]) if (!(p0 === at.hip[0] && q0 === at.hip[1])) note('through cm', (r + t2 - apart(p0, p1, q0, q1)) * 100, `${p0 === at.hip[0] ? 'thigh' : 'shin'}-${q0 === at.hip[1] ? 'thigh' : 'shin'}`);
      const y = mover.s.yaw, d = a.subVectors(at.ankle[1], at.ankle[0]); note('crossed cm', -(d.x * Math.cos(y) - d.z * Math.sin(y)) * 100);
      const dir = steps.boots.map((o, i) => window.tp.wrap(o.dir - y) * (i ? -1 : 1)); dir.forEach((o, i) => { if (!steps.boots[i].swing) note('toe in deg', -o * 57.3, 'LR'[i]); });
    }
    bones.forEach((bone, k) => {
      q.setFromRotationMatrix(m.extractRotation(bone.matrixWorld));
      if (turn[k]) {
        const d = 2 * Math.acos(Math.min(1, Math.abs(turn[k].clone().invert().multiply(q).w))) / dt;
        if (spin[k] !== undefined) note(k < 4 ? 'trunk jerk' : k < 20 ? 'arm jerk' : 'leg jerk', Math.abs(d - spin[k]), bone.name);
        spin[k] = d;
      }
      (turn[k] ||= new THREE.Quaternion()).copy(q);
    });
    a.copy(at.head).add(figure.root.position);
    if (head) { b.subVectors(a, head).divideScalar(dt); if (headV) note('head g', b.distanceTo(headV) / dt / 9.8); (headV ||= new V3()).copy(b); }
    (head ||= new V3()).copy(a);
    a.copy(at.pelvis).add(figure.root.position);
    if (hip) { b.subVectors(a, hip).divideScalar(dt); if (hipV) note('hip g', b.distanceTo(hipV) / dt / 9.8); (hipV ||= new V3()).copy(b); }
    (hip ||= new V3()).copy(a);
    if (trace && t >= trace[0] && t <= trace[1]) {
      const f = (n) => n.toFixed(2).padStart(5), s = mover.s, l = Math.hypot(s.vx, s.vz);
      // along the way it was first going, metres and seconds; lean and bank in degrees
      lines.push(`${t.toFixed(2)} g${f(headV ? (hipV.y - (window._vy || 0)) / dt / 9.8 : 0)} v${f(-s.vz)} a${f(-s.az).padStart(6)} yaw${f(s.yaw)} lean${(figure.lean.x * 57.3).toFixed(0).padStart(4)} bank${(figure.bank.x * 57.3).toFixed(0).padStart(4)} hip${f(at.pelvis.y)} sink${f(figure.sink.x)} ph${f(steps.phase)} rate${f(steps.rate)} duty${f(steps.duty)}` + steps.boots.map((o) => ` |${o.swing ? `air${f(o.u)}` : 'on      '} ahead${f(-(o.ankle.z - s.z))} side${f(o.ankle.x - s.x)} h${f(o.ankle.y - height(o.ankle.x, o.ankle.z))} dir${f(o.dir)}`).join(''));
    }
    window._vy = hipV ? hipV.y : 0;
  });
  if (angles) {
    const row = (key) => Array.from({ length: 20 }, (_, k) => { const l = angle.flat().filter((o, j) => j % (until * 60) > 90 && Math.abs(window.tp.wrap((o.p - k / 20) * 2 * Math.PI)) < .16); return (l.reduce((s, o) => s + o[key], 0) / l.length).toFixed(0).padStart(4); }).join('');
    lines.push('gait %   ' + Array.from({ length: 20 }, (_, k) => String(k * 5).padStart(4)).join(''), 'knee     ' + row('knee'), 'thigh    ' + row('thigh'));
  }
  if (!angles) lines.push(feet.join(' '));
  lines.push(Object.entries(worst).map(([k, w]) => `${k} ${w.value.toFixed(2)} (${w.what}@${w.at.toFixed(2)})`).join('  '));
  return lines;
};
