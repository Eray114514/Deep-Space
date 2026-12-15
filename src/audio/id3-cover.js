// Lightweight ID3v2.3 / ID3v2.4 metadata parser for MP3 embedded artwork (APIC)
// and lyrics (USLT / TXXX:lyrics). Zero dependencies; runs in both browser and
// Node. In the browser it uses HTTP Range requests (or early-cancelled streams)
// so album covers load without downloading the full MP3 audio payload.

const INITIAL_RANGE_BYTES = 327680; // 320 KiB covers all square 768px covers + lyrics in 1 trip
const MAX_ID3_BYTES = 4 * 1024 * 1024;

function readSyncSafe32(bytes, offset) {
  return ((bytes[offset] & 0x7f) << 21)
    | ((bytes[offset + 1] & 0x7f) << 14)
    | ((bytes[offset + 2] & 0x7f) << 7)
    | (bytes[offset + 3] & 0x7f);
}

function readUint32BE(bytes, offset) {
  return (
    ((bytes[offset] << 24) >>> 0)
    + (bytes[offset + 1] << 16)
    + (bytes[offset + 2] << 8)
    + bytes[offset + 3]
  );
}

function removeUnsync(bytes) {
  const out = [];
  for (let i = 0; i < bytes.length; i++) {
    out.push(bytes[i]);
    if (bytes[i] === 0xff && i + 1 < bytes.length && bytes[i + 1] === 0x00) {
      i++;
    }
  }
  return new Uint8Array(out);
}

function decodeLatin1(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return s;
}

function decodeText(bytes, encoding) {
  if (!bytes || bytes.length === 0) return '';
  try {
    if (encoding === 0) return decodeLatin1(bytes);
    if (encoding === 3) return new TextDecoder('utf-8').decode(bytes);
    if (encoding === 2) return new TextDecoder('utf-16be').decode(bytes);
    if (encoding === 1) {
      if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
        return new TextDecoder('utf-16be').decode(bytes.subarray(2));
      }
      if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
        return new TextDecoder('utf-16le').decode(bytes.subarray(2));
      }
      return new TextDecoder('utf-16le').decode(bytes);
    }
  } catch {
    return decodeLatin1(bytes);
  }
  return decodeLatin1(bytes);
}

function findTerminator(bytes, start, encoding) {
  const wide = encoding === 1 || encoding === 2;
  if (!wide) {
    for (let i = start; i < bytes.length; i++) {
      if (bytes[i] === 0) return { end: i, next: i + 1 };
    }
    return { end: bytes.length, next: bytes.length };
  }
  for (let i = start; i + 1 < bytes.length; i += 2) {
    if (bytes[i] === 0 && bytes[i + 1] === 0) return { end: i, next: i + 2 };
  }
  return { end: bytes.length, next: bytes.length };
}

function readAscii(bytes, start, length) {
  let s = '';
  for (let i = 0; i < length && start + i < bytes.length; i++) {
    s += String.fromCharCode(bytes[start + i]);
  }
  return s;
}

function normalizeImageMime(raw) {
  const lower = (raw || '').trim().toLowerCase();
  if (!lower || lower === 'jpg' || lower === 'jpeg' || lower === 'image/jpg') return 'image/jpeg';
  if (lower === 'png') return 'image/png';
  if (lower === 'webp') return 'image/webp';
  return lower.includes('/') ? lower : 'image/jpeg';
}

export function peekId3v2Size(bytes) {
  if (!bytes || bytes.length < 10) return 0;
  if (bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) return 0; // 'ID3'
  return 10 + readSyncSafe32(bytes, 6);
}

// Parse ID3v2 header bytes and extract embedded cover image + lyrics + text tags.
export function parseId3v2(rawBytes) {
  const bytes = rawBytes instanceof Uint8Array ? rawBytes : new Uint8Array(rawBytes);
  const result = {
    coverBytes: null,
    coverMime: null,
    coverType: -1,
    lyrics: '',
    title: '',
    artist: '',
    album: '',
  };
  if (bytes.length < 10) return result;
  if (bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) return result;

  const major = bytes[3];
  if (major !== 3 && major !== 4) return result;
  const tagFlags = bytes[5];
  const tagUnsync = Boolean(tagFlags & 0x80);
  const hasExt = Boolean(tagFlags & 0x40);
  const tagSize = readSyncSafe32(bytes, 6);
  const limit = Math.min(bytes.length, 10 + tagSize);

  let body = bytes.subarray(10, limit);
  if (major === 3 && tagUnsync) {
    body = removeUnsync(body);
  }

  let offset = 0;
  if (hasExt && body.length >= 4) {
    const extSize = major === 4 ? readSyncSafe32(body, 0) : readUint32BE(body, 0) + 4;
    offset += Math.min(extSize, body.length);
  }

  while (offset + 10 <= body.length) {
    if (body[offset] === 0) break; // padding
    const frameId = readAscii(body, offset, 4);
    if (!/^[A-Z0-9]{4}$/.test(frameId)) break;

    const frameSize = major === 4 ? readSyncSafe32(body, offset + 4) : readUint32BE(body, offset + 4);
    const flags2 = body[offset + 9];
    offset += 10;
    if (frameSize <= 0 || offset + frameSize > body.length) break;

    let payload = body.subarray(offset, offset + frameSize);
    offset += frameSize;

    if (major === 4) {
      let dataStart = 0;
      if (flags2 & 0x01) dataStart += 4; // data length indicator
      if (dataStart > 0 && dataStart < payload.length) payload = payload.subarray(dataStart);
      if ((flags2 & 0x02) || tagUnsync) payload = removeUnsync(payload);
    }

    if (frameId === 'APIC' && payload.length > 4) {
      const encoding = payload[0];
      const mimeTerm = findTerminator(payload, 1, 0);
      const mime = normalizeImageMime(decodeLatin1(payload.subarray(1, mimeTerm.end)));
      const picTypePos = mimeTerm.next;
      if (picTypePos >= payload.length) continue;
      const picType = payload[picTypePos];
      const descTerm = findTerminator(payload, picTypePos + 1, encoding);
      if (descTerm.next < payload.length) {
        // Prefer Front Cover (0x03), otherwise keep first valid artwork found.
        if (!result.coverBytes || (result.coverType !== 3 && picType === 3)) {
          result.coverBytes = payload.slice(descTerm.next);
          result.coverMime = mime;
          result.coverType = picType;
        }
      }
    } else if (frameId === 'USLT' && payload.length > 4) {
      const encoding = payload[0];
      const descTerm = findTerminator(payload, 4, encoding);
      const text = decodeText(payload.subarray(descTerm.next), encoding).replace(/\r\n/g, '\n').trim();
      if (text && !result.lyrics) result.lyrics = text;
    } else if (frameId === 'TXXX' && payload.length > 2) {
      const encoding = payload[0];
      const descTerm = findTerminator(payload, 1, encoding);
      const desc = decodeText(payload.subarray(1, descTerm.end), encoding).trim().toLowerCase();
      if (desc === 'lyrics' || desc.startsWith('lyrics-') || desc === 'unsyncedlyrics' || desc === 'uslt') {
        const text = decodeText(payload.subarray(descTerm.next), encoding).replace(/\r\n/g, '\n').trim();
        if (text && !result.lyrics) result.lyrics = text;
      }
    } else if ((frameId === 'TIT2' || frameId === 'TPE1' || frameId === 'TALB') && payload.length > 1) {
      const encoding = payload[0];
      const text = decodeText(payload.subarray(1), encoding).replace(/\0+$/, '').trim();
      if (frameId === 'TIT2' && !result.title) result.title = text;
      else if (frameId === 'TPE1' && !result.artist) result.artist = text;
      else if (frameId === 'TALB' && !result.album) result.album = text;
    }
  }

  return result;
}

function concatUint8(chunks, maxBytes = Infinity) {
  let total = 0;
  for (const c of chunks) total += c.byteLength;
  const out = new Uint8Array(Math.min(total, maxBytes));
  let offset = 0;
  for (const c of chunks) {
    if (offset >= out.length) break;
    const take = Math.min(c.byteLength, out.length - offset);
    out.set(c.subarray(0, take), offset);
    offset += take;
  }
  return out;
}

async function fetchId3HeaderBytes(url) {
  const res = await fetch(url, {
    headers: { Range: `bytes=0-${INITIAL_RANGE_BYTES - 1}` },
  });
  if (!res.ok && res.status !== 206) {
    throw new Error(`Failed to read ID3 header (${res.status}) for ${url}`);
  }

  // If the server returned 200 (full file), read only until the end of the ID3v2
  // tag and immediately cancel the stream so the MP3 audio body isn't downloaded.
  if (res.status === 200 && res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks = [];
    let received = 0;
    let targetBytes = INITIAL_RANGE_BYTES;
    let headerChecked = false;
    try {
      while (received < targetBytes) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        received += value.byteLength;
        if (!headerChecked && received >= 10) {
          headerChecked = true;
          const head = concatUint8(chunks, 10);
          const id3Len = peekId3v2Size(head);
          targetBytes = id3Len > 0 ? Math.min(id3Len, MAX_ID3_BYTES) : 10;
        }
      }
    } finally {
      try { await reader.cancel(); } catch { /* stream already closed */ }
    }
    return concatUint8(chunks, targetBytes);
  }

  const firstChunk = new Uint8Array(await res.arrayBuffer());
  const id3Len = peekId3v2Size(firstChunk);
  if (id3Len <= firstChunk.byteLength || id3Len > MAX_ID3_BYTES || res.status !== 206) {
    return firstChunk;
  }

  const restRes = await fetch(url, {
    headers: { Range: `bytes=${firstChunk.byteLength}-${id3Len - 1}` },
  });
  if (!restRes.ok && restRes.status !== 206) return firstChunk;
  const restChunk = new Uint8Array(await restRes.arrayBuffer());
  return concatUint8([firstChunk, restChunk], id3Len);
}

const metaCache = new Map();

export function loadEmbeddedTrackMeta(url) {
  if (metaCache.has(url)) return metaCache.get(url);
  const promise = (async () => {
    const bytes = await fetchId3HeaderBytes(url);
    const parsed = parseId3v2(bytes);
    let coverUrl = null;
    if (parsed.coverBytes && parsed.coverBytes.byteLength > 0 && typeof URL !== 'undefined' && typeof Blob !== 'undefined') {
      const blob = new Blob([parsed.coverBytes], { type: parsed.coverMime || 'image/jpeg' });
      coverUrl = URL.createObjectURL(blob);
    }
    return {
      coverUrl,
      coverMime: parsed.coverMime,
      lyrics: parsed.lyrics,
      title: parsed.title,
      artist: parsed.artist,
      album: parsed.album,
    };
  })().catch(() => ({
    coverUrl: null,
    coverMime: null,
    lyrics: '',
    title: '',
    artist: '',
    album: '',
  }));
  metaCache.set(url, promise);
  return promise;
}

export function clearEmbeddedTrackMetaCache() {
  for (const promise of metaCache.values()) {
    promise.then((meta) => {
      if (meta?.coverUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        try { URL.revokeObjectURL(meta.coverUrl); } catch { /* noop */ }
      }
    }).catch(() => {});
  }
  metaCache.clear();
}
