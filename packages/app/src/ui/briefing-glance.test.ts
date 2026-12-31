import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { briefingGlance, objectiveClock, type GlanceInputs } from './briefing-glance';
import { briefingBeats } from './loading';
import { missions } from '@lions/data/content';
import { briefingObjectives } from './ground-marks';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const json = (p: string): Record<string, unknown> => JSON.parse(readFileSync(ROOT + p, 'utf8'));

/** Wadi Halam V straight from the shipped data, the mission in the lead's screenshot. */
function wh5(): GlanceInputs {
  const m = json('data/missions/wadi_halam_5_depot.json') as {
    briefing: string;
    target_minutes: number;
    map: { time_of_day: string };
    objectives: GlanceInputs['objectives'];
    roe: GlanceInputs['roe'];
  };
  const map = json('data/maps/wadi_halam_5.json') as { name: string };
  return {
    mapName: map.name,
    timeOfDay: m.map.time_of_day,
    targetMinutes: m.target_minutes,
    beats: briefingBeats(m.briefing),
    objectives: m.objectives,
    roe: m.roe,
    zoneName: (z) => (z === 'hall_block' ? 'civic hall' : null),
  };
}

const row = (rows: ReturnType<typeof briefingGlance>, key: string): string | undefined => rows.find((r) => r.key === key)?.text;

describe('briefingGlance (GH-417, derived, never authored)', () => {
  it('answers all six questions for Wadi Halam V from its own data', () => {
    const rows = briefingGlance(wh5());
    expect(rows.map((r) => r.key)).toEqual(['where', 'happened', 'objective', 'lose', 'matters', 'avoid']);
    expect(row(rows, 'where')).toMatch(/^Wadi Halam .+ · dawn · about 7 minutes$/);
    expect(row(rows, 'happened')).toMatch(/^Eight structures inside Hallaq's depot/);
    expect(row(rows, 'objective')).toBe('Raze the depot inside five minutes (+2 more objectives)');
    // fail_below 40 -> the second star's floor is 60 (grade.ts: + STAR_ROE_MARGIN).
    expect(row(rows, 'matters')).toContain('Conduct 60 or better earns the second star');
    expect(row(rows, 'avoid')).toContain('No fire on the civic hall');
    expect(row(rows, 'lose')).toContain('Conduct falls below 40');
    expect(row(rows, 'lose')).toContain('“Raze the depot inside five minutes” is not done within 5:00');
  });

  it('prefers the Situation section to the first beat when the briefing is sectioned', () => {
    const rows = briefingGlance({
      ...wh5(),
      sections: [
        { id: 'mission', beats: ['Not this.'] },
        { id: 'situation', beats: ['This one.', 'Not the second.'] },
      ],
    });
    expect(row(rows, 'happened')).toBe('This one.');
  });

  it('names the third star only when a secondary carries', () => {
    const base = wh5();
    expect(row(briefingGlance(base), 'matters')).not.toContain('third star');
    const carrying = {
      ...base,
      objectives: [...base.objectives, { type: 'locate', primary: false, carries: true, text: 'Mark the cache' }],
    };
    expect(row(briefingGlance(carrying), 'matters')).toContain('The third star needs Mark the cache; it carries into a later mission');
    // Several carrying secondaries are counted, not listed (Qarn Hadid I has
    // three; listed, the row ran to four lines).
    const many = { ...carrying, objectives: [...carrying.objectives, { type: 'locate', primary: false, carries: true, text: 'Mark the well' }] };
    expect(row(briefingGlance(many), 'matters')).toContain('The third star needs all 2 optional objectives that carry into a later mission');
  });

  // Falsified: pushing an empty "Avoid" row anyway turns this red.
  it('omits a row with nothing true to say instead of padding it', () => {
    const rows = briefingGlance({ objectives: [{ type: 'hold_for', primary: true, text: 'Hold', seconds: 60 }] });
    // "You lose if" is never empty: every mission can lose every unit.
    expect(rows.map((r) => r.key)).toEqual(['objective', 'lose', 'matters']);
  });

  it('without a fail line, the second star sits at the default 70 and nothing ends the mission', () => {
    const rows = briefingGlance({ objectives: [{ type: 'capture', primary: true, text: 'Take it' }] });
    expect(row(rows, 'matters')).toBe('Conduct 70 or better earns the second star');
    expect(row(rows, 'avoid')).toBeUndefined();
  });

  it('a clock to endure is not a deadline, and not something to avoid', () => {
    expect(objectiveClock({ type: 'hold_for', primary: true, seconds: 240 })).toBe('hold 4:00');
    expect(objectiveClock({ type: 'raze', primary: true, seconds: 300 })).toBe('5:00 limit');
    expect(objectiveClock({ type: 'raze', primary: true })).toBeNull();
    const rows = briefingGlance({ objectives: [{ type: 'hold_for', primary: true, text: 'Hold', seconds: 240 }] });
    expect(row(rows, 'avoid')).toBeUndefined();
  });
});

// GH-3257: an escort may carry a deadline (GH-3189). On the briefing it reads as one, in the texts the other deadlines use.
describe('an escort with a deadline, on the briefing (GH-3257)', () => {
  const escort = { type: 'escort', primary: true, text: 'Bring the convoy to the quay' };

  it('its clock is a limit, not a hold', () => {
    expect(objectiveClock({ ...escort, seconds: 330 })).toBe('5:30 limit');
  });

  it('a primary one is named among what loses the mission; a secondary one is not', () => {
    const rows = briefingGlance({ objectives: [{ ...escort, seconds: 330 }] });
    expect(row(rows, 'lose')).toBe(
      'Every unit is lost. Any escorted unit is lost. “Bring the convoy to the quay” is not done within 5:30'
    );
    expect(row(briefingGlance({ objectives: [{ ...escort, primary: false, seconds: 330 }] }), 'lose')).toBe('Every unit is lost');
  });

  it('an escort with no deadline is unchanged: no clock, and nothing to avoid', () => {
    expect(objectiveClock(escort)).toBeNull();
    expect(row(briefingGlance({ objectives: [escort] }), 'avoid')).toBeUndefined();
    // The control for the two above: the same row does read a clock that is there.
    expect(objectiveClock({ ...escort, seconds: 330 })).not.toBeNull();
  });
});

// GH-1408: "state the next mission's objective and what loses it". The row is read off the mission's own data through the
// same mapping `main.ts` uses, over every shipped mission, against what `MissionRuntime.checkEnd` can end in defeat.
describe('briefingGlance: what loses the mission (GH-1408)', () => {
  type Shipped = {
    id: string;
    time_limit_s?: number;
    roe?: GlanceInputs['roe'];
    objectives: Parameters<typeof briefingObjectives>[0];
    triggers?: { do: { kind: string; group?: string } }[];
  };
  const all = Object.values(missions) as unknown as Shipped[];
  const lose = (id: string): string | undefined => {
    const m = all.find((x) => x.id === id);
    if (!m) throw new Error(`no mission ${id}`);
    return row(briefingGlance({ objectives: briefingObjectives(m.objectives), roe: m.roe, timeLimitS: m.time_limit_s }), 'lose');
  };
  const TIME = 'Time runs out with work unfinished';

  it('says every unit lost and the time limit, in words, for a mission with nothing else to lose by', () => {
    expect(lose('beit_sahwan_1_recon')).toBe(`Every unit is lost. ${TIME}`);
  });

  it('leaves the time limit out where every primary settles itself before it runs out', () => {
    expect(all.length).toBeGreaterThan(40);
    // Each of these holds only `survive_until`, a shorter deadline, or a Conduct ceiling that settles with them.
    const without = all.filter((m) => !lose(m.id)?.includes(TIME)).map((m) => m.id).sort();
    expect(without).toEqual(['beit_sahwan_0_tutorial', 'beit_sahwan_breach', 'bir_tarsha_5_subterranean', 'jurf_nadi_4_subterranean']);
    expect(lose('beit_sahwan_0_tutorial')).toBe('Every unit is lost');
  });

  it('gives one Conduct line, the higher of the floor and a primary ceiling', () => {
    // fail_below 40 alone.
    expect(lose('wadi_halam_5_depot')).toContain('Conduct falls below 40');
    // A ceiling of five lost: 95, whatever floor the mission also declares.
    expect(lose('qasr_liwan_3_buildup')).toContain('Conduct falls below 95');
    expect(lose('qasr_liwan_3_buildup')?.match(/Conduct falls/g)).toHaveLength(1);
    expect(lose('beit_sahwan_1_recon')).not.toContain('Conduct');
  });

  it('names an escort that can be lost, with the count that loses it', () => {
    expect(lose('mina_sahil_4_clearance')).toContain('Any escorted unit is lost');
    expect(lose('bir_tarsha_4_clearance')).toContain('2 escorted units are lost');
  });

  it('keeps each deadline that loses the mission, with its clock', () => {
    expect(lose('wadi_halam_5_depot')).toContain('“Raze the depot inside five minutes” is not done within 5:00');
  });

  it('never puts the mission time limit on the card as a number', () => {
    for (const m of all) {
      const beyondDeadlines = (lose(m.id) ?? '').split('. ').filter((s) => !s.includes(' is not done within '));
      expect(beyondDeadlines.join(' '), m.id).not.toMatch(/\d:\d\d|minute/);
    }
  });

  /** The tags a `remove` trigger can take off the map. The trigger names a GROUP, and `eliminate_hvt` names a TAG, so the
   *  placements (wherever the mission writes them) are what join the two. */
  const removableTags = (m: Shipped): Set<string> => {
    const groups = new Set((m.triggers ?? []).filter((t) => t.do.kind === 'remove').map((t) => t.do.group));
    const tags = new Set<string>();
    const walk = (node: unknown): void => {
      if (typeof node !== 'object' || node === null) return;
      const p = node as { unit?: unknown; tag?: unknown; group?: unknown };
      if (typeof p.unit === 'string' && typeof p.tag === 'string' && typeof p.group === 'string' && groups.has(p.group)) tags.add(p.tag);
      for (const child of Object.values(node)) walk(child);
    };
    walk(m);
    return tags;
  };

  // A target that leaves the map fails `eliminate_hvt`, and the row does not list it because no shipped mission can do that to a
  // PRIMARY one. The day one can, this goes red, and the row needs the line.
  it('no shipped mission can remove a primary high-value target', () => {
    // The lookup finds the targets that can leave today (secondary ones), so an empty answer below is a real one.
    const jurf = all.find((m) => m.id === 'jurf_nadi_3_clearance');
    expect(jurf && [...removableTags(jurf)]).toContain('jn_charge_chief');
    for (const m of all) {
      const gone = removableTags(m);
      const lost = m.objectives.filter((o) => o.primary && o.type === 'eliminate_hvt' && gone.has(o.target ?? ''));
      expect(lost.map((o) => o.target), m.id).toEqual([]);
    }
  });
});
