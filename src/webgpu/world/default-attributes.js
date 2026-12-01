// WebGLBindingStates calls vertexAttrib{1,2,3,4}fv for each missing named
// shader input. Generic attribute lanes default to (0,0,0,1).
export function constantVertexFields(material, attributes) {
  const count = attributes.length;
  const snapshots = new WeakMap();
  const source = {};
  const fields = [];
  return {
    source,
    field(name, location, input) {
      fields.push({ name, location, type: input.type });
      return { source, arrayStride: 0, offset: location * 16, format: input.type + '32x4', stepMode: 'vertex' };
    },
    forDraw(key) {
      let entry = snapshots.get(key);
      if (!entry) {
        const array = new Uint32Array(count * 4);
        const views = { float: new Float32Array(array.buffer), sint: new Int32Array(array.buffer), uint: array };
        entry = { array, views, count: 1, version: 0 };
        snapshots.set(key, entry);
      }
      const { array, views } = entry;
      let changed = false;
      for (const { name, location, type } of fields) {
        const view = views[type];
        const values = material.defaultAttributeValues?.[name];
        const start = location * 4;
        for (let lane = 0; lane < 4; lane++) {
          const i = start + lane, previous = array[i];
          view[i] = values?.[lane] ?? Number(lane === 3);
          if (array[i] !== previous) changed = true;
        }
      }
      if (changed) entry.version++;
      return entry;
    },
  };
}
