// Shared by the two ship shaders. All distances are in part-local metres,
// so the wear on a pivoting control travels with the control.
const zones = {
  skin: ['basalt-lacquer', 'graphite-satin', 'entry-ablator', 'hot-ceramic'],
  alloy: ['blasted-titanium', 'machined-nickel', 'heat-shield', 'thermal-bronze', 'service-graphite'],
  console: ['panelGrey', 'panelDark', 'metal', 'metalDark', 'trim', 'equipment-enamel', 'habFrame', 'habCabinet'],
  tread: ['deckTread', 'deckRunner', 'deckPlate', 'habDeck'],
  counter: ['habSteel', 'habWood'],
};
export const contactZones = Object.fromEntries(Object.entries(zones)
  .flatMap(([zone, names]) => names.map(name => [name, zone])));

// Three banks of three vanes. At chase distance only the deep slots
// between banks and the two retaining rails can be resolved.
function cooler(wgsl) {
  const f = wgsl ? 'let' : 'float';
  return `{
    ${f} banks = vShipUv.y * 3.0;
    ${f} cycles = banks * 3.0;
    ${f} pitch = fwidth(cycles);
    ${f} side = min(vShipUv.x, 1.0 - vShipUv.x);
    ${f} dx = max(0.004, fwidth(vShipUv.x) * 0.6);
    ${f} rail = 1.0 - smoothstep(0.062 - dx, 0.062 + dx, side);
    ${f} border = 1.0 - smoothstep(0.088 - dx, 0.088 + dx, side);
    ${f} slot = abs(fract(banks + 0.5) - 0.5);
    ${f} gap = (1.0 - smoothstep(0.038 - pitch * 0.13, 0.094 + pitch * 0.20, slot))
      * (1.0 - smoothstep(0.85, 1.47, pitch));
    // At arm's length resolve the bent lip, sloping face and shadow under
    // the next vane. Cross-fade to its first harmonic before it undersamples.
    ${f} phase = fract(cycles);
    ${f} edge = 1.0 - smoothstep(0.060, 0.22, pitch);
    ${f} blade = -cos(6.2831853 * cycles) * (1.0 - smoothstep(0.20, 0.48, pitch));
    ${f} face = smoothstep(0.13, 0.18, phase) * (1.0 - smoothstep(0.80, 0.95, phase));
    ${f} lip = 1.0 - smoothstep(0.022, 0.075, abs(phase - 0.21));
    ${f} fold = 0.12 + face * (1.36 - 0.56 * phase) + 0.84 * lip;
    ${f} vane = mix(0.94 + 0.42 * blade, fold, edge) * (1.0 - 0.84 * gap);
    ${f} fastener = 1.0 - smoothstep(0.011, 0.018 + dx, length(${wgsl ? 'vec2f' : 'vec2'}(
      side - 0.032, (slot - 0.11) * 0.78)));
    ${f} bar = 1.26 + edge * (0.42 * (1.0 - smoothstep(0.002, 0.010, side)) - fastener);
    c *= mix(mix(vane, 0.20, border), bar, rail);
    finishRough = 0.025 - 0.06 * blade + 0.21 * gap;
    shipPanelBump = edge * mix(0.006 * face + 0.002 * lip - 0.004 * gap, 0.003, rail);
  }`;
}

export function finishDetail(spec, wgsl) {
  if (spec.cooler) return cooler(wgsl);
  const zone = spec.contact;
  if (!zone) return '';
  const f = wgsl ? 'let' : 'float';
  const v2 = wgsl ? 'vec2f' : 'vec2';
  const v3 = wgsl ? 'vec3f' : 'vec3';
  const skin = zone === 'skin';
  const metal = zone === 'alloy';
  const large = metal || skin;
  const coord = wgsl
    ? 'select(select(vShipPos.xy, vShipPos.xz, axis.y > axis.z), vShipPos.zy, axis.x > max(axis.y,axis.z))'
    : 'axis.x > max(axis.y,axis.z) ? vShipPos.zy : (axis.y > axis.z ? vShipPos.xz : vShipPos.xy)';
  const sample = wgsl ? 'textureSample(finishTex, finishSampler, st)' : 'texture2D(uFinishGrain, st)';
  const contact = {
    // Narrow lips of access covers, seam shoulders and exposed bevels.
    skin: 'max(proud, min(1.0, shipPanelSeam * 1.8))',
    alloy: '0.17 + 0.75 * proud',
    // Tops of console arm rests, instrument surrounds and cabinet pulls.
    console: 'max(proud, 0.52 * topFace * (1.0 - smoothstep(1.3, 1.9, abs(vShipPos.x))))',
    // The ramp, hatch thresholds and stairs share a centreline. Two soft
    // tracks merge in the aisle, with quiet corners below the lockers.
    tread: 'max(0.42 * proud, topFace * (1.0 - smoothstep(0.04, 0.48, abs(abs(vShipPos.x) - 0.23))))',
    // Only the forward edge of the worktop is rubbed by sleeves.
    counter: 'max(0.67 * proud, topFace * (1.0 - smoothstep(0.04, 0.37, abs(abs(vShipPos.x) - 2.12))) * (1.0 - smoothstep(0.18, 0.35, abs(vShipPos.y - 0.90))))',
  }[zone];
  return `{
    ${wgsl ? 'let' : v3} axis = abs(vShipNrm);
    ${wgsl ? 'let' : v2} plane = ${coord};
    ${wgsl ? 'let' : v2} st = (plane + ${v2}(0.27 * plane.y, -0.27 * plane.x))
      * ${large ? v2+'(0.63, 0.315)' : v2+'(1.80, 0.90)'};
    ${wgsl ? 'let' : v3} grain = ${sample}.rgb;
    ${f} topFace = smoothstep(0.52, 0.92, vShipNrm.y);
    ${f} proud = smoothstep(0.12, 0.78, vShipWear);
    ${f} contact = (${contact}) * (0.48 + 0.52 * fine) * (1.0 - 0.7 * vShipPaint.b);
    ${f} closeUp = 1.0 - smoothstep(${large ? '0.014, 0.095' : '0.006, 0.034'}, footprint);
    ${f} rub = closeUp * contact;
    ${f} satin = (grain.r - 0.5) * closeUp${zone === 'counter' ? ' * 0.46' : zone === 'console' ? ' * 0.62' : ''};
    ${f} scuff = grain.g * closeUp * (${skin ? '0.11' : '0.16'} + contact);
    c *= 1.0 + satin * ${metal ? '0.42' : '0.28'} + rub * 0.10;
    c += ${v3}(1.0, 0.97, 0.92) * scuff * ${zone === 'counter' ? '0.036' : '0.079'};
    finishRough = satin * 0.34 - rub * ${zone === 'tread' ? '0.21' : '0.135'} + scuff * 0.22;
    shipPanelBump += (grain.b - 0.5) * ${large ? '0.00145' : zone === 'tread' ? '0.00052' : '0.00021'} * closeUp;
  }`;
}
