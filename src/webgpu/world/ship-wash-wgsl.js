// What a ship does to a plant, in the plants' own shaders: the wind it drives
// along the ground, the room there is under its hull, and the three feet it
// stood on. The texture is that of src/vegetation/wash-field.js, the slots are
// those of src/vegetation/disturbance.js.
import { SCAR_CAP, WASH_SLOT, HULL_SLOT } from '../../vegetation/disturbance.js';
import { BESIDE, WASH_SIDE, LEAN_CELL, HULL_CELL } from '../../vegetation/wash-field.js';
import { GEAR_PADS, RAMP_HINGE, RAMP_HALF } from '../../vegetation/ship-hull-shape.js';

const HALF = WASH_SIDE / 2, EDGE = HALF * LEAN_CELL, UNDER = HALF * HULL_CELL, f = (x) => { const s = String(+x.toFixed(4)); return /[.e]/.test(s) ? s : s + '.0'; };

// Needs U (uDistPos, uDistData, uDistFwd, uDistRight, uScarCount, uTime) and the texture uDistTerrain.
export const SHIP_WASH_WGSL = /* wgsl */`
struct ShipWash {
  way: vec3f, lean: f32,   // where it leans before the wind, level, and how far (radians) at its top
  shake: f32,              // 0..1, how hard it is shaken
  press: f32,              // 0..1, under a foot of the landing gear
  bowed: f32,              // 0..1, woody growth that a hull has stood on
  under: f32,              // 1 where there may be a hull over it
  aside: vec3f,            // which side of the ship it is on
}
fn washLean(i: vec2i) -> vec3f { return textureLoad(uDistTerrain, clamp(i, vec2i(0), vec2i(${WASH_SIDE - 1})), 0).xyz; }
fn shipWash(root: vec3f, own: f32) -> ShipWash {
  var w = ShipWash(vec3f(1.0, 0.0, 0.0), 0.0, 0.0, 0.0, 0.0, 0.0, vec3f(0.0));
  if (U.uDistPos[${WASH_SLOT}].w > 0.5) {
    let off = root - U.uDistPos[${WASH_SLOT}].xyz;
    let at = vec2f(dot(off, U.uDistRight[${WASH_SLOT}].xyz), dot(off, U.uDistFwd[${WASH_SLOT}].xyz));
    let far = max(abs(at.x), abs(at.y));
    if (far < ${f(EDGE)}) {
      // (each stem asks a little beside its place, or the patches would show)
      let p = at / ${f(LEAN_CELL)} + ${f(HALF - 0.5)} + 0.9 * (vec2f(own, fract(own * 7.13)) - 0.5);
      let i = vec2i(floor(p)); let t = fract(p);
      let here = mix(mix(washLean(i), washLean(i + vec2i(1, 0)), t.x), mix(washLean(i + vec2i(0, 1)), washLean(i + vec2i(1, 1)), t.x), t.y)
        * (1.0 - smoothstep(${f(EDGE * 0.74)}, ${f(EDGE * 0.97)}, far));
      let over = U.uDistRight[${WASH_SLOT}].xyz * here.x + U.uDistFwd[${WASH_SLOT}].xyz * here.y;
      let lean = length(over);
      if (lean > 1e-4) { w.way = over / lean; w.lean = min(lean, 1.5); }
      w.shake = here.z;
    }
  }
  let hull = U.uDistData[${HULL_SLOT}];
  if (U.uDistPos[${HULL_SLOT}].w > 0.5 && hull.x < 30.0) {
    let off = root - U.uDistPos[${HULL_SLOT}].xyz;
    if (dot(off, off) < ${f(1.7 * UNDER * UNDER)}) { w.under = 1.0; w.aside = U.uDistRight[${HULL_SLOT}].xyz * select(-1.0, 1.0, dot(off, U.uDistRight[${HULL_SLOT}].xyz) + 0.8 * (own - 0.5) > 0.0); }
  }
  for (var i = 0; i < U.uScarCount; i++) {
    let off = root - U.uDistPos[i].xyz;
    if (dot(off, off) > 700.0 || U.uDistRight[i].w < 0.5) { continue; }
    // (not before the ship that is coming down has come down)
    let there = U.uDistPos[i].xyz - U.uDistPos[${HULL_SLOT}].xyz;
    if (U.uDistPos[${HULL_SLOT}].w > 0.5 && hull.w < 0.5 && dot(there, there) < 25.0) { continue; }
    let at = vec2f(dot(off, U.uDistRight[i].xyz), -dot(off, U.uDistFwd[i].xyz));
    let foot = min(distance(at, vec2f(${GEAR_PADS[0].map(f).join(', ')})), distance(vec2f(abs(at.x), at.y), vec2f(${GEAR_PADS[1].map(f).join(', ')})));
    w.press = max(w.press, 1.0 - smoothstep(0.40, 0.85, foot));
    let half = mix(mix(3.4, 6.0, smoothstep(-20.0, -10.0, at.y)), 8.6, smoothstep(-8.5, -3.5, at.y));
    let stood = (1.0 - smoothstep(half - 1.6, half + 0.2, abs(at.x))) * smoothstep(-20.5, -18.0, at.y) * (1.0 - smoothstep(17.0, 19.5, at.y));
    if (stood > w.bowed) { w.bowed = stood; w.aside = U.uDistRight[i].xyz * select(-1.0, 1.0, at.x + 0.8 * (own - 0.5) > 0.0); }
  }
  return w;
}
fn washTouches(w: ShipWash) -> bool { return w.lean > 1e-3 || w.shake > 1e-3 || w.press > 1e-3 || w.bowed > 1e-3 || w.under > 0.5; }
// Metres of air from a place on the ground up to the hull or the ramp over it. Beside them
// that goes up as a slope does, never in a step: what is on two sides of a step is torn.
fn hullLow(i: vec2i) -> f32 { return textureLoad(uDistTerrain, clamp(i, vec2i(0), vec2i(${WASH_SIDE - 1})) + vec2i(${WASH_SIDE}, 0), 0).x; }
fn shipRoom(place: vec3f) -> f32 {
  let hull = U.uDistData[${HULL_SLOT}];   // how far over its place it is; the lip of the ramp, height and distance aft; whether it has stood there
  let right = U.uDistRight[${HULL_SLOT}].xyz; let aft = U.uDistFwd[${HULL_SLOT}].xyz; let off = place - U.uDistPos[${HULL_SLOT}].xyz;
  let at = vec3f(dot(off, right), dot(off, cross(aft, right)), dot(off, aft));
  let p = at.xz / ${f(HULL_CELL)} + ${f(HALF - 0.5)}; let i = vec2i(floor(p)); let t = fract(p);
  var low = mix(mix(hullLow(i), hullLow(i + vec2i(1, 0)), t.x), mix(hullLow(i + vec2i(0, 1)), hullLow(i + vec2i(1, 1)), t.x), t.y)
    + 90.0 * smoothstep(${f(UNDER - 2.5)}, ${f(UNDER)}, max(abs(at.x), abs(at.z)));
  // (what reaches out from under the ramp comes up beside it)
  let beside = max(abs(at.x) - ${f(RAMP_HALF)}, max(${f(RAMP_HINGE[1])} - at.z, at.z - hull.z));
  low = min(low, mix(${f(RAMP_HINGE[0])}, hull.y, saturate((at.z - ${f(RAMP_HINGE[1])}) / max(hull.z - ${f(RAMP_HINGE[1])}, 0.1))) - 0.12 + ${f(BESIDE)} * max(beside, 0.0));
  return max(low - at.y + hull.x, 0.03);
}
// The height a stem keeps that would reach \`high\` metres, where there are \`room\`.
fn washRoom(high: f32, room: f32) -> f32 { return room * tanh(min(high / room, 9.0)); }
`;
