// Differential tests compare offsetAt and localToUtc against native Node Date using the zone matrix in ARCHITECTURE §12.
import { describe, expect, it } from 'vitest';
import {
  daysFromCivil,
  fieldsOf,
  makeDay,
  makeTime,
  timeClip,
  wallOf,
} from '../src/timezone/calendar.ts';
import { isValidTimeZone, localToUtc, offsetAt, toWall } from '../src/timezone/math.ts';
import { nativeOffset, random, utcWall, withTZ, ZONES, zoneSamples } from './zones.ts';

describe('calendar', () => {
  it('daysFromCivil and fieldsOf match native UTC methods for BCE dates and years 0–99', () => {
    const next = random(7);
    for (let i = 0; i < 5000; i++) {
      const t = Math.floor((next() * 2 - 1) * 8.64e15);
      const d = new Date(t);
      const f = fieldsOf(t);
      expect([
        f.year,
        f.month,
        f.day,
        f.weekday,
        f.hour,
        f.minute,
        f.second,
        f.millisecond,
      ]).toEqual([
        d.getUTCFullYear(),
        d.getUTCMonth(),
        d.getUTCDate(),
        d.getUTCDay(),
        d.getUTCHours(),
        d.getUTCMinutes(),
        d.getUTCSeconds(),
        d.getUTCMilliseconds(),
      ]);
      expect(wallOf(f)).toBe(t);
      expect(daysFromCivil(f.year, f.month + 1, f.day) * 86_400_000).toBe(
        utcWall(f.year, f.month, f.day),
      );
    }
  });

  it('MakeDay, MakeTime and TimeClip boundaries', () => {
    expect(makeDay(2026, 13, 1)).toBe(makeDay(2027, 1, 1));
    expect(makeDay(2026, -1, 31)).toBe(makeDay(2025, 11, 31));
    expect(makeDay(2026.9, 0.5, 1.7)).toBe(makeDay(2026, 0, 1));
    expect(makeDay(1_000_001, 0, 1)).toBeNaN();
    expect(makeDay(2026, 0, Infinity)).toBeNaN();
    expect(makeTime(1, 2, 3, 4.9)).toBe(3_723_004);
    expect(makeTime(NaN, 0, 0, 0)).toBeNaN();
    expect(timeClip(8.64e15)).toBe(8.64e15);
    expect(timeClip(8.64e15 + 1)).toBeNaN();
    expect(Object.is(timeClip(-0), 0)).toBe(true);
  });
});

describe('offsetAt and localToUtc match native Date', () => {
  it('invalid time zones and instants', () => {
    expect(isValidTimeZone('America/New_York')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus_Mons')).toBe(false);
    expect(offsetAt('UTC', NaN)).toBeNaN();
    expect(localToUtc('UTC', Infinity)).toBeNaN();
  });

  it('New York in 2026 advances a missing 02:30 to 03:30 EDT and chooses EDT for a repeated 01:30', () => {
    const zone = 'America/New_York';
    expect(localToUtc(zone, Date.UTC(2026, 2, 8, 2, 30))).toBe(Date.UTC(2026, 2, 8, 7, 30));
    expect(toWall(zone, Date.UTC(2026, 2, 8, 7, 30))).toBe(Date.UTC(2026, 2, 8, 3, 30));
    expect(localToUtc(zone, Date.UTC(2026, 10, 1, 1, 30))).toBe(Date.UTC(2026, 10, 1, 5, 30));
    // Local mean time is −4:56:02.
    expect(offsetAt(zone, Date.UTC(1800, 0, 1))).toBe(-(4 * 3600 + 56 * 60 + 2) * 1000);
  });

  for (const [index, zone] of ZONES.entries()) {
    it(zone, () => {
      const { instants, walls, offsets, utcs } = withTZ(zone, () => {
        const samples = zoneSamples(1000 + index);
        return {
          ...samples,
          offsets: samples.instants.map(nativeOffset),
          utcs: samples.walls.map((w) => new Date(...w).getTime()),
        };
      });
      expect(instants.length).toBeGreaterThan(300);
      // Use another host time zone to verify that the result is independent of the process time zone.
      withTZ(zone === 'Asia/Tokyo' ? 'Europe/Paris' : 'Asia/Tokyo', () => {
        const offsetMismatch = instants
          .map((t, i) => ({
            t: new Date(t).toISOString(),
            expected: offsets[i],
            actual: offsetAt(zone, t),
          }))
          .filter((r) => r.expected !== r.actual);
        expect(offsetMismatch.slice(0, 5)).toEqual([]);
        const utcMismatch = walls
          .map((w, i) => ({
            wall: w.join(','),
            expected: utcs[i],
            actual: localToUtc(zone, utcWall(...w)),
          }))
          .filter((r) => r.expected !== r.actual);
        expect(utcMismatch.slice(0, 5)).toEqual([]);
      });
    });
  }
});
