// How the outer skin is laid: rolled metal plates on the flanks, insulation
// tiles under the ship. Both work in ship metres and return a slope next to
// the colour data, because a flat facet of forty metres reflects one flat
// tone. Real plates are crowned and never quite coplanar, so a light strip
// breaks from one to the next. One source serves both renderers.

const toWGSL = source => source
  .replace(/\b(float|vec[234]) (\w+) =/g, 'let $2 =')
  .replace(/\b(vec[234])\(/g, '$1f(');

const signature = (wgsl, name, type, args) => wgsl
  ? `fn ${name}(${args.map(([n, t]) => `${n}: ${t === 'float' ? 'f32' : t + 'f'}`).join(', ')}) -> ${type}f `
  : `${type} ${name}(${args.map(([n, t]) => `${t} ${n}`).join(', ')}) `;

export function skinFunctions(wgsl) {
  const port = wgsl ? toWGSL : source => source;
  return signature(wgsl, 'shipPlateSlope', 'vec3', [['P', 'vec3'], ['N', 'vec3'], ['footprint', 'float']]) + port(`{
    // The same cells as shipHullPanels, so the tilt changes at its seams.
    vec3 an = abs(N);
    float flatY = step(max(an.x, an.z), an.y);
    float flatX = (1.0 - flatY) * step(an.z, an.x);
    vec2 p = mix(mix(P.xy, P.yz, flatX), P.xz, flatY);
    float colId = floor(p.x / 0.84);
    float stagger = fract(sin(colId * 127.1 + 311.7) * 43758.5453) * 0.62;
    vec2 cellPos = vec2(p.x / 0.84, p.y / 1.54 + stagger);
    vec2 cellId = floor(cellPos);
    vec2 f = fract(cellPos);
    float split = step(0.42, shipHash(vec3(cellId, 1.37)));
    vec2 plateId = cellId + vec2(0.0, split * step(0.5, f.y) * 0.5);
    vec2 centred = vec2(f.x, mix(f.y, fract(f.y * 2.0), split)) - vec2(0.5, 0.5);
    vec2 lean = vec2(shipHash(vec3(plateId, 2.11)), shipHash(vec3(plateId, 8.43))) - vec2(0.5, 0.5);
    vec2 slope = (lean * 0.026 - centred * 0.034) * (1.0 - smoothstep(0.10, 0.34, footprint));
    return mix(mix(vec3(slope, 0.0), vec3(0.0, slope), flatX), vec3(slope.x, 0.0, slope.y), flatY);
  }
  `) + signature(wgsl, 'shipTiles', 'vec4', [['P', 'vec3'], ['N', 'vec3'], ['footprint', 'float']]) + port(`{
    // Courses run across the ship and mirror at the keel, then climb by
    // height where the skin turns up into the flank. Most 62 cm blocks hold
    // four tiles, the rest a single large one. x joint, y tone, zw lean.
    vec2 p = vec2(mix(abs(P.x), P.y + 40.0, step(abs(N.y), abs(N.x) * 1.15)), P.z) / 0.62;
    vec2 q = vec2(p.x + fract(floor(p.y) * 0.5), p.y);
    vec2 blockId = floor(q);
    vec2 f = fract(q);
    float quad = step(0.24, shipHash(vec3(blockId, 4.17)));
    vec2 g = mix(f, fract(f * 2.0), quad);
    vec2 tileId = blockId + quad * 0.5 * floor(f * 2.0);
    vec2 inner = (vec2(0.5, 0.5) - abs(g - vec2(0.5, 0.5))) * 0.62 * (1.0 - 0.5 * quad);
    vec2 outer = (vec2(0.5, 0.5) - abs(f - vec2(0.5, 0.5))) * 0.62;
    float wide = max(footprint, 0.003);
    float joint = (1.0 - smoothstep(0.0025 + wide * 0.20, 0.0050 + wide * 0.85, min(inner.x, inner.y))) * min(1.0, 0.0075 / wide);
    float course = (1.0 - smoothstep(0.0050 + wide * 0.20, 0.0090 + wide * 0.85, min(outer.x, outer.y))) * min(1.0, 0.0150 / wide);
    float fade = 1.0 - smoothstep(0.09, 0.26, footprint);
    float side = step(0.0, P.x) * step(0.5, blockId.x);
    float lot = shipHash(vec3(tileId, 9.31 + side));
    // A few tiles are fresh replacements, a few have baked to chalk.
    float tone = (lot - 0.5) * 0.9 + step(0.965, lot) * 0.9 - step(lot, 0.06) * 0.5;
    vec2 lean = vec2(shipHash(vec3(tileId, 3.77 + side)), shipHash(vec3(tileId, 6.29 + side))) - vec2(0.5, 0.5);
    return vec4(max(joint, course), tone, lean * 0.075) * fade;
  }
  `) + (wgsl ? `fn shipTilt(pos: vec3f, n: vec3f, at: vec3f, slope: vec3f) -> vec3f {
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

const laid = spec => !spec.interior && (spec.tiles || (spec.panels && spec.plates));

/** Colour stage: runs after the panel seams, before the wear. */
export function skinColor(spec, wgsl) {
  if (!laid(spec)) return '';
  const port = wgsl ? toWGSL : source => source;
  const plates = Number(spec.plates || 0).toFixed(3);
  return port(`{
      vec3 skinN = normalize(vShipNrm);
      ${spec.plates ? `shipSlope = shipPlateSlope(vShipPos, skinN, footprint) * ${plates};` : ''}
      ${spec.tiles ? `// Tiles cover what faces the entry flow; the lap joints of the plates
      // stop where they start.
      float under = smoothstep(0.14, 0.40, -skinN.y);
      vec4 laidTile = shipTiles(vShipPos, skinN, footprint) * under;
      shipPanelSeam *= 1.0 - under;
      shipPanelBump *= 1.0 - under;
      shipPanelTone = mix(shipPanelTone, -laidTile.y * 0.55, under);
      shipSlope = mix(shipSlope, vec3(laidTile.z, 0.0, laidTile.w), under);
      // Ash drawn aft from the leading courses.
      float ash = smoothstep(0.44, 0.86, shipNoise(vec3(vShipPos.x * 2.1, 3.1, vShipPos.z * 0.17)) + 0.16 * (streak - 0.5));
      c = mix(c, vec3(0.047, 0.042, 0.037), ash * under * 0.42);
      c *= (1.0 + laidTile.y * 0.27) * (1.0 - laidTile.x * 0.80);
      shipBreakup += (0.5 * laidTile.y + 0.6 * laidTile.x) * 0.5;` : ''}
    }`);
}

/** Tilt the shading normal before the clearcoat takes its copy. */
export function skinNormal(spec) {
  if (!laid(spec)) return '';
  return `normal = shipTilt(-vViewPosition, normal, vShipPos, shipSlope);
  nonPerturbedNormal = normal;`;
}
