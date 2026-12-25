// Shared time zone matrix and helpers for running under a given TZ and finding transitions with native Date.
// Derive all expected results independently from native Date in Node. V8 reloads the zone after process.env.TZ changes.

/** Zone matrix from ARCHITECTURE §12 plus common zones and edge cases. */
export const ZONES = [
  'America/New_York',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Dublin',
  'Europe/Moscow',
  'Australia/Sydney',
  'Australia/Lord_Howe',
  'Pacific/Chatham',
  'Pacific/Apia',
  'Asia/Kolkata',
  'Asia/Kathmandu',
  'Asia/Shanghai',
  'America/St_Johns',
  'America/Sao_Paulo',
  'Africa/Casablanca',
];

export function withTZ<T>(zone: string | undefined, fn: () => T): T {
  const previous = process.env.TZ;
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
  try {
    return fn();
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
}

/** Encode local fields as UTC milliseconds using only native UTC methods, including support for years 0–99. */
export function utcWall(y: number, mo: number, d: number, h = 0, mi = 0, s = 0, ms = 0): number {
  const date = new Date(0);
  date.setUTCFullYear(y, mo, d);
  date.setUTCHours(h, mi, s, ms);
  return date.getTime();
}

/** Exact native Date offset in milliseconds at t under the current TZ, including local mean time seconds. */
export function nativeOffset(t: number): number {
  const d = new Date(t);
  return (
    utcWall(
      d.getFullYear(),
      d.getMonth(),
      d.getDate(),
      d.getHours(),
      d.getMinutes(),
      d.getSeconds(),
      d.getMilliseconds(),
    ) - t
  );
}

const DAY = 86_400_000;

/** Find every transition in [from, to) under the current TZ. Return the first millisecond after each change. */
export function findTransitions(from: number, to: number): number[] {
  const out: number[] = [];
  let previous = nativeOffset(from);
  for (let t = from + DAY; t < to; t += DAY) {
    const offset = nativeOffset(t);
    if (offset === previous) continue;
    let lo = t - DAY;
    let hi = t;
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (nativeOffset(mid) === previous) lo = mid;
      else hi = mid;
    }
    out.push(hi);
    previous = offset;
  }
  return out;
}

/** Reproducible pseudorandom numbers. */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export const YEAR_1900 = Date.UTC(1900, 0, 1);
export const YEAR_2040 = Date.UTC(2040, 0, 1);

export interface ZoneSamples {
  /** Sample both near transitions and at random instants. */
  instants: number[];
  /** Sample [year, month (0–11), day, hour, minute, second, millisecond] at random and near transitions, including gaps and overlaps. */
  walls: Array<[number, number, number, number, number, number, number]>;
}

/** Generate samples in the current TZ. Call inside withTZ. */
export function zoneSamples(
  seed: number,
  options: { randomCount?: number; maxTransitions?: number } = {},
): ZoneSamples {
  const next = random(seed);
  let transitions = findTransitions(YEAR_1900, YEAR_2040);
  if (options.maxTransitions && transitions.length > options.maxTransitions) {
    // Sample evenly across decades.
    const step = transitions.length / options.maxTransitions;
    transitions = Array.from(
      { length: options.maxTransitions },
      (_, i) => transitions[Math.floor(i * step)]!,
    );
  }
  const instants: number[] = [];
  const wallTimes: number[] = [];
  for (const t of transitions) {
    for (const delta of [-3_600_000, -1000, -1, 0, 1, 1000, 1_800_000, 3_600_000])
      instants.push(t + delta);
    const before = nativeOffset(t - 1);
    const after = nativeOffset(t);
    for (const wall of [t + before, t + after]) {
      for (const delta of [-3_600_000, -60_000, 0, 60_000, 1_800_000, 3_600_000, 7_200_000]) {
        wallTimes.push(wall + delta);
      }
    }
  }
  const count = options.randomCount ?? 300;
  for (let i = 0; i < count; i++) {
    instants.push(Math.floor(YEAR_1900 + next() * (YEAR_2040 - YEAR_1900)));
    wallTimes.push(Math.floor(YEAR_1900 + next() * (YEAR_2040 - YEAR_1900)));
  }
  // Distant past (local mean time) and far future
  instants.push(
    Date.UTC(1800, 0, 1, 12),
    Date.UTC(1850, 5, 15),
    Date.UTC(2100, 6, 1),
    Date.UTC(2500, 0, 1),
  );
  wallTimes.push(Date.UTC(1800, 0, 1, 12), Date.UTC(2100, 6, 1, 2, 30));

  const walls = wallTimes.map((w) => {
    const d = new Date(w);
    return [
      d.getUTCFullYear(),
      d.getUTCMonth(),
      d.getUTCDate(),
      d.getUTCHours(),
      d.getUTCMinutes(),
      d.getUTCSeconds(),
      d.getUTCMilliseconds(),
    ] as [number, number, number, number, number, number, number];
  });
  return { instants, walls };
}
