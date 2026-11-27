// @vitest-environment jsdom
/**
 * GH-1406: a campaign region's faction and doctrine resolve through a locale overlay. Each assertion below was watched to fail against a one-line
 * mutation of `region-text.ts` or of `main.ts`'s sites (named in the commit message).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import worldJson from '../../../data/campaign/world.json';
import { parseWorld } from './campaign';
import { regionCard } from './ui/worldmap';
import { loadRegionTextOverlay, localizedRegionText, setRegionTextOverlay } from './region-text';

const world = parseWorld(worldJson);
const marj = world.regions[0];

afterEach(() => {
  setRegionTextOverlay(null);
  vi.restoreAllMocks();
});

describe('region-text', () => {
  it('shows English with no overlay, by reference', () => {
    expect(localizedRegionText(world)).toBe(world);
  });

  it('shows the overlay text for the region it names, and English for every other', () => {
    setRegionTextOverlay({ [marj.id]: { faction: 'Front Ashwar' } });
    const out = localizedRegionText(world);
    expect(out.regions[0].faction).toBe('Front Ashwar');
    expect(out.regions[0].doctrine).toBe(marj.doctrine);
    expect(out.regions[1]).toBe(world.regions[1]);
  });

  it('asks at CALL time: an overlay installed after import, and then cleared, changes what the next read says', () => {
    setRegionTextOverlay({ [marj.id]: { doctrine: 'plus tard' } });
    expect(localizedRegionText(world).regions[0].doctrine).toBe('plus tard');
    setRegionTextOverlay(null);
    expect(localizedRegionText(world).regions[0].doctrine).toBe(marj.doctrine);
  });

  it('never writes into the shared world', () => {
    const before = JSON.stringify(world);
    setRegionTextOverlay({ [marj.id]: { faction: 'X', doctrine: 'Y' } });
    localizedRegionText(world);
    expect(JSON.stringify(world)).toBe(before);
  });
});

describe('the region card a player reads', () => {
  const line = (w: typeof world): string | null => regionCard(w.regions[0], { ledger: {} }).querySelector('.rl-world__carddoctrine')?.textContent ?? null;

  it('says `<faction> · <doctrine>` in English with no overlay', () => {
    expect(line(localizedRegionText(world))).toBe(`${marj.faction} · ${marj.doctrine}`);
  });

  it('says the overlay\'s words once the world passes through it, and the region\'s name is still the place overlay\'s, not this one\'s', () => {
    setRegionTextOverlay({ [marj.id]: { faction: 'Front Ashwar', doctrine: 'tunnels, EEI' } });
    expect(line(localizedRegionText(world))).toBe('Front Ashwar · tunnels, EEI');
    expect(regionCard(localizedRegionText(world).regions[0], { ledger: {} }).querySelector('.rl-world__cardname')?.textContent).toBe(marj.name);
  });

  it('does not say them for a world that never passed through it (the guard that main.ts hands it over)', () => {
    setRegionTextOverlay({ [marj.id]: { faction: 'Front Ashwar' } });
    expect(line(world)).toBe(`${marj.faction} · ${marj.doctrine}`);
  });
});

describe('loadRegionTextOverlay', () => {
  it('never fetches for en, and asks for `<base>locales/<lang>/regions.json` otherwise', async () => {
    const fetched: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      fetched.push(url);
      return { ok: true, status: 200, json: async () => ({ marj: { faction: 'Front Ashwar' } }) } as unknown as Response;
    });
    expect(await loadRegionTextOverlay('en', '/')).toBeNull();
    expect(fetched).toEqual([]);
    expect(await loadRegionTextOverlay('fr', '/game/')).toEqual({ marj: { faction: 'Front Ashwar' } });
    expect(fetched).toEqual(['/game/locales/fr/regions.json']);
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
  const main = appSources().find(([f]) => f === 'main.ts')?.[1] ?? '';
  it('main.ts installs the overlay beside the challenge overlay, from the locale chosen at boot', () => {
    expect(main).toMatch(/setChallengeOverlay\(await loadChallengeOverlay\(lang, BASE\)\);\s*(?:\/\/[^\n]*\n\s*)*setRegionTextOverlay\(await loadRegionTextOverlay\(lang, BASE\)\);/);
  });
  it('the campaign board is given the world with the region text on it, once, where main.ts hands it over', () => {
    expect(main).toContain('const boardWorld = localizedRegionText(localizedWorld(parseWorld(world)));');
    expect(main.match(/localizedRegionText\(/g)).toHaveLength(1);
  });
});
