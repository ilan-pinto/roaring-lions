/**
 * GH-7 S6: every tool that builds its own `MissionRuntime` registers the device types first, or a shipped mission that
 * places a device throws "unknown device type" there (S4's note N3, found by hand in eight tools). Registering is
 * `sim.addDeviceType` itself, or a world from `missionStage` (mission-harness.ts), which does it.
 *
 * Two builders are exempt by name, each for a reason that is checked, not trusted:
 * - special-units-probes.ts builds synthetic missions written in the file, and none of them has a `devices` block;
 * - the versus match world (packages/app/src/net/match-world.ts): versus rooms place no devices (design rule 6), and the
 *   game's own mission world is registered in main.ts before mission-start.ts builds it.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== 'node_modules' && !name.startsWith('dist')) out.push(...sources(p));
    } else if (name.endsWith('.ts') && !name.includes('.test.') && !name.includes('test-helper')) {
      out.push(p);
    }
  }
  return out;
}

const EXEMPT = new Map<string, (src: string) => boolean>([
  ['tools/src/backtest/special-units-probes.ts', (src) => !/\bdevices\s*:/.test(src)],
  ['packages/app/src/net/match-world.ts', () => true],
  // The game's mission world: main.ts registers the types (below) before this builds it.
  ['packages/app/src/mission-start.ts', () => readFileSync(join(ROOT, 'packages/app/src/main.ts'), 'utf8').includes('sim.addDeviceType(d)')],
]);

describe('device types are registered wherever a mission world is built (GH-7 S6)', () => {
  const builders = [...sources(join(ROOT, 'tools/src')), ...sources(join(ROOT, 'packages/app/src'))]
    .filter((p) => readFileSync(p, 'utf8').includes('new MissionRuntime('))
    .map((p) => relative(ROOT, p));

  it('finds the builders (the tools S4 named among them)', () => {
    for (const f of ['tools/src/walk_world.ts', 'tools/src/backtest/fl_ladder.ts', 'tools/src/perf/crowd-tick-budget.ts']) {
      expect(builders).toContain(f);
    }
  });

  it('every builder registers them, or is exempt for its checked reason', () => {
    const unregistered = builders.filter((f) => {
      const src = readFileSync(join(ROOT, f), 'utf8');
      if (src.includes('sim.addDeviceType(') || src.includes('missionStage(')) return false;
      const reason = EXEMPT.get(f);
      return reason === undefined || !reason(src);
    });
    expect(unregistered).toEqual([]);
  });
});
