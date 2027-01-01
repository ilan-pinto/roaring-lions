import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { tierLine } from './grade-copy';

const DIR = join(__dirname, '../../../../data/missions');
const IDS = readdirSync(DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.slice(0, -'.json'.length))
  .sort();
const speakerIn = (id: string, stars: number): string | undefined =>
  tierLine(stars, JSON.parse(readFileSync(join(DIR, `${id}.json`), 'utf8')) as unknown)?.speaker;

describe('the debrief star line and the story (GH-2176)', () => {
  it("the two-star line is Gal's in Mina Sahil I to IV and Idit's in every other shipped mission", () => {
    expect(IDS.length).toBeGreaterThan(40);
    expect(IDS.filter((id) => speakerIn(id, 2) === 'gal')).toEqual([
      'mina_sahil_1_buildup',
      'mina_sahil_2_clearance',
      'mina_sahil_3_clearance',
      'mina_sahil_4_clearance',
    ]);
    expect(IDS.filter((id) => speakerIn(id, 2) === 'idit')).toHaveLength(IDS.length - 4);
  });

  it("the one and three star lines stay Shai's there too", () => {
    expect(speakerIn('mina_sahil_1_buildup', 1)).toBe('shai');
    expect(speakerIn('mina_sahil_1_buildup', 3)).toBe('shai');
    expect(tierLine(0)).toBeNull();
  });
});
