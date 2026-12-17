// Coarse triangles take the long wavelengths. Small gullies enter with
// resolution, never with elapsed time or the arrival of a background job.
import { frequencyBlend, smoothstep } from './noise.js';

// Rock provinces in planet coordinates. Project the middle frequencies
// towards the divide so adjacent gullies share the same uphill direction.
// The joint sets and the softer beds cut across that strike independently.
export function erodedFlank(field, dir, h, cap, mask, divide) {
  const elevation = h - field.landDatum;
  const unit = field.ridgeAmp;
  const rate = field.ridgeFreq;
  const broad = frequencyBlend(rate * 6, cap);
  if (!broad || elevation <= 0.06*unit || !unit) return h;
  const { x, y, z } = dir;
  const province = field.nC.noise(x*rate*0.49+7.8, y*rate*0.49, z*rate*0.49-33);
  const exposure = smoothstep(0.06, 0.36, elevation/unit);
  const rock = smoothstep(-0.49, 0.48, province);
  const scale = rate * 4.1;
  const u = (x-divide.dx*0.55)*scale, v = (y-divide.dy*0.55)*scale, w = (z-divide.dz*0.55)*scale;
  const fold = field.nA.noise(u, v+19.7, w);
  const side = field.nD.noise(u*1.87 + fold*0.26, v*1.87, w*1.87 + 9.5);
  const fine = frequencyBlend(rate*17, cap);
  let seam = fold + side * fine * 0.21;
  if (field.type === 'desert' && field.duneAxis && fine) {
    // Stretch the softer rock in the same prevailing wind as the dunes.
    const wind = field.duneAxis;
    const along = (u*wind.x + v*wind.y + w*wind.z) * 0.83;
    const flute = field.nC.noise((u-along*wind.x)*2.1, (v-along*wind.y)*2.1, (w-along*wind.z)*2.1);
    seam += fine * 0.39 * flute * (1-rock);
  }
  const ice = field.type === 'ice';
  const cut = smoothstep(ice ? 0.01 : 0.18, ice ? 0.39 : 0.75, seam);
  const shoulder = smoothstep(-0.12, 0.64, -seam);
  // Wide glacial troughs, blocky volcanic steps, and broken escarpments
  // above a gentler talus apron. Keep the high-frequency tail centred.
  const bed = elevation/unit + (0.13*x - 0.17*y + 0.09*z)*rate + 0.032*fold;
  const layer = bed * (field.type === 'lava' ? 8 : 13);
  const phase = layer - Math.floor(layer);
  const ledge = smoothstep(0.31, 0.69, phase) - phase;
  const ribs = (0.30 - Math.abs(side)) * fine;
  const fracture = frequencyBlend(rate*48, cap);
  const joint = fracture ? field.nB.noise(u*5.2+0.46*side, v*5.2-15, w*5.2) : 0;
  // A weak slope buries fractures under colluvium. Keep the wide
  // divide but reserve the full fluting for exposed walls. The two
  // strengths share a smooth mask, including across mesh detail levels.
  const exposed = smoothstep(.13, .40, elevation/unit + .065*province);
  const profile = broad * (.36 + .64*exposed) * (0.089*shoulder - 0.105*cut + (ice ? 0.019 : 0.005))
    + (0.096*ribs + fracture*(0.075*ledge + 0.039*(0.32-Math.abs(joint)))) * (0.36+rock) * (.28+.72*exposed);
  const strength = field.type === 'barren' ? 0.20 : field.type === 'desert' ? 0.58 : 1;
  return h + unit * mask * exposure * strength * profile;
}

const dot = (d, a) => d.x * a[0] + d.y * a[1] + d.z * a[2];

// Shared tangents on both sides of each survey line. Bilinear interpolation
// would leave a crease in the normals every 144 metres.
function cubic(a, b, c, d, t) {
  return b + 0.5*t*(c-a + t*(2*a-5*b+4*c-d + t*(3*(b-c)+d-a)));
}

function row(data, k, base, fine, t) {
  return cubic(data[k-2]*base + data[k-1]*fine, data[k]*base + data[k+1]*fine,
    data[k+2]*base + data[k+3]*fine, data[k+4]*base + data[k+5]*fine, t);
}

export function regionalHeight(chart, d, h, frequency, rock) {
  const pole = dot(d, chart.up);
  if (pole < chart.minDot || h <= chart.datum + 100 || frequency <= chart.baseFreq) return h;
  const s = chart.scale / pole, centre = (chart.size - 1) * 0.5;
  const x = centre + dot(d, chart.u) * s, y = centre + dot(d, chart.v) * s;
  if (x < 1 || y < 1 || x >= chart.size - 2 || y >= chart.size - 2) return h;
  const i = Math.floor(x), j = Math.floor(y);
  const a = x - i, b = y - j;
  const k = 2 * (j * chart.size + i), stride = 2 * chart.size;
  const base = frequencyBlend(chart.baseFreq, frequency) * 4;
  const detail = frequencyBlend(chart.detailFreq, frequency) * 2;
  const data = chart.delta;
  const delta = cubic(row(data,k-stride,base,detail,a), row(data,k,base,detail,a),
    row(data,k+stride,base,detail,a), row(data,k+2*stride,base,detail,a), b);
  let out = h + delta * smoothstep(100, 520, h - chart.datum);
  // Resolve the fractured edges of the survey ridges below the 144 m
  // grid spacing. Use the same seeded field for collision and render
  // workers. The compact support ends well inside the last spline cell.
  if (rock && frequency > chart.scale*.68 && out > chart.datum+530) {
    const r2 = ((x-centre)**2 + (y-centre)**2)/(centre*centre);
    if (r2 < .87) {
      const bare = smoothstep(735,1610,out-chart.datum)*(1-smoothstep(.35,.87,r2));
      const across = x + .32*y, along = y - .32*x;
      const fold = rock.noise(across*.29,along*.21,4.36);
      const cut = Math.abs(rock.noise(across*.71+fold*.36,along*.32,7.23));
      // Follow the same dipping beds as the regional solve. Step the
      // *height across* an outcrop so a bedding plane can wrap a spur.
      const level = (out - chart.datum) / 144 + .16*(x-centre) - .13*(y-centre);
      const dip = rock.noise(across*.047,along*.041,level*.58);
      const ledge = rock.noise(x*1.35,y*.63+fold,9.52);
      const shelf = .5 - smoothstep(-.45, .57, dip + .27*fold);
      out += bare * (((.34-cut)*42 + 32*shelf)*frequencyBlend(chart.scale*.68,frequency)
        + ledge*11*frequencyBlend(chart.scale*1.43,frequency));
    }
  }
  return out;
}
