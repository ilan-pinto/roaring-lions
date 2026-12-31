// B6-6: the synchronous content manifest is generated from the data, and `validate:data` fails on drift.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { mapManifest, missionManifest } from '@lions/data';
import { maps, missions } from '@lions/data/content';
import { MANIFEST_PATH, OBJECTIVES_PATH, authoredTiles, contentManifestFailures, mapSummary, missionSummary, renderContentManifest, renderObjectiveIds } from '../content_manifest.mjs';

const ROOT = join(__dirname, '../..');
const onDisk = readFileSync(join(ROOT, MANIFEST_PATH), 'utf8');

describe('the content manifest drift check', () => {
  it('is clean on the checked-in manifest: the file is what the data generates', () => {
    expect(contentManifestFailures(ROOT)).toEqual([]);
    expect(renderContentManifest(ROOT)).toBe(onDisk);
  });

  it('goes red on a hand-edit of the manifest, naming the line and the fix', () => {
    const edited = onDisk.replace('"name":"Khan Rafid"', '"name":"Khan Rafid!"');
    expect(edited).not.toBe(onDisk);
    const f = contentManifestFailures(ROOT, edited);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatch(/stale against the data \(first difference at line \d+\); run `pnpm content:manifest -- --write`/);
  });

  it('goes red on a hand-edit of the Worker\'s objective ids, and on a mission left out of them (GH-3004)', () => {
    const ids = readFileSync(join(ROOT, OBJECTIVES_PATH), 'utf8');
    expect(renderObjectiveIds(ROOT)).toBe(ids);
    for (const edited of [ids.replace('"survive_relief"', '"survive"'), ids.replace(/^ {2}beit_sahwan_breach: [^\n]*\n/m, '')]) {
      expect(edited).not.toBe(ids);
      const f = contentManifestFailures(ROOT, onDisk, edited);
      expect(f).toHaveLength(1);
      expect(f[0]).toMatch(/campaign-objectives\.ts.*first difference at line \d+/);
    }
  });

  it('goes red on a missing loader line and on an added mission field', () => {
    expect(contentManifestFailures(ROOT, onDisk.replace(/^ {2}tutorial_ground: \(\) => import\([^\n]*\n/m, ''))).toHaveLength(1);
    expect(contentManifestFailures(ROOT, onDisk.replace('"tagged":[]', '"tagged":[],"x":1'))).toHaveLength(1);
  });
});

describe('the manifest against the eager registry (literal field names, not the generator)', () => {
  it('names every map and mission, in the registry order (the Free Play picker and the versus list read it)', () => {
    expect(Object.keys(mapManifest)).toEqual(Object.keys(maps));
    expect(Object.keys(missionManifest)).toEqual(Object.keys(missions));
    expect(Object.keys(mapManifest).length).toBeGreaterThanOrEqual(40);
    expect(Object.keys(missionManifest).length).toBeGreaterThanOrEqual(30);
  });

  it("carries each map's name, and each mission's name, map, objectives' type and primary, and ledger contract", () => {
    for (const [id, m] of Object.entries(maps) as [string, { name: string; land?: { plants?: string } }][]) {
      const s = (mapManifest as Record<string, { name: string; authored?: unknown }>)[id];
      expect(s?.name, id).toBe(m.name);
      // A map that draws its plants in clumps (GH-3187) also carries the tiles the fight is written at, and no other map does.
      expect(Object.keys(s ?? {}), id).toEqual(m.land?.plants === 'clumps' ? ['name', 'authored'] : ['name']);
    }
    for (const [id, raw] of Object.entries(missions)) {
      const m = raw as unknown as { name: string; map: { file: string }; objectives: { type: string; primary: boolean }[]; ledger: { requires: string[]; produces: string[] } };
      const s = (missionManifest as Record<string, unknown>)[id] as Record<string, unknown>;
      expect(s.name).toBe(m.name);
      expect(s.map).toEqual({ file: m.map.file });
      expect(s.objectives).toEqual(m.objectives.map((o) => ({ type: o.type, primary: o.primary })));
      expect(s.ledger).toEqual({ requires: m.ledger.requires, produces: m.ledger.produces });
    }
  });

  it('carries every tagged placement as { unit, tag }, found wherever it sits (garrison, waves, trigger spawns, passengers)', () => {
    // An independent oracle: a JSON text scan for `"tag":` beside `"unit":`, not the generator's walk.
    for (const [id, raw] of Object.entries(missions)) {
      // A device's `tag` (GH-7 S6, `devices[]`) is not a placement: no `unit` stands beside it, and the after-action's
      // "Carries into" (`carryReaderOf`) reads unit placements alone, so the scan leaves the `devices` block out.
      const placements: Record<string, unknown> = { ...(raw as Record<string, unknown>) };
      delete placements.devices;
      const text = JSON.stringify(placements);
      const tags = new Set([...text.matchAll(/"tag":"([^"]+)"/g)].map((x) => x[1]));
      const s = (missionManifest as Record<string, { tagged: readonly { unit: string; tag: string }[] }>)[id];
      expect(new Set(s.tagged.map((p) => p.tag)), id).toEqual(tags);
    }
    // The walk is not vacuous: the Beit Sahwan recon tags are read by later missions (carryReaderOf, GH-912 G-T).
    const tagged = Object.values(missionManifest).filter((s) => s.tagged.length > 0).length;
    expect(tagged).toBeGreaterThanOrEqual(5);
    // ... and a device's tag never enters it: Beit Sahwan IV's belt carries two recon tags that no unit of IV carries.
    const bs4 = (missionManifest as Record<string, { tagged: readonly { tag: string }[] }>).beit_sahwan_4_subterranean;
    expect(bs4.tagged.map((p) => p.tag)).not.toContain('bs_technical_patrol');
    expect(missionSummary({ a: [{ b: { unit: 'x', tag: 't' } }, { unit: 'y' }, { unit: 'x', tag: 't' }] }).tagged).toEqual([{ unit: 'x', tag: 't' }]);
  });
});

// GH-3187: a map that draws its plants in clumps carries the tiles the fight is written at, so the app can keep trees off
// them without loading every mission. Literal files in, literal tiles out.
describe('a clumped map\'s written tiles (GH-3187)', () => {
  const mission = {
    map: { file: 'm', player_start: [24, 44] },
    starting_force: [{ unit: 'a', at: [24.5, 42.9] }, { unit: 'b', at: 'start_line' }],
    enemy: { garrison: [{ unit: 'c', at: [11.5, 22.5] }], waves: [{ to: 'hollow', units: [{ unit: 'd', from: 'town_edge' }] }] },
    triggers: [{ do: { units: [{ unit: 'e', at: [3, 4] }] } }],
  };
  const versus = {
    map: 'm',
    ends: { friendly: { camp: { at: [20, 46], size: [2, 2] } }, hostile: { camp: { at: [25, 14], size: [1, 1] } } },
    tunnels: { friendly: [{ points: [[22, 44], [14, 38]] }] },
    flags: { friendly: { at: [5, 6], size: [2, 3] } },
  };

  it('finds every position written as numbers, floored to its tile, each once, by row then column', () => {
    expect(authoredTiles([mission])).toEqual({
      starts: [[24, 44]],
      points: [[3, 4], [11, 22], [24, 42], [24, 44]],
    });
    expect(authoredTiles([versus])).toEqual({
      starts: [[25, 14], [20, 46]],
      // The flag ground is every tile of its 2 by 3; a camp of 2 by 2 is its four tiles.
      points: [[5, 6], [6, 6], [5, 7], [6, 7], [5, 8], [6, 8], [25, 14], [14, 38], [22, 44], [20, 46], [21, 46], [20, 47], [21, 47]],
    });
    // Two files that write the same tile list it once.
    expect(authoredTiles([mission, mission]).points).toHaveLength(4);
    // A position named by a marker is not a number and is not listed: the map's own markers are kept clear already.
    expect(authoredTiles([{ at: 'start_line', to: 'hollow', from: 'town_edge' }])).toEqual({ starts: [], points: [] });
  });

  it('is on a map\'s summary only when the map draws its plants in clumps', () => {
    expect(mapSummary({ name: 'M' }, [mission])).toEqual({ name: 'M' });
    expect(mapSummary({ name: 'M', land: { cliffs: 'blocks' } }, [mission])).toEqual({ name: 'M' });
    expect(mapSummary({ name: 'M', land: { plants: 'clumps' } }, [mission])).toEqual({ name: 'M', authored: authoredTiles([mission]) });
    expect(mapSummary({ name: 'M', land: { plants: 'clumps' } })).toEqual({ name: 'M', authored: { starts: [], points: [] } });
  });

  it('the checked-in manifest lists them for the twenty-five maps whose files carry the block, and Tel Marum\'s are its camps and its 136 tiles', () => {
    const onDisk = readFileSync(join(ROOT, MANIFEST_PATH), 'utf8');
    const lines = onDisk.split('\n').filter((l) => l.includes('"authored"'));
    expect(lines.map((l) => l.trim().split(':')[0])).toEqual(['beit_sahwan_outskirts', 'beit_sahwan_2', 'beit_sahwan_3', 'beit_sahwan_4', 'khan_rafid', 'khan_rafid_2', 'khan_rafid_3', 'khan_rafid_4', 'deir_amun', 'deir_amun_2', 'deir_amun_3', 'marj_perimeter', 'milh_flats', 'milh_flats_l', 'mina_sahil', 'mina_sahil_2', 'mina_sahil_3', 'mina_sahil_4', 'tel_marum', 'tel_marum_1', 'tel_marum_2', 'tel_marum_3', 'tutorial_ground', 'wadi_tarfan', 'wadi_tarfan_l']);
    // LITERALS again, read off the checked-in line itself and not through the generator.
    expect(lines[18]).toContain('"authored":{"starts":[[25,14],[20,46]],"points":[');
    // GH-3325: a Beit Sahwan map's force forms up at its mission's own start (4, 23), and the Rubble Quarter's at (26, 34).
    expect(lines[0]).toContain('"authored":{"starts":[[4,23]],"points":[');
    expect(lines[3]).toContain('"authored":{"starts":[[26,34]],"points":[');
    const map = { ...JSON.parse(readFileSync(join(ROOT, 'data/maps/tel_marum.json'), 'utf8')), land: { plants: 'clumps' } };
    const users = [JSON.parse(readFileSync(join(ROOT, 'data/versus/tel_marum.json'), 'utf8')), JSON.parse(readFileSync(join(ROOT, 'data/versus/modes/tel_marum.json'), 'utf8'))];
    const authored = mapSummary(map, users).authored as { starts: number[][]; points: number[][] };
    // LITERALS from data/versus/tel_marum.json: the hostile camp at (25, 14), the friendly one at (20, 46).
    expect(authored.starts).toEqual([[25, 14], [20, 46]]);
    // 12 tunnel points, two camps of four tiles, and the modes file's two 5 by 5 flag grounds, its 7 by 5 and its 8 by 6:
    // 12 + 8 + 25 + 25 + 35 + 48 = 153 tiles, of which 17 are written twice (the grounds overlap), so 136.
    expect(authored.points).toHaveLength(136);
  });
});

// GH-3187: the same generator over a COPY of the data, in which a map that carries the block loses it. It is the only place
// the walk from a map to the missions and versus files that use it is run for real, both ways: the line with the block is
// the checked-in one, and the line without it is made here.
describe('the manifest of a copy of the data in which a map stops drawing its plants in clumps (GH-3187)', () => {
  const copy = mkdtempSync(join(tmpdir(), 'rl-manifest-'));
  afterAll(() => rmSync(copy, { recursive: true, force: true }));
  mkdirSync(join(copy, 'packages/data/src'), { recursive: true });
  cpSync(join(ROOT, 'packages/data/src/content.ts'), join(copy, 'packages/data/src/content.ts'));
  for (const d of ['data/maps', 'data/missions', 'data/versus']) cpSync(join(ROOT, d), join(copy, d), { recursive: true });
  const lineOf = (text: string, id: string): string => text.split('\n').find((l) => l.startsWith(`  ${id}: {"name"`)) ?? '';

  it('is today\'s manifest to the byte before the copy is changed', () => {
    expect(renderContentManifest(copy)).toBe(onDisk);
  });

  it('lists a mission map\'s start and written positions on that map\'s line, and moves no other line', () => {
    const file = join(copy, 'data/maps/tel_marum_1.json');
    const was = readFileSync(file, 'utf8');
    const lineJson = (text: string): unknown => JSON.parse(lineOf(text, 'tel_marum_1').replace(/^ {2}tel_marum_1: /, '').replace(/,$/, ''));
    // The map's file carries the block, so its line is the first thing to read: `renderContentManifest(copy)` is `onDisk`.
    expect(JSON.parse(was).land.plants).toBe('clumps');
    // LITERALS from data/missions/tel_marum_1_recon.json: the start (24, 44); six of the force, one group of civilians and
    // six garrisons, floored: 13 positions, on 13 tiles.
    expect(lineJson(renderContentManifest(copy))).toEqual({
      name: JSON.parse(was).name,
      authored: {
        starts: [[24, 44]],
        points: [[25, 6], [24, 13], [27, 16], [33, 16], [15, 19], [11, 22], [21, 24], [24, 42], [22, 43], [23, 43], [24, 44], [27, 44], [22, 45]],
      },
    });
    // With the block taken out the line is the name alone, and no other line moves.
    const bare = JSON.parse(was) as { land?: unknown; name: string };
    delete bare.land;
    writeFileSync(file, JSON.stringify(bare));
    const text = renderContentManifest(copy);
    writeFileSync(file, was);
    expect(lineJson(text)).toEqual({ name: bare.name });
    const moved = text.split('\n').filter((l, i) => l !== onDisk.split('\n')[i]);
    expect(moved).toHaveLength(1);
    // The stale file is refused, naming the fix.
    writeFileSync(file, JSON.stringify(bare));
    // The copy holds no objectives file; the missions are untouched, so the real one is current for it.
    const stale = contentManifestFailures(copy, onDisk, readFileSync(join(ROOT, OBJECTIVES_PATH), 'utf8'));
    writeFileSync(file, was);
    expect(stale).toHaveLength(1);
    expect(stale[0]).toMatch(/stale against the data/);
  });

  it('lists a versus map\'s camps as its starts, from the versus file that names the map by id', () => {
    const file = join(copy, 'data/maps/tel_marum.json');
    const was = readFileSync(file, 'utf8');
    writeFileSync(file, JSON.stringify({ ...JSON.parse(was), land: { plants: 'clumps' } }));
    const text = renderContentManifest(copy);
    writeFileSync(file, was);
    const summary = JSON.parse(lineOf(text, 'tel_marum').replace(/^ {2}tel_marum: /, '').replace(/,$/, '')) as { authored: { starts: number[][]; points: number[][] } };
    expect(summary.authored.starts).toEqual([[25, 14], [20, 46]]);
    expect(summary.authored.points).toHaveLength(136);
    // Tel Marum's three mission maps are other files: none of their lines moves.
    for (const id of ['tel_marum_1', 'tel_marum_2', 'tel_marum_3']) expect(lineOf(text, id)).toBe(lineOf(onDisk, id));
  });
});
