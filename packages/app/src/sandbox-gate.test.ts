// `&gate` (GH-1438 E2): the flag is parsed from the one table, and the placement puts both gates on open ground.
import { describe, expect, it } from 'vitest';
import { parseMap, type MapId } from '@lions/data';
import { maps } from '@lions/data/content';
import { sandboxAnchors } from './sandbox-anchors';
import { sandboxGateTiles } from './sandbox-gate';
import { SANDBOX_FLAGS, readFlags, sandboxHelp, sandboxUrl, unknownParams } from './sandbox-help';
import { t } from './i18n/t';

// The spacing the search must keep, in tiles, written here as LITERALS and never imported from `sandbox-gate.ts`:
// an oracle that reads the constants it checks passes when they are zeroed (CLAUDE.md, "Every check gets an input that
// makes it fail"). Each is the gate's 4-tile open radius (data/structures.json) plus slack. A deliberate change to a
// constant changes the matching literal here, in the same commit.
/** From the friendly anchor (tile centre to gate centre). */
const FROM_FRIENDLY = 9;
/** From every listed body. */
const FROM_BODY = 6;
/** Between the two gates' centres. */
const BETWEEN = 7;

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
    expect(Math.hypot(ex - nx, ey - ny)).toBeGreaterThanOrEqual(BETWEEN);
    for (const [x, y] of [[ex, ey], [nx, ny]]) {
      expect(Math.hypot(x - anchors.friendly[0] - 0.5, y - anchors.friendly[1] - 0.5)).toBeGreaterThanOrEqual(FROM_FRIENDLY);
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
      for (const b of bodies) expect(Math.hypot(cx - b[0] - 0.5, cy - b[1] - 0.5)).toBeGreaterThanOrEqual(FROM_BODY);
    }
  });

  it('refuses cleanly when nothing is open: null, never a gate on blocked ground', () => {
    expect(sandboxGateTiles(48, 48, () => false, { friendly: [4, 23], hostile: [31, 22] })).toBeNull();
  });

  // Only one orientation fits, and the other fails ON SPACING, not on geometry. Two open pockets on a closed 48 x 48:
  // pocket E (x 14..17, y 22..24) holds exactly one 2 x 1 gate with its apron, at (15,23)-(16,23), centre (16, 23.5);
  // pocket N holds exactly one 1 x 2 gate with its apron and no 2 x 1. Neither pocket can hold the other shape. In each
  // case the control call, with the one spacing obstacle taken away and the ground unchanged, places BOTH gates on
  // exactly those tiles, so the refusal is the spacing rule and nothing else.
  const W = 48;
  const rect = (x0: number, y0: number, x1: number, y1: number) => (x: number, y: number) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
  const pocketE = rect(14, 22, 17, 24);
  const ewTiles = [23 * W + 15, 23 * W + 16];
  const ewCentre: [number, number] = [16, 23.5];

  it('only the 2 x 1 fits: the 1 x 2 pocket is inside a body\'s spacing, and without that body both stand', () => {
    const pocketN = rect(14, 30, 16, 33); // the 1 x 2 at (15,31)-(15,32), centre (15.5, 32)
    const free = (x: number, y: number): boolean => pocketE(x, y) || pocketN(x, y);
    const anchors = { friendly: [4, 23] as const, hostile: [44, 4] as const };
    const body: [number, number] = [15, 35]; // centre (15.5, 35.5)
    const nsTiles = [31 * W + 15, 32 * W + 15];
    // The fixture's own geometry, against the literal: the body is 3.5 from the 1 x 2 and 12 from the 2 x 1.
    expect(Math.hypot(15.5 - (body[0] + 0.5), 32 - (body[1] + 0.5))).toBeLessThan(FROM_BODY);
    expect(Math.hypot(ewCentre[0] - (body[0] + 0.5), ewCentre[1] - (body[1] + 0.5))).toBeGreaterThanOrEqual(FROM_BODY);
    expect(sandboxGateTiles(W, W, free, anchors, [body])).toBeNull();
    expect(sandboxGateTiles(W, W, free, anchors, [])).toEqual({ ew: ewTiles, ns: nsTiles });
  });

  it('only the 2 x 1 fits: the 1 x 2 pocket is inside the friendly anchor\'s spacing, and with the anchor moved both stand', () => {
    const pocketN = rect(6, 26, 8, 29); // the 1 x 2 at (7,27)-(7,28), centre (7.5, 28)
    const free = (x: number, y: number): boolean => pocketE(x, y) || pocketN(x, y);
    const near = { friendly: [4, 23] as const, hostile: [44, 4] as const }; // centre (4.5, 23.5)
    const moved = { friendly: [4, 40] as const, hostile: [44, 4] as const }; // centre (4.5, 40.5)
    const nsTiles = [27 * W + 7, 28 * W + 7];
    // About 5.4 from the near anchor for the 1 x 2, 11.5 for the 2 x 1; both 9 or more from the moved one.
    expect(Math.hypot(7.5 - 4.5, 28 - 23.5)).toBeLessThan(FROM_FRIENDLY);
    expect(Math.hypot(ewCentre[0] - 4.5, ewCentre[1] - 23.5)).toBeGreaterThanOrEqual(FROM_FRIENDLY);
    expect(Math.hypot(7.5 - 4.5, 28 - 40.5)).toBeGreaterThanOrEqual(FROM_FRIENDLY);
    expect(Math.hypot(ewCentre[0] - 4.5, ewCentre[1] - 40.5)).toBeGreaterThanOrEqual(FROM_FRIENDLY);
    expect(sandboxGateTiles(W, W, free, near)).toBeNull();
    expect(sandboxGateTiles(W, W, free, moved)).toEqual({ ew: ewTiles, ns: nsTiles });
  });
});
