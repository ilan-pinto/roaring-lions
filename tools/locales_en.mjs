// GH-1406 parts 2 and 5: writes (or checks) the generated English catalogues every translator starts from,
// data/locales/en/missions.json, data/locales/en/units.json, data/locales/en/structures.json (the structure types' names), data/locales/en/challenges.json (the challenges' and amendments' text), data/locales/en/regions.json (the campaign regions' faction and doctrine), data/locales/en/commander.json (the commander's rank titles, promotion lines and villain lines) and data/locales/en/places.json (the world's, regions', towns' and maps' names).
//   node tools/locales_en.mjs            -> exits 1 and lists what differs when either file is stale
//   node tools/locales_en.mjs --write    -> regenerates both from data/missions/*.json and data/units/**
// The mission catalogue covers every field the overlay can replace (name, briefing, sections, dispatch, aftermath, hostages_place, debrief, every radio line); the unit one covers name and blurb. Each entry also carries `src`, the hash of its English (`sourceHash`), which a translation carries over so validate:data can tell it has gone stale. The builders are `buildEnglishCatalogue` and `buildEnglishUnits` in validate_narrative.mjs (pure functions a test can call); this is only the file I/O.
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildEnglishCatalogue, englishCatalogueFailures, buildEnglishUnits, englishUnitFailures, buildEnglishPlaces, englishPlaceFailures, buildEnglishStructures, englishStructureFailures, buildEnglishChallenges, englishChallengeFailures, buildEnglishRegionText, englishRegionTextFailures, buildEnglishCommander, englishCommanderFailures } from './validate_narrative.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const jsonIn = (dir) =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return jsonIn(p);
    return f.endsWith('.json') ? [p] : [];
  });
const missions = jsonIn(join(ROOT, 'data/missions')).map((f) => JSON.parse(readFileSync(f, 'utf8')));
const units = jsonIn(join(ROOT, 'data/units')).map((f) => JSON.parse(readFileSync(f, 'utf8'))).filter((u) => typeof u.id === 'string');
const world = JSON.parse(readFileSync(join(ROOT, 'data/campaign/world.json'), 'utf8'));
const structureCatalogue = JSON.parse(readFileSync(join(ROOT, 'data/structures.json'), 'utf8'));
const structures = Object.values(structureCatalogue.types);
const challengeLibrary = JSON.parse(readFileSync(join(ROOT, 'data/challenges/amendments.json'), 'utf8'));
const challengeMissions = jsonIn(join(ROOT, 'data/challenges')).filter((f) => !f.endsWith('amendments.json')).sort().map((f) => JSON.parse(readFileSync(f, 'utf8')));
const commanderJson = JSON.parse(readFileSync(join(ROOT, 'data/campaign/commander.json'), 'utf8'));
const maps = jsonIn(join(ROOT, 'data/maps')).map((f) => JSON.parse(readFileSync(f, 'utf8'))).filter((m) => typeof m.id === 'string');

const targets = [
  { rel: 'data/locales/en/missions.json', what: `${missions.length} missions`, text: JSON.stringify(buildEnglishCatalogue(missions), null, 2) + '\n', failures: (c) => englishCatalogueFailures('data/locales/en/missions.json', c, missions) },
  { rel: 'data/locales/en/units.json', what: `${units.length} units`, text: JSON.stringify(buildEnglishUnits(units), null, 2) + '\n', failures: (c) => englishUnitFailures('data/locales/en/units.json', c, units) },
  { rel: 'data/locales/en/structures.json', what: `${structures.length} structure types`, text: JSON.stringify(buildEnglishStructures(structures), null, 2) + '\n', failures: (c) => englishStructureFailures('data/locales/en/structures.json', c, structures) },
  { rel: 'data/locales/en/challenges.json', what: `${challengeMissions.length} challenges`, text: JSON.stringify(buildEnglishChallenges(challengeLibrary, challengeMissions), null, 2) + '\n', failures: (c) => englishChallengeFailures('data/locales/en/challenges.json', c, challengeLibrary, challengeMissions) },
  { rel: 'data/locales/en/commander.json', what: `${commanderJson.ranks.length} ranks`, text: JSON.stringify(buildEnglishCommander(commanderJson), null, 2) + '\n', failures: (c) => englishCommanderFailures('data/locales/en/commander.json', c, commanderJson) },
  { rel: 'data/locales/en/regions.json', what: `${world.regions.length} regions`, text: JSON.stringify(buildEnglishRegionText(world), null, 2) + '\n', failures: (c) => englishRegionTextFailures('data/locales/en/regions.json', c, world) },
  { rel: 'data/locales/en/places.json', what: `${maps.length} maps, ${world.regions.length} regions`, text: JSON.stringify(buildEnglishPlaces(world, maps), null, 2) + '\n', failures: (c) => englishPlaceFailures('data/locales/en/places.json', c, world, maps) },
];

if (process.argv.includes('--write')) {
  for (const t of targets) {
    mkdirSync(dirname(join(ROOT, t.rel)), { recursive: true });
    writeFileSync(join(ROOT, t.rel), t.text);
    console.log(`wrote ${t.rel} (${t.what})`);
  }
  process.exit(0);
}
const fails = [];
for (const t of targets) {
  const path = join(ROOT, t.rel);
  const have = existsSync(path) ? readFileSync(path, 'utf8') : null;
  const found = t.failures(have === null ? null : JSON.parse(have));
  if (have !== t.text && found.length === 0) found.push(`${t.rel} differs from a fresh build in layout (run \`pnpm locales:en -- --write\`)`);
  fails.push(...found);
}
if (fails.length > 0) {
  console.error(fails.join('\n'));
  process.exit(1);
}
console.log(`${targets.map((t) => t.rel).join(', ')} are current`);
