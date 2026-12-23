/**
 * GH-298 (officers S9b): the four officers are in `units`, and no screen may show one while `OFFICERS_OPEN` is false. `main.ts` cannot be
 * mounted in a unit test, so this reads its source: every place that lists the KDF roster asks `listedUnit` (the garage, the debrief), or
 * leaves officers out for good (the build dock), or fields a fixed list (the sandbox dock). The Stores' own list is
 * `packages/economy/src/officer-coins.test.ts`; the build order itself is refused by the sim (`officer-build.test.ts`).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { OFFICERS_OPEN, units } from '@lions/data';
import { deferredBuildables, hasUnitMesh } from './mesh-catalogue';
import { UNPRICED_WORTH } from './net/computer/commander';
import { STORE_SPECIAL_IDS } from './net/offline-specials';

const main = readFileSync(join(__dirname, 'main.ts'), 'utf8').split('\n');
const OFFICERS = ['officer_infantry', 'officer_fires', 'officer_armour', 'officer_engineer'];

describe('officers are hidden (GH-298 S9b)', () => {
  it('the switch is closed', () => expect(OFFICERS_OPEN).toBe(false));

  it('main.ts lists the KDF roster through `listedUnit` in the garage and the debrief, and never offers an officer in a dock', () => {
    expect(main.filter((l) => l.includes('.filter((u) => listedUnit(u))'))).toHaveLength(2);
    const raw = main.filter((l) => /u\.faction === 'kdf' && u\.role !== 'wounded'/.test(l));
    expect(raw).toHaveLength(2); // the sandbox's dock and a mission's
    for (const l of raw) expect(l).toMatch(/sandboxDockIds\.has\(u\.id\)|!isOfficerUnit\(u\)/);
  });

  it('main.ts lifts rings for the officer selected, under the pointer or with an order armed, and only where one is fielded (GH-2846)', () => {
    const src = main.join('\n');
    expect(src).toMatch(/if \(sim\.officersLive\) \{\n\s+const lift = officerOrders\.lifting\(\);\n\s+const shown = officersOf\(sim, me\)\.filter\(\(o\) => o === hf \|\| o === lift\.officer \|\| renderer\.selection\.includes\(o\)\);\n\s+renderer\.commandRings = /);
    expect(src).toContain('warn: officerAim.noSight');
  });

  it('a camp mission fetches no officer art for the dock, even with every gate open', () => {
    const got = deferredBuildables(Object.values(units), new Set(), () => true);
    expect(got.has('demo_tzav')).toBe(true);
    for (const id of OFFICERS) {
      expect(hasUnitMesh(id), id).toBe(true); // he would be fetched but for the rule
      expect(got.has(id), id).toBe(false);
    }
  });

  it('no officer is a Store special an offline skirmish fields', () => {
    expect(STORE_SPECIAL_IDS).toContain('demo_tzav');
    for (const id of OFFICERS) expect(STORE_SPECIAL_IDS, id).not.toContain(id);
  });

  it('the computer still prices an unpriced contact at 300: the officers, whose price nobody pays, do not move the median', () => {
    expect(UNPRICED_WORTH).toBe(300);
  });
});

/** GH-2845: what `main.ts` does with the officer's orders, read from its source for the same reason. */
describe('the officer orders are wired for every battlefield (GH-2845)', () => {
  const src = main.join('\n');
  const at = (needle: string): number => {
    expect(src.split(needle), needle).toHaveLength(2);
    return src.indexOf(needle);
  };
  it('the per-tick half runs outside the mission-only block, so the sandbox has its feed lines and its smoke clock', () => {
    expect(at('\n    officerTick(events);\n')).toBeLessThan(at('\n    if (runtime && mission) {\n      const missionEvents'));
  });
  it('a priority call flies the air strike\'s jet, and its sound follows the same plan (GH-2846)', () => {
    expect(at("called: (x, y) => audio.supportPlan(renderer.supportCalled('air_strike', x, y, sim.tickCount + 1)),")).toBeGreaterThan(at('createOfficerOrders({\n'));
  });
  it('a fallen officer\'s orders leave the order row, though his id stays in the selection', () => {
    expect(src).toMatch(/refused, selected: !facts\.down && renderer\.selection\.includes\(o\) \};/);
  });
  it('a minimap order puts an armed officer order down before anything else reads the click', () => {
    const order = src.slice(at('      order: (x, y, mods) => {\n        // An armed patrol'));
    const down = order.indexOf('if (officerOrders.disarm()) return;');
    expect(down).toBeGreaterThan(0);
    expect(down).toBeLessThan(order.indexOf('formationArming.spend('));
  });
});
