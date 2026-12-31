import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { briefingGlance, objectiveClock, type GlanceInputs } from './briefing-glance';
import { briefingBeats } from './loading';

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
  it('answers all five questions for Wadi Halam V from its own data', () => {
    const rows = briefingGlance(wh5());
    expect(rows.map((r) => r.key)).toEqual(['where', 'happened', 'objective', 'matters', 'avoid']);
    expect(row(rows, 'where')).toMatch(/^Wadi Halam .+ · dawn · about 7 minutes$/);
    expect(row(rows, 'happened')).toMatch(/^Eight structures inside Hallaq's depot/);
    expect(row(rows, 'objective')).toBe('Raze the depot inside five minutes (+2 more objectives)');
    // fail_below 40 -> the second star's floor is 60 (grade.ts: + STAR_ROE_MARGIN).
    expect(row(rows, 'matters')).toContain('Conduct 60 or better earns the second star');
    expect(row(rows, 'avoid')).toContain('No fire on the civic hall');
    expect(row(rows, 'avoid')).toContain('Conduct below 40 ends the mission');
    expect(row(rows, 'avoid')).toContain('5:00 limit on “Raze the depot inside five minutes”');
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
    expect(rows.map((r) => r.key)).toEqual(['objective', 'matters']);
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

  it('a primary one is named among what to avoid; a secondary one is not', () => {
    const rows = briefingGlance({ objectives: [{ ...escort, seconds: 330 }] });
    expect(row(rows, 'avoid')).toBe('5:30 limit on “Bring the convoy to the quay”');
    expect(row(briefingGlance({ objectives: [{ ...escort, primary: false, seconds: 330 }] }), 'avoid')).toBeUndefined();
  });

  it('an escort with no deadline is unchanged: no clock, and nothing to avoid', () => {
    expect(objectiveClock(escort)).toBeNull();
    expect(row(briefingGlance({ objectives: [escort] }), 'avoid')).toBeUndefined();
    // The control for the two above: the same row does read a clock that is there.
    expect(objectiveClock({ ...escort, seconds: 330 })).not.toBeNull();
  });
});
