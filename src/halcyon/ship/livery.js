// What HALCYON VII is painted in. The hull is modelled in four coats (tools/blender/halcyon):
// lacquer over most of it, a satin on what works, the bands, and what is stencilled on. A
// livery is another four colours; the wear, the grooves and the bare metal are hers.
//
//   needs   { standing: n } or { job: id }: how one comes by it. Nothing is spent on it.
export const LIVERIES = [
  { id: 'works', coats: null },
  { id: 'snowline', needs: { standing: 120 }, coats: { 'basalt-lacquer': 'c3c8c9', 'graphite-satin': '868e92', 'thermal-bronze': '3f7a96', 'mineral-transfer': '23292d' } },
  { id: 'rescue', needs: { standing: 300 }, coats: { 'basalt-lacquer': 'b04a18', 'graphite-satin': '4b4e50', 'thermal-bronze': 'd8d2c2', 'mineral-transfer': 'e6e1d4' } },
  { id: 'night', needs: { standing: 600 }, coats: { 'basalt-lacquer': '14171a', 'graphite-satin': '262a2e', 'thermal-bronze': 'b07a2c', 'mineral-transfer': 'a98a4c' } },
  // (the colours of a ship that left seventy-one years ago)
  { id: 'sandpiper', needs: { job: 'watch-5' }, coats: { 'basalt-lacquer': 'b7b19c', 'graphite-satin': '6f7566', 'thermal-bronze': '35503f', 'mineral-transfer': '2c312a' } },
];
/** Whether one may go about in it. how: { standing, done(job) } */
export const mayWear = ({ needs }, { standing, done }) => !needs || (needs.job ? done(needs.job) : standing >= needs.standing);
const base = (name) => name.replace(/-foil$/, '');

/** The colour of a coat under a livery, or null where it stays what it is. */
export const coatOf = (name, id) => LIVERIES.find((one) => one.id === id)?.coats?.[base(name)] ?? null;

/** Paints a material that came from the works in a coat of that livery. */
export function coat(material, id) {
  const works = material.userData.works ??= material.color.clone(), hex = coatOf(material.name, id);
  if (hex) material.color.set('#' + hex); else material.color.copy(works);
}

/** The whole of a ship. */
export function wear(ship, id) {
  const met = new Set();
  ship.ext.group.traverse(({ material }) => { for (const one of [].concat(material ?? [])) if (one.color && !met.has(one) && LIVERIES[1].coats[base(one.name)]) { met.add(one); coat(one, id); } });
}
