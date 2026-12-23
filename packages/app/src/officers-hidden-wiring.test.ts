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
    expect(main.filter((l) => l.includes('.filter((u) => listedUnit(u))'))).toHaveLength(1);
    // GH-2847: the debrief's "can now be bought" never names an officer, open or closed: one just earned cannot be bought.
    expect(main.filter((l) => l.includes('.filter((u) => listedUnit(u, false))'))).toHaveLength(1);
    const raw = main.filter((l) => /u\.faction === 'kdf' && u\.role !== 'wounded'/.test(l));
    expect(raw).toHaveLength(2); // the sandbox's dock and a mission's
    for (const l of raw) expect(l).toMatch(/sandboxDockIds\.has\(u\.id\)|!isOfficerUnit\(u\)/);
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
  it('a minimap order puts an armed officer order down before anything else reads the click', () => {
    const order = src.slice(at('      order: (x, y, mods) => {\n        // An armed patrol'));
    const down = order.indexOf('if (officerOrders.disarm()) return;');
    expect(down).toBeGreaterThan(0);
    expect(down).toBeLessThan(order.indexOf('formationArming.spend('));
  });
});

/** GH-2847 (officers S11): the deploy row's pick, from the screen to the runtime, the save, the replay and the browser. */
describe('the officer the player picks is the one who goes (GH-2847)', () => {
  const src = main.join('\n');
  const once = (needle: string): number => {
    expect(src.split(needle), needle).toHaveLength(2);
    return src.indexOf(needle);
  };
  it('the row is asked for only of officers a screen may list, and never for a save or a replay', () => {
    once('.filter((u) => isOfficerUnit(u) && listedUnit(u))');
    once('resolvedMission !== undefined && resumed === null && !replaying\n      ? officerRow({');
  });
  it('nobody is picked until the row is drawn', () => {
    once('let officerPick: string | null = null;');
    expect(src.split('officerPick = ')).toHaveLength(2);
    once('officerPick = id;');
  });
  it('a recorded officer comes before the pick; the pick is remembered; both starts carry him', () => {
    const sent = once('const officer = recordedOfficer ?? officerSent(officerPick);');
    expect(sent).toBeLessThan(once('if (recordedOfficer === null && officer !== null) rememberOfficer(safeStorage(), officer.unit);'));
    once('amendments: runAmendments, officer })');
    once('...(officer !== null ? { officer } : {}),');
  });
  it('the art of everyone who could go is fetched with the force', () => {
    once('withWoundedTypes(new Set([...missionUnitTypes(resolvedMission ?? mission, new Set(Object.keys(units))), ...officerTypes]), woundsOf)');
  });
  it('the debrief is told who was sent, and the loss log leaves him out', () => {
    once('officer: officer?.unit,');
    once('mission, runtime.officerOutcome(), settledLedger, updatedLedger),');
  });
  it('an officer the mission opened is read off the listed officers, on a victory, across the whole victory write', () => {
    once("newOfficers: mev.result === 'victory' ? newlyUnlocked(listedOfficers, ledger, updatedLedger)");
    once('const listedOfficers = Object.values(units).filter((u) => isOfficerUnit(u) && listedUnit(u))');
    once('officers: listedOfficers,');
  });
});
