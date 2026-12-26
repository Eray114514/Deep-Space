import { weatherFilm } from '../../../weather/precipitation.js';
import * as THREE from 'three';
import { shipAmbient } from '../surfaces.js';
import { webgpuPort } from '../../../webgpu/registry.js';

/* Canopy glazing seen from inside the ship.
 *
 * The laminated edge follows the actual gasket. The broad, out-of-focus
 * reflection of the cabin is separate from the live instrument image.
 * Fine polishing marks scatter light only close to the sun.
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
      uGlassWet: weatherFilm.uGlassWet, uRainBody: weatherFilm.uRainBody,
      uEye: { value: new THREE.Vector3() },
      uSun: { value: new THREE.Vector3(0.4, 0.7, 0.5) },
      uSunCol: { value: new THREE.Color(0) },
      uSky: shipAmbient.uShipWinSky,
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
