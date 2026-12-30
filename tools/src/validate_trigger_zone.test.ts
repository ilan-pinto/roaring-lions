// GH-1438 E5: `do.zone` only on the kinds whose runtime reads it, and only naming a zone the map has
// (GH-2562: and a spawn or reinforce unit's `marker` only naming a marker the map has)
// (docs/campaign/civilian-drama.md §10.2, N24, L-2). Its own module for the reason every validate_*.mjs is one:
// validate_data.mjs runs its whole sweep at import time and exits, so a test cannot import it.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { triggerZoneFailures, ZONED_TRIGGER_KINDS } from '../validate_trigger_zone.mjs';

const ROOT = join(__dirname, '..', '..');
const MAP = { zones: { pen: [0, 0, 4, 4] } };

function mission(kind: string, zone: string): Record<string, unknown> {
  return { triggers: [{ id: 't', on: { kind: 'timer_s', value: 1 }, do: { kind, group: 'g', to: 'm', zone } }] };
}

describe('triggerZoneFailures', () => {
  it('accepts a zone the map has on remove, commit and withdraw_to', () => {
    // Literals, not ZONED_TRIGGER_KINDS: the oracle must not import the list it checks.
    for (const kind of ['remove', 'commit', 'withdraw_to', 'abduct']) {
      expect(triggerZoneFailures(mission(kind, 'pen'), MAP, 'f.json')).toEqual([]);
    }
    expect([...ZONED_TRIGGER_KINDS].sort()).toEqual(['abduct', 'commit', 'remove', 'withdraw_to']);
  });

  it('refuses a zone on a kind the runtime does not read it on', () => {
    for (const kind of ['spawn', 'reinforce', 'dismount']) {
      expect(triggerZoneFailures(mission(kind, 'pen'), MAP, 'f.json')).toEqual([
        `f.json: trigger "t" (${kind}) carries do.zone "pen", which only remove, commit, withdraw_to and abduct read (GH-1438 E5)`,
      ]);
    }
  });

  it('refuses a zone the map lacks, on every kind that reads one', () => {
    for (const kind of ['remove', 'commit', 'withdraw_to', 'abduct']) {
      expect(triggerZoneFailures(mission(kind, 'pne'), MAP, 'f.json')).toEqual([
        `f.json: trigger "t" (${kind}) do.zone names unknown zone "pne"; with no zone it would act on the whole group`,
      ]);
    }
  });

  it('says nothing about a trigger with no do.zone', () => {
    expect(triggerZoneFailures({ triggers: [{ on: { kind: 'timer_s', value: 1 }, do: { kind: 'spawn', units: [] } }] }, MAP, 'f.json')).toEqual([]);
  });

  // GH-2562: a spawn or reinforce unit's `marker` is resolved only when the trigger fires (MissionRuntime.markerPos throws
  // `unknown marker` mid-mission), so a missing one is refused at authoring time, naming the file, trigger and marker.
  describe('a spawn or reinforce unit names a marker the map has', () => {
    const MARKED = { zones: {}, markers: { ridge: [3, 4], gate: [9, 9] } };
    const placing = (kind: string, units: unknown[]) => ({ triggers: [{ id: 'arrive', on: { kind: 'timer_s', value: 5 }, do: { kind, units } }] });
    it('refuses a missing spawn marker', () => {
      expect(triggerZoneFailures(placing('spawn', [{ unit: 'militia_cell', count: 2, marker: 'ridgee' }]), MARKED, 'm.json')).toEqual([
        'm.json: trigger "arrive" (spawn) do.units[0] names unknown marker "ridgee"; the mission would throw when the trigger fires',
      ]);
    });
    it('refuses a missing reinforce marker, and names each bad unit by its index', () => {
      const units = [{ unit: 'inf_squad', count: 1, marker: 'gate' }, { unit: 'mbt_lavi', count: 1, marker: 'north_gate' }];
      expect(triggerZoneFailures(placing('reinforce', units), MARKED, 'm.json')).toEqual([
        'm.json: trigger "arrive" (reinforce) do.units[1] names unknown marker "north_gate"; the mission would throw when the trigger fires',
      ]);
    });
    it('accepts a marker the map has, a unit placed by `at`, and a trigger with no id named by its index', () => {
      expect(triggerZoneFailures(placing('spawn', [{ unit: 'militia_cell', count: 1, marker: 'ridge' }, { unit: 'militia_cell', count: 1, at: [2, 2] }]), MARKED, 'm.json')).toEqual([]);
      const noId = { triggers: [{ on: { kind: 'timer_s', value: 5 }, do: { kind: 'spawn', units: [{ unit: 'militia_cell', count: 1, marker: 'nowhere' }] } }] };
      expect(triggerZoneFailures(noId, MARKED, 'm.json')).toEqual([
        'm.json: trigger "trigger_0" (spawn) do.units[0] names unknown marker "nowhere"; the mission would throw when the trigger fires',
      ]);
    });
    it('does not check a passenger: it takes its carrier\'s origin, and the runtime never reads its marker', () => {
      const carrier = { unit: 'apc_eitan', count: 1, marker: 'gate', passengers: [{ unit: 'inf_squad', count: 1, marker: 'not_a_marker' }] };
      expect(triggerZoneFailures(placing('spawn', [carrier]), MARKED, 'm.json')).toEqual([]);
      expect(triggerZoneFailures(placing('reinforce', [carrier]), MARKED, 'm.json')).toEqual([]);
    });
    it('names every bad unit and every bad trigger, not only the first, and an unnamed trigger by its own index', () => {
      const two = {
        triggers: [
          { id: 'first', on: { kind: 'timer_s', value: 5 }, do: { kind: 'spawn', units: [{ unit: 'militia_cell', count: 1, marker: 'a' }, { unit: 'militia_cell', count: 1, marker: 'b' }] } },
          { on: { kind: 'timer_s', value: 9 }, do: { kind: 'reinforce', units: [{ unit: 'inf_squad', count: 1, marker: 'c' }] } },
        ],
      };
      expect(triggerZoneFailures(two, MARKED, 'm.json')).toEqual([
        'm.json: trigger "first" (spawn) do.units[0] names unknown marker "a"; the mission would throw when the trigger fires',
        'm.json: trigger "first" (spawn) do.units[1] names unknown marker "b"; the mission would throw when the trigger fires',
        'm.json: trigger "trigger_1" (reinforce) do.units[0] names unknown marker "c"; the mission would throw when the trigger fires',
      ]);
    });
    it('reads no marker on a kind that places nothing', () => {
      expect(triggerZoneFailures(placing('remove', [{ unit: 'militia_cell', count: 1, marker: 'nowhere' }]), MARKED, 'm.json')).toEqual([]);
    });
    it('a map with no markers refuses every marker', () => {
      expect(triggerZoneFailures(placing('spawn', [{ unit: 'militia_cell', count: 1, marker: 'ridge' }]), { zones: {} }, 'm.json')).toHaveLength(1);
    });
  });

  it('every shipped mission passes', () => {
    const maps = new Map<string, unknown>();
    for (const f of readdirSync(join(ROOT, 'data/maps'))) {
      if (!f.endsWith('.json')) continue;
      maps.set(f.replace(/\.json$/, ''), JSON.parse(readFileSync(join(ROOT, 'data/maps', f), 'utf8')));
    }
    let read = 0;
    let markers = 0;
    const failures: string[] = [];
    for (const f of readdirSync(join(ROOT, 'data/missions'))) {
      if (!f.endsWith('.json')) continue;
      const m = JSON.parse(readFileSync(join(ROOT, 'data/missions', f), 'utf8')) as {
        map: { file: string };
        triggers?: { do?: { kind?: string; units?: { marker?: string }[] } }[];
      };
      failures.push(...triggerZoneFailures(m, maps.get(m.map.file), f));
      read++;
      // GH-2562: the trigger-unit markers the sweep resolved (literal kinds, not PLACING_TRIGGER_KINDS)
      for (const t of m.triggers ?? []) {
        if (t.do?.kind === 'spawn' || t.do?.kind === 'reinforce') markers += (t.do.units ?? []).filter((u) => u.marker !== undefined).length;
      }
    }
    expect(read).toBeGreaterThanOrEqual(40); // 40 on dev today: a glob that read nothing would pass vacuously
    expect(markers).toBeGreaterThanOrEqual(27); // 27 spawn and reinforce unit markers on dev today, every one resolved
    expect(failures).toEqual([]);
  });
});
