// The same builders serve the synchronous geometry tools and a loading
// page. Only the latter should give input and painting time between batches.
export function finishAssembly(steps) {
  let step;
  do { step = steps.next(); } while (!step.done);
  return step.value;
}

export async function stageAssembly(steps) {
  for (;;) {
    await (globalThis.scheduler?.yield?.() ?? new Promise(resolve => setTimeout(resolve, 0)));
    const until = performance.now() + 10;
    do {
      const step = steps.next();
      if (step.done) return step.value;
    } while (performance.now() < until);
  }
}
