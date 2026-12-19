import { Matrix4, Quaternion, Vector3 } from 'three';
import { ACTIVE_GALAXY_ID } from './world-config.js';
import { VERSION } from './version.js';

export const SHOTS = {
  free: '自由环视', pair: '飞船与地标', landmark: '纯地标', flank: '峡谷侧拍',
  wing: '右翼', engine: '尾喷', gear: '起落架', tripod: '地面远摄', orbit: '环绕运镜',
};
export const TARGETS = { limb: '行星地平线', port: '空间站', suns: '恒星与伴星' };
const local = (q, x, y, z) => new Vector3(x,y,z).applyQuaternion(q);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

// Work in the same camera-relative metre frame as the hull, even on an
// interstellar leg. Only a fixed tripod needs a persistent planet-local point.
export function composeFlightShot({ mode, target, ship, system, nav, body, aspect, frameHeight = 1, fov, elapsed, tripod }) {
  const pos = ship.group.position, q = ship.group.quaternion;
  const forward = local(q,0,0,-1), starboard = local(q,1,0,0);
  const up = local(q,0,1,0);
  const centre = body?.posUniv.clone().sub(nav.pos);
  const radial = centre ? pos.clone().sub(centre).normalize() : up.clone();
  const tan = Math.tan(fov * Math.PI / 360);
  const width = Math.min(1.38 * frameHeight,aspect);
  const dims = ship.def.dims;
  const radius = (dims.tailZ - dims.noseZ) * 0.56;
  const distance = clamp(radius / (tan * width * 0.44), 53, 475);
  const eye = pos.clone(), aim = pos.clone();
  let vertical = up;
  if (mode === 'wing') {
    eye.add(local(q,19,4.2,12));
    aim.add(local(q,5,0,-3));
  } else if (mode === 'engine') {
    eye.add(local(q,-dims.nacX-4.1,2.4,dims.tailZ+5.6));
    aim.add(local(q,-dims.nacX,0.5,dims.tailZ-1.6));
  } else if (mode === 'gear') {
    eye.add(local(q,12,-2.2,9));
    aim.add(local(q,2,-1.7,2));
  } else if (mode === 'flank' || mode === 'orbit') {
    const angle = mode === 'orbit' ? elapsed * Math.PI / 16 : 1.21;
    const d = mode === 'orbit' ? distance : Math.min(480,distance * 1.55);
    eye.addScaledVector(starboard,d * Math.sin(angle)).addScaledVector(forward,-d * Math.cos(angle))
      .addScaledVector(up,d * 0.19);
    if (mode === 'flank') aim.addScaledVector(forward,0.18 * d * tan * width);
  } else if (mode === 'tripod') {
    if (!body || body.isGasGiant) throw Error('地面远摄需要靠近固态星球');
    if (!tripod.point || tripod.body !== body) {
      const pin = pos.clone().addScaledVector(starboard,Math.min(distance * 1.6,320))
        .addScaledVector(forward,60).add(nav.pos);
      const dir = body.worldPositionToLocal(pin,new Vector3()).normalize();
      const r = Math.max(body.surfaceRadius(dir),body.seaRadius || 0);
      if (pin.distanceTo(body.posUniv) - r > 3000) throw Error('请先降至距地面 3 公里以内');
      tripod.point = dir.multiplyScalar(r + 2.4);
      tripod.body = body;
    }
    body.localPositionToWorld(tripod.point,eye).sub(nav.pos);
    vertical = radial;
  } else {
    let dir, reach = Infinity;
    if (target === 'port') {
      const port = system.ports.filter(p => p.posUniv).sort((a,b) =>
        a.posUniv.distanceToSquared(nav.pos) - b.posUniv.distanceToSquared(nav.pos))[0];
      if (!port) throw Error('当前星系没有可见空间站');
      dir = port.posUniv.clone().sub(nav.pos).sub(pos);
      reach = dir.length();
      dir.normalize();
    } else if (target === 'suns') {
      const dirs = system.starViews.map(s => s.positionUniv.clone().sub(nav.pos).normalize());
      dir = dirs[0].clone();
      if (dirs[1]) {
        dir.add(dirs[1]).normalize();
        vertical = dirs[0].clone().cross(dirs[1]).normalize();
        if (vertical.dot(up) < 0) vertical.negate();
        fov = clamp(Math.atan(Math.tan(dirs[0].angleTo(dirs[1]) / 2) / (0.73 * aspect)) * 360 / Math.PI,fov,105);
      }
    } else {
      if (!centre) throw Error('当前没有可用行星');
      const r = centre.distanceTo(pos);
      const depression = Math.acos(clamp(body.R / Math.max(body.R,r),0,1));
      dir = forward.clone().projectOnPlane(radial);
      if (dir.lengthSq() < 0.001) dir.copy(up).projectOnPlane(radial);
      dir.normalize().multiplyScalar(Math.cos(depression)).addScaledVector(radial,-Math.sin(depression));
      vertical = radial;
    }
    if (centre && centre.length() < reach && dir.dot(radial) < 0 &&
        centre.clone().cross(dir).length() < body.R * 0.999 && target !== 'limb') {
      throw Error('地标在行星背面，换个位置再取景');
    }
    if (mode === 'landmark') {
      aim.addScaledVector(dir,Math.min(reach,1e6));
    } else {
      const side = dir.clone().cross(vertical);
      if (side.lengthSq() < 0.0001) side.copy(starboard);
      const lift = side.normalize().clone().cross(dir);
      eye.addScaledVector(dir,-distance).addScaledVector(side,0.48 * distance * tan * width)
        .addScaledVector(lift,0.45 * distance * tan * frameHeight);
      const farAim = eye.clone().addScaledVector(dir,distance);
      aim.lerp(farAim,0.53 / (1 + distance / reach));
    }
  }
  if (centre && !body.isGasGiant && eye.distanceTo(centre) < body.R + 14000) {
    const point = body.worldPositionToLocal(eye.clone().add(nav.pos),new Vector3());
    const r = point.length();
    const floor = Math.max(body.surfaceRadius(point.normalize()),body.seaRadius || 0) + 1.2;
    if (r < floor) eye.addScaledVector(eye.clone().sub(centre).normalize(),floor-r);
    // Raise an obstructed crane shot above the intervening ridge. Keep
    // fixed craft mounts and the grounded tripod attached to their support.
    if (['pair','flank','orbit'].includes(mode) && eye.distanceTo(pos) > 40) {
      const probe = new Vector3();
      let lift = 0;
      for (let i = 1; i < 5; i++) {
        const f = i / 5;
        probe.lerpVectors(pos,eye,f).add(nav.pos);
        body.worldPositionToLocal(probe,point);
        const radialDistance = point.length();
        const ridge = body.surfaceRadius(point.normalize());
        lift = Math.max(lift,(ridge + 0.6 - radialDistance)/f);
      }
      eye.addScaledVector(radial,Math.min(lift,distance));
    }
  }
  const rotation = new Quaternion().setFromRotationMatrix(new Matrix4().lookAt(eye,aim,vertical));
  return { eye, rotation, fov };
}

const vec = (v, n, limit) => Array.isArray(v) && v.length === n &&
  v.every(x => Number.isFinite(x) && Math.abs(x) <= limit);
const quat = v => vec(v,4,1.001) && Math.abs(Math.hypot(...v)-1) < 0.001;
const id = s => typeof s === 'string' && s.length > 0 && s.length <= 160;
const optics = ['exposure','contrast','vignette','grain','aberration','saturation','temperature','tint','fade','mono','aspect','showShip','stamp'];
export const shotOptics = settings => Object.fromEntries(optics.map(k => [k,settings[k]]));

export function encodeView(view) {
  const bytes = new TextEncoder().encode(JSON.stringify({ v: 1, build: VERSION, galaxy: ACTIVE_GALAXY_ID, ...view }));
  return 'DS1.' + btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
}

export function decodeView(input) {
  const token = input.trim().split('#view=').at(-1);
  if (!/^DS1\.[A-Za-z0-9_-]{1,4096}$/.test(token)) throw Error('观景码不完整或版本不受支持');
  let s;
  try {
    const raw = atob(token.slice(4).replaceAll('-','+').replaceAll('_','/'));
    s = JSON.parse(new TextDecoder().decode(Uint8Array.from(raw,c => c.charCodeAt(0))));
  } catch { throw Error('观景码无法读取'); }
  if (s?.v !== 1 || s.galaxy !== ACTIVE_GALAXY_ID || !id(s.build) || !id(s.system) || !id(s.body)
    || !vec(s.eye,3,1e13) || !quat(s.q) || !Number.isFinite(s.hours) || Math.abs(s.hours)>1e8
    || !Number.isFinite(s.fov) || s.fov < 5 || s.fov > 110
    || !id(s.mode) || !id(s.target) || !Object.hasOwn(SHOTS,s.mode) || !Object.hasOwn(TARGETS,s.target)
    || !Number.isFinite(s.phase) || s.phase < 0 || s.phase > 32
    || (s.hull && (!vec(s.hull,3,1e13) || !quat(s.hq) || !Number.isFinite(s.gear)
      || s.gear < 0 || s.gear > 1 || Math.hypot(...s.hull.map((x,i) => x-s.eye[i])) > 8000))) {
    throw Error('观景码的星系、坐标或镜头参数无效');
  }
  if (s.weather && (!vec(s.weather,4,1e7) || s.weather.some(x => x < 0) ||
      s.weather.slice(0,3).some(x => x > 1))) throw Error('天气参数无效');
  s.sweep = Number.isFinite(s.sweep) ? clamp(s.sweep,0,45) : 0;
  s.optics = Object.fromEntries(Object.entries(s.optics || {}).filter(([k,v]) => optics.includes(k)
    && (Number.isFinite(v) || typeof v === 'boolean' || (k === 'aspect' && typeof v === 'string'))));
  // Session fields (whether the visit started, resolved body and world
  // transforms) are always derived here, never supplied by a view link.
  const { v, galaxy, build, system, body, eye, q, hours, fov, mode, target, phase, weather,
    hull, hq, gear, sweep } = s;
  return { v, galaxy, build, system, body, eye, q, hours, fov, mode, target, phase, weather,
    optics: s.optics, ...(hull ? { hull, hq, gear, sweep } : {}) };
}

export function viewLink(code) {
  return location.origin + location.pathname + '#view=' + code;
}
