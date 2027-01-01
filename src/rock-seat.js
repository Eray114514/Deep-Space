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
const _at = new Vector3(), _dir = new Vector3();

/** Is this the ground that will stay: no finer tile to come, and none on its way into another? */
function lasting(node, finest) {
  if (!(node?.level >= finest)) return false;
  const morph = node.mesh?.geometry?.attributes?.aLodMorph?.pending;
  if (morph) for (let k = 0; k < 9; k++) if (morph[k]) return false;
  return true;
}

/** The lowest points of a scan's rim, one for each way round it: x, y, z, one after another. */
export function footOf(asset) {
  if (asset.foot) return asset.foot;
  const at = asset.geometries.at(-1).attributes.position, out = new Float32Array(SECTORS), foot = [], ways = new Uint8Array(at.count);
  for (let i = 0; i < at.count; i++) { const x = at.getX(i), z = at.getZ(i), k = ways[i] = Math.floor((Math.atan2(z, x) / 2 / Math.PI + 1) * SECTORS) % SECTORS; out[k] = Math.max(out[k], Math.hypot(x, z)); }
  const low = new Int32Array(SECTORS).fill(-1);
  for (let i = 0; i < at.count; i++) { const k = ways[i]; if (Math.hypot(at.getX(i), at.getZ(i)) >= OUTER * out[k] && (low[k] < 0 || at.getY(i) < at.getY(low[k]))) low[k] = i; }
  for (const i of low) if (i >= 0) foot.push(at.getX(i), at.getY(i), at.getZ(i));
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
