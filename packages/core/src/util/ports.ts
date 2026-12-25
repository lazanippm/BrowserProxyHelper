/** Parse mihomo port ranges separated by / or commas, e.g. 114-514/810-1919,65530. */
export function parsePortRanges(text: string): Array<[number, number]> | null {
  const ranges: Array<[number, number]> = [];
  for (const part of text.split(/[/,]/)) {
    const item = part.trim();
    if (!item) continue;
    const m = /^(\d{1,5})(?:-(\d{1,5}))?$/.exec(item);
    if (!m) return null;
    const lo = Number(m[1]);
    const hi = m[2] === undefined ? lo : Number(m[2]);
    if (lo > 65535 || hi > 65535 || lo > hi) return null;
    ranges.push([lo, hi]);
  }
  return ranges.length ? ranges : null;
}

/** Build an expected-status predicate for *, 204, 200/302 or 400-503. */
export function parseExpectedStatus(
  value: string | number | undefined,
): ((status: number) => boolean) | null {
  if (value === undefined || value === '*' || value === '') return () => true;
  const ranges = parsePortRanges(String(value));
  if (!ranges) return null;
  return (status) => ranges.some(([lo, hi]) => status >= lo && status <= hi);
}
