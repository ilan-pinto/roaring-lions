// The town-level unlock gate's cross-file rules (GH-912 G1, T8). Its own module because
// validate_data.mjs runs its sweep at import time and exits, so a test cannot import it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import AjvModule from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { townGateFailures } from '../validate_world.mjs';

interface Town {
  id: string;
  name: string;
  at: number[];
  missions: string[];
  unlock?: { after_mission: string };
}
interface World {
  regions: { id: string; unlock?: { after_mission: string }; towns: Town[] }[];
}

const ROOT = join(__dirname, '..', '..');
const real = JSON.parse(readFileSync(join(ROOT, 'data/campaign/world.json'), 'utf8')) as World;

const town = (id: string, missions: string[], after?: string): Town => ({
  id,
  name: id,
  at: [0, 0],
  missions,
  ...(after !== undefined ? { unlock: { after_mission: after } } : {}),
});
const world = (...regions: Town[][]): World => ({
  regions: regions.map((towns, i) => ({ id: `r${i}`, towns })),
});

describe('townGateFailures (GH-912 G1)', () => {
  it('a clean gate on an earlier region fails nothing', () => {
    const w = world([town('a', ['a1'])], [town('b', ['b1'], 'a1')]);
    expect(townGateFailures(w)).toEqual([]);
  });

  it('a clean gate on an earlier town of the same region fails nothing', () => {
    const w = world([town('a', ['a1']), town('b', ['b1'], 'a1')]);
    expect(townGateFailures(w)).toEqual([]);
  });

  it('refuses a gate on a mission of the same town', () => {
    const w = world([town('a', ['a1', 'a2'], 'a1')]);
    const f = townGateFailures(w);
    expect(f).toHaveLength(1);
    expect(f[0]).toContain('same town');
  });

  // GH-1396 G-14: Act IV returns to the first region. A town there waits on a mission of a later region.
  it('allows a gate in a later region whose ground does not wait on this town', () => {
    const w = world([town('a', ['a1'], 'b1')], [town('b', ['b1'])]);
    expect(townGateFailures(w)).toEqual([]);
  });

  it('allows the real Act IV shape: a Marj town gated on the last Naharin mission', () => {
    const w = structuredClone(real) as World;
    const marj = w.regions.find((r) => r.id === 'marj')!;
    marj.towns.push(town('jurf_nadi', ['jn1'], 'wadi_halam_5_depot'));
    expect(townGateFailures(w)).toEqual([]);
  });

  // GH-1438: Act IV's two towns, as shipped. Jurf Nadi waits on Wadi Halam V; Mina Sahil, the last town, waits on Jurf Nadi IV (a later town of the SAME region).
  it('the shipped Act IV: Jurf Nadi after Wadi Halam V, Mina Sahil after Jurf Nadi IV, and the whole world clean', () => {
    const marj = real.regions.find((r) => r.id === 'marj')!;
    const gate = (id: string) => marj.towns.find((t) => t.id === id)?.unlock?.after_mission;
    expect(gate('jurf_nadi')).toBe('wadi_halam_5_depot');
    expect(gate('mina_sahil')).toBe('jurf_nadi_4_subterranean');
    expect(marj.towns.find((t) => t.id === 'jurf_nadi')?.missions.at(-1)).toBe('jurf_nadi_4_subterranean');
    expect(townGateFailures(real)).toEqual([]);
  });

  it('refuses Mina Sahil gated on a mission of its own town, or Jurf Nadi on Mina Sahil (a cycle)', () => {
    const own = structuredClone(real) as World;
    const ms = own.regions.find((r) => r.id === 'marj')!.towns.find((t) => t.id === 'mina_sahil')!;
    ms.unlock = { after_mission: 'mina_sahil_1_buildup' };
    expect(townGateFailures(own).some((m) => m.includes('same town'))).toBe(true);
    const cyc = structuredClone(real) as World;
    cyc.regions.find((r) => r.id === 'marj')!.towns.find((t) => t.id === 'jurf_nadi')!.unlock = { after_mission: 'mina_sahil_4_clearance' };
    expect(townGateFailures(cyc).length).toBeGreaterThan(0);
  });

  it('refuses the same shape when the Naharin waits on that town', () => {
    const w = structuredClone(real) as World;
    const marj = w.regions.find((r) => r.id === 'marj')!;
    marj.towns.push(town('jurf_nadi', ['jn1'], 'wadi_halam_5_depot'));
    w.regions.find((r) => r.id === 'naharin')!.unlock = { after_mission: 'jn1' };
    expect(townGateFailures(w).some((m) => m.includes('waits on this town'))).toBe(true);
  });

  it('allows it when the later region is opened by a different town of the earlier one', () => {
    const w = world([town('a', ['a1']), town('c', ['c1'], 'b1')], [town('b', ['b1'])]);
    w.regions[1]!.unlock = { after_mission: 'a1' };
    expect(townGateFailures(w)).toEqual([]);
  });

  it('refuses a gate in a later region whose own region unlock waits on this town', () => {
    const w = world([town('a', ['a1'], 'b1')], [town('b', ['b1'])]);
    w.regions[1]!.unlock = { after_mission: 'a1' };
    const f = townGateFailures(w);
    expect(f).toHaveLength(1);
    expect(f[0]).toContain('not earlier');
    expect(f[0]).toContain('waits on this town');
  });

  it('refuses it through a chain: the later town is itself gated on this town', () => {
    const w = world([town('a', ['a1'], 'b1')], [town('b', ['b0']), town('d', ['b1'], 'a1')]);
    const f = townGateFailures(w);
    expect(f.length).toBeGreaterThan(0);
    expect(f.some((m) => m.includes('a" unlocks after "b1'))).toBe(true);
  });

  it('refuses a gate on a mission no town lists', () => {
    const w = world([town('a', ['a1'])], [town('b', ['b1'], 'ghost')]);
    const f = townGateFailures(w);
    expect(f).toHaveLength(1);
    expect(f[0]).toContain('no town lists');
  });

  it('refuses a cycle of two towns gating each other', () => {
    const w = world([town('a', ['a1'], 'b1'), town('b', ['b1'], 'a1')]);
    const f = townGateFailures(w);
    expect(f.length).toBeGreaterThan(0);
    expect(f.every((m) => m.includes('cycle'))).toBe(true);
  });

  it('terminates on, and reports once per town, a cycle the first town only leads into', () => {
    const w = world([town('a', ['a1'], 'b1'), town('b', ['b1'], 'c1'), town('c', ['c1'], 'b1')]);
    const f = townGateFailures(w);
    expect(f).toHaveLength(2);
    expect(f.every((m) => m.includes('cycle'))).toBe(true);
  });

  it('the real world.json has no failing town gate', () => {
    expect(townGateFailures(real)).toEqual([]);
  });
});

describe('world.schema.json town unlock (GH-912 G1)', () => {
  const Ajv2020 = (AjvModule as unknown as { default?: typeof AjvModule }).default ?? AjvModule;
  const ajv = new (Ajv2020 as unknown as new (o: object) => { compile: (s: object) => (d: unknown) => boolean })({
    allErrors: true,
    strict: false,
  });
  const validate = ajv.compile(JSON.parse(readFileSync(join(ROOT, 'data/schemas/world.schema.json'), 'utf8')) as object);
  const withTownUnlock = (unlock: unknown): unknown => {
    const w = structuredClone(real) as World;
    (w.regions[0]!.towns[0] as unknown as { unlock: unknown }).unlock = unlock;
    return w;
  };

  it('accepts a town unlock in the region unlock shape', () => {
    expect(validate(withTownUnlock({ after_mission: 'wadi_halam_3_counterraid' }))).toBe(true);
    expect(validate(withTownUnlock({ roe_rating_min: 60 }))).toBe(true);
  });

  it('refuses an unknown key or an out-of-range rating on a town unlock', () => {
    expect(validate(withTownUnlock({ after: 'x' }))).toBe(false);
    expect(validate(withTownUnlock({ roe_rating_min: 101 }))).toBe(false);
  });
});
