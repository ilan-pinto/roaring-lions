/**
 * GH-3187: what a map's `land` block adds to what is DRAWN, counted on the CPU: triangles of the ground mesh (and how many
 * of them are wall faces), triangles of the scatter, and the decor's instances and triangles by family.
 *
 *   LAND_CENSUS=tel_marum,tel_marum_2,tel_marum_3 node_modules/.bin/vitest run tools/src/perf/land-census.test.ts --disable-console-intercept
 *       [LAND_CENSUS_PRESET=high|medium|low]
 *
 * A TOOL IN A TEST FILE, skipped unless `LAND_CENSUS` is set, as `land-build-times.test.ts` is and for its reason. It
 * asserts nothing and prints. The ways: `today` (the file as it ships), each part of the block alone, the whole block,
 * and the whole block less one part. The tiles the fight is written at are read from the mission and versus files, as the
 * manifest lists them for a map whose file carries the block.
 *
 * THREE SUMS: `main pass` is every triangle of the three layers; `shadow pass` is the decor that casts a shadow (a small
 * object does not, `DecorPlacement.small`; the ground and the scatter cast none: `ChunkedMeshLayer` only receives); `AO
 * pre-pass`, on High alone, is the ground and that same decor (a small object is exempt, and the scatter is left out here:
 * it is a few thousand flat triangles).
 *
 * NOT COUNTED: what the frustum culls, and anything a pixel costs. A triangle count is a lead on the frame's cost, not
 * the cost.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'vitest';
import { Sim } from '@lions/sim';
import { parseMap, applyTerrain, structures as structureCatalogue, paletteColor, type MapId, type MapJson } from '@lions/data';
import { maps } from '@lions/data/content';
import { composeTerrainFrom } from '../../../packages/render/src/three/ThreeRenderer';
import { crownMask, liftCrowns } from '../../../packages/render/src/three/terrain';
import { buildLandField, LAND_EARTH_CUT_LO } from '../../../packages/render/src/three/terrain/land-field';
import { rendererOptionsFor } from '../../../packages/app/src/renderer-options';
import { withLandGround } from '../../../packages/app/src/land-ground';
import { DECOR_MESHES } from '../../../packages/app/src/mesh-catalogue';

const ASKED = process.env.LAND_CENSUS;
const MAPS = (ASKED === undefined || ASKED === '1' ? 'tel_marum,tel_marum_2,tel_marum_3' : ASKED).split(',');
const PRESET = (process.env.LAND_CENSUS_PRESET ?? 'high') as 'high' | 'medium' | 'low';
const BACKGROUND = paletteColor('shadow.1');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/** `LAND_CENSUS_WAY='{"plants":"clumps","ground":"calm"}'`: count today beside this one block and no other (GH-3248's mock). */
const ONE_WAY = process.env.LAND_CENSUS_WAY;
const WAYS: Record<string, Record<string, string> | null> = ONE_WAY !== undefined ? { today: null, asked: JSON.parse(ONE_WAY) as Record<string, string> } : {
  today: null,
  cliffs: { cliffs: 'blocks' },
  plants: { plants: 'clumps', trees: 'olive' },
  ground: { ground: 'calm' },
  all: { cliffs: 'blocks', plants: 'clumps', ground: 'calm', trees: 'olive' },
  'no cliffs': { plants: 'clumps', ground: 'calm', trees: 'olive' },
  'no plants': { cliffs: 'blocks', ground: 'calm' },
  'no ground': { cliffs: 'blocks', plants: 'clumps', trees: 'olive' },
};

/** The triangles of a GLB, read from its JSON chunk. */
const trianglesOf = new Map<string, number>();
function glbTriangles(file: string): number {
  const known = trianglesOf.get(file);
  if (known !== undefined) return known;
  const b = readFileSync(path.join(ROOT, 'assets/meshes', file));
  const n = b.readUInt32LE(12);
  const j = JSON.parse(b.subarray(20, 20 + n).toString('utf8')) as { meshes?: { primitives: { indices?: number; attributes: { POSITION: number } }[] }[]; accessors: { count: number }[] };
  let t = 0;
  for (const m of j.meshes ?? []) for (const p of m.primitives) t += Math.floor(((j.accessors[p.indices ?? p.attributes.POSITION] as { count: number }).count) / 3);
  trianglesOf.set(file, t);
  return t;
}

function census(id: string, land: Record<string, string> | null): string {
  // Today is the map with no block: one its file carries is left out, so the two columns never count the same thing.
  const file = { ...(maps[id as MapId] as MapJson) };
  delete file.land;
  const parsed = parseMap(land === null ? file : ({ ...file, land } as MapJson));
  const sim = new Sim({ seed: 20261227, width: parsed.width, height: parsed.height, capacity: 64 });
  applyTerrain(parsed, sim);
  const typeIdx = new Map<string, number>();
  for (const [sid, spec] of Object.entries(structureCatalogue)) typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
  for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
  const tones = withLandGround(rendererOptionsFor(parsed, { colorVision: 'default', quality: PRESET }, '/'), parsed, { preset: PRESET }).options.terrainTones;
  if (tones === undefined) throw new Error('no tones');
  const crown = crownMask(parsed.decor, sim.blocked, parsed.elevation, parsed.width, parsed.height);
  const elevation = liftCrowns(parsed.elevation, crown);
  const built = composeTerrainFrom(null, sim, parsed.decor, elevation, () => true, tones, paletteColor, BACKGROUND, crown, false).composed;
  const g = built.ground;
  const wall = (g as unknown as { wallAlbedo?: ArrayLike<number> }).wallAlbedo;
  let faces = 0;
  if (wall !== undefined) for (let i = 0; i < g.indices.length; i += 3) if ((wall[g.indices[i] as number] as number) > 0) faces++;
  const by = new Map<string, { n: number; t: number }>();
  let dn = 0;
  let dt = 0;
  // What the sun's shadow map draws of the decor: everything but the small objects (`DecorPlacement.small`).
  let sn = 0;
  let st2 = 0;
  for (const p of built.decorPlacements) {
    const files = (DECOR_MESHES as Record<string, readonly string[]>)[p.family];
    const t = files === undefined ? 0 : glbTriangles(files[p.variant % files.length] as string);
    const e = by.get(p.family) ?? { n: 0, t: 0 };
    e.n++;
    e.t += t;
    by.set(p.family, e);
    dn++;
    dt += t;
    if (p.small !== true) {
      sn++;
      st2 += t;
    }
  }
  const fam = [...by.entries()].sort((a, b) => b[1].t - a[1].t).map(([f, e]) => `${f} ${e.n}/${e.t}`).join(', ');
  const gt = g.indices.length / 3;
  const st = built.scatter.indices.length / 3;
  // How much of the map the land field gives earth to (its red value over 0), and how much of that the earth IMAGE is read on
  // (the value at `LAND_EARTH_CUT_LO` or over: the ground program skips the read below it).
  let earth = '';
  if (land !== null && land.ground !== undefined) {
    const field = buildLandField(built.input);
    let some = 0;
    let read = 0;
    for (let i = 0; i < field.size * field.size; i++) {
      const r = (field.data[i * 4] as number) / 255;
      if (r > 0) some++;
      if (r >= LAND_EARTH_CUT_LO) read++;
    }
    const all = field.size * field.size;
    earth = `; earth on ${((some / all) * 100).toFixed(1)}% of the map, its image read on ${((read / all) * 100).toFixed(1)}%`;
  }
  return `ground ${gt} (walls ${faces}, ${g.positions.length / 3} vertices), scatter ${st}, decor ${dn} objects ${dt} triangles (${sn} and ${st2} cast a shadow); main pass ${gt + st + dt}, shadow pass ${st2}, AO pre-pass ${gt + st2}${earth} | ${fam}`;
}

describe.skipIf(ASKED === undefined)('GH-3187 land census', () => {
  it.each(MAPS)('%s', (id) => {
    for (const [name, land] of Object.entries(WAYS)) console.log(`[land-census ${PRESET}] ${id} ${name}: ${census(id, land)}`);
  });
  it('the models the maps placed, in triangles', () => {
    console.log(`[land-census] models: ${[...trianglesOf.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([file, t]) => `${path.basename(file)} ${t}`).join(', ')}`);
  });
});
