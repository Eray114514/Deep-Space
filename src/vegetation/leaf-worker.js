// Decodes one sheet of sprig pictures and makes their mip levels, off the
// main thread.
import { leafPicture } from './leaf-mips.js';

// A wood whose pictures failed to come wears its blurred stand-ins until the
// planet is left, so a dropped connection is given a few more chances.
const AGAIN = [500, 2000, 6000]; // ms
async function fetched(url) {
  for (let k = 0; ; k++) {
    try {
      const response = await fetch(url);
      if (response.ok) return await response.blob();
      if (response.status < 500 || k >= AGAIN.length) throw Object.assign(new Error(`${url}: ${response.status}`), { final: true });
    } catch (error) {
      if (error.final || k >= AGAIN.length) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, AGAIN[k]));
  }
}

self.onmessage = async ({ data: { style, url, cells, levels } }) => {
  try {
    const bitmap = await createImageBitmap(await fetched(url), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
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
