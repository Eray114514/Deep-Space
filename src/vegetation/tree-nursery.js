// The trees of a planet, grown by several threads at once while it is still far
// off. A temperate world has some eighty (./tree-species.js) and each is a tenth of a
// second's work: on the main thread the ship would hang in the air for ten seconds.
import { growOrder, planTrees, unpackTree } from './tree-species.js';

const hands = () => Math.min(5, Math.max(1, Math.floor((globalThis.navigator?.hardwareConcurrency || 4) / 4)));
const begun = new WeakMap();   // planet -> { done, promise }

// How much of the roster the field asks for: 'full', 'lean', or 'few' where only the
// first trees are wanted (the renderer that plants them on the processor)
export const nursery = { detail: 'few', spawn: typeof Worker === 'undefined' ? null
  : () => new Worker(new URL('./tree-nursery-worker.js', import.meta.url), { type: 'module' }) };

/** Whether a planet's trees are grown; if not, that is begun. */
export function treesGrown(planet) {
  if (planet.flora) return true;
  const work = begun.get(planet);
  if (!work) raiseTrees(planet);
  return !nursery.spawn || Boolean(begun.get(planet)?.done);
}

/** Resolves once a planet's trees are grown. They wait on the planet for buildFlora. */
export function raiseTrees(planet) {
  if (planet.flora || !nursery.spawn) return Promise.resolve();
  const known = begun.get(planet); if (known) return known.promise;
  const work = { done: false, promise: null }; begun.set(planet, work);
  const started = performance.now(), plan = planTrees(planet, planet.floraPal, { detail: nursery.detail });
  // the tall ones first: the threads then run dry together
  const waiting = plan.orders.slice().sort((a, b) => (a.stage === 'tall' ? 0 : 1) - (b.stage === 'tall' ? 0 : 1)), grown = new Map();
  work.promise = new Promise((resolve) => {
    let busy = 0;
    const finish = () => { work.done = true; planet.nursery = { plan, grown, ms: performance.now() - started }; resolve(); };
    const hire = () => {
      const worker = nursery.spawn(); let order = null; busy++;
      const next = () => {
        order = waiting.shift() ?? null;
        if (order) { worker.postMessage(order); return; }
        worker.terminate(); if (--busy === 0) finish();
      };
      worker.onmessage = ({ data }) => { grown.set(order.key, unpackTree(data)); next(); };
      // what a thread cannot do is done here
      worker.onerror = (event) => { event.preventDefault?.(); console.warn('trees: grown on the main thread', event.message); if (order) grown.set(order.key, growOrder(order)); order = null; worker.terminate(); if (--busy === 0) { for (const left of waiting.splice(0)) grown.set(left.key, growOrder(left)); finish(); } };
      next();
    };
    for (let k = Math.min(hands(), waiting.length); k > 0; k--) hire();
    if (!busy) finish();
  });
  return work.promise;
}
