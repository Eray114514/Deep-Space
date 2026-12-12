// +Z is outbound. The portal plane, floor and approach axis are shared by
// the exterior, hangar and flight sequence. Dimensions in m.
export const A01 = Object.freeze({
  id: 'A01', yaw: 0, x: 0, y: 180, z: 43500, aperture: [96, 44], sill: -22,
  // Local to the portal. Keep these volumes clear of exterior structure.
  hangar: { min: [-67,-26,-185], max: [67,36,-1] },
  freight: { min: [-128,-47,-332], max: [128,42,-186] },
});

// Inward display of the dispatch desk, relative to A01.
export const DISPATCH = Object.freeze({ x: -9.17, y: A01.sill + 1.99, z: -186.797 });

// On its own radial approach, 120° from A. All clearances are in the local
// frame at the centre of the shutter. A ship can turn inside the reserve.
export const B01 = Object.freeze({
  id: 'B01', yaw: 2*Math.PI/3, x: 0, y: 165, z: 43660, aperture: [360,160], sill: -80,
  hangar: { min: [-240,-90,-481], max: [240,120,-1] },
});
