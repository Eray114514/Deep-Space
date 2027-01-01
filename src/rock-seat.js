// Where a stone comes to rest on the ground as it is drawn. It is put down (rock-placement.js)
// at the true height of one point, but even the finest tile runs straight from one corner to the
// next, two or three metres on, and on a ridge or in a gully passes half a metre under that; and
// a wide stone on a crest has its rim over nothing. Once its tile is there at its finest the
// stone is let down until the ground comes up to it all the way round.
import { Vector3 } from '../vendor/three.core.js';
import { packGround, unpackGround } from './rock-lanes.js';

const SECTORS = 16, OUTER = 0.5;   // its foot is asked for this many ways, and no nearer to the middle than half way out
const MOST = 3.5;                  // (one that finds no rest on the crest of a ridge goes under altogether)
const UNDER = 0.02;                // metres the foot goes into the ground
const FINE = 0.08;                 // how closely a face is looked over, of the stone's half width
const _at = new Vector3(), _dir = new Vector3();

/** Is this the ground that will stay: no finer tile to come, and none on its way into another? */
function lasting(node, finest) {
  if (!(node?.level >= finest)) return false;
  const morph = node.mesh?.geometry?.attributes?.aLodMorph?.pending;
  if (morph) for (let k = 0; k < 9; k++) if (morph[k]) return false;
  return true;
}

/**
 * The lowest points of a scan's rim, one for each way round it: x, y, z, one after another. They are
 * looked for all over its faces and not at the corners: the simplest mesh has a few dozen of those, and
 * some ways the lowest of them is at the stone's waist, or its top. Set down by that a stone three
 * metres high went under. (The ring of its shadow, which comes after the stone in that mesh, is no part
 * of it: rock-distance.js.)
 */
export function footOf(asset) {
  if (asset.foot) return asset.foot;
  const mesh = asset.geometries.at(-1), { position } = mesh.attributes, faces = mesh.index, stone = mesh.userData.stone ?? position.count, all = [], far = new Float32Array(SECTORS);
  const at = (i) => [position.getX(i), position.getY(i), position.getZ(i)]; let size = 0; for (let i = 0; i < stone; i++) size = Math.max(size, Math.hypot(position.getX(i), position.getZ(i)));
  const put = (x, y, z) => { const k = Math.floor((Math.atan2(z, x) / 2 / Math.PI + 1) * SECTORS) % SECTORS, r = Math.hypot(x, z); far[k] = Math.max(far[k], r); all.push(k, r, x, y, z); };
  for (let f = 0, n = faces?.count ?? position.count; f < n; f += 3) {
    const [ia, ib, ic] = [0, 1, 2].map((e) => faces ? faces.getX(f + e) : f + e); if (ia >= stone || ib >= stone || ic >= stone) continue;
    const a = at(ia), b = at(ib), c = at(ic), long = Math.max(Math.hypot(a[0] - b[0], a[2] - b[2]), Math.hypot(b[0] - c[0], b[2] - c[2]), Math.hypot(c[0] - a[0], c[2] - a[2])), m = Math.min(12, Math.max(1, Math.ceil(long / size / FINE)));
    for (let u = 0; u <= m; u++) for (let v = 0; v <= m - u; v++) { const p = u / m, q = v / m, w = 1 - p - q; put(a[0] * p + b[0] * q + c[0] * w, a[1] * p + b[1] * q + c[1] * w, a[2] * p + b[2] * q + c[2] * w); }
  }
  const low = new Int32Array(SECTORS).fill(-1), foot = [];
  for (let i = 0; i < all.length; i += 5) { const k = all[i]; if (all[i + 1] >= OUTER * far[k] && (low[k] < 0 || all[i + 3] < all[low[k] + 3])) low[k] = i; }
  for (const i of low) if (i >= 0) foot.push(all[i + 2], all[i + 3], all[i + 4]);
  return asset.foot = foot;
}

/** Lets a stone down, once and for good. False while its ground is still to come. */
export function seatRock(rock, lod, finest) {
  const tile = { track: true }, shown = lod?.renderedRadiusAt?.(rock.up, tile);
  if (shown == null || !lasting(tile.node, finest)) return false;
  const { asset, root, up } = rock;
  root.addScaledVector(up, shown - rock.ground); rock.ground = shown; rock.lift = 0; if (rock.hit) rock.hit.node = null;
  rock.seated = true;
  if (asset.flat || asset.wood || !asset.geometries) return true;
  const high = asset.about.size[1] * rock.tall, [bed, slopeX, slopeZ] = unpackGround(rock.bed), foot = footOf(asset);
  let down = 0;
  // (as it goes down a hillside its foot comes over other ground: once more for what that leaves)
  for (let pass = 0; pass < 3; pass++) {
    let hangs = 0;
    for (let k = 0; k < foot.length; k += 3) {
      _at.set(foot[k] * rock.scale, foot[k + 1] * rock.tall, foot[k + 2] * rock.scale).applyQuaternion(rock.quaternion).add(root);
      const r = _at.length(), ground = lod.renderedRadiusAt(_dir.copy(_at).divideScalar(r)); if (ground != null) hangs = Math.max(hangs, r - ground + UNDER);
    }
    hangs = Math.min(hangs, Math.max(0, MOST - bed) * high - down); if (hangs < 0.004) break;
    root.addScaledVector(up, -hangs); down += hangs;
  }
  if (down) rock.bed = packGround(Math.min(1, bed + down / high), slopeX, slopeZ);
  return true;
}
