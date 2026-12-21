// The same eight corner samples give both the value (w) and its derivative
// in lattice coordinates (xyz). A pixel at walking distance can span only
// a fraction of one float step in planet coordinates. Differencing adjacent
// values of a kilometre-wide field then lights up the steps as a grid.
export function terrainFieldShader(wgsl) {
  const v3 = wgsl ? 'vec3f' : 'vec3';
  const v4 = wgsl ? 'vec4f' : 'vec4';
  const field = wgsl ? 'fn terrainFieldGradient(p: vec3f) -> vec4f' : 'vec4 terrainFieldGradient(vec3 p)';
  const value = wgsl ? 'fn terrainField(p: vec3f) -> f32' : 'float terrainField(vec3 p)';
  return `
    ${field} {
      ${wgsl ? 'let' : 'vec3'} cell = floor(p);
      ${wgsl ? 'let' : 'vec3'} f = fract(p);
      ${wgsl ? 'let' : 'vec3'} w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
      ${wgsl ? 'let' : 'vec3'} dw = 30.0 * f * f * (1.0 - f) * (1.0 - f);
      ${wgsl ? 'let' : 'vec4'} lo = ${v4}(terrainHash(cell), terrainHash(cell + ${v3}(0.0,1.0,0.0)),
        terrainHash(cell + ${v3}(0.0,0.0,1.0)), terrainHash(cell + ${v3}(0.0,1.0,1.0)));
      ${wgsl ? 'let' : 'vec4'} hi = ${v4}(terrainHash(cell + ${v3}(1.0,0.0,0.0)), terrainHash(cell + ${v3}(1.0,1.0,0.0)),
        terrainHash(cell + ${v3}(1.0,0.0,1.0)), terrainHash(cell + ${v3}(1.0,1.0,1.0)));
      ${wgsl ? 'let' : 'vec4'} x = mix(lo,hi,w.x);
      ${wgsl ? 'let' : 'vec2'} y = mix(x.xz,x.yw,w.y);
      ${wgsl ? 'let' : 'vec4'} dx = hi - lo;
      ${wgsl ? 'let' : 'vec2'} dxY = mix(dx.xz,dx.yw,w.y);
      ${wgsl ? 'let' : 'vec3'} slope = ${v3}(mix(dxY.x,dxY.y,w.z), mix(x.y-x.x,x.w-x.z,w.z), y.y-y.x);
      return ${v4}(slope * dw, mix(y.x,y.y,w.z));
    }
    ${value} { return terrainFieldGradient(p).w; }
  `;
}

// Shared between the WGSL terrain pass and the WebGL fallback. The four
// interpolants are old lava fill, block coverage, fresh ejecta and cavity.
export function regolithShader(wgsl) {
  const f = wgsl ? 'let' : 'float';
  const vec = wgsl ? 'let' : 'vec3';
  const rgb = wgsl ? 'vec3f' : 'vec3';
  const u = wgsl ? 'U.' : '';
  // Sub-mesh rubble. Intersect a buried Gaussian with the ground, clamp
  // its support inside its cell and filter the height before the grains
  // alias. The larger patches hold the mean pigment after that point.
  // Fold the integer cell ID, never the offset, at the 160 m phase wrap.
  function grains(n, metres, bias) {
    return `
      if (foot < ${metres * .23}) {
        ${vec} q = phase * ${n}.0 + ${bias};
        ${vec} cell = fract(floor(q) * ${1 / n}) * ${n}.0;
        ${f} a = terrainHash(cell);
        ${f} b = terrainHash(cell.yzx + 27.1);
        ${vec} d = (fract(q) - .5 - (${rgb}(a,b,fract(9.0*b)) - .5) * .32)
          * ${rgb}(3.0 + a, 3.2 + b, 4.7 - a);
        ${f} r2 = dot(d,d);
        ${f} cap = exp2(-3.9*r2) * (1.0 - smoothstep(.58,1.0,r2));
        ${f} exposed = cap * smoothstep(.63 - .45*blocks,.91 - .40*blocks,b)
          * (1.0 - smoothstep(${metres * .06},${metres * .23},foot));
        gRockRelief += exposed * ${metres * .065};
        base *= 1.0 + exposed * (.34*a - .26);
      }`;
  }
  return `
    if (${u}uExtraMode == 2.0) {
      ${f} foot = pixelMetres;
      ${f} shelf = terrainField(nd.zxy * 6.7 + 4.21);
      ${f} flats = terrainField(nd * 19.0 + 1.35*shelf);
      ${f} drift = terrainField(nd.yzx * 93.0 + 1.7*flats);
      ${f} fines = (mA-.5)*.49 + (mB-.5)*.35*fadeB + (mC-.5)*.23*fadeC;
      ${f} melt = smoothstep(.16,.88,vExtra.x + .29*(flats-.5) + .25*(drift-.5) + fines*.28);
      ${f} crust = smoothstep(.36,.78,shelf*.64 + flats*.36 + drift*.13);
      ${f} blanket = vExtra.z * clamp(.82 + fines + (drift-.5)*.62,.26,1.5);
      ${f} blocks = clamp(vExtra.y + .28*blanket + .17*smoothstep(.03,.16,slope),0.0,1.0);
      base *= mix(${rgb}(1.02,1.01,1.0),${rgb}(1.41,1.47,1.60),crust);
      base *= mix(${rgb}(1.0),${rgb}(.39,.46,.54),melt);
      base *= ${rgb}(1.0) + ${rgb}(1.02,1.14,1.34)*blanket - ${rgb}(.27,.24,.19)*vExtra.w;
      base *= 1.0 + fines*.19 - blocks*.07;
      // Broken ranges between the resolved rim and the scanned surface.
      // Filter by footprint so the holes between scan tiles never shimmer.
      gRockWeight = (.31 + .42*blocks + .29*smoothstep(.01,.18,slope)) * (1.0 - .41*melt);
      // Undo the axis permutations and differentiate the scalar warps
      // of B and C as well. Fades control weight, never surface slope.
      ${vec} slopeA = fieldA.yzx * .00041;
      ${vec} slopeB = fieldB.xyz * .0019 + slopeA * (2.0 * dot(fieldB.xyz, ${rgb}(1.0)));
      ${vec} slopeC = fieldC.zxy * .0083 + slopeB * (1.5 * dot(fieldC.xyz, ${rgb}(1.0)));
      ${vec} slopeD = fieldD.xyz * .034;
      gRockSlope = (slopeA*164.0*(1.0-smoothstep(380.0,1060.0,foot))
        + slopeB*42.0*fadeB*(1.0-smoothstep(75.0,240.0,foot))
        + slopeC*11.0*fadeC*(1.0-smoothstep(17.0,55.0,foot))
        + slopeD*2.1*fadeD*(1.0-smoothstep(3.0,11.0,foot))) * ${u}uTerrainViewToLocal;
      // Grain coordinates are already eye-relative. Only this small
      // height (metres) needs screen-space differentiation.
      gRockRelief = 0.0;
      if (foot < 2.3) {
        ${vec} phase = terrainDetailPosition() * ${u}uTerrainDomains[13].w + ${u}uTerrainDomains[13].xyz;
        ${grains(16, 10, .45)}
        ${grains(64, 2.5, .13)}
        ${grains(256, .625, .77)}
      }
    }`;
}
