import { describe, expect, it } from 'vitest';
import { firefight, passes, type CombatEvent, type Gate } from './mix-scenes';

/** Every (tick, event) pair a firefight returned, in tick order. */
function flat(scene: Record<number, CombatEvent[]>): { t: number; e: CombatEvent }[] {
  return Object.keys(scene)
    .map(Number)
    .sort((a, b) => a - b)
    .flatMap((t) => (scene[t] ?? []).map((e) => ({ t, e })));
}

/** The ticks a firefight fires a given weapon on, in order, one entry a shot. */
function fireTicks(scene: Record<number, CombatEvent[]>, weaponId: string): number[] {
  return flat(scene)
    .filter(({ e }) => e.kind === 'fire' && e.weaponId === weaponId)
    .map(({ t }) => t);
}

describe('firefight, the mix check scene builder', () => {
  it('is the same scene for the same seed, and a different one for another seed', () => {
    expect(firefight(0, 110, 7)).toEqual(firefight(0, 110, 7));
    expect(firefight(0, 110)).toEqual(firefight(0, 110, 7));
    expect(firefight(0, 110, 11)).not.toEqual(firefight(0, 110, 7));
  });

  it('puts every event inside [from, to) for windows of 10 ticks and more', () => {
    const windows: [number, number][] = [
      [0, 10],
      [5, 15],
      [40, 52],
      [0, 40],
      [0, 110],
      [100, 160],
      [17, 137],
    ];
    for (const [from, to] of windows) {
      for (let seed = 1; seed <= 20; seed++) {
        const ticks = flat(firefight(from, to, seed)).map(({ t }) => t);
        expect(ticks.length, `window [${from}, ${to}) seed ${seed}`).toBeGreaterThan(0);
        expect(Math.min(...ticks), `window [${from}, ${to}) seed ${seed}`).toBeGreaterThanOrEqual(from);
        expect(Math.max(...ticks), `window [${from}, ${to}) seed ${seed}`).toBeLessThan(to);
      }
    }
  });

  it('fires the tank gun exactly once, and lands one penetrating hit from it two ticks later', () => {
    // Window [0, 110): the shot is 55% of the way in, tick 60; its round lands on 62.
    // Window [100, 160): tick 133, landing on 135.
    const cases: { from: number; to: number; seed: number; shot: number }[] = [
      { from: 0, to: 110, seed: 7, shot: 60 },
      { from: 0, to: 120, seed: 11, shot: 66 },
      { from: 100, to: 160, seed: 3, shot: 133 },
    ];
    for (const { from, to, seed, shot } of cases) {
      const scene = firefight(from, to, seed);
      const gunFire = flat(scene).filter(({ e }) => e.kind === 'fire' && e.weaponId === 'gun_120');
      expect(gunFire).toEqual([{ t: shot, e: { kind: 'fire', shooter: 4, target: 11, weaponId: 'gun_120' } }]);
      // The tank (unit 4) is the only player unit that ever lands an impact: the rifle impacts come from a hostile.
      const tankHits = flat(scene).filter(({ e }) => e.kind === 'impact' && e.shooter === 4);
      expect(tankHits).toEqual([{ t: shot + 2, e: { kind: 'impact', shooter: 4, target: 11, penetrated: true } }]);
    }
  });

  it('bursts the machine gun every 30 ticks, a shot every other tick for 6 ticks', () => {
    // Offsets 0, 2, 4 of each 30-tick period, counted from `from`, not from tick 0.
    expect(fireTicks(firefight(100, 160, 7), 'mg')).toEqual([100, 102, 104, 130, 132, 134]);
    expect(fireTicks(firefight(0, 95, 7), 'mg')).toEqual([0, 2, 4, 30, 32, 34, 60, 62, 64, 90, 92, 94]);
    // A window that ends mid-burst keeps only the shots before `to`.
    expect(fireTicks(firefight(13, 46, 2), 'mg')).toEqual([13, 15, 17, 43, 45]);
    // The machine gun is always the team in slot 2.
    const mgShooters = flat(firefight(0, 95, 7)).flatMap(({ e }) => (e.kind === 'fire' && e.weaponId === 'mg' ? [e.shooter] : []));
    expect(mgShooters).toEqual([2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2]);
  });
});

describe('passes, the gate verdict', () => {
  const gate = (sense: 'min' | 'max', value: number, limit: number): Gate => ({
    id: 'g',
    source: 'test',
    value,
    limit,
    sense,
    unit: 'dB',
  });

  it('passes a min gate at its limit and above, and fails it one step below', () => {
    expect(passes(gate('min', -18, -18))).toBe(true);
    expect(passes(gate('min', -17, -18))).toBe(true);
    expect(passes(gate('min', -19, -18))).toBe(false);
    expect(passes(gate('min', 2.9, 3))).toBe(false);
  });

  it('passes a max gate at its limit and below, and fails it one step above', () => {
    expect(passes(gate('max', 3, 3))).toBe(true);
    expect(passes(gate('max', 2, 3))).toBe(true);
    expect(passes(gate('max', 4, 3))).toBe(false);
    expect(passes(gate('max', -17.9, -18))).toBe(false);
  });
});
