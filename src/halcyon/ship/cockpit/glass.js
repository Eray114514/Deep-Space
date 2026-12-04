import * as THREE from 'three';
import { shipAmbient } from '../surfaces.js';
import { webgpuPort } from '../../../webgpu/registry.js';

/* Canopy glazing seen from inside the ship.
 *
 * Clean glass is almost invisible. What makes it read as glass on film is
 * (1) faint, physically weighted reflections of the lit flight deck and the
 * live attitude display, with the second-ply ghost of a laminated pane, and
 * (2) light catching the surface only where light really reaches the eye:
 * fine polishing scratches and dust specks that flare in a halo around the
 * sun when the pilot looks towards it, and stay invisible everywhere else.
 *
 * Output is premultiplied: rgb = light the pane sends to the eye, alpha = the
 * fraction of the outside view it takes away (its reflectance).
 */
export function makeCanopyGlass(probes) {
  const material = new THREE.ShaderMaterial({
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
    side: THREE.BackSide,
    uniforms: {
      uEye: { value: new THREE.Vector3() },
      uSun: { value: new THREE.Vector3(0.4, 0.7, 0.5) },
      uSunCol: { value: new THREE.Color(0) },
      uCockpitProbe: { value: probes?.cockpitPanorama ?? null },
      uCabinProbe: { value: probes?.cabinPanorama ?? null },
      uScreen: { value: null },
      uCorner: { value: new THREE.Vector3() },
      uAcross: { value: new THREE.Vector3() },
      uDown: { value: new THREE.Vector3() },
      uCabinLight: { value: 1 },
      uRoomGain: { value: 0.5 },
      uSparkle: { value: 1 },
    },
    vertexShader: /* glsl */`
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vPosition;
      varying vec3 vNormal;
      void main() {
        vPosition = position;
        vNormal = normal;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */`
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uEye, uSun, uSunCol, uCorner, uAcross, uDown;
      uniform float uCabinLight, uRoomGain, uSparkle;
      uniform sampler2D uCockpitProbe, uCabinProbe, uScreen;
      varying vec3 vPosition;
      varying vec3 vNormal;

      float glassHash(vec2 p) {
        p = fract(p * vec2(443.897, 441.423));
        p += dot(p, p.yx + 19.19);
        return fract((p.x + p.y) * p.x);
      }

      vec3 screenAlong(vec3 origin, vec3 rayDir) {
        vec3 n = cross(uAcross, uDown);
        float incidence = dot(rayDir, n);
        if (abs(incidence) <= 0.0001) return vec3(0.0);
        float d = dot(uCorner - origin, n) / incidence;
        if (d <= 0.0 || d >= 9.0) return vec3(0.0);
        vec3 off = origin + rayDir * d - uCorner;
        vec2 suv = vec2(dot(off, uAcross) / max(dot(uAcross, uAcross), 1e-6),
                        dot(off, uDown) / max(dot(uDown, uDown), 1e-6));
        if (any(lessThan(suv, vec2(0.0))) || any(greaterThan(suv, vec2(1.0)))) return vec3(0.0);
        vec2 soft = smoothstep(0.0, 0.02, suv) * smoothstep(1.0, 0.98, suv);
        return texture2D(uScreen, suv).rgb * (soft.x * soft.y);
      }

      // One layer of straight hairline scratches, at most one per cell. Light
      // scattered by a scratch stays on a cone around its axis, so near the
      // sun only the stretch lying across the line to the sun reaches the
      // eye: each scratch lights a short arc, and together they draw the
      // concentric halo seen on real canopies.
      float scratchLayer(vec2 p, float cell, float density, vec2 toSun, float px) {
        vec2 id = floor(p / cell);
        if (glassHash(id) > density) return 0.0;
        vec2 local = p - (id + 0.5) * cell;
        float a = glassHash(id + 17.3) * 3.14159;
        vec2 dir = vec2(cos(a), sin(a));
        vec2 q = local - (vec2(glassHash(id + 3.1), glassHash(id + 7.7)) - 0.5) * cell * 0.2;
        float halfLen = cell * (0.22 + 0.24 * glassHash(id + 11.9));
        float along = dot(q, dir);
        float across = abs(dot(q, vec2(-dir.y, dir.x)));
        const float width = 0.00005;
        float line = (1.0 - smoothstep(0.0, width + px, across)) * min(1.0, 2.0 * width / px);
        line *= 1.0 - smoothstep(halfLen * 0.7, halfLen, abs(along));
        float facing = 1.0 - smoothstep(0.0, 0.16, abs(dot(dir, toSun)));
        return line * facing * (0.3 + 0.7 * glassHash(id + 5.3));
      }

      float dustLayer(vec2 p, float cell, float density, float px) {
        vec2 id = floor(p / cell);
        if (glassHash(id + 41.0) > density) return 0.0;
        vec2 c = (id + 0.25 + 0.5 * vec2(glassHash(id + 2.0), glassHash(id + 9.0))) * cell;
        float r = cell * (0.012 + 0.03 * glassHash(id + 4.0));
        return (1.0 - smoothstep(r, r + px, length(p - c))) * min(1.0, 3.0 * r / px);
      }

      void main() {
        #include <logdepthbuf_fragment>
        vec3 view = normalize(uEye - vPosition);
        vec3 normal = faceforward(normalize(vNormal), -view, normalize(vNormal));
        float NdotV = saturate(dot(normal, view));
        vec3 ray = reflect(-view, normal);
        bool cockpit = vPosition.z < -5.0;

        // Two anti-reflection-coated air/glass faces of a laminated pane
        // (F0 ~1.2% each): faint head-on, strong only at grazing angles.
        float f = 0.012 + 0.988 * pow(1.0 - NdotV, 5.0);
        float reflectance = 2.0 * f / (1.0 + f);

        // Box-projected flight deck / cabin from the panorama baked with the
        // zone's own lamps (tools/blender/halcyon/probe.py).
        vec3 eye = cockpit ? vec3(0.0, 2.54, -7.42) : vec3(0.5, 1.52, 0.25);
        vec3 lo = cockpit ? vec3(-3.2, 1.04, -11.7) : vec3(-4.2, 0.0, -3.4);
        vec3 hi = cockpit ? vec3(3.2, 3.95, -4.8) : vec3(4.2, 3.1, 5.45);
        vec3 wall = mix(lo, hi, step(vec3(0.0), ray));
        vec3 distToWall = (wall - clamp(vPosition, lo + 0.001, hi - 0.001)) /
          (mix(vec3(-1.0), vec3(1.0), step(vec3(0.0), ray)) * max(abs(ray), vec3(0.0001)));
        float depth = min(distToWall.x, min(distToWall.y, distToWall.z));
        vec2 uv = equirectUv(normalize(vPosition + ray * depth - eye));
        vec3 room = cockpit ? texture2D(uCockpitProbe, uv).rgb : texture2D(uCabinProbe, uv).rgb;
        // The panorama is soft; its dim liner smears into a grey veil once box
        // projected over a big raked pane. A contrast curve keeps what the eye
        // actually notices in a canopy at night: lamps, screens, lit trim.
        // The flight deck's lit headliner is broad and bright; a knee drops it so only
        // lamps and screens survive the coarse box projection.
        room = pow(max(min(room, vec3(3.0)) - (cockpit ? 2.6 : 0.0), vec3(0.0)), vec3(1.6)) * (uRoomGain * uCabinLight);

        vec3 reflected = room * reflectance;
        if (cockpit) {
          // Live attitude display: the inner-face image plus the fainter ghost
          // from the outer ply, offset by the pane thickness.
          vec3 shift = -normal * 0.028 + (view - normal * NdotV) * 0.012;
          reflected += screenAlong(vPosition, ray) * f * 1.6
                     + screenAlong(vPosition + shift, ray) * f * 0.9;
        }

        // Sunlight caught by the glass. Scattering from scratches and dust is
        // sharply forward-peaked, so it exists only around the sun's direction.
        vec3 sunDir = normalize(uSun);
        float toward = saturate(dot(-view, sunDir));
        float lobe = 0.3 * pow(toward, 50.0) + pow(toward, 400.0);
        if (lobe * uSparkle > 0.002) {
          vec3 t = normalize(cross(normal, abs(normal.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
          vec3 b = cross(normal, t);
          vec2 p = vec2(dot(vPosition, t), dot(vPosition, b));
          vec3 offset = sunDir + view;
          vec2 toSun = vec2(dot(offset, t), dot(offset, b));
          toSun = length(toSun) > 1e-4 ? normalize(toSun) : vec2(1.0, 0.0);
          float px = max(length(fwidth(p)), 1e-5);
          float scratches = scratchLayer(p, 0.09, 0.5, toSun, px)
                          + scratchLayer(p + 0.37, 0.16, 0.45, toSun, px)
                          + scratchLayer(vec2(p.y, -p.x) * 1.3 + 1.9, 0.12, 0.4, toSun, px) * 0.8;
          float dust = dustLayer(p, 0.035, 0.05, px) + dustLayer(p + 0.11, 0.015, 0.025, px) * 0.6;
          reflected += uSunCol * (lobe * uSparkle) * (scratches * 1.4 + dust * 0.6 + 0.004);
        }

        gl_FragColor = vec4(reflected, reflectance);
      }`,
  });
  webgpuPort('ship-glass')?.(material);
  return material;
}

export function reflectDisplay(material, display) {
  const geometry = display.geometry;
  const uv = geometry.getAttribute('uv');
  const positions = geometry.getAttribute('position');
  const corners = [];
  for (const [u,v] of [[0,0],[1,0],[0,1]]) {
    let i = 0;
    while (i < uv.count && (Math.abs(uv.getX(i)-u) > .01 || Math.abs(uv.getY(i)-v) > .01)) i++;
    if (i === uv.count) return;
    corners.push(new THREE.Vector3().fromBufferAttribute(positions,i));
  }
  material.userData.display = { mesh: display, corners };
  material.uniforms.uScreen.value = display.material.map;
}

const inverse = new THREE.Matrix4();
const displayToGlass = new THREE.Matrix4();
const lightDirection = new THREE.Vector3();

export function bindGlass(mesh, material) {
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.onBeforeRender = (_renderer, scene, camera) => {
    const u = material.uniforms;
    inverse.copy(mesh.matrixWorld).invert();
    u.uEye.value.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(inverse);
    const display = material.userData.display;
    if (display) {
      displayToGlass.multiplyMatrices(inverse, display.mesh.matrixWorld);
      u.uCorner.value.copy(display.corners[0]).applyMatrix4(displayToGlass);
      u.uAcross.value.copy(display.corners[1]).applyMatrix4(displayToGlass).sub(u.uCorner.value);
      u.uDown.value.copy(display.corners[2]).applyMatrix4(displayToGlass).sub(u.uCorner.value);
    }
    const sunColor = shipAmbient.uShipSunColor.value;
    if (sunColor.r + sunColor.g + sunColor.b > 1e-4) {
      u.uSun.value.copy(shipAmbient.uShipSunDirWorld.value).transformDirection(inverse);
      u.uSunCol.value.copy(sunColor);
      return;
    }
    if (!mesh.userData.shipSun) scene.traverse(object => {
      if (object.isDirectionalLight && object.userData.shipSun) mesh.userData.shipSun = object;
    });
    const sun = mesh.userData.shipSun;
    if (sun) {
      lightDirection.copy(sun.position).sub(sun.target.position);
      u.uSun.value.copy(lightDirection).transformDirection(inverse);
      u.uSunCol.value.copy(sun.color).multiplyScalar(sun.intensity);
    } else {
      u.uSunCol.value.setRGB(0, 0, 0);
    }
  };
}
