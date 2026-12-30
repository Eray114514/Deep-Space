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

    // The room of tools/blender/tianque/hangar/deckplan.py, floor at 0: six
    // great luminaires in the roof over the pad, two rows of three.
    float reach = max(0.1, 49.8 - p.y) / max(0.05, r.y);
    vec2 roof = p.xz + reach * r.xz;
    float bank = clamp(round((roof.y + 94.0) / 26.0), -1.0, 1.0);
    float along = roof.y + 94.0 - bank * 26.0;
    vec2 off = max(vec2(0.0, 0.0), vec2(abs(abs(roof.x) - 16.3) - 5.2, abs(along) - 8.5));
    float width = 0.35 + cone * reach;
    float panel = 1.0 / (1.0 + dot(off, off) / (width * width));
    // the bars that cross each of them, while the paint is glossy enough
    float bar = mix(smoothstep(0.02, 0.05, abs(abs(fract(along / 8.5) - 0.5) - 0.25)), 0.9, smoothstep(0.3, 1.6, width));
    float light = panel * panel * bar * smoothstep(0.06, 0.34, r.y) / (1.0 + width * width * 0.011);

    // The leaning walls: pale fields lit from the ledge upwards between dark
    // ribs, and under them the warm gallery.
    float lean = max(0.08, abs(r.x) + 0.352 * r.y);
    float wall = (64.8 - 0.352 * p.y - sign(r.x) * p.x) / lean;
    vec2 side = p.yz + wall * r.yz;
    float blur = 0.4 + cone * wall;
    float rib = abs(fract((side.y + 29.0) / 26.0 + 0.5) - 0.5) * 26.0;
    float field = smoothstep(2.2 - 0.5 * blur, 2.8 + blur, rib) * smoothstep(13.6 - blur, 14.8 + blur, side.x)
      * (1.0 - 0.7 * exp(-(side.x - 31.0) * (side.x - 31.0) / (2.0 + blur * blur)));
    float visible = smoothstep(0.05, 0.30, abs(r.x)) * (1.0 - smoothstep(80.0, 90.0, abs(side.y + 94.0)));
    float wash = 0.13 + 0.80 * exp(-max(0.0, side.x - 14.4) * 0.085);
    float strip = (side.x - 11.6) / (1.5 + blur);
    vec3 gantry = visible * (vec3(0.90, 0.95, 1.0) * field * wash
      + vec3(1.05, 0.62, 0.29) / (1.0 + strip * strip * strip * strip));

    // Contact darkening in the deck reflection releases as the pad rises.
    float floorT = max(0.05, p.y) / max(0.035, -r.y);
    vec2 floorHit = p.xz + r.xz * floorT;
    vec2 q = (floorHit - vec2(0.0, uBerthPad.x)) / vec2(10.2, 18.0);
    float shade = exp(-dot(q,q) - uBerthPad.y * 0.13);
    // The pale pad stands in the light, the apron round it is dark.
    vec2 rim = max(vec2(0.0, 0.0), abs(floorHit - vec2(0.0, -94.0)) - vec2(26.0, 42.0));
    float lit = 1.0 / (1.0 + dot(rim, rim) / (9.0 + 30.0 * cone * floorT));
    vec3 deck = mix(vec3(0.115, 0.122, 0.130), vec3(0.37, 0.38, 0.385), lit) * (1.0 - shade * 0.80);
    vec3 room = mix(deck, vec3(0.045, 0.050, 0.058), smoothstep(-0.15, 0.06, r.y));
    // Low oblique rays under the hull catch the illuminated pad beyond the
    // contact shadow. Let the far edge roll off as the ship climbs.
    float horizon = (r.y + 0.052 + 0.023 * p.y) / (0.046 + cone * 0.76);
    vec3 apron = vec3(0.22, 0.23, 0.24) / ((1.0 + horizon * horizon) * (1.0 + 5.0 * cone));
    float door = uBerthPad.z * smoothstep(0.74, 0.99, r.z);
    return room + apron + gantry + vec3(1.0, 0.975, 0.94) * (light * 6.2) + vec3(0.81, 0.923, 1.0) * (door * 0.17);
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
      vec3 bounce = mix(vec3(0.225, 0.232, 0.236), vec3(0.42, 0.42, 0.415), 0.5 + 0.5 * up);
      // The belly faces a deck that stands in the ship's own shadow.
      vec2 beneath = (p.xz - vec2(0.0, uBerthPad.x)) / vec2(10.2, 18.0);
      float lee = smoothstep(0.10, 0.80, -up) * exp(-dot(beneath, beneath) - uBerthPad.y * 0.13);
      // The lit apron on either side rakes in low under the hull. It models
      // the pods and the keel, and fades towards the middle of the belly.
      vec2 off = (vec2(10.2, 10.2) + vec2(-p.x, p.x)) * 0.11;
      vec2 near = vec2(1.0, 1.0) / (vec2(1.0, 1.0) + off * off);
      vec2 rake = max(vec2(0.0, 0.0), vec2(facet.x, -facet.x) * 0.94 - vec2(facet.y, facet.y) * 0.34);
      vec3 side = vec3(0.44, 0.455, 0.46) * (dot(near, rake) * (1.0 - smoothstep(-0.30, 0.10, facet.y)));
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
