// Catalogue and worker code need the orbital envelope before a station
// model (or even a renderer) exists. Keep this table free of scene imports.
// A port keeps over one place of its world. longitude: how far round from the world's own x axis that is, in degrees.
// Tianque looks out on a wooded coast and the sea inside it. Who moves it moves the hours of world-clock.js as far,
// or the sun no longer stands over it as it was lit for.
export const TIANQUE = Object.freeze({
  id: 'RHEA-TQ', name: '天阙港', type: 'home-port', bodyId: 'planet-0',
  altitude: 420000, longitude: 30, anchor: 'orbit', systemId: '0,0,0', callsign: 'TIANQUE',
});

export const ZHENHAI = Object.freeze({
  id: 'CURIE-ZH', name: '镇海船坞', type: 'orbital-yard', bodyId: 'planet-1',
  altitude: 340000, anchor: 'orbit', systemId: '0,0,0', callsign: 'ZHENHAI',
});

const sites = [TIANQUE, ZHENHAI];
export function portAltitude(systemId, bodyId) {
  let altitude = 0;
  for (const site of sites) {
    if (site.systemId === systemId && site.bodyId === bodyId) altitude = Math.max(altitude, site.altitude);
  }
  return altitude;
}
