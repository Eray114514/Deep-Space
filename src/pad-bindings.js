// Controller layout: buttons, glyph families, and what each button does in
// flight and on foot. Gameplay code listens for the default key codes, so an
// action is "the button that holds this code"; the player rebinds actions,
// never codes, and each context keeps its own layout (A climbs in the ship and
// jumps on foot). Menus, the star map and the photo camera use fixed,
// conventional buttons (A confirm, B back) and are not rebindable.

import { t } from './i18n/index.js';

// Standard Gamepad mapping, by button index.
export const BUTTONS = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'VIEW', 'MENU', 'LS', 'RS', 'UP', 'DOWN', 'LEFT', 'RIGHT', 'HOME'];
export const BUTTON_INDEX = Object.fromEntries(BUTTONS.map((name, i) => [name, i]));
// Buttons a player may assign. MENU pauses and HOME belongs to the browser.
export const ASSIGNABLE = BUTTONS.filter((b) => b !== 'MENU' && b !== 'HOME');

// Printed labels per controller family. Chrome reports every family in the
// standard (positional) layout, so the bottom face button is always index 0.
const LABELS = {
  xbox: { A: 'A', B: 'B', X: 'X', Y: 'Y', LB: 'LB', RB: 'RB', LT: 'LT', RT: 'RT', VIEW: 'VIEW', MENU: 'MENU', LS: 'LS', RS: 'RS' },
  playstation: { A: '✕', B: '○', X: '□', Y: '△', LB: 'L1', RB: 'R1', LT: 'L2', RT: 'R2', VIEW: 'CREATE', MENU: 'OPTIONS', LS: 'L3', RS: 'R3' },
  switch: { A: 'B', B: 'A', X: 'Y', Y: 'X', LB: 'L', RB: 'R', LT: 'ZL', RT: 'ZR', VIEW: '−', MENU: '+', LS: 'LS', RS: 'RS' },
};
const DPAD = { UP: '↑', DOWN: '↓', LEFT: '←', RIGHT: '→', HOME: 'HOME' };
export const familyName = (family) => ({ xbox: 'Xbox', playstation: 'PlayStation', switch: 'Switch' })[family] || t('pad.family.generic');

export function familyOf(id = '') {
  const s = id.toLowerCase();
  if (/045e|xbox|xinput|x-box/.test(s)) return 'xbox';
  if (/054c|playstation|dualsense|dualshock|wireless controller/.test(s)) return 'playstation';
  if (/057e|nintendo|pro controller|joy-con/.test(s)) return 'switch';
  return 'generic';
}

export function buttonLabel(button, family = 'xbox') {
  return DPAD[button] || (LABELS[family] || LABELS.xbox)[button] || button;
}

// The shape a glyph is drawn in.
export function buttonShape(button) {
  if (['A', 'B', 'X', 'Y'].includes(button)) return 'face';
  if (button === 'LS' || button === 'RS' || button === 'L' || button === 'R') return 'stick';
  if (DPAD[button] && button !== 'HOME') return 'dpad';
  if (button === 'LT' || button === 'RT') return 'trigger';
  if (button === 'VIEW' || button === 'MENU') return 'system';
  return 'shoulder';
}

// Mouse buttons travel as numbers through the same code slot.
export const LMB = 0;
export const RMB = 2;

// [action, default code, default button]; names are under pad.action.*. Every assignable button
// does exactly one thing per context. Codes that are not keys: WHEEL opens
// the quick wheel, SWAP returns to the previous weapon. The flight throttle
// and reverse are analog on a trigger and full on any other button.
export const WHEEL = 'PadWheel';
export const SWAP = 'PadSwap';
export const ANALOG_ACTIONS = new Set(['flight.throttle', 'flight.reverse', 'rover.throttle', 'rover.reverse']);
// Default codes the quick wheel also offers (pad-wheel-items.js): a prompt
// for one with no button of its own names the wheel button.
export const WHEEL_CODES = new Set(['KeyT', 'KeyY', 'KeyE', 'KeyM', 'KeyN', 'KeyK', 'KeyP', 'KeyH', 'KeyG', 'KeyX', 'KeyV',
  'KeyL', 'KeyB', 'BracketLeft', 'BracketRight', 'Backspace', 'Tab']);
export const PAD_ACTIONS = {
  flight: [
    ['throttle', 'KeyW', 'RT'],
    ['reverse', 'KeyS', 'LT'],
    ['fire', LMB, 'RB'],
    ['freeLook', 'KeyZ', 'RS'],
    ['interact', 'KeyF', 'A'],
    ['pulse', 'Space', 'Y'],
    ['land', 'KeyL', 'X'],
    ['view', 'KeyV', 'B'],
    ['cruise', 'KeyG', 'LS'],
    ['photo', 'KeyP', 'UP'],
    ['brake', 'KeyX', 'DOWN'],
    ['radio', 'KeyN', 'LEFT'],
    ['radioNext', 'BracketRight', 'RIGHT'],
    ['map', 'KeyM', 'VIEW'],
    ['wheel', WHEEL, 'LB'],
  ],
  foot: [
    ['interact', 'KeyF', 'A'],
    ['jump', 'Space', 'Y'],
    ['crouch', 'KeyC', 'B'],
    ['reload', 'KeyR', 'X'],
    ['grenade', 'KeyQ', 'RB'],
    ['aim', RMB, 'LT'],
    ['fire', LMB, 'RT'],
    ['sprint', 'ShiftLeft', 'LS'],
    ['swap', SWAP, 'RS'],
    ['recall', 'KeyT', 'UP'],
    ['holster', 'KeyG', 'DOWN'],
    ['door', 'KeyE', 'LEFT'],
    ['hud', 'KeyH', 'RIGHT'],
    ['map', 'KeyM', 'VIEW'],
    ['wheel', WHEEL, 'LB'],
  ],
};

// What is ridden, or held in both hands, has a table of its own. An action that is also done on foot or
// in flight names it last, and stays on whatever button the player has that on:
// a hand that knows one of them knows them all.
export const PAD_RIDES = {
  board: [
    ['view', 'KeyV', 'B', 'flight.view'],
    ['jump', 'Space', 'Y', 'foot.jump'],
    ['off', 'KeyF', 'A', 'foot.interact'],
    ['map', 'KeyM', 'VIEW', 'foot.map'],
    ['wheel', WHEEL, 'LB', 'foot.wheel'],
    ['top', 'KeyR', 'X'],
    ['race', 'KeyG', 'UP'],
    ['jets', 'ShiftLeft', 'RT'],
    ['brake', 'KeyS', 'LT'],
  ],
  // A bicycle with jets (src/surface/ibex/run.js): the same, wherever it is the same thing
  bike: [
    ['view', 'KeyV', 'B', 'flight.view'],
    ['jump', 'Space', 'Y', 'foot.jump'],
    ['off', 'KeyF', 'A', 'foot.interact'],
    ['map', 'KeyM', 'VIEW', 'foot.map'],
    ['wheel', WHEEL, 'LB', 'foot.wheel'],
    ['top', 'KeyR', 'X'],
    ['race', 'KeyG', 'UP'],
    ['jets', 'ShiftLeft', 'RT'],
    ['brake', 'KeyS', 'LT'],
  ],
  // The camera (src/field-camera.js): the triggers do what they do with a gun, and the cross
  // turns its rings, or goes through the pictures while one is up.
  camera: [
    ['shoot', LMB, 'RT', 'foot.fire'],
    ['closer', RMB, 'LT', 'foot.aim'],
    ['jump', 'Space', 'Y', 'foot.jump'],
    ['crouch', 'KeyC', 'B', 'foot.crouch'],
    ['sprint', 'ShiftLeft', 'LS', 'foot.sprint'],
    ['away', 'KeyF', 'A', 'foot.interact'],
    ['pictures', 'KeyR', 'X', 'foot.reload'],
    ['map', 'KeyM', 'VIEW', 'foot.map'],
    ['wheel', WHEEL, 'LB', 'foot.wheel'],
    ['longer', 'Equal', 'UP'],
    ['wider', 'Minus', 'DOWN'],
    ['darker', 'KeyQ', 'LEFT'],
    ['brighter', 'KeyE', 'RIGHT'],
    ['free', 'KeyV', 'RS'],
    ['discard', 'Backspace', 'RB'],
  ],
  rover: [
    ['throttle', 'KeyW', 'RT', 'flight.throttle'],
    ['reverse', 'KeyS', 'LT', 'flight.reverse'],
    ['view', 'KeyV', 'B', 'flight.view'],
    ['radio', 'KeyN', 'LEFT', 'flight.radio'],
    ['radioNext', 'BracketRight', 'RIGHT', 'flight.radioNext'],
    ['leave', 'KeyF', 'A', 'foot.interact'],
    ['sprint', 'ShiftLeft', 'LS', 'foot.sprint'],
    ['recall', 'KeyT', 'UP', 'foot.recall'],
    ['map', 'KeyM', 'VIEW', 'foot.map'],
    ['wheel', WHEEL, 'LB', 'foot.wheel'],
    ['lamps', 'KeyL', 'X'],
    ['handbrake', 'Space', 'RB'],
    ['hud', 'KeyH', 'DOWN'],
    ['resetView', 'Backspace', 'RS'],
  ],
};
export const padTable = (context) => PAD_ACTIONS[context] ?? PAD_RIDES[context] ?? null;

// Whole-layout presets. "standard": A is confirm and interact everywhere,
// Y (the top button) jumps. "classic": A jumps, X interacts and, with
// nothing to interact with, reloads.
export const PAD_PRESETS = {
  standard: { get label() { return t('pad.preset.standard'); }, bindings: {}, interactReload: false },
  classic: {
    get label() { return t('pad.preset.classic'); },
    bindings: {
      'foot.jump': 'A', 'foot.interact': 'X', 'foot.swap': 'Y', 'foot.reload': 'RS',
      'flight.pulse': 'A', 'flight.interact': 'Y',
    },
    interactReload: true,
  },
};
export function presetOf(bindings) {
  const want = JSON.stringify(Object.entries(bindings || {}).sort());
  for (const [id, preset] of Object.entries(PAD_PRESETS)) {
    if (JSON.stringify(Object.entries(preset.bindings).sort()) === want) return id;
  }
  return 'custom';
}
export function defaultPadLayout(context) {
  return Object.fromEntries(padTable(context).map(([action, , button]) => [action, button]));
}

// The saved layout is a diff from the defaults: { 'flight.pulse': 'RS', ... }.
// Each entry is applied as a swap, so a stale or partial diff (an older
// layout's actions) can never put two actions on one button.
export function padLayout(bindings, context) {
  const layout = defaultPadLayout(context);
  const wanted = PAD_RIDES[context]
    ? PAD_RIDES[context].filter((row) => row[3]).map(([action, , , like]) => { const [ctx, same] = like.split('.'); return [context + '.' + action, padLayout(bindings, ctx)[same]]; })
    : Object.entries(bindings || {});
  for (const [key, button] of wanted) {
    const [ctx, action] = key.split('.');
    if (ctx !== context || !(action in layout) || !ASSIGNABLE.includes(button)) continue;
    const holder = Object.keys(layout).find((a) => a !== action && layout[a] === button);
    if (holder) layout[holder] = layout[action];
    layout[action] = button;
  }
  return layout;
}

// Assign button to action; the action that held it takes the button the
// first one leaves, so no button does two things and none is lost.
export function rebindPad(bindings, context, action, button) {
  const layout = padLayout(bindings, context);
  const previous = layout[action];
  if (previous === button) return { bindings: { ...bindings }, swapped: null };
  const holder = Object.keys(layout).find((a) => a !== action && layout[a] === button) || null;
  layout[action] = button;
  if (holder) layout[holder] = previous;
  const defaults = defaultPadLayout(context);
  const next = Object.fromEntries(Object.entries(bindings || {}).filter(([key]) => !key.startsWith(context + '.')));
  for (const [a, b] of Object.entries(layout)) if (defaults[a] !== b) next[context + '.' + a] = b;
  return { bindings: next, swapped: holder };
}

export function actionLabel(context, action) {
  return PAD_ACTIONS[context]?.some(([a]) => a === action) ? t(`pad.action.${context}.${action}`) : action;
}

// Default code (or mouse button) -> the button that sends it in a context.
// Prompts written for the keyboard name codes; this finds their button.
const ALIASES = {
  flight: { [RMB]: 'KeyW', ShiftLeft: 'KeyW', ShiftRight: 'KeyW' },      // (the map button is the ship's chart: the wrist is on the wheel)
  foot: { ShiftRight: 'ShiftLeft', ControlLeft: 'KeyC', Tab: 'KeyM' },
  board: { ShiftRight: 'ShiftLeft', Tab: 'KeyM' },
  bike: { ShiftRight: 'ShiftLeft', [RMB]: 'ShiftLeft', Tab: 'KeyM' },
  rover: { ShiftRight: 'ShiftLeft', Tab: 'KeyM' },
};
export function buttonForCode(code, context, bindings) {
  const table = padTable(context);
  if (!table) return null;
  const want = ALIASES[context]?.[code] ?? code;
  const row = table.find(([, c]) => c === want);
  if (!row) return null;
  return padLayout(bindings, context)[row[0]];
}
