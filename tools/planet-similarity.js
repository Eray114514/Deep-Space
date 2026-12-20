// Versioned structural metric. No colour, type ID, radius, seed or coordinates.
export const metric = {
  version: 1, phases: [0, 1.137], fineCount: 4096,
  // Equal weight after division by fixed physical/coverage scales.
  scales: {
    relief: 3000, bedRelief: 3000, medianSlope: .06, steepSlope: .15,
    roughness: 1500, exposure: .3, crater: .15, trough: .25, strata: .35,
    fissure: .15, ice: 1, water: 1, waterPatch: 1, cap: 1, patchEdges: .5,
    habitat: .6, forest: .4, grass: .4, sand: .8, lava: .8,
  },
};

export function vector(features) {
  return Float64Array.from(Object.entries(metric.scales), ([k, scale]) => {
    if (!Number.isFinite(features[k])) throw Error('Missing feature ' + k);
    return features[k] / scale;
  });
}

export function distance(a, b) {
  let sum = 0;
  for (let k = 0; k < a.length; k++) sum += (a[k] - b[k]) ** 2;
  return Math.sqrt(sum / a.length);
}

export function quantile(values, q) {
  if (!values.length) return null;
  return values.slice().sort((a, b) => a - b)[Math.floor(q * (values.length - 1))];
}

// Exact nearest neighbour within a partition, plus every sibling pair.
// Sort along one component and stop when that component alone exceeds the
// current best total distance. Never fit the metric on the holdout set.
export function compare(rows) {
  const ordered = rows.map(r => ({ ...r, v: vector(r.features) }))
    .sort((a, b) => a.v[0] - b.v[0] || a.key.localeCompare(b.key));
  const nearest = [];
  for (let i = 0; i < ordered.length; i++) {
    const a = ordered[i];
    let best = Infinity, neighbour;
    for (const step of [-1, 1]) {
      for (let j = i + step; j >= 0 && j < ordered.length; j += step) {
        const b = ordered[j];
        if (Math.abs(b.v[0] - a.v[0]) > best * Math.sqrt(a.v.length)) break;
        const d = distance(a.v, b.v);
        if (d < best || (d === best && b.key < neighbour)) {
          best = d;
          neighbour = b.key;
        }
      }
    }
    if (neighbour) nearest.push({ a: a.key, b: neighbour, distance: best });
  }
  const siblings = [];
  const families = Object.groupBy(ordered.filter(r => r.parent), r => r.parent);
  for (const group of Object.values(families)) {
    for (let i = 0; i < group.length; i++) {
      for (const b of group.slice(0, i)) {
        const a = group[i];
        siblings.push({ a: a.key, b: b.key, distance: distance(a.v, b.v), parent: a.parent });
      }
    }
  }
  const order = (a, b) => a.distance - b.distance || a.a.localeCompare(b.a);
  return { nearest: nearest.sort(order), siblings: siblings.sort(order) };
}

export function uniquePairs(nearest) {
  const seen = new Set();
  return nearest.filter(({ a, b }) => {
    const id = [a, b].sort().join('|');
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}
