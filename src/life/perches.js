import { V, ramp } from './field.js';

const tops = new WeakMap(), scanning = new WeakMap();
const relative = new V(), x = new V(), z = new V();
const normal = new V();
const plants = /^plant:(white_windflower|field_poppy|grass_clumps|tundra_grass|leafy_weeds|hill_lupin|rosebay):\d+:0$/;

// Look for the supported centre of the highest flower or leaf. Windflower
// hearts are tessellated by standHearts. Only accept their interior UVs.
// Other plants need a real upward facing surface, not a billboard edge.
function tip(mesh,budget) {
  const g = mesh.geometry;
  if (tops.has(g)) return tops.get(g);
  const { position:p, normal:n, uv } = g.attributes;
  const heart = mesh.name.includes('white_windflower');
  if (!n || !uv) return null;
  let { from, best, index } = scanning.get(g) ?? { from:0, best:-1, index:-1 };
  const end = budget ? Math.min(p.count,from+budget.remaining) : p.count;
  if (budget) budget.remaining -= end-from;
  for (let j=from; j<end; j++) {
    const y = p.getY(j);
    if (y<0.064 || n.getY(j)<0.23) continue;
    if (heart && (Math.abs(uv.getX(j)-0.73)>0.011 || Math.abs(uv.getY(j)-0.175)>0.021)) continue;
    const score = y+0.026*n.getY(j);
    if (score>best) {
      best = score;
      index = j;
    }
  }
  if (end<p.count) {
    if (end!==from) scanning.set(g,{ from:end, best, index });
    budget.pending = true;
    return null;
  }
  scanning.delete(g);
  const point = index<0 ? null : {
    position: new V().fromBufferAttribute(p,index),
    normal: new V().fromBufferAttribute(n,index),
  };
  tops.set(g,point);
  return point;
}

// The same stem as windSway in scatter-wgsl. Use the submitted matrix,
// including the visible plant's ground correction and individual scale.
// Its bottom row holds LOD data and must not enter a homogeneous divide.
export function restPoint(mesh,i,at,budget) {
  const m = mesh.instanceMatrix.array, j = 16*i;
  const surface = tip(mesh,budget);
  if (!surface || m[j+11]>0.002) return false;
  const v = surface.position;
  const u = mesh.material.userData.wgslWorld?.uniforms;
  const grow = u?.uGrow?.value ?? 1;
  if (grow<0.99) return false;
  relative.fromArray(m,j+12);
  const pull = u?.uWind?.value, axis = u?.uWindAxis?.value;
  let right = v.x*grow, along = v.z*grow;
  const h = v.y*grow;
  if (axis && pull?.z>0 && u.uWindPhase?.value) {
    const phase = u.uWindPhase.value, t = u.uTime.value;
    const ph = relative.x*.61+relative.y*.53+relative.z*.47;
    const envelope = 1+pull.w*(.52+.48*Math.sin(t*.23+ph*.11+phase.w));
    const a = (.56*Math.sin(t*.82+ph+phase.x)+.29*Math.sin(t*1.9+ph*1.67+phase.y)
      +.08*Math.sin(t*7.6+ph*2.31+u.uWindFlutterPhase.value))*envelope+.34*pull.z;
    const b = .13*Math.sin(t*3.4+ph*.73+phase.z)*envelope;
    const fx = axis.dot(x.fromArray(m,j).normalize()), fz = axis.dot(z.fromArray(m,j+8).normalize());
    const flex = u.uSway.value*h*pull.z*(.27+1.14*ramp(0,.37,h));
    right += flex*(fx*a-fz*b);
    along += flex*(fz*a+fx*b);
  }
  at.copy(mesh.position).add(relative);
  at.addScaledVector(x.fromArray(m,j),right);
  at.addScaledVector(x.fromArray(m,j+4),h);
  at.addScaledVector(z.fromArray(m,j+8),along);
  const local = surface.normal;
  normal.copy(x).multiplyScalar(local.x).addScaledVector(z,local.z)
    .addScaledVector(relative.fromArray(m,j+4),local.y).normalize();
  return true;
}

export function anchor(f,s,at,budget) {
  const field = f.plants;
  if (field?.planet!==f.p || !field?.meshes) return false;
  if (s.assigned!==field.assignedAt || s.hostField!==field) {
    s.hostField = field;
    s.assigned = field.assignedAt;
    s.host = null;
    if (budget) budget.pending = false;
    let best = 1.94**2;
    for (const mesh of field.meshes) {
      if (!mesh.visible || !mesh.count || !plants.test(mesh.name)) continue;
      const m = mesh.instanceMatrix.array;
      const flower = mesh.name.includes('flower') || mesh.name.includes('poppy');
      for (let i=0; i<mesh.count; i++) {
        const d = relative.fromArray(m,16*i+12).add(mesh.position).distanceToSquared(s.origin);
        const score = d + (flower===s.dragon ? 0.53 : 0);
        if (score>=best || !restPoint(mesh,i,at,budget)) continue;
        if (at.length()<=f.p.R+s.water+0.045) continue;
        s.slot = i;
        s.host = mesh;
        best = score;
      }
    }
    // Large scan meshes can arrive together on the first frame after a
    // landing. Retry unfinished scans next frame, never blocking flight.
    if (budget?.pending) {
      s.assigned = -1;
      return false;
    }
  }
  if (!s.host?.visible || s.slot>=s.host.count || !restPoint(s.host,s.slot,at)) return false;
  // Match the flower's tilt. Cap it on nearly vertical grass blades.
  const up = s.supportUp ??= new V();
  up.copy(normal);
  if (up.dot(s.axis)<.84) up.lerp(s.axis,.65).normalize();
  at.addScaledVector(up,.00687);
  return true;
}
