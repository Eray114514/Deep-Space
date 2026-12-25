// The ground at the foot of a tuft: heaped up round it by a finger's breadth, with a
// tail of sand to its lee where the wind is what lays the ground, and strewn with what
// the plant has dropped. Where the tufts stand is known already: the chart of their
// contact (vegetation/woodland-floor.js) is stamped from the same seeds they are
// planted by, a texel to three centimetres, out to eight metres from the walker.
//
// No chance is asked for and nothing is searched: a place costs one look at that
// chart, and where there is something the slope of it four more.
export const TUFT_WGSL = /* wgsl */`
const TUFT_HIGH = 0.016;    // metres, in the middle of one
var<private> gTuftAt: vec2f; var<private> gTuftX: vec2f; var<private> gTuftY: vec2f;   // where on that chart, and a metre along the scans' on it
var<private> gTuftOn: f32 = 0.0;
fn tuftFind(here: vec3f, away: f32) {
  if (away > 7.8 || dot(U.uFloorU.xyz, U.uFloorU.xyz) == 0.0) { return; }
  gTuftAt = vec2f(dot(vec4f(here, 1.0), U.uFloorU), dot(vec4f(here, 1.0), U.uFloorV)); let off_ = abs(gTuftAt - U.uFloorCentre);
  gTuftX = vec2f(dot(U.uScanFrame[0], U.uFloorU.xyz), dot(U.uScanFrame[0], U.uFloorV.xyz)); gTuftY = vec2f(dot(U.uScanFrame[1], U.uFloorU.xyz), dot(U.uScanFrame[1], U.uFloorV.xyz));
  gTuftOn = (1.0 - smoothstep(4.5, 7.8, away)) * (1.0 - smoothstep(0.49, 0.5, max(off_.x, off_.y)));
}
// How much of a tuft is there, so many metres along the chart of the scans
fn tuftTap(o: vec2f) -> f32 { return textureSampleLevel(uFloorContact, uFloorContactSampler, gTuftAt + gTuftX * o.x + gTuftY * o.y, 0.0).r; }
fn tuftHeap(o: vec2f, lee: vec2f) -> f32 {
  let c = tuftTap(o); if (lee.x == 0.0 && lee.y == 0.0) { return c; }
  return max(c, max(0.62 * tuftTap(o - lee * 0.075), 0.34 * tuftTap(o - lee * 0.15)));
}
// Metres it climbs in one. (Over six centimetres: within less the texels of the chart would show as facets.)
fn tuftSlope(o: vec2f, lee: vec2f) -> vec2f {
  let e = 0.030; return vec2f(tuftHeap(o + vec2f(e, 0.0), lee) - tuftHeap(o - vec2f(e, 0.0), lee), tuftHeap(o + vec2f(0.0, e), lee) - tuftHeap(o - vec2f(0.0, e), lee)) * (TUFT_HIGH * gTuftOn / (2.0 * e));
}
`;
