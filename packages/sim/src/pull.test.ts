import { describe, expect, it } from 'vitest';
import { fx, type Fx } from './fixed';
import { Sim, type UnitTypeJson } from './sim';
import { DRAG_KNEEL_TICKS, DRAG_MAX_TICKS, DRAG_WALK_UP_TICKS, MED_CARRYING, MED_DRAGGING, MED_TO_WOUNDED_ORDERED, MED_TREATING, WOUND_STABILISED } from './tuning';

// GH-3158: a medic pulls a fallen man out of the fire before treating him. Every type is test-only.
// Nobody on side 0 has any sight, so what side 0 has identified is exactly what `known` writes.

const QUIET: UnitTypeJson = {
  id: 'pl_inf',
  name: 'Rifle Squad',
  role: 'infantry',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 0.9 },
  sensors: { optics: 1, sight_tiles: 0, signature: 0.6 },
  weapons: [],
};

/** Sheds one DOWN man for a 100-hp hit; he has 60 s. */
const BLEEDER: UnitTypeJson = {
  ...QUIET,
  id: 'pl_bleeder',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 }, figures: 4, wounds: { wound_chance: 1, bleed_s: 60, type: 'pl_wounded' } },
};

const WOUNDED: UnitTypeJson = {
  id: 'pl_wounded',
  role: 'wounded',
  hull: { hp: 30, armor: { front: 0, side: 0, rear: 0 }, can_embark: true },
  mobility: { speed_tiles_s: 0.12 },
  sensors: { optics: 0.5, sight_tiles: 0, signature: 0.3 },
};

/** Two men, one seat: drags at 0.5, carries at 0.75. */
const MEDIC: UnitTypeJson = {
  ...QUIET,
  id: 'pl_medic',
  abilities: ['rescue'],
  hull: { hp: 2000, armor: { front: 10, side: 10, rear: 10 }, figures: 2, transport_slots: 1, can_carry: ['wounded'] },
  mobility: { speed_tiles_s: 1 },
  rescue: { radius_tiles: 8, treat_s: 6, drag_speed_mult: 0.5, carry_speed_mult: 0.75 },
};

/** A rifle that reaches `range` tiles and does nothing when it hits. */
function gunner(range: number, type = 'small_arms'): UnitTypeJson {
  return {
    ...QUIET,
    id: `pl_gun_${type}_${range}`,
    weapons: [{ id: 'g', type, range_tiles: range, effective_range_tiles: range, accuracy: 0.01, penetration: 0, damage: 0, suppression: 0, rof_per_min: 6 }],
  };
}

interface Scene {
  sim: Sim;
  medic: number;
  man: number;
  enemy: number;
  /** Ticks `n` times with the enemy identified by side 0 (unless `known` is false); returns the medic's state each tick. */
  run: (n: number, before?: () => void) => number[];
}

interface Setup {
  gun?: UnitTypeJson;
  known?: boolean;
  medicAt?: readonly [number, number];
  medic?: UnitTypeJson;
  shape?: (sim: Sim) => void;
}

/** The man lies at tile (9, 5); the enemy stands at tile (16, 5), 7 tiles east of him. */
function scene(o: Setup = {}): Scene {
  const sim = new Sim({ seed: 0x3158_0001, width: 20, height: 12, capacity: 32 });
  const types = new Map<string, number>();
  const put = (t: UnitTypeJson, side: number, x: number, y: number): number => {
    let ti = types.get(t.id);
    if (ti === undefined) {
      ti = sim.addUnitType(t);
      types.set(t.id, ti);
    }
    return sim.spawn(ti, side, fx.from(x), fx.from(y));
  };
  o.shape?.(sim);
  put(WOUNDED, 0, 0.5, 0.5);
  sim.debugKill(0);
  const enemy = put(o.gun ?? gunner(8), 1, 16.5, 5.5);
  const squad = put(BLEEDER, 0, 9.5, 5.5);
  const man = sim.entityCount;
  (sim as unknown as { applyDamage(t: number, d: Fx, by: number): void }).applyDamage(squad, fx.fromInt(100), enemy);
  const [mx, my] = o.medicAt ?? [5.5, 5.5];
  const medic = put(o.medic ?? MEDIC, 0, mx, my);
  const contact = (sim as unknown as { contact: Int32Array }).contact;
  const run = (n: number, before?: () => void): number[] => {
    const states: number[] = [];
    for (let k = 0; k < n; k++) {
      if (o.known !== false) contact[0 * 32 + enemy] = 65536;
      before?.();
      sim.tick();
      states.push(sim.state.medState[medic]);
    }
    return states;
  };
  return { sim, medic, man, enemy, run };
}

const tile = (sim: Sim, i: number): [number, number] => [sim.state.posX[i] >> 16, sim.state.posY[i] >> 16];
const aboard = (sim: Sim, i: number): number => (sim as unknown as { carriedBy: Int32Array }).carriedBy[i];
/** Runs until the medic first leaves MED_DRAGGING; returns the ticks spent in it. */
function throughDrag(s: Scene, before?: () => void): number {
  let n = 0;
  for (let k = 0; k < 900; k++) {
    const [st] = s.run(1, before);
    if (st === MED_DRAGGING) n++;
    else if (n > 0) return n;
  }
  return n;
}
/** How far the man is from the medic, in tiles. */
const gap = (s: Scene): number =>
  Math.hypot((s.sim.state.posX[s.man] - s.sim.state.posX[s.medic]) / 65536, (s.sim.state.posY[s.man] - s.sim.state.posY[s.medic]) / 65536);
/** Runs until he takes hold (or treats): the gap on the tick before, and the ticks spent inside the 2-tile reach first. */
function takeHold(s: Scene): { gap: number; walked: number; state: number } {
  let before = gap(s);
  let walked = 0;
  for (let k = 0; k < 900; k++) {
    const [st] = s.run(1);
    if (st === MED_DRAGGING || st === MED_TREATING) return { gap: before, walked, state: st };
    before = gap(s);
    if (before <= 2) walked++;
  }
  throw new Error('he never took hold');
}

/** Runs until the man is stabilised; true if the medic was ever dragging. */
function dragged(s: Scene, ticks = 900): boolean {
  let saw = false;
  for (let k = 0; k < ticks && s.sim.state.woundState[s.man] !== WOUND_STABILISED; k++) if (s.run(1)[0] === MED_DRAGGING) saw = true;
  expect(s.sim.state.woundState[s.man]).toBe(WOUND_STABILISED);
  return saw;
}

describe('a medic pulls a fallen man out of the fire (GH-3158)', () => {
  it('drags him to the nearest tile out of the enemy`s reach, at the drag speed, without him bleeding, then treats him there', () => {
    const s = scene();
    // He walks right up first (the lead: "Yes, walk up"): beside the man, not from the 2 tiles he treats at.
    const h = takeHold(s);
    expect(h.state).toBe(MED_DRAGGING);
    expect(h.gap).toBeLessThan(0.4); // the 0.35 reach, and a step of his own
    expect(h.walked).toBeGreaterThan(20);
    expect(aboard(s.sim, s.man)).toBe(s.medic);
    const bleed = s.sim.state.bleedTicks[s.man];
    expect(s.sim.state.speedMul[s.medic]).toBe(32768); // 0.5, though two men CARRY at 0.75
    const n = throughDrag(s);
    expect(n).toBeGreaterThan(10);
    expect(s.sim.state.bleedTicks[s.man]).toBe(bleed);
    // (8, 4) is the nearest tile more than 8 tiles from the enemy: (8, 5) is at exactly 8, (8, 4) at 8.06.
    expect(tile(s.sim, s.medic)).toEqual([8, 4]);
    expect(s.sim.state.medState[s.medic]).toBe(MED_TREATING);
    expect(aboard(s.sim, s.man)).toBe(-1);
    expect([s.sim.state.posX[s.man], s.sim.state.posY[s.man]]).toEqual([s.sim.state.posX[s.medic], s.sim.state.posY[s.medic]]);
    expect(dragged(s)).toBe(false); // one drag, then 6 s of treatment
    expect(s.sim.state.speedMul[s.medic]).toBe(49152); // picked up on the stretcher: the carry speed again
  });

  it('a man he cannot stand beside (on a blocked tile) is taken from the treat reach, at once', () => {
    const s = scene({ gun: gunner(30), shape: (sim) => sim.setBlocked(9, 5, true) });
    const h = takeHold(s);
    expect(h.state).toBe(MED_DRAGGING);
    expect(h.gap).toBeGreaterThan(1);
    expect(h.walked).toBeLessThan(3);
  });

  it('does not walk round a wall to get beside him: he takes hold from where he is, and the man never bleeds on the way', () => {
    // A wall at x = 8 between them, open at its south end: the way to the man leads back out of the 2 tiles.
    const s = scene({ medicAt: [7.5, 5.5], shape: (sim) => { for (let y = 0; y <= 8; y++) sim.setBlocked(8, y, true); } });
    const h = takeHold(s);
    expect(h.state).toBe(MED_DRAGGING);
    expect(h.walked).toBeLessThan(3);
  });

  it('walks straight at him, not by the flow field, which would go round a ridge and out of reach', () => {
    const s = scene({ medicAt: [7.5, 5.5], shape: (sim) => { for (let y = 0; y <= 8; y++) sim.setElevation(8, y, 9); } });
    let widest = gap(s);
    for (let k = 0; k < 300 && aboard(s.sim, s.man) < 0; k++) {
      s.run(1);
      if (aboard(s.sim, s.man) < 0) widest = Math.max(widest, gap(s));
    }
    expect(aboard(s.sim, s.man)).toBe(s.medic);
    expect(widest).toBeLessThanOrEqual(2);
  });

  it('a sweeping medic drags to the tile he chose, not on to the sweep`s contact', () => {
    const s = scene({ medicAt: [9.5, 5.8] });
    const own = s.sim as unknown as Record<'attackMove' | 'sweepOrder' | 'moving', Uint8Array> &
      Record<'goalX' | 'goalY' | 'lastSeenX' | 'lastSeenY', Int32Array> & { lastSeenValid: Uint8Array };
    // A second enemy, out of everyone's sight, that side 0 remembers: what a sweep walks to.
    const far = s.sim.spawn(s.sim.addUnitType({ ...QUIET, id: 'pl_far' }), 1, fx.from(18.5), fx.from(10.5));
    const remember = (): void => {
      own.lastSeenValid[far] = 1;
      own.lastSeenX[far] = fx.from(18.5);
      own.lastSeenY[far] = fx.from(10.5);
    };
    // An arrived sweep within arm's reach of him, with nothing to sweep on to until he has hold of the man.
    own.attackMove[s.medic] = 1;
    own.sweepOrder[s.medic] = 1;
    for (let k = 0; k < 5 && aboard(s.sim, s.man) < 0; k++) s.run(1);
    expect(aboard(s.sim, s.man)).toBe(s.medic);
    const goal = [own.goalX[s.medic], own.goalY[s.medic]];
    s.run(DRAG_KNEEL_TICKS, remember);
    expect([own.goalX[s.medic], own.goalY[s.medic]]).toEqual(goal);
    throughDrag(s, remember);
    expect(s.sim.state.posX[s.medic]).toBeLessThan(fx.from(9.5));
  });

  it('walks up for 5 s at most, then takes hold from where he is', () => {
    const slow: UnitTypeJson = { ...MEDIC, id: 'pl_slow', mobility: { speed_tiles_s: 0.2 } };
    const h = takeHold(scene({ medic: slow, medicAt: [7.6, 5.5] }));
    expect(h.state).toBe(MED_DRAGGING);
    expect(h.walked).toBeGreaterThanOrEqual(DRAG_WALK_UP_TICKS);
    expect(h.walked).toBeLessThanOrEqual(DRAG_WALK_UP_TICKS + 2);
    expect(h.gap).toBeGreaterThan(0.5);
  });

  it('a man he does not mean to drag he still treats from the 2 tiles', () => {
    const h = takeHold(scene({ known: false }));
    expect(h.state).toBe(MED_TREATING);
    expect(h.gap).toBeGreaterThan(1.5);
  });

  it('kneels 8 ticks at the man`s shoulders before he drags, and the man does not bleed', () => {
    const s = scene();
    takeHold(s);
    const at = [s.sim.state.posX[s.medic], s.sim.state.posY[s.medic]];
    const bleed = s.sim.state.bleedTicks[s.man];
    expect(aboard(s.sim, s.man)).toBe(s.medic);
    for (let k = 1; k < DRAG_KNEEL_TICKS; k++) {
      expect(s.run(1)[0]).toBe(MED_DRAGGING);
      expect([s.sim.state.posX[s.medic], s.sim.state.posY[s.medic]]).toEqual(at);
    }
    s.run(1);
    expect([s.sim.state.posX[s.medic], s.sim.state.posY[s.medic]]).not.toEqual(at);
    expect(s.sim.state.bleedTicks[s.man]).toBe(bleed);
    expect(DRAG_KNEEL_TICKS).toBe(8);
  });

  it('a pin or an order ends the kneel at once', () => {
    const p = scene();
    takeHold(p);
    p.sim.state.suppression[p.medic] = fx.fromInt(100);
    p.run(2); // the pin flag is written at the end of a tick
    expect([p.sim.state.medState[p.medic], aboard(p.sim, p.man)]).toEqual([MED_TREATING, -1]);

    const o = scene();
    takeHold(o);
    o.sim.queueCommand({ kind: 'move', ids: [o.medic], x: fx.from(2.5), y: fx.from(5.5) });
    const x = o.sim.state.posX[o.medic];
    o.run(1);
    expect(o.sim.state.medState[o.medic]).not.toBe(MED_DRAGGING);
    expect(o.sim.state.posX[o.medic]).toBeLessThan(x);
    expect(aboard(o.sim, o.man)).toBe(o.medic);
  });

  it('ends at the tile`s centre, out of reach, even when he comes from the enemy`s side', () => {
    // From (10.5, 5.5) he crosses into (8, 4) 7.5 tiles from the gun; the centre he was sent to is 8.06.
    const s = scene({ medicAt: [10.5, 5.5] });
    expect(throughDrag(s)).toBeGreaterThan(10);
    expect([s.sim.state.posX[s.medic] / 65536, s.sim.state.posY[s.medic] / 65536]).toEqual([8.5, 4.5]);
  });

  it('a side with no contacts row (a civilian medic) is watched by nobody', () => {
    const s = scene();
    s.run(1);
    const watched = (side: number): boolean => (s.sim as unknown as { tileWatched(a: number, x: number, y: number): boolean }).tileWatched(side, 9, 5);
    expect([watched(0), watched(2)]).toEqual([true, false]);
  });

  // Save epoch 11 (GH-3008), GH-18 x GH-3158: a prisoner cannot fire (`stepCombat`), and he is always identified, so a gun he
  // still carries must not count as one watching the ground. Without this a medic pulls a man away from a prisoner, and a far
  // man in a prisoner's sight is not picked until the prisoner has been sent to the rear.
  it('a prisoner watches no ground: the man in front of him is treated where he lies', () => {
    const s = scene();
    s.run(1);
    const watched = (): boolean => (s.sim as unknown as { tileWatched(a: number, x: number, y: number): boolean }).tileWatched(0, 9, 5);
    expect(watched()).toBe(true);
    (s.sim as unknown as { prisoner: Uint8Array }).prisoner[s.enemy] = 1;
    expect(watched()).toBe(false);
    expect(dragged(s)).toBe(false);
  });

  it('treats at once when no identified enemy can see him: unidentified, out of reach, or a mortar', () => {
    expect(dragged(scene({ known: false }))).toBe(false);
    expect(dragged(scene({ gun: gunner(6) }))).toBe(false);
    expect(dragged(scene({ gun: gunner(8, 'mortar') }))).toBe(false); // the rifle of the same reach is dragged from, above
  });

  it('goes behind a block: the only tiles this enemy cannot see are past it', () => {
    const s = scene({ gun: gunner(30), shape: (sim) => sim.setBlocked(10, 4, true), medicAt: [9.5, 8.5] });
    expect(throughDrag(s)).toBeGreaterThan(10);
    expect(tile(s.sim, s.medic)).toEqual([9, 4]);
  });

  /** Behind this wall is out of the enemy's sight, and 2 tiles from the man as the crow flies. */
  const wall = (from: number, to: number) => (sim: Sim): void => {
    for (let y = from; y <= to; y++) sim.setBlocked(8, y, true);
  };

  it('never pulls him the long way round a wall: he is treated where he lies', () => {
    expect(dragged(scene({ gun: gunner(30), shape: wall(3, 7), medicAt: [9.5, 8.5] }))).toBe(false);
  });

  it('a medic who cannot walk up pulls him to no tile further than 2 from where the medic takes hold', () => {
    // The medic stands 1.96 tiles off on tile (10, 3) with (9, 4) between them; (10, 6) is hidden but 3 tiles down from it.
    const s = scene({ gun: gunner(30), shape: (sim) => {
      sim.setBlocked(9, 4, true);
      sim.setBlocked(11, 6, true);
    }, medicAt: [10, 3.6] });
    expect(dragged(s)).toBe(false);
  });

  it('a medic already behind the wall takes hold from there and does not walk back round it', () => {
    const s = scene({ gun: gunner(30), shape: wall(0, 8), medicAt: [7.5, 5.5] });
    const seen = new Set<string>();
    expect(throughDrag(s, () => seen.add(tile(s.sim, s.medic).join()))).toBeLessThanOrEqual(DRAG_KNEEL_TICKS + 1);
    expect([...seen]).toEqual(['7,5']);
  });

  it('with nowhere out of sight, goes to the nearest cover 2; with none of that either, treats where he lies', () => {
    const covered = scene({ gun: gunner(30), shape: (sim) => sim.setCover(9, 7, 2) });
    expect(throughDrag(covered)).toBeGreaterThan(10);
    expect(tile(covered.sim, covered.medic)).toEqual([9, 7]);
    expect(dragged(scene({ gun: gunner(30), shape: (sim) => sim.setCover(9, 7, 1) }))).toBe(false);
    expect(dragged(scene({ gun: gunner(30), shape: (sim) => sim.setCover(9, 5, 2) }))).toBe(false); // already in cover
  });

  it('pulls no further than 2 tiles: cover 3 tiles off is not gone to', () => {
    expect(dragged(scene({ gun: gunner(30), shape: (sim) => sim.setCover(9, 8, 2) }))).toBe(false);
  });

  it('does not drag while pinned, and lets go when pinned on the way', () => {
    const s = scene({ medicAt: [8.5, 5.5] }); // within reach: a pinned man only creeps
    const pin = (): void => {
      s.sim.state.suppression[s.medic] = fx.fromInt(100);
      s.sim.state.pinned[s.medic] = 1; // the flag itself is written at the end of a tick
    };
    let saw = false;
    for (let k = 0; k < 1100 && s.sim.state.woundState[s.man] !== WOUND_STABILISED; k++) if (s.run(1, pin)[0] === MED_DRAGGING) saw = true;
    expect([saw, s.sim.state.pinned[s.medic], s.sim.state.woundState[s.man]]).toEqual([false, 1, WOUND_STABILISED]);

    const t = scene();
    let k = 0;
    while (t.run(1)[0] !== MED_DRAGGING && k++ < 200);
    t.run(DRAG_KNEEL_TICKS + 2); // up and walking
    expect(t.sim.state.moving[t.medic]).toBe(1);
    t.sim.state.suppression[t.medic] = fx.fromInt(100);
    const after = t.run(3);
    expect(after[after.length - 1]).toBe(MED_TREATING);
    expect(aboard(t.sim, t.man)).toBe(-1);
    expect(tile(t.sim, t.medic)).not.toEqual([8, 4]);
  });

  it('a move order during a drag keeps the man aboard and goes on at the carry speed', () => {
    const s = scene();
    let k = 0;
    while (s.run(1)[0] !== MED_DRAGGING && k++ < 200);
    s.sim.queueCommand({ kind: 'move', ids: [s.medic], x: fx.from(2.5), y: fx.from(5.5) });
    s.run(2);
    expect(aboard(s.sim, s.man)).toBe(s.medic);
    expect(s.sim.state.medState[s.medic]).not.toBe(MED_DRAGGING);
    expect(s.sim.state.speedMul[s.medic]).toBe(49152);
  });

  it('cut short by an order with nowhere to take him, the man is treated aboard once the medic stops', () => {
    const s = scene();
    let k = 0;
    while (s.run(1)[0] !== MED_DRAGGING && k++ < 200);
    s.sim.queueCommand({ kind: 'move', ids: [s.medic], x: fx.from(6.5), y: fx.from(5.5) });
    let held = 0;
    for (let j = 0; j < 900 && s.sim.state.woundState[s.man] !== WOUND_STABILISED; j++) if (s.run(1)[0] === MED_CARRYING) held++;
    expect([s.sim.state.woundState[s.man], aboard(s.sim, s.man), held]).toEqual([WOUND_STABILISED, s.medic, 120]); // treat_s 6
  });

  it('a tile he cannot walk to is never chosen, however near', () => {
    // (9, 7) is sealed by the eight tiles round it, so it is out of sight, and it is the nearest such tile (d = 2 south).
    const sealed = (sim: Sim): void => {
      for (let y = 6; y <= 8; y++) for (let x = 8; x <= 10; x++) if (x !== 9 || y !== 7) sim.setBlocked(x, y, true);
    };
    expect(dragged(scene({ gun: gunner(30), shape: sealed }))).toBe(false);
  });

  it('a drag that cannot arrive ends at the cap', () => {
    const s = scene();
    let k = 0;
    while (s.run(1)[0] !== MED_DRAGGING && k++ < 200);
    const [x, y] = [s.sim.state.posX[s.medic], s.sim.state.posY[s.medic]];
    const hold = (): void => {
      s.sim.state.posX[s.medic] = x;
      s.sim.state.posY[s.medic] = y;
    };
    const n = throughDrag(s, hold) + 1; // the tick the loop above saw
    expect(n).toBe(DRAG_MAX_TICKS);
  });

  it('a man delivered on the way ends the job', () => {
    const s = scene({ shape: (sim) => sim.addEvacPoint(0, fx.from(7.5), fx.from(5.5)) });
    let k = 0;
    while (s.run(1)[0] !== MED_DRAGGING && k++ < 200);
    for (let j = 0; j < 200 && s.sim.state.alive[s.man] === 1; j++) s.run(1);
    expect(aboard(s.sim, s.man)).toBe(-1);
    expect(s.sim.state.alive[s.man]).toBe(0);
    s.run(1); // the point takes him after the medics' turn, so the job ends on the next tick, not on arrival
    expect(s.sim.state.medState[s.medic]).toBe(0);
  });
});

describe('a rescue the player ordered pulls like any other (GH-3158)', () => {
  it('walks as an ordered job, drags him, then treats him', () => {
    const s = scene();
    s.sim.queueCommand({ kind: 'rescue', ids: [s.medic], target: s.man });
    const states = s.run(400);
    expect(states[0]).toBe(MED_TO_WOUNDED_ORDERED);
    expect(states).toContain(MED_DRAGGING);
    expect(s.sim.state.woundState[s.man]).toBe(WOUND_STABILISED);
  });
});

// The lead, 25 Dec 2026: a medic under fire more than a tile from the man treats him from where he is; no walk up, no pull.
// "Under fire" is any suppression left on him.
describe('a medic under fire does not go to a man to pull him (GH-3158)', () => {
  const underFire = (s: Scene) => (): void => {
    s.sim.state.suppression[s.medic] = 6554; // 0.1, well under a pin
  };
  /** Runs `n` ticks; the states seen, and how far off the man was when treatment began (-1: it never did). */
  const watch = (s: Scene, n: number, before?: () => void): { states: number[]; treatedAt: number } => {
    const states: number[] = [];
    let treatedAt = -1;
    for (let k = 0; k < n; k++) {
      const [st] = s.run(1, before);
      states.push(st);
      if (treatedAt < 0 && st === MED_TREATING) treatedAt = gap(s);
    }
    return { states, treatedAt };
  };

  it('under fire 1.5 tiles off he treats from where he is', () => {
    const s = scene({ medicAt: [8, 5.5] });
    expect(gap(s)).toBe(1.5);
    const x = s.sim.state.posX[s.medic];
    const { states, treatedAt } = watch(s, 40, underFire(s));
    expect(states).not.toContain(MED_DRAGGING);
    expect(treatedAt).toBe(1.5);
    expect(s.sim.state.posX[s.medic]).toBe(x);
    watch(s, 400, underFire(s));
    expect(s.sim.state.woundState[s.man]).toBe(WOUND_STABILISED);
  });

  it('just over a tile is over: under fire 1.05 tiles off he treats from there', () => {
    const s = scene({ medicAt: [8.45, 5.5] });
    const { states, treatedAt } = watch(s, 40, underFire(s));
    expect(states).not.toContain(MED_DRAGGING);
    expect(treatedAt).toBeCloseTo(1.05, 3);
  });

  it('the least suppression left on him counts as under fire', () => {
    const s = scene({ medicAt: [8, 5.5] });
    const { states, treatedAt } = watch(s, 40, () => {
      s.sim.state.suppression[s.medic] = 2; // raw Q16.16: 1 is what is left after this tick's decay
    });
    expect(states).not.toContain(MED_DRAGGING);
    expect(treatedAt).toBe(1.5);
  });

  it('under fire within 1 tile (to the tile exactly) he still walks right up and pulls', () => {
    const s = scene({ medicAt: [8.5, 5.5] });
    expect(gap(s)).toBe(1);
    let before = gap(s);
    let st = 0;
    for (let k = 0; k < 200 && st !== MED_DRAGGING; k++) {
      before = gap(s);
      [st] = s.run(1, underFire(s));
    }
    expect(st).toBe(MED_DRAGGING);
    expect(before).toBeLessThan(0.4);
  });

  it('with no fire on him, 1.5 tiles off, he walks right up and pulls', () => {
    const s = scene({ medicAt: [8, 5.5] });
    const h = takeHold(s);
    expect(h.state).toBe(MED_DRAGGING);
    expect(h.gap).toBeLessThan(0.4);
  });

  it('an ordered rescue follows the same rule', () => {
    const s = scene({ medicAt: [8, 5.5] });
    s.sim.queueCommand({ kind: 'rescue', ids: [s.medic], target: s.man });
    const { states, treatedAt } = watch(s, 400, underFire(s));
    expect(states).not.toContain(MED_DRAGGING);
    expect(treatedAt).toBe(1.5);
    expect(s.sim.state.woundState[s.man]).toBe(WOUND_STABILISED);
  });

  it('fire that starts on the walk up, more than a tile out, ends it: he treats from there', () => {
    const s = scene({ medicAt: [7.5, 5.5] });
    for (let k = 0; k < 200 && gap(s) > 1.6; k++) s.run(1);
    expect(gap(s)).toBeGreaterThan(1);
    const { states, treatedAt } = watch(s, 40, underFire(s));
    expect(states).not.toContain(MED_DRAGGING);
    expect(treatedAt).toBeGreaterThan(1);
  });

  it('when the fire stops while he is treating he finishes, and does not get up to pull', () => {
    const s = scene({ medicAt: [8, 5.5] });
    watch(s, 40, underFire(s));
    expect(s.sim.state.medState[s.medic]).toBe(MED_TREATING);
    const quiet = (): void => {
      s.sim.state.suppression[s.medic] = 0;
    };
    let k = 0;
    const seen: number[] = [];
    while (s.sim.state.woundState[s.man] !== WOUND_STABILISED && k++ < 400) seen.push(...s.run(1, quiet));
    expect(s.sim.state.woundState[s.man]).toBe(WOUND_STABILISED);
    expect(seen).not.toContain(MED_DRAGGING);
  });
});
