import * as THREE from 'three';
import { shipAmbient } from '../surfaces.js';
import { webgpuPort } from '../../../webgpu/registry.js';

/* A flight-deck display as a physical object rather than a lit picture.
 *
 * The quad the model supplies is the outer face of the cover glass. Behind it,
 * in order: a black printed mask round the edge, an air gap, and the LCD cell.
 * What sells a screen is everything the picture is NOT:
 *
 *   - the pixels sit a few millimetres below the glass, so the image slides
 *     against the mask when the head moves;
 *   - each pixel is three coloured stripes in a black matrix. The mask is
 *     box-filtered analytically, so it resolves into stripes close up and
 *     averages to exactly the plain image at any distance (no moiré);
 *   - the backlight is not even: darker corners, faint clouding, light
 *     leaking in at the frame, and a black that is never quite black and
 *     lifts when the panel is seen from the side;
 *   - the glass reflects the room it is in (the zone's baked panorama, box
 *     projected like the canopy does) by Fresnel, so reflections are faint
 *     head-on and take over at a glancing angle, where fingerprints, wipe
 *     marks and dust show up as well.
 *
 * Output is linear scene radiance; bloom gives the spill onto the bezel.
 */

/**
 * One display. `page` is the canvas texture from displays.js; `size` is the
 * cover glass in metres. `cabinLight` is the canopy glass's own uniform so
 * the room in the reflection dims with the cabin.
 */
export function makeScreenMaterial(page, size, { name = 'screen', probes = null, cabinLight = null, seed = 1 } = {}) {
  const image = page.image;
  const material = new THREE.ShaderMaterial({
    name,
    uniforms: {
      uScreen: { value: page },
      uCockpitProbe: { value: probes?.cockpitPanorama ?? null },
      uHasProbe: { value: probes?.cockpitPanorama ? 1 : 0 },
      uCorner: { value: new THREE.Vector3() },
      uAcross: { value: new THREE.Vector3(1, 0, 0) },
      uDown: { value: new THREE.Vector3(0, -1, 0) },
      uEye: { value: new THREE.Vector3(0, 0, 1) },
      uSun: { value: new THREE.Vector3(0.4, 0.7, 0.5) },
      uSunCol: { value: new THREE.Color(0) },
      uWinSky: shipAmbient.uShipWinSky,
      uSize: { value: new THREE.Vector2(size.x, size.y) },
      uRes: { value: new THREE.Vector2(image?.width || 1024, image?.height || 512) },
      uCabinLight: cabinLight ?? { value: 1 },
      uSeed: { value: seed },
      uPeak: { value: 1.8 },
    },
  });
  /* Ship code finds a display's page here (live redraw, canopy reflection),
     exactly where the standard material it replaces kept it. */
  material.map = page;
  webgpuPort('ship-screen')?.(material);
  return material;
}

const inverse = new THREE.Matrix4();
const toShip = new THREE.Matrix4();

/**
 * Tie a display quad to its material: every frame the shader gets the quad's
 * corners, the eye and the sun in ship space (the space the probe was baked
 * in). `shipSpace` is any node whose frame is the ship's own.
 */
export function bindScreen(mesh, material, shipSpace) {
  const uv = mesh.geometry.getAttribute('uv');
  const positions = mesh.geometry.getAttribute('position');
  const corners = [];
  for (const [u, v] of [[0, 0], [1, 0], [0, 1]]) {
    let i = 0;
    while (i < uv.count && (Math.abs(uv.getX(i) - u) > 0.01 || Math.abs(uv.getY(i) - v) > 0.01)) i++;
    if (i === uv.count) return false;
    corners.push(new THREE.Vector3().fromBufferAttribute(positions, i));
  }
  mesh.onBeforeRender = (_renderer, _scene, camera) => {
    const u = material.uniforms;
    inverse.copy(shipSpace.matrixWorld).invert();
    toShip.multiplyMatrices(inverse, mesh.matrixWorld);
    u.uCorner.value.copy(corners[0]).applyMatrix4(toShip);
    u.uAcross.value.copy(corners[1]).applyMatrix4(toShip).sub(u.uCorner.value);
    u.uDown.value.copy(corners[2]).applyMatrix4(toShip).sub(u.uCorner.value);
    u.uEye.value.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(inverse);
    u.uSun.value.copy(shipAmbient.uShipSunDirWorld.value).transformDirection(inverse);
    u.uSunCol.value.copy(shipAmbient.uShipSunColor.value);
    const image = u.uScreen.value?.image;
    if (image?.width) u.uRes.value.set(image.width, image.height);
  };
  return true;
}
