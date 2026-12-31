/**
 * GH-322, widened by GH-871: every shipped map composes exactly the terrain
 * it composed before the change under test, highland included.
 *
 * The pin began (GH-322) as "every map OUTSIDE the Sur highland draws what it
 * drew before the highland biome existed". The wetland theme (GH-871) adds
 * another theme to the same composer, so it now pins ALL shipped maps: a
 * wetland change that leaked onto a highland, arid or green map would fail
 * here, and so would a change to the highland map itself.
 *
 * Wetland maps are excluded (T7): the theme is meant to move through P3-P5, and the fixture is not edited.
 *
 * The pin is on the OUTPUT, not on the code. Every terrain tone is `quantise`d
 * to the nearest palette entry (`terrain/tones.ts`), so a new palette entry
 * nearer to some composite than the entry it used to snap to would recolour a
 * tile on a map nobody touched, silently. So the full `composeTerrain` result
 * (ground, scatter, residual, building boxes, decor and prop placements) for
 * every shipped map is hashed against a recorded fixture. The ARID pins were
 * REGENERATED for VR-05 (tussock `low` and foliage moved to `scrub.1`: a
 * deliberate change to how arid maps draw). Green maps keep `origin/main`'s
 * pins, by the lead's ruling that green keeps its foliage. The highland pins
 * were first recorded for GH-871 from the tree at b5e8f0be.
 * `tel_marum` and `tel_marum_1` were recorded again for GH-3187 (28 Dec 2026): their `land` block draws cut cliffs,
 * plants in clumps and the old olive, a deliberate change to how those two maps draw. No other entry moved.
 * `tel_marum` was recorded again for GH-3293 (30 Dec 2026): Sarim's second missile line stands elsewhere, so the tiles
 * its trees keep clear of moved (`FORMED_UP` in tree-clear.ts). No other entry moved.
 * `tel_marum_2` was recorded again for GH-3187's humps (28 Dec 2026): its 95 ridge tiles one tile wide are drawn as a
 * hump of the ground, not as cut rock (`terrain/crown.ts` `ridgeHumps`). No other entry moved.
 * The thirteen maps with cut cliffs were recorded again for GH-3187 (30 Dec 2026). On all of them a thin ledge that lies
 * against no top is no longer drawn at the top's height (`terrain/cliff.ts` `cliffSliver`). The four Tel Marum maps' rock
 * has strong round ends as well (`land.outline`), and the walls of `tel_marum_1` and `tel_marum_3` sweep in curves. No
 * other entry moved.
 * The coastal plain's maps were recorded again for GH-3390 (31 Dec 2026): the four Khan Rafid maps, Marj Perimeter, the three Deir Amun maps and the training ground
 * carry the coast ground with clumped plants, and Deir Amun a worn bank with a rounded outline. No other entry moved.
 * The three Deir Amun maps were recorded again for GH-3390 (1 Jan 2027): the edge of a worn bank's sandy floor is drawn as sand
 * (`terrain/cliff.ts` `sill`). 48, 54 and 154 triangles changed their colour, none its place. No other entry moved.
 *
 * The tones come through `rendererOptionsFor`, the app's one route from a map
 * to its `TerrainTones`, so a per-map grove override that leaked onto a map
 * without one would fail here too.
 *
 * Regenerate (only for a DELIBERATE change to how a shipped map draws, and say
 * so in the commit): `UPDATE_TERRAIN_DEFAULTS=1 pnpm vitest run
 * packages/app/src/terrain-defaults.test.ts`.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { parseMap, applyTerrain, structures as structureCatalogue, paletteColor, type MapId } from '@lions/data';
import { maps } from '@lions/data/content';
import { composeTerrain } from '@lions/render/three';
import { rendererOptionsFor } from './renderer-options';

const FIXTURE = join(__dirname, 'terrain-defaults.fixture.json');
const UPDATE = process.env.UPDATE_TERRAIN_DEFAULTS === '1';
const HIGH = { colorVision: 'default', quality: 'high' } as const;

/** The placements are doubles in the sim-free composer but the renderer takes them as Float32 instances, so the
 *  digest quantises to what is drawn. Printing all 17 digits pinned the last bit of `Math.cos`/`Math.sin`, which
 *  differs by 1 ulp between the machine that records the fixture (macOS, Node 25) and CI (Linux, Node 22):
 *  wadi_tarfan_l's cluster member 6545 read x=3.1476028949550487 here and ...483 there (GH-920 B3). */
const float32 = (_key: string, v: unknown): unknown => (typeof v === 'number' ? Math.fround(v) : v);

function digest(id: MapId): string {
  const parsed = parseMap(maps[id]);
  const sim = new Sim({ seed: 20260727, width: parsed.width, height: parsed.height, capacity: 256 });
  applyTerrain(parsed, sim);
  const typeIdx = new Map<string, number>();
  for (const [sid, spec] of Object.entries(structureCatalogue)) {
    typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
  }
  for (const b of parsed.structures) {
    const t = typeIdx.get(b.type);
    if (t === undefined) throw new Error(`map ${id}: unknown structure type ${b.type}`);
    sim.addStructure(t, b.tiles);
  }
  const tones = rendererOptionsFor(parsed, HIGH, '/').terrainTones;
  const c = composeTerrain(sim, parsed.decor, parsed.elevation, () => false, tones, paletteColor, paletteColor('shadow.1'));
  const h = createHash('sha256');
  for (const mesh of [c.ground, c.scatter, c.residual, ...c.buildings.map((b) => b.mesh)]) {
    h.update(Buffer.from(mesh.positions.buffer, mesh.positions.byteOffset, mesh.positions.byteLength));
    h.update(Buffer.from(mesh.colors.buffer, mesh.colors.byteOffset, mesh.colors.byteLength));
    h.update(Buffer.from(mesh.indices.buffer, mesh.indices.byteOffset, mesh.indices.byteLength));
  }
  h.update(JSON.stringify(c.decorPlacements, float32));
  h.update(JSON.stringify(c.propPlacements, float32));
  return h.digest('hex');
}

/** Every shipped map whose theme is not `wetland` (GH-871 P2 T7). A wetland map is MEANT to move through
 *  P3-P5 (art, rain, final layouts), so it cannot hold a byte pin; its checks are the marsh and greybox
 *  tests. The 49 recorded keys are exactly the maps the wetland work must never move. */
const wetland = (Object.keys(maps) as MapId[]).filter((id) => parseMap(maps[id]).terrain === 'wetland').sort();
const shipped = (Object.keys(maps) as MapId[]).filter((id) => parseMap(maps[id]).terrain !== 'wetland').sort();

describe('every shipped map composes byte-for-byte to its recorded terrain (GH-322, GH-871)', () => {
  if (UPDATE) {
    it('regenerates the fixture', () => {
      const out: Record<string, string> = {};
      for (const id of shipped) out[id] = digest(id);
      writeFileSync(FIXTURE, `${JSON.stringify(out, null, 2)}\n`);
    }, 120_000);
    return;
  }
  const recorded = JSON.parse(readFileSync(FIXTURE, 'utf8')) as Record<string, string>;

  it('covers every shipped map that is not wetland, and only those', () => {
    expect(Object.keys(recorded).sort()).toEqual(shipped);
    // Not vacuous: the filter excludes the wetland greybox and keeps the 56 recorded keys (GH-2003: The Long Crest, recorded from this tree; was 55; was 48 before Khan Rafid IV's map, Jurf Nadi's two and the four Mina Sahil maps; 43 before the five Bir Tarsha maps; 38 before the five Qasr Liwan maps; 37: Milh Flats (large), GH-920 B3; 36 before Wadi Tarfan (large)).
    expect(wetland).toContain('ein_qasab');
    expect(shipped).not.toContain('ein_qasab');
    expect(shipped).toHaveLength(56); // GH-2003: The Long Crest (its digest is new, recorded from the tree that opened it: it pins what a later change moves). Was 55; was 48 before Khan Rafid IV's map, the two Jurf Nadi maps and the four Mina Sahil maps
  });

  for (const id of shipped) {
    it(`${id} composes to the recorded terrain`, () => {
      expect(digest(id)).toBe(recorded[id]);
    }, 30_000);
  }
});
