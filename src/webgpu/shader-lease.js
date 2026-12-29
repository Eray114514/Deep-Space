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
const turns = { all: Infinity, taken: 0, waiting: [] };
export const takeTurns = (count) => { turns.all = count; };
const over = () => {
  turns.taken--;
  while (turns.taken < turns.all && turns.waiting.length) turns.waiting.shift()();
};
const inTurn = (part, make) => {
  if (!(part?.module?.descriptor?.code.length > LARGE)) return make();
  return new Promise((resolve) => {
    const go = () => {
      turns.taken++;
      const made = make();
      made.then(over, over);
      resolve(made);
    };
    if (turns.taken < turns.all) go(); else turns.waiting.push(go);
  });
};

// How many programs the driver still owes, and when it last took or gave one.
export const programsComing = { count: 0, requested: 0, at: 0 };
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
  device.createRenderPipelineAsync = (descriptor) => owed(inTurn(descriptor.vertex, () => native.createRenderPipelineAsync(render(descriptor))));
  device.createComputePipeline = (descriptor) => native.createComputePipeline(compute(descriptor));
  device.createComputePipelineAsync = (descriptor) => owed(inTurn(descriptor.compute, () => native.createComputePipelineAsync(compute(descriptor))));
  return held;
}
