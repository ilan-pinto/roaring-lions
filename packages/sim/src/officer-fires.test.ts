// GH-298 (officers, build plan GH-2796 slice S6): the fires officer in the sim. Two things: an indirect miss he can see
// lands at half the scatter, and the priority call's round pattern. The runtime's side of the call (who, when, what it
// costs) is `officer-priority-call.test.ts`.
//
// Every expected number is a literal with its arithmetic beside it, never a value read back from the code under test.
//   a miss: SCATTER_BASE 32768 + a 16-bit draw (0..65535) = 32768..98303, 0.5 to 1.5 tiles.
//   seen by him: x 0.5 = 16384..49151, 0.25 to 0.75 tiles. The aim point's own fx.mul rounds down, so one raw unit of
//     slack a term: an offset seen from outside is within 2 of half the unwatched one.
//   his sight is 12 tiles: 11.9 is inside, 12.1 is not.
//   the priority call: scatter fx.mul(19661, 32768) = 9830 (0.15 tiles); 3 s = 60 ticks; 600 = 39321600; 2 tiles = 131072;
//     1.2 = 78643.
import { describe, expect, it } from 'vitest';
import { fx, type Fx } from './fixed';
import { Sim, unitTypeFromJson, type SimEvent, type UnitTypeJson } from './sim';
import { FIRE_SUPPORT, FS_PRIORITY_CALL, PRIORITY_CALL_COOLDOWN_TICKS, PRIORITY_FREE_CALLS } from './tuning';

const SQUAD: UnitTypeJson = {
  id: 'of_squad', role: 'infantry',
  hull: { hp: 30000, armor: { front: 10, side: 10, rear: 10 }, suppression_resistance: 0 },
  mobility: { speed_tiles_s: 1.6 },
  sensors: { optics: 1, sight_tiles: 8, signature: 1 },
  weapons: [],
};
const tube = (type: string): NonNullable<UnitTypeJson['weapons']>[number] => ({
  id: `tube_${type}`, type, range_tiles: 14, effective_range_tiles: 12, accuracy: 0.3, penetration: 1, damage: 1, suppression: 0, rof_per_min: 20,
});
const MORTAR: UnitTypeJson = { ...SQUAD, id: 'of_mortar', weapons: [tube('mortar')] };
const ROCKET: UnitTypeJson = { ...SQUAD, id: 'of_rocket', weapons: [tube('rocket')] };
/** A direct-fire gun of the same numbers: he corrects no gun that sees its own target. */
const GUN: UnitTypeJson = { ...SQUAD, id: 'of_gun', weapons: [tube('he')] };
const CALL = { cooldown_s: 60, free_calls: 1, scatter_mult: 0.5 };
const SAGI: UnitTypeJson = {
  ...SQUAD, id: 'of_sagi', role: 'support',
  sensors: { optics: 1.6, sight_tiles: 12, signature: 0.5 },
  officer: { branch: 'fires' },
  aura: { observer: { indirect_scatter_mult: 0.5 } },
  abilities: ['garrison', 'call_strike'],
  orders: { call_strike: CALL },
};
/** The same man with no eye: the control arm. Same ids, same types registered, same draws. */
const BLIND: UnitTypeJson = { ...SAGI, id: 'of_blind', aura: undefined };
/** A second, better eye. */
const SHARP: UnitTypeJson = { ...SAGI, id: 'of_sharp', aura: { observer: { indirect_scatter_mult: 0.25 } } };

const at = (n: number): Fx => fx.from(n);
interface Insides {
  prActive: Uint8Array; prShooter: Int32Array; prAimX: Int32Array; prAimY: Int32Array;
  smoke: Uint8Array | Uint16Array; rng: { nextU32(id: number): number };
}
const inside = (sim: Sim): Insides => sim as unknown as Insides;

interface Arm {
  /** The observer's type, side and place. */
  readonly eye?: UnitTypeJson;
  readonly eyeSide?: 0 | 1;
  readonly eyeAt?: readonly [number, number];
  readonly gun?: UnitTypeJson;
  /** The firing side (the target is the other). */
  readonly side?: 0 | 1;
  /** Run once before each tick. */
  readonly each?: (sim: Sim, eye: number) => void;
}

/** A tube at (10.5, 10.5) and a target 8 tiles east that a spotter beside it keeps identified. 600 ticks; every miss's
 *  aim offset from the target, in raw units, and the next draw of the shooter's stream after the run. */
function shoot(arm: Arm): { off: [number, number][]; draw: number; hits: number } {
  const sim = new Sim({ seed: 0x2840, width: 48, height: 24, capacity: 16 });
  const side = arm.side ?? 0;
  const gunT = sim.addUnitType(arm.gun ?? MORTAR);
  const sq = sim.addUnitType(SQUAD);
  const eyeT = sim.addUnitType(arm.eye ?? SAGI);
  const gun = sim.spawn(gunT, side, at(10.5), at(10.5));
  const target = sim.spawn(sq, side === 0 ? 1 : 0, at(18.5), at(10.5));
  sim.spawn(sq, side, at(18.5), at(13.5));
  const eye = sim.spawn(eyeT, arm.eyeSide ?? side, at(arm.eyeAt?.[0] ?? 12.5), at(arm.eyeAt?.[1] ?? 8.5));
  const off: [number, number][] = [];
  let hits = 0;
  for (let t = 0; t < 600; t++) {
    arm.each?.(sim, eye);
    for (const e of sim.tick()) {
      if (e.kind !== 'fire' || e.shooter !== gun) continue;
      if (e.willHit) {
        hits++;
        continue;
      }
      const p = inside(sim);
      const k = p.prActive.findIndex((on, i) => on === 1 && p.prShooter[i] === gun);
      off.push([p.prAimX[k] - sim.state.posX[target], p.prAimY[k] - sim.state.posY[target]]);
    }
  }
  return { off, hits, draw: inside(sim).rng.nextU32(gun) };
}

const far = (o: readonly [number, number]): number => Math.hypot(o[0], o[1]);
/** Each of `a`'s misses is `k` times as far off as `b`'s, the same way. */
function expectScaled(a: ReturnType<typeof shoot>, b: ReturnType<typeof shoot>, k: number): void {
  expect(b.off.length, 'the control fired and missed').toBeGreaterThanOrEqual(5);
  expect(a.off.length).toBe(b.off.length);
  a.off.forEach((o, i) => {
    expect(Math.abs(o[0] - b.off[i][0] * k)).toBeLessThanOrEqual(2);
    expect(Math.abs(o[1] - b.off[i][1] * k)).toBeLessThanOrEqual(2);
  });
}

describe('observed indirect fire', () => {
  const blind = shoot({ eye: BLIND });

  it('a mortar miss he sees lands at half the scatter; the hits, and the shooter\'s next draw, are the unwatched arm\'s', () => {
    const seen = shoot({});
    expectScaled(seen, blind, 0.5);
    for (const o of blind.off) {
      expect(far(o)).toBeGreaterThanOrEqual(32766);
      expect(far(o)).toBeLessThanOrEqual(98305);
    }
    for (const o of seen.off) {
      expect(far(o)).toBeGreaterThanOrEqual(16382);
      expect(far(o)).toBeLessThanOrEqual(49154);
    }
    expect(seen.hits).toBe(blind.hits); // he tightens the miss, never makes it a hit
    expect(seen.draw).toBe(blind.draw); // the same number of draws, so no stream shifts (invariant 3)
  });

  it('a rocket too, but not a direct-fire gun', () => {
    expectScaled(shoot({ gun: ROCKET }), shoot({ gun: ROCKET, eye: BLIND }), 0.5);
    expectScaled(shoot({ gun: GUN }), shoot({ gun: GUN, eye: BLIND }), 1);
  });

  it('the best of two eyes counts, once: 0.25, not 0.125', () => {
    expectScaled(shoot({ eye: SHARP }), blind, 0.25);
    // Both orders of id: the first seen must not be multiplied into the second, nor the last one win.
    const second = (first: UnitTypeJson, other: UnitTypeJson): Arm => ({
      eye: first, each: (sim) => { if (sim.tickCount === 0) sim.spawn(sim.addUnitType(other), 0, at(12.5), at(6.5)); },
    });
    const none = shoot(second(BLIND, { ...BLIND, id: 'of_blind2' }));
    expectScaled(shoot(second(SHARP, SAGI)), none, 0.25);
    expectScaled(shoot(second(SAGI, SHARP)), none, 0.25);
  });

  it('not when he is pinned, dead, below ground, out of sight range or behind smoke', () => {
    const same = (arm: Arm): void => expectScaled(shoot(arm), shoot({ ...arm, eye: BLIND }), 1);
    same({ each: (sim, eye) => { sim.state.suppression[eye] = 131072; } });
    same({ each: (sim, eye) => { if (sim.tickCount === 0) sim.debugKill(eye); } });
    same({ each: (sim, eye) => { if (sim.tickCount === 0) sim.putInTunnel(eye, sim.addTunnel({ id: 'tn_of', points: [[8, 3], [14, 3]], dig_tiles_per_s: 1 })); } });
    same({ eyeAt: [31.5, 10.5] }); // 13 tiles
    same({ eyeAt: [18.5, 4.5], each: (sim) => { for (const y of [6, 7, 8]) inside(sim).smoke[y * 48 + 18] = 255; } });
  });

  it('KDF only: an enemy tube gets nothing, from his own eye or ours', () => {
    expectScaled(shoot({ side: 1 }), shoot({ side: 1, eye: BLIND }), 1);
    expectScaled(shoot({ side: 1, eyeSide: 0 }), shoot({ side: 1, eyeSide: 0, eye: BLIND }), 1);
    expectScaled(shoot({ eyeSide: 1 }), shoot({ eyeSide: 1, eye: BLIND }), 1); // and an enemy eye tightens none of ours
  });
});

describe('canObserve', () => {
  function world(): { sim: Sim; sagi: number } {
    const sim = new Sim({ seed: 7, width: 48, height: 24, capacity: 16 });
    const t = sim.addUnitType(SAGI);
    return { sim, sagi: sim.spawn(t, 0, at(10.5), at(10.5)) };
  }

  it('sight 12: a point 11.9 tiles off, not one 12.1 off, and nothing off the map', () => {
    const { sim, sagi } = world();
    expect(sim.canObserve(sagi, at(22.4), at(10.5))).toBe(true);
    expect(sim.canObserve(sagi, at(22.6), at(10.5))).toBe(false);
    for (const [x, y] of [[-0.5, 10.5], [10.5, -0.5], [48.5, 10.5], [10.5, 24.5]]) expect(sim.canObserve(sagi, at(x), at(y))).toBe(false);
    for (const id of [-1, 1, 99]) expect(sim.canObserve(id, at(12.5), at(10.5))).toBe(false);
  });

  it('a building between blocks it; so does a screen thick enough, and a thin one does not', () => {
    const { sim, sagi } = world();
    const see = (): boolean => sim.canObserve(sagi, at(18.5), at(10.5));
    expect(see()).toBe(true);
    const smoke = inside(sim).smoke;
    smoke[10 * 48 + 14] = 255; // one tile: under SMOKE_BLOCKS_AT 320
    expect(see()).toBe(true);
    smoke[10 * 48 + 15] = 255; // two: 510
    expect(see()).toBe(false);
    smoke[10 * 48 + 14] = 0;
    smoke[10 * 48 + 15] = 0;
    expect(see()).toBe(true);
    sim.addStructure(sim.addStructureType({ id: 'of_wall', hp_per_tile: 300 }), [10 * 48 + 14]);
    expect(see()).toBe(false);
  });

  it('pinned, dead or below ground he sees nothing', () => {
    const a = world();
    a.sim.debugSuppress(a.sagi, 65536);
    a.sim.tick();
    expect(a.sim.state.pinned[a.sagi]).toBe(1);
    expect(a.sim.canObserve(a.sagi, at(12.5), at(10.5))).toBe(false);
    const b = world();
    b.sim.debugKill(b.sagi);
    b.sim.tick();
    expect(b.sim.canObserve(b.sagi, at(12.5), at(10.5))).toBe(false);
    const c = world();
    c.sim.putInTunnel(c.sagi, c.sim.addTunnel({ id: 'tn_co', points: [[8, 8], [14, 8]], dig_tiles_per_s: 1 }));
    expect(c.sim.canObserve(c.sagi, at(12.5), at(10.5))).toBe(false);
  });

  it('from a window: the eye is the building\'s nearest tile, not its middle', () => {
    const { sim } = world();
    // Tiles 10..13 of row 5: middle x 12, nearest window x 13.5. The point is 11.5 from the window and 13 from the middle.
    const hut = sim.addStructure(sim.addStructureType({ id: 'of_hut', hp_per_tile: 300, garrison_slots: 2 }), [10, 11, 12, 13].map((x) => 5 * 48 + x));
    const man = sim.spawn(0, 0, at(12), at(6.5));
    sim.queueCommand({ kind: 'garrison', ids: [man], structure: hut });
    for (let k = 0; k < 200 && sim.state.garrisonedIn[man] < 0; k++) sim.tick();
    expect(sim.state.garrisonedIn[man]).toBe(hut);
    expect(sim.canObserve(man, at(25), at(5.5))).toBe(true);
    expect(sim.canObserve(man, at(26), at(5.5))).toBe(false); // 12.5 from the window
  });

  it('from an upper floor he sees over a rise that hides the same point from the ground', () => {
    // Ground 2 levels up halfway (x 18): on flat ground the line is 1 up, so it blocks. From the third floor (lift 2) the
    // line at x 18 is above it: (3 + 1) / 2 = 2 up, or more from the nearer side, and 2 is not above 2.
    const run = (floors: number): boolean => {
      const { sim } = world();
      sim.elevation[5 * 48 + 18] = 2;
      const hut = sim.addStructure(sim.addStructureType({ id: 'of_tower', hp_per_tile: 300, garrison_slots: 2, floors }), [5 * 48 + 13]);
      const man = sim.spawn(0, 0, at(13.5), at(6.5));
      sim.queueCommand({ kind: 'garrison', ids: [man], structure: hut });
      for (let k = 0; k < 200 && sim.state.garrisonedIn[man] < 0; k++) sim.tick();
      expect(sim.state.garrisonedIn[man]).toBe(hut);
      return sim.canObserve(man, at(23.5), at(5.5));
    };
    expect(run(3)).toBe(true);
    expect(run(1)).toBe(false);
  });

  it('a field work\'s sight_bonus is his too: 13.5 tiles from the window with 2 more, not without', () => {
    const run = (bonus: number): boolean => {
      const { sim } = world();
      const type = sim.addStructureType({ id: 'of_post', hp_per_tile: 300, garrison_slots: 2, aura: { garrison: { range_bonus: 0, sight_bonus: bonus } } });
      const post = sim.addStructure(type, [5 * 48 + 13], { owner: 0 });
      const man = sim.spawn(0, 0, at(13.5), at(6.5));
      sim.queueCommand({ kind: 'garrison', ids: [man], structure: post });
      for (let k = 0; k < 200 && sim.state.garrisonedIn[man] < 0; k++) sim.tick();
      expect(sim.state.garrisonedIn[man]).toBe(post);
      return sim.canObserve(man, at(27), at(5.5));
    };
    expect([run(2), run(0)]).toEqual([true, false]);
  });

  it('from inside a carrier he still sees, as detection lets a rider (an officer aboard may act: the ruling of 22 Dec)', () => {
    const { sim } = world();
    const apc = sim.spawn(sim.addUnitType({ ...SQUAD, id: 'of_apc', role: 'apc', hull: { hp: 900, armor: { front: 100, side: 100, rear: 100 }, transport_slots: 4 } }), 0, at(12.5), at(8.5));
    const man = sim.spawn(0, 0, at(12.5), at(8.5));
    expect(sim.embarkAtSpawn(apc, man)).toBe(true);
    sim.tick();
    expect(sim.state.carriedBy[man]).toBe(apc);
    expect(sim.canObserve(man, at(12.5), at(10.5))).toBe(true);
  });

  it('a man who is down sees nothing', () => {
    const { sim, sagi } = world();
    expect(sim.canObserve(sagi, at(12.5), at(10.5))).toBe(true);
    (sim as unknown as { woundState: Uint8Array }).woundState[sagi] = 1;
    expect(sim.canObserve(sagi, at(12.5), at(10.5))).toBe(false);
  });

  it('is a pure read: the hash and the next draw are the same after a sweep of the map', () => {
    const { sim, sagi } = world();
    const twin = world();
    for (let k = 0; k < 5; k++) { sim.tick(); twin.sim.tick(); }
    const before = sim.hash();
    let seen = 0;
    for (let y = 0; y < 24; y++) for (let x = 0; x < 48; x++) if (sim.canObserve(sagi, at(x + 0.5), at(y + 0.5))) seen++;
    expect(seen).toBeGreaterThan(100);
    expect(sim.hash()).toBe(before);
    expect(inside(sim).rng.nextU32(sagi)).toBe(inside(twin.sim).rng.nextU32(twin.sagi));
  });
});

describe('the priority call\'s rounds', () => {
  it('the air strike with half the scatter, appended after the three kinds before it', () => {
    expect(FS_PRIORITY_CALL).toBe(3);
    expect(FIRE_SUPPORT).toHaveLength(4);
    expect(FIRE_SUPPORT[3]).toEqual({
      rounds: 1, spacingTicks: 0, delayTicks: 60, scatter: 9830, damage: 39321600, splash: 131072, suppression: 78643,
      payload: 'he', wideScatter: false, coverProtects: false,
    });
    expect(PRIORITY_CALL_COOLDOWN_TICKS).toBe(1200);
    expect(PRIORITY_FREE_CALLS).toBe(1);
  });

  it('forty calls all fall within 0.15 tiles, where the air strike does not; both take two draws', () => {
    const calls = (profile: number): { worst: number; draw: number } => {
      const sim = new Sim({ seed: 0x51, width: 48, height: 24, capacity: 4 });
      const sagi = sim.spawn(sim.addUnitType(SAGI), 0, at(10.5), at(10.5));
      for (let k = 0; k < 40; k++) sim.queueCommand({ kind: 'callStrike', caller: sagi, x: at(30.5), y: at(10.5), profile });
      const ev: SimEvent[] = [];
      for (let t = 0; t < 62; t++) ev.push(...sim.tick());
      const hits = ev.filter((e) => e.kind === 'strike');
      expect(hits).toHaveLength(40);
      return {
        worst: Math.max(...hits.map((e) => (e.kind === 'strike' ? Math.hypot(e.x - at(30.5), e.y - at(10.5)) : 0))),
        draw: inside(sim).rng.nextU32(sagi),
      };
    };
    const priority = calls(3);
    const air = calls(0);
    expect(priority.worst).toBeLessThanOrEqual(9832);
    expect(priority.worst).toBeGreaterThan(6554); // 0.1: it does use its band
    expect(air.worst).toBeGreaterThan(9832);
    expect(priority.draw).toBe(air.draw);
  });
});

describe('the fires officer\'s type', () => {
  it('parses the eye and the call; a plain unit has neither', () => {
    expect([unitTypeFromJson(SAGI).observerScatter, unitTypeFromJson(SAGI).priorityCaller]).toEqual([32768, true]);
    expect([unitTypeFromJson(SQUAD).observerScatter, unitTypeFromJson(SQUAD).priorityCaller]).toEqual([null, false]);
    expect(unitTypeFromJson(SAGI).orders).toBeNull(); // no charged order: his call is the runtime's
  });

  it('refuses an eye outside (0, 1], and call numbers the tables do not hold', () => {
    for (const m of [0, -0.5, 1.1, 1e-6 /* 0 in Q16.16: every miss would land dead on */]) expect(() => unitTypeFromJson({ ...SAGI, aura: { observer: { indirect_scatter_mult: m } } })).toThrow(/indirect_scatter_mult/);
    expect(() => unitTypeFromJson({ ...SAGI, orders: { call_strike: { ...CALL, cooldown_s: 45 } } })).toThrow(/cooldown_s must be 60, got 45/);
    expect(() => unitTypeFromJson({ ...SAGI, orders: { call_strike: { ...CALL, free_calls: 2 } } })).toThrow(/free_calls must be 1, got 2/);
    expect(() => unitTypeFromJson({ ...SAGI, orders: { call_strike: { ...CALL, scatter_mult: 0.4 } } })).toThrow(/scatter_mult must be 0.5, got 0.4/);
    expect(() => unitTypeFromJson({ ...SAGI, abilities: ['garrison'] })).toThrow(/call_strike ability/);
    expect(() => unitTypeFromJson({ ...SAGI, officer: undefined })).toThrow(/officer block/);
  });
});
