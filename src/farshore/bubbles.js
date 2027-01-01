// How a line comes up in a talk. Whoever is writing shows three dots first; what they wrote
// grows out of those, and then can be read. One's own goes up from where it was pressed.
const OUT = 'cubic-bezier(.2, .86, .24, 1)', still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function dots(e) { for (let n = 0; n < 3; n++) e.append(document.createElement('i')); return e; }

/** was: { width, height } of the dots it takes the place of, or null. flow: called as it grows, for whatever has to keep up. */
export function unfold(bubble, was, flow = null) {
  if (still()) return; const { width, height } = bubble.getBoundingClientRect(), inner = [...bubble.children]; if (!width) return;
  // (the words are laid out as they will be, whatever room there is for them yet)
  for (const wide of inner.map((e) => e.getBoundingClientRect().width)) inner[inner.findIndex((e) => !e.style.width)].style.width = `${Math.ceil(wide)}px`;
  for (const e of inner) { e.animate([{ opacity: 0 }, { opacity: 0, offset: .34 }, { opacity: 1 }], { duration: 380, easing: 'ease-out' }); }
  const from = was ?? { width: Math.min(width, 62), height: Math.min(height, 40) }; bubble.style.overflow = 'hidden';
  const grows = bubble.animate([{ width: `${from.width}px`, height: `${from.height}px` }, { width: `${width}px`, height: `${height}px` }], { duration: 300, easing: OUT });
  const follow = () => { if (grows.playState !== 'running') return; flow?.(); requestAnimationFrame(follow); }; follow();
  const done = () => { bubble.style.overflow = ''; for (const e of inner) e.style.width = ''; flow?.(); }; grows.finished.then(done, done);
}
/** The same for a pane of glass, which has to keep its size while it opens (see liquid-glass.js): it is uncovered from the
 *  corner it hangs by, and the others make room. */
export function uncover(pane, was, others = []) {
  if (still() || !pane.offsetWidth) return; const width = pane.offsetWidth, height = pane.offsetHeight, { borderRadius } = getComputedStyle(pane), options = { duration: 320, easing: OUT };
  pane.animate([{ clipPath: `inset(${Math.max(0, height - was.height)}px ${Math.max(0, width - was.width)}px 0 0 round ${borderRadius})` }, { clipPath: `inset(0 0 0 0 round ${borderRadius})` }], options);
  for (const e of pane.children) e.animate([{ opacity: 0 }, { opacity: 0, offset: .3 }, { opacity: 1 }], { duration: 400, easing: 'ease-out' }); for (const e of others) e.animate([{ transform: `translateY(${height - was.height}px)` }, { transform: 'none' }], options);
}
/** The dots themselves, the moment somebody begins. */
export function begin(bubble) { if (!still()) bubble.animate([{ transform: 'translateY(7px) scale(.5)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 240, easing: OUT }); }
/** from: the rectangle of the button it was said with. */
export function sent(bubble, from) {
  if (still() || !from) return; const to = bubble.getBoundingClientRect(); if (!to.width) return;
  bubble.animate([{ transform: `translate(${from.right - to.right}px, ${from.bottom - to.bottom}px) scale(${Math.min(1.25, from.width / to.width)}, ${Math.min(1.25, from.height / to.height)})` }, { transform: 'none' }], { duration: 360, easing: OUT });
}
