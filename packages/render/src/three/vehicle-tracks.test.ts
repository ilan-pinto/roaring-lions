/**
 * Pure geometry/bookkeeping for vehicle track marks -- vehicle
 * classification, stamp-distance bookkeeping, and mark-corner geometry. See
 * `vehicle-tracks.ts`'s top comment for the full design account; drawing the
 * mark itself is `decal-pool.ts`'s job now (D5).
 */
import { describe, it, expect } from 'vitest';
import {
  VEHICLE_TRACK_KIND,
  VEHICLE_TRACK_FOOTPRINT,
  TRACK_FOOTPRINT,
  trackKindFor,
  trackFootprintFor,
  liftSideTrack,
  newSideTrack,
  stepSideTrack,
  type TrackChord,
  trackStampCenters,
  trackMarkCorners,
} from './vehicle-tracks';

describe('trackKindFor', () => {
  it('classifies every roster ground vehicle', () => {
    expect(trackKindFor('mbt_lavi')).toBe('tracked');
    expect(trackKindFor('ifv_namer')).toBe('tracked');
    expect(trackKindFor('dozer_d9')).toBe('tracked');
    expect(trackKindFor('veh_ambulance')).toBe('tracked');
    expect(trackKindFor('apc_eitan')).toBe('wheeled');
    expect(trackKindFor('jeep_shoded')).toBe('wheeled');
    expect(trackKindFor('technical')).toBe('wheeled');
    expect(trackKindFor('gun_truck')).toBe('wheeled');
    expect(trackKindFor('rocket_battery')).toBe('wheeled');
    expect(trackKindFor('moto_rpg')).toBe('single');
    // GH-3089: the four that left no marks.
    expect(trackKindFor('apc_kipod')).toBe('wheeled');
    expect(trackKindFor('scout_shachaf')).toBe('wheeled');
    expect(trackKindFor('aa_remetz')).toBe('wheeled');
    expect(trackKindFor('demo_tzav')).toBe('tracked');
  });

  it('returns null, not a default, for anything outside the closed table', () => {
    // Infantry and crew-served weapon teams -- structurally identical JSON
    // to a vehicle (hull/armor/crew), which is exactly why membership in
    // the table, not isSoft, is the gate. See vehicle-tracks.ts's own top
    // comment.
    expect(trackKindFor('inf_squad')).toBeNull();
    expect(trackKindFor('at_team')).toBeNull();
    expect(trackKindFor('recoilless_team')).toBeNull();
    // Air units -- heli_peten is armoured (isSoft: false) and would have
    // slipped past an isSoft-only gate.
    expect(trackKindFor('heli_peten')).toBeNull();
    expect(trackKindFor('recon_drone')).toBeNull();
    expect(trackKindFor('unknown_unit_id')).toBeNull();
  });

  it('every table entry has a footprint', () => {
    for (const kind of Object.values(VEHICLE_TRACK_KIND)) {
      expect(TRACK_FOOTPRINT[kind]).toBeDefined();
    }
  });
});

describe('TRACK_FOOTPRINT', () => {
  it('single has zero gauge -- one mark, not a pair', () => {
    expect(TRACK_FOOTPRINT.single.gaugeTiles).toBe(0);
  });

  it('tracked is wider and longer than wheeled -- visually distinct, per the project lead naming both', () => {
    expect(TRACK_FOOTPRINT.tracked.gaugeTiles).toBeGreaterThan(TRACK_FOOTPRINT.wheeled.gaugeTiles);
    expect(TRACK_FOOTPRINT.tracked.halfWidthTiles).toBeGreaterThan(TRACK_FOOTPRINT.wheeled.halfWidthTiles);
  });
});

describe('trackFootprintFor (GH-3089)', () => {
  it("a vehicle with its own row draws with it, and its row is not its kind's", () => {
    expect(trackFootprintFor('apc_kipod')).toEqual({ gaugeTiles: 0.502, halfWidthTiles: 0.091 });
    expect(trackFootprintFor('scout_shachaf')).toEqual({ gaugeTiles: 0.338, halfWidthTiles: 0.078 });
    expect(trackFootprintFor('aa_remetz')).toEqual({ gaugeTiles: 0.421, halfWidthTiles: 0.071 });
    expect(trackFootprintFor('demo_tzav')).toEqual({ gaugeTiles: 0.5, halfWidthTiles: 0.114 });
  });

  it('GH-3099: the twelve that drew at their kind have their own rows too, as literals', () => {
    const row = (gaugeTiles: number, halfWidthTiles: number) => ({ gaugeTiles, halfWidthTiles });
    expect(trackFootprintFor('mbt_lavi')).toEqual(row(0.436, 0.107));
    expect(trackFootprintFor('mbt_lavi_camo')).toEqual(row(0.436, 0.107));
    expect(trackFootprintFor('spg_long_range')).toEqual(row(0.473, 0.085));
    expect(trackFootprintFor('spg_cluster')).toEqual(row(0.473, 0.085));
    expect(trackFootprintFor('ifv_namer')).toEqual(row(0.547, 0.114));
    expect(trackFootprintFor('veh_ambulance')).toEqual(row(0.547, 0.114));
    expect(trackFootprintFor('dozer_d9')).toEqual(row(0.519, 0.13));
    expect(trackFootprintFor('apc_eitan')).toEqual(row(0.422, 0.061));
    expect(trackFootprintFor('jeep_shoded')).toEqual(row(0.29, 0.058));
    expect(trackFootprintFor('technical')).toEqual(row(0.236, 0.047));
    expect(trackFootprintFor('gun_truck')).toEqual(row(0.392, 0.068));
    expect(trackFootprintFor('rocket_battery')).toEqual(row(0.234, 0.047));
    // Every pair in the table is measured now: only the one-mark motorcycle is left on its kind.
    const onKind = Object.keys(VEHICLE_TRACK_KIND).filter((id) => !(id in VEHICLE_TRACK_FOOTPRINT));
    expect(onKind).toEqual(['moto_rpg']);
  });

  it("a vehicle without one draws with its kind's, and an id outside the table has none", () => {
    expect(trackFootprintFor('moto_rpg')).toBe(TRACK_FOOTPRINT.single);
    expect(trackFootprintFor('inf_squad')).toBeNull();
    expect(trackFootprintFor('heli_peten')).toBeNull();
  });

  it('every own row belongs to a vehicle in the table, and is a pair whose two ruts do not touch', () => {
    const ids = Object.keys(VEHICLE_TRACK_FOOTPRINT);
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) {
      const kind = VEHICLE_TRACK_KIND[id];
      expect(kind, id).toBeDefined();
      expect(kind, id).not.toBe('single');
      const row = VEHICLE_TRACK_FOOTPRINT[id];
      // The two ruts do not touch: each one's inner edge is outside the centre line.
      expect(row.gaugeTiles - row.halfWidthTiles, id).toBeGreaterThan(0);
    }
  });

  it("the stamp centres stand at the vehicle's own spacing when its footprint is passed, and at the kind's when not", () => {
    const own = trackStampCenters(10, 10, 0, 'wheeled', VEHICLE_TRACK_FOOTPRINT.apc_kipod);
    expect(own[0].y - 10).toBeCloseTo(0.502, 9);
    expect(own[1].y - 10).toBeCloseTo(-0.502, 9);
    const kinds = trackStampCenters(10, 10, 0, 'wheeled');
    expect(kinds[0].y - 10).toBeCloseTo(TRACK_FOOTPRINT.wheeled.gaugeTiles, 9);
  });
});

// GH-3099: one mark-laying counter a side. Every expectation below is a literal or plain geometry of the path fed
// in; none calls back into the module for its right-hand side.
describe('liftSideTrack (a wheeled hull turning on the spot)', () => {
  it('lays the mark it was on up to the halt, nothing for the turn, and goes on from where the wheel now stands', () => {
    const side = newSideTrack();
    const out: TrackChord[] = [];
    // East to 1.0: the lead-in ends at 0.25, a mark closes at 0.75, and 0.25 of the next is open at the halt.
    for (let k = 0; k <= 100; k++) stepSideTrack(side, k * 0.01, 0, out);
    expect(out).toHaveLength(1);
    // The hull turns half a turn about a centre 0.29 south of the wheel: the wheel swings to 0.58 south, in 60 steps.
    for (let k = 1; k <= 60; k++) {
      const a = -Math.PI / 2 + (k / 60) * Math.PI;
      liftSideTrack(side, 1 + 0.29 * Math.cos(a), 0.29 + 0.29 * Math.sin(a), out);
    }
    // One mark more: the open quarter tile, closed where the wheel stood when the hull halted. Nothing for the turn.
    expect(out).toHaveLength(2);
    expect(out[1].x).toBeCloseTo(0.875, 9);
    expect(out[1].y).toBeCloseTo(0, 9);
    expect(out[1].halfChordTiles).toBeCloseTo(0.125, 9);
    // Driving off west from the new place: the first mark starts there (no lead-in) and is one spacing long.
    const [sx, sy] = [side.px, side.py];
    expect(sy).toBeCloseTo(0.58, 9);
    for (let k = 1; k <= 60; k++) stepSideTrack(side, sx - k * 0.01, sy, out);
    expect(out).toHaveLength(3);
    expect(out[2].x).toBeCloseTo(sx - 0.25, 9);
    expect(out[2].y).toBeCloseTo(0.58, 9);
    expect(out[2].halfChordTiles).toBeCloseTo(0.25, 9);
  });

  it('a first sight only seeds, and a wheel that has not moved changes nothing', () => {
    const side = newSideTrack();
    const out: TrackChord[] = [];
    liftSideTrack(side, 3, 4, out);
    expect(side.seeded).toBe(true);
    expect(side.lead).toBe(true);
    const before = { ...side };
    liftSideTrack(side, 3, 4, out);
    expect(side).toEqual(before);
    expect(out).toEqual([]);
  });
});

describe('stepSideTrack', () => {
  const run = (points: readonly (readonly [number, number])[]): TrackChord[] => {
    const side = newSideTrack();
    const out: TrackChord[] = [];
    for (const [x, y] of points) stepSideTrack(side, x, y, out);
    return out;
  };
  /** `n` steps of `step` tiles along +x from (3, 5). */
  const straight = (n: number, step: number): [number, number][] => Array.from({ length: n + 1 }, (_, k) => [3 + k * step, 5]);
  /** A point going round (10, 10) at `radius`, `degPerTick` a tick, for `turns` turns. */
  const circle = (radius: number, degPerTick: number, turns: number): [number, number][] =>
    Array.from({ length: Math.round((360 * turns) / degPerTick) + 1 }, (_, k) => {
      const a = (k * degPerTick * Math.PI) / 180;
      return [10 + radius * Math.cos(a), 10 + radius * Math.sin(a)];
    });

  it('on a straight lays a mark every half tile, centred on the half tiles of the path, whatever the speed', () => {
    for (const step of [0.055, 0.075, 0.17]) {
      const marks = run(straight(Math.round(8 / step), step));
      expect(marks.length, `step ${step}`).toBeGreaterThanOrEqual(14);
      marks.forEach((m, k) => {
        // The first mark is centred half a tile from the start, as the one-counter rule put it; then one a half tile.
        expect(m.x, `step ${step}, mark ${k}`).toBeCloseTo(3.5 + 0.5 * k, 9);
        expect(m.y).toBeCloseTo(5, 12);
        expect(m.halfChordTiles).toBeCloseTo(0.25, 9);
        expect(m.angleRad).toBeCloseTo(0, 12);
      });
    }
  });

  it('lays nothing for the first quarter tile, and nothing while the side stands still', () => {
    expect(run(straight(3, 0.075))).toEqual([]);
    expect(run([[3, 5], [3, 5], [3, 5]])).toEqual([]);
    // 0.74 tile travelled: the lead-in (0.25) is done, the first mark (to 0.75) is not.
    expect(run(straight(74, 0.01))).toEqual([]);
    expect(run(straight(76, 0.01))).toHaveLength(1);
  });

  it('measures travel as a hypotenuse and turns the mark to the path', () => {
    // 3-4-5: 0.03 and 0.04 a tick is 0.05 along the path.
    const marks = run(Array.from({ length: 41 }, (_, k) => [1 + k * 0.03, 2 + k * 0.04] as const));
    expect(marks).toHaveLength(3);
    expect(marks[0].x).toBeCloseTo(1 + 0.5 * 0.6, 9);
    expect(marks[0].y).toBeCloseTo(2 + 0.5 * 0.8, 9);
    expect(marks[0].angleRad).toBeCloseTo(Math.atan2(4, 3), 9);
  });

  it('a step that crosses two spacings lays two marks, each one spacing long', () => {
    const marks = run([[0, 0], [0.25, 0], [1.25, 0]]);
    expect(marks.map((m) => [m.x, m.halfChordTiles])).toEqual([[0.5, 0.25], [1, 0.25]]);
  });

  it('a jump lays nothing across it and starts afresh on the far side', () => {
    const before = straight(20, 0.075); // 1.5 tiles: marks at 3.5 and 4.0
    const after: [number, number][] = Array.from({ length: 21 }, (_, k) => [30 + k * 0.075, 5]);
    const marks = run([...before, ...after]);
    expect(marks.map((m) => Number(m.x.toFixed(6)))).toEqual([3.5, 4, 30.5, 31]);
    // Exactly the limit is still driving: 1.0 tile in one step is two marks, not a jump.
    expect(run([[0, 0], [0.25, 0], [1.25, 0]])).toHaveLength(2);
    expect(run([[0, 0], [0.25, 0], [1.2501, 0], [1.3, 0]])).toEqual([]);
  });

  it('round a turn on the spot lays eleven or twelve marks a turn, on the circle and joined end to end', () => {
    // A track 0.436 tile from the centre of a hull turning 2 degrees a tick (the Lavi at its full rate).
    const R = 0.436;
    const marks = run(circle(R, 2, 3));
    // The lead-in takes the first 0.25 tile (33 degrees); after it, one mark every 30 to 32 degrees.
    expect(marks.length).toBeGreaterThanOrEqual(33);
    expect(marks.length).toBeLessThanOrEqual(35);
    for (const [k, m] of marks.entries()) {
      // A chord of 30 to 32 degrees: half of it is R sin(15..16 degrees), and its middle R cos(15..16 degrees) out.
      expect(m.halfChordTiles, `mark ${k}`).toBeGreaterThan(R * Math.sin((15 * Math.PI) / 180) - 1e-9);
      expect(m.halfChordTiles, `mark ${k}`).toBeLessThan(R * Math.sin((16 * Math.PI) / 180) + 1e-9);
      const out = Math.hypot(m.x - 10, m.y - 10);
      expect(out).toBeLessThan(R * Math.cos((15 * Math.PI) / 180) + 1e-9);
      expect(out).toBeGreaterThan(R * Math.cos((16 * Math.PI) / 180) - 1e-9);
      // Turned to its own path: at right angles to the spoke through its middle.
      const spoke = Math.atan2(m.y - 10, m.x - 10);
      expect(Math.cos(m.angleRad - spoke), `mark ${k}`).toBeCloseTo(0, 9);
    }
    // Joined: where one mark ends the next begins, so the ring has no gap and no double.
    const end = (m: TrackChord, sign: number): [number, number] => [m.x + sign * Math.cos(m.angleRad) * m.halfChordTiles, m.y + sign * Math.sin(m.angleRad) * m.halfChordTiles];
    for (let k = 1; k < marks.length; k++) {
      const [ax, ay] = end(marks[k - 1], 1);
      const [bx, by] = end(marks[k], -1);
      expect(Math.hypot(ax - bx, ay - by), `joint ${k}`).toBeLessThan(1e-9);
    }
  });

  it('the tightest ring loses no mark to the shortest-mark rule, at a slow turn and a fast one', () => {
    const sin = (deg: number): number => Math.sin((deg * Math.PI) / 180);
    const joined = (marks: TrackChord[]): void => {
      for (let k = 1; k < marks.length; k++) {
        const a = marks[k - 1];
        const b = marks[k];
        const gap = Math.hypot(a.x + Math.cos(a.angleRad) * a.halfChordTiles - (b.x - Math.cos(b.angleRad) * b.halfChordTiles), a.y + Math.sin(a.angleRad) * a.halfChordTiles - (b.y - Math.sin(b.angleRad) * b.halfChordTiles));
        expect(gap, `joint ${k}`).toBeLessThan(1e-9);
      }
    };
    // The Rocket Battery's 0.234, turning 1 degree a tick. A mark closes on the tick its path has turned past 30
    // degrees, so it spans 30 or 31 (which of the two is rounding): 0.121 to 0.125 tile, and the rule is 0.1.
    const slow = run(circle(0.234, 1, 2));
    // Two turns less the lead-in (closed by the same rule, so 30 or 31 degrees), in marks of 30 or 31.
    expect(slow.length).toBeGreaterThanOrEqual(22);
    expect(slow.length).toBeLessThanOrEqual(23);
    for (const m of slow) {
      expect(m.halfChordTiles).toBeGreaterThan(0.234 * sin(15) - 1e-9);
      expect(m.halfChordTiles).toBeLessThan(0.234 * sin(15.5) + 1e-9);
    }
    joined(slow);
    // The technical's 0.236 at its own 6 degrees a tick: 30 or 36 degrees a mark, ten to twelve a turn.
    const fast = run(circle(0.236, 6, 2));
    expect(fast.length).toBeGreaterThanOrEqual(18);
    expect(fast.length).toBeLessThanOrEqual(22);
    for (const m of fast) {
      expect(m.halfChordTiles).toBeGreaterThan(0.236 * sin(15) - 1e-9);
      expect(m.halfChordTiles).toBeLessThan(0.236 * sin(18) + 1e-9);
    }
    joined(fast);
  });

  it('a side swinging to and fro over one stretch lays it once, however long it swings', () => {
    // 0.115 tile each way (a Namer's side when its hull hunts 6 degrees either side), 40 swings: 4.6 tiles of travel.
    const swing: [number, number][] = [[5, 5], [5.25, 5]]; // the lead-in
    for (let k = 0; k < 40; k++) for (let j = 1; j <= 23; j++) swing.push([5.25 + (k % 2 === 0 ? j : 23 - j) * 0.005, 5]);
    const marks = run(swing);
    expect(marks).toHaveLength(1);
    expect(marks[0].x).toBeCloseTo(5.3075, 9);
    expect(marks[0].halfChordTiles).toBeCloseTo(0.0575, 9);
    // Driving on afterwards lays marks again: the refusal is of a mark laid BACK over the last, nothing else.
    const on: [number, number][] = [...swing];
    const [lx] = swing[swing.length - 1];
    for (let j = 1; j <= 300; j++) on.push([lx + j * 0.005, 5]);
    expect(run(on).length).toBeGreaterThanOrEqual(3);
  });

  it('a jump forgets the last mark: one laid over it afterwards, the other way, is laid', () => {
    const east: [number, number][] = [];
    for (let k = 0; k <= 75; k++) east.push([k * 0.01, 0]);
    // East to 0.75 (one mark, 0.25 to 0.75), away, back to 1.0, and west over the same ground (0.75 to 0.25).
    const west: [number, number][] = [];
    for (let k = 0; k <= 80; k++) west.push([1 - k * 0.01, 0]);
    const marks = run([...east, [3, 0], ...west]);
    expect(marks).toHaveLength(2);
    expect(marks[0].x).toBeCloseTo(0.5, 9);
    expect(marks[1].x).toBeCloseTo(0.5, 9);
    expect(Math.cos(marks[1].angleRad - marks[0].angleRad)).toBeCloseTo(-1, 9);
  });

  it('a corner inside the lead-in ends the lead-in there: the first mark starts at the corner', () => {
    const path: [number, number][] = [];
    for (let k = 0; k <= 5; k++) path.push([k * 0.01, 0]);
    for (let k = 1; k <= 60; k++) path.push([0.05, k * 0.01]);
    const marks = run(path);
    expect(marks).toHaveLength(1);
    expect(marks[0].x).toBeCloseTo(0.05, 9);
    expect(marks[0].y).toBeCloseTo(0.25, 9);
    expect(marks[0].halfChordTiles).toBeCloseTo(0.25, 9);
  });

  it('two short marks round a sharp corner are both laid: near one another is not back over one another', () => {
    // East 0.11 after the lead-in, then 80 degrees to the left for 0.11, then east again: the two marks' middles are
    // 0.084 tile apart, inside the tenth of a tile the refusal looks in, and they run the same way round.
    const c = Math.cos((80 * Math.PI) / 180);
    const s = Math.sin((80 * Math.PI) / 180);
    const path: [number, number][] = [];
    for (let k = 0; k <= 36; k++) path.push([k * 0.01, 0]);
    for (let k = 1; k <= 11; k++) path.push([0.36 + c * k * 0.01, s * k * 0.01]);
    for (let k = 1; k <= 20; k++) path.push([0.36 + c * 0.11 + k * 0.01, s * 0.11]);
    const marks = run(path);
    expect(marks.length).toBeGreaterThanOrEqual(2);
    expect(marks[0].halfChordTiles).toBeCloseTo(0.055, 9);
    expect(marks[1].halfChordTiles).toBeCloseTo(0.055, 9);
    expect(Math.hypot(marks[1].x - marks[0].x, marks[1].y - marks[0].y)).toBeLessThan(0.1);
  });

  it('round a wide arc lays one mark a half tile of ITS OWN path: the outer side more than the inner', () => {
    // A hull turning about (10, 10) at 3 tiles, its sides 0.436 either way, a quarter turn.
    const quarter = (radius: number): TrackChord[] => run(circle(radius, 1, 0.25));
    const outer = quarter(3.436);
    const inner = quarter(2.564);
    // Arc lengths 5.40 and 4.03 tiles, less the quarter-tile lead-in, in half tiles.
    expect(outer).toHaveLength(10);
    expect(inner).toHaveLength(7);
    for (const m of [...outer, ...inner]) expect(m.halfChordTiles).toBeGreaterThan(0.249);
    // And every mark's ends are ON its side's circle (to the 0.01 tile a half-tile chord's ends can miss by).
    for (const [radius, marks] of [[3.436, outer], [2.564, inner]] as const) {
      for (const m of marks) expect(Math.abs(Math.hypot(m.x + Math.cos(m.angleRad) * m.halfChordTiles - 10, m.y + Math.sin(m.angleRad) * m.halfChordTiles - 10) - radius)).toBeLessThan(0.01);
    }
  });

  it('ends a mark at a reversal and lays the way back as its own marks', () => {
    const out = straight(40, 0.075); // to x = 6.0
    const back = out.slice(0, -1).reverse();
    const marks = run([...out, ...back]);
    const outward = marks.filter((m) => Math.abs(m.angleRad) < 0.01);
    const homeward = marks.filter((m) => Math.abs(Math.abs(m.angleRad) - Math.PI) < 0.01);
    expect(outward.length + homeward.length).toBe(marks.length);
    // Outward: 3.5 to 5.5, then the short mark from 5.75 to the turning point at 6.0.
    expect(outward.map((m) => [Number(m.x.toFixed(6)), Number(m.halfChordTiles.toFixed(6))])).toEqual([[3.5, 0.25], [4, 0.25], [4.5, 0.25], [5, 0.25], [5.5, 0.25], [5.875, 0.125]]);
    // No mark reaches past the turning point.
    for (const m of marks) expect(m.x + m.halfChordTiles).toBeLessThanOrEqual(6 + 1e-9);
    expect(homeward[0].x).toBeCloseTo(5.75, 9);
  });

  it('a corner met less than a tenth of a tile into a mark does not notch the rut: the mark runs on through it', () => {
    // East for 0.30 (the lead-in ends at 0.25, so the open mark is 0.05 long), then north.
    const path: [number, number][] = [];
    for (let k = 0; k <= 30; k++) path.push([k * 0.01, 0]);
    for (let k = 1; k <= 100; k++) path.push([0.3, k * 0.01]);
    const marks = run(path);
    expect(marks.length).toBeGreaterThanOrEqual(2);
    const start = (m: TrackChord): [number, number] => [m.x - Math.cos(m.angleRad) * m.halfChordTiles, m.y - Math.sin(m.angleRad) * m.halfChordTiles];
    const finish = (m: TrackChord): [number, number] => [m.x + Math.cos(m.angleRad) * m.halfChordTiles, m.y + Math.sin(m.angleRad) * m.halfChordTiles];
    // The first mark starts where the lead-in ended and ends half a tile of PATH later: 0.05 east, 0.45 north.
    expect(start(marks[0]).map((v) => Number(v.toFixed(9)))).toEqual([0.25, 0]);
    expect(finish(marks[0]).map((v) => Number(v.toFixed(9)))).toEqual([0.3, 0.45]);
    // And the next begins where it ended.
    expect(start(marks[1]).map((v) => Number(v.toFixed(9)))).toEqual([0.3, 0.45]);
    // A corner met further in than that closes the mark AT the corner: 0.15 east of the lead-in's end.
    const later: [number, number][] = [];
    for (let k = 0; k <= 40; k++) later.push([k * 0.01, 0]);
    for (let k = 1; k <= 100; k++) later.push([0.4, k * 0.01]);
    const closed = run(later);
    expect(finish(closed[0]).map((v) => Number(v.toFixed(9)))).toEqual([0.4, 0]);
    expect(closed[0].halfChordTiles).toBeCloseTo(0.075, 9);
  });

  it('a hull that only twitches lays nothing', () => {
    // 4 thousandths of a tile forward and back, 200 times: 0.8 tile of travel and no rut.
    expect(run(Array.from({ length: 401 }, (_, k) => [5 + (k % 2) * 0.004, 5] as const))).toEqual([]);
    // And a hull hunting for its heading: 9 hundredths of a tile each way, 40 times over (7 tiles of travel).
    const hunt: [number, number][] = [];
    for (let swing = 0; swing < 40; swing++) for (let k = 1; k <= 9; k++) hunt.push([5 + (swing % 2 === 0 ? k : 9 - k) * 0.01, 5]);
    expect(run([[5, 5], ...hunt])).toEqual([]);
  });
});

describe('trackStampCenters', () => {
  it('single returns exactly one centre, on the vehicle itself', () => {
    const centers = trackStampCenters(10, 20, 0.37, 'single');
    expect(centers.length).toBe(1);
    expect(centers[0].x).toBeCloseTo(10);
    expect(centers[0].y).toBeCloseTo(20);
  });

  it('tracked/wheeled straddle the vehicle symmetrically, facing east (0 turns)', () => {
    const g = TRACK_FOOTPRINT.tracked.gaugeTiles;
    const centers = trackStampCenters(0, 0, 0, 'tracked');
    expect(centers.length).toBe(2);
    // Forward is world +x at facingNorm 0 (vehicleFxAnchor's own
    // convention); the perpendicular pair straddles along y.
    expect(centers[0].x).toBeCloseTo(0);
    expect(centers[0].y).toBeCloseTo(g);
    expect(centers[1].x).toBeCloseTo(0);
    expect(centers[1].y).toBeCloseTo(-g);
  });

  it('the pair is always equidistant from the vehicle and mirrored', () => {
    const centers = trackStampCenters(5, 5, 0.63, 'wheeled');
    const g = TRACK_FOOTPRINT.wheeled.gaugeTiles;
    const d0 = Math.hypot(centers[0].x - 5, centers[0].y - 5);
    const d1 = Math.hypot(centers[1].x - 5, centers[1].y - 5);
    expect(d0).toBeCloseTo(g);
    expect(d1).toBeCloseTo(g);
    // Mirrored through the vehicle's own position.
    expect(centers[0].x + centers[1].x).toBeCloseTo(10);
    expect(centers[0].y + centers[1].y).toBeCloseTo(10);
  });
});

describe('trackMarkCorners', () => {
  it('elongates along +x when facing east (0 turns)', () => {
    const corners = trackMarkCorners({ x: 0, y: 0 }, 0, 0.3, 0.05);
    const xs = corners.map((c) => c[0]);
    const zs = corners.map((c) => c[1]);
    expect(Math.max(...xs)).toBeCloseTo(0.3);
    expect(Math.min(...xs)).toBeCloseTo(-0.3);
    expect(Math.max(...zs)).toBeCloseTo(0.05);
    expect(Math.min(...zs)).toBeCloseTo(-0.05);
  });

  it('elongates along +y (world z) when facing south (0.25 turns)', () => {
    const corners = trackMarkCorners({ x: 0, y: 0 }, 0.25, 0.3, 0.05);
    const xs = corners.map((c) => c[0]);
    const zs = corners.map((c) => c[1]);
    expect(Math.max(...zs)).toBeCloseTo(0.3);
    expect(Math.min(...zs)).toBeCloseTo(-0.3);
    expect(Math.max(...xs)).toBeCloseTo(0.05);
    expect(Math.min(...xs)).toBeCloseTo(-0.05);
  });

  it('is centred on the given point regardless of facing', () => {
    const corners = trackMarkCorners({ x: 7, y: -3 }, 0.71, 0.2, 0.04);
    let sx = 0;
    let sy = 0;
    for (const [x, y] of corners) {
      sx += x;
      sy += y;
    }
    expect(sx / 4).toBeCloseTo(7);
    expect(sy / 4).toBeCloseTo(-3);
  });
});
