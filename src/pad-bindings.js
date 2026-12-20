// Controller layout: buttons, glyph families, and what each button does in
// flight and on foot. Gameplay code listens for the default key codes, so an
// action is "the button that holds this code"; the player rebinds actions,
// never codes, and each context keeps its own layout (A climbs in the ship and
// jumps on foot). Menus, the star map and the photo camera use fixed,
// conventional buttons (A confirm, B back) and are not rebindable.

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
export const FAMILY_NAMES = { xbox: 'Xbox', playstation: 'PlayStation', switch: 'Switch', generic: '通用手柄' };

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

// [action, default code, default button, label]
export const PAD_ACTIONS = {
  flight: [
    ['ascend', 'KeyR', 'A', '上升'],
    ['descend', 'KeyC', 'B', '下降'],
    ['interact', 'KeyF', 'X', '交互 / 起身'],
    ['view', 'KeyV', 'Y', '切换视角'],
    ['rollLeft', 'KeyQ', 'LB', '左滚转'],
    ['rollRight', 'KeyE', 'RB', '右滚转'],
    ['boost', 'ShiftLeft', 'LT', '加力（按住再按着陆 = 定高悬停）'],
    ['fire', LMB, 'RT', '开火'],
    ['pulse', 'Space', 'LS', '脉冲冲刺 / 点火起飞'],
    ['freeLook', 'KeyZ', 'RS', '按住自由视角'],
    ['cruise', 'KeyG', 'UP', '高速航行'],
    ['brake', 'KeyX', 'DOWN', '制动至停'],
    ['land', 'KeyL', 'RIGHT', '自动着陆'],
    ['radio', 'KeyN', 'LEFT', '舰载电台'],
    ['map', 'KeyM', 'VIEW', '银河星图'],
  ],
  foot: [
    ['jump', 'Space', 'A', '跳跃 / 开伞'],
    ['crouch', 'KeyC', 'B', '蹲伏 / 滑铲'],
    ['interact', 'KeyF', 'X', '交互 / 入座'],
    ['weapon', 'KeyQ', 'Y', '切换武器'],
    ['holster', 'KeyG', 'LB', '收起武器'],
    ['reload', 'KeyR', 'RB', '换弹'],
    ['aim', RMB, 'LT', '瞄准'],
    ['fire', LMB, 'RT', '开火'],
    ['sprint', 'ShiftLeft', 'LS', '奔跑'],
    ['radio', 'KeyN', 'UP', '舰载电台'],
    ['recall', 'KeyT', 'DOWN', '召回飞船'],
    ['door', 'KeyE', 'RIGHT', '开关尾舱门'],
    ['hud', 'KeyH', 'LEFT', '隐藏界面'],
    ['map', 'KeyM', 'VIEW', '银河星图'],
  ],
};
export const CONTEXT_NAMES = { flight: '驾驶', foot: '步行' };

export function defaultPadLayout(context) {
  return Object.fromEntries(PAD_ACTIONS[context].map(([action, , button]) => [action, button]));
}

// The saved layout is a diff from the defaults: { 'flight.pulse': 'RS', ... }.
export function padLayout(bindings, context) {
  const layout = defaultPadLayout(context);
  for (const [key, button] of Object.entries(bindings || {})) {
    const [ctx, action] = key.split('.');
    if (ctx === context && action in layout && ASSIGNABLE.includes(button)) layout[action] = button;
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
  return PAD_ACTIONS[context]?.find(([a]) => a === action)?.[3] || action;
}

// Default code (or mouse button) -> the button that sends it in a context.
// Prompts written for the keyboard name codes; this finds their button.
const ALIASES = {
  flight: { [RMB]: 'ShiftLeft', ShiftRight: 'ShiftLeft' },
  foot: { ShiftRight: 'ShiftLeft' },
};
export function buttonForCode(code, context, bindings) {
  const table = PAD_ACTIONS[context];
  if (!table) return null;
  const want = ALIASES[context]?.[code] ?? code;
  const row = table.find(([, c]) => c === want);
  if (!row) return null;
  return padLayout(bindings, context)[row[0]];
}
