// How the outer skin sits and ages. Every plate is modelled, with real joints
// (isobath.py, ventral.py), so nothing here draws a panel line. Real plates are
// crowned and never quite coplanar: each one leans by its own small angle, and
// a light strip breaks where they meet. Entry heat and the airflow mark the
// lower hull. One source serves both renderers.

const toWGSL = source => source
  .replace(/\b(float|vec[234]) (\w+) =/g, 'let $2 =')
  .replace(/\b(vec[234])\(/g, '$1f(');

const signature = (wgsl, name, type, args) => wgsl
  ? `fn ${name}(${args.map(([n, t]) => `${n}: ${t === 'float' ? 'f32' : t + 'f'}`).join(', ')}) -> ${type}f `
  : `${type} ${name}(${args.map(([n, t]) => `${t} ${n}`).join(', ')}) `;

export function skinFunctions(wgsl) {
  const port = wgsl ? toWGSL : source => source;
  return (wgsl ? `fn shipTilt(pos: vec3f, n: vec3f, at: vec3f, slope: vec3f) -> vec3f {
    let sx = shipDx(pos); let sy = -dpdyCoarse(pos);
    let hx = dot(slope, shipDx(at)); let hy = dot(slope, -dpdyCoarse(at));` : `vec3 shipTilt(vec3 pos, vec3 n, vec3 at, vec3 slope) {
    vec3 sx = dFdx(pos); vec3 sy = dFdy(pos);
    float hx = dot(slope, dFdx(at)); float hy = dot(slope, dFdy(at));`) + port(`
    vec3 r1 = cross(sy, n);
    vec3 r2 = cross(n, sx);
    float area = dot(sx, r1);
    vec3 tilted = abs(area) * n - sign(area) * (hx * r1 + hy * r2);
    return tilted / max(length(tilted), 1e-12);
  }
  `);
}

const laid = spec => !spec.interior && (spec.entry || spec.lean);

/** Colour stage: runs before the wear. */
export function skinColor(spec, wgsl) {
  if (!laid(spec)) return '';
  const port = wgsl ? toWGSL : source => source;
  return port(`{
      ${spec.lean ? `// Paint R is constant over a fitted panel: hash it into a small lean.
      // Thin skin also draws in between its frames, which bends long glints.
      vec2 lean = fract(vec2(tint * 61.7, tint * 37.3 + 0.41)) - vec2(0.5, 0.5);
      vec2 draw = vec2(shipNoise(vec3((vShipPos.x + vShipPos.y) * 1.1, 7.3, vShipPos.z * 0.72)),
        shipNoise(vec3((vShipPos.x - vShipPos.y) * 0.83, 1.9, vShipPos.z * 0.94))) - vec2(0.5, 0.5);
      vec2 cant = (lean * 0.034 + draw * 0.030) * ${Number(spec.lean).toFixed(3)} * (1.0 - smoothstep(0.10, 0.40, footprint));
      shipSlope = vec3(cant.x, cant.x * 0.8, cant.y);` : ''}
      ${spec.entry ? `// Entry heat bakes the leading skin brown and matt. Behind it the
      // airflow draws ash aft in long soft runs, never across.
      float belly = smoothstep(0.14, 0.60, -normalize(vShipNrm).y);
      float baked = belly * (1.0 - smoothstep(-19.0, -6.5, vShipPos.z)) * (0.62 + 0.38 * broad);
      float run = shipNoise(vec3(vShipPos.x * 2.3, 3.1, vShipPos.z * 0.13));
      float ash = belly * smoothstep(0.38, 0.94, run + 0.34 * (streak - 0.5));
      c *= mix(vec3(1.0, 1.0, 1.0), vec3(0.83, 0.735, 0.675), baked);
      c = mix(c, vec3(0.036, 0.033, 0.030), ash * 0.30);
      shipBreakup += ash * 0.30 + baked * 0.16;` : ''}
    }`);
}

/** Tilt the shading normal before the clearcoat takes its copy. */
export function skinNormal(spec) {
  if (!laid(spec)) return '';
  return `normal = shipTilt(-vViewPosition, normal, vShipPos, shipSlope);
  nonPerturbedNormal = normal;`;
}
