import { makeRng } from './rng.js';

const TAU = Math.PI * 2;
const MODE_COUNT = 12;
const HARMONIC = 0.22;
const modulo = (phase) => ((phase % TAU) + TAU) % TAU;

// Fade each frequency separately: even the second harmonic must have at
// least four cells per wavelength. Eight cells gives its full amplitude.
function waveFilter(k, footprint) {
  const t = Math.max(0, Math.min(1, (Math.max(0, footprint) * k / TAU - 0.125) * 8));
  return 1 - t * t * (3 - 2 * t);
}

export function createOceanWaveField(seed, { gravity = 9.81, period = 10, storm = false } = {}) {
  if (!(Number.isFinite(gravity) && gravity > 0 && Number.isFinite(period) && period > 0)) {
    throw new RangeError('Ocean gravity and period must be finite and positive.');
  }
  const random = makeRng(`${seed}:ocean-wave-field:v1`);
  const dominantK = (TAU / period) ** 2 / gravity;
  const modes = [];
  let variance = 0;
  for (let i = 0; i < MODE_COUNT; i++) {
    const z = random() * 2 - 1;
    const azimuth = random() * TAU;
    const radius = Math.sqrt(Math.max(0, 1 - z * z));
    const axis = [radius * Math.cos(azimuth), radius * Math.sin(azimuth), z];
    // Let long swells travel in trains. A second crossing sea and the
    // short, less directional chop break up the ridges into moving peaks.
    // Both systems are planet-fixed so a pole crossing cannot flip the wind.
    if (storm && i > 1 && i < 10) {
      const bearing = modes[i === 4 || i === 7 ? 1 : 0].axis;
      const spread = 0.14 + 0.025 * i;
      for (let j = 0; j < 3; j++) axis[j] = bearing[j] + axis[j] * spread;
      const length = Math.hypot(...axis);
      for (let j = 0; j < 3; j++) axis[j] /= length;
    }
    const logScale = -1 + (i + random()) / MODE_COUNT * 2.8;
    // Reserve the high end of a storm spectrum for independently moving
    // 30-120 m breakers, even when the underlying swell is a kilometre long.
    const k = dominantK * Math.exp(logScale) * (storm ? 1 + Math.max(0, i - 8) * 0.56 : 1);
    const weight = Math.exp(-0.5 * (logScale / 0.8) ** 2);
    modes.push({ axis, k, omega: Math.sqrt(gravity * k), weight, phase: random() * TAU });
    variance += weight * weight * 0.5 * (1 + HARMONIC * HARMONIC);
  }
  // Hs = 4 sigma for decorrelated phases before geometric filtering. Filtering
  // removes unresolved energy; deliberately do not renormalize distant water.
  return { modes, normalization: 1 / (4 * Math.sqrt(variance)) };
}

function phaseAt({ axis, k, omega, phase }, p, seconds) {
  return modulo(k * (p.x * axis[0] + p.y * axis[1] + p.z * axis[2]) - omega * seconds + phase);
}

export function oceanWavePhases(field, center, seconds) {
  return field.modes.map((mode) => [phaseAt(mode, center, seconds), mode.weight]);
}

// Ambient Cartesian gradient in the planet's stable local frame. Consumers
// project it onto their local tangent plane when constructing a surface normal.
export function sampleOceanWaveField(field, position, seconds, {
  significantHeight = 1, footprint = 0,
} = {}) {
  const scale = Math.max(0, significantHeight) * field.normalization;
  let height = 0;
  const gradient = { x: 0, y: 0, z: 0 };
  for (let i = 0; i < field.modes.length; i++) {
    const { axis, k, weight } = field.modes[i];
    const phase = phaseAt(field.modes[i], position, seconds);
    const sn = Math.sin(phase), cs = Math.cos(phase);
    const fundamental = waveFilter(k, footprint);
    const harmonic = HARMONIC * waveFilter(2 * k, footprint);
    height += weight * sn * (fundamental + 2 * harmonic * cs);
    const slope = scale * weight * k
      * (fundamental * cs + 2 * harmonic * (2 * cs * cs - 1));
    gradient.x += axis[0] * slope;
    gradient.y += axis[1] * slope;
    gradient.z += axis[2] * slope;
  }
  // Bound harmonics of the combined train. Redistribute height from the
  // shoulders into the crown, with no change to the zero-frequency level.
  // Fade with the resolved spectrum and differentiate the same profile.
  const x = height * field.normalization;
  const t = Math.min(1, Math.max(0, (significantHeight - 8) / 30));
  const skew = 0.48 * t * t * (3 - 2 * t);
  const gain = 1 + 2 * skew * Math.max(-0.75, x);
  gradient.x *= gain;
  gradient.y *= gain;
  gradient.z *= gain;
  const parabola = x * x - Math.min(0, x + 0.75) ** 2;
  const mean = 0.0625 * waveFilter(field.modes[0].k, footprint);
  return { height: height * scale + skew * significantHeight * (parabola - mean), gradient };
}

// The draw owner supplies phases reduced on the CPU at its sampling anchor.
// relativePosition must be relative to that SAME anchor, in the same axes as
// the modes. This keeps metre-scale waves stable on million-metre planets.
export const oceanWaveGLSL = /* glsl */ `
uniform vec4 uOceanModes[12];
uniform vec2 uOceanPhases[12];
uniform float uOceanHeight;
uniform float uOceanNormalization;
float oceanWaveFilter(float k, float footprint) {
  float t = clamp((max(0.0, footprint) * k / 6.283185307179586 - 0.125) * 8.0, 0.0, 1.0);
  return 1.0 - t * t * (3.0 - 2.0 * t);
}
vec4 oceanWaveField(vec3 relativePosition, float footprint) {
  vec4 result = vec4(0.0);
  for (int i = 0; i < 12; i++) {
    vec4 mode = uOceanModes[i];
    float phase = mode.w * dot(relativePosition, mode.xyz) + uOceanPhases[i].x;
    float fundamental = oceanWaveFilter(mode.w, footprint);
    float harmonic = 0.22 * oceanWaveFilter(2.0 * mode.w, footprint);
    float sn = sin(phase);
    float cs = cos(phase);
    float height = sn * (fundamental + 2.0 * harmonic * cs);
    float slope = mode.w * (fundamental * cs + 2.0 * harmonic * (2.0 * cs * cs - 1.0));
    result += vec4(height, mode.xyz * slope) * uOceanPhases[i].y;
  }
  result *= uOceanNormalization;
  float skew = 0.48 * smoothstep(8.0, 38.0, uOceanHeight);
  float tail = min(0.0, result.x + 0.75);
  float mean = 0.0625 * oceanWaveFilter(uOceanModes[0].w, footprint);
  result.yzw *= 1.0 + 2.0 * skew * max(-0.75, result.x);
  result.x += skew * (result.x * result.x - tail * tail - mean);
  return result * max(0.0, uOceanHeight);
}
`;
