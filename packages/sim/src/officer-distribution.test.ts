// GH-298 (officers, build plan GH-2796 slice S4): Ronen's fire distribution. A vehicle inside his `fire_distribution`
// aura (radius 6) counts a target as TAKEN when a lower-id flagged shooter held it last tick, and prefers an untaken
// one: the key is (focus, hurts, !taken, rank). `firstEngager` is the scratch array that records the holder, refilled
// at the head of stepCombat while `officerLive`.
//
// The world: Ronen's command tank (id 0) and two gun tanks A (id 1) and B (id 2) inside his radius, two enemy hulks
// east of them: T1 at 7 tiles from both, T2 at 9. Nearest-first sends both tanks to T1; distribution sends B to T2.
// Every expected id is a literal from the spawn order, never read back from the code under test:
//   Ronen (6.5, 10.5) to A (8.5, 9.5) and B (8.5, 11.5): sqrt(2^2 + 1^2) = 2.24 tiles, inside 6.
//   A and B to T1 (15.5, 10.5): sqrt(7^2 + 1^2) = 7.07; to T2 (17.5, 10.5): sqrt(9^2 + 1^2) = 9.06; gun range 10.
//   B at (12.5, 15.5) instead: sqrt(6^2 + 5^2) = 7.81 from Ronen, outside 6, so unflagged; T1 sqrt(3^2 + 5^2) = 5.83 and
//   T2 sqrt(5^2 + 5^2) = 7.07 from it, both in range. A at (12.5, 15.5) with B in place: A unflagged, B flagged.
//   An ARMOURED T2 (front 700 against the gun's 30) is a target the gun cannot hurt.
// The gun does 1 damage a round at 60 rounds a minute against 3000 hp, so nothing dies inside the 260 ticks read.
import { describe, expect, it } from 'vitest';
import { fx, type Fx } from './fixed';
import { Sim, type UnitTypeJson } from './sim';

const GUN = {
  id: 'od_gun',
  type: 'small_arms',
  range_tiles: 10,
  effective_range_tiles: 8,
  accuracy: 0.5,
  penetration: 30,
  damage: 1,
  suppression: 1,
  rof_per_min: 60,
};
const TANK: UnitTypeJson = {
  id: 'od_tank', role: 'mbt',
  hull: { hp: 3000, armor: { front: 700, side: 300, rear: 150 } },
  mobility: { speed_tiles_s: 1.1 },
  sensors: { optics: 1, sight_tiles: 12, signature: 1 },
  weapons: [GUN],
};
const PLAIN_COMMANDER: UnitTypeJson = { ...TANK, id: 'od_plain', weapons: [] };
const RONEN: UnitTypeJson = {
  ...PLAIN_COMMANDER, id: 'od_ronen', officer: { branch: 'armour' },
  aura: { area: [{ radius: 6, affects: 'vehicle', supp_recovery_mult: 1.5, fire_distribution: true }] },
};
/** An unarmed, armoured hulk: the gun cannot hurt it. */
const ARMOURED_HULK_ID = 'od_armoured_hulk';
/** An unarmed, soft hulk: a target that never shoots back and never dies here. */
const HULK: UnitTypeJson = {
  id: 'od_hulk', role: 'infantry',
  hull: { hp: 3000, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1 },
  sensors: { optics: 1, sight_tiles: 4, signature: 1 },
  weapons: [],
};

const at = (n: number): Fx => fx.from(n);
const UNSET = 0x7fffffff;
// Spawn order, so ids are literals.
const A = 1;
const B = 2;
const T1 = 3;
const T2 = 4;

interface Opts {
  /** Ronen (default) or a plain unarmed tank in his place, the control. */
  readonly commander?: 'ronen' | 'plain';
  /** B beside Ronen (default) or 7.81 tiles off at (12.5, 15.5), outside his radius, both hulks in range. */
  readonly bFar?: boolean;
  /** A at (12.5, 15.5), outside his radius, instead of beside him. */
  readonly aFar?: boolean;
  /** T2 armoured: the gun cannot hurt it. */
  readonly t2Armoured?: boolean;
  /** Field T2 (default) or only T1. */
  readonly secondTarget?: boolean;
}

function world(o: Opts = {}): Sim {
  const sim = new Sim({ seed: 0x2984, width: 48, height: 32, capacity: 16 });
  const cmd = sim.addUnitType(o.commander === 'plain' ? PLAIN_COMMANDER : RONEN);
  const tank = sim.addUnitType(TANK);
  const hulk = sim.addUnitType(HULK);
  const armoured = sim.addUnitType({ ...HULK, id: ARMOURED_HULK_ID, hull: { hp: 3000, armor: { front: 700, side: 700, rear: 700 } } });
  sim.spawn(cmd, 0, at(6.5), at(10.5));
  if (o.aFar === true) sim.spawn(tank, 0, at(12.5), at(15.5));
  else sim.spawn(tank, 0, at(8.5), at(9.5));
  if (o.bFar === true) sim.spawn(tank, 0, at(12.5), at(15.5));
  else sim.spawn(tank, 0, at(8.5), at(11.5));
  sim.spawn(hulk, 1, at(15.5), at(10.5));
  if (o.secondTarget !== false) sim.spawn(o.t2Armoured === true ? armoured : hulk, 1, at(17.5), at(10.5));
  return sim;
}

function run(sim: Sim, ticks: number): void {
  for (let i = 0; i < ticks; i++) sim.tick();
}

describe("Ronen's fire distribution (officers S4)", () => {
  it('two flagged shooters split over two targets; the lower id keeps the nearer', () => {
    const sim = world();
    run(sim, 60);
    expect(sim.officersLive).toBe(true);
    expect(sim.state.auraDistribute[A]).toBe(1);
    expect(sim.state.auraDistribute[B]).toBe(1);
    expect(sim.state.curTarget[A]).toBe(T1);
    expect(sim.state.curTarget[B]).toBe(T2);
    // What the last tick's selectTarget read: A held T1, B held T2.
    expect(sim.firstEngagerOf(T1)).toBe(A);
    expect(sim.firstEngagerOf(T2)).toBe(B);
  });

  it('the control: with a plain tank in place of Ronen both shoot the nearer target, and nothing is recorded', () => {
    const sim = world({ commander: 'plain' });
    run(sim, 60);
    expect(sim.officersLive).toBe(false);
    expect(sim.state.curTarget[A]).toBe(T1);
    expect(sim.state.curTarget[B]).toBe(T1);
    expect(sim.firstEngagerOf(T1)).toBe(UNSET);
    expect(sim.firstEngagerOf(T2)).toBe(UNSET);
  });

  it('a higher-id tank outside his radius is not flagged: it ignores the claim and takes the nearer target', () => {
    const sim = world({ bFar: true });
    run(sim, 60);
    expect(sim.state.auraDistribute[A]).toBe(1);
    expect(sim.state.auraDistribute[B]).toBe(0);
    expect(sim.state.curTarget[A]).toBe(T1);
    // B at (12.5, 15.5): T1 at 5.83 tiles, T2 at 7.07, both in range; A (flagged, lower id) holds T1.
    expect(sim.firstEngagerOf(T1)).toBe(A);
    expect(sim.state.curTarget[B]).toBe(T1);
  });

  it('an unflagged lower-id tank claims nothing: the flagged tank above it is not pushed off', () => {
    const sim = world({ aFar: true });
    run(sim, 60);
    expect(sim.state.auraDistribute[A]).toBe(0);
    expect(sim.state.auraDistribute[B]).toBe(1);
    expect(sim.state.curTarget[A]).toBe(T1);
    expect(sim.state.curTarget[B]).toBe(T1);
    expect(sim.firstEngagerOf(T1)).toBe(B);
  });

  it('hurts outranks taken: B stays on the taken target its gun can hurt, not the free one it cannot', () => {
    const sim = world({ t2Armoured: true });
    run(sim, 60);
    expect(sim.state.curTarget[A]).toBe(T1);
    expect(sim.state.curTarget[B]).toBe(T1);
    expect(sim.firstEngagerOf(T1)).toBe(A);
  });

  it('no target swapping over 200 ticks', () => {
    const sim = world();
    run(sim, 60);
    let changes = 0;
    let lastA = sim.state.curTarget[A];
    let lastB = sim.state.curTarget[B];
    for (let i = 0; i < 200; i++) {
      sim.tick();
      if (sim.state.curTarget[A] !== lastA) changes++;
      if (sim.state.curTarget[B] !== lastB) changes++;
      lastA = sim.state.curTarget[A];
      lastB = sim.state.curTarget[B];
    }
    expect(changes).toBe(0);
    expect(lastA).toBe(T1);
    expect(lastB).toBe(T2);
  });

  it('taken is a preference, not an exclusion: with one target both shoot it', () => {
    const sim = world({ secondTarget: false });
    run(sim, 60);
    expect(sim.state.curTarget[A]).toBe(T1);
    expect(sim.state.curTarget[B]).toBe(T1);
    expect(sim.firstEngagerOf(T1)).toBe(A);
  });

  it('a focus order always wins: B ordered onto T1, which A holds, shoots T1', () => {
    const sim = world();
    run(sim, 60);
    expect(sim.state.curTarget[B]).toBe(T2);
    sim.queueCommand({ kind: 'attack', ids: [B], target: T1 });
    run(sim, 5);
    expect(sim.state.curTarget[A]).toBe(T1);
    expect(sim.state.curTarget[B]).toBe(T1);
  });

  it('a firepower-killed hull holds nothing: B takes the nearer target back', () => {
    const sim = world();
    run(sim, 60);
    expect(sim.state.curTarget[B]).toBe(T2);
    sim.debugDisableFirepower(A);
    run(sim, 3);
    expect(sim.state.curTarget[B]).toBe(T1);
    expect(sim.firstEngagerOf(T1)).toBe(B);
  });
});
