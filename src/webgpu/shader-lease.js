// For as long as a page holds a shader module the browser keeps all that it has
// worked out about its text: some five megabytes for each of the world's, two
// gigabytes for a landing. A pipeline that has been made has no more use for it.
// So whoever asks for a module is given a stand-in that holds the text, and the
// module itself is let go of a while after the last pipeline was made from it.
const LINGER = 6000;

// The driver takes up as many programs at once as the processor has threads, each in
// memory of its own. Where it gets none the whole graphics device is taken away. After
// that the large ones go through one by one (renderer-runtime.js); otherwise all at
// once, for on a computer with memory to spare that takes no more of it.
const LARGE = 90000;
const turns = { all: Infinity, shared: Infinity, taken: 0, waiting: [] };
export const takeTurns = (count) => { turns.all = count; };
const room = () => turns.taken < Math.min(turns.all, turns.shared);
const next = () => { while (room() && turns.waiting.length) turns.waiting.shift()(); };
const over = () => { turns.taken--; next(); };

// The threads that programs are made on are the ones the browser paints the page with. Given
// sixty at once they are taken for ten seconds, and the first button or caption that needs a
// brush of its own holds up the whole picture until one is free. So where a title or a shot is
// being looked at, only this many are made at a time, large or small.
export const shareThreads = (count) => { turns.shared = count; next(); };
const inTurn = (part, make, urgent = false) => {
  if (turns.shared === Infinity && !(part?.module?.descriptor?.code.length > LARGE)) return make();
  return new Promise((resolve) => {
    const go = () => {
      turns.taken++;
      const made = make();
      made.then(over, over);
      resolve(made);
    };
    if (room()) go(); else if (urgent) turns.waiting.unshift(go); else turns.waiting.push(go);
  });
};

// How many programs the driver still owes, and when it last took or gave one. `refused`:
// those it never made, however often it was asked.
export const programsComing = { count: 0, requested: 0, at: 0, refused: [] };

// Short of memory the driver may turn one program down and yet keep the device. Whatever that
// was to draw would be missing for good: the ground itself, for one. So it is asked again when
// the others are through, and the large ones go one by one from then on. A program that is
// wrong stays wrong and is not asked for twice.
const AGAIN = [1500, 5000, 12000];
export const patience = { wait: (ms) => new Promise((go) => setTimeout(go, ms)) };
// (`refused` is told at once, that something may stand in meanwhile; `urgent` goes before the others)
const persist = async (part, { label, urgent, refused }, make) => {
  for (let i = 0; ; i++) {
    try { return await inTurn(part, make, urgent); } catch (error) {
      if (error?.reason !== 'internal') throw error;
      if (i === AGAIN.length) { programsComing.refused.push(label || 'program'); throw error; }
      takeTurns(1);
      if (!i) refused?.();
      console.warn(`${label || 'program'}: the driver could not make it, asking again:`, error.message);
      await patience.wait(AGAIN[i]);
    }
  }
};
const owed = (promise) => {
  programsComing.requested++;
  programsComing.count++; programsComing.at = performance.now();
  const came = () => { programsComing.count--; programsComing.at = performance.now(); };
  promise.then(came, came);
  return promise;
};

export function leaseShaders(device) {
  const native = {};
  for (const name of ['createShaderModule', 'createRenderPipeline', 'createRenderPipelineAsync', 'createComputePipeline', 'createComputePipelineAsync']) {
    native[name] = device[name].bind(device);
  }
  const held = new Map(); // stand-in -> the module and when it was last wanted
  let watch = 0;
  const sweep = () => {
    const now = performance.now();
    for (const [program, lease] of held) if (now - lease.at > LINGER) held.delete(program);
    watch = held.size ? setTimeout(sweep, LINGER) : 0;
  };
  const moduleOf = (program) => {
    let lease = held.get(program);
    if (!lease) held.set(program, lease = { module: native.createShaderModule(program.descriptor), at: 0 });
    lease.at = performance.now();
    if (!watch) watch = setTimeout(sweep, LINGER);
    return lease.module;
  };
  class ShaderText {
    constructor(descriptor) {
      this.descriptor = { ...descriptor }; // (some callers use one object for all of theirs)
      this.label = descriptor.label ?? '';
      moduleOf(this);
    }
    getCompilationInfo() { return moduleOf(this).getCompilationInfo(); }
  }
  const stage = (part) => (part?.module instanceof ShaderText ? { ...part, module: moduleOf(part.module) } : part);
  const render = (descriptor) => ({ ...descriptor, vertex: stage(descriptor.vertex), fragment: stage(descriptor.fragment) });
  const compute = (descriptor) => ({ ...descriptor, compute: stage(descriptor.compute) });
  device.createShaderModule = (descriptor) => new ShaderText(descriptor);
  device.createRenderPipeline = (descriptor) => native.createRenderPipeline(render(descriptor));
  device.createRenderPipelineAsync = (descriptor) => owed(persist(descriptor.vertex, descriptor, () => native.createRenderPipelineAsync(render(descriptor))));
  device.createComputePipeline = (descriptor) => native.createComputePipeline(compute(descriptor));
  device.createComputePipelineAsync = (descriptor) => owed(persist(descriptor.compute, descriptor, () => native.createComputePipelineAsync(compute(descriptor))));
  return held;
}
