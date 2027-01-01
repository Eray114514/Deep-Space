// What is seen when a world stands before the sun: its air lit up all round from behind,
// and, once the sun is gone, the crown of it. Both are there all the time and drowned in
// light; from the ground, from a ship or from another moon it is the same picture.
import * as THREE from 'three';
import { eclipseFraction, seenStarRadius } from './astronomy.js';
import { webgpuPort } from './webgpu/registry.js';

const { asin, atan2, exp, max, min, PI } = Math;
const smooth = (a, b, x) => { const t = min(1, max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const _to = new THREE.Vector3(), _sun = new THREE.Vector3(), _up = new THREE.Vector3(), _light = new THREE.Color();

/** How much of a star is seen past everything that may stand before it. */
function shining(view, far, planets, eye, nearest) {
  const seen = seenStarRadius(view.spec, far), past = (list) => eclipseFraction(eye, view.positionUniv, seen, list.map((p) => ({ position: p.posUniv, radius: p.R })));
  // (the sun that goes down over the ground underfoot is a sunset; from some way up it is this)
  const own = nearest ? smooth(1.15, 1.5, nearest.posUniv.distanceTo(eye) / nearest.R) : 0;
  return past(planets.filter((p) => p !== nearest)) * (own ? 1 - own * (1 - past([nearest])) : 1);
}

// What each is told (eclipse-wgsl.js), and when it is drawn.
const PARTS = { rim: [['uSun', 'uLight', 'uBody', 'uAir'], .3], crown: [['uSun', 'uLight', 'uPole'], -2], dusk: [['uSun', 'uLight', 'uUp'], -3] };
const AROUND = 384, ACROSS = 14, BY_DAY = .035;    // of the crown, that much is left to see in a bright sky

function strip() {
  const at = [], index = [], g = new THREE.BufferGeometry();
  for (let i = 0; i <= AROUND; i++) for (let j = 0; j <= ACROSS; j++) at.push(i / AROUND * 2 * PI, j / ACROSS, 0);
  for (let i = 0; i < AROUND; i++) for (let j = 0; j < ACROSS; j++) { const a = i * (ACROSS + 1) + j, b = a + ACROSS + 1; index.push(a, b, a + 1, a + 1, b, b + 1); }
  g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3)); g.setIndex(index); return g;
}

function part(kind, geometry, names, order) {
  const uniforms = Object.fromEntries(names.map((n) => [n, { value: new THREE.Vector4() }]));
  const material = new THREE.ShaderMaterial({ uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  webgpuPort('eclipse')?.(material, kind);
  const mesh = new THREE.Mesh(geometry, material); mesh.name = 'eclipse-' + kind; mesh.frustumCulled = false; mesh.renderOrder = order; mesh.visible = false;
  return { mesh, uniforms };
}

/** How thick the air of a body is for light that grazes it, 0 for none, and how high it reaches. */
export function limbAir(body) {
  const density = body.atmoDensity ?? 0; if (!(density > .004)) return null;
  const model = body.atmoModel?.profile, tall = model?.rayleighScaleHeightMeters ?? (body.atmoHeight ?? body.R * .02) / 12;
  return { strength: 1 - exp(-density * 9), height: min(max(tall, body.R * .0012), body.R * .006) };
}

/** Of the light that goes by a limb, how much there is to see `apart` radians from the sun (0: none, a world well aside). */
export const behind = (apart, seen) => 1 - smooth(seen + .30, seen + .95, apart);

export class EclipseSky {
  constructor(scene) { this.scene = scene; this.rims = []; this.crowns = []; this.dusks = []; }

  #part(list, i, kind) {
    this.shape ??= strip(); this.sheet ??= new THREE.PlaneGeometry(2, 2);
    return list[i] ??= part(kind, kind === 'crown' ? this.sheet : this.shape, PARTS[kind][0], PARTS[kind][1]);
  }

  /** system: the one the eye is in. nearest: the world whose own air is computed round the eye. pixel: radians to one. air: how much of an atmosphere the eye stands in, 0 to 1. */
  update(system, eye, { nearest = null, pixel = .001, seconds = 0, air = 0 } = {}) {
    let rims = 0, crowns = 0, dusk = 0;
    const field = system?.starViews?.length ? system.stellarLightFieldFrom(eye) : null, scale = field?.radianceScale ?? 3.2;
    const views = field ? system.starViews : [], share = (i) => field.sources[i]?.irradianceFraction ?? 0;
    const up = nearest ? _up.subVectors(eye, nearest.posUniv) : null, high = up ? up.length() : 1; up?.divideScalar(high);
    const shines = views.map((view) => shining(view, view.positionUniv.distanceTo(eye), system.planets, eye, nearest));
    for (const [i, view] of views.entries()) {
      _sun.subVectors(view.positionUniv, eye); const far = _sun.length(); if (share(i) < .02) continue;
      // (while another sun is up the sky is as bright as ever, and drowns what stands round this one)
      let day = 0; for (const [j, other] of views.entries()) if (j !== i && up) day += air * share(j) * shines[j] * smooth(-.1, .05, _to.subVectors(other.positionUniv, eye).normalize().dot(up));
      const dark = 1 - smooth(0, .16, day);
      _sun.divideScalar(far); _light.copy(view.baseColor); _light.multiplyScalar(scale * share(i) / max(_light.r, _light.g, _light.b, 1e-4));
      const disk = asin(min(1, seenStarRadius(view.spec, far) * 1.375 / far)), hidden = 1 - shines[i];
      if (hidden > .3 && disk < .1) {
        const { mesh, uniforms: u } = this.#part(this.crowns, crowns++, 'crown');
        if (mesh.parent !== view.group) view.group.add(mesh);
        mesh.visible = true; u.uSun.value.set(disk, (.004 * hidden + .996 * smooth(.6, 1, hidden) ** 3) * (BY_DAY + (1 - BY_DAY) * dark), (view.spec.radiusRender % 977) / 31, seconds);
        u.uLight.value.set(_light.r, _light.g, _light.b, 0); u.uPole.value.set(0, 1, 0, 0);
      }
      if (hidden > .3 && nearest && air > .01 && !dusk) {
        const much = dark * air * smooth(.55, 1, hidden) ** 2 * smooth(-.16, .06, up.dot(_sun));
        if (much > 0) {
          const { mesh, uniforms: u } = this.#part(this.dusks, 0, 'dusk'); if (!mesh.parent) this.scene.add(mesh);
          mesh.visible = true; dusk = 1; u.uSun.value.set(_sun.x, _sun.y, _sun.z, .05 * much);
          u.uLight.value.set(_light.r, _light.g, _light.b, 0); u.uUp.value.set(up.x, up.y, up.z, Math.sqrt(max(0, 1 - (nearest.R / high) ** 2)));
        }
      }
      if (disk > .1) continue;
      for (const body of system.planets) {
        const d = _to.subVectors(body.posUniv, eye).length(); if (d < body.R * 1.02 || body === nearest && !body.isGasGiant) continue;
        const seen = asin(body.R / d); if (seen < 2 * pixel) continue;
        _to.divideScalar(d); const apart = atan2(_to.clone().cross(_sun).length(), _to.dot(_sun)), some = behind(apart, seen); if (some <= 0) continue;
        const limb = limbAir(body); if (!limb) continue;
        const { mesh, uniforms: u } = this.#part(this.rims, rims++, 'rim');
        if (mesh.parent !== body.group) body.group.add(mesh);
        mesh.visible = body.group.visible !== false;
        u.uSun.value.set(_sun.x, _sun.y, _sun.z, max(air * (1 - hidden), min(1, day))); u.uLight.value.set(_light.r, _light.g, _light.b, pixel);
        u.uBody.value.set(body.R, limb.height, limb.strength, (body.R % 613) / 17);
        // (from close by, the air itself is drawn there)
        const sky = body.atmoColor ?? body.skyColor; u.uAir.value.set(sky?.r ?? .4, sky?.g ?? .6, sky?.b ?? 1, some * smooth(1.15, 1.9, d / body.R) * (body.appear ?? 1));
      }
    }
    for (let i = rims; i < this.rims.length; i++) this.rims[i].mesh.visible = false;
    for (let i = crowns; i < this.crowns.length; i++) this.crowns[i].mesh.visible = false;
    if (!dusk && this.dusks[0]) this.dusks[0].mesh.visible = false;
    return { rims, crowns, dusk };
  }
}
