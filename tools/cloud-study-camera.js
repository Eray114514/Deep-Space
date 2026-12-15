// Shared by the visual study, timing runs and volume regressions.
// Positions are planet-local. Never change the weather to frame a shot.
export function createStudyCamera(n, o) {
  const c = n._pipeline.cloudPass;
  const p = n._planet(o.planet);
  const { Vector3 } = n._THREE;
  const vec = a => new Vector3(...a);
  const up = vec([0.879267036107751, -0.017137202507462552, 0.47602079314301904]);
  const forward = vec([0.573020950602349, 0, 0.8195407190437705]);
  const fw = forward.clone().addScaledVector(up, -forward.dot(up)).normalize();
  const side = up.clone().cross(fw);
  function pose(key, f = 0) {
    // The full valley survey covers about 65 m per frame. Replay its
    // first entrance and exit at cruise speed (481 frames, 11–14 m
    // per frame) to distinguish a thin boundary from a one-frame pop.
    if (key === 'crossing') return pose('valley', 0.045 + 0.28 * f);
    const bearing = Math.atan2(side.dot(p.sunDirLocal), fw.dot(p.sunDirLocal));
    const site = (h, pitch, x = 0, y = 0, angle = 0) => {
      const d = up.clone().addScaledVector(fw, x / p.R).addScaledVector(side, y / p.R).normalize();
      const a = fw.clone().multiplyScalar(Math.cos(angle)).addScaledVector(side, Math.sin(angle));
      return [h, pitch, d, a];
    };
    const aimed = (h, pitch, radius, angle, offset = 0) =>
      site(h, pitch, 6000 - radius * Math.cos(angle) - offset * Math.sin(angle),
        -radius * Math.sin(angle) + offset * Math.cos(angle), angle);
    const base = c.marchUniforms.uShellBase.value - p.R;
    const mid = base + 2350;
    const turn = 2 * Math.PI * f;
    // The centre of the frame follows the same parcel, even when
    // the eye is hundreds of kilometres away and curvature matters.
    const follow = (altitude, targetX, targetH, standoff) => {
      const [h, , d, a] = site(altitude, 0, targetX - standoff);
      const focus = site(targetH, 0, targetX)[2].multiplyScalar(p.R + targetH);
      const delta = focus.addScaledVector(d, -p.R - altitude);
      return [h, Math.asin(delta.clone().normalize().dot(d)), d, a];
    };
    if (key === 'descent' || key.startsWith('level-')) {
      const anchor = o.seed === null ? 16100 : 6000;
      const shelf = o.seed === null ? 3200 : 1850;
      const standoff = h => shelf + 0.41 * (h - mid + Math.hypot(h - mid, 1600));
      const start = site(0, 0, anchor - standoff(0))[2];
      const clearance = p.surfaceRadius(start) - p.R + 155;
      const phase = 0.5 + 0.5 * Math.cos(turn);
      const h = key === 'descent'
        ? clearance + 1290 * Math.expm1(phase * Math.log1p((640000 - clearance) / 1290))
        : Number(key.slice(6));
      return follow(h, anchor, mid + 380, standoff(h));
    }
    // Same sun elevation, normalized shell heights and viewing
    // angles on different worlds. The azimuth can be varied without
    // changing the weather, temperature or clock of the planet.
    const regional = /^(globe|shelf|cruise|lower|ground|halo)(?:-(\d+))?$/.exec(key);
    if (regional) {
      const sun = p.sunDirLocal.clone().normalize();
      const tangent = new Vector3(0, 1, 0).cross(sun).normalize()
        .applyAxisAngle(sun, Number(regional[2] || 0) * Math.PI / 180);
      const dir = tangent.addScaledVector(sun, 0.63).normalize();
      const bearing = sun.clone().addScaledVector(dir, -dir.dot(sun)).normalize().applyAxisAngle(dir, -1.26);
      const unit = c.marchUniforms.uShellDepth.value / 11000;
      switch (regional[1]) {
        case 'globe': return [1.32 * p.R, -Math.PI / 2, dir, bearing];
        case 'shelf': return [base + 38500 * unit, -0.55, dir, bearing];
        case 'cruise': return [base + 4210 * unit, -0.15, dir, bearing];
        case 'lower': return [base + 1850 * unit, -0.06, dir, bearing];
        case 'ground': return [0, 0.61, dir, bearing];
        case 'halo': return [base + 9200 * unit, -0.16, dir, bearing];
      }
    }
    if (key === 'crosswind') {
      return site(19200 + 5200 * f, 0.09 - 0.25 * f,
        1000 + 15200 * f, -3500 - 16500 * f, -0.91 + 0.52 * f);
    }
    if (key === 'seam' || key === 'pole') {
      const t = (f - 0.5) * 125000 / p.R;
      const axis = key === 'pole' ? vec([Math.sin(t), Math.cos(t), 0]) : vec([Math.cos(t), 0.05, Math.sin(t)]);
      const along = key === 'pole' ? vec([Math.cos(t), -Math.sin(t), 0]) : vec([-Math.sin(t), 0, Math.cos(t)]);
      const deck = p.cloudMesh.quaternion;
      return [22500, -0.59, axis.normalize().applyQuaternion(deck), along.applyQuaternion(deck)];
    }
    switch (key) {
      case 'front': return [6900, -0.112, vec([-0.8112135268666778, 0.2162222222222222, 0.54330522217793]),
        vec([0.5664883777776956, 0.5209796179264364, 0.6384913120380099])];
      case 'sea': return [8540, -0.065, vec([0.9916073746584166, -0.06704885757127478, 0.11054078533025438]),
        vec([-0.08318136517967864, 0.4710909077233212, 0.8781538687196351])];
      case 'cockpit': case 'rim': return [6200, -0.185, up, forward];
      case 'sun2': return site(6100, 0, 12500, 0, bearing + 0.32);
      case 'sun3': return site(5100, 0.17, 16000, 0, bearing - 0.16);
      case 'v6': return site(4500, 0.04, 13000);
      case 'coast': return site(63700, -0.72);
      case 'clear': case 'beams': {
        const d = vec([0.9990100507483439, -0.03534017373538466, -0.027018338663657604]);
        const a = vec([0.02155129584616302, -0.1752685360930319, 1.0261171872175014]);
        // Fly from the clear valley to the broken deck over the hills.
        if (key === 'beams') {
          a.addScaledVector(d, -a.dot(d)).normalize();
          const cross = d.clone().cross(a);
          d.addScaledVector(cross, 32000 / p.R).addScaledVector(a, -25000 / p.R).normalize();
        }
        return [1350, 0.1, d, a];
      }
      case 'shower': return [1920, 0.18, vec([0.9980190994291745, 0.04472120380243151, 0.04424806329140974]),
        vec([-0.07753770023995357, 0.8719020264968548, 0.48350259692392267])];
      case 'disk': return site(640000, -1.57);
      case 'above': return site(14500, -0.43);
      case 'below': return site(0, 0.41);
      case 'side': return aimed(mid, 0.0, 7200, bearing - 1.57);
      case 'lit': return aimed(mid, -0.025, 7200, bearing + Math.PI);
      case 'shade': return aimed(mid, 0.02, 7200, bearing);
      case 'orbit': return aimed(mid + 950 * Math.sin(turn), -0.15 * Math.sin(turn), 7200, bearing - 1.57 + turn);
      case 'far': return aimed(mid, 0, 9800, bearing - 1.57);
      case 'crown': return aimed(mid + 2130, -0.15, 4020, bearing - 1.04);
      case 'rear': return aimed(mid + 1450, -0.14, 3850, bearing + 0.60, -500);
      case 'wall': return aimed(mid + 350, 0, 3100, bearing - 0.36, -1050);
      case 'inside': return aimed(mid - 320, 0.09, 130, bearing - 1.1);
      case 'lip': return aimed(mid + 1820, -0.12, 2850, bearing - 1.04);
      case 'through': {
        const yaw = bearing - 1.1;
        const range = 6500 * Math.cos(turn);
        const x = 6000 - range * Math.cos(yaw);
        const y = -range * Math.sin(yaw);
        const t = Math.min(1, Math.max(0, (f - 0.42) / 0.16));
        return site(mid - 150, 0.035, x, y, yaw + Math.PI * t * t * (3 - 2 * t));
      }
      case 'sweep': return aimed(mid + 1310, -0.07, 3430, bearing - 1.1, 6600 * (f - 0.5));
      case 'valley': return site(mid - 630 + 780 * Math.sin(turn), 0.09 + 0.09 * Math.cos(turn),
        1200 + 18900 * f, 1880 * Math.sin(turn), 0.43 * Math.cos(turn));
      case 'reverse': return site(mid - 480, 0.11, 13000, 1900, Math.PI);
      case 'crest': return site(mid + 1540, -0.13, 9300, -460, -0.18);
      case 'turn': {
        const s = Math.min(1, Math.max(0, (f - 0.32) / 0.23));
        return site(mid + 770, -0.02, 6100 + 2800 * f, -2200 + 5800 * f,
          1.14 * f - 2.45 * s * s * (3 - 2 * s));
      }
      case 'zenith': return site(0, 1.18, 2200);
      case 'wind': return site(19200, 0.09, 1000, -3500, -0.91);
      case 'within': return site(22100, 0.02, 0, 0, 0.12);
      case 'stream': return site(0, 0.37, 132000, 18000, 0.72);
      case 'limb': return site(195000, -0.57, 0, 0, -0.65);
      case 'edge': return [68000, -0.78, vec([0.3, 0.9, -0.27]).normalize(), vec([0, 0, 1])];
      case 'night': return [10900, -0.22, up.clone().negate(), fw];
      case 'sunset': case 'dusk': {
        const sun = p.sunDirLocal;
        const tangent = up.clone().addScaledVector(sun, -up.dot(sun)).normalize();
        const dir = tangent.addScaledVector(sun, key === 'sunset' ? 0.056 : -0.084).normalize();
        return [8710, -0.03, dir, sun.clone().addScaledVector(dir.clone().cross(sun), 0.28)];
      }
      case 'flight': return site(6350 - 720 * f, -0.15 + 0.16 * f, 14000 * f);
      default: throw new Error('Unknown view ' + key);
    }
  }
  function set(key, f, travel = 0) {
    // A continuous approach to the same backlit gap as the still frame.
    if (key === 'approach') {
      key = 'front';
      travel += 2520 * f;
    }
    const [h, pitch, d, a] = pose(key, f);
    const dir = d.clone().addScaledVector(a.clone().addScaledVector(d, -d.dot(a)).normalize(), travel / p.R).normalize();
    return n.setContinuousAtmosphereAltitude(o.planet, h, {
      dir: dir.toArray(), forward: a.toArray(), pitch, clearance: ['below', 'zenith', 'stream'].includes(key) || key.startsWith('ground') ? 100 : undefined,
    });
  }
  return { up, forward, fw, side, set, pose };
}
