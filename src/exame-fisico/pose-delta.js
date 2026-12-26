// Work on the stored bits. Reading a float as a Number can change NaN payloads.
function words(values) {
  if (!(values instanceof Float32Array)) throw new TypeError('Esperado um Float32Array.');
  return new Uint32Array(values.buffer, values.byteOffset, values.length);
}

function reference(previous, count) {
  if (previous === null) return null;
  const base = words(previous);
  if (base.length !== count) throw new RangeError('As amostras têm tamanhos diferentes.');
  return base;
}

// Neighbouring vertices often move together. Predict the temporal delta
// from the preceding vertex's delta on the same axis, three words back.
// Rotate the three predictors even across part boundaries and opaque words.
// Store the ZigZag residual in four byte planes, least significant first.
export function encodeDelta(previous, current) {
  const src = words(current), n = src.length;
  const base = reference(previous, n);
  const bytes = new Uint8Array(current.byteLength);
  let oldest = 0, middle = 0, newest = 0;
  for (let i = 0; i < n; i++) {
    const delta = (src[i] - (base ? base[i] : 0)) | 0;
    const residual = (delta - oldest) | 0;
    oldest = middle;
    middle = newest;
    newest = delta;
    const z = (residual << 1) ^ (residual >> 31);
    bytes[i] = z;
    bytes[i+n] = z >>> 8;
    bytes[i+2*n] = z >>> 16;
    bytes[i+3*n] = z >>> 24;
  }
  return bytes;
}

export function decodeDelta(previous, bytes) {
  if (!(bytes instanceof Uint8Array)) throw new TypeError('Esperado um Uint8Array.');
  if (bytes.length % 4) throw new RangeError('Amostra incompleta.');
  const n = bytes.length / 4;
  const base = reference(previous, n);
  // A transferred view also reports length zero. Copying rejects a detached
  // buffer while giving a valid empty sample its own storage.
  if (!n) return new Float32Array(bytes);
  const out = new Uint32Array(n);
  let oldest = 0, middle = 0, newest = 0;
  for (let i = 0; i < n; i++) {
    const z = bytes[i] | (bytes[i+n] << 8) | (bytes[i+2*n] << 16) | (bytes[i+3*n] << 24);
    const residual = (z >>> 1) ^ -(z & 1);
    const delta = (residual + oldest) | 0;
    oldest = middle;
    middle = newest;
    newest = delta;
    out[i] = (base ? base[i] : 0) + delta;
  }
  return new Float32Array(out.buffer);
}
