// GH-1360 S5b (design D10): `VEHICLE_TO_INFANTRY_GAP` 1 -> 2. A plain group order seats its first infantry rank this many rows behind the last
// vehicle rank, and a team is a circle of radius up to 0.45 (design 3.1), so every shipped hull must clear that circle at the first rank. At one
// row a Namer (1.22 long) needed 1.22 + 0.45 = 1.67 and the Tzav, the longest hull, 1.42 + 0.45 = 1.87; two rows (2.0 tiles) clear both.
//
// Not a sum read off the constant: each shipped hull is put through the REAL `assignFormation` (one hull and three teams on open ground), its
// capsule is written by the sim's own `hullCapsule` from the type's own footprint, a team circle of the design's ceiling radius is written by
// `pointBody`, and `capsuleOverlap` says how far apart they are. The hull is tried facing along the group's approach and the opposite way,
// the two worst cases for a hull whose capsule is centred off its origin (the Lavi's sits 0.22 behind it).
import { describe, expect, it } from 'vitest';
import { units } from '@lions/data';
import { assignFormation, VEHICLE_TO_INFANTRY_GAP, type FormationInput } from '../../packages/sim/src/formation';
import { fx } from '../../packages/sim/src/fixed';
import { capsuleOverlap, hullCapsule, pointBody } from '../../packages/sim/src/separation';

/** The design's foot radius ceiling (3.1): no team is bigger than this. */
const FOOT_R_MAX = 0.45;
const W = 40;
const H = 40;
/** Forward is -y (the group approaches from the south), so a hull facing forward faces north: 3/4 of a turn in the sim's 16-bit angle. */
const NORTH = 49152;
const SOUTH = 16384;

interface Hull {
  id: string;
  halfLen: number;
  halfWid: number;
  centre: number;
}

const hulls: Hull[] = Object.values(units as unknown as Record<string, { id: string; mobility?: { footprint?: { half_length_tiles: number; half_width_tiles: number; centre_along_tiles?: number } } }>)
  // A footprint is a ground hull's (an aircraft has none, so no air filter is needed: the sim's own air flag, `mobility.domain`, is authored on no unit file).
  .filter((u) => u.mobility?.footprint !== undefined)
  .map((u) => ({ id: u.id, halfLen: u.mobility!.footprint!.half_length_tiles, halfWid: u.mobility!.footprint!.half_width_tiles, centre: u.mobility!.footprint!.centre_along_tiles ?? 0 }))
  .filter((h) => h.halfLen > h.halfWid);

/** The tiles between a hull and the nearest of three teams seated behind it by `assignFormation`, with the hull facing `facing`; negative is overlap. */
function clearance(h: Hull, facing: number): number {
  const open = new Uint8Array(W * H);
  const input: FormationInput = {
    width: W,
    height: H,
    masks: [open, open],
    origins: [[20, 20], [20, 20]],
    clickX: 20,
    clickY: 20,
    fromX: 20,
    fromY: 30, // approaching from the south: forward is -y, ranks form toward +y
    units: [
      { id: 0, domain: 1, front: true },
      { id: 1, domain: 0, front: false },
      { id: 2, domain: 0, front: false },
      { id: 3, domain: 0, front: false },
    ],
    reserved: new Uint8Array(W * H),
  };
  const slots = assignFormation(input);
  const at = (id: number): [number, number] => {
    const s = slots.find((x) => x.id === id);
    if (s === undefined) throw new Error(`no slot for ${id}`);
    return [fx.from(s.x + 0.5), fx.from(s.y + 0.5)];
  };
  const cap = new Int32Array(10);
  const out = new Int32Array(4);
  const [hx, hy] = at(0);
  hullCapsule(hx, hy, facing, fx.from(h.halfLen), fx.from(h.halfWid), fx.from(h.centre), cap, 0);
  let worst = Infinity;
  for (const id of [1, 2, 3]) {
    const [tx, ty] = at(id);
    pointBody(tx, ty, fx.from(FOOT_R_MAX), cap, 5);
    worst = Math.min(worst, -fx.toNumber(capsuleOverlap(cap, 0, 5, out)));
  }
  return worst;
}

describe('the first infantry rank clears every shipped hull (GH-1360 S5b)', () => {
  it('there are hulls to check (the walk is not vacuous), the Tzav and the Namer among them', () => {
    expect(hulls.length).toBeGreaterThanOrEqual(12);
    expect(hulls.map((h) => h.id)).toEqual(expect.arrayContaining(['demo_tzav', 'ifv_namer', 'mbt_lavi', 'apc_eitan']));
  });
  it('the gap is the two rows the design asks for', () => {
    expect(VEHICLE_TO_INFANTRY_GAP).toBe(2);
  });
  it.each(hulls.map((h) => [h.id, h] as const))('%s: a team of radius 0.45 in the first infantry rank stands clear of the hull, facing along the approach or against it', (_id, h) => {
    for (const [name, facing] of [['along', NORTH], ['against', SOUTH]] as const) {
      expect(clearance(h, facing), `${h.id} facing ${name} the approach`).toBeGreaterThanOrEqual(0);
    }
  });
  it('the tightest hull is the Tzav, with the margin the design computes (2 - 1.42 - 0.45 = 0.13 tile)', () => {
    const tightest = hulls.map((h) => ({ id: h.id, gap: Math.min(clearance(h, NORTH), clearance(h, SOUTH)) })).sort((a, b) => a.gap - b.gap)[0];
    expect(tightest.id).toBe('demo_tzav');
    expect(tightest.gap).toBeCloseTo(0.13, 2);
  });
});
