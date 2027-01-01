// What is known at the dispatch desk of A01 and shown there: whose ship lies here,
// where the ship is bound, what has come in on Farshore, the times on the slopes,
// and the pictures that hang on its walls. The game tells it; the room, once it is loaded, shows it.
const state = { name: '', to: '', news: 0, late: false, runs: null, pictures: {} };
let live = null;

export const office = {
  state,
  /** Something of it has changed. Only what is new is drawn. */
  tell(patch) {
    const changed = Object.keys(patch).filter((key) => (typeof patch[key] === 'object' ? JSON.stringify(patch[key]) !== JSON.stringify(state[key]) : patch[key] !== state[key]));
    if (!changed.length) return; Object.assign(state, patch); if (!live) return;
    if (changed.some((key) => key !== 'pictures' && key !== 'runs')) live.screens.redraw(state);
    if (changed.some((key) => key === 'pictures' || key === 'runs')) live.wall.redraw(state);
  },
  /** room: { screens, wall }, each with redraw(state). -> takes it down again. */
  attach(room) { live = room; room.screens.redraw(state); room.wall.redraw(state); return () => { if (live === room) live = null; }; },
};
