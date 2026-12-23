// Draws the maps of single leaves (./procgen/leaf-form.js) off the main thread.
import { drawLeafForm } from './procgen/leaf-form.js';

self.onmessage = ({ data: { kind, individual } }) => {
  try {
    const { relief, tint } = drawLeafForm(kind, individual);
    self.postMessage({ kind, individual, relief, tint }, [relief.buffer, tint.buffer]);
  } catch (error) {
    self.postMessage({ kind, individual, error: String(error?.message || error) });
  }
};
