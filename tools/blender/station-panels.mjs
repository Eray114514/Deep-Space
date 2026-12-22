// Classify connected paint faces before quantisation, LOD splits and cell cuts.
// The unused signed-normalised tangent byte carries the result. Shelves, fins
// and gaskets can be very long but have too little width for another cut.
import { InterleavedBuffer, InterleavedBufferAttribute } from 'three';
import { panelMetrics } from '../../src/geometry-clusters.js';

// `seals` admits long expansion seals on hulls that are not cut into sheets.
export function stationPanels(name, data, stride, index, seals = true) {
  const position = new InterleavedBufferAttribute(new InterleavedBuffer(data, stride), 3, 0);
  const flags = new Int8Array(position.count);
  // Both locks already have authored ribs, recesses and seals.
  if (/^(Leaf|Door)/.test(name)) return flags;
  const { panels, area } = panelMetrics({ attributes: { position }, index: { array: index } });
  const charts = new Map();
  for (let i = 0; i < index.length; i += 3) {
    const panel = panels[i / 3];
    if (area[panel] < 180) continue;
    let chart = charts.get(panel);
    if (!chart) {
      chart = { left: Infinity, right: -Infinity, bottom: Infinity, top: -Infinity, span: 0 };
      charts.set(panel, chart);
    }
    for (let j = 0; j < 3; j++) {
      const a = index[i + j] * stride, b = index[i + (j + 1) % 3] * stride;
      const length2 = (data[a] - data[b]) ** 2 + (data[a+1] - data[b+1]) ** 2 + (data[a+2] - data[b+2]) ** 2;
      chart.span = Math.max(chart.span, length2);
      chart.left = Math.min(chart.left, data[a+6]);
      chart.right = Math.max(chart.right, data[a+6]);
      chart.bottom = Math.min(chart.bottom, data[a+7]);
      chart.top = Math.max(chart.top, data[a+7]);
    }
  }
  // Only stamp a full service cover on a rectangular chart. Encode its
  // corners before cell splitting, so the shader can test the entire lid
  // against the sheet boundary, even on a triangle in a different cell.
  for (const [panel, chart] of charts) {
    const width = area[panel] / Math.sqrt(chart.span);
    const box = (chart.right - chart.left) * (chart.top - chart.bottom);
    chart.long = seals && width > 28 && area[panel] > 4200;
    chart.rect = width > 8 && Math.abs(box - area[panel]) < area[panel] * .001;
  }
  for (let i = 0; i < index.length; i += 3) {
    const chart = charts.get(panels[i / 3]);
    if (!chart?.rect) continue;
    for (let j = i; j < i + 3; j++) {
      const a = index[j] * stride;
      const u = (data[a+6] - chart.left) / (chart.right - chart.left);
      const v = (data[a+7] - chart.bottom) / (chart.top - chart.bottom);
      // Interior vertices would bend the interpolated distance field.
      if (Math.max(Math.abs(u - Math.round(u)), Math.abs(v - Math.round(v))) > .001) chart.rect = false;
      flags[index[j]] = (1 + Math.round(u) + 2 * Math.round(v)) * (chart.long ? 1 : -1);
    }
  }
  for (let i = 0; i < index.length; i += 3) {
    const chart = charts.get(panels[i / 3]);
    if (chart && !chart.rect) flags[index[i]] = flags[index[i+1]] = flags[index[i+2]] = chart.long ? 5 : 0;
  }
  return flags;
}
