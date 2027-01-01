// :hover and :active for the drawn pointer (soft-pointer.js). The browser keeps
// both to itself: events a script sends light nothing up, and while the mouse is
// locked its own hover stays where the mouse was locked. So every rule that asks
// for them is made to take an attribute as well, and to pass over what is only
// under the browser's own pointer. The weight of a selector stays what it was.

const OVER = 'data-over', PRESS = 'data-press', UNDER = 'data-under';
const STATE = /(?<!::[\w-]+)(?<![\\:]):(hover|active)(?![\w-])/g;
const own = (state) => `:is(:${state}:where(:not([${UNDER}])), [${state === 'hover' ? OVER : PRESS}])`;
const read = new WeakSet(), marked = { [OVER]: new Set(), [PRESS]: new Set(), [UNDER]: new Set() };

function rewrite(rules) {
  for (const rule of rules) {
    if (rule.styleSheet) adopt(rule.styleSheet);
    const selector = rule.selectorText;
    if (selector?.includes(':hover') || selector?.includes(':active')) rule.selectorText = selector.replace(STATE, (_, state) => own(state));
    if (rule.cssRules?.length) rewrite(rule.cssRules);
  }
}

function adopt(sheet) {
  if (read.has(sheet)) return;
  let rules; try { rules = sheet.cssRules; } catch { /* another site's */ }
  read.add(sheet);
  if (rules) rewrite(rules);
}

/** Every style sheet of the page that has not been seen to yet. */
export function adoptSheets() {
  for (const sheet of document.styleSheets) adopt(sheet);
  for (const sheet of document.adoptedStyleSheets ?? []) adopt(sheet);
}

function mark(name, elements) {
  const now = new Set(elements), was = marked[name];
  for (const el of was) if (!now.has(el)) el.removeAttribute(name);
  for (const el of now) if (!was.has(el)) el.setAttribute(name, '');
  marked[name] = now;
}

// A label lights its control up too.
const withControl = (line) => { const control = line.find((el) => el.localName === 'label')?.control; return control ? [...line, control] : line; };

/** What the pointer is over: an element and all it lies in. */
export const markOver = (line) => mark(OVER, withControl(line));
/** What is held down. */
export const markPress = (line) => mark(PRESS, withControl(line));
/** What the browser still takes for hovered. */
export const markUnder = (on) => mark(UNDER, on ? document.querySelectorAll(':hover') : []);
