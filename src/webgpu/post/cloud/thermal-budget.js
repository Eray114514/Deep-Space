// The forecast, updrafts and their random phases belong to the planet.
// These budgets control only the caches, their sample spacing and the
// integration interval. The light grids need a 20-cell guard on each face.
const full = {
  sizes: [160, 224, 160], pitches: [288, 100, 20], fill: 48, solar: 208,
  relief: 2048, shade: 1024, forecast: 2048, stride: 1, packed: false,
};
const compact = {
  // Keep the full midrange lattice. Interpolating a coarser one can
  // dissolve whole fair-weather cumuli between neighbouring samples.
  sizes: [128, 160, 112], pitches: [384, 100, 34], fill: 32, solar: 144,
  relief: 512, shade: 512, forecast: 800, stride: 2.1, packed: true,
};

const integrated = { ...compact, shade: 256 };
const high = { ...full, shade: 768, stride: 1.9 };

export function thermalBudget(steps) {
  return steps <= 56 ? integrated : steps <= 80 ? compact : steps < 96 ? high : full;
}
