import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { briefingObjectives, crossingEdge, groundMarks, type GroundMarkInputs } from './ground-marks';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const json = (p: string): Record<string, unknown> => JSON.parse(readFileSync(ROOT + p, 'utf8'));

function wh5(): GroundMarkInputs {
  const m = json('data/missions/wadi_halam_5_depot.json') as {
    map: { player_start: number[] };
    objectives: GroundMarkInputs['objectives'];
    roe: { flagged_zones: string[] };
  };
  const map = json('data/maps/wadi_halam_5.json') as { zones: Record<string, number[]> };
  return { playerStart: m.map.player_start, zones: map.zones, objectives: m.objectives, flaggedZones: m.roe.flagged_zones, zoneName: () => 'civic hall' };
}

describe('groundMarks (GH-417)', () => {
  it('marks the depot once for both objectives on it, the civic hall, and the start', () => {
    const marks = groundMarks(wh5());
    const obj = marks.filter((k) => k.kind === 'objective');
    expect(obj).toHaveLength(1);
    // Both clocks: the raze limit AND the hold after it (review: the second was lost).
    expect(obj[0]).toMatchObject({ zone: 'depot', rect: { x: 29, y: 5, w: 12, h: 12 }, numbers: [1, 3], clocks: ['5:00 limit', 'hold 4:00'], refuge: false });
    expect(marks.find((k) => k.kind === 'nofire')).toMatchObject({ zone: 'hall_block', label: 'civic hall' });
    expect(marks.find((k) => k.kind === 'start')).toEqual({ kind: 'start', x: 7, y: 41 });
  });

  // The rule the header states: an objective whose target is a TAG (an HVT, a
  // watch post) is never pinned. Falsified: dropping the `rect === null`
  // return turns the HVT into a mark at a missing rect and this goes red.
  it('never pins a hostile tag: wh_gate_rpg is not ground', () => {
    const marks = groundMarks(wh5());
    expect(JSON.stringify(marks)).not.toContain('wh_gate_rpg');
    expect(marks).toHaveLength(3);
  });

  it('draws an evacuation-only zone as a refuge, once, with its numbers', () => {
    const marks = groundMarks({
      zones: { refuge: [1, 2, 3, 4] },
      objectives: [
        { type: 'evacuate_before', primary: true, target: 'refuge', text: 'Get them out', seconds: 120 },
        { type: 'evacuate_before', primary: false, target: 'refuge', text: 'Again' },
      ],
    });
    expect(marks).toEqual([
      { kind: 'objective', zone: 'refuge', rect: { x: 1, y: 2, w: 3, h: 4 }, numbers: [1, 2], clocks: ['2:00 limit'], primary: true, refuge: true },
    ]);
  });

  // Review: Khan Rafid II holds the ward AND evacuates to it -- one mark, not
  // two stacked rects with colliding labels, and it is ground to hold.
  it('merges a refuge into an objective on the same zone', () => {
    const marks = groundMarks({
      zones: { ward: [0, 0, 2, 2] },
      objectives: [
        { type: 'hold_for', primary: true, target: 'ward', seconds: 120 },
        { type: 'evacuate_before', primary: true, target: 'ward', seconds: 300 },
      ],
    });
    expect(marks).toHaveLength(1);
    expect(marks[0]).toMatchObject({ numbers: [1, 2], clocks: ['hold 2:00', '5:00 limit'], refuge: false });
  });

  // Every shipped mission: each mark is a zone its own map declares (so no
  // tag -- an HVT, a watch post -- can ever become a pin), and every mission
  // whose objectives name ground gets at least one mark.
  it('every shipped mission marks only zones on its own map', () => {
    const files = readdirSync(ROOT + 'data/missions').filter((f) => f.endsWith('.json'));
    expect(files.length).toBeGreaterThan(20);
    for (const f of files) {
      const m = json(`data/missions/${f}`) as { map: { file: string; player_start?: number[] }; objectives: GroundMarkInputs['objectives']; roe?: { flagged_zones?: string[] } };
      const map = json(`data/maps/${m.map.file}.json`) as { zones?: Record<string, number[]> };
      const zones = map.zones ?? {};
      const marks = groundMarks({ playerStart: m.map.player_start, zones, objectives: m.objectives, flaggedZones: m.roe?.flagged_zones });
      for (const k of marks) if (k.kind !== 'start') expect(Object.keys(zones), `${f}: ${k.zone}`).toContain(k.zone);
      const namesGround = m.objectives.some((o) => o.target !== undefined && zones[o.target] !== undefined);
      expect(marks.some((k) => k.kind === 'objective'), f).toBe(namesGround);
    }
  });
});

// GH-3258: an escort names its ground in `zone` (its `target` is the tag of who is escorted), so the briefing never marked where
// it has to go. The two shipped escorts, straight from their data.
describe('an escort\'s destination is marked like any other objective (GH-3258)', () => {
  function shipped(mission: string, map: string): GroundMarkInputs {
    const m = json(`data/missions/${mission}.json`) as { map: { player_start: number[] }; objectives: Parameters<typeof briefingObjectives>[0]; roe?: { flagged_zones?: string[] } };
    const zones = (json(`data/maps/${map}.json`) as { zones: Record<string, number[]> }).zones;
    // What main.ts hands the briefing: the fields `briefingObjectives` keeps, primaries first, stable.
    const objectives = [...briefingObjectives(m.objectives)].sort((a, b) => Number(b.primary) - Number(a.primary));
    return { playerStart: m.map.player_start, zones, objectives, flaggedZones: m.roe?.flagged_zones };
  }
  const objectiveMarks = (i: GroundMarkInputs) => groundMarks(i).filter((k) => k.kind === 'objective');

  it('Bir Tarsha IV: the far gate is objective 1, beside the works its other two objectives share', () => {
    expect(objectiveMarks(shipped('bir_tarsha_4_clearance', 'bir_tarsha_4'))).toEqual([
      { kind: 'objective', zone: 'far_gate', rect: { x: 38, y: 22, w: 9, h: 8 }, numbers: [1], clocks: [], primary: true, refuge: false },
      { kind: 'objective', zone: 'fence_works', rect: { x: 10, y: 20, w: 27, h: 10 }, numbers: [2, 3], clocks: ['6:30 limit'], primary: true, refuge: false },
    ]);
  });

  it('Mina Sahil IV: the ground behind the Line is objective 1, and the refuge keeps its own mark', () => {
    expect(objectiveMarks(shipped('mina_sahil_4_clearance', 'mina_sahil_4'))).toEqual([
      { kind: 'objective', zone: 'behind_line', rect: { x: 26, y: 0, w: 22, h: 48 }, numbers: [1], clocks: [], primary: true, refuge: false },
      { kind: 'objective', zone: 'line_refuge', rect: { x: 28, y: 1, w: 5, h: 5 }, numbers: [3, 5], clocks: ['5:30 limit'], primary: true, refuge: true },
    ]);
  });

  it('carries the escort\'s deadline, as a limit, and shares a mark with another objective on the same ground', () => {
    const marks = groundMarks({
      zones: { quay: [20, 2, 6, 8] },
      objectives: [
        { type: 'hold_for', primary: true, target: 'quay', seconds: 120 },
        { type: 'escort', primary: true, target: 'vip', zone: 'quay', seconds: 330 },
      ],
    });
    expect(marks).toEqual([
      { kind: 'objective', zone: 'quay', rect: { x: 20, y: 2, w: 6, h: 8 }, numbers: [1, 2], clocks: ['hold 2:00', '5:30 limit'], primary: true, refuge: false },
    ]);
    // And listed the other way round: still one mark, on the escort's ground.
    const escortFirst = groundMarks({
      zones: { quay: [20, 2, 6, 8] },
      objectives: [
        { type: 'escort', primary: true, target: 'vip', zone: 'quay' },
        { type: 'hold_for', primary: false, target: 'quay', seconds: 120 },
      ],
    });
    expect(escortFirst).toEqual([
      { kind: 'objective', zone: 'quay', rect: { x: 20, y: 2, w: 6, h: 8 }, numbers: [1, 2], clocks: ['hold 2:00'], primary: true, refuge: false },
    ]);
  });

  it('marks nothing the mission does not name: the escorted tag is never ground, a zone the map lacks is no mark, and only an escort is read by its zone', () => {
    // A zone that happens to carry the tag's name is NOT where the escort goes.
    const tagAsZone = groundMarks({ zones: { vip: [1, 1, 2, 2], quay: [20, 2, 6, 8] }, objectives: [{ type: 'escort', primary: true, target: 'vip', zone: 'quay' }] });
    expect(tagAsZone.map((k) => (k.kind === 'objective' ? k.zone : k.kind))).toEqual(['quay']);
    expect(groundMarks({ zones: {}, objectives: [{ type: 'escort', primary: true, target: 'vip', zone: 'quay' }] })).toEqual([]);
    expect(groundMarks({ zones: { quay: [20, 2, 6, 8] }, objectives: [{ type: 'escort', primary: true, target: 'vip' }] })).toEqual([]);
    // An escort with no zone and a zone that carries its tag's name: still nothing, the tag is not where it goes.
    expect(groundMarks({ zones: { vip: [1, 1, 2, 2] }, objectives: [{ type: 'escort', primary: true, target: 'vip' }] })).toEqual([]);
    // Any other type is read by its target, as before: a stray `zone` on it marks nothing.
    expect(groundMarks({ zones: { quay: [20, 2, 6, 8] }, objectives: [{ type: 'eliminate_hvt', primary: true, target: 'hvt', zone: 'quay' }] })).toEqual([]);
  });
});

describe('main.ts wiring (GH-3258)', () => {
  const main = readFileSync(new URL('../main.ts', import.meta.url), 'utf8');
  it('hands the briefing the objectives through briefingObjectives, which keeps an escort\'s zone', () => {
    expect(main).toContain('const glanceObjectives = briefingObjectives(m.objectives);');
    // And the one list feeds both the glance card and the ground marks: no second, hand-written field list.
    expect(main).not.toContain('seconds: o.seconds, target: o.target');
    expect(briefingObjectives([{ type: 'escort', primary: true, target: 'vip', zone: 'quay', seconds: 330, text: 'x', carries: false }])).toEqual([
      { type: 'escort', primary: true, carries: false, text: 'x', seconds: 330, target: 'vip', zone: 'quay' },
    ]);
  });
});


// GH-3258: Mina Sahil IV's escort goes to the ground behind the Line, which is the whole east half of the map. Drawn as a box,
// three of its sides lie on the map's own border and its label sits in the far corner, so half the map is lit and nothing is
// said. The one side a unit can cross is the Line: that side alone is the mark.
describe('a mark that runs off the map on three sides is drawn as the one side a unit can cross (GH-3258)', () => {
  it('Mina Sahil IV: the ground behind the Line is the Line, top to bottom, with the ground to its east', () => {
    expect(crossingEdge({ x: 26, y: 0, w: 22, h: 48 }, 48, 48)).toEqual({ x1: 26, y1: 0, x2: 26, y2: 48, inside: 'east' });
  });

  it('whichever side is the open one', () => {
    expect(crossingEdge({ x: 0, y: 0, w: 20, h: 48 }, 48, 48)).toEqual({ x1: 20, y1: 0, x2: 20, y2: 48, inside: 'west' });
    expect(crossingEdge({ x: 0, y: 30, w: 48, h: 18 }, 48, 48)).toEqual({ x1: 0, y1: 30, x2: 48, y2: 30, inside: 'south' });
    expect(crossingEdge({ x: 0, y: 0, w: 64, h: 12 }, 64, 40)).toEqual({ x1: 0, y1: 12, x2: 64, y2: 12, inside: 'north' });
  });

  it('keeps the box for ground with more than one side to cross, and for the whole map', () => {
    expect(crossingEdge({ x: 38, y: 22, w: 9, h: 8 }, 48, 48)).toBeNull(); // Bir Tarsha IV's far gate: one tile short of the border
    expect(crossingEdge({ x: 0, y: 24, w: 48, h: 6 }, 48, 48)).toBeNull(); // Bir Tarsha V's fence road: a strip, two sides open
    expect(crossingEdge({ x: 0, y: 44, w: 10, h: 4 }, 48, 48)).toBeNull(); // Ein Qasab I's refuge: a corner
    expect(crossingEdge({ x: 41, y: 6, w: 7, h: 6 }, 48, 48)).toBeNull(); // Qarn Hadid III's clinic: one side on the border
    expect(crossingEdge({ x: 26, y: 0, w: 21, h: 48 }, 48, 48)).toBeNull(); // one tile short of the east border: that side can be crossed
    expect(crossingEdge({ x: 1, y: 0, w: 47, h: 47 }, 48, 48)).toBeNull(); // and one tile short on the west and the south
    expect(crossingEdge({ x: 26, y: 1, w: 22, h: 47 }, 48, 48)).toBeNull(); // and on the north
    expect(crossingEdge({ x: 0, y: 0, w: 48, h: 48 }, 48, 48)).toBeNull();
  });

  // The census, so the rule's reach is known: of every objective mark on every shipped mission, this one alone changes.
  it('on the shipped missions it is Mina Sahil IV alone', () => {
    const files = readdirSync(ROOT + 'data/missions').filter((f) => f.endsWith('.json'));
    const hit: string[] = [];
    let seen = 0;
    for (const f of files) {
      const m = json(`data/missions/${f}`) as { map: { file: string }; objectives: Parameters<typeof briefingObjectives>[0] };
      const map = json(`data/maps/${m.map.file}.json`) as { rows: string[]; zones?: Record<string, number[]> };
      for (const k of groundMarks({ zones: map.zones ?? {}, objectives: briefingObjectives(m.objectives) })) {
        if (k.kind !== 'objective') continue;
        seen++;
        if (crossingEdge(k.rect, map.rows[0].length, map.rows.length) !== null) hit.push(`${f}: ${k.zone}`);
      }
    }
    expect(seen).toBeGreaterThan(80);
    expect(hit).toEqual(['mina_sahil_4_clearance.json: behind_line']);
  });
});
