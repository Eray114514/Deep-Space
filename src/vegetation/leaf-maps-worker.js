// Draws the maps of single leaves (./procgen/leaf-form.js) off the main thread,
// and grows the sprigs that wear them (./procgen/leaf-sprig.js).
import { drawLeafForm } from './procgen/leaf-form.js';
import { packSprig } from './procgen/leaf-sprig.js';

self.onmessage = ({ data: { kind, individual, size, sprig } }) => {
  try {
    if (sprig) {
      const mesh = packSprig(kind, sprig.variant, sprig.level);
      self.postMessage({ kind, sprig, mesh }, Object.values(mesh).map((array) => array.buffer));
      return;
    }
    const { relief, tint } = drawLeafForm(kind, individual, size);
    self.postMessage({ kind, individual, size, relief, tint }, [relief.buffer, tint.buffer]);
  } catch (error) {
    self.postMessage({ kind, individual, size, sprig, error: String(error?.message || error) });
  }
};
