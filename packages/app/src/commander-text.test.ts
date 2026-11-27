// @vitest-environment jsdom
/**
 * GH-1406: the commander file's rank titles, promotion lines and villain lines resolve through a locale overlay. Each assertion below was watched to
 * fail against a one-line mutation of `commander-text.ts` or of `main.ts`'s two parse sites (named in the commit message).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import worldJson from '../../../data/campaign/world.json';
import commanderJson from '../../../data/campaign/commander.json';
import { commanderForMission, parseCommander, parseWorld, promotionAfter } from './campaign';
import { regionCard } from './ui/worldmap';
import { loadCommanderOverlay, localizedCommander, setCommanderOverlay } from './commander-text';

const world = parseWorld(worldJson);
const commander = parseCommander(commanderJson);
/** The mission Captain holds through, and the one whose win promotes into Major. */
const CAPTAIN_MISSION = 'beit_sahwan_1_recon';
const LAST_CAPTAIN_MISSION = 'bir_tarsha_5_subterranean';

afterEach(() => {
  setCommanderOverlay(null);
  vi.restoreAllMocks();
});

describe('commander-text', () => {
  it('shows English with no overlay, by reference', () => {
    expect(localizedCommander(commander)).toBe(commander);
  });

  it('shows the overlay text for the rank and the villain it names, and English for every other', () => {
    setCommanderOverlay({ ranks: { '2': { rank: 'Capitaine' } }, villains: { sur: { killed: 'Tombé.' } } });
    const out = localizedCommander(commander);
    expect(out.ranks[0].rank).toBe('Capitaine');
    expect(out.ranks[1]).toBe(commander.ranks[1]);
    expect(out.villains?.sur.lines?.killed).toBe('Tombé.');
    expect(out.villains?.sur.lines?.captured).toBe(commander.villains?.sur.lines?.captured);
    expect(out.villains?.marj).toBe(commander.villains?.marj);
  });

  it('asks at CALL time: an overlay installed after import, and then cleared, changes what the next read says', () => {
    setCommanderOverlay({ ranks: { '2': { rank: 'Plus tard' } } });
    expect(localizedCommander(commander).ranks[0].rank).toBe('Plus tard');
    setCommanderOverlay(null);
    expect(localizedCommander(commander).ranks[0].rank).toBe(commander.ranks[0].rank);
  });

  it('never writes into the shared data, and never touches a person', () => {
    const before = JSON.stringify(commander);
    setCommanderOverlay({ ranks: { '2': { rank: 'X' } }, villains: { marj: { at_large: 'X' } } });
    const out = localizedCommander(commander);
    expect(JSON.stringify(commander)).toBe(before);
    expect(out.people).toBe(commander.people);
  });
});

describe('the readers a player sees', () => {
  const overlay = {
    ranks: { '2': { rank: 'Capitaine' }, '3': { rank: 'Commandant', promotion_line: 'Troisième étoile.' } },
    villains: { marj: { at_large: 'Le creuseur.' } },
  };

  it('the HUD and loading screen\'s rank (commanderForMission)', () => {
    expect(commanderForMission(commander, world, CAPTAIN_MISSION).rank).toBe('Captain');
    setCommanderOverlay(overlay);
    const out = commanderForMission(localizedCommander(commander), world, CAPTAIN_MISSION);
    expect(out.rank).toBe('Capitaine');
    expect(out.name).toBe('Shai Hammai'); // a person's name is a proper noun
  });

  it('the debrief\'s promotion row (promotionAfter): the rank, the stars and the spoken line, with the speaker kept', () => {
    const english = promotionAfter(commander, world, LAST_CAPTAIN_MISSION);
    setCommanderOverlay(overlay);
    const out = promotionAfter(localizedCommander(commander), world, LAST_CAPTAIN_MISSION);
    expect(out).toEqual({ rank: 'Commandant', stars: english?.stars, line: { speaker: english?.line?.speaker, text: 'Troisième étoile.' } });
  });

  it('the region card\'s villain line', () => {
    const line = (c: typeof commander): string | null =>
      regionCard(world.regions[0], { ledger: {}, commander: c, missionOf: () => ({ objectives: [] }) }).querySelector('.rl-world__villain-line')?.textContent ?? null;
    expect(line(commander)).toBe(commander.villains?.marj.lines?.at_large);
    setCommanderOverlay(overlay);
    expect(line(localizedCommander(commander))).toBe('Le creuseur.');
    expect(line(commander)).toBe(commander.villains?.marj.lines?.at_large); // a commander that never passed through the overlay stays English
  });
});

describe('loadCommanderOverlay', () => {
  it('never fetches for en, and asks for `<base>locales/<lang>/commander.json` otherwise', async () => {
    const fetched: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      fetched.push(url);
      return { ok: true, status: 200, json: async () => ({ ranks: { '2': { rank: 'Capitaine' } } }) } as unknown as Response;
    });
    expect(await loadCommanderOverlay('en', '/')).toBeNull();
    expect(fetched).toEqual([]);
    expect(await loadCommanderOverlay('fr', '/game/')).toEqual({ ranks: { '2': { rank: 'Capitaine' } } });
    expect(fetched).toEqual(['/game/locales/fr/commander.json']);
    vi.unstubAllGlobals();
  });
});

/** Non-test source files under packages/app/src, as [path relative to it, code with comment lines blanked]. */
function appSources(): [string, string][] {
  const root = __dirname;
  const out: [string, string][] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.ts$/.test(name) && !/\.test\.ts$|\.test-helper\.ts$/.test(name)) {
        const code = readFileSync(p, 'utf8')
          .split('\n')
          .map((l) => (/^\s*(\/\/|\/\*|\*)/.test(l) ? '' : l))
          .join('\n');
        out.push([relative(root, p), code]);
      }
    }
  };
  walk(root);
  return out;
}

describe('the wiring (source guards; main.ts cannot be mounted in a unit test)', () => {
  const sources = appSources();
  const main = sources.find(([f]) => f === 'main.ts')?.[1] ?? '';
  it('main.ts installs the overlay beside the region overlay, from the locale chosen at boot', () => {
    expect(main).toMatch(/setRegionTextOverlay\(await loadRegionTextOverlay\(lang, BASE\)\);\s*(?:\/\/[^\n]*\n\s*)*setCommanderOverlay\(await loadCommanderOverlay\(lang, BASE\)\);/);
  });
  it('both places main.ts parses the commander file (the board, and a mission) pass it through the overlay, and nothing parses it bare', () => {
    expect(main.match(/localizedCommander\(parseCommander\(commander\)\)/g)).toHaveLength(2);
    expect(main.match(/\bparseCommander\(/g)).toHaveLength(2);
  });
  it('no other source file parses the commander file', () => {
    const parsers = sources.filter(([f, code]) => f !== 'main.ts' && f !== 'campaign.ts' && /\bparseCommander\(/.test(code)).map(([f]) => f);
    expect(parsers).toEqual([]);
  });
});
