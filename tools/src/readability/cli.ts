// `pnpm readability [-- --out=<file.md>]`: the readability scorecard's "What can be seen" row over every shipped map
// (scorecard.ts). REPORT ONLY (ruling Q15): it exits 0 whatever it reads, and 1 only when it cannot measure.
import { writeFileSync } from 'node:fs';
import { parseMap, versusRules, type MapJson } from '../../../packages/data/src/index';
import { maps } from '../../../packages/data/src/content';
import { VERSUS_CAPS, VISIBLE_FLOOR, campaignMaps, measureMap, measureVersus } from '../map_visibility';
import { campaignReadings, formatScorecard, score, versusReadings, type Reading } from './scorecard';

async function main(argv: string[]): Promise<void> {
  const out = argv.find((a) => a.startsWith('--out='))?.slice('--out='.length);
  const readings: Reading[] = [];
  const notes: string[] = [];
  for (const [id, missions] of campaignMaps()) {
    const v = await measureMap(id, missions);
    readings.push(...campaignReadings(id, v.visible, VISIBLE_FLOOR));
  }
  const rules = versusRules as unknown as Record<string, { map: string; income_zones: { zone: string }[] }>;
  for (const id of Object.keys(rules).sort()) {
    const json = (maps as unknown as Record<string, MapJson>)[rules[id].map];
    if (!json) {
      notes.push(`${id}: its map ${rules[id].map} is not in the data registry, so it was not measured`);
      continue;
    }
    const parsed = parseMap(json);
    if (!parsed.markers.versus_0 || !parsed.markers.versus_1) {
      notes.push(`${id}: its map has no versus_0/versus_1 seat markers, so the corridor read cannot run; not measured`);
      continue;
    }
    // Towns as the pinned report-only read in map_visibility.test.ts: none, every income zone held to the scoring cap.
    const scoring = rules[id].income_zones.map((z) => z.zone);
    const r = await measureVersus(parsed, { towns: [], scoring });
    readings.push(...versusReadings(id, r.facts, scoring, VERSUS_CAPS));
    for (const f of r.failures) if (!/visible, under|of the map is building|houses are/.test(f)) notes.push(`${id}: ${f}`);
  }
  const text = formatScorecard(score(readings), notes);
  process.stdout.write(text);
  if (out) writeFileSync(out, text);
}

main(process.argv.slice(2)).catch((err: unknown) => {
  console.error(`readability: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
  process.exit(1);
});
