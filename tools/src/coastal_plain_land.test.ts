/**
 * GH-3390: the coastal plain's maps that carry the coast's land block, checked with no browser. Mina Sahil I to IV first
 * (the lead approved them, 30 December 2026), then the rest of the group, each town with its own mix.
 *
 * The promise measured here: a land block changes no tile, cover or height. It is read by the app and the renderer alone,
 * so the sim built from the map is the same to the hash, at once and after two seconds.
 *
 * Oracles are literals: the map list and the block are written here.
 */
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { parseMap, applyTerrain, structures as structureCatalogue, type MapId, type MapJson } from '@lions/data';
import { maps } from '@lions/data/content';
import { landFailures } from '../validate_land.mjs';

type Block = NonNullable<MapJson['land']>;
const FLAT: Block = { plants: 'clumps', ground: 'coast' };
const GROUP: Readonly<Record<string, Block>> = {
  mina_sahil: FLAT,
  mina_sahil_2: FLAT,
  mina_sahil_3: FLAT,
  mina_sahil_4: FLAT,
  khan_rafid: { plants: 'clumps', ground: 'coast', soil: 0.25, dust: 0.7 },
  khan_rafid_2: { plants: 'clumps', ground: 'coast', soil: 0.25, dust: 0.7 },
  khan_rafid_3: { plants: 'clumps', ground: 'coast', soil: 0.2, dust: 0.6 },
  khan_rafid_4: { plants: 'clumps', ground: 'coast', soil: 0.25, dust: 0.7 },
  marj_perimeter: { plants: 'clumps', ground: 'coast', soil: 0.5, dust: 0.5 },
  deir_amun: { cliffs: 'worn', outline: 'strong', plants: 'clumps', ground: 'coast', soil: 0.3, dust: 0.7, rock_step: 2 },
  deir_amun_2: { cliffs: 'worn', outline: 'strong', plants: 'clumps', ground: 'coast', soil: 0.3, dust: 0.7, rock_step: 2 },
  deir_amun_3: { cliffs: 'worn', outline: 'strong', plants: 'clumps', ground: 'coast', soil: 0.3, dust: 0.7, rock_step: 2 },
  tutorial_ground: { plants: 'clumps', ground: 'coast', soil: 0.15, dust: 0.5 },
};

const fileOf = (id: string): MapJson => maps[id as MapId] as MapJson;
const bare = (id: string): MapJson => {
  const json = { ...fileOf(id) };
  delete json.land;
  return json;
};

function world(json: MapJson): Sim {
  const parsed = parseMap(json);
  const sim = new Sim({ seed: 3390, width: parsed.width, height: parsed.height, capacity: 64 });
  applyTerrain(parsed, sim);
  const typeIdx = new Map<string, number>();
  for (const [sid, spec] of Object.entries(structureCatalogue)) typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
  for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
  return sim;
}

describe.each(Object.entries(GROUP))('GH-3390: %s with its block', (id, block) => {
  it('carries the coast block in its file, on arid ground, and the block is legal there', () => {
    // Falsify: take the `land` block out of one file, or change its soil. A map that names no terrain is arid.
    expect(parseMap(fileOf(id)).terrain).toBe('arid');
    expect(fileOf(id).land).toEqual(block);
    expect(landFailures(fileOf(id), id)).toEqual([]);
  });

  it('is the same sim as without one: four grids and the hash, at once and after two seconds', () => {
    // Falsify: in `parseMap`, let a land block change one cover tile.
    const plain = world(bare(id));
    const drawn = world(fileOf(id));
    expect(parseMap(fileOf(id)).land).not.toBeNull();
    expect(parseMap(bare(id)).land).toBeNull();
    for (const grid of ['blocked', 'boulder', 'cover', 'elevation'] as const) expect(Array.from(drawn[grid]), grid).toEqual(Array.from(plain[grid]));
    expect(drawn.hash()).toBe(plain.hash());
    for (let k = 0; k < 40; k++) {
      plain.tick();
      drawn.tick();
    }
    expect(drawn.hash()).toBe(plain.hash());
  });
});
