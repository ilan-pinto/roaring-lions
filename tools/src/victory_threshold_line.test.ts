// GH-2230: a victory line never states the exact number of people brought out where the mission only asks for a
// threshold.
//
// The fault this guards: a primary `evacuate_before` needs N of the M people on the map (N < M), the mission runs on
// after the Nth is in, and the victory line said "Two came in." Bring a third in and the line is false. Six shipped
// lines had it (the Beit Sahwan breach, Khan Rafid I to III, Umm Zeitoun III, Bir Tarsha I); the lead approved the
// corrected words on 23 Dec 2026.
//
// What it checks, and no more: in a mission with such a threshold, no sentence of the victory line contains N as a
// word or a figure, unless the same sentence says it is the number that was NEEDED (one of `QUALIFIERS`). It is a rule
// about words, so it is a heuristic: it cannot tell "Four cells" from "four people", and it does not know every true
// way to phrase a number. It is kept to primaries with a real threshold so that today it has nothing else to flag; a
// new line it flags wrongly is answered by rewording the line or adding a phrase here, with the reason.
//
// Not checked: secondaries, lines other than the victory line (a radio line can go stale the same way, as Khan Rafid
// II's did), counts of anything but people brought out, and the translated catalogues.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const MISSIONS_DIR = `${REPO}data/missions`;

interface Objective {
  id: string;
  type: string;
  primary: boolean;
  count?: number;
  group?: string | string[];
}
interface Mission {
  id: string;
  objectives: Objective[];
  civilians?: { groups?: { count: number; group?: string }[] };
  debrief?: { victory?: string | { text: string } };
}

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
/** A sentence may name the number when it says the number is what was asked for, or a floor, or a range. */
const QUALIFIERS = ['needed', 'at least', 'had to', 'was the order', ' or '];

const missions: Mission[] = readdirSync(MISSIONS_DIR)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => JSON.parse(readFileSync(`${MISSIONS_DIR}/${f}`, 'utf8')) as Mission);

/** The people placed at the start that objective `o` can count: its groups, or everybody when it names none. */
function available(m: Mission, o: Objective): number {
  const want = o.group === undefined ? null : new Set(typeof o.group === 'string' ? [o.group] : o.group);
  return (m.civilians?.groups ?? []).filter((g) => want === null || (g.group !== undefined && want.has(g.group))).reduce((n, g) => n + g.count, 0);
}

/** Every sentence of the victory line that states `n` bare. A word joined by a hyphen ("twenty-three") is another number. */
function bareCounts(victory: string, n: number): string[] {
  const word = WORDS[n] ?? String(n);
  const re = new RegExp(`(?<![\\w-])(${word}|${n})(?![\\w-])`, 'i');
  return victory.split(/(?<=[.!?])\s+/).filter((s) => re.test(s) && !QUALIFIERS.some((q) => s.toLowerCase().includes(q)));
}

const thresholds = missions.flatMap((m) =>
  m.objectives
    .filter((o) => o.type === 'evacuate_before' && o.primary && o.count !== undefined && o.count < available(m, o))
    .map((o) => ({ m, o, need: o.count as number, of: available(m, o) }))
);

describe('a victory line does not state an exact count where the mission asks for a threshold (GH-2230)', () => {
  // The walk is not empty, and it reaches the six missions whose lines were corrected: a filter that matched nothing
  // would pass everything below.
  it('finds the threshold missions, the six corrected ones among them', () => {
    const ids = thresholds.map((t) => t.m.id);
    for (const id of ['beit_sahwan_breach', 'khan_rafid_1_recon', 'khan_rafid_2_foothold', 'khan_rafid_3_clearance', 'umm_zeitoun_3_clearance', 'bir_tarsha_1_recon']) expect(ids).toContain(id);
    expect(thresholds.length).toBeGreaterThanOrEqual(10);
    const kr2 = thresholds.find((t) => t.m.id === 'khan_rafid_2_foothold');
    expect([kr2?.need, kr2?.of]).toEqual([4, 6]);
  });

  // The rule itself, on literals: the six old lines are caught, the six approved ones and the two that were always
  // right are not, and a number inside another number is not the number.
  it('catches the old lines and passes the approved ones', () => {
    expect(bareCounts('Eleven were outside the wire at first light. Two came in.', 2)).toHaveLength(1);
    expect(bareCounts('Two into the ward and two still in the alley. Four seats, one street and thirty tiles.', 2)).toHaveLength(1);
    expect(bareCounts('Four inside the wall and the wall held.', 4)).toHaveLength(1);
    expect(bareCounts('Six of the eight into the ward, and the town is still standing.', 6)).toHaveLength(1);
    expect(bareCounts('Both horns down and four out of the block, and we took it with rifles.', 4)).toHaveLength(1);
    expect(bareCounts('The gate has a name and six are out of the west quarter.', 6)).toHaveLength(1);
    expect(bareCounts('6 are out of the west quarter.', 6)).toHaveLength(1);
    expect(bareCounts('Eleven were outside the wire at first light. We needed two in, and we got them.', 2)).toEqual([]);
    expect(bareCounts('Two into the ward was the order, with four seats, one street and thirty tiles.', 2)).toEqual([]);
    expect(bareCounts('The four we needed are inside the wall, and the wall held.', 4)).toEqual([]);
    expect(bareCounts('The ward has the six it had to have, and the town is still standing.', 6)).toEqual([]);
    expect(bareCounts('The gate has a name and at least six are out of the west quarter.', 6)).toEqual([]);
    expect(bareCounts('Three or four came back down the lane.', 3)).toEqual([]);
    expect(bareCounts('Twenty-three points.', 3)).toEqual([]);
  });

  for (const { m, o, need, of } of thresholds) {
    it(`${m.id}: needs ${need} of ${of} (${o.id}), and its victory line does not say ${need} as a count`, () => {
      const v = m.debrief?.victory;
      const text = v === undefined ? '' : typeof v === 'string' ? v : v.text;
      expect(bareCounts(text, need)).toEqual([]);
    });
  }
});
