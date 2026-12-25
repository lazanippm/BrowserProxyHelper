/**
 * Represent IPv4 as an integer from 0 to 2^32-1 and IPv6 as a 32-digit hexadecimal string.
 * Fixed-width strings let PAC compare IPv6 addresses lexicographically without BigInt.
 */

export function parseIPv4(text: string): number | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (!m) return null;
  let value = 0;
  for (let i = 1; i <= 4; i++) {
    const octet = Number(m[i]);
    if (octet > 255) return null;
    value = value * 256 + octet;
  }
  return value;
}

export function formatIPv4(value: number): string {
  return [24, 16, 8, 0].map((shift) => Math.floor(value / 2 ** shift) % 256).join('.');
}

/** Expand IPv6 to 32 lowercase hex digits, including :: contractions and embedded IPv4. */
export function parseIPv6(text: string): string | null {
  let input = text.trim();
  if (input.startsWith('[') && input.endsWith(']')) input = input.slice(1, -1);
  const zone = input.indexOf('%');
  if (zone >= 0) input = input.slice(0, zone);
  if (!input.includes(':')) return null;

  // Convert a trailing IPv4 address such as ::ffff:1.2.3.4 to two 16-bit groups.
  let tail: string[] = [];
  const embedded = /^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/.exec(input);
  if (embedded) {
    const value = parseIPv4(embedded[2]!);
    if (value === null) return null;
    tail = [Math.floor(value / 65536).toString(16), (value % 65536).toString(16)];
    input = embedded[1]!;
    if (!input.endsWith('::')) input = input.slice(0, -1);
  }

  const parts = input.split('::');
  if (parts.length > 2) return null;
  const split = (s: string | undefined) => (s ? s.split(':') : []);
  const head = split(parts[0]);
  const rest = parts.length === 2 ? split(parts[1]) : [];
  const explicit = [...head, ...rest, ...tail];
  if (explicit.some((g) => !/^[0-9a-fA-F]{1,4}$/.test(g))) return null;

  let groups: string[];
  if (parts.length === 2) {
    const missing = 8 - explicit.length;
    if (missing < 1) return null;
    groups = [...head, ...Array<string>(missing).fill('0'), ...rest, ...tail];
  } else {
    if (explicit.length !== 8) return null;
    groups = explicit;
  }
  return groups.map((g) => g.toLowerCase().padStart(4, '0')).join('');
}

export interface Ipv4Range {
  start: number;
  end: number;
}

export interface Ipv6Range {
  start: string;
  end: string;
}

export type CidrRange = { v: 4; range: Ipv4Range } | { v: 6; range: Ipv6Range };

/** Parse CIDRs such as 1.2.3.0/24 or 2001:db8::/32. Treat single IPs as /32 or /128. */
export function parseCidr(text: string): CidrRange | null {
  const [address = '', bitsText] = text.trim().split('/');
  const v4 = parseIPv4(address);
  if (v4 !== null) {
    const bits = bitsText === undefined ? 32 : Number(bitsText);
    if (!Number.isInteger(bits) || bits < 0 || bits > 32) return null;
    const size = 2 ** (32 - bits);
    const start = Math.floor(v4 / size) * size;
    return { v: 4, range: { start, end: start + size - 1 } };
  }
  const v6 = parseIPv6(address);
  if (v6 !== null) {
    const bits = bitsText === undefined ? 128 : Number(bitsText);
    if (!Number.isInteger(bits) || bits < 0 || bits > 128) return null;
    return { v: 6, range: ipv6Range(v6, bits) };
  }
  return null;
}

function ipv6Range(hex: string, bits: number): Ipv6Range {
  let start = '';
  let end = '';
  for (let nibble = 0; nibble < 32; nibble++) {
    const value = parseInt(hex[nibble]!, 16);
    const fixed = Math.max(0, Math.min(4, bits - nibble * 4)); // Prefix bits in this nibble
    const mask = (0xf << (4 - fixed)) & 0xf;
    start += (value & mask).toString(16);
    end += ((value & mask) | (~mask & 0xf)).toString(16);
  }
  return { start, end };
}

/** Local and reserved ranges for GEOIP,LAN, private lists and the default bypass list. */
export const PRIVATE_CIDRS = [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '224.0.0.0/4',
  '255.255.255.255/32',
  '::1/128',
  'fc00::/7',
  'fe80::/10',
];

export function isIpLiteral(host: string): boolean {
  return parseIPv4(host) !== null || parseIPv6(host) !== null;
}
