/**
 * GH-3004: the database's size as D1 reports it with a result. Every number is a literal. The last test reads the real
 * local runtime, so a runtime that stopped reporting the figure, or reported another unit, fails here.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbSizeAfter, dbSizeOf } from './db-size';
import { openRowD1, type RowD1 } from './test-d1-rows';

const of = (size: unknown) => ({ results: [], meta: { size_after: size } });

describe('the size on one result', () => {
  it('is the figure when it can be bytes: a page of 4,096 or more', () => {
    expect([4096, 4097, 151_552, 400_000_000, 9_999_999_999].map((n) => dbSizeOf(of(n)))).toEqual([4096, 4097, 151_552, 400_000_000, 9_999_999_999]);
  });

  it('is no reading when the figure is under a page, not a number, or missing', () => {
    for (const none of [0, 1, 400, 500, 4095, -4096, Number.NaN, Number.POSITIVE_INFINITY, '400000000', null, undefined, {}, true]) {
      expect(dbSizeOf(of(none)), String(none)).toBeNull();
    }
    for (const result of [null, undefined, 7, 'x', {}, { meta: null }, { meta: {} }, { results: [] }]) {
      expect(dbSizeOf(result), JSON.stringify(result)).toBeNull();
    }
  });
});

describe('the size after a batch', () => {
  it('is the last statement\'s reading, passing over statements that carry none', () => {
    expect(dbSizeAfter([of(8192), of(12_288)])).toBe(12_288);
    expect(dbSizeAfter([of(12_288), of(8192)])).toBe(8192);
    expect(dbSizeAfter([of(8192), of(400), {}])).toBe(8192);
    expect(dbSizeAfter([of(8192), null, undefined])).toBe(8192);
  });

  it('is no reading when no statement carries one', () => {
    expect([dbSizeAfter([]), dbSizeAfter([{}, of(400), of(null)])]).toEqual([null, null]);
  });
});

describe('on the local D1 runtime', () => {
  let d1: RowD1;
  beforeAll(async () => {
    d1 = await openRowD1();
  }, 60_000);
  afterAll(() => d1.close());

  it('a write, a read and each statement of a batch carry a size in whole pages, and it grows by what is stored', async () => {
    const db = d1.raw.db;
    const empty = dbSizeOf(await db.prepare("INSERT INTO rate_day (scope, key, day, n) VALUES ('t', '', 1, 1)").run());
    expect(empty).toBeGreaterThan(100_000);
    expect((empty ?? 1) % 4096).toBe(0);
    expect(dbSizeOf(await db.prepare('SELECT COUNT(*) AS n FROM rate_day').all())).toBe(empty);
    const text = 'x'.repeat(10_000);
    const stmt = () => db.prepare('INSERT INTO event_batch (received_at, player, events) VALUES (1, ?1, ?2)').bind('p', text);
    const sizes = (await db.batch(Array.from({ length: 100 }, stmt))).map(dbSizeOf);
    expect(sizes.every((n) => n !== null && n % 4096 === 0)).toBe(true);
    const grown = (dbSizeAfter(await db.batch([stmt()])) ?? 0) - (empty ?? 0);
    // 101 rows of 10,000 bytes: between what they hold and half as much again, in bytes and no other unit.
    expect(grown).toBeGreaterThanOrEqual(1_010_000);
    expect(grown).toBeLessThan(1_515_000);
  }, 60_000);
});
