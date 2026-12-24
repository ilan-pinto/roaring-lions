// GH-298 (officers, build plan GH-2796 slice S4): Ronen's fire distribution. A vehicle inside his `fire_distribution`
// aura (radius 6) counts a target as TAKEN when a lower-id flagged shooter held it last tick, and prefers an untaken
// one: the key is (focus, hurts, armourPreferred, !taken, rank). `firstEngager` is the scratch array that records the holder, refilled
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

// The lead's ruling of 22 Dec (PR 2880), on sim-guard's probe: anti-armour rounds stay on the tank. Two flagged tanks firing
// APFSDS, one enemy tank at 7.07 tiles from both, one rifle squad at 5.10. Under the first key, (hurts, !taken, rank), the
// higher id left the held tank for the free squad.
//   A (8.5, 9.5) and B (8.5, 11.5) to the MBT (15.5, 10.5): sqrt(7^2 + 1^2) = 7.07; to the squad (13.5, 10.5):
//   sqrt(5^2 + 1^2) = 5.10. Ranked, the squad reads 2 x 5.10 = 10.2, so a plain commander's tanks pick the MBT too.
//   The squad at (10.5, 10.5) is sqrt(2^2 + 1^2) = 2.24 off, ranked 4.47: nearer than the MBT even so.
describe('anti-armour rounds stay on the tank (the ruling of 22 Dec)', () => {
  const SABOT = { ...GUN, id: 'od_sabot', type: 'apfsds', penetration: 900 };
  const SABOT_TANK: UnitTypeJson = { ...TANK, id: 'od_sabot_tank', weapons: [SABOT] };
  /** An enemy tank that cannot hurt anyone: its gun has no reach, so it is ARMED (a firepower kill counts) and quiet. */
  const MBT: UnitTypeJson = { ...TANK, id: 'od_mbt', hull: { hp: 30000, armor: { front: 700, side: 700, rear: 700 } }, weapons: [{ ...GUN, range_tiles: 1, effective_range_tiles: 1 }] };
  const MBT_ID = 3;
  const SECOND_ID = 4;
  interface P { readonly plain?: boolean; readonly second?: 'squad' | 'mbt'; readonly secondAt?: readonly [number, number]; readonly shooters?: UnitTypeJson }
  function probe(o: P = {}): Sim {
    const sim = new Sim({ seed: 0x2880, width: 48, height: 32, capacity: 16 });
    const cmd = sim.addUnitType(o.plain === true ? PLAIN_COMMANDER : RONEN);
    const tank = sim.addUnitType(o.shooters ?? SABOT_TANK);
    const mbt = sim.addUnitType(MBT);
    const squad = sim.addUnitType({ ...HULK, id: 'od_squad' });
    const [sx, sy] = o.secondAt ?? [13.5, 10.5];
    sim.spawn(cmd, 0, at(6.5), at(10.5));
    sim.spawn(tank, 0, at(8.5), at(9.5));
    sim.spawn(tank, 0, at(8.5), at(11.5));
    sim.spawn(mbt, 1, at(15.5), at(10.5));
    sim.spawn(o.second === 'mbt' ? mbt : squad, 1, at(sx), at(sy));
    return sim;
  }
  const targets = (sim: Sim): number[] => [sim.state.curTarget[A], sim.state.curTarget[B]];

  it("sim-guard's probe: both keep the tank, held or not, as they do under a plain commander", () => {
    for (const plain of [false, true]) {
      const sim = probe({ plain });
      run(sim, 60);
      expect(sim.state.auraDistribute[B], `plain ${plain}`).toBe(plain ? 0 : 1);
      expect(targets(sim), `plain ${plain}`).toEqual([MBT_ID, MBT_ID]);
    }
  });

  it('it still splits two tanks between them', () => {
    const sim = probe({ second: 'mbt', secondAt: [17.5, 10.5] });
    run(sim, 60);
    expect(targets(sim)).toEqual([MBT_ID, SECOND_ID]);
  });

  it('a tank whose gun is dead is not preferred: the two split over it and the squad', () => {
    const sim = probe();
    sim.debugDisableFirepower(MBT_ID);
    run(sim, 60);
    // Ranked alike (both x2): the squad is nearer, so A takes it, and B the hulk A does not hold.
    expect(targets(sim)).toEqual([SECOND_ID, MBT_ID]);
  });

  it('under Ronen a sabot goes to the tank past a squad at 2.24 tiles; without him nearest still wins', () => {
    const near = { secondAt: [10.5, 10.5] } as const;
    const under = probe(near);
    run(under, 60);
    expect(targets(under)).toEqual([MBT_ID, MBT_ID]);
    const plain = probe({ ...near, plain: true });
    run(plain, 60);
    expect(targets(plain)).toEqual([SECOND_ID, SECOND_ID]);
  });

  it('an unarmed hard hull (a D9) counts as armour, its firepower killed or not (GH-2750): both leave the near squad', () => {
    for (const killed of [false, true]) {
      const sim = new Sim({ seed: 0x2880, width: 48, height: 32, capacity: 16 });
      const [ronen, tank, squad, dozer] = [RONEN, SABOT_TANK, { ...HULK, id: 'od_squad' }, { ...MBT, id: 'od_d9', weapons: [] }].map((t) => sim.addUnitType(t));
      sim.spawn(ronen, 0, at(6.5), at(10.5));
      sim.spawn(tank, 0, at(8.5), at(9.5));
      sim.spawn(tank, 0, at(8.5), at(11.5));
      sim.spawn(squad, 1, at(10.5), at(10.5)); // id 3
      const d9 = sim.spawn(dozer, 1, at(15.5), at(10.5)); // id 4
      if (killed) sim.debugDisableFirepower(d9);
      run(sim, 60);
      expect(targets(sim), `killed ${killed}`).toEqual([4, 4]);
    }
  });

  it('a dead tie goes to the lower id, with the aura and without', () => {
    for (const plain of [false, true]) {
      // A (8.5, 9.5) to (15.5, 8.5) and to (15.5, 10.5): sqrt(7^2 + 1^2) both ways.
      const sim = new Sim({ seed: 0x2880, width: 48, height: 32, capacity: 16 });
      const [cmd, tank, mbt] = [plain ? PLAIN_COMMANDER : RONEN, SABOT_TANK, MBT].map((t) => sim.addUnitType(t));
      sim.spawn(cmd, 0, at(6.5), at(10.5));
      sim.spawn(tank, 0, at(8.5), at(9.5));
      sim.spawn(mbt, 1, at(15.5), at(8.5)); // id 2
      sim.spawn(mbt, 1, at(15.5), at(10.5)); // id 3
      run(sim, 60);
      expect(sim.state.curTarget[1], `plain ${plain}`).toBe(2);
    }
  });

  it('the squad seen first changes nothing: the tank still wins the scan', () => {
    const sim = new Sim({ seed: 0x2880, width: 48, height: 32, capacity: 16 });
    const [ronen, tank, squad, mbt] = [RONEN, SABOT_TANK, { ...HULK, id: 'od_squad' }, MBT].map((t) => sim.addUnitType(t));
    sim.spawn(ronen, 0, at(6.5), at(10.5));
    sim.spawn(tank, 0, at(8.5), at(9.5));
    sim.spawn(tank, 0, at(8.5), at(11.5));
    sim.spawn(squad, 1, at(10.5), at(10.5)); // id 3, 2.24 off, ranked nearer than the MBT
    sim.spawn(mbt, 1, at(15.5), at(10.5)); // id 4
    run(sim, 60);
    expect(targets(sim)).toEqual([4, 4]);
  });

  it('the preference is his aura\'s, not the world\'s: a sabot tank outside his radius takes the near squad', () => {
    // Beside (12.5, 15.5), 7.81 from Ronen: the squad at (12.5, 13.5) is 2 off, ranked 4; the MBT sqrt(3^2 + 5^2) = 5.83.
    const sim = probe({ secondAt: [12.5, 13.5] });
    const far = sim.spawn(sim.addUnitType({ ...SABOT_TANK, id: 'od_sabot_far' }), 0, at(12.5), at(15.5));
    run(sim, 60);
    expect(sim.officersLive).toBe(true);
    expect(sim.state.auraDistribute[far]).toBe(0);
    expect(sim.state.curTarget[far]).toBe(SECOND_ID);
  });

  it('an autocannon has no such preference: B leaves a held light vehicle it can hurt for a free squad', () => {
    // 40 mm is hard (soft is 30 and under) and an autocannon of 90 hurts it: the same gun hurts both. The vehicle is nearer.
    const sim = new Sim({ seed: 0x2880, width: 48, height: 32, capacity: 16 });
    const light = { ...HULK, id: 'od_light', role: 'apc', hull: { hp: 3000, armor: { front: 40, side: 40, rear: 40 } } };
    const [ronen, tank, truck, squad] = [RONEN, { ...TANK, weapons: [{ ...GUN, type: 'autocannon', penetration: 90 }] }, light, { ...HULK, id: 'od_squad' }].map((t) => sim.addUnitType(t));
    expect(sim.unitTypes[truck].isSoft).toBe(false);
    sim.spawn(ronen, 0, at(6.5), at(10.5));
    sim.spawn(tank, 0, at(8.5), at(9.5));
    sim.spawn(tank, 0, at(8.5), at(11.5));
    sim.spawn(truck, 1, at(15.5), at(10.5)); // id 3
    sim.spawn(squad, 1, at(17.5), at(10.5)); // id 4
    run(sim, 60);
    expect(targets(sim)).toEqual([3, 4]);
  });
});
