// Live controller state shared between the poller (gamepad.js) and the code
// that reads a controller as an analog device: flight thrust and attitude,
// on-foot movement, the star map cursor and the photo camera. No imports, so
// low-level modules (controls, locomotion, skydive) can read it freely.

export const pad = {
  active: false,            // a controller is the current input device
  family: 'xbox',           // glyph family of the controller in use
  context: 'flight',        // flight | foot | menu | photo | map | cinematic
  // Left / right stick after the radial dead zone, -1..1, +y = pulled back.
  move: { x: 0, y: 0 },
  look: { x: 0, y: 0 },
  lt: 0,
  rt: 0,
  // Flight attitude as a rate command (stick position = turn rate). The
  // poller writes it only while the ship can steer; `at` is its timestamp.
  steer: { x: 0, y: 0, at: -1 },
  // Default key codes the poller holds on behalf of a stick (flight W/A/S/D
  // for the state machine). Thrust reads the analog stick instead.
  stickKeys: new Set(),
  // Surfaces with their own controller handling register here.
  surfaces: {},
  flight: null,             // the SpaceControls instance, when one exists
  haptic: null,             // (kind, data) -> rumble; set by gamepad.js
};

const FRESH_MS = 160;
export function padSteerFresh(now = performance.now()) {
  return pad.active && now - pad.steer.at < FRESH_MS;
}

// Analog walk input in the convention of the touch stick: x strafe, y ahead.
export function padWalkStick() {
  if (!pad.active || pad.context !== 'foot') return null;
  return { x: pad.move.x, y: -pad.move.y };
}

export function registerPadSurface(name, surface) { pad.surfaces[name] = surface; }
