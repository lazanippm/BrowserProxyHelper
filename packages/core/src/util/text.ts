/**
 * Portable helpers for Base64 (including URL-safe and unpadded input), UTF-8 and FNV-1a.
 * The core cannot rely on atob or TextDecoder (ARCHITECTURE §3).
 */

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_LOOKUP: Record<string, number> = {};
for (let i = 0; i < B64.length; i++) B64_LOOKUP[B64[i]!] = i;
B64_LOOKUP['-'] = 62;
B64_LOOKUP['_'] = 63;

/** Check for plausible Base64, allowing line breaks and omitted padding. */
export function looksLikeBase64(text: string): boolean {
  const compact = text.replace(/\s+/g, '');
  return compact.length >= 8 && /^[A-Za-z0-9+/_-]+={0,2}$/.test(compact);
}

/** Decode Base64 to bytes, returning null for invalid input. */
export function base64ToBytes(text: string): Uint8Array | null {
  const compact = text.replace(/\s+/g, '').replace(/=+$/, '');
  if (!/^[A-Za-z0-9+/_-]*$/.test(compact) || compact.length % 4 === 1) return null;
  const out = new Uint8Array(Math.floor((compact.length * 3) / 4));
  let buffer = 0;
  let bits = 0;
  let index = 0;
  for (const char of compact) {
    buffer = (buffer << 6) | (B64_LOOKUP[char] ?? 0);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[index++] = (buffer >> bits) & 0xff;
    }
  }
  return out.subarray(0, index);
}

/** Decode UTF-8 bytes to a string and replace invalid sequences with U+FFFD. */
export function utf8Decode(bytes: Uint8Array): string {
  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i]!;
    let code = 0xfffd;
    let size = 1;
    if (b0 < 0x80) {
      code = b0;
    } else if (b0 >= 0xc2 && b0 < 0xe0 && i + 1 < bytes.length) {
      code = ((b0 & 0x1f) << 6) | (bytes[i + 1]! & 0x3f);
      size = 2;
    } else if (b0 >= 0xe0 && b0 < 0xf0 && i + 2 < bytes.length) {
      code = ((b0 & 0x0f) << 12) | ((bytes[i + 1]! & 0x3f) << 6) | (bytes[i + 2]! & 0x3f);
      size = 3;
    } else if (b0 >= 0xf0 && b0 < 0xf5 && i + 3 < bytes.length) {
      code =
        ((b0 & 0x07) << 18) |
        ((bytes[i + 1]! & 0x3f) << 12) |
        ((bytes[i + 2]! & 0x3f) << 6) |
        (bytes[i + 3]! & 0x3f);
      size = 4;
    }
    out += String.fromCodePoint(code);
    i += size;
  }
  return out;
}

/** Decode Base64 to a UTF-8 string, returning null on failure. */
export function decodeBase64Text(text: string): string | null {
  const bytes = base64ToBytes(text);
  return bytes ? utf8Decode(bytes) : null;
}

/** Compute an eight-digit FNV-1a hex fingerprint (32-bit) for change detection only. */
export function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

const BOM = String.fromCharCode(0xfeff);

/** Strip a leading UTF-8 byte order mark. */
export function stripBom(text: string): string {
  return text.startsWith(BOM) ? text.slice(1) : text;
}

/**
 * Keep strings as is, format numbers and booleans as text and use an empty string for null or undefined.
 * Serialize arrays and objects as JSON to avoid [object Object].
 */
export function asString(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  if (value === null || value === undefined) return '';
  try {
    return JSON.stringify(value);
  } catch {
    return '';
  }
}

/** Decode percent escapes while preserving malformed sequences. */
export function safeDecodeURIComponent(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
