// The card keeps its own copy of a picture, and in the WebGPU renderer nothing
// reads the page's again once it is there: half a gigabyte of scans can go.
// Only for a texture whose pixels are never rewritten. One that is disposed
// can no longer be uploaded again, so whoever caches it must hear of that
// (`forget`) and load it afresh.
export function releaseAfterUpload(texture, forget = null) {
  if (!texture || texture.onUpdate) return;
  let gone = false;
  texture.onUpdate = () => {
    texture.onUpdate = null;
    const picture = texture.source.data;
    if (picture?.close) picture.close();
    else if (picture?.data) picture.data = null;
    else return;
    gone = true;
  };
  if (forget) texture.addEventListener('dispose', () => { if (gone) forget(); });
}
