// F2 Task 7 (C-R4): every place that builds a mission runtime hands it the map's roads, from
// the one helper, so a convoy drives the same road in the game and in every harness. A site
// that forgets `roadMask` silently routes off-road (D5 falls back to the flow route), and no
// behavioural test would see it until a shipped mission paid a zone: so the sites are read as
// text, and the list of them is derived from the tree, not kept by hand.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..');

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('dist')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (name.endsWith('.ts') && !name.endsWith('.test.ts') && !name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

/** The ctx a `startMission` call hands on is built in main.ts; every other site builds its own. */
const CTX_FILE: Record<string, string> = { 'packages/app/src/mission-start.ts': 'packages/app/src/main.ts' };

/** Sites whose runtime stands on a synthetic, road-free scene (no shipped map): there is no road
 *  to hand on, so they are held to loading no map at all instead. */
const SYNTHETIC = new Set([
  'tools/src/backtest/special-units-probes.ts',
  // The golden economy replay's world: a flat 48x48 sim with no map loaded and no roads.
  'packages/sim/src/golden-worlds.test-helper.ts',
  // The sink world: a 48x32 synthetic mission whose road is a row of tiles laid by hand.
  'packages/sim/src/runtime-sink-world.test-helper.ts',
  // The forward-camp world (GH-277): a 48x32 synthetic mission, no map and no road.
  'packages/sim/src/runtime-forward-world.test-helper.ts',
  // The versus works world (versus field works): a 48x32 synthetic works-only runtime, no map and no road.
  'packages/sim/src/runtime-versus-works-world.test-helper.ts',
  // The rise world (GH-3293): a 32x12 field with two plateaus and a mission that pays for a held rise, no map and no road.
  'packages/sim/src/rise-world.test-helper.ts',
  // The abduct world (GH-1438 E8 pacing): a synthetic strip with one escort and one captive, no map and no road.
  'packages/sim/src/runtime-abduct-world.test-helper.ts',
  // The officer runtime world (GH-298 S7): a 30x16 field with an officer in the mission's slot, no map and no road.
  'packages/sim/src/officer-runtime-world.test-helper.ts',
  // The priority-call world (GH-298, officers S6): a flat 40x12 synthetic mission, no map and no road.
  'packages/sim/src/runtime-priority-world.test-helper.ts',
  // The surrender world (GH-18 B2): a synthetic strip with a captor, a gunner and one enemy cell, no map and no road.
  'packages/sim/src/runtime-surrender-world.test-helper.ts',
]);

describe('the road mask reaches every mission runtime (C-R4)', () => {
  const sites = [...sources(join(ROOT, 'packages')), ...sources(join(ROOT, 'tools', 'src'))]
    .filter((p) => readFileSync(p, 'utf8').includes('new MissionRuntime('))
    .map((p) => relative(ROOT, p))
    .sort();

  it('the twenty-two sites are the ones on the tree', () => {
    expect(sites).toEqual([
      'packages/app/src/mission-start.ts',
      // N3 Task 3: a KDF-v-Sarim room's economy runtime.
      'packages/app/src/net/match-world.ts',
      // Net snapshot S1 Task 1: the golden economy replay's world, importable (synthetic, no map).
      'packages/sim/src/golden-worlds.test-helper.ts',
      // GH-298 S7: a mission with an officer in its slot (synthetic, no map, no road).
      'packages/sim/src/officer-runtime-world.test-helper.ts',
      // GH-3293: the rise world, a held rise paid on purpose (synthetic, no map, no road).
      'packages/sim/src/rise-world.test-helper.ts',
      // GH-1438 E8 pacing: the abduct world, an escort and its captive on a synthetic strip (no map, no road).
      'packages/sim/src/runtime-abduct-world.test-helper.ts',
      // GH-277 forward camp: the world with a production work raised and its line opened (synthetic, no map, no road).
      'packages/sim/src/runtime-forward-world.test-helper.ts',
      // GH-298 officers S6: the priority-call world, a fires officer in the slot (synthetic, no map, no road).
      'packages/sim/src/runtime-priority-world.test-helper.ts',
      // Net snapshot S2 Task 3: the sink world, a small synthetic mission with its own hand-laid road (no map).
      'packages/sim/src/runtime-sink-world.test-helper.ts',
      // GH-18 B2: the surrender world, a real surrender on a synthetic strip (no map, no road).
      'packages/sim/src/runtime-surrender-world.test-helper.ts',
      // Versus field works: the works-only world (synthetic, no map, no road).
      'packages/sim/src/runtime-versus-works-world.test-helper.ts',
      'tools/src/backtest/enemy-production-probe.ts',
      'tools/src/backtest/fl_ladder.ts',
      'tools/src/backtest/playtest-run.ts',
      'tools/src/backtest/saddle-price.ts',
      // GH-1360 S0: the spacing census's mission starts (a garrison-order recorder around start()).
      'tools/src/backtest/spacing-census.ts',
      'tools/src/backtest/special-units-probes.ts',
      'tools/src/backtest/wh_pacing.ts',
      'tools/src/mission-harness.ts',
      // GH-1438 E9: the Breach pilot crowd's sim-tick budget (report-only), on the shipped map with its roads.
      'tools/src/perf/crowd-tick-budget.ts',
      'tools/src/perf/income-cost.ts',
      'tools/src/walk_world.ts',
    ]);
  });

  it.each([...SYNTHETIC])('%s builds its runtime on no shipped map', (site) => {
    const text = readFileSync(join(ROOT, site), 'utf8');
    expect(text).not.toMatch(/\bparseMap\b|\bloadMap\b|\bmaps\b\s*[,}.[]|data\/maps/);
  });

  it.each(sites.filter((s) => !SYNTHETIC.has(s)))('%s fills roadMask from roadMaskOf', (site) => {
    const file = CTX_FILE[site] ?? site;
    const text = readFileSync(join(ROOT, file), 'utf8');
    expect(text).toMatch(/roadMask: roadMaskOf\(map\)/);
  });
});
