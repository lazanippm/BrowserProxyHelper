/**
 * Split overlapping [start, end, rule] ranges into disjoint segments for binary search in the runtime.
 * Each segment uses its lowest rule number. IPv6 arithmetic uses BigInt and emits 32 hex digits.
 */
import type { Segments } from '../runtime/index.ts';

export interface Interval<K> {
  start: K;
  end: K;
  rule: number;
}

interface Ops<K> {
  compare: (a: K, b: K) => number;
  next: (k: K) => K;
  prev: (k: K) => K;
}

/** Sweep the endpoints using a min-heap of rule numbers. Discard expired ranges lazily. */
function build<K>(intervals: Array<Interval<K>>, ops: Ops<K>): Array<Interval<K>> {
  if (!intervals.length) return [];
  const points: K[] = [];
  for (const it of intervals) points.push(it.start, ops.next(it.end));
  points.sort(ops.compare);
  const bounds: K[] = [];
  for (const p of points) {
    if (!bounds.length || ops.compare(bounds[bounds.length - 1]!, p) !== 0) bounds.push(p);
  }
  const sorted = [...intervals].sort((a, b) => ops.compare(a.start, b.start));

  const heap: Array<Interval<K>> = [];
  const swap = (i: number, j: number) => {
    const t = heap[i]!;
    heap[i] = heap[j]!;
    heap[j] = t;
  };
  const push = (it: Interval<K>) => {
    heap.push(it);
    let i = heap.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heap[parent]!.rule <= heap[i]!.rule) break;
      swap(parent, i);
      i = parent;
    }
  };
  const pop = () => {
    const last = heap.pop()!;
    if (!heap.length) return;
    heap[0] = last;
    let i = 0;
    for (;;) {
      const l = 2 * i + 1;
      const r = l + 1;
      let m = i;
      if (l < heap.length && heap[l]!.rule < heap[m]!.rule) m = l;
      if (r < heap.length && heap[r]!.rule < heap[m]!.rule) m = r;
      if (m === i) break;
      swap(m, i);
      i = m;
    }
  };

  const out: Array<Interval<K>> = [];
  let cursor = 0;
  for (let p = 0; p < bounds.length - 1; p++) {
    const segStart = bounds[p]!;
    const segEnd = ops.prev(bounds[p + 1]!);
    while (cursor < sorted.length && ops.compare(sorted[cursor]!.start, segStart) <= 0) {
      push(sorted[cursor]!);
      cursor++;
    }
    while (heap.length && ops.compare(heap[0]!.end, segStart) < 0) pop();
    if (!heap.length) continue;
    const rule = heap[0]!.rule;
    const last = out[out.length - 1];
    if (last && last.rule === rule && ops.compare(ops.next(last.end), segStart) === 0) {
      last.end = segEnd;
    } else {
      out.push({ start: segStart, end: segEnd, rule });
    }
  }
  return out;
}

const NUMBER_OPS: Ops<number> = {
  compare: (a, b) => a - b,
  next: (k) => k + 1,
  prev: (k) => k - 1,
};

const BIGINT_OPS: Ops<bigint> = {
  compare: (a, b) => (a < b ? -1 : a > b ? 1 : 0),
  next: (k) => k + 1n,
  prev: (k) => k - 1n,
};

export function buildIpv4Segments(intervals: Array<Interval<number>>): Segments<number> {
  const result = build(intervals, NUMBER_OPS);
  return {
    start: result.map((i) => i.start),
    end: result.map((i) => i.end),
    rule: result.map((i) => i.rule),
  };
}

export function buildIpv6Segments(intervals: Array<Interval<string>>): Segments<string> {
  const big = intervals.map((i) => ({
    start: BigInt(`0x${i.start}`),
    end: BigInt(`0x${i.end}`),
    rule: i.rule,
  }));
  const hex = (v: bigint) => v.toString(16).padStart(32, '0');
  const result = build(big, BIGINT_OPS);
  return {
    start: result.map((i) => hex(i.start)),
    end: result.map((i) => hex(i.end)),
    rule: result.map((i) => i.rule),
  };
}

export function emptySegments<K>(): Segments<K> {
  return { start: [], end: [], rule: [] };
}
