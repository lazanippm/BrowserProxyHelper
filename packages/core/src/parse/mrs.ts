/**
 * Read mrs rule sets, the binary format of mihomo. Written from its description of the layout: Zstandard around a
 * header and either a trie of domains or a list of address ranges. All numbers are big-endian.
 */
import { DiagnosticBag, type Result } from '../diagnostics.ts';
import { coreMessage } from '../i18n/messages.ts';
import { formatIPv4 } from '../util/ip.ts';
import { decompressZstd } from '../util/zstd.ts';
import type { RuleSetBehavior, RuleSetContent } from './rule-set.ts';

const MAGIC = [0x4d, 0x52, 0x53, 1]; // MRS, version 1
const BEHAVIORS: readonly RuleSetBehavior[] = ['domain', 'ipcidr', 'classical'];
/** The largest public lists take about 5 MB. */
const MAX_BYTES = 64 * 1024 * 1024;

class Reader {
  private position = 0;
  private readonly data: Uint8Array;

  constructor(data: Uint8Array) {
    this.data = data;
  }

  bytes(length: number): Uint8Array {
    const end = this.position + length;
    if (length < 0 || end > this.data.length) throw new Error('Unexpected end of data');
    const bytes = this.data.subarray(this.position, end);
    this.position = end;
    return bytes;
  }

  byte(): number {
    return this.bytes(1)[0]!;
  }

  /** Lengths take 64 bits, but no list needs more than 53. */
  length(): number {
    return this.bytes(8).reduce((value, byte) => value * 256 + byte, 0);
  }
}

export function parseRuleSetMrs(
  data: Uint8Array,
  behavior: RuleSetBehavior,
): Result<RuleSetContent> {
  const bag = new DiagnosticBag();
  let entries: string[] = [];
  try {
    const reader = new Reader(decompressZstd(data, MAX_BYTES));
    if (MAGIC.some((byte) => byte !== reader.byte())) throw new Error('Unknown header');
    const actual = BEHAVIORS[reader.byte()];
    if (actual !== behavior || behavior === 'classical') {
      bag.error(
        'rule-set.mrs-behavior',
        coreMessage(
          'The mrs rule set has the behavior {0}, but the profile says {1}',
          actual ?? '?',
          behavior,
        ),
      );
    } else {
      reader.length(); // Number of rules before they were combined
      reader.bytes(reader.length()); // Reserved
      if (reader.byte() !== 1) throw new Error('Unknown version');
      entries = behavior === 'domain' ? readDomains(reader) : readRanges(reader);
    }
  } catch {
    bag.error(
      'rule-set.mrs-invalid',
      coreMessage('The mrs rule set is damaged or uses an unknown version'),
    );
  }
  return { value: { behavior, entries }, diagnostics: bag.items };
}

/**
 * Read a trie of reversed domains. Its nodes are numbered level by level. In the bitmap, each node has a 0 for every
 * child, followed by a 1. The labels hold one character per child, and the leaves mark nodes that end a domain.
 */
function readDomains(reader: Reader): string[] {
  const leaves = reader.bytes(reader.length() * 8);
  const bitmap = reader.bytes(reader.length() * 8);
  const labels = reader.bytes(reader.length());
  // The words of 64 bits are big-endian, but their lowest bit comes first.
  const bit = (words: Uint8Array, index: number) =>
    ((words[(index >> 6) * 8 + 7 - ((index & 63) >> 3)] ?? 0) >> (index & 7)) & 1;

  const parents = new Uint32Array(labels.length + 1);
  let node = 0;
  let child = 0;
  for (let index = 0; child < labels.length; index++) {
    if (index >= bitmap.length * 8) throw new Error('Unexpected end of data');
    if (bit(bitmap, index)) node++;
    else parents[++child] = node;
    // A child comes after its parent. Anything else could form a loop.
    if (node > child) throw new Error('Invalid trie');
  }

  const found = new Set<string>();
  for (let leaf = 1; leaf <= labels.length; leaf++) {
    if (!bit(leaves, leaf)) continue;
    // The way up to the root spells the domain forwards.
    let domain = '';
    for (let at = leaf; at > 0; at = parents[at]!) domain += String.fromCharCode(labels[at - 1]!);
    // Unlike in a list of rules, + stands for subdomains only.
    found.add(domain.startsWith('+.') ? domain.slice(1) : domain);
  }
  return [...found].flatMap((domain) => {
    if (domain.startsWith('.')) return found.has(domain.slice(1)) ? [] : [domain];
    return found.has(`.${domain}`) ? [`+.${domain}`] : [domain];
  });
}

/** Read the first and the last address of each range. IPv4 addresses are mapped to IPv6. */
function readRanges(reader: Reader): string[] {
  const entries: string[] = [];
  for (let count = reader.length(); count > 0; count--) {
    const from = readAddress(reader);
    const to = readAddress(reader);
    if (from.v4 !== to.v4 || from.value > to.value) throw new Error('Invalid range');
    const width = from.v4 ? 32 : 128;
    for (let start = from.value; start <= to.value;) {
      // Take the largest block that starts here and does not pass the end.
      let bits = 0;
      while (
        bits < width &&
        !(start & (1n << BigInt(bits))) &&
        start + (1n << BigInt(bits + 1)) - 1n <= to.value
      )
        bits++;
      entries.push(`${formatAddress(start, from.v4)}/${width - bits}`);
      start += 1n << BigInt(bits);
    }
  }
  return entries;
}

function readAddress(reader: Reader): { v4: boolean; value: bigint } {
  const value = reader.bytes(16).reduce((sum, byte) => sum * 256n + BigInt(byte), 0n);
  const v4 = value >> 32n === 0xffffn;
  return { v4, value: v4 ? value & 0xffffffffn : value };
}

function formatAddress(value: bigint, v4: boolean): string {
  if (v4) return formatIPv4(Number(value));
  const hex = value.toString(16).padStart(32, '0');
  return hex
    .match(/.{4}/g)!
    .map((group) => parseInt(group, 16).toString(16))
    .join(':');
}
