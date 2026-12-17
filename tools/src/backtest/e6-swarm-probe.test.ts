// The E6 swarm probe's `swarmWith` (GH-2379). The probe is report-only, so what is pinned here
// is the dummy it builds: `hit_mult` replaced, or absent when undefined (the sim then reads 1;
// the shipped unit authors 0.08), the N11 target unarmed and parked, the armed swarm the shipped
// one, every other field the shipped unit's, and the shared units table untouched.
// Every expected number is a LITERAL read by eye from data/units/enemy/drone_swarm.json, never
// imported from the code under test. Each check was seen red under a one-line mutation of
// e6-swarm-probe.ts (listed in the commit).
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { units } from './harness';

type Probe = typeof import('./e6-swarm-probe');
type SwarmBlock = { count: number; member_hp: number; spread_tiles: number; hit_mult?: number };
type WithSwarm = { swarm?: SwarmBlock };

// Taken before the probe module is even loaded, so no call of `swarmWith` can precede it.
const shipped = structuredClone(units.drone_swarm);

let probe: Probe;
let logsAtImport = 0;

beforeAll(async () => {
  // The probe's `main()` opens with a console.log. If the main guard fails under vitest, that
  // first log throws here and the import rejects at once, rather than running the whole probe.
  const spy = vi.spyOn(console, 'log').mockImplementation(() => {
    logsAtImport++;
    throw new Error('e6-swarm-probe ran main() on import');
  });
  try {
    probe = await import('./e6-swarm-probe');
  } finally {
    spy.mockRestore();
  }
});

/** A unit with the three fields `swarmWith` may change taken off: what must stay shipped. */
const others = (u: object): Record<string, unknown> => {
  const o: Record<string, unknown> = { ...u };
  delete o.swarm;
  delete o.weapons;
  delete o.mobility;
  return o;
};

const swarmOf = (u: unknown): SwarmBlock => {
  const s = (u as WithSwarm).swarm;
  if (s === undefined) throw new Error('no swarm block');
  return s;
};

describe('e6 swarm probe: import', () => {
  it('importing the module does not run the probe', () => {
    expect(logsAtImport).toBe(0);
    expect(typeof probe.swarmWith).toBe('function');
  });
});

describe('e6 swarm probe: swarmWith hit_mult', () => {
  it('undefined carries NO hit_mult key at all', () => {
    for (const armed of [true, false]) {
      const s = swarmOf(probe.swarmWith(undefined, armed));
      expect(Object.hasOwn(s, 'hit_mult'), `armed=${armed}`).toBe(false);
    }
  });

  it('0.3 carries hit_mult 0.3 and keeps count, member_hp and spread_tiles as shipped', () => {
    for (const armed of [true, false]) {
      const s = swarmOf(probe.swarmWith(0.3, armed));
      expect(s).toEqual({ count: 12, member_hp: 15, spread_tiles: 1.5, hit_mult: 0.3 });
    }
    // undefined keeps the same three, with no fourth key.
    expect(swarmOf(probe.swarmWith(undefined))).toEqual({ count: 12, member_hp: 15, spread_tiles: 1.5 });
  });
});

describe('e6 swarm probe: swarmWith armed and unarmed', () => {
  it('unarmed has an empty weapons list and speed_tiles_s 0.0001, the rest of mobility as shipped', () => {
    for (const hit of [undefined, 0.3]) {
      const u = probe.swarmWith(hit, false);
      expect(u.weapons, `hit=${hit}`).toEqual([]);
      expect(u.mobility, `hit=${hit}`).toEqual({ speed_tiles_s: 0.0001, turn_rate_deg_s: 200, domain: 'air' });
    }
  });

  it('armed (and the default) keeps the shipped weapon and speed', () => {
    for (const u of [probe.swarmWith(0.3, true), probe.swarmWith(undefined, true), probe.swarmWith(0.08)]) {
      expect((u.weapons ?? []).map((w) => w.id)).toEqual(['bomblet_dive']);
      expect(u.weapons?.[0]).toMatchObject({ type: 'heat', range_tiles: 1.5, penetration: 160, damage: 90, rof_per_min: 12 });
      expect(u.mobility).toEqual({ speed_tiles_s: 2.6, turn_rate_deg_s: 200, domain: 'air' });
    }
  });

  it('every field but swarm, weapons and mobility is the shipped unit, armed or not', () => {
    for (const [hit, armed] of [
      [undefined, true],
      [undefined, false],
      [0.3, true],
      [0.3, false],
    ] as const) {
      const u = probe.swarmWith(hit, armed);
      expect(others(u), `hit=${hit} armed=${armed}`).toStrictEqual(others(shipped));
      expect(u).toMatchObject({ id: 'drone_swarm', hull: { hp: 180 }, sensors: { sight_tiles: 10 } });
    }
  });
});

describe('e6 swarm probe: the shared units table', () => {
  it('calling swarmWith never mutates the shipped swarm', () => {
    for (const [hit, armed] of [
      [undefined, true],
      [undefined, false],
      [0.3, true],
      [0.3, false],
      [0.05, false],
    ] as const) {
      probe.swarmWith(hit, armed);
    }
    expect(units.drone_swarm).toStrictEqual(shipped);
    // And the shipped values themselves, as literals, in case the snapshot was taken late.
    expect(swarmOf(units.drone_swarm)).toEqual({ count: 12, member_hp: 15, spread_tiles: 1.5, hit_mult: 0.08 });
    expect(units.drone_swarm.mobility.speed_tiles_s).toBe(2.6);
    expect(units.drone_swarm.weapons.map((w) => w.id)).toEqual(['bomblet_dive']);
  });
});
