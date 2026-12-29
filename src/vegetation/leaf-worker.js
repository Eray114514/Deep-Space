// Decodes one sheet of sprig pictures and makes their mip levels, off the
// main thread.
import { leafPicture } from './leaf-mips.js';

self.onmessage = async ({ data: { style, blob, cells, levels } }) => {
  try {
    const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const { width, height } = bitmap;
    const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    const sheet = context.getImageData(0, 0, width, height).data;
    const pictures = Array.from({ length: cells }, (_, column) => leafPicture(sheet, width, column, levels));
    const buffers = pictures.flatMap((p) => [...p.levels, ...(p.detail ? [p.detail] : [])].map((view) => view.buffer));
    self.postMessage({ style, pictures }, buffers);
  } catch (error) {
    self.postMessage({ style, error: String(error?.message || error) });
  }
};
