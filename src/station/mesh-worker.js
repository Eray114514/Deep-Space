import { readColumns } from './mesh-columns.js';

self.onmessage = async ({ data }) => {
  try {
    const mesh = await readColumns(data);
    self.postMessage(mesh, mesh.views);
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
