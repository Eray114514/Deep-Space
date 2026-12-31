// The trees of a planet, grown by several threads at once while it is still far
// off. A temperate world has some eighty (./tree-species.js) and each is a tenth of a
// second's work: on the main thread the ship would hang in the air for ten seconds.
import { growOrder, planTrees, unpackTree } from './tree-species.js';
import { prepareTreeAtlas } from './tree-atlas.js';
import { materialBudget } from '../webgpu/world/material-budget.js';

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
export function raiseTrees(planet, prepareLeaves = false) {
  if (planet.flora || !nursery.spawn) return Promise.resolve();
  const known = begun.get(planet); if (known) return known.promise;
  const work = { done: false, promise: null }; begun.set(planet, work);
  const started = performance.now(), plan = planTrees(planet, planet.floraPal, { detail: nursery.detail });
  // the tall ones first: the threads then run dry together
  const waiting = plan.orders.slice().sort((a, b) => (a.stage === 'tall' ? 0 : 1) - (b.stage === 'tall' ? 0 : 1)), grown = new Map();
  work.promise = new Promise((resolve) => {
    let busy = 0;
    const finish = () => { work.done = true; planet.nursery = { plan, grown, ms: performance.now() - started }; resolve(); };
    const workers = Math.min(hands(), waiting.length);
    const depth = Math.min(3, Math.floor(waiting.length / Math.max(1, workers)));
    const hire = () => {
      const worker = nursery.spawn(), sent = [];
      busy++;
      // A landing frame can take longer than several trees. Keep two more
      // orders in flight so the worker need not wait for that frame to end.
      const fill = () => {
        while (sent.length < depth && waiting.length) {
          const order = waiting.shift();
          sent.push(order);
          worker.postMessage(order.impostor >= 0
            ? { ...order, atlasSeed: planet.intSeed | 0, firstMip: materialBudget.leafMip }
            : order);
        }
        if (!sent.length) retire();
      };
      const retire = () => {
        worker.onmessage = worker.onerror = null;
        worker.terminate();
        if (--busy === 0) {
          for (const order of waiting.splice(0)) grown.set(order.key, growOrder(order));
          finish();
        }
      };
      worker.onmessage = ({ data }) => {
        grown.set(sent.shift().key, unpackTree(data));
        fill();
      };
      worker.onerror = (event) => {
        event.preventDefault?.();
        console.warn('trees: grown on the main thread', event.message);
        const order = sent.shift();
        if (order) grown.set(order.key, growOrder(order));
        waiting.unshift(...sent);
        retire();
      };
      fill();
    };
    for (let k = workers; k > 0; k--) hire();
    if (!busy) finish();
  });
  if (prepareLeaves && nursery.detail !== 'few' && globalThis.requestIdleCallback) {
    requestIdleCallback(() => {
      if (!work.done && !planet.flora) prepareTreeAtlas(planet.intSeed | 0, plan);
    }, { timeout: 900 });
  }
  return work.promise;
}
