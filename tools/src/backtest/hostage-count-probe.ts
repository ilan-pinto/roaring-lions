// GH-3023, report only: what the seven hostage-recovery missions write to `civ.hostages_recovered`, beside how many people walked in.
//
// It runs `pnpm playtest` unchanged (a dynamic import of `playtest.ts`, so every plan, ledger and seed is the shipped one) with a tap on the
// mission events, and at exit prints, for every winning run of a mission that declares a `hostages` evacuation: the people placed,
// the `evacuated` events (EVERY civilian counted out, residents included, and not an uncollected late arrival), and the number
// written. The number written is the people of the hostages evacuations who came in (the lead's ruling, 22 Dec 2026: "Count
// everyone"); it used to be the objective's `count`, the target. So `written` can sit below `arrived` (Beit Sahwan IV counts out
// its residents too) and above it (a late arrival stands in the zone, uncollected, and still came in).
//
//   cd tools && pnpm exec tsx src/backtest/hostage-count-probe.ts      (about as long as `pnpm playtest`; it prints the playtest's own lines too)
//
// It changes nothing and gates nothing: the colocated test (`hostage-count-probe.test.ts`) pins the reader.
import { missions } from '@lions/data/content';
import type { MissionEvent, MissionRuntime } from '@lions/sim';
import { isMain } from '../../is-main.mjs';
import { runLog, tapMissionEvents } from './playtest-run';

interface Placed {
  hostages: boolean;
  people: number;
}

/** The people a mission places, and whether any of its evacuations is flagged `hostages`. Pure: reads mission JSON. */
export function placedPeople(m: { civilians?: { groups: { count?: number }[] }; objectives: { hostages?: boolean }[] }): Placed {
  return {
    hostages: m.objectives.some((o) => o.hostages === true),
    people: (m.civilians?.groups ?? []).reduce((n, g) => n + (g.count ?? 1), 0),
  };
}

export interface Reading {
  id: string;
  label: string;
  arrived: number;
  written: number | undefined;
}

/** One end the tap saw: the position in `runLog` the run was about to take (the log is appended AFTER a run, so the length
 *  at the `missionEnd` tick is that run's index), the mission, and what its ledger wrote for it. */
export interface End {
  index: number;
  id: string;
  written: number | undefined;
}

/** One reading per winning run of a hostage mission: the arrivals the run counted, and what ITS `missionEnd` wrote. */
export function readings(
  log: readonly { id: string; label: string; result: string; evacuated?: number }[],
  ends: readonly End[],
  hostageIds: ReadonlySet<string>
): Reading[] {
  const out: Reading[] = [];
  log.forEach((r, i) => {
    if (r.result !== 'victory' || !hostageIds.has(r.id)) return;
    const end = ends.find((e) => e.index === i && e.id === r.id);
    out.push({ id: r.id, label: r.label, arrived: r.evacuated ?? 0, written: end?.written });
  });
  return out;
}

const hostageIds = new Set(
  Object.entries(missions as unknown as Record<string, { civilians?: { groups: { count?: number }[] }; objectives: { hostages?: boolean }[] }>)
    .filter(([, m]) => placedPeople(m).hostages)
    .map(([id]) => id)
);

const ends: End[] = [];
if (isMain(import.meta.url, process.argv[1])) {
  tapMissionEvents((evs: readonly MissionEvent[], rt: MissionRuntime) => {
    for (const e of evs) {
      if (e.kind !== 'missionEnd') continue;
      const id = (rt as unknown as { mission: { id: string } }).mission.id;
      const rec = e.ledger['civ.hostages_recovered'] as Record<string, number> | undefined;
      ends.push({ index: runLog.length, id, written: rec?.[id] });
    }
  });
  process.on('exit', () => {
    console.log('\nhostage count probe (GH-3023): mission | placed | arrived | written | label');
    for (const r of readings(runLog, ends, hostageIds)) {
      const placed = placedPeople((missions as unknown as Record<string, Parameters<typeof placedPeople>[0]>)[r.id]).people;
      console.log(`  ${r.id} | placed ${placed} | arrived ${r.arrived} | written ${r.written ?? '-'} | ${r.label}`);
    }
  });
  await import('./playtest');
}
