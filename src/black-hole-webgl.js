import * as THREE from 'three';
import { strHash32 } from './rng.js';
import { webgpuPort } from './webgpu/registry.js';

// Deterministic 3D spin / accretion-disc orthonormal frame for a black hole.
// Gives the accretion plane a subtle natural bank (~8-12 deg) relative to world Y
// so the disc and its relativistic lensed arches immediately read as a monumental
// 3D astrophysical structure in space.
export function computeBlackHoleBasis(spec) {
  const hash = strHash32(String(spec?.seed || spec?.bodyId || 'bh'));
  const node = ((hash % 10000) / 10000) * Math.PI * 2;
  const rawTilt = Number(spec?.axialTilt) || 0;
  const tiltMag = 0.13 + 0.07 * Math.abs(Math.sin(rawTilt));
  const normal = new THREE.Vector3(
    Math.cos(node) * Math.sin(tiltMag),
    Math.cos(tiltMag),
    Math.sin(node) * Math.sin(tiltMag),
  ).normalize();
  const ref = Math.abs(normal.y) < 0.99 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const right = new THREE.Vector3().crossVectors(ref, normal);
  if (right.lengthSq() < 1e-6) right.set(1, 0, 0).projectOnPlane(normal);
  right.normalize();
  const forward = new THREE.Vector3().crossVectors(right, normal).normalize();
  return { normal, right, forward };
}

// The black hole: light followed along its bent path through a disc of gas.
// The same in WGSL is src/webgpu/post/black-hole/black-hole-wgsl.js, which is
// what players see by default; a change here belongs there too.
export const BLACK_HOLE_RELATIVISTIC_GLSL = /* glsl */`
  float bhHash13(vec3 p3) {
    p3 = fract(p3 * 0.1031);
    p3 += dot(p3, p3.zyx + 31.32);
    return fract((p3.x + p3.y) * p3.z);
  }

  // Cinema-calibrated Planckian blackbody curve in linear HDR RGB (AgX / ACES).
  // Preserves warm tungsten-gold, champagne-cream and incandescent platinum-ivory
  // without collapsing mid-temperature plasma into overly dark brick-orange.
  vec3 bhBlackbodyLinear(float tempK) {
    float t = clamp(tempK, 1800.0, 18000.0) * 0.001;
    vec3 srgb;
    srgb.r = t <= 6.6
      ? 1.0
      : clamp(1.292936 * pow(max(t - 6.0, 0.1) * 10.0, -0.1332048), 0.0, 1.0);
    srgb.g = t <= 6.6
      ? clamp(0.425 * log(max(t * 10.0, 1.05)) - 0.675, 0.0, 1.0)
      : clamp(1.129891 * pow(max(t - 6.0, 0.1) * 10.0, -0.0755148), 0.0, 1.0);
    srgb.b = t >= 6.6
      ? 1.0
      : (t <= 1.9 ? 0.02 : clamp(0.565 * log(max(t * 10.0 - 9.2, 1.01)) - 1.18, 0.02, 1.0));
    return pow(max(srgb, vec3(0.0)), vec3(1.68));
  }

  float bhNoise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float x00 = mix(bhHash13(i), bhHash13(i + vec3(1.0, 0.0, 0.0)), f.x);
    float x10 = mix(bhHash13(i + vec3(0.0, 1.0, 0.0)), bhHash13(i + vec3(1.0, 1.0, 0.0)), f.x);
    float x01 = mix(bhHash13(i + vec3(0.0, 0.0, 1.0)), bhHash13(i + vec3(1.0, 0.0, 1.0)), f.x);
    float x11 = mix(bhHash13(i + vec3(0.0, 1.0, 1.0)), bhHash13(i + vec3(1.0, 1.0, 1.0)), f.x);
    return mix(mix(x00, x10, f.y), mix(x01, x11, f.y), f.z);
  }

  // Orbital rate of the gas, radians a second, r in horizon radii.
  float bhOmega(float r) {
    return 0.85 / (r * sqrt(r));
  }

  // Turbulence carried round by the gas. The inside laps the outside, which
  // draws every clump out into a trailing filament. The angle rides on a circle,
  // so there is no seam, and radius counts by its logarithm, so clumps grow
  // outward. x: billows, y: filaments.
  vec2 bhTurbulence(float phi, float lnR, float height, float wound, float salt, vec2 detail) {
    float a = phi + wound - 2.6 * lnR;
    vec2 c = vec2(cos(a), sin(a));
    float warp = bhNoise3(vec3(c * 1.7, lnR * 2.3 + salt)) - 0.5;
    float l = lnR + warp * 0.16;
    float broad = bhNoise3(vec3(c * 2.6, l * 3.4 + height * 0.30 + salt * 1.7));
    float mid = bhNoise3(vec3(c * 5.7 + 11.0, l * 8.5 + height * 0.55 + salt));
    float fine = mix(0.5, bhNoise3(vec3(c * 11.0 + 23.0, l * 21.0 + height * 0.8 + salt)), detail.x);
    float hair = mix(0.5, bhNoise3(vec3(c * 19.0 + 41.0, l * 47.0 + height + salt)), detail.y);
    float ridge = 1.0 - abs(2.0 * fine - 1.0);
    return vec2(broad * 0.52 + mid * 0.30 + fine * 0.18, ridge * 0.6 + hair * 0.4);
  }

  // Half thickness of the disc.
  float bhDiscHeight(float r) {
    return 0.035 + 0.020 * r;
  }

  struct BhGas {
    float density;
    float heat;
  };

  BhGas bhGas(vec3 q, float r, float rIn, float rOut, float timeSec, float pixelSize) {
    BhGas gas;
    gas.density = 0.0;
    gas.heat = 0.0;
    float height = q.y / bhDiscHeight(r);
    float x = clamp((r - rIn) / (rOut - rIn), 0.0, 1.0);
    float inner = smoothstep(rIn * 0.84, rIn * 1.16, r);
    float body = exp(-1.5 * height * height) * inner * (1.0 - smoothstep(0.86, 1.0, x));
    if (body < 0.004) {
      return gas;
    }
    float phi = atan(q.z, q.x);
    float lnR = log(r);
    // Detail finer than a pixel is noise that crawls: let it go to its mean.
    vec2 detail = 1.0 - smoothstep(vec2(0.35), vec2(1.1), pixelSize / r * vec2(21.0, 47.0));
    // Winding never stops, so two runs of it cross-fade, each starting over
    // while the other carries the picture.
    float T = 22.0;
    float ta = timeSec / T;
    float tb = ta + 0.5;
    float omega = bhOmega(r);
    float wa = 1.0 - abs(2.0 * fract(ta) - 1.0);
    vec2 na = bhTurbulence(phi, lnR, height, omega * T * (fract(ta) + 0.35), 7.3 * mod(floor(ta), 61.0), detail);
    vec2 nb = bhTurbulence(phi, lnR, height, omega * T * (fract(tb) + 0.35), 7.3 * mod(floor(tb), 61.0) + 131.0, detail);
    vec2 n = mix(nb, na, wa);
    // (a blend of two fields is flatter than either)
    n = 0.5 + (n - 0.5) / sqrt(wa * wa + (1.0 - wa) * (1.0 - wa));

    // Close in the gas is a sheet; outward it tears into streamers.
    float tear = mix(0.10, 0.50, smoothstep(0.0, 0.95, x));
    float billow = smoothstep(tear, tear + 0.46, n.x + (n.y - 0.5) * 0.36);
    gas.density = body * billow * (0.30 + 1.2 * n.y);
    gas.heat = clamp(0.55 * n.x + 0.75 * n.y, 0.0, 1.3);
    return gas;
  }

  struct BhTraceResult {
    vec3 radiance;
    float transmittance;
    vec3 escapedDir;
    bool captured;
  };

  // Follows one ray of light past the hole, through a disc that has thickness.
  // Lengths are in horizon radii and the frame is the disc's, y up its axis.
  BhTraceResult bhTraceGeodesic(
    vec3 p0,
    vec3 rayDir,
    float rs,
    float outerRadius,
    float spin,
    float tempPeakK,
    float timeSec,
    float intensityScale,
    vec3 discRight,
    vec3 discNormal,
    vec3 discForward,
    float pixelFootprintRad,
    float jitter
  ) {
    BhTraceResult res;
    res.radiance = vec3(0.0);
    res.transmittance = 1.0;
    res.escapedDir = rayDir;
    res.captured = false;

    vec3 p = vec3(dot(p0, discRight), dot(p0, discNormal), dot(p0, discForward)) / rs;
    vec3 v = vec3(dot(rayDir, discRight), dot(rayDir, discNormal), dot(rayDir, discForward));
    float eye = length(p);
    float rOut = max(outerRadius / rs, 6.0);
    float rIn = mix(3.0, 2.05, clamp(spin, 0.0, 0.95));
    float bound = rOut * 1.10;

    // Straight in to the edge of the region that is followed step by step.
    float along = dot(p, v);
    float bSq = max(dot(p, p) - along * along, 0.0);
    float b = sqrt(bSq);
    if (eye > bound) {
      if (along >= 0.0 || b >= bound) {
        return res;
      }
      p += v * (-along - sqrt(bound * bound - bSq));
    }
    vec3 h = cross(p, v);
    // A turning hole lets light by closer on the side that turns with it.
    float prograde = clamp(h.y / max(length(h), 1e-4), -1.0, 1.0);
    float pull = -1.5 * dot(h, h) * (1.0 - 0.10 * spin * prograde);
    vec3 toHole = -normalize(p - v * dot(p, v) + vec3(1e-5, 0.0, 0.0));

    float r = length(p);
    vec3 a = p * (pull / (r * r * r * r * r));
    float travelled = max(eye - bound, 0.0);

    for (int i = 0; i < 170; i++) {
      float axial = length(p.xz);
      float slab = 2.1 * bhDiscHeight(axial);
      float dt = r * mix(0.075, 0.13, smoothstep(2.0, 6.0, r));
      float over = abs(p.y) - slab;
      float climb = max(abs(v.y), 1e-3);
      if (over > 0.0) {
        // Down to the face of the disc, not through it.
        if (p.y * v.y < 0.0 && axial < rOut + 1.5) {
          dt = min(dt, max(over / climb, slab * 0.10) + 0.002);
        }
      } else if (axial < rOut && axial > rIn * 0.8) {
        dt = min(dt, clamp(slab * 0.34 / climb, slab * 0.22, 0.05 * axial));
      }

      // The last step ends on the rim: a step more or less in the count would
      // show as terraces in the sky behind.
      float away = dot(p, v);
      float vv = dot(v, v);
      dt = min(dt, (sqrt(max(away * away + vv * (bound * bound - r * r), 0.0)) - away) / vv + 0.002);

      vec3 q = p + v * (dt * jitter);
      float qr = length(q.xz);
      if (abs(q.y) < 2.1 * bhDiscHeight(qr) && qr > rIn * 0.84 && qr < rOut) {
        BhGas gas = bhGas(q, qr, rIn, rOut, timeSec, pixelFootprintRad * (travelled + 1.0));
        if (gas.density > 0.002) {
          float speed = length(v);
          float tau = gas.density * dt * speed * mix(11.0, 1.5, smoothstep(rIn, rOut * 0.75, qr));
          float alpha = 1.0 - exp(-tau);
          // Gas at orbital speed: light it sends ahead is bluer and stronger.
          float beta = clamp(sqrt(0.5 / max(qr - 1.0, 0.6)), 0.0, 0.66);
          vec3 gasDir = vec3(q.z, 0.0, -q.x) / qr;
          float toward = dot(gasDir, -v / speed);
          float g = sqrt(max(1.0 - 1.0 / qr, 0.05)) * sqrt(1.0 - beta * beta) / (1.0 - beta * toward);
          float fall = rIn / max(qr, rIn);
          float temp = tempPeakK * 1.28 * pow(fall, 0.74) * pow(g, 0.70) * (0.78 + 0.40 * gas.heat);
          float glow = (3.6 * pow(fall, 2.4) + 0.34 * fall) * pow(g, 2.0) * (0.10 + 1.9 * gas.heat * gas.heat * gas.heat);
          res.radiance += res.transmittance * alpha * bhBlackbodyLinear(temp) * glow * intensityScale;
          res.transmittance *= 1.0 - alpha;
        }
      }
      // Thin hot gas over the inner disc, never seen as more than a haze.
      float haze = exp(-abs(p.y) / (0.30 * r)) * smoothstep(1.4, 2.6, r) * (1.0 - smoothstep(0.3 * bound, 0.9 * bound, r)) / (r * r * r);
      res.radiance += res.transmittance * haze * dt * 0.16 * intensityScale * bhBlackbodyLinear(tempPeakK * 0.92);

      if (res.transmittance < 0.006) {
        res.transmittance = 0.0;
        break;
      }

      // Velocity Verlet on the bent path.
      vec3 next = p + v * dt + a * (0.5 * dt * dt);
      float nr = length(next);
      vec3 na = next * (pull / (nr * nr * nr * nr * nr));
      v += (a + na) * (0.5 * dt);
      p = next;
      a = na;
      r = nr;
      travelled += dt;
      if (r < 1.02) {
        res.captured = true;
        break;
      }
      if (r > bound - 0.02 && dot(p, v) > 0.0) {
        break;
      }
    }
    if (r < 2.2) {
      res.captured = true;
    }

    // The rest of the bending happens outside the region that was followed.
    float outside = (2.0 / max(b, 1.0)) * (1.0 - sqrt(max(1.0 - bSq / (bound * bound), 0.0)));
    vec3 d = normalize(normalize(v) + toHole * (eye > bound ? outside : 0.0));
    res.escapedDir = normalize(d.x * discRight + d.y * discNormal + d.z * discForward);
    return res;
  }
`;

export function makeBlackHoleVolumeMaterial({
  rs = 1.22,
  outerRadius = 14.2,
  spin = 0.78,
  temperatureK = 5800,
  intensity = 0.96,
  discRight = new THREE.Vector3(1, 0, 0),
  discNormal = new THREE.Vector3(0, 1, 0),
  discForward = new THREE.Vector3(0, 0, 1),
} = {}) {
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.BackSide,
    toneMapped: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendEquation: THREE.AddEquation,
    uniforms: {
      uTime: { value: 0 },
      uRs: { value: rs },
      uOuter: { value: outerRadius },
      uBoundRadius: { value: outerRadius * 1.22 },
      uSpin: { value: spin },
      uTempK: { value: THREE.MathUtils.clamp(temperatureK * 1.28, 4900, 6200) },
      uIntensity: { value: intensity },
      uCenterWorld: { value: new THREE.Vector3() },
      uDiscRight: { value: discRight.clone().normalize() },
      uDiscNormal: { value: discNormal.clone().normalize() },
      uDiscForward: { value: discForward.clone().normalize() },
    },
    vertexShader: /* glsl */`
      varying vec3 vWorldPos;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorldPos = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */`
      precision highp float;
      uniform float uTime;
      uniform float uRs;
      uniform float uOuter;
      uniform float uBoundRadius;
      uniform float uSpin;
      uniform float uTempK;
      uniform float uIntensity;
      uniform vec3 uCenterWorld;
      uniform vec3 uDiscRight;
      uniform vec3 uDiscNormal;
      uniform vec3 uDiscForward;
      varying vec3 vWorldPos;

      ${BLACK_HOLE_RELATIVISTIC_GLSL}

      void main() {
        vec3 p0 = cameraPosition - uCenterWorld;
        vec3 rayDir = normalize(vWorldPos - cameraPosition);

        float tCa = -dot(p0, rayDir);
        float r0Sq = dot(p0, p0);
        float bSq = max(0.0, r0Sq - tCa * tCa);
        if (bSq >= uBoundRadius * uBoundRadius) {
          gl_FragColor = vec4(0.0);
          return;
        }

        float pxRad = length(fwidth(rayDir));
        // (nothing averages the frames of the chart, so only as much as hides the steps)
        float jitter = 0.25 + 0.5 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        BhTraceResult tr = bhTraceGeodesic(
          p0, rayDir, uRs, uOuter, uSpin, uTempK, uTime, uIntensity,
          uDiscRight, uDiscNormal, uDiscForward, pxRad, jitter
        );

        float bNorm = sqrt(bSq) / uBoundRadius;
        float edgeFade = 1.0 - smoothstep(0.84, 1.0, bNorm);
        float alpha = tr.captured ? 1.0 : (1.0 - tr.transmittance) * edgeFade;
        // Kept under what the chart blooms at, or the glare fills the shadow.
        vec3 lit = tr.radiance / (1.0 + max(tr.radiance.r, max(tr.radiance.g, tr.radiance.b)) / 1.5);
        vec3 rgb = lit * (tr.captured ? 1.0 : edgeFade);

        if (!tr.captured) {
          float shadowGrip = exp(-max(sqrt(bSq) / uRs - 2.6, 0.0) * 1.6) * 0.48 * edgeFade;
          alpha = clamp(alpha + shadowGrip * tr.transmittance, 0.0, 1.0);
        }

        gl_FragColor = vec4(rgb, clamp(alpha, 0.0, 1.0));
      }
    `,
  });
  webgpuPort('black-hole-volume')?.(material);
  return material;
}

export class BlackHole {
  constructor({ spec, posUniv, fadeIn = false, scene = null }) {
    this.spec = spec;
    this.seed = spec.seed;
    this.bodyId = spec.bodyId;
    this.name = spec.name;
    this.properName = spec.properName;
    this.catalogName = spec.catalogName;
    this.type = 'blackHole';
    this.typeLabel = '超大质量黑洞';
    this.isBlackHole = true;
    this.isMoon = false;
    this.landable = false;
    this.R = spec.radius;
    this.accretionRadius = spec.accretionRadius;
    // The shadow is 2.6 of these across its radius, a fifth of the disc's.
    this.rs = spec.radius * 0.93;
    this.spin = THREE.MathUtils.clamp(Number(spec.blackHole?.spin) || 0.78, 0.35, 0.94);
    this.discTemperatureK = THREE.MathUtils.clamp(
      (Number(spec.blackHole?.discTemperatureK) || 4200) * 1.30,
      5000,
      6300,
    );
    this.basis = computeBlackHoleBasis(spec);
    this.posUniv = posUniv.clone();
    this.frameVelocity = new THREE.Vector3();

    this.group = new THREE.Group();
    this.group.name = `black-hole:${this.name}`;
    this.group.userData.blackHole = this;

    this.appear = fadeIn ? 0 : 1;
    this.timeSeconds = 0;
    this.group.scale.setScalar(fadeIn ? 0.001 : 1);

    this.hostScene = scene;
    if (scene) {
      scene.userData.blackHoles ??= new Set();
      scene.userData.blackHoles.add(this);
    }
  }

  isVisibleInScene(scene) {
    if (this.appear <= 0.0005) return false;
    let cur = this.group;
    while (cur) {
      if (!cur.visible) return false;
      if (cur === scene) return true;
      cur = cur.parent;
    }
    return false;
  }

  setFrame() {}
  setSunDir() {}

  updateVisual(timeSeconds) {
    this.timeSeconds = timeSeconds;
    if (this.appear < 1) {
      this.appear = Math.min(1, this.appear + 0.035);
      const eased = this.appear * this.appear * (3 - 2 * this.appear);
      this.group.scale.setScalar(Math.max(0.001, eased));
    }
  }

  dispose() {
    this.hostScene?.userData?.blackHoles?.delete(this);
    this.hostScene = null;
    this.group.traverse((object) => {
      object.geometry?.dispose?.();
      if (Array.isArray(object.material)) object.material.forEach((material) => material.dispose());
      else object.material?.dispose?.();
    });
  }
}
