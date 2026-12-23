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
  STAMP_SPACING_TILES,
  MAX_PLAUSIBLE_TRACK_STEP_TILES,
  trackKindFor,
  trackFootprintFor,
  stepTrackAccum,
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
    expect(trackFootprintFor('apc_kipod')).toEqual({ gaugeTiles: 0.502, halfLengthTiles: 0.22, halfWidthTiles: 0.091 });
    expect(trackFootprintFor('scout_shachaf')).toEqual({ gaugeTiles: 0.338, halfLengthTiles: 0.22, halfWidthTiles: 0.078 });
    expect(trackFootprintFor('aa_remetz')).toEqual({ gaugeTiles: 0.421, halfLengthTiles: 0.22, halfWidthTiles: 0.071 });
    expect(trackFootprintFor('demo_tzav')).toEqual({ gaugeTiles: 0.5, halfLengthTiles: 0.28, halfWidthTiles: 0.114 });
  });

  it('GH-3099: the twelve that drew at their kind have their own rows too, as literals', () => {
    const tracked = (gaugeTiles: number, halfWidthTiles: number) => ({ gaugeTiles, halfLengthTiles: 0.28, halfWidthTiles });
    const wheeled = (gaugeTiles: number, halfWidthTiles: number) => ({ gaugeTiles, halfLengthTiles: 0.22, halfWidthTiles });
    expect(trackFootprintFor('mbt_lavi')).toEqual(tracked(0.436, 0.107));
    expect(trackFootprintFor('mbt_lavi_camo')).toEqual(tracked(0.436, 0.107));
    expect(trackFootprintFor('spg_long_range')).toEqual(tracked(0.473, 0.085));
    expect(trackFootprintFor('spg_cluster')).toEqual(tracked(0.473, 0.085));
    expect(trackFootprintFor('ifv_namer')).toEqual(tracked(0.547, 0.114));
    expect(trackFootprintFor('veh_ambulance')).toEqual(tracked(0.547, 0.114));
    expect(trackFootprintFor('dozer_d9')).toEqual(tracked(0.519, 0.13));
    expect(trackFootprintFor('apc_eitan')).toEqual(wheeled(0.422, 0.061));
    expect(trackFootprintFor('jeep_shoded')).toEqual(wheeled(0.29, 0.058));
    expect(trackFootprintFor('technical')).toEqual(wheeled(0.236, 0.047));
    expect(trackFootprintFor('gun_truck')).toEqual(wheeled(0.392, 0.068));
    expect(trackFootprintFor('rocket_battery')).toEqual(wheeled(0.234, 0.047));
    // Every pair in the table is measured now: only the one-mark motorcycle is left on its kind.
    const onKind = Object.keys(VEHICLE_TRACK_KIND).filter((id) => !(id in VEHICLE_TRACK_FOOTPRINT));
    expect(onKind).toEqual(['moto_rpg']);
  });

  it("a vehicle without one draws with its kind's, and an id outside the table has none", () => {
    expect(trackFootprintFor('moto_rpg')).toBe(TRACK_FOOTPRINT.single);
    expect(trackFootprintFor('inf_squad')).toBeNull();
    expect(trackFootprintFor('heli_peten')).toBeNull();
  });

  it('every own row belongs to a vehicle in the table, is a pair, and keeps the stamp length of its kind', () => {
    const ids = Object.keys(VEHICLE_TRACK_FOOTPRINT);
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) {
      const kind = VEHICLE_TRACK_KIND[id];
      expect(kind, id).toBeDefined();
      expect(kind, id).not.toBe('single');
      const row = VEHICLE_TRACK_FOOTPRINT[id];
      expect(row.halfLengthTiles, id).toBe(TRACK_FOOTPRINT[kind].halfLengthTiles);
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

describe('stepTrackAccum', () => {
  it('accumulates without stamping below the spacing threshold', () => {
    const r = stepTrackAccum(0, STAMP_SPACING_TILES * 0.4, 0);
    expect(r.stamps).toBe(0);
    expect(r.accumTiles).toBeCloseTo(STAMP_SPACING_TILES * 0.4);
  });

  it('stamps exactly once on crossing the threshold, carrying the remainder', () => {
    const r = stepTrackAccum(STAMP_SPACING_TILES * 0.9, STAMP_SPACING_TILES * 0.3, 0);
    expect(r.stamps).toBe(1);
    expect(r.accumTiles).toBeCloseTo(STAMP_SPACING_TILES * 0.2);
  });

  it('stamps multiple times if a single tick crosses more than one spacing', () => {
    // Exactly at MAX_PLAUSIBLE_TRACK_STEP_TILES (2x spacing), not past it --
    // past it is the teleport case, covered separately below.
    const r = stepTrackAccum(0, STAMP_SPACING_TILES * 2, 0);
    expect(r.stamps).toBe(2);
    expect(r.accumTiles).toBeCloseTo(0);
  });

  it('treats a large single-tick displacement as a teleport, not driving', () => {
    const r = stepTrackAccum(0, MAX_PLAUSIBLE_TRACK_STEP_TILES + 1, 0);
    expect(r.stamps).toBe(0);
    expect(r.accumTiles).toBe(0);
  });

  it('measures displacement as a hypotenuse, not axis-separately', () => {
    // 0.3/0.4/0.5 tiles -- classic 3-4-5 triangle, so this also checks the
    // function is not silently summing |dx| + |dy|.
    const r = stepTrackAccum(0, 0.3, 0.4);
    expect(r.accumTiles + r.stamps * STAMP_SPACING_TILES).toBeCloseTo(0.5);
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
