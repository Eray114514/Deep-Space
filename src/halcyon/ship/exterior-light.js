// A ship in a sealed bay sees the deck and gantries, even when its outdoor
// PMREM is a sunlit planet. Resolve the large light sources analytically in
// berth metres. No cube captures, texture swaps or draw calls at the gate.
import * as THREE from 'three';

export const berthUniforms = {
  uBerthLight: { value: new THREE.Vector3() }, // cover, indirect, reflections
  uBerthUp: { value: new THREE.Vector3() },
  uBerthOut: { value: new THREE.Vector3() },
  uBerthOrigin: { value: new THREE.Vector3() }, // floating origin above the deck
  uBerthPad: { value: new THREE.Vector3() }, // longitudinal station, lift, aperture
};

export const berthGLSL = Object.keys(berthUniforms).map(name => 'uniform vec3 ' + name + ';').join('\n');

// One lighting model for both renderers. Only the local declarations and
// constructors differ. Use inverse-square soft edges to integrate the source
// over a wider cone on satin paint than on the rolled metal lips.
function shaderBody(glsl, wgsl) {
  return wgsl ? glsl.replace(/\b(float|vec[23]) (\w+) =/g, 'let $2 =')
    .replace(/\b(vec[23])\(/g, '$1f(').replace(/\bu(Berth|Ship)/g, 'U.u$1') : glsl;
}

export function berthFunctions(wgsl) {
  const local = wgsl ? 'fn berthLocal(v: vec3f) -> vec3f' : 'vec3 berthLocal(vec3 v)';
  const probe = wgsl ? 'fn berthRadiance(p: vec3f, worldRay: vec3f, rough: f32) -> vec3f'
    : 'vec3 berthRadiance(vec3 p, vec3 worldRay, float rough)';
  return local + shaderBody(` {
    return vec3(dot(v, cross(uBerthUp, uBerthOut)), dot(v, uBerthUp), dot(v, uBerthOut));
  }
  `, wgsl) + probe + shaderBody(` {
    vec3 r = berthLocal(worldRay);
    float cone = 0.006 + rough * rough * 0.68;

    // Roof lights use the same positions and spacing as the A01 floor
    // reflections in station/finish.js. Rays beyond the room miss the rows.
    float reach = max(0.1, 52.184 - p.y) / max(0.06, r.y);
    vec2 roof = p.xz + reach * r.xz;
    float lane = min(abs(abs(roof.x) - 15.9), abs(abs(roof.x) - 39.9));
    float row = clamp(round((-roof.y - 22.9) / 24.16), 0.0, 6.0);
    float endGap = max(0.0, abs(roof.y + 22.9 + row * 24.16) - 8.9);
    float width = 1.22 + cone * reach;
    float panel = 1.0 / (1.0 + (lane * lane + endGap * endGap) / (width * width));
    float light = panel * panel * smoothstep(0.1, 0.44, r.y) / (width * (1.0 + width * 0.043));

    // A band of cool glazing and a narrower line of warm work lights on
    // the side galleries. Keep their parallax across the forty metre hull.
    float wall = (47.5 - sign(r.x) * p.x) / max(0.07, abs(r.x));
    vec2 side = p.yz + wall * r.yz;
    float blur = 0.58 + cone * wall;
    float bay = abs(fract((side.y + 6.0) / 16.0) - 0.5);
    float windows = 0.34 + 0.66 * smoothstep(0.025, 0.14, bay + min(0.1, blur * 0.014));
    float visible = smoothstep(0.09, 0.35, abs(r.x)) * (1.0 - smoothstep(80.0, 96.0, abs(side.y + 92.0)));
    float strip = (side.x - 9.2) / blur;
    float gallery = (side.x - 14.6) / (blur * 1.7 + 0.35);
    float band = 1.0 / (1.0 + gallery * gallery);
    // A sharp mirror resolves the mullions. Without them a flat pane that
    // happens to face the gallery fills with one blank grey.
    float soft = smoothstep(0.9, 2.6, blur);
    float mullion = smoothstep(0.05, 0.12, abs(fract(side.y / 2.3) - 0.5));
    float glazing = band * band * mix(0.05 + 0.15 * mullion, 1.35, soft);
    vec3 gantry = visible * (vec3(4.1, 2.12, 0.88) / (blur * (1.0 + strip * strip))
      + vec3(1.79, 2.57, 3.32) * windows * glazing / (1.0 + blur * 0.42));

    // Contact darkening in the deck reflection releases as the pad rises.
    float floorT = max(0.05, p.y) / max(0.035, -r.y);
    vec2 floorHit = p.xz + r.xz * floorT;
    vec2 q = (floorHit - vec2(0.0, uBerthPad.x)) / vec2(10.2, 18.0);
    float shade = exp(-dot(q,q) - uBerthPad.y * 0.13);
    float edge = (abs(floorHit.x) - 18.6) / (1.9 + cone * floorT);
    vec3 deck = vec3(0.25, 0.304, 0.32) * (1.0 - shade * 0.84)
      + vec3(0.27, 0.211, 0.12) / (1.0 + edge * edge);
    vec3 room = mix(deck, vec3(0.032, 0.043, 0.062), smoothstep(-0.15, 0.06, r.y));
    // Low oblique rays under the hull catch the illuminated apron beyond
    // the contact shadow. Let the far edge roll off as the ship climbs.
    float horizon = (r.y + 0.052 + 0.023 * p.y) / (0.046 + cone * 0.76);
    vec3 apron = vec3(0.255, 0.335, 0.375) / ((1.0 + horizon * horizon) * (1.0 + 5.0 * cone));
    float door = uBerthPad.z * smoothstep(0.74, 0.99, r.z);
    return room + apron + gantry + vec3(0.81, 0.923, 1.0) * (light * 12.5 + door * 0.17);
  }`, wgsl);
}

export function exteriorFinish(wgsl, coat) {
  const world = wgsl ? 'i.world' : 'cameraPosition - vViewPosition * mat3(viewMatrix)';
  const view = wgsl ? 'frame.viewMatrix' : 'viewMatrix';
  const rough = wgsl ? 'clearcoatRoughness' : 'material.clearcoatRoughness';
  return shaderBody(`
  {
    // Occlusion belongs on the indirect lobes too. Without it even a seam
    // deep in the gear bay reflects the entire sky at a grazing angle.
    // The shadow map cannot resolve a door gap or a louvre. Where the bake
    // says a pocket is closed the sun does not reach either.
    float pocket = 1.0 - smoothstep(0.66, 0.94, vShipPaint.b);
    float visibleSky = (1.0 - 0.77 * vShipPaint.b) * (0.28 + 0.72 * pocket);
    reflectedLight.directDiffuse *= pocket;
    reflectedLight.directSpecular *= pocket;
    ${coat ? 'clearcoatSpecularDirect *= pocket;' : ''}
    // The probe averages a planet over the lower hemisphere. In low orbit
    // resolve its finite disc on metal, including the sunward limb. The
    // intersection is in units of distance from the ship to the centre.
    float orbital = smoothstep(0.13, 0.36, uShipPlanetCos)
      * (1.0 - smoothstep(0.86, 0.99, uShipPlanetCos));
    if (orbital > 0.0 && uBerthLight.x < 1.0) {
      vec3 ray = inverseTransformDirection(reflect(-geometryViewDir, normal), ${view});
      float c = dot(ray, uShipPlanetDirWorld);
      float tangent = uShipPlanetCos;
      float radius = sqrt(max(1.0 - tangent * tangent, 0.0001));
      float chord = sqrt(max(0.0, c * c - tangent * tangent));
      vec3 surface = (ray * (c - chord) - uShipPlanetDirWorld) / radius;
      float day = smoothstep(-0.15, 0.92, dot(surface, uShipSunDirWorld));
      float spread = 0.016 + 0.65 * material.roughness * material.roughness;
      float disc = smoothstep(tangent - spread, tangent + spread, c);
      float rim = 1.0 - smoothstep(0.02, 0.27 + spread, chord / radius);
      float luma = dot(uShipPlanetColor, vec3(0.2126, 0.7152, 0.0722));
      vec3 cloud = mix(uShipPlanetColor, vec3(luma), 0.57);
      vec3 planet = cloud * disc * (0.32 + day * 3.9 + rim * (1.5 + day * 2.5));
      vec3 mirror = planet * EnvironmentBRDF(normal, geometryViewDir,
        material.specularColorBlended, material.specularF90, material.roughness);
      reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, mirror, orbital * 0.78);
      reflectedLight.indirectDiffuse *= 1.0 - orbital * 0.22;
      ${coat ? `clearcoatSpecularIndirect *= 1.0 + orbital * (disc * (day + rim) - 0.43);` : ''}
    }
    if (uBerthLight.x > 0.0) {
      vec3 p = uBerthOrigin + berthLocal(${world});
      vec3 r = inverseTransformDirection(reflect(-geometryViewDir, normal), ${view});
      vec3 facet = berthLocal(inverseTransformDirection(normal, ${view}));
      float up = facet.y;
      vec3 bounce = mix(vec3(0.168, 0.20, 0.216), vec3(0.24, 0.273, 0.31), 0.5 + 0.5 * up);
      // The belly faces a deck that stands in the ship's own shadow.
      vec2 beneath = (p.xz - vec2(0.0, uBerthPad.x)) / vec2(10.2, 18.0);
      float lee = smoothstep(0.10, 0.80, -up) * exp(-dot(beneath, beneath) - uBerthPad.y * 0.13);
      // The lit apron on either side rakes in low under the hull. It models
      // the pods and the keel, and fades towards the middle of the belly.
      vec2 off = (vec2(10.2, 10.2) + vec2(-p.x, p.x)) * 0.11;
      vec2 near = vec2(1.0, 1.0) / (vec2(1.0, 1.0) + off * off);
      vec2 rake = max(vec2(0.0, 0.0), vec2(facet.x, -facet.x) * 0.94 - vec2(facet.y, facet.y) * 0.34);
      vec3 side = vec3(0.36, 0.46, 0.51) * (dot(near, rake) * (1.0 - smoothstep(-0.30, 0.10, facet.y)));
      reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse,
        material.diffuseContribution * (bounce * (1.0 - 0.48 * lee) + side) * uBerthLight.y, uBerthLight.x);
      vec3 spec = berthRadiance(p, r, material.roughness) * EnvironmentBRDF(normal, geometryViewDir,
        material.specularColorBlended, material.specularF90, material.roughness);
      reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, spec * uBerthLight.z, uBerthLight.x);
      // The key light stands in for rows of wide lamps. As a point source it
      // burns a white patch into every plate that faces it.
      reflectedLight.directSpecular *= 1.0 - 0.52 * uBerthLight.x;
      ${coat ? `
      clearcoatSpecularDirect *= 1.0 - 0.62 * uBerthLight.x;
      vec3 cr = inverseTransformDirection(reflect(-geometryViewDir, geometryClearcoatNormal), ${view});
      vec3 varnish = berthRadiance(p, cr, ${rough}) * EnvironmentBRDF(geometryClearcoatNormal,
        geometryViewDir, vec3(0.04), 1.0, ${rough});
      clearcoatSpecularIndirect = mix(clearcoatSpecularIndirect, varnish * uBerthLight.z, uBerthLight.x);` : ''}
    }
    reflectedLight.indirectDiffuse *= (1.0 - vShipPaint.b * 0.40) * (0.28 + 0.72 * pocket);
    reflectedLight.indirectSpecular *= visibleSky;
    ${coat ? 'clearcoatSpecularIndirect *= visibleSky;' : ''}
  }`, wgsl);
}
