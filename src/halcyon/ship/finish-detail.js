// Shared by the two ship shaders. All distances are in part-local metres,
// so the wear on a pivoting control travels with the control.
const zones = {
  skin: ['basalt-lacquer', 'graphite-satin', 'entry-ablator', 'hot-ceramic'],
  alloy: ['blasted-titanium', 'machined-nickel', 'heat-shield', 'thermal-bronze', 'service-graphite', 'spine-cooler'],
  console: ['panelGrey', 'panelDark', 'metal', 'metalDark', 'trim', 'equipment-enamel', 'habFrame', 'habCabinet'],
  tread: ['deckTread', 'deckRunner', 'deckPlate', 'habDeck'],
  counter: ['habSteel', 'habWood'],
  liner: ['wallPanel', 'habPanel'],
  transitCase: ['crateGrey', 'crateOrange'],
};
export const contactZones = Object.fromEntries(Object.entries(zones)
  .flatMap(([zone, names]) => names.map(name => [name, zone])));

export function finishDetail(spec, wgsl) {
  const zone = spec.contact;
  if (!zone) return '';
  const f = wgsl ? 'let' : 'float';
  const v2 = wgsl ? 'vec2f' : 'vec2';
  const v3 = wgsl ? 'vec3f' : 'vec3';
  const skin = zone === 'skin';
  const metal = zone === 'alloy';
  const large = metal || skin;
  const enamel = spec.interior && ['liner', 'console', 'transitCase'].includes(zone);
  const coord = wgsl
    ? 'select(select(vShipPos.xy, vShipPos.xz, axis.y > axis.z), vShipPos.zy, axis.x > max(axis.y,axis.z))'
    : 'axis.x > max(axis.y,axis.z) ? vShipPos.zy : (axis.y > axis.z ? vShipPos.xz : vShipPos.xy)';
  const sample = wgsl ? 'textureSample(finishTex, finishSampler, st)' : 'texture2D(uFinishGrain, st)';
  const contact = {
    // Narrow lips of access covers, seam shoulders and exposed bevels.
    skin: 'max(proud, min(1.0, shipPanelSeam * 1.8))',
    alloy: '0.17 + 0.75 * proud',
    // Tops of console arm rests, instrument surrounds and cabinet pulls.
    console: `max(proud, max(0.52 * topFace * (1.0 - smoothstep(1.3, 1.9, abs(vShipPos.x))),
      0.4 * axis.x * smoothstep(2.42, 2.64, abs(vShipPos.x))
          * (1.0 - smoothstep(0.25, 0.65, abs(vShipPos.y - 0.80)))))`,
    // Transport cases scrape the kick plates. In the berth the walls above
    // the skirting only pick up light polish on the edges.
    liner: 'max(0.62 * proud, (1.0 - smoothstep(0.31, 0.76, vShipPos.y)) * (0.18 + 0.53 * smoothstep(5.5, 6.2, vShipPos.z)))',
    transitCase: 'max(proud, 0.54 * topFace + 0.46 * (1.0 - smoothstep(0.04, 0.19, vShipPos.y)))',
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
    ${f} scuff = grain.g * closeUp * (${skin ? '0.11' : '0.16'} + contact)${enamel ? ' * smoothstep(0.15, 0.64, broad)' : ''};
    c *= 1.0 + satin * ${metal ? '0.42' : '0.28'} + rub * 0.10;
    c += ${v3}(1.0, 0.97, 0.92) * scuff * ${zone === 'counter' ? '0.036' : '0.079'};
    finishRough = satin * 0.34 - rub * ${zone === 'tread' ? '0.21' : '0.135'} + scuff * 0.22;
    ${enamel ? `
    // Break the mirror repeat of the narrow scratch scan with broad, soft
    // wipe marks on the varnish. Keep these out of the paint colour.
    finishRough += (0.18 * (streak - 0.5) + 0.09 * (fine - 0.5)) * closeUp;
    ` : ''}
    shipPanelBump += (grain.b - 0.5) * ${large ? '0.00145' : zone === 'tread' ? '0.00052' : '0.00021'} * closeUp;
  }`;
}
