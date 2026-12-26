// One frame of the film: looked at, packed and sent, off the thread that draws the next.
const small = new OffscreenCanvas(64, 36), look = small.getContext('2d', { willReadFrequently: true });
let sheet, pen;
onmessage = async ({ data: { picture, to } }) => {
  try {
    look.drawImage(picture, 0, 0, 64, 36);
    const pixels = look.getImageData(0, 0, 64, 36).data;
    let hi = 0, lo = 765;
    for (let i = 0; i < pixels.length; i += 4) {
      const l = pixels[i] + pixels[i + 1] + pixels[i + 2];
      hi = Math.max(hi, l);
      lo = Math.min(lo, l);
    }
    if (hi < 9 || hi === lo) throw Error('Black or blank frame');
    if (sheet?.width !== picture.width || sheet.height !== picture.height) {
      sheet = new OffscreenCanvas(picture.width, picture.height);
      pen = sheet.getContext('2d', { alpha: false, willReadFrequently: true });
    }
    pen.drawImage(picture, 0, 0);
    picture.close();
    const blob = await sheet.convertToBlob({ type: 'image/png' });
    // (bare bytes: said to be a picture, they would have to be asked leave for first)
    const res = await fetch(to, { method: 'POST', body: await blob.arrayBuffer() });
    if (!res.ok) throw Error('Frame transfer failed');
    postMessage(null);
  } catch (e) { postMessage(String(e.message ?? e)); }
};
