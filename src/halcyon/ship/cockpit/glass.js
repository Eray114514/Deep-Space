import * as THREE from 'three';

// The inner ply reflects the actual flight deck and the live central display.
// Ship-local coordinates keep the reflection on the glass as the hull banks.
export function makeCanopyGlass(probes) {
  return new THREE.ShaderMaterial({
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
    side: THREE.BackSide,
    uniforms: {
      uEye: { value: new THREE.Vector3() },
      uSun: { value: new THREE.Vector3() },
      uSunCol: { value: new THREE.Color(0) },
      uCockpitProbe: { value: probes?.cockpitPanorama ?? null },
      uCabinProbe: { value: probes?.cabinPanorama ?? null },
      uScreen: { value: null },
      uCorner: { value: new THREE.Vector3() },
      uAcross: { value: new THREE.Vector3() },
      uDown: { value: new THREE.Vector3() },
      uCabinLight: { value: 1 },
    },
    vertexShader: `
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
    fragmentShader: `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uEye, uSun, uSunCol, uCorner, uAcross, uDown;
      uniform float uCabinLight;
      uniform sampler2D uCockpitProbe, uCabinProbe, uScreen;
      varying vec3 vPosition;
      varying vec3 vNormal;
      void main() {
        #include <logdepthbuf_fragment>
        vec3 view = normalize(uEye - vPosition);
        vec3 normal = faceforward(normalize(vNormal), -view, normalize(vNormal));
        vec3 ray = reflect(-view, normal);
        // Box-project the interior panorama from the glass to the liner.
        // At the windscreen the sample origin is several metres ahead of the eye.
        vec3 eye = vPosition.z < -5.0 ? vec3(0,2.54,-7.42) : vec3(.5,1.52,.25);
        vec3 lo = vPosition.z < -5.0 ? vec3(-3.2,1.04,-11.7) : vec3(-4.2,0,-3.4);
        vec3 hi = vPosition.z < -5.0 ? vec3(3.2,4.8,-4.8) : vec3(4.2,3.1,5.45);
        vec3 wall = mix(lo,hi,step(vec3(0),ray));
        vec3 distanceToWall = (wall - clamp(vPosition,lo+.001,hi-.001)) /
          (mix(vec3(-1),vec3(1),step(vec3(0),ray)) * max(abs(ray),vec3(.0001)));
        float depth = min(distanceToWall.x,min(distanceToWall.y,distanceToWall.z));
        vec2 uv = equirectUv(normalize(vPosition + ray * depth - eye));
        bool cockpit = vPosition.z < -5.0;
        vec3 room = cockpit ? texture2D(uCockpitProbe, uv).rgb : texture2D(uCabinProbe, uv).rgb;
        room = min(room, vec3(1.2)) * (0.30 * uCabinLight);
        if (cockpit) {
          // Intersect the moving display plane using its physical width and height.
          vec3 n = cross(uAcross, uDown);
          float incidence = dot(ray, n);
          if (abs(incidence) > 0.0001) {
            float distanceToScreen = dot(uCorner - vPosition, n) / incidence;
            vec3 offset = vPosition + ray * distanceToScreen - uCorner;
            vec2 screenUv = vec2(dot(offset,uAcross)/dot(uAcross,uAcross),
                                 dot(offset,uDown)/dot(uDown,uDown));
            if (distanceToScreen > 0.0 && distanceToScreen < 9.0 &&
                all(greaterThanEqual(screenUv, vec2(0.0))) && all(lessThanEqual(screenUv, vec2(1.0)))) {
              room += 0.85 * texture2D(uScreen, screenUv).rgb;
            }
          }
        }
        float grazing = 1.0 - saturate(dot(normal, view));
        float reflectance = 0.014 + 0.14 * pow(grazing, 5.0);
        float star = smoothstep(0.9993, 0.99991, dot(ray, uSun));
        vec3 reflected = room * reflectance + uSunCol * (star * reflectance * 10.0);
        gl_FragColor = vec4(reflected, reflectance + 0.007);
      }`,
  });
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
    if (!mesh.userData.shipSun) scene.traverse(object => {
      if (object.isDirectionalLight && object.userData.shipSun) mesh.userData.shipSun = object;
    });
    const sun = mesh.userData.shipSun;
    if (sun) {
      lightDirection.copy(sun.position).sub(sun.target.position);
      u.uSun.value.copy(lightDirection).transformDirection(inverse);
      u.uSunCol.value.copy(sun.color).multiplyScalar(sun.intensity);
    }
  };
}
