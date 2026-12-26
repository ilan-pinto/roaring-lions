import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_MISSIONS, gateFor, HEAVIEST_MISSION, MIXED_ORDERS_READING, ORDERED_READINGS, ORDERS_READING, isFullUnitFile, parseArgs } from './memory-args';
import { DESKTOP_TAB_BUDGETS, MEMORY_BUDGETS, PREVIEW_MEMORY_BUDGETS, type Reading } from './memory-budgets';

const MiB = 1048576;
const LINUX = 'linux-x64-swiftshader';

function reading(label: string, js: number, gpu: number, proc: number, bmp = 0): Reading {
  return {
    label,
    atS: 0,
    js: { used: 0, total: 0, backing: 0, embedder: 0, jsTotal: js * MiB },
    dom: { nodes: 576, documents: 1, listeners: 0 },
    gpu: {
      liveBytes: gpu * MiB,
      liveContexts: 1,
      retainedLostContexts: 0,
      ledger: { contexts: [], sources: { bytes: 0, count: 0, byKind: {} }, bitmaps: { bytes: bmp * MiB, count: 0 }, audio: { bytes: 0, count: 0 }, unknownFormats: [] },
    },
    process: { total: proc * MiB, byType: {}, method: 'test' },
    inventory: null,
    sim: null,
    uasm: null,
  };
}

// GH-2905: `perf:memory --gate` judges a walk by the budget measured on its own --serve basis. Literal oracle: a walk whose menu
// after a mission reads 1566.5 MiB of process (PR 2913's CI reading) passes the production budget (1959) and fails the dev one (1406).
describe('GH-3173: the heaviest mission is read in a page of its own', () => {
  const apart = (...argv: string[]): string[] => parseArgs(argv, '/repo').apart;
  it('on the default walk and on every gated one, and it is not one of the walk', () => {
    expect([apart(), apart('--gate'), apart('--gate', '--missions=a'), apart('--gate', '--sandbox=b')]).toEqual(Array(4).fill([HEAVIEST_MISSION]));
    expect(DEFAULT_MISSIONS).toHaveLength(3);
    expect(DEFAULT_MISSIONS).not.toContain(HEAVIEST_MISSION);
  });
  it('not on a sweep of chosen missions, nor under --desktop', () => {
    expect([apart('--missions=a'), apart('--sandbox=b'), apart('--desktop', '--gate')]).toEqual([[], [], []]);
  });
});

describe('perf:memory picks its budget by --serve (GH-2905)', () => {
  const walk = [
    reading('menu', 40.6, 242.4, 911.4),
    reading('board', 16.3, 138.3, 680.2),
    reading('mission a', 90.5, 884.2, 2428.9, 128),
    reading('menu after a', 49.8, 242.4, 1566.5),
  ];
  const procFails = (serve: string[]): string[] =>
    (gateFor(LINUX, parseArgs(['--gate', ...serve], '/repo'))?.judge(walk) ?? []).filter((v) => !v.ok && /all Chromium processes/.test(v.detail)).map((v) => v.detail);

  it('the default is the production bundle, judged by the production budget', () => {
    expect(parseArgs(['--gate'], '/repo').serve).toBe('preview');
    expect(gateFor(LINUX, parseArgs(['--gate'], '/repo'))?.conditions).toBe(PREVIEW_MEMORY_BUDGETS[LINUX].conditions);
    expect(procFails([])).toEqual([]);
  });
  it('--serve=dev is judged by the dev-server budget, never the production one', () => {
    expect(gateFor(LINUX, parseArgs(['--gate', '--serve=dev'], '/repo'))?.conditions).toBe(MEMORY_BUDGETS[LINUX].conditions);
    expect(procFails(['--serve=dev'])).toEqual(['menu after a: all Chromium processes 1566.5 MiB <= 1406 (menu after a mission)']);
  });
  it('--desktop is judged by the desktop tab budget', () => {
    expect(gateFor(LINUX, parseArgs(['--gate', '--desktop'], '/repo'))?.conditions).toBe(DESKTOP_TAB_BUDGETS[LINUX].conditions);
  });
  it('no budget for an unmeasured environment, so the gate exits 3 rather than passing', () => {
    expect(gateFor('linux-x64-gpu', parseArgs(['--gate'], '/repo'))).toBeUndefined();
    expect(gateFor('linux-x64-gpu', parseArgs(['--gate', '--serve=dev'], '/repo'))).toBeUndefined();
  });
  it('memory.ts takes its gate from gateFor and nothing else', () => {
    const src = readFileSync(join(import.meta.dirname, 'memory.ts'), 'utf8');
    expect(src).toContain('const budget = gateFor(env, args);');
    expect(src).toContain('const verdicts = budget.judge(readings);');
    expect(src).not.toMatch(/memoryBudgetFor\(|DESKTOP_TAB_BUDGETS\[/);
  });
});

// GH-3179: the orders reading has to be a set a player can really have. Oracle: the mission's and the units' own JSON, and
// the battlefield's list of what a camp loads on top of the roster.
describe('GH-3179: the dearest vehicle orders the gate places', () => {
  const data = (rel: string): unknown => JSON.parse(readFileSync(join(import.meta.dirname, '../../../data', rel), 'utf8'));
  const mission = data(`missions/${ORDERS_READING.mission}.json`) as {
    time_limit_s: number;
    starting_force: { unit: string }[];
    resources: { logistics_start: number; logistics_rate_per_min: number; income_zones: { rate_per_min: number }[] };
  };
  const units = ORDERS_READING.vehicles.map((id) => data(`units/kdf/${id}.json`) as { id: string; cost: { logistics: number; build_time_s: number } });
  const MINUTES = 14;

  it('is paid for and built by minute 14 of that mission, both income zones held', () => {
    const { logistics_start, logistics_rate_per_min, income_zones } = mission.resources;
    const zones = income_zones.reduce((sum, z) => sum + z.rate_per_min, 0);
    expect(mission.time_limit_s).toBeGreaterThanOrEqual(MINUTES * 60);
    expect(units.reduce((sum, u) => sum + u.cost.logistics, 0)).toBeLessThanOrEqual(logistics_start + (logistics_rate_per_min + zones) * MINUTES);
    expect(units.reduce((sum, u) => sum + u.cost.build_time_s, 0)).toBeLessThanOrEqual(MINUTES * 60);
  });

  it('orders only what the mission does not already field, each type once, and it is a big order', () => {
    const fielded = new Set(mission.starting_force.map((f) => f.unit));
    expect(ORDERS_READING.vehicles.filter((id) => fielded.has(id))).toEqual([]);
    expect(new Set(ORDERS_READING.vehicles).size).toBe(ORDERS_READING.vehicles.length);
    expect(ORDERS_READING.vehicles.length).toBeGreaterThanOrEqual(9);
  });
});

// GH-3179: vehicles and infantry ordered together, the dearest order the money buys. Same oracle as above.
describe('GH-3179: the mixed order the gate places', () => {
  const data = (rel: string): unknown => JSON.parse(readFileSync(join(import.meta.dirname, '../../../data', rel), 'utf8'));
  const mission = data(`missions/${MIXED_ORDERS_READING.mission}.json`) as {
    starting_force: { unit: string }[];
    resources: { logistics_start: number; logistics_rate_per_min: number; income_zones: { rate_per_min: number }[] };
  };
  const all = [...MIXED_ORDERS_READING.vehicles, ...MIXED_ORDERS_READING.infantry];
  const units = all.map((id) => data(`units/kdf/${id}.json`) as { cost: { logistics: number; build_time_s: number } });

  it('is paid for and built by minute 14, orders each type once and nothing the mission fields', () => {
    const { logistics_start, logistics_rate_per_min, income_zones } = mission.resources;
    const zones = income_zones.reduce((sum, z) => sum + z.rate_per_min, 0);
    expect(units.reduce((sum, u) => sum + u.cost.logistics, 0)).toBeLessThanOrEqual(logistics_start + (logistics_rate_per_min + zones) * 14);
    expect(units.reduce((sum, u) => sum + u.cost.build_time_s, 0)).toBeLessThanOrEqual(14 * 60);
    const fielded = new Set(mission.starting_force.map((f) => f.unit));
    expect(all.filter((id) => fielded.has(id))).toEqual([]);
    expect(new Set(all).size).toBe(all.length);
    // The dearest mixed set under half pictures is nine vehicles and the two dearest foot teams the money then reaches.
    expect(MIXED_ORDERS_READING.vehicles.length).toBeGreaterThanOrEqual(9);
    expect(MIXED_ORDERS_READING.infantry.length).toBeGreaterThanOrEqual(2);
  });

  it('is walked beside the vehicles-only order, each under its own name', () => {
    expect(ORDERED_READINGS.map((r) => [r.label, r.mission, r.vehicles.length, r.infantry.length])).toEqual([
      ['orders', ORDERS_READING.mission, ORDERS_READING.vehicles.length, 0],
      ['mixed', MIXED_ORDERS_READING.mission, MIXED_ORDERS_READING.vehicles.length, MIXED_ORDERS_READING.infantry.length],
    ]);
  });
});

describe('GH-3179: which fetches count as a full-size unit file in a mission', () => {
  const at = (rel: string): string => `http://localhost:5266/roaring-lions/${rel}`;
  it.each(['meshes/vehicles/mbt_lavi.glb', 'meshes/inf_squad.glb', 'meshes/wounded_kdf.glb', 'meshes/civilians/farm_worker.glb', 'meshes/at_team.glb?v=2'])('%s is one', (rel) => {
    expect(isFullUnitFile(at(rel))).toBe(true);
  });
  // Buildings, decor, the backdrop and the effects have no half set, and are rightly fetched from `meshes/`.
  it.each(['meshes-half/inf_squad.glb', 'meshes-half/vehicles/mbt_lavi.glb', 'meshes/buildings/house.glb', 'meshes/decor/ditch_0.glb', 'meshes/vfx/strike_jet.glb', 'meshes/props/rebar.glb', 'meshes/backdrop/wadi_halam_kit.glb', 'meshes/manifest.json'])(
    '%s is not',
    (rel) => {
      expect(isFullUnitFile(at(rel))).toBe(false);
    },
  );
});
