// Ship effects that are shader, not geometry: the engine exhaust volume, the
// nozzle throat glow and the cargo-ramp containment field.  Lifted unchanged
// out of the old procedural hull builders so the Blender-authored model
// (model.js) can stand the same rigs on its own nozzles.
import * as THREE from 'three';
import { webgpuPort } from '../../webgpu/registry.js';

/* ---- engine plume / halo shaders ------------------------------------------
 *
 * This is a textureless analytic emissive VOLUME, not a camera-facing card.
 * A small box only supplies the raster footprint; every fragment intersects
 * that box in engine-local space and integrates a round density field along
 * the actual camera ray.  Axial and oblique views therefore see the same 3D
 * plume, with no plane edge for the nozzle or depth buffer to cut in half.
 *
 * Premultiplied normal blending is deliberate.  Additive blue shells made
 * every overlap brighter than the source and polluted bloom across the hull;
 * the shear stays below the bloom knee while only the compact potential core
  * carries restrained HDR radiance.  Back faces supply exactly one exit surface
  * whether the camera is outside or inside the proxy box; the analytic box hit
  * then clamps an internal camera's entry to zero.  Close chase cameras therefore
  * keep the exhaust instead of losing the whole volume to front-face culling.
 */
export function plumeGeometry() {
  const geometry = new THREE.BoxGeometry(2.44, 9.6, 2.44, 1, 1, 1);
  geometry.translate(0, 4.8, 0);
  geometry.name = 'engine plume raymarch bounds';
  return geometry;
}

export function nozzleGlowGeometry() {
  const angularSegments = 48;
  const radialSegments = 8;
  const radius = 0.88;
  const positions = [0, 0, -0.30];
  const uvs = [0.5, 0.5];
  const indices = [];
  for (let radial = 1; radial <= radialSegments; radial++) {
    const t = radial / radialSegments;
    const ringRadius = radius * t;
    /* This is a real recessed dish, not a centre vertex pulled out of a flat
       triangle fan.  Eight radial rings give the throat a readable 0.30R bowl
       and let the physical bell ribs occlude the gas from oblique views. */
    const ridgeOffset = (t - 0.80) / 0.12;
    const annularRidge = 0.12 * Math.exp(-(ridgeOffset * ridgeOffset));
    const z = -0.30 * (1.0 - t * t) + annularRidge;
    for (let angular = 0; angular < angularSegments; angular++) {
      const a = angular / angularSegments * Math.PI * 2;
      positions.push(Math.cos(a) * ringRadius, Math.sin(a) * ringRadius, z);
      uvs.push(0.5 + Math.cos(a) * t * 0.5, 0.5 + Math.sin(a) * t * 0.5);
    }
  }
  for (let angular = 0; angular < angularSegments; angular++) {
    indices.push(0, 1 + angular, 1 + (angular + 1) % angularSegments);
  }
  for (let radial = 1; radial < radialSegments; radial++) {
    const inner = 1 + (radial - 1) * angularSegments;
    const outer = 1 + radial * angularSegments;
    for (let angular = 0; angular < angularSegments; angular++) {
      const next = (angular + 1) % angularSegments;
      indices.push(inner + angular, outer + angular, outer + next);
      indices.push(inner + angular, outer + next, inner + next);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(indices);
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  geometry.name = 'engine nozzle recessed hot throat';
  return geometry;
}

export function plumeMaterial() {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPower: { value: 0.1 },
      uBoost: { value: 0 },
      uSurge: { value: 0 },
      uDeflect: { value: new THREE.Vector2() },
    },
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.NormalBlending,
    side: THREE.BackSide,
    toneMapped: true,
    vertexShader: `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      uniform float uTime; uniform float uPower; uniform float uBoost; uniform float uSurge;
      varying vec3 vLocalSurface; varying vec3 vCameraLocal;
      varying float vLengthScale;
      void main(){
        float drive = smoothstep(0.06, 1.7, uPower);
        float response = pow(drive, 0.74);
        /* Compact crisp idle torch (0.28) expanding into a sleek supersonic lance under thrust & boost */
        float lengthScale = mix(0.28, 0.96, response) + uBoost * 0.18 + uSurge * 0.08;
        mat4 instance = mat4(1.0);
        #ifdef USE_INSTANCING
          instance = instanceMatrix;
        #endif
        /* Small manoeuvring bells need enough physical reach to remain legible
           beside the main nacelles, but keep the same radius and temperature. */
        float authoredRadius = length(instance[0].xyz);
        lengthScale *= mix(1.24, 1.0, smoothstep(0.34, 0.92, authoredRadius));
        vec3 localPosition = position;
        localPosition.y *= lengthScale;
        vec3 rootWorld = (modelMatrix * instance
          * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        vec3 basisX = (modelMatrix * instance
          * vec4(1.0, 0.0, 0.0, 0.0)).xyz;
        vec3 basisY = (modelMatrix * instance
          * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
        vec3 basisZ = (modelMatrix * instance
          * vec4(0.0, 0.0, 1.0, 0.0)).xyz;
        vec3 cameraDelta = cameraPosition - rootWorld;
        vCameraLocal = vec3(dot(cameraDelta, basisX),
          dot(cameraDelta, basisY), dot(cameraDelta, basisZ))
          / max(vec3(dot(basisX, basisX), dot(basisY, basisY), dot(basisZ, basisZ)), vec3(1e-8));
        vLocalSurface = localPosition;
        vLengthScale = lengthScale;
        vec4 wp = modelMatrix * instance * vec4(localPosition, 1.0);
        gl_Position = projectionMatrix * viewMatrix * wp;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `
      #include <logdepthbuf_pars_fragment>
      uniform float uTime; uniform float uPower; uniform float uBoost; uniform float uSurge;
      uniform vec2 uDeflect;
      varying vec3 vLocalSurface; varying vec3 vCameraLocal;
      varying float vLengthScale;

      /* Seamless 2*pi-periodic hypersonic axial plasma striations & shear turbulence.
         Elongated along the jet axis (low y-freq, higher angular/radial freq) so it reads
         as supersonic ionised plasma streaks, never puffy clouds. */
      float plumeStreak(vec3 p, float t) {
        float a = atan(p.z, p.x);
        float r = length(p.xz);
        float y = p.y;
        float s1 = sin(y * 2.0 - t * 18.0 + a * 3.0) * cos(y * 1.0 - t * 13.0 - a * 5.0 + r * 5.0);
        float s2 = sin(y * 4.0 - t * 31.0 - a * 7.0 + r * 8.5) * cos(y * 3.0 - t * 23.0 + a * 4.0);
        float s3 = sin(y * 9.0 - t * 43.0 + a * 9.0);
        return 0.50 * s1 + 0.34 * s2 + 0.16 * s3;
      }

      /* Volumetric Star Citizen-grade supersonic plasma propulsion raymarch:
           - Optically thin self-luminous plasma (low veil alpha -> crisp glowing gas, zero grey smoke)
           - Pure saturated electric sapphire-cyan shear sheath framing blazing white-cyan Mach diamonds
           - Razor-sharp 3D oblique X-shock cones + incandescent compression discs
           - Warm golden-amber combustion ignition at idle (2 m/s), transitioning to electric plasma under drive */
      void main(){
        #include <logdepthbuf_fragment>
        float drive = smoothstep(0.05, 1.7, uPower);
        float thrust = smoothstep(0.14, 0.68, drive);
        float boostMix = clamp(uBoost + smoothstep(0.68, 1.0, drive) * 0.60, 0.0, 1.0);

        vec3 rayVector = vLocalSurface - vCameraLocal;
        float rayVectorLength = length(rayVector);
        if (rayVectorLength < 0.0001) discard;
        vec3 dir = rayVector / rayVectorLength;
        vec3 sgn = mix(vec3(1.0), sign(dir), greaterThan(abs(dir), vec3(0.0001)));
        vec3 inv = sgn / max(abs(dir), vec3(0.0001));
        float L = 9.6 * vLengthScale;
        vec3 hitA = (vec3(-1.22, 0.0, -1.22) - vCameraLocal) * inv;
        vec3 hitB = (vec3(1.22, L, 1.22) - vCameraLocal) * inv;
        vec3 nearHit = min(hitA, hitB), farHit = max(hitA, hitB);
        float enter = max(max(nearHit.x, nearHit.y), max(nearHit.z, 0.0));
        float exit = min(min(farHit.x, farHit.y), farHit.z);
        if (exit <= enter) discard;

        const int STEPS = 44;
        float stepLength = (exit - enter) / float(STEPS);
        float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));

        float cellLen = mix(1.05, 1.18, drive) * (1.0 + uBoost * 0.14);
        float shockVis = smoothstep(0.12, 0.52, drive);
        float coreLen = mix(0.85, 3.30, drive) * (1.0 + uBoost * 0.22);
        float sheathLen = L * mix(0.38, 0.62, drive);
        float axial = smoothstep(0.56, 0.95, abs(dir.y));

        /* Saturated plasma palette:
           Idle (2 m/s): warm molten amber-gold torch inside the nozzle petals.
           Cruise / High Thrust: electric sapphire-blue outer plasma sheath + razor cyan oblique shocks
           + blazing white-cyan Mach compression discs + warm gold-white ignition root inside the throat! */
        vec3 colRoot    = mix(vec3(1.0, 0.56, 0.12), vec3(0.85, 0.94, 1.0), thrust * 0.72);
        vec3 colCore    = mix(vec3(1.0, 0.72, 0.24), mix(vec3(0.42, 0.86, 1.0), vec3(0.55, 0.80, 1.0), boostMix * 0.5), thrust);
        vec3 colShock   = mix(vec3(1.0, 0.86, 0.48), vec3(0.26, 0.82, 1.0), thrust);
        vec3 colDisc    = mix(vec3(1.0, 0.94, 0.72), vec3(0.88, 0.97, 1.0), thrust);
        vec3 colSheath  = mix(vec3(1.0, 0.42, 0.06), mix(vec3(0.05, 0.34, 1.0), vec3(0.18, 0.28, 1.0), boostMix * 0.55), thrust);
        vec3 colOuter   = mix(vec3(0.85, 0.28, 0.04), vec3(0.04, 0.20, 0.92), thrust);

        vec3 light = vec3(0.0);
        float veil = 0.0;

        for (int i = 0; i < STEPS; i++) {
          vec3 q = vCameraLocal + dir * (enter + (float(i) + jitter) * stepLength);
          float y = q.y;
          float t = clamp(y / L, 0.0, 1.0);

          vec2 qxz = q.xz - uDeflect * (y * y * 0.015);
          float rCirc = length(qxz);
          vec2 aq = abs(qxz);
          float rOct = pow(pow(aq.x, 2.8) + pow(aq.y, 2.8) + 1e-6, 1.0 / 2.8);
          float r = mix(rOct, rCirc, smoothstep(0.12, 0.95, y));
          float rr = r * r;

          float birth = smoothstep(0.0, 0.22, y) * (1.0 - smoothstep(0.68, 1.0, t));
          /* Keep end-on chase crisp & strictly bounded so bloom never smears across the hull */
          float axialFade = mix(1.0, 0.32, axial * smoothstep(0.32, 1.75, y));
          float env = birth * axialFade;
          if (env < 0.001) continue;

          /* Standing supersonic Mach-diamond shock cells */
          float cellCoord = max(0.0, y - 0.18) / cellLen;
          float cellIdx = floor(cellCoord);
          float ph = fract(cellCoord);
          float cellDecay = exp(-cellIdx * mix(0.62, 0.38, drive)) * step(0.18, y) * (1.0 - smoothstep(0.60, 0.94, t));

          /* Sleek collimated jet envelope tapering to a supersonic lance point, scalloped by shock cells */
          float taper = mix(1.0, 0.18, pow(t, 1.15));
          float pinch = 1.0 - 0.23 * shockVis * cos(6.2832 * ph) * cellDecay;
          float jetR = max(0.07, mix(0.56, 0.64, drive) * taper * (1.0 + 0.07 * uBoost) * pinch);
          float rNorm = r / jetR;

          /* Hypersonic axial plasma striations & subtle 16-vane injector wakes near the petals */
          float streak = plumeStreak(vec3(qxz, y), uTime);
          float ang = atan(qxz.y, qxz.x);
          float vaneWake = 1.0 + 0.18 * cos(ang * 16.0) * (1.0 - smoothstep(0.20, 1.35, y));
          float flicker = 0.94 + 0.06 * sin(uTime * 36.0 + y * 5.0);
          float filament = clamp(0.68 + 0.45 * streak, 0.18, 1.32);

          /* 1) Compact ignition root right at the nozzle exit */
          float rootGlow = exp(-rr / (0.50 * 0.50)) * exp(-y / mix(0.55, 0.90, drive)) * vaneWake;

          /* 2) Narrow electric inner potential core (never bloats into a foggy tube) */
          float cr = jetR * mix(0.36, 0.26, smoothstep(0.0, 0.65, t));
          float core = exp(-rr / (cr * cr + 0.004)) * exp(-max(y - 0.12, 0.0) / coreLen) * (0.86 + 0.20 * streak);

          /* 3) Razor-sharp 3D hollow oblique Mach shock cones (X-chevrons) + focal Mach discs */
          float vCone = abs(ph - 0.5) * 2.0;
          float rCone = mix(0.06, 0.86, vCone) * jetR;
          float shockCone = exp(-pow((r - rCone) / (0.062 * jetR + 0.018), 2.0))
            * smoothstep(0.05, 0.20, vCone) * (1.0 - smoothstep(0.86, 1.0, vCone)) * cellDecay * shockVis;
          float machDisc = exp(-pow((ph - 0.5) / 0.085, 2.0))
            * exp(-rr / (0.13 * jetR * jetR + 0.008)) * cellDecay * shockVis;

          /* 4) Crisp limb-brightened electric sapphire-cyan ionized shear sheath */
          float sheathWall = exp(-pow((rNorm - 0.82) / 0.19, 2.0)) * filament;
          float sheathFill = exp(-rNorm * rNorm * 2.4) * (0.34 + 0.26 * filament);
          float sheath = (sheathWall * 0.92 + sheathFill * 0.36) * exp(-y / sheathLen);

          /* 5) Faint crisp supersonic ion tail corona */
          float outerHalo = exp(-rNorm * rNorm * 1.15) * (1.0 - exp(-rNorm * rNorm * 3.0))
            * smoothstep(0.06, 0.35, t) * (1.0 - t) * (0.65 + 0.45 * streak);

          vec3 emit = colRoot * rootGlow * 2.1
            + colCore * core * (2.3 + uBoost * 1.2 + uSurge * 0.9)
            + colShock * shockCone * (2.6 + uBoost * 1.5)
            + colDisc * machDisc * (4.2 + uBoost * 2.2 + uSurge * 1.6)
            + colSheath * sheath * (1.45 + thrust * 0.85 + uBoost * 0.55)
            + colOuter * outerHalo * (0.65 + thrust * 0.55);

          light += emit * env * flicker * stepLength;
          /* Optically thin plasma veil: translucent sapphire fire instead of opaque grey smoke */
          veil += (rootGlow * 0.32 + core * 0.18 + machDisc * 0.22 + sheath * 0.07) * env * stepLength;
        }

        float gain = mix(0.82, 1.22, drive) + uBoost * 0.24 + uSurge * 0.22;
        vec3 scaled = light * gain;
        /* Soft luminance shoulder keeps Mach discs crisp & avoids wide screen-space bloom bleed */
        float peak = max(scaled.r, max(scaled.g, scaled.b));
        float ceiling = mix(1.08, 1.26, 1.0 - axial * 0.45) + uBoost * 0.18;
        vec3 col = scaled / (1.0 + peak / ceiling);
        float alpha = min(0.76, 1.0 - exp(-veil * gain * 1.15));
        if (peak < 0.0001) discard;
        gl_FragColor = vec4(col, alpha);
      }`,
  });
  webgpuPort('ship-plume')?.(mat);
  return mat;
}
export function haloMaterial() {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uPower: { value: 0.1 }, uTime: { value: 0 }, uBoost: { value: 0 } },
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide,
    toneMapped: true,
    vertexShader: `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying float vRadius;
      varying vec2 vDisc;
      void main(){
        mat4 instance = mat4(1.0);
        #ifdef USE_INSTANCING
          instance = instanceMatrix;
        #endif
        vec4 wp = modelMatrix * instance * vec4(position, 1.0);
        vRadius = length(position.xy);
        vDisc = position.xy;
        gl_Position = projectionMatrix * viewMatrix * wp;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `
      #include <logdepthbuf_pars_fragment>
      uniform float uPower; uniform float uTime; uniform float uBoost;
      varying float vRadius;
      varying vec2 vDisc;
      /* Recessed afterburner combustion dish behind the 16 radial injector struts & flameholder rings */
      void main(){
        #include <logdepthbuf_fragment>
        float drive = smoothstep(0.06, 1.7, uPower);
        float thrust = smoothstep(0.18, 0.72, drive);
        float boostMix = clamp(uBoost + smoothstep(0.68, 1.0, drive) * 0.55, 0.0, 1.0);
        float rNorm = clamp(vRadius / 0.88, 0.0, 1.0);
        float g = 1.0 - smoothstep(0.0, 1.0, rNorm);
        float ang = atan(vDisc.y, vDisc.x);
        float turb = 0.5 + 0.5 * sin(ang * 7.0 - uTime * 19.0 + rNorm * 8.0) * cos(ang * 11.0 + uTime * 13.0);
        float flameRing = exp(-pow((rNorm - 0.54) / 0.20, 2.0)) * (0.72 + 0.28 * turb);
        /* Warm golden-amber turbine heart at idle (2 m/s), shifting to incandescent cyan-rimmed plasma at cruise/boost */
        vec3 outerIdle = vec3(1.0, 0.44, 0.08);
        vec3 outerDrive = mix(vec3(0.18, 0.62, 1.0), vec3(0.28, 0.52, 1.0), boostMix * 0.5);
        vec3 outerCol = mix(outerIdle, outerDrive, thrust * 0.82);
        vec3 coreCol = mix(vec3(1.0, 0.86, 0.50), vec3(0.84, 0.96, 1.0), thrust * 0.72);
        vec3 color = mix(outerCol, coreCol, clamp(g * g * 1.1 + flameRing * 0.40, 0.0, 1.0));
        float flicker = 0.94 + 0.06 * sin(uTime * 29.0 + vDisc.x * 4.0) + 0.04 * (turb - 0.5);
        float alpha = clamp((0.50 + drive * 0.36) * (0.28 + 0.72 * g) * (1.0 - smoothstep(0.84, 1.0, rNorm)), 0.0, 0.88);
        /* Keep dish radiance crisp and bounded below wide screen-space bloom blowout */
        float radiance = (1.35 + drive * 0.72 + boostMix * 0.28) * (0.86 + 0.24 * flameRing) * flicker;
        gl_FragColor = clamp(vec4(color * radiance * alpha, alpha), 0.0, 2.2);
        if (alpha < 0.002) discard;
      }`,
  });
  webgpuPort('ship-halo')?.(mat);
  return mat;
}

/* ------------------------------------------------------------------ *
 *  CONTAINMENT FIELD
 *
 *  The previous version was a faint hex grid plus a scan line at alpha
 *  0.28, and it read as a sheet of graph paper taped over the doorway.
 *  Four things are wrong with that and all four are fixed here:
 *
 *  1  NO VIEW DEPENDENCE.  A real field is a volume you look THROUGH, so it
 *     brightens at grazing incidence — the same reason a soap film shows its
 *     colours at the edges.  Without it the field looks equally thin from
 *     every angle, which is what makes it read as a decal.  vN/vV give a
 *     Fresnel-ish term here.
 *  2  ONE FREQUENCY.  A single hex lattice at one scale is a texture.  Two
 *     lattices at 3.2x with the fine one modulated by the coarse one reads
 *     as structure inside a volume.
 *  3  NO EVENT.  A static pattern is dead.  There is a travelling pulse up
 *     the rake, a slow lattice drift, and a per-cell flicker, so the field
 *     is never twice the same.
 *  4  NO BOUNDARY.  It bled to nothing at the frame.  A real field is
 *     BRIGHTEST where it meets its emitters, so the rim is a hard bright
 *     band that ties it to the rail geometry around the aperture.
 *
 *  Everything stays additive and clamped: an unbounded additive surface
 *  that the walk camera can straddle is exactly how the plume blacked out
 *  whole frames, and the clamp on vUv is the same guard for the same reason.
 * ------------------------------------------------------------------ */
export function barrierMaterial() {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uOpen: { value: 0 } },
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    vertexShader: `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vV;
      void main(){
        vUv = uv;
        vN = normalize(mat3(modelMatrix) * normal);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vV = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `
      #include <logdepthbuf_pars_fragment>
      uniform float uTime; uniform float uOpen;
      varying vec2 vUv; varying vec3 vN; varying vec3 vV;

      /* signed distance to the nearest hex cell edge, in cell units */
      float hexEdge(vec2 p){
        p.x *= 1.1547;
        p.y += mod(floor(p.x), 2.0) * 0.5;
        vec2 f = fract(p) - 0.5;
        return 0.5 - max(abs(f.x) * 1.2, abs(f.y));
      }
      float hexId(vec2 p){
        p.x *= 1.1547;
        p.y += mod(floor(p.x), 2.0) * 0.5;
        vec2 i = floor(p);
        return fract(sin(i.x * 12.9898 + i.y * 78.233) * 43758.5453);
      }

      void main(){
        #include <logdepthbuf_fragment>
        /* clamp before use: the walk camera can straddle this plane at the
           ramp threshold, and a near-plane-crossing triangle interpolates
           varyings to +/-Inf, which bloom would smear over the whole frame.
           See the note on plumeMaterial() in ship/exterior.js. */
        vec2 uv = clamp(vUv, 0.0, 1.0);
        float t = mod(uTime, 64.0);

        /* two lattices, the fine one gated by the coarse one */
        vec2 pc = uv * vec2(5.0, 6.0) + vec2(0.0, t * 0.03);
        vec2 pf = uv * vec2(16.0, 19.0) - vec2(0.0, t * 0.11);
        float ec = smoothstep(0.10, 0.0, hexEdge(pc));
        float ef = smoothstep(0.06, 0.0, hexEdge(pf));
        float cellC = hexId(pc);
        float cellF = hexId(pf);
        /* per-cell flicker: a few cells are always brighter than the rest */
        float flick = 0.55 + 0.45 * sin(t * (1.7 + cellF * 3.1) + cellF * 31.0);
        float lattice = ec * 0.85 + ef * (0.30 + 0.45 * step(0.72, cellC)) * flick;

        /* a pulse travelling up the rake, plus the slow interference wash
           that keeps the interior of each cell from being flat */
        float pulse = exp(-pow((fract(uv.y - t * 0.22) - 0.5) / 0.10, 2.0));
        float wash = 0.5 + 0.5 * sin(uv.y * 22.0 + uv.x * 7.0 - t * 2.1);

        /* The boundary.  Now that the field stands IN the doorway its edges
           land on the jamb coils, the sill and the lintel, so a bright rim is
           reading as the hardware energising rather than as a bar hanging in
           the walkway — which is what it was when the sheet lay across the
           ramp at 45 degrees.  Kept modest all the same, and the vertical
           edges get more of it than the horizontal ones, so the eye is led
           down the jambs instead of across the path. */
        float bx = min(uv.x, 1.0 - uv.x);
        float by = min(uv.y, 1.0 - uv.y);
        float rim = smoothstep(0.085, 0.0, bx) * 0.85 + smoothstep(0.05, 0.0, by) * 0.4;
        float inner = smoothstep(0.0, 0.10, bx) * smoothstep(0.0, 0.06, by);

        /* Fresnel: a volume seen edge-on is thicker, so it brightens.
           Squared by multiplication — pow() on a possibly-negative base is
           undefined in GLSL and returns NaN, which is how the nebula grew
           pale shards (see environment.ts). */
        float f = 1.0 - clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0);
        float fres = 0.28 + 0.72 * (f * f);

        float a = (lattice * 0.20 + pulse * 0.30 + wash * 0.035 + 0.022) * inner * fres
                + rim * 0.20;
        a *= uOpen;

        /* hot cyan core toward the rim, deeper blue through the body, so the
           field has a temperature gradient rather than one flat hue */
        vec3 col = mix(vec3(0.20, 0.55, 1.0), vec3(0.62, 0.92, 1.0), clamp(rim + pulse * 0.7, 0.0, 1.0));
        gl_FragColor = clamp(vec4(col * a * 2.6, a * 0.9), 0.0, 32.0);
      }`,
  });
  webgpuPort('ship-barrier')?.(mat);
  return mat;
}
