/**
 * GH-3004: what intake stores of the names an event sends. A unit, a loss cause, an objective, a graphics-card family and an
 * account's units and upgrades are names the game has (`known-names.ts`). One it does not have is stored as `OTHER` (a graphics
 * card: its maker's `(other)`, or `Other`), which is what the /stats page counts it as. No event and no request is refused over a
 * name, so a game older or newer than this Worker loses nothing but the name. What the game does send is stored as it was sent.
 *
 * What is left out here is gone, where the page can count a stored name another way later. So intake keeps the wider sets: a unit is
 * any the game has, of either side, and a graphics card is any family `gpuFamily` can make. The page, which lists the player's units
 * (`UNIT_IDS`) and the families of the cards there are (`GPU_FAMILIES`), counts the rest as other when it reads them.
 *
 * What a name's place keeps: an account's list keeps its count, one `OTHER` a name. An object of unit counts cannot hold a key
 * twice, so its unknown units are one key with their counts added up: how many units is kept, how many different names is not,
 * and the page, which counts names there, reads one.
 *
 * `OTHER` is intake's own word. No pattern of the telemetry check takes a `~`, so no sender can send one, and an event changed here
 * no longer passes that check: stored events are not to be sent through intake again.
 *
 * Left as they are: a mission (free play and versus have their own), a tutorial step and an objective's type, which no list here
 * holds, and an error's name and message.
 */
import { units } from '@lions/data';
import type { CountMap, TelemetryEvent } from '@lions/data/telemetry';
import { CAMPAIGN_OBJECTIVES } from './campaign-objectives';
import { GPU_MAKERS, OTHER, PLAIN_CAUSES } from './known-names';

/** The most intake takes of one count (`COUNT_MAX` of `@lions/data/telemetry`): the others of a list, added up, are held to it too. */
const COUNT_MOST = 100_000;

const UNITS: ReadonlySet<string> = new Set(Object.values(units).map((u) => u.id));
/** Every unit's upgrade tracks, as `unit.track`: an upgrade is one of these with its tier after it. */
const UPGRADES: ReadonlySet<string> = new Set(Object.values(units).flatMap((u: { id: string; upgrades?: Record<string, unknown> }) => Object.keys(u.upgrades ?? {}).map((track) => `${u.id}.${track}`)));
/** Every family `gpuFamily` (`@lions/data/telemetry`) can make of what a browser reports: a few hundred names, the page's among them. */
const FAMILY =
  /^(?:Unknown|Other|Software \(no GPU\)|ARM Mali|Apple (?:[MA]\d{1,2}|\(other\))|NVIDIA (?:(?:RTX|GTX) \d{2}-series|\(other\))|AMD (?:Radeon RX \d000-series|\(other\))|Intel (?:Arc|Iris Xe|Iris|UHD|HD|\(other\))|Qualcomm Adreno (?:\dxx|\(other\)))$/;

/** A mission's objectives, or none: a mission's id may be the name of something every object has. */
const objectivesOf = (mission: string): readonly string[] => (Object.hasOwn(CAMPAIGN_OBJECTIVES, mission) ? (CAMPAIGN_OBJECTIVES[mission] ?? []) : []);
const isUpgrade = (name: string): boolean => UPGRADES.has(name.slice(0, name.lastIndexOf('.')));

/** A family the game makes, as it is; of another name, the family the page reads from it (`gpuFamilySql`): its maker's `(other)`, or `Other`. */
export function gpuFamilyOf(gpu: string): string {
  if (FAMILY.test(gpu)) return gpu;
  const maker = GPU_MAKERS.find((m) => gpu.startsWith(m));
  return maker === undefined ? 'Other' : `${maker} (other)`;
}

/** The same counts when every unit is one the game has; else those, and the rest added up under `OTHER`. */
function counts(sent: CountMap): CountMap {
  let other: number | null = null;
  const known: CountMap = {};
  for (const [unit, n] of Object.entries(sent)) {
    if (UNITS.has(unit)) known[unit] = n;
    else other = (other ?? 0) + n;
  }
  return other === null ? sent : { ...known, [OTHER]: Math.min(other, COUNT_MOST) };
}

/** The same list when every name is known; else each name that is not, as `OTHER` in its place: a list keeps its count. */
function names(sent: string[], known: (name: string) => boolean): string[] {
  return sent.every(known) ? sent : sent.map((name) => (known(name) ? name : OTHER));
}

/** An event as intake stores it: the same event when it names nothing the game does not have. */
export function knownOnly(e: TelemetryEvent): TelemetryEvent {
  switch (e.type) {
    case 'mission_start': {
      const [deployed, fromRoster] = [e.deployed && counts(e.deployed), e.fromRoster && counts(e.fromRoster)];
      return deployed === e.deployed && fromRoster === e.fromRoster ? e : { ...e, ...(deployed && { deployed }), ...(fromRoster && { fromRoster }) };
    }
    case 'mission_end': {
      const bought = e.bought && counts(e.bought);
      const cause = e.cause === undefined || PLAIN_CAUSES.includes(e.cause) || objectivesOf(e.mission).some((o) => `objective:${o}` === e.cause) ? e.cause : OTHER;
      return bought === e.bought && cause === e.cause ? e : { ...e, ...(bought && { bought }), ...(cause !== undefined && { cause }) };
    }
    case 'objective':
      return objectivesOf(e.mission).includes(e.objective) ? e : { ...e, objective: OTHER };
    case 'perf_sample':
    case 'boot':
      return e.gpu === undefined || gpuFamilyOf(e.gpu) === e.gpu ? e : { ...e, gpu: gpuFamilyOf(e.gpu) };
    case 'account': {
      const [unlocks, tiers] = [names(e.unlocks, (u) => UNITS.has(u)), names(e.tiers, isUpgrade)];
      const item = e.item === undefined || UNITS.has(e.item) || isUpgrade(e.item) ? e.item : OTHER;
      return unlocks === e.unlocks && tiers === e.tiers && item === e.item ? e : { ...e, unlocks, tiers, ...(item !== undefined && { item }) };
    }
    default:
      return e;
  }
}
