/**
 * GH-3004: the names the game has, for the /stats counts. No string an event sends is stored, or grouped by, in the daily totals: a
 * unit, a loss cause, an objective or a graphics-card family is tested against a set the Worker knows, and one that is not in it is
 * counted under one key a list, `OTHER` (a graphics card: its maker's `(other)`, or `Other`), so a name missing from a set shows on
 * the page. A mission the campaign does not have counts nothing. A crash's hash is an open set, so it is held to the shape the client
 * gives it (`crashHash`). The panels read the recent events by the same rules.
 *
 * The sets are the shipped data's: `units` of `@lions/data`, and each mission's objective ids (`campaign-objectives.ts`, generated).
 * An id that leaves the game is counted under `OTHER` from that release on, and what the stored days hold of it is no longer read; an
 * upgrade or a kit does not change a unit's id.
 */
import { units } from '@lions/data';
import { CAMPAIGN_OBJECTIVES } from './campaign-objectives';
import { CAMPAIGN_ORDER } from './campaign-order';

/** The key of the names that are in no set. No id the game sends can hold a `~`. */
export const OTHER = '~other';

/** The units a mission counts: the player's side. `deployed`, `fromRoster` and `bought` count that side alone. */
export const UNIT_IDS: readonly string[] = Object.values(units).filter((u) => u.faction === 'kdf').map((u) => u.id);

/** The causes that name no objective (`telemetry_event.schema.json`; the rest are `objective:<id>`). */
export const PLAIN_CAUSES: readonly string[] = ['force_destroyed', 'roe_collapse', 'withdrawn'];
/** A mission's loss causes: the plain ones, then one an objective, in the order the mission lists them. */
export const causesOf = (mission: string): readonly string[] => [...PLAIN_CAUSES, ...(CAMPAIGN_OBJECTIVES[mission] ?? []).map((o) => `objective:${o}`)];
/** SQL: a text is of these characters alone, to its last byte. GLOB and `length` stop at a NUL, so one is looked for first. */
export const onlyOf = (text: string, characters: string): string => `(instr(${text}, char(0)) = 0 AND ${text} NOT GLOB '*[^${characters}]*')`;
/** SQL: what a JSON object keyed by mission holds for one, or null: a mission's id is of these characters, so another is no path. */
export const ofMission = (byMission: string, mission: string, path = ''): string =>
  `CASE WHEN ${mission} <> '' AND ${onlyOf(mission, 'a-z0-9_')} THEN ${byMission} ->> ('$.' || ${mission} || '${path}') END`;
/** The most causes a mission has. */
export const CAUSES_MAX = Math.max(...CAMPAIGN_ORDER.map((m) => causesOf(m).length));

/** The graphics-card families `gpuFamily` (`@lions/data/telemetry`) gives for the cards there are; another is its maker's `(other)`. */
export const GPU_FAMILIES: readonly string[] = [
  ...Array.from({ length: 9 }, (_, i) => `Apple M${i + 1}`),
  ...Array.from({ length: 10 }, (_, i) => `Apple A${i + 12}`),
  'NVIDIA GTX 10-series', 'NVIDIA GTX 16-series',
  ...[20, 30, 40, 50, 60].map((n) => `NVIDIA RTX ${n}-series`),
  ...[4, 5, 6, 7, 8, 9].map((n) => `AMD Radeon RX ${n}000-series`),
  'Intel Arc', 'Intel Iris Xe', 'Intel Iris', 'Intel UHD', 'Intel HD',
  ...[5, 6, 7, 8].map((n) => `Qualcomm Adreno ${n}xx`),
  'Apple (other)', 'NVIDIA (other)', 'AMD (other)', 'Intel (other)', 'Qualcomm Adreno (other)', 'ARM Mali', 'Software (no GPU)', 'Unknown', 'Other',
];
/** The makers whose other cards are counted together, in the order they are tried. */
export const GPU_MAKERS: readonly string[] = ['Apple', 'NVIDIA', 'AMD', 'Intel', 'Qualcomm Adreno'];
/** SQL: the family of an event's `gpu`, one of `GPU_FAMILIES`. */
export const gpuFamilySql = (gpu: string): string =>
  `CASE WHEN ${gpu} IS NULL THEN 'Unknown' WHEN instr('|${GPU_FAMILIES.join('|')}|', '|' || ${gpu} || '|') > 0 AND instr(${gpu}, '|') = 0 THEN ${gpu}
        ${GPU_MAKERS.map((maker) => `WHEN ${gpu} GLOB '${maker}*' THEN '${maker} (other)'`).join(' ')} ELSE 'Other' END`;

/** SQL: how many units outside `UNIT_IDS` a payload's object of counts names (null when it has none): the names it holds, one a colon (no
 *  id has one), less the known ones among them. */
export const unknownUnits = (payload: string, list: string): string =>
  `CASE json_type(${payload}, '$.${list}') WHEN 'object' THEN length(${payload} -> '$.${list}') - length(replace(${payload} -> '$.${list}', ':', ''))
        - (${UNIT_IDS.map((id) => `(${payload} -> '$.${list}.${id}' IS NOT NULL)`).join(' + ')}) END`;

/** SQL: a crash's hash, eight lower-case hex digits as `describeError` makes it (`STACK_HASH_PATTERN`), or null. */
export const crashHash = (hash: string): string => `CASE WHEN length(${hash}) = 8 AND ${onlyOf(hash, '0-9a-f')} THEN ${hash} END`;

/** The most of one unit an event counts: twenty times what any mission gives of one. */
export const UNIT_MAX = 100;
/** The most of one order an event counts: seven a second for a twelve-minute mission. */
export const ORDERS_MAX = 5_000;
