// Sample the palette in a sheared cloud field. Use the longitude circle
// instead of the UV seam for the eddies and collapse them at the poles.
export function giantBelts(gpu) {
  const v = gpu ? 'vec2f' : 'vec2';
  const f = gpu ? 'let' : 'float';
  const pair = gpu ? 'let' : 'vec2';
  const sample = gpu ? 'textureSample(mapTex, mapSampler, ' : 'texture2D(map, ';
  const coord = gpu ? 'in.vMapUv' : 'vMapUv';
  const normal = gpu ? 'in.vNormal' : 'vNormal';
  const view = gpu ? 'in.vViewPosition' : 'vViewPosition';
  return `
  ${pair} uv = ${coord};
  ${f} latitude = uv.y * 3.14159265;
  ${f} lon = uv.x * 6.2831853;
  ${f} width = sin(latitude);
  ${pair} equator = ${v}(cos(lon), sin(lon)) * width;
  ${pair} wind = ${v}(equator.x * 8.0, uv.y * 59.0);
  ${pair} shearWind = ${v}(equator.y * 9.0, uv.y * 64.0);
  ${f} blend = 0.18 + 0.64 * sin(lon) * sin(lon);
  ${f} curl = mix(ringNoise(shearWind), ringNoise(wind), blend) - 0.5;
  ${pair} turn = ${v}(curl * 4.5, curl * 2.8);
  ${pair} jet = wind * 3.2 + turn;
  ${pair} jetB = shearWind * 3.1 - turn.yx;
  ${f} shear = mix(ringNoise(jetB), ringNoise(jet), blend) - 0.5;
  ${pair} whorl = jet * 2.74 + ${v}(shear * 2.6, -shear * 1.91);
  ${f} eddy = mix(ringNoise(jetB * 3.3 + ${v}(shear * 2.5)), ringNoise(whorl), blend) - 0.5;
  ${f} wisp = ringNoise((whorl + jetB) * 2.6 + ${v}(eddy * 1.95)) - 0.5;
  ${f} scale = 1.0 / (1.0 + 300.0 * fwidth(uv.y));
  ${f} dy = width * (0.025 * curl + 0.013 * shear + scale * (0.007 * eddy + 0.003 * wisp));
  ${pair} flow = uv + ${v}((curl + shear) * 0.027 * width, dy);
  ${pair} haze = ${v}(0.0, 0.008 + 0.006 * shear);
  ${gpu ? 'let' : 'vec4'} clouds = ${sample}flow) * 0.57
    + ${sample}flow - haze) * 0.22 + ${sample}flow + haze) * 0.21;
  ${f} storm = (0.24 * curl + 0.33 * shear + scale * (0.36 * eddy + 0.4 * wisp));
  ${f} limb = max(0.0, dot(normalize(${normal}), normalize(${view})));
  diffuseColor *= ${gpu ? 'vec4f' : 'vec4'}(clouds.rgb * (0.83 + storm * width) * (0.48 + 0.52 * limb), clouds.a);
  `;
}
