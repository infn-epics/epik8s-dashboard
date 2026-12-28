/** Text of a PV update: strings, char waveforms and base64 byte arrays. */
function decodeB64ByteString(b64) {
  if (!b64 || typeof b64 !== 'string') return '';
  try {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    return text.replace(/\0+$/g, '');
  } catch {
    return '';
  }
}

export function getPvText(pv) {
  const raw = pv?.text ?? (pv?.b64byt ? decodeB64ByteString(pv.b64byt) : pv?.value);
  return pvValueToText(raw);
}

function pvValueToText(value) {
  if (value === null || value === undefined) return '';

  if (typeof value === 'string') {
    return value.replace(/\0+$/g, '');
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }

  // Many EPICS waveform string PVs arrive as byte arrays (char waveform).
  if (Array.isArray(value)) {
    if (value.length && value.every((v) => typeof v === 'number')) {
      const chars = value.filter((v) => v > 0).map((v) => String.fromCharCode(v));
      return chars.join('').replace(/\0+$/g, '');
    }
    return String(value);
  }

  if (ArrayBuffer.isView(value)) {
    const arr = Array.from(value);
    const chars = arr.filter((v) => typeof v === 'number' && v > 0).map((v) => String.fromCharCode(v));
    return chars.join('').replace(/\0+$/g, '');
  }

  if (typeof value === 'object') {
    if ('string' in value) return pvValueToText(value.string);
    if ('text' in value) return pvValueToText(value.text);
  }

  return String(value);
}
