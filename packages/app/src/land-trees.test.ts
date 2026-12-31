/**
 * GH-3187: a map's `land.trees`, `"olive"`, held on the four Tel Marum maps with the block written into their JSON here
 * (the four Tel Marum maps' own files carry it; the first test pins that).
 *
 * What it serves: the Sur hills grow old olives, not cedars, and the swap is a swap. Every tree stands
 * where the cedar stood, at the same turn and size; nothing else on the map moves; the model is fetched; its bark is grey.
 * Oracles are literals: the tones are typed from `data/palette.json`, and the family and file names are spelled out.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { parseMap, applyTerrain, structures as structureCatalogue, paletteColor, units, type MapId, type MapJson, type ParsedMap } from '@lions/data';
import { sidesOfFactions, validateConfig, type MatchConfig } from '@lions/net';
import { maps as shipped, missions } from '@lions/data/content';
import { maps } from './land-before.fixture';
import { composeTerrainFrom } from '@lions/render/three';
import { crownMask, liftCrowns, windClassOfKey, WIND_CLASS_TREE, type DecorPlacement } from '@lions/render/terrain';
import { authoredTiles } from '../../../tools/content_manifest.mjs';
import { DECOR_MESHES, decorFamiliesFor } from './mesh-catalogue';
import { standMapStructures } from './map-sim';
import { buildMatchWorld } from './net/match-world';
import { buildMissionWorld, missionTick, plainInputs } from './net/mission-game.test-helper';
import { sandboxAnchors } from './sandbox-anchors';
import { sarimSandboxSpawns } from './sandbox-sarim';
import { sandboxSpawns } from './sandbox-spawn';
import { landTonesFor } from './renderer-options';
import { TERRAIN_THEMES, terrainTonesFor } from './terrain-themes';
import { FORMED_UP, treeClearMask, withFormedUp } from './tree-clear';

const BG = paletteColor('shadow.1');
const MAPS = ['tel_marum', 'tel_marum_1', 'tel_marum_2', 'tel_marum_3'] as const;
type Land = NonNullable<MapJson['land']>;

function placed(json: MapJson, written = false): { parsed: ParsedMap; decor: readonly DecorPlacement[] } {
  const parsed = parseMap(json);
  const sim = new Sim({ seed: 1, width: parsed.width, height: parsed.height, capacity: 64 });
  applyTerrain(parsed, sim);
  const typeIdx = new Map<string, number>();
  for (const [sid, spec] of Object.entries(structureCatalogue)) typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
  for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
  const crown = crownMask(parsed.decor, sim.blocked, parsed.elevation, parsed.width, parsed.height);
  // `written`: the manifest lists a map's written tiles only once its file carries the block, so the keep-clear mask is
  // made here from the mission and versus files that use the map, as `tools/content_manifest.mjs` will find them.
  const tones = written ? { ...landTonesFor(parsed), treeClear: treeClearMask(parsed, withFormedUp(parsed.id, authoredTiles(users(parsed.id)))) } : landTonesFor(parsed);
  const built = composeTerrainFrom(null, sim, parsed.decor, liftCrowns(parsed.elevation, crown), () => true, tones, paletteColor, BG, crown, false);
  return { parsed, decor: built.composed.decorPlacements };
}
/** Every mission and versus file that uses map `id`. */
function users(id: string): unknown[] {
  const versus: unknown[] = [];
  for (const dir of ['data/versus', 'data/versus/modes']) {
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) versus.push(JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')));
  }
  return [
    ...Object.values(missions).filter((m) => (m as { map?: { file?: string } }).map?.file === id),
    ...versus.filter((v) => (v as { map?: string }).map === id),
  ];
}
const withLand = (id: string, land: Land): MapJson => ({ ...(maps[id as MapId] as MapJson), land });
/** Each tree a land block can name. LITERALS: the family, the file, and the two tones from data/palette.json (the
 *  olive's olive.0 and karst.2). */
const TREES = [
  { value: 'olive', family: 'old_olive', file: 'decor/olive_0.glb', foliage: '#8F9464', trunk: '#8A857A' },
] as const;
const count = (decor: readonly DecorPlacement[], family: string): number => decor.filter((p) => p.family === family).length;

describe('GH-3187 land.trees: no shipped map names a tree yet', () => {
  it('the four Tel Marum maps and the hill maps turned on (GH-3389) alone name a tree, the olive; every map without a block is handed the tones it was always handed', () => {
    const named = Object.entries(shipped).map(([id, json]) => [id, parseMap(json as MapJson).land?.trees] as const).filter(([, tree]) => tree !== undefined);
    expect(named).toEqual([['qarn_hadid', 'olive'], ['qarn_hadid_2', 'olive'], ['qarn_hadid_3', 'olive'], ['tel_marum', 'olive'], ['tel_marum_1', 'olive'], ['tel_marum_2', 'olive'], ['tel_marum_3', 'olive'], ['umm_zeitoun', 'olive'], ['umm_zeitoun_2', 'olive'], ['umm_zeitoun_3', 'olive'], ['umm_zeitoun_4', 'olive']]);
    for (const [id, json] of Object.entries(maps)) {
      const parsed = parseMap(json as MapJson);
      expect(parsed.land, id).toBeNull();
      for (const tree of TREES) {
        expect(terrainTonesFor(parsed).groveFamily, id).not.toBe(tree.family);
        expect(terrainTonesFor(parsed).openScatter?.tree, id).not.toBe(tree.family);
      }
    }
    // The highland's own bundle names the cedar and carries no tone of either tree.
    expect(TERRAIN_THEMES.highland.groveFamily).toBe('cedar');
    expect(TERRAIN_THEMES.highland.openScatter?.tree).toBe('cedar');
    expect(Object.keys(TERRAIN_THEMES.highland.decorColors ?? {}).filter((k) => k.startsWith('terebinth') || k.startsWith('old_olive'))).toEqual([]);
    // And a Tel Marum map with a land block that names no tree is still handed the theme itself.
    expect(terrainTonesFor(parseMap(withLand('tel_marum', { plants: 'clumps' })))).toBe(TERRAIN_THEMES.highland);
  });
});

describe.each(TREES)('GH-3187 land.trees: the tones of a map that names the $value', (tree) => {
  const tones = terrainTonesFor(parseMap(withLand('tel_marum', { trees: tree.value })));
  const theme = TERRAIN_THEMES.highland;

  it('grows it on grove tiles and on open ground, at the cedar\'s own rates', () => {
    expect(tones.groveFamily).toBe(tree.family);
    expect(tones.openScatter).toEqual({ ...theme.openScatter, tree: tree.family });
    // LITERALS from terrain-themes.ts: the highland's two tree rates.
    expect(tones.openScatter?.treePlain).toBe(0.008);
    expect(tones.openScatter?.treeFoothill).toBe(0.035);
  });

  it('draws its leaves and its bark on its own two tones, the bark a grey, and keeps every tone the theme had', () => {
    expect(tones.decorColors?.[`${tree.family}:foliage`]).toBe(tree.foliage);
    expect(tones.decorColors?.[`${tree.family}:trunk`]).toBe(tree.trunk);
    // Grey: the three channels within 0.15 of the largest. The theme's own trunk ramp starts at dust.3, #AC8248: 0.58.
    const [r, g, b] = [1, 3, 5].map((k) => parseInt(tree.trunk.slice(k, k + 2), 16)) as [number, number, number];
    expect((Math.max(r, g, b) - Math.min(r, g, b)) / Math.max(r, g, b)).toBeLessThan(0.15);
    expect((0xac - 0x48) / 0xac).toBeGreaterThan(0.5);
    for (const [k, v] of Object.entries(theme.decorColors ?? {})) expect(tones.decorColors?.[k], k).toBe(v);
    // Nothing else of the bundle moves.
    expect({ ...tones, groveFamily: theme.groveFamily, openScatter: theme.openScatter, decorColors: theme.decorColors }).toEqual(theme);
  });

  it('leaves a map\'s own grove choice alone: Umm Zeitoun\'s olive terraces stay olive, and its hill trees turn', () => {
    const uz = maps.umm_zeitoun as MapJson;
    // LITERAL: Umm Zeitoun is the highland map that sets `grove: "olive"`.
    expect(uz.grove).toBe('olive');
    const t = terrainTonesFor(parseMap({ ...uz, land: { trees: tree.value } }));
    expect(t.groveFamily).toBe('tree');
    expect(t.openScatter?.tree).toBe(tree.family);
  });

  it('sways as a tree, and lists one model for each of the three variants the placer rolls', () => {
    expect(windClassOfKey(`${tree.family}_0`)).toBe(WIND_CLASS_TREE);
    expect(windClassOfKey(`${tree.family}_2`)).toBe(WIND_CLASS_TREE);
    expect(DECOR_MESHES[tree.family]).toEqual([tree.file, tree.file, tree.file]);
  });
});

describe.each(MAPS.flatMap((id) => TREES.map((tree) => ({ id, tree }))))('GH-3187 land.trees on $id, the $tree.value: a swap, and nothing else moves', ({ id, tree }) => {
  for (const base of [{}, { plants: 'clumps' }, { plants: 'clumps', cliffs: 'blocks' }] as Land[]) {
    const label = Object.keys(base).length === 0 ? 'alone' : `with ${Object.keys(base).join(' and ')}`;
    it(`${label}: every cedar is this tree at the same place, turn, size and variant, and no other placement differs`, () => {
      // With no other part the block would be empty, which the parser refuses: the cedar side is then the plain map.
      const cedar = placed(Object.keys(base).length === 0 ? (maps[id] as MapJson) : withLand(id, base));
      const tereb = placed(withLand(id, { ...base, trees: tree.value }));
      expect(count(cedar.decor, 'cedar')).toBeGreaterThan(15);
      expect(count(cedar.decor, tree.family)).toBe(0);
      expect(count(tereb.decor, 'cedar')).toBe(0);
      expect(count(tereb.decor, tree.family)).toBe(count(cedar.decor, 'cedar'));
      expect(tereb.decor.map((p) => (p.family === tree.family ? { ...p, family: 'cedar' } : p))).toEqual(cedar.decor);
    });
  }

  it('the model is fetched and the cedar is not, and every family the placer places with the whole block is fetched', () => {
    const json = withLand(id, { plants: 'clumps', cliffs: 'blocks', trees: tree.value });
    const { parsed, decor } = placed(json);
    const planned = decorFamiliesFor(parsed);
    expect(planned.has(tree.family)).toBe(true);
    expect(planned.has('cedar')).toBe(false);
    expect([...new Set(decor.map((p) => p.family))].filter((f) => !planned.has(f)).sort()).toEqual([]);
    // And without the tree, with the cliffs and the clumps on: the same question for the two earlier parts.
    const two = placed(withLand(id, { plants: 'clumps', cliffs: 'blocks' }));
    const plannedTwo = decorFamiliesFor(two.parsed);
    expect(plannedTwo.has('cedar')).toBe(true);
    expect([...new Set(two.decor.map((p) => p.family))].filter((f) => !plannedTwo.has(f)).sort()).toEqual([]);
  });
});

/** The whole block the Tel Marum maps are to carry (LITERALS). */
const WHOLE: Land = { cliffs: 'blocks', plants: 'clumps', ground: 'calm', trees: 'olive' };
/** The camp of every Tel Marum map: its `start_line` marker, which is each mission's `player_start` (LITERAL). */
const CAMP = [24, 44] as const;
/**
 * Where the files that use each map place a force (LITERALS, typed from the files): the `at` of every `starting_force`
 * entry of `tel_marum_1_recon`, `tel_marum_2_foothold` and `tel_marum_3_clearance`, and for tel_marum, which no mission
 * uses, the four tiles of each versus camp of `data/versus/tel_marum.json`.
 */
const FORCES: Record<string, readonly (readonly [number, number])[]> = {
  tel_marum: [[20, 46], [21, 46], [20, 47], [21, 47], [25, 14], [26, 14], [25, 15], [26, 15]],
  tel_marum_1: [[24, 42], [22, 43], [24, 44], [27, 44], [22, 45], [23, 43]],
  tel_marum_2: [[24, 44], [27, 44], [22, 45], [26, 45], [24, 46], [21, 44], [23, 43]],
  tel_marum_3: [[24, 44], [27, 44], [26, 45], [22, 45], [20, 45], [24, 46], [22, 43], [23, 43]],
};
/** Each map's grove tiles within four tiles of its start line (LITERALS, read off the map's rows): tel_marum_3 alone has any. */
const CAMP_GROVE: Record<string, readonly (readonly [number, number])[]> = { tel_marum: [], tel_marum_1: [], tel_marum_2: [], tel_marum_3: [[22, 44], [23, 44], [23, 45]] };
/** How far `(px, pz)` lies from tile `(x, y)`, along the axis it is further on; 0 on the tile. */
const off = (px: number, pz: number, x: number, y: number): number => Math.max(x - px, px - (x + 1), y - pz, pz - (y + 1), 0);

describe.each(['tel_marum', 'tel_marum_1', 'tel_marum_2', 'tel_marum_3'] as const)('GH-3187 the olives of %s with the whole block: old trees stand apart, and off the camp', (id) => {
  const { decor } = placed(withLand(id, WHOLE), true);
  const trees = decor.filter((p) => p.family === 'old_olive');
  const rows = (maps[id as MapId] as MapJson).rows;
  const symbol = (p: DecorPlacement): string | undefined => rows[Math.floor(p.z)]?.[Math.floor(p.x)];

  it('no two trunks stand nearer than two tiles (6 m)', () => {
    let nearest = Infinity;
    let close = 0;
    for (let a = 0; a < trees.length; a++) {
      for (let b = a + 1; b < trees.length; b++) {
        const A = trees[a] as DecorPlacement;
        const B = trees[b] as DecorPlacement;
        const d = Math.hypot(A.x - B.x, A.z - B.z);
        nearest = Math.min(nearest, d);
        if (d < 2) close++;
      }
    }
    const onGrove = trees.filter((t) => symbol(t) === 'o').length;
    console.log(`[trees ${id}] ${trees.length} olives (${onGrove} on grove tiles, ${trees.length - onGrove} on open ground), the nearest two ${nearest.toFixed(2)} tiles apart, ${close} pairs under 2`);
    expect(trees.length).toBeGreaterThanOrEqual(25);
    expect(close).toBe(0);
    expect(nearest).toBeGreaterThanOrEqual(2);
  });

  it('no trunk stands within four tiles of the start line, or within two of a tile a file places a force on', () => {
    const camp = Math.min(...trees.map((t) => off(t.x, t.z, CAMP[0], CAMP[1])));
    let force = Infinity;
    for (const [x, y] of FORCES[id] as readonly (readonly [number, number])[]) for (const t of trees) force = Math.min(force, off(t.x, t.z, x, y));
    console.log(`[trees ${id}] the nearest trunk to the start line's tile ${camp.toFixed(2)} tiles, to a tile a force is placed on ${force.toFixed(2)}`);
    expect(camp).toBeGreaterThanOrEqual(4);
    expect(force).toBeGreaterThanOrEqual(2);
  });

  it('a grove tile by the start line draws low shrubs for its tree, and a grove tile left without a tree for a nearer one does too', () => {
    const bushes = decor.filter((p) => p.family === 'bush' && symbol(p) === 'o');
    const near = CAMP_GROVE[id] as readonly (readonly [number, number])[];
    // The map's rows say what the literals say.
    const found: string[] = [];
    for (let y = CAMP[1] - 4; y <= CAMP[1] + 4; y++) for (let x = CAMP[0] - 4; x <= CAMP[0] + 4; x++) if (rows[y]?.[x] === 'o') found.push(`${x},${y}`);
    expect(found.sort()).toEqual(near.map(([x, y]) => `${x},${y}`).sort());
    for (const [x, y] of near) expect(trees.some((t) => Math.floor(t.x) === x && Math.floor(t.z) === y), `${x},${y}`).toBe(false);
    const byCamp = bushes.filter((b) => near.some(([x, y]) => off(b.x, b.z, x, y) < 0.45)).length;
    const groveTiles = rows.join('').split('').filter((ch) => ch === 'o').length;
    console.log(`[trees ${id}] ${groveTiles} grove tiles: ${trees.filter((t) => symbol(t) === 'o').length} draw an olive, ${bushes.length} shrubs stand on the others' ground (${byCamp} by the start line)`);
    if (near.length > 0) expect(byCamp).toBeGreaterThanOrEqual(2);
    // A shrub is low: the widest bush model is 1.8 m at scale 1, and these are drawn at 1.1 to 1.9.
    for (const b of bushes) expect(b.scale).toBeLessThanOrEqual(1.9);
    if (groveTiles > 0) expect(bushes.length).toBeGreaterThanOrEqual(8);
    else expect(bushes.length).toBe(0);
  });
});

// GH-3187: the manager's trace (27 Dec 2026). A force is stood on a map by CODE, at tiles no file writes: a versus room's two
// ends and a Free play's two forces round the map's seats, and a mission's starting force in its assembly layout round the
// tiles the mission names. The files cannot tell the keep-clear mask about them; `FORMED_UP` (tree-clear.ts) does. A crown
// reaches about 0.6 of a tile from its trunk and a carrier's hull over a tile from its middle: a body within 1 tile of a trunk
// stands under the crown. The first pictures of tel_marum had five, one of them an olive through a parked carrier.
describe.each(Object.keys(FORMED_UP))('GH-3187 %s with the whole block: no body that code stands on the map is under a crown', (id) => {
  const { parsed, decor } = placed(withLand(id, WHOLE), true);
  const trees = decor.filter((p) => p.family === 'old_olive');
  const bodies = (sim: Sim): [number, number][] => {
    const out: [number, number][] = [];
    for (let i = 0; i < sim.entityCount; i++) if (sim.state.alive[i] !== 0) out.push([sim.state.posX[i] / 65536, sim.state.posY[i] / 65536]);
    return out;
  };
  const config = (factions: readonly ['kdf' | 'sarim', 'kdf' | 'sarim']): MatchConfig => {
    const sides = sidesOfFactions([factions[0], factions[1]]);
    const seat = (s: 0 | 1) => ({ seat: s, side: sides[s], faction: factions[s], kit: 'matched', tiers: {}, unlocks: [], player: `p${s}`, callsign: `c${s}`, kind: 'human' });
    const c = validateConfig({ matchId: 'M', code: 'ABCDEF', seed: 20261227, map: id, mode: 'versus', seats: [seat(0), seat(1)], pace: { kind: 'realtime' }, hashEveryTicks: 20, bufferTicks: 2, build: 'b', dataDigest: 0 });
    if (c === null) throw new Error('bad fixture');
    return c;
  };
  const freePlay = () => {
    const sim = new Sim({ seed: 20261227, width: parsed.width, height: parsed.height, capacity: 256 });
    applyTerrain(parsed, sim);
    standMapStructures(sim, parsed);
    const typeOf = new Map<string, number>();
    for (const u of Object.values(units)) typeOf.set(u.id, sim.addUnitType(u as never));
    return { sim, typeOf, anchors: sandboxAnchors(parsed) };
  };
  /** Every case: its name and where its bodies stand when they are stood on the map. */
  const cases: [string, [number, number][]][] = [];
  // A versus room, where the map has rules for one (LITERAL path: data/versus/<map>.json).
  if (existsSync(`data/versus/${id}.json`)) {
    for (const pair of [['kdf', 'kdf'], ['kdf', 'sarim'], ['sarim', 'kdf'], ['sarim', 'sarim']] as const) cases.push([`versus ${pair[0]} v ${pair[1]}`, bodies(buildMatchWorld(config(pair)).sim)]);
  }
  // A Free play: any shipped map can be walked.
  for (const sur of [false, true]) {
    const k = freePlay();
    sandboxSpawns(k.sim, k.typeOf, k.anchors, { tunnel: false, sur, civ: false, works: false });
    cases.push([`free play KDF${sur ? ' with the Sur additions' : ''}`, bodies(k.sim)]);
  }
  const s = freePlay();
  sarimSandboxSpawns(s.sim, s.typeOf, s.anchors, { civ: false });
  cases.push(['free play Sarim', bodies(s.sim)]);
  // Each mission on the map, as a campaign that has played and bought nothing starts it (a ledger draw fields at most the
  // placement's count, so this is the full force): everybody on the map at tick 0, the enemy and the civilians among them,
  // and then everybody who ARRIVES while the mission runs with no order given, where they first stand (the waves).
  const ARRIVAL_TICKS = 9000;
  for (const [missionId, m] of Object.entries(missions)) {
    if ((m as { map: { file: string } }).map.file !== id) continue;
    const w = buildMissionWorld({ missionId, seed: 20261227, inputs: plainInputs() });
    cases.push([`mission ${missionId} at its start`, bodies(w.sim)]);
    const arrived: [number, number][] = [];
    let known = w.sim.entityCount;
    for (let t = 0; t < ARRIVAL_TICKS; t++) {
      missionTick(w);
      for (; known < w.sim.entityCount; known++) arrived.push([w.sim.state.posX[known] / 65536, w.sim.state.posY[known] / 65536]);
    }
    cases.push([`mission ${missionId}, who arrives in ${ARRIVAL_TICKS / 20} s`, arrived]);
  }

  it('every force is placed, and the list of their tiles is the one the keep-clear mask is given', () => {
    const tiles = new Map<string, readonly [number, number]>();
    for (const [name, at] of cases) {
      if (!name.includes('who arrives')) expect(at.length, name).toBeGreaterThanOrEqual(10);
      for (const [x, y] of at) tiles.set(`${Math.floor(y)},${Math.floor(x)}`, [Math.floor(x), Math.floor(y)]);
    }
    const found = [...tiles.values()].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    if (process.env.LAND_FORMED === '1') console.log(`[formed up ${id}] ${JSON.stringify(found)}`);
    expect(FORMED_UP[id]).toEqual(found);
  });

  it.each(cases)('%s: the nearest trunk is over a tile from every body', (name, at) => {
    let nearest = Infinity;
    const which: string[] = [];
    for (const [x, y] of at) {
      const d = Math.min(...trees.map((t) => Math.hypot(t.x - x, t.z - y)));
      nearest = Math.min(nearest, d);
      if (d <= 1) which.push(`${x.toFixed(1)},${y.toFixed(1)} (${d.toFixed(2)})`);
    }
    console.log(`[forces ${id}] ${name}: ${at.length} bodies, the nearest trunk ${nearest.toFixed(2)} tiles${which.length > 0 ? `, under a crown: ${which.join('; ')}` : ''}`);
    expect(which).toEqual([]);
    // The mask keeps a trunk one tile from the body's tile, so over a tile from a body at its middle.
    if (at.length > 0) expect(nearest).toBeGreaterThan(1);
  });
});

describe('GH-3348 land.tree_groups: the trees of the open ground stand by the groves', () => {
  /** The olives of the 124x124 map more than `far` tiles, along either axis, from a grove tile. LITERAL: 9, the six tiles a group is anchored
   *  within and the three its trees can stand from that tile. */
  const strays = (json: MapJson, far = 9): { trees: number; far: number } => {
    const { decor } = placed(json);
    const olives = decor.filter((p) => p.family === 'old_olive');
    const groves = json.rows.flatMap((row, y) => [...row].flatMap((c, x) => (c === 'o' ? [[x, y] as const] : [])));
    return { trees: olives.length, far: olives.filter((p) => !groves.some(([x, y]) => Math.max(Math.abs(p.x - x - 0.5), Math.abs(p.z - y - 0.5)) <= far)).length };
  };
  const json = shipped.qarn_hadid_2 as MapJson;

  it('no tree of Qarn Hadid II stands out on the plain, and without the setting many do', () => {
    // Falsify: drop the `by_groves` block from `treeClearMask`: the first line reads what the second does.
    const by = strays(json);
    expect(by.far).toBe(0);
    // No more trees than the map had with one group to every cell of seven tiles: 322.
    expect(by.trees).toBeGreaterThan(200);
    expect(by.trees).toBeLessThanOrEqual(322);
    const land = { ...json.land };
    delete land.tree_groups;
    expect(strays({ ...json, land } as MapJson).far).toBeGreaterThan(100);
  });
});
