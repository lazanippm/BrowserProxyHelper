/**
 * Decompress Zstandard (RFC 8878), which wraps the mrs rule sets of mihomo. Browsers offer no decoder to extensions.
 * Dictionaries are not supported and checksums are not compared. Section numbers refer to the RFC.
 */

export class ZstdError extends Error {}

const FRAME_MAGIC = 0xfd2fb528;
const SKIPPABLE_MAGIC = 0x184d2a50;
const MAX_BLOCK = 128 * 1024;

/** A decoding table for Finite State Entropy (4.1). The state is the index. */
interface FseTable {
  log: number;
  symbols: Uint8Array;
  bits: Uint8Array;
  bases: Uint16Array;
}

/** A decoding table for Huffman codes (4.2). The index is the next `log` bits. */
interface HuffmanTable {
  log: number;
  symbols: Uint8Array;
  bits: Uint8Array;
}

/** The kinds of sequence codes in the order in which a block describes them (3.1.1.3.2.1). */
type Kind = 'literals' | 'offsets' | 'matches';

interface Codes {
  maxLog: number;
  maxSymbol: number;
  predefined: FseTable;
}

/** Tables and offsets that later blocks of a frame can use again. */
interface FrameState {
  huffman: HuffmanTable | null;
  tables: Record<Kind, FseTable | null>;
  offsets: [number, number, number];
}

const highestBit = (value: number) => 31 - Math.clz32(value);

function byteAt(data: Uint8Array, index: number): number {
  const value = data[index];
  if (value === undefined) throw new ZstdError('Unexpected end of data');
  return value;
}

function littleEndian(data: Uint8Array, index: number, length: number): number {
  let value = 0;
  for (let i = length - 1; i >= 0; i--) value = value * 256 + byteAt(data, index + i);
  return value;
}

function slice(data: Uint8Array, start: number, length: number): Uint8Array {
  if (start + length > data.length) throw new ZstdError('Unexpected end of data');
  return data.subarray(start, start + length);
}

/** Read up to 25 bits, starting at a bit position. The first bit is the lowest of its byte. */
function peekBits(data: Uint8Array, position: number, count: number): number {
  const index = position >> 3;
  const word =
    (data[index] ?? 0) |
    ((data[index + 1] ?? 0) << 8) |
    ((data[index + 2] ?? 0) << 16) |
    ((data[index + 3] ?? 0) << 24);
  return (word >>> (position & 7)) & ((1 << count) - 1);
}

/** Read a stream from its end. The highest set bit of the last byte marks where it starts (4.1). */
class BackwardBits {
  /** Unread bits. Reading more than there are gives zeros and a negative position. */
  position: number;
  private readonly data: Uint8Array;

  constructor(data: Uint8Array) {
    this.data = data;
    const last = data[data.length - 1];
    if (!last) throw new ZstdError('A bitstream has no end mark');
    this.position = (data.length - 1) * 8 + highestBit(last);
  }

  peek(count: number): number {
    const start = this.position - count;
    if (start >= 0) return peekBits(this.data, start, count);
    return this.position > 0 ? peekBits(this.data, 0, this.position) << -start : 0;
  }

  read(count: number): number {
    // Offsets take up to 31 bits.
    if (count > 16) {
      const high = this.read(count - 16);
      return high * 65536 + this.read(16);
    }
    const value = this.peek(count);
    this.position -= count;
    return value;
  }
}

function buildFseTable(counts: readonly number[], log: number): FseTable {
  const size = 1 << log;
  const table: FseTable = {
    log,
    symbols: new Uint8Array(size),
    bits: new Uint8Array(size),
    bases: new Uint16Array(size),
  };
  const next = counts.map((count) => Math.abs(count));
  // Symbols that are less likely than one state take the last ones.
  let high = size;
  counts.forEach((count, symbol) => {
    if (count === -1) table.symbols[--high] = symbol;
  });
  const step = (size >> 1) + (size >> 3) + 3;
  let position = 0;
  counts.forEach((count, symbol) => {
    for (let i = 0; i < count; i++) {
      table.symbols[position] = symbol;
      do position = (position + step) & (size - 1);
      while (position >= high);
    }
  });
  if (position !== 0) throw new ZstdError('Invalid probabilities');
  for (let state = 0; state < size; state++) {
    const count = next[table.symbols[state]!]!++;
    const bits = log - highestBit(count);
    table.bits[state] = bits;
    table.bases[state] = (count << bits) - size;
  }
  return table;
}

/** Read the probabilities of the symbols (4.1.1). Return the table and the length of its description. */
function readFseTable(
  data: Uint8Array,
  start: number,
  maxLog: number,
  maxSymbol: number,
): { table: FseTable; length: number } {
  let position = start * 8;
  const take = (count: number) => {
    const value = peekBits(data, position, count);
    position += count;
    return value;
  };
  const log = take(4) + 5;
  if (log > maxLog) throw new ZstdError('A state table is too large');
  const counts: number[] = [];
  let remaining = 1 << log;
  while (remaining > 0) {
    // Values up to a threshold take one bit less.
    const bits = highestBit(remaining + 1) + 1;
    const threshold = (1 << bits) - 1 - (remaining + 1);
    const low = (1 << (bits - 1)) - 1;
    let value = take(bits);
    if ((value & low) < threshold) {
      position--;
      value &= low;
    } else if (value > low) {
      value -= threshold;
    }
    const count = value - 1;
    counts.push(count);
    remaining -= Math.abs(count);
    if (count === 0) {
      let repeat: number;
      do {
        repeat = take(2);
        for (let i = 0; i < repeat; i++) counts.push(0);
      } while (repeat === 3);
    }
    if (counts.length > maxSymbol + 1 || position > data.length * 8)
      throw new ZstdError('Invalid probabilities');
  }
  if (remaining !== 0) throw new ZstdError('Invalid probabilities');
  return { table: buildFseTable(counts, log), length: Math.ceil(position / 8) - start };
}

/** Always return one symbol (3.1.1.3.2.1.1, RLE_Mode). */
const singleSymbol = (symbol: number): FseTable => ({
  log: 0,
  symbols: Uint8Array.of(symbol),
  bits: Uint8Array.of(0),
  bases: Uint16Array.of(0),
});

const repeat = (value: number, times: number) => Array<number>(times).fill(value);

/** The predefined distributions (3.1.1.3.2.2). */
const CODES: Record<Kind, Codes> = {
  literals: {
    maxLog: 9,
    maxSymbol: 35,
    predefined: buildFseTable(
      [4, 3, ...repeat(2, 11), 1, 1, 1, ...repeat(2, 9), 3, 2, ...repeat(1, 5), ...repeat(-1, 4)],
      6,
    ),
  },
  offsets: {
    maxLog: 8,
    maxSymbol: 31,
    predefined: buildFseTable([...repeat(1, 6), 2, 2, 2, ...repeat(1, 15), ...repeat(-1, 5)], 5),
  },
  matches: {
    maxLog: 9,
    maxSymbol: 52,
    predefined: buildFseTable([1, 4, 3, ...repeat(2, 6), ...repeat(1, 37), ...repeat(-1, 7)], 6),
  },
};

/** Lengths start where the previous code ends (3.1.1.3.2.1.1). */
function lengthCodes(first: number, bits: readonly number[]) {
  const bases: number[] = [];
  bits.reduce((base, count) => {
    bases.push(base);
    return base + 2 ** count;
  }, first);
  return { bases, bits };
}

const LITERAL_LENGTHS = lengthCodes(
  0,
  [repeat(0, 16), 1, 1, 1, 1, 2, 2, 3, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16].flat(),
);
const MATCH_LENGTHS = lengthCodes(
  3,
  [repeat(0, 32), 1, 1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16].flat(),
);

/** Read the weights of the Huffman codes (4.2.1). */
function readHuffmanTable(
  data: Uint8Array,
  start: number,
): { table: HuffmanTable; length: number } {
  const header = byteAt(data, start);
  const weights: number[] = [];
  let length: number;
  if (header >= 128) {
    const count = header - 127;
    length = 1 + Math.ceil(count / 2);
    for (let i = 0; i < count; i++) {
      const pair = byteAt(data, start + 1 + (i >> 1));
      weights.push(i % 2 ? pair & 15 : pair >> 4);
    }
  } else {
    length = 1 + header;
    const content = slice(data, start + 1, header);
    const { table, length: described } = readFseTable(content, 0, 6, 255);
    const stream = new BackwardBits(content.subarray(described));
    // Two states take turns. The one that finds no bits left was the last but one.
    const states = [stream.read(table.log), stream.read(table.log)];
    for (let turn = 0; ; turn ^= 1) {
      const state = states[turn]!;
      weights.push(table.symbols[state]!);
      states[turn] = table.bases[state]! + stream.read(table.bits[state]!);
      if (stream.position < 0) {
        weights.push(table.symbols[states[turn ^ 1]!]!);
        break;
      }
      if (weights.length > 255) throw new ZstdError('Too many Huffman weights');
    }
  }
  return { table: buildHuffmanTable(weights), length };
}

function buildHuffmanTable(weights: number[]): HuffmanTable {
  const sum = weights.reduce((total, weight) => total + (weight ? 2 ** (weight - 1) : 0), 0);
  if (!sum || sum >= 1 << 11) throw new ZstdError('Invalid Huffman weights');
  const log = highestBit(sum) + 1;
  const rest = 2 ** log - sum;
  // The last weight is left out, since all of them add up to a power of two.
  if (rest !== 1 << highestBit(rest)) throw new ZstdError('Invalid Huffman weights');
  weights.push(highestBit(rest) + 1);

  const table: HuffmanTable = {
    log,
    symbols: new Uint8Array(1 << log),
    bits: new Uint8Array(1 << log),
  };
  let position = 0;
  for (let weight = 1; weight <= log; weight++) {
    weights.forEach((own, symbol) => {
      if (own !== weight) return;
      const end = position + (1 << (weight - 1));
      table.symbols.fill(symbol, position, end);
      table.bits.fill(log + 1 - weight, position, end);
      position = end;
    });
  }
  return table;
}

function readHuffmanStream(table: HuffmanTable, data: Uint8Array, output: Uint8Array): void {
  const stream = new BackwardBits(data);
  for (let i = 0; i < output.length; i++) {
    const code = stream.peek(table.log);
    output[i] = table.symbols[code]!;
    stream.position -= table.bits[code]!;
    if (stream.position < 0) break;
  }
  if (stream.position !== 0) throw new ZstdError('A Huffman stream has the wrong length');
}

/** Read the literals section of a block (3.1.1.3.1). */
function readLiterals(
  block: Uint8Array,
  state: FrameState,
): { literals: Uint8Array; length: number } {
  const first = byteAt(block, 0);
  const type = first & 3;
  const format = (first >> 2) & 3;
  if (type < 2) {
    // Raw bytes, or one byte that repeats.
    const header = format === 1 ? 2 : format === 3 ? 3 : 1;
    const size = Math.floor(littleEndian(block, 0, header) / (header === 1 ? 8 : 16));
    if (size > MAX_BLOCK) throw new ZstdError('A block is too large');
    if (type === 0) return { literals: slice(block, header, size), length: header + size };
    return {
      literals: new Uint8Array(size).fill(byteAt(block, header)),
      length: header + 1,
    };
  }

  const sizeBits = format < 2 ? 10 : format === 2 ? 14 : 18;
  const header = format < 2 ? 3 : format === 2 ? 4 : 5;
  const sizes = Math.floor(littleEndian(block, 0, header) / 16);
  const size = sizes % 2 ** sizeBits;
  const compressed = Math.floor(sizes / 2 ** sizeBits);
  if (size > MAX_BLOCK) throw new ZstdError('A block is too large');
  let content = slice(block, header, compressed);
  if (type === 2) {
    const { table, length } = readHuffmanTable(content, 0);
    state.huffman = table;
    content = content.subarray(length);
  }
  if (!state.huffman) throw new ZstdError('A block refers to a missing table');

  const literals = new Uint8Array(size);
  if (format === 0) {
    readHuffmanStream(state.huffman, content, literals);
  } else {
    const part = Math.ceil(size / 4);
    let start = 6;
    for (let i = 0; i < 4; i++) {
      const length = i < 3 ? littleEndian(content, i * 2, 2) : content.length - start;
      readHuffmanStream(
        state.huffman,
        slice(content, start, length),
        literals.subarray(part * i, i < 3 ? part * (i + 1) : size),
      );
      start += length;
    }
  }
  return { literals, length: header + compressed };
}

/** Grow as needed, since frames can leave out their size. */
class Output {
  data: Uint8Array;
  length = 0;
  private readonly limit: number;

  constructor(expected: number, limit: number) {
    this.limit = limit;
    this.data = new Uint8Array(Math.min(Math.max(expected, 1024), limit));
  }

  private reserve(count: number): number {
    const start = this.length;
    this.length += count;
    if (this.length > this.limit) throw new ZstdError('The content is too large');
    if (this.length > this.data.length) {
      const larger = new Uint8Array(
        Math.min(Math.max(this.length, this.data.length * 2), this.limit),
      );
      larger.set(this.data.subarray(0, start));
      this.data = larger;
    }
    return start;
  }

  append(bytes: Uint8Array): void {
    const start = this.reserve(bytes.length);
    this.data.set(bytes, start);
  }

  fill(byte: number, count: number): void {
    const start = this.reserve(count);
    this.data.fill(byte, start, start + count);
  }

  /** Copy earlier output. The copy can overlap its source, which repeats it. */
  copy(offset: number, count: number, frameStart: number): void {
    const from = this.length - offset;
    if (offset < 1 || from < frameStart) throw new ZstdError('A match starts before the content');
    const start = this.reserve(count);
    if (offset >= count) this.data.copyWithin(start, from, from + count);
    else for (let i = 0; i < count; i++) this.data[start + i] = this.data[from + i]!;
  }
}

/** Decode a compressed block, which copies earlier output between runs of literals (3.1.1.3). */
function readBlock(block: Uint8Array, state: FrameState, output: Output, frameStart: number): void {
  const { literals, length } = readLiterals(block, state);
  let position = length;
  let count = byteAt(block, position++);
  if (count === 255) {
    count = littleEndian(block, position, 2) + 0x7f00;
    position += 2;
  } else if (count > 127) {
    count = (count - 128) * 256 + byteAt(block, position++);
  }
  if (count === 0) {
    output.append(literals);
    return;
  }

  const modes = byteAt(block, position++);
  const table = (kind: Kind, mode: number): FseTable => {
    const codes = CODES[kind];
    if (mode === 0) return (state.tables[kind] = codes.predefined);
    if (mode === 1) {
      const symbol = byteAt(block, position++);
      if (symbol > codes.maxSymbol) throw new ZstdError('Unknown sequence code');
      return (state.tables[kind] = singleSymbol(symbol));
    }
    if (mode === 2) {
      const read = readFseTable(block, position, codes.maxLog, codes.maxSymbol);
      position += read.length;
      return (state.tables[kind] = read.table);
    }
    const previous = state.tables[kind];
    if (!previous) throw new ZstdError('A block refers to a missing table');
    return previous;
  };
  const literalCodes = table('literals', modes >> 6);
  const offsetCodes = table('offsets', (modes >> 4) & 3);
  const matchCodes = table('matches', (modes >> 2) & 3);

  const stream = new BackwardBits(block.subarray(position));
  let literalState = stream.read(literalCodes.log);
  let offsetState = stream.read(offsetCodes.log);
  let matchState = stream.read(matchCodes.log);
  let used = 0;
  for (let i = 0; i < count; i++) {
    const offsetCode = offsetCodes.symbols[offsetState]!;
    const matchCode = matchCodes.symbols[matchState]!;
    const literalCode = literalCodes.symbols[literalState]!;
    const offsetValue = 2 ** offsetCode + stream.read(offsetCode);
    const matchLength =
      MATCH_LENGTHS.bases[matchCode]! + stream.read(MATCH_LENGTHS.bits[matchCode]!);
    const literalLength =
      LITERAL_LENGTHS.bases[literalCode]! + stream.read(LITERAL_LENGTHS.bits[literalCode]!);
    if (i < count - 1) {
      const advance = (codes: FseTable, current: number) =>
        codes.bases[current]! + stream.read(codes.bits[current]!);
      literalState = advance(literalCodes, literalState);
      matchState = advance(matchCodes, matchState);
      offsetState = advance(offsetCodes, offsetState);
    }
    if (stream.position < 0) throw new ZstdError('Unexpected end of data');

    if (used + literalLength > literals.length) throw new ZstdError('A block has too few literals');
    output.append(literals.subarray(used, used + literalLength));
    used += literalLength;
    output.copy(nextOffset(state.offsets, offsetValue, literalLength), matchLength, frameStart);
  }
  if (stream.position !== 0) throw new ZstdError('A sequence stream has the wrong length');
  output.append(literals.subarray(used));
}

/** Values up to 3 repeat one of the last offsets (3.1.1.5). */
function nextOffset(recent: FrameState['offsets'], value: number, literalLength: number): number {
  if (value > 3) {
    recent.unshift(value - 3);
    recent.pop();
    return recent[0];
  }
  const index = value - (literalLength ? 1 : 0);
  if (index === 0) return recent[0];
  const offset = index === 3 ? recent[0] - 1 : recent[index]!;
  recent.splice(Math.min(index, 2), 1);
  recent.unshift(offset);
  return offset;
}

/** Decode one frame and return the position after it (3.1.1). */
function readFrame(data: Uint8Array, start: number, output: Output): number {
  let position = start;
  const descriptor = byteAt(data, position++);
  const singleSegment = descriptor & 0x20;
  if (descriptor & 8) throw new ZstdError('Unknown frame format');
  if (!singleSegment) position++;
  const dictionaryLength = [0, 1, 2, 4][descriptor & 3]!;
  if (littleEndian(data, position, dictionaryLength))
    throw new ZstdError('Dictionaries are not supported');
  position += dictionaryLength;
  const sizeBytes = [singleSegment ? 1 : 0, 2, 4, 8][descriptor >> 6]!;
  const expected = littleEndian(data, position, sizeBytes) + (sizeBytes === 2 ? 256 : 0);
  position += sizeBytes;

  const state: FrameState = {
    huffman: null,
    tables: { literals: null, offsets: null, matches: null },
    offsets: [1, 4, 8],
  };
  const frameStart = output.length;
  for (let last = false; !last;) {
    const header = littleEndian(data, position, 3);
    position += 3;
    last = (header & 1) === 1;
    const type = (header >> 1) & 3;
    const size = header >> 3;
    if (size > MAX_BLOCK || type === 3) throw new ZstdError('Invalid block');
    if (type === 1) {
      output.fill(byteAt(data, position++), size);
      continue;
    }
    const block = slice(data, position, size);
    position += size;
    if (type === 0) output.append(block);
    else readBlock(block, state, output, frameStart);
  }
  if (sizeBytes && output.length - frameStart !== expected)
    throw new ZstdError('Frame content size mismatch');
  // Comparison is optional, but a frame declaring a checksum must contain all four bytes.
  if (descriptor & 4) position += slice(data, position, 4).length;
  return position;
}

/** Decompress all frames. Throw a ZstdError if the data is damaged or its content exceeds the limit in bytes. */
export function decompressZstd(data: Uint8Array, limit: number): Uint8Array {
  const output = new Output(data.length * 4, limit);
  let position = 0;
  do {
    const magic = littleEndian(data, position, 4);
    position += 4;
    if (magic === FRAME_MAGIC) {
      position = readFrame(data, position, output);
    } else if (magic - (magic % 16) === SKIPPABLE_MAGIC) {
      const length = littleEndian(data, position, 4);
      position += 4;
      position += slice(data, position, length).length;
    } else {
      throw new ZstdError('Not Zstandard data');
    }
  } while (position < data.length);
  return output.data.subarray(0, output.length);
}
