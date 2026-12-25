import { describe, expect, it } from 'vitest';
import { fx, type Fx } from './fixed';
import { COST_ORTH } from './flowfield';
import { Sim, type UnitTypeJson } from './sim';
import { MED_IDLE, MED_TENDING, MED_TO_WOUNDED, MED_TO_WOUNDED_ORDERED, MED_TREATING, MEDIC_FAR_PICK_EVERY, MEDIC_FAR_SQ, MEDIC_TAKEOVER_COST } from './tuning';

// GH-3158: a fallen man goes to the medic who is clearly nearer, not to whoever claimed him first. Every type is test-only.
const WOUNDED: UnitTypeJson = {
  id: 'mc_wounded', role: 'wounded',
  hull: { hp: 30, armor: { front: 0, side: 0, rear: 0 }, can_embark: true },
  mobility: { speed_tiles_s: 0.12 }, sensors: { optics: 0.5, sight_tiles: 0, signature: 0.3 },
};
const BLEEDER: UnitTypeJson = {
  id: 'mc_bleeder', role: 'infantry',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 }, figures: 4, wounds: { wound_chance: 1, bleed_s: 60, type: 'mc_wounded' } },
  mobility: { speed_tiles_s: 1 }, sensors: { optics: 1, sight_tiles: 0, signature: 1 }, weapons: [],
};
const MEDIC: UnitTypeJson = {
  id: 'mc_medic', role: 'infantry', abilities: ['rescue'],
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 }, figures: 2, transport_slots: 1, can_carry: ['wounded'] },
  mobility: { speed_tiles_s: 0.95 }, sensors: { optics: 1, sight_tiles: 0, signature: 1 },
  rescue: { radius_tiles: 24, treat_s: 6, drag_speed_mult: 0.5, carry_speed_mult: 0.75 },
};

/** One fallen man at (2.5, 5.5), a first medic `far` tiles east of him who sets off, then a second `near` tiles north. */
function scene(far: number, near: number) {
  const sim = new Sim({ seed: 0x3158_0002, width: 32, height: 16, capacity: 32 });
  const w = sim.addUnitType(WOUNDED);
  const b = sim.addUnitType(BLEEDER);
  const m = sim.addUnitType(MEDIC);
  sim.spawn(w, 0, fx.from(0.5), fx.from(15.5));
  sim.debugKill(0);
  const squad = sim.spawn(b, 0, fx.from(2.5), fx.from(5.5));
  const man = sim.entityCount;
  (sim as unknown as { applyDamage(t: number, d: Fx, by: number): void }).applyDamage(squad, fx.fromInt(100), squad);
  const first = sim.spawn(m, 0, fx.from(2.5 + far), fx.from(5.5));
  sim.tick();
  const second = sim.spawn(m, 0, fx.from(2.5), fx.from(5.5 + near));
  const tick = (n: number): void => {
    for (let k = 0; k < n; k++) sim.tick();
  };
  const job = (id: number): [number, number] => [sim.state.medState[id] as number, sim.state.medTarget[id] as number];
  return { sim, man, first, second, tick, job };
}

describe('the nearer free medic gets the man (GH-3158)', () => {
  it('a medic clearly nearer takes him over, and the first one stops', () => {
    const s = scene(7.5, 3);
    expect(s.job(s.first)).toEqual([MED_TO_WOUNDED, s.man]);
    s.tick(1);
    expect(s.job(s.second)).toEqual([MED_TO_WOUNDED, s.man]);
    expect(s.job(s.first)).toEqual([MED_IDLE, -1]);
    const x = s.sim.state.posX[s.first];
    s.tick(40);
    expect(s.sim.state.posX[s.first]).toBe(x);
    expect(s.job(s.second)[1]).toBe(s.man); // and it never swaps back
  });

  it('nearer by less than the margin does not take him', () => {
    const s = scene(7.5, 6);
    s.tick(40);
    expect(s.job(s.first)).toEqual([MED_TO_WOUNDED, s.man]);
    expect(s.job(s.second)).toEqual([MED_IDLE, -1]);
    expect(MEDIC_TAKEOVER_COST / COST_ORTH).toBe(3);
  });

  it('a job the player ordered is never taken over', () => {
    const s = scene(7.5, 3);
    s.sim.queueCommand({ kind: 'rescue', ids: [s.first], target: s.man });
    s.tick(40);
    expect(s.job(s.first)).toEqual([MED_TO_WOUNDED_ORDERED, s.man]);
    expect(s.job(s.second)).toEqual([MED_IDLE, -1]);
  });

  it('a medic already treating him keeps him', () => {
    const s = scene(1.5, 4);
    s.tick(40);
    expect(s.job(s.first)).toEqual([MED_TREATING, s.man]);
    expect(s.job(s.second)).toEqual([MED_IDLE, -1]);
  });

});

const GUN: UnitTypeJson = {
  id: 'mc_gun', role: 'infantry',
  hull: { hp: 4000, armor: { front: 10, side: 10, rear: 10 }, figures: 4 },
  mobility: { speed_tiles_s: 1 }, sensors: { optics: 1, sight_tiles: 0, signature: 1 },
  weapons: [{ id: 'g', type: 'small_arms', range_tiles: 30, effective_range_tiles: 30, accuracy: 0.01, penetration: 0, damage: 0, suppression: 0, rof_per_min: 6 }],
};
const TENDER: UnitTypeJson = {
  ...MEDIC, id: 'mc_tender',
  rescue: { radius_tiles: 24, treat_s: 6, drag_speed_mult: 0.5, carry_speed_mult: 0.75, tend_radius_tiles: 6 },
  aura: { area: [{ radius: 2.5, affects: 'foot', heal_per_s: 0.02, heal_cap: 1.0, stationary: true }] },
};

/** A fallen man at (2.5, 5.5) in the sight of an identified gun at (28.5, 5.5) until `quiet`, and a medic `off` tiles from him. */
function underFire(off: number, tender = false) {
  const sim = new Sim({ seed: 0x3158_0003, width: 32, height: 16, capacity: 32 });
  const w = sim.addUnitType(WOUNDED);
  const b = sim.addUnitType(BLEEDER);
  const m = sim.addUnitType(tender ? TENDER : MEDIC);
  const g = sim.addUnitType(GUN);
  sim.spawn(w, 0, fx.from(0.5), fx.from(15.5));
  sim.debugKill(0);
  const gun = sim.spawn(g, 1, fx.from(28.5), fx.from(5.5));
  const squad = sim.spawn(b, 0, fx.from(2.5), fx.from(5.5));
  const man = sim.entityCount;
  const hit = sim as unknown as { applyDamage(t: number, d: Fx, by: number): void };
  hit.applyDamage(squad, fx.fromInt(100), gun);
  const medic = sim.spawn(m, 0, fx.from(2.5), fx.from(5.5 + off));
  if (tender) {
    const hurt = sim.spawn(b, 0, fx.from(3.5), fx.from(5.5 + off));
    sim.state.hp[hurt] = fx.fromInt(200); // damaged, and no man falls from it
  }
  const state = { quiet: false };
  const contact = (sim as unknown as { contact: Int32Array }).contact;
  const run = (n: number): number[] => {
    const states: number[] = [];
    for (let k = 0; k < n; k++) {
      contact[gun] = state.quiet ? 0 : 65536;
      sim.tick();
      states.push(sim.state.medState[medic] as number);
    }
    return states;
  };
  return { sim, medic, man, state, run };
}

describe('a far man is fetched only when his tile is not under fire (GH-3158)', () => {
  it('under fire, 9 tiles off: the medic stays; once nothing identified can see the man, he goes within a second', () => {
    const s = underFire(9);
    expect(s.run(100).every((x) => x === MED_IDLE)).toBe(true);
    s.state.quiet = true;
    expect(s.run(MEDIC_FAR_PICK_EVERY)).toContain(MED_TO_WOUNDED);
    expect(MEDIC_FAR_SQ / 65536).toBe(64);
  });

  it('a man past 8 tiles with no route to him is not picked: the medic would only stand at the wall', () => {
    const s = underFire(9);
    s.state.quiet = true;
    for (let y = 4; y <= 6; y++) for (let x = 1; x <= 3; x++) if (x !== 2 || y !== 5) s.sim.setBlocked(x, y, true);
    expect(s.run(100).every((x) => x === MED_IDLE)).toBe(true);
  });

  it('under fire, 7 tiles off: he goes at once', () => {
    const s = underFire(7);
    expect(s.run(1)).toEqual([MED_TO_WOUNDED]);
  });

  it('a medic busy tending a squad still gets to the far man', () => {
    const s = underFire(9, true);
    expect(s.run(100)).toContain(MED_TENDING);
    s.state.quiet = true;
    expect(s.run(3 * MEDIC_FAR_PICK_EVERY)).toContain(MED_TO_WOUNDED);
    expect(s.sim.state.medTarget[s.medic]).toBe(s.man);
  });
});

describe('a medic who treats on the spot drops the order that brought him (GH-3158)', () => {
  it('a sweeping medic does not walk at the enemy with the man aboard', () => {
    const sim = new Sim({ seed: 0x3158_0004, width: 32, height: 16, capacity: 32 });
    const w = sim.addUnitType(WOUNDED);
    const b = sim.addUnitType(BLEEDER);
    const m = sim.addUnitType(MEDIC);
    sim.spawn(w, 0, fx.from(0.5), fx.from(15.5));
    sim.debugKill(0);
    // An enemy side 0 remembers and nothing identifies: what a sweep walks to. No aid post, camp or evac point.
    const far = sim.spawn(sim.addUnitType(GUN), 1, fx.from(28.5), fx.from(10.5));
    const squad = sim.spawn(b, 0, fx.from(9.5), fx.from(5.5));
    const man = sim.entityCount;
    (sim as unknown as { applyDamage(t: number, d: Fx, by: number): void }).applyDamage(squad, fx.fromInt(100), far);
    const medic = sim.spawn(m, 0, fx.from(9.5), fx.from(5.8));
    const own = sim as unknown as Record<'attackMove' | 'sweepOrder' | 'lastSeenValid', Uint8Array> &
      Record<'lastSeenX' | 'lastSeenY' | 'carriedBy', Int32Array>;
    own.attackMove[medic] = 1;
    own.sweepOrder[medic] = 1;
    for (let k = 0; k < 300; k++) {
      // Nothing to sweep on to until he has started work, as when his target dies that tick.
      if (k > 0) {
        own.lastSeenValid[far] = 1;
        own.lastSeenX[far] = fx.from(28.5);
        own.lastSeenY[far] = fx.from(10.5);
      }
      sim.tick();
    }
    expect(own.carriedBy[man]).toBe(medic);
    expect([sim.state.posX[medic], sim.state.posY[medic]]).toEqual([fx.from(9.5), fx.from(5.8)]);
  });
});

/** `scene`'s cast on open ground, to be walled, pinned or given a second side by the caller. The first medic is `far`
 *  tiles east of the man and sets off; `walls` are tiles blocked before anyone moves. */
function claim(o: { far: number; near: [number, number]; walls?: [number, number][]; manSide?: number; nearSide?: number; pinned?: boolean }) {
  const sim = new Sim({ seed: 0x3158_0005, width: 32, height: 16, capacity: 32 });
  const w = sim.addUnitType(WOUNDED);
  const b = sim.addUnitType(BLEEDER);
  const m = sim.addUnitType(MEDIC);
  for (const [x, y] of o.walls ?? []) sim.setBlocked(x, y, true);
  sim.spawn(w, 0, fx.from(0.5), fx.from(15.5));
  sim.debugKill(0);
  const manSide = o.manSide ?? 0;
  const squad = sim.spawn(b, manSide, fx.from(8.5), fx.from(12.5));
  const man = sim.entityCount;
  (sim as unknown as { applyDamage(t: number, d: Fx, by: number): void }).applyDamage(squad, fx.fromInt(100), squad);
  const inside = sim as unknown as { contact: Int32Array; pinned: Uint8Array; capacity: number };
  const tick = (): void => {
    if (manSide === 2) for (const side of [0, 1]) inside.contact[side * inside.capacity + man] = 65536;
    if (o.pinned === true && second >= 0) inside.pinned[second] = 1;
    sim.tick();
  };
  let second = -1;
  const first = sim.spawn(m, 0, fx.from(8.5 + o.far), fx.from(12.5));
  // Past 8 tiles he looks once a second: wait until he has set off.
  for (let k = 0; k < MEDIC_FAR_PICK_EVERY && (sim.state.medTarget[first] as number) !== man; k++) tick();
  second = sim.spawn(m, o.nearSide ?? 0, fx.from(o.near[0]), fx.from(o.near[1]));
  tick();
  return { sim, man, first, second, job: (id: number): [number, number] => [sim.state.medState[id] as number, sim.state.medTarget[id] as number] };
}

describe('"nearer" is the walk, and only a medic who can walk it takes over (GH-3158)', () => {
  /** A wall down x = 5, `gap` rows short of the top. */
  const wall = (gap: number): [number, number][] => Array.from({ length: 16 - gap }, (_, k) => [5, k + gap]);

  it('5 tiles off behind a wall is not nearer than 10 tiles in the open', () => {
    for (const walls of [wall(0), wall(2)]) {
      const s = claim({ far: 10, near: [3.5, 12.5], walls });
      expect(s.job(s.first)).toEqual([MED_TO_WOUNDED, s.man]);
      expect(s.job(s.second)).toEqual([MED_IDLE, -1]);
    }
  });

  it('a pinned medic takes nobody over', () => {
    const s = claim({ far: 10, near: [3.5, 12.5], pinned: true });
    expect(s.job(s.first)).toEqual([MED_TO_WOUNDED, s.man]);
    expect(s.job(s.second)).toEqual([MED_IDLE, -1]);
    const free = claim({ far: 10, near: [3.5, 12.5] });
    expect(free.job(free.second)).toEqual([MED_TO_WOUNDED, free.man]); // unpinned, he does
  });

  it('a medic of another side takes nobody over', () => {
    const s = claim({ far: 7.5, near: [8.5, 9.5], manSide: 2, nearSide: 1 });
    expect(s.job(s.first)).toEqual([MED_TO_WOUNDED, s.man]);
    expect(s.job(s.second)).toEqual([MED_IDLE, -1]);
  });
});

describe('the once-a-second look never hands a far soldier`s medic to a near civilian (GH-3158)', () => {
  /** His own man 9.5 tiles off and an identified civilian 5 tiles off fall together; then the medic arrives. `swap`
   *  gives the near place to his own man and the far one to the civilian. */
  function both(watched: boolean, wait: number, swap = false) {
    const sim = new Sim({ seed: 0x3158_0006, width: 32, height: 16, capacity: 32 });
    const w = sim.addUnitType(WOUNDED);
    const b = sim.addUnitType(BLEEDER);
    const m = sim.addUnitType(MEDIC);
    const g = sim.addUnitType(GUN);
    sim.spawn(w, 0, fx.from(0.5), fx.from(15.5));
    sim.debugKill(0);
    const gun = sim.spawn(g, 1, fx.from(30.5), fx.from(1.5));
    const hit = sim as unknown as { applyDamage(t: number, d: Fx, by: number): void; contact: Int32Array; capacity: number };
    const fall = (side: number, x: number, y: number): number => {
      const squad = sim.spawn(b, side, fx.from(x), fx.from(y));
      const man = sim.entityCount;
      hit.applyDamage(squad, fx.fromInt(100), gun);
      return man;
    };
    // The far man takes the lower id in the swapped cast, so the loop meets him before the near one.
    const civ = swap ? fall(2, 12.0, 1.5) : -1;
    const soldier = swap ? fall(0, 2.5, 6.5) : fall(0, 12.0, 1.5);
    const civilian = swap ? civ : fall(2, 2.5, 6.5);
    const see = (): void => {
      hit.contact[civilian] = 65536;
      hit.contact[gun] = watched ? 65536 : 0;
    };
    for (let k = 0; k < wait; k++) {
      see();
      sim.tick();
    }
    const medic = sim.spawn(m, 0, fx.from(2.5), fx.from(1.5));
    const targets: number[] = [];
    for (let k = 0; k < MEDIC_FAR_PICK_EVERY; k++) {
      see();
      sim.tick();
      targets.push(sim.state.medTarget[medic] as number);
    }
    return { targets, soldier, civ: civilian };
  }

  it('unwatched: the soldier, whichever tick the medic is free on, and never the civilian first', () => {
    for (let wait = 1; wait <= MEDIC_FAR_PICK_EVERY; wait++) {
      const r = both(false, wait);
      expect(r.targets.filter((t) => t === r.civ)).toEqual([]);
      expect(r.targets.at(-1)).toBe(r.soldier);
    }
  });

  it('a far man who comes after the near one delays nothing: his own near man is taken at once', () => {
    for (let wait = 1; wait <= MEDIC_FAR_PICK_EVERY; wait++) {
      const r = both(false, wait, true);
      expect(r.targets[0]).toBe(r.soldier);
    }
  });

  it('watched: the civilian, within the second', () => {
    const r = both(true, 1);
    expect(r.targets.at(-1)).toBe(r.civ);
  });
});

describe('a tending medic is not held off a near civilian for ever by a watched far soldier (GH-3158)', () => {
  it('leaves the squad for the civilian within a second', () => {
    const sim = new Sim({ seed: 0x3158_0007, width: 32, height: 16, capacity: 32 });
    const w = sim.addUnitType(WOUNDED);
    const b = sim.addUnitType(BLEEDER);
    const m = sim.addUnitType(TENDER);
    const g = sim.addUnitType(GUN);
    sim.spawn(w, 0, fx.from(0.5), fx.from(15.5));
    sim.debugKill(0);
    const gun = sim.spawn(g, 1, fx.from(30.5), fx.from(1.5));
    const inside = sim as unknown as { applyDamage(t: number, d: Fx, by: number): void; contact: Int32Array; capacity: number };
    const fall = (side: number, x: number, y: number): number => {
      const squad = sim.spawn(b, side, fx.from(x), fx.from(y));
      const man = sim.entityCount;
      inside.applyDamage(squad, fx.fromInt(100), gun);
      return man;
    };
    fall(0, 14.5, 1.5); // his own, 12 tiles off and in the gun's sight
    const civ = fall(2, 2.5, 6.5);
    const medic = sim.spawn(m, 0, fx.from(2.5), fx.from(1.5));
    const hurt = sim.spawn(b, 0, fx.from(3.5), fx.from(1.5));
    sim.state.hp[hurt] = fx.fromInt(20); // a long mend
    let picked = -1;
    for (let k = 0; k < 2 * MEDIC_FAR_PICK_EVERY && picked !== civ; k++) {
      inside.contact[civ] = 65536;
      inside.contact[gun] = 65536;
      sim.tick();
      picked = sim.state.medTarget[medic] as number;
    }
    expect(picked).toBe(civ);
  });
});
