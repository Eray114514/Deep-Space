// Body-local tangent chart. Only the two displacement bands go to workers.
// Coarse triangles take the long wavelengths; small gullies enter with
// resolution, never with elapsed time or the arrival of a background job.
import { frequencyBlend, smoothstep } from './noise.js';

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
      const bare = smoothstep(530,1330,out-chart.datum)*(1-smoothstep(.35,.87,r2));
      const across = x + .32*y, along = y - .32*x;
      const fold = rock.noise(across*.29,along*.21,4.36);
      const cut = Math.abs(rock.noise(across*.71+fold*.36,along*.32,7.23));
      const ledge = rock.noise(x*1.35,y*.63+fold,9.52);
      out += bare * ((.34-cut)*64*frequencyBlend(chart.scale*.68,frequency)
        + ledge*11*frequencyBlend(chart.scale*1.43,frequency));
    }
  }
  return out;
}
