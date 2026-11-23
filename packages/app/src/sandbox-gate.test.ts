// `&gate` (GH-1438 E2): the flag is parsed from the one table, and the placement puts both gates on open ground.
import { describe, expect, it } from 'vitest';
import { parseMap, type MapId } from '@lions/data';
import { maps } from '@lions/data/content';
import { sandboxAnchors } from './sandbox-anchors';
import { MIN_BETWEEN, MIN_FROM_BODY, MIN_FROM_FRIENDLY, sandboxGateTiles } from './sandbox-gate';
import { SANDBOX_FLAGS, readFlags, sandboxHelp, sandboxUrl, unknownParams } from './sandbox-help';
import { t } from './i18n/t';

describe('&gate parsing', () => {
  it('is a bare sandbox flag, off when absent', () => {
    expect(readFlags(new URLSearchParams('?sandbox=qarn_hadid&gate')).gate).toBe(true);
    expect(readFlags(new URLSearchParams('?sandbox=qarn_hadid')).gate).toBe(false);
  });
  it('is no unknown parameter, is in the help text, the picker URL and has a catalogue label', () => {
    expect(unknownParams(new URLSearchParams('?sandbox=qarn_hadid&gate'))).toEqual([]);
    expect(sandboxHelp({ mapId: 'm', mapIds: ['m'], on: [] })).toContain('&gate');
    expect(sandboxUrl('qarn_hadid', { gate: true })).toBe('?sandbox=qarn_hadid&gate');
    const label = SANDBOX_FLAGS.find((f) => f.name === 'gate')?.labelKey ?? '';
    expect(label).toBe('freePlay.option.gate');
    expect(t(label)).not.toBe(label);
  });
});

/** The vehicle mask the sim would hold: `blocked | boulder`, which is what `main.ts` hands the search. */
function freeOn(id: MapId) {
  const parsed = parseMap(maps[id]);
  return { parsed, free: (x: number, y: number) => parsed.blocked[y * parsed.width + x] === 0 && parsed.boulder[y * parsed.width + x] === 0 };
}

describe('sandboxGateTiles', () => {
  const ids = ['beit_sahwan_outskirts', 'tel_marum', 'qarn_hadid', 'wadi_halam_basin'].filter((i) => i in maps) as MapId[];

  it('has at least two maps to run against', () => {
    expect(ids.length).toBeGreaterThanOrEqual(2);
  });

  it.each(ids)('%s: both gates stand on open tiles, with the right shape, clear of the force and of each other', (id) => {
    const { parsed, free } = freeOn(id);
    const anchors = sandboxAnchors(maps[id]);
    const g = sandboxGateTiles(parsed.width, parsed.height, free, anchors);
    expect(g).not.toBeNull();
    if (g === null) return;
    const xy = (t: number): [number, number] => [t % parsed.width, Math.floor(t / parsed.width)];
    for (const tile of [...g.ew, ...g.ns]) expect(free(...xy(tile))).toBe(true);
    expect(g.ew).toHaveLength(2);
    expect(g.ns).toHaveLength(2);
    // across x: same row, adjacent columns. across y: same column, adjacent rows.
    expect(xy(g.ew[0])[1]).toBe(xy(g.ew[1])[1]);
    expect(xy(g.ew[1])[0] - xy(g.ew[0])[0]).toBe(1);
    expect(xy(g.ns[0])[0]).toBe(xy(g.ns[1])[0]);
    expect(xy(g.ns[1])[1] - xy(g.ns[0])[1]).toBe(1);
    const c = (ts: readonly number[]): [number, number] => [(xy(ts[0])[0] + xy(ts[1])[0]) / 2 + 0.5, (xy(ts[0])[1] + xy(ts[1])[1]) / 2 + 0.5];
    const [ex, ey] = c(g.ew);
    const [nx, ny] = c(g.ns);
    expect(Math.hypot(ex - nx, ey - ny)).toBeGreaterThanOrEqual(MIN_BETWEEN);
    for (const [x, y] of [[ex, ey], [nx, ny]]) {
      expect(Math.hypot(x - anchors.friendly[0] - 0.5, y - anchors.friendly[1] - 0.5)).toBeGreaterThanOrEqual(MIN_FROM_FRIENDLY);
    }
    // Same inputs, same answer.
    expect(sandboxGateTiles(parsed.width, parsed.height, free, anchors)).toEqual(g);
  });

  it.each(ids)('%s: with the task force spread around the anchor, neither gate starts inside any body\'s open radius', (id) => {
    const { parsed, free } = freeOn(id);
    const anchors = sandboxAnchors(maps[id]);
    // The shipped force spreads about 9 tiles each way from the anchor (a column of vehicles, three squads, a helicopter).
    const bodies: [number, number][] = [];
    for (let dy = -9; dy <= 9; dy += 3) for (let dx = -2; dx <= 5; dx += 3) bodies.push([anchors.friendly[0] + dx, anchors.friendly[1] + dy]);
    const g = sandboxGateTiles(parsed.width, parsed.height, free, anchors, bodies);
    expect(g).not.toBeNull();
    if (g === null) return;
    for (const tiles of [g.ew, g.ns]) {
      const cx = ((tiles[0] % parsed.width) + (tiles[1] % parsed.width)) / 2 + 0.5;
      const cy = (Math.floor(tiles[0] / parsed.width) + Math.floor(tiles[1] / parsed.width)) / 2 + 0.5;
      for (const b of bodies) expect(Math.hypot(cx - b[0] - 0.5, cy - b[1] - 0.5)).toBeGreaterThanOrEqual(MIN_FROM_BODY);
    }
  });

  it('refuses cleanly when nothing is open: null, never a gate on blocked ground', () => {
    expect(sandboxGateTiles(48, 48, () => false, { friendly: [4, 23], hostile: [31, 22] })).toBeNull();
  });

  it('refuses when only one orientation fits', () => {
    // Open ground only on a single row strip: a 2 x 1 gate fits, a 1 x 2 gate needs a free apron row either side.
    const free = (_x: number, y: number): boolean => y === 23;
    expect(sandboxGateTiles(48, 48, free, { friendly: [4, 23], hostile: [31, 22] })).toBeNull();
  });
});
