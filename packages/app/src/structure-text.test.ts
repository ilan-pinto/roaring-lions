/**
 * GH-1406: structure type names resolve through a locale overlay. Each assertion below was watched to fail against a one-line mutation of
 * `structure-text.ts`, of `map-sim.ts`'s registration or of `main.ts`'s sites (named in the commit message).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseMap, structures, type ParsedMap } from '@lions/data';
import { maps } from '@lions/data/content';
import { Sim } from '@lions/sim';
import { standMapStructures } from './map-sim';
import { loadStructureOverlay, localizedStructure, localizedStructureNames, setStructureOverlay } from './structure-text';

const ids = Object.keys(structures);
const source = (id: string) => (structures as Record<string, { id: string; name: string }>)[id];
/** A map with no buildings: `standMapStructures` registers the whole catalogue regardless, and stands one structure per run the map declares. */
const emptyMap = { structures: [] } as unknown as ParsedMap;

afterEach(() => {
  setStructureOverlay(null);
  vi.restoreAllMocks();
});

describe('structure-text', () => {
  it('shows the English catalogue name with no overlay', () => {
    expect(localizedStructure(source(ids[0]))).toBe(source(ids[0]));
    for (const id of ids) expect(localizedStructureNames()[id]?.name).toBe(source(id).name);
  });

  it('shows the overlay name for the structure it names, and English for every other', () => {
    const [named, other] = ids;
    setStructureOverlay({ [named]: { name: 'Nom traduit' } });
    expect(localizedStructure(source(named)).name).toBe('Nom traduit');
    expect(localizedStructure(source(other))).toBe(source(other));
    expect(localizedStructureNames()[named]).toEqual({ name: 'Nom traduit' });
    expect(localizedStructureNames()[other]?.name).toBe(source(other).name);
  });

  it('asks at CALL time: an overlay installed after import, and then cleared, changes what the next read says', () => {
    const id = ids[0];
    const before = localizedStructureNames()[id]?.name;
    setStructureOverlay({ [id]: { name: 'Plus tard' } });
    expect(localizedStructureNames()[id]?.name).toBe('Plus tard');
    setStructureOverlay(null);
    expect(localizedStructureNames()[id]?.name).toBe(before);
  });

  it('never writes into the shared `structures` table', () => {
    const before = JSON.stringify(structures);
    setStructureOverlay({ [ids[0]]: { name: 'Changed' } });
    localizedStructure(source(ids[0]));
    localizedStructureNames();
    expect(JSON.stringify(structures)).toBe(before);
  });

  it('names every type of the catalogue, so a reader that looks one up by id never finds a hole', () => {
    expect(Object.keys(localizedStructureNames()).sort()).toEqual([...ids].sort());
  });
});

describe('the sim registers the localized name, and nothing it hashes changes', () => {
  const build = (): Sim => {
    const sim = new Sim({ seed: 5, width: 8, height: 8, capacity: 4 });
    standMapStructures(sim, emptyMap);
    return sim;
  };

  it('registers the overlay name on the structure type the HUD and the event feed read', () => {
    const id = ids[0];
    setStructureOverlay({ [id]: { name: 'Registered' } });
    expect(build().structureTypes.find((t) => t.id === id)?.name).toBe('Registered');
  });

  it('registers English with no overlay', () => {
    const sim = build();
    for (const id of ids) expect(sim.structureTypes.find((t) => t.id === id)?.name).toBe(source(id).name);
  });

  it('keeps every id, in the same order, and the same world hash, in any language', () => {
    const english = build();
    setStructureOverlay(Object.fromEntries(ids.map((id) => [id, { name: `${source(id).name} (tr)` }])));
    const translated = build();
    expect(translated.structureTypes.map((t) => t.id)).toEqual(english.structureTypes.map((t) => t.id));
    expect(translated.hash()).toBe(english.hash());
  });
});

describe('loadStructureOverlay', () => {
  it('never fetches for en, and asks for `<base>locales/<lang>/structures.json` otherwise', async () => {
    const fetched: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      fetched.push(url);
      return { ok: true, status: 200, json: async () => ({ clinic: { name: 'Dispensaire' } }) } as unknown as Response;
    });
    expect(await loadStructureOverlay('en', '/')).toBeNull();
    expect(fetched).toEqual([]);
    expect(await loadStructureOverlay('fr', '/game/')).toEqual({ clinic: { name: 'Dispensaire' } });
    expect(fetched).toEqual(['/game/locales/fr/structures.json']);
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
  const mapSim = sources.find(([f]) => f === 'map-sim.ts')?.[1] ?? '';

  it('main.ts installs the overlay beside the place overlay, from the locale chosen at boot', () => {
    expect(main).toMatch(/setPlaceOverlay\(await loadPlaceOverlay\(lang, BASE\)\);\s*(?:\/\/[^\n]*\n\s*)*setStructureOverlay\(await loadStructureOverlay\(lang, BASE\)\);/);
  });

  it('main.ts gives the conduct invoice the localized catalogue, and no longer reads the raw one', () => {
    expect(main).toContain('placeNamesFor(map, localizedStructureNames())');
    expect(main).not.toMatch(/\bstructureCatalogue\b/);
  });

  it('map-sim.ts registers every structure type through localizedStructure', () => {
    expect(mapSim).toContain('const spec = localizedStructure(source);');
  });

  it('only map-sim.ts registers structure types with the sim, so one site covers the feed, the readout and the invoice', () => {
    const registering = sources.filter(([, code]) => /\.addStructureType\(/.test(code)).map(([f]) => f);
    expect(registering).toEqual(['map-sim.ts']);
  });
});

describe('a map built through the real parser still registers', () => {
  it('registers the catalogue and stands the map’s buildings', () => {
    const map = parseMap(Object.values(maps)[0] as Parameters<typeof parseMap>[0]);
    const sim = new Sim({ seed: 1, width: map.width, height: map.height, capacity: 8 });
    const idx = standMapStructures(sim, map);
    expect([...idx.keys()].sort()).toEqual([...ids].sort());
  });
});
