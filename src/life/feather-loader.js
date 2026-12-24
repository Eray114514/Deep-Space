// AV01 from Blender. Expand attributes off the main thread, including the
// unaligned index block after the byte-packed normal and material streams.
export function decodeBird(buffer) {
  const [signature, n, length] = new Uint32Array(buffer, 0, 3);
  const Index = n < 65536 ? Uint16Array : Uint32Array;
  if (signature !== 0x31305641 || 12 + n*16 + length*Index.BYTES_PER_ELEMENT !== buffer.byteLength) {
    throw new Error('Invalid AV01 mesh');
  }
  const p = new Int16Array(buffer, 12, 3*n);
  const normals = new Int8Array(buffer, 12+6*n, 3*n);
  const colors = new Uint8Array(buffer, 12+9*n, 7*n);
  const position = new Float32Array(3*n), normal = new Float32Array(3*n);
  const tint = new Float32Array(3*n), surface = new Float32Array(4*n);
  for (let i=0; i<n; i++) {
    for (let j=0; j<3; j++) {
      position[3*i+j] = p[3*i+j]/16384;
      normal[3*i+j] = normals[3*i+j]/127;
      tint[3*i+j] = (colors[7*i+j]/255)**2.2;
    }
    for (let j=0; j<4; j++) surface[4*i+j] = colors[7*i+3+j]/(j<2 ? 255 : 1);
  }
  const index = new Index(buffer, 12+n*16, length);
  return { position, normal, tint, surface, index };
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = async ({ data: key }) => {
    try {
      const file = await fetch('/assets/life/'+key+'.bin');
      if (!file.ok) throw new Error(file.statusText);
      const body = file.body.pipeThrough(new DecompressionStream('gzip'));
      const mesh = decodeBird(await new Response(body).arrayBuffer());
      self.postMessage({ key, mesh }, Object.values(mesh).map(a=>a.buffer));
    } catch (e) {
      self.postMessage({ key, error: String(e) });
    }
  };
}
