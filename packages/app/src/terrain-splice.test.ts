/**
 * A building collapse rebuilds the ground, the scatter and the control map
 * only around its own footprint (`terrain/incremental.ts`,
 * `terrain/tiled-mesh.ts`, `control-map.ts`'s `updateControlMapRegion`) --
 * and the result must be BYTE-IDENTICAL to a full rebuild, or the splice has
 * drawn something the map does not say.
 *
 * Real collapses on shipped maps, through the real `Sim`
 * (`debugDestroyStructure`, the same path a shell takes), each spliced from
 * the PREVIOUS splice, so an error would compound rather than hide. Every
 * vertex attribute, every index, both control textures, compared to the byte.
 *
 * Measured once over every structure of every shipped map (1,724 single
 * collapses, 2026-10-10): 0 differences at the shipped margins, and both
 * margins are tight -- a splice one tile narrower differs on 13 of the 20
 * relief maps, and a control-map margin one texel narrower on 25 of 33. The
 * last block pins one witness of each, so a margin cannot be shrunk past
 * what the builders read without this file going red.
 *
 * The decor placements splice too (`decor-place.ts`, `spliceDecorPlacements`),
 * with their own margin, `DECOR_SPLICE_RADIUS_TILES` = 3: a clump member lands
 * up to a tile from the tile that seeds it, and its height reads the smooth
 * field two tiles further. Swept the same way (the same 1,724 collapses on all
 * 33 maps, 2026-10-10): 0 differences at 3; at 2, 10 collapses on 6 relief
 * maps place a member at a different height; at 1, 77 on 17.
 */
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { parseMap, applyTerrain, structures as structureCatalogue, paletteColor, type MapId, type MapJson } from '@lions/data';
import { composeTerrainFrom, type ComposedTerrainBuild } from '@lions/render/three';
import {
  buildControlMap,
  buildTerrainSurface,
  changedControlTiles,
  snapshotControlInputs,
  updateControlMapRegion,
  CONTROL_SPLICE_MARGIN_TEXELS,
  WET_SPLICE_MARGIN_TEXELS,
  changedTerrainTiles,
  spliceGround,
  spliceGroundMask,
  spliceScatter,
  spliceMask,
  SPLICE_RADIUS_TILES,
  wholeBuilds,
  DECOR_SPLICE_RADIUS_TILES,
  decorSpliceRadiusFor,
  spliceDecorPlacements,
  cliffContext,
  forgetCliffCut,
  pushRoundFloor,
  type ControlMap,
  type MeshData,
  type RoundField,
} from '@lions/render/terrain';
// Every map as it was before any `land` block: these walks choose their own block, and a map turned on must not change them.
import { maps } from './land-before.fixture';
import { maps as shipped, missions } from '@lions/data/content';
import { withLandGround } from './land-ground';
import { rendererOptionsFor } from './renderer-options';

const HIGH = { colorVision: 'default', quality: 'high' } as const;
const BACKGROUND = paletteColor('shadow.1');

interface MapRig {
  readonly sim: Sim;
  build(prev: ComposedTerrainBuild | null): ComposedTerrainBuild;
}

/** `parsed`: the map already read, for two worlds whose builds are compared (a splice asks for the very same arrays). */
function rig(source: MapId | MapJson, wet = false, parsed = parseMap(typeof source === 'string' ? maps[source] : source)): MapRig {
  const id = typeof source === 'string' ? source : source.id;
  const sim = new Sim({ seed: 20261010, width: parsed.width, height: parsed.height, capacity: 64 });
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
  const tones = withLandGround(rendererOptionsFor(parsed, HIGH, '/'), parsed, { preset: 'high' }).options.terrainTones;
  return {
    sim,
    build: (prev) =>
      composeTerrainFrom(
        prev?.state ?? null,
        sim,
        parsed.decor,
        parsed.elevation,
        () => true,
        tones,
        paletteColor,
        BACKGROUND,
        null,
        wet
      ),
  };
}

const MESH_KEYS = ['positions', 'colors', 'indices', 'normals', 'wallAlbedo', 'groundUv'] as const;

/** The first attribute where two meshes differ, or null when they are the
 *  same bytes. */
function meshDiff(a: MeshData, b: MeshData): string | null {
  for (const k of MESH_KEYS) {
    const x = a[k];
    const y = b[k];
    if (x === undefined || y === undefined) {
      if (x !== y) return `${k}: present on one side only`;
      continue;
    }
    if (x.length !== y.length) return `${k}: length ${x.length} vs ${y.length}`;
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return `${k}[${i}]: ${x[i]} vs ${y[i]}`;
  }
  return null;
}

function bytesDiff(a: Uint8Array, b: Uint8Array): number {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
  return n;
}

function cloneMap(m: ControlMap): ControlMap {
  return { width: m.width, height: m.height, a: m.a.slice(), b: m.b.slice(), c: m.c ? m.c.slice() : null };
}

/**
 * Collapses `structures` one at a time, splicing each rebuild from the
 * previous SPLICE (never from a fresh build), and checks every step against a
 * full rebuild of the same world.
 */
function walkCollapses(source: MapId | MapJson, structures: readonly number[]): void {
  const id = typeof source === 'string' ? source : source.id;
  const r = rig(source);
  let spliced = r.build(null);
  const map = buildControlMap(spliced.composed.input);
  let inputs = snapshotControlInputs(spliced.composed.input);
  const total = spliced.composed.input.width * spliced.composed.input.height;
  for (const s of structures) {
    expect(r.sim.structures.alive[s], `${id}: structure ${s} is standing before the shot`).toBe(1);
    r.sim.debugDestroyStructure(s);
    const previous = spliced;
    spliced = r.build(spliced);
    const full = r.build(null);
    // It really spliced -- a full rebuild would pass the comparison trivially.
    expect(spliced.rebuiltTiles).toBeGreaterThan(0);
    expect(spliced.rebuiltTiles).toBeLessThan(total / 10);
    expect(meshDiff(spliced.composed.ground, full.composed.ground), `${id} s${s}: ground`).toBeNull();
    expect(meshDiff(spliced.composed.scatter, full.composed.scatter), `${id} s${s}: scatter`).toBeNull();
    expect(Array.from(wholeBuilds(spliced.state).ground.vertexStart)).toEqual(Array.from(wholeBuilds(full.state).ground.vertexStart));
    expect(Array.from(wholeBuilds(spliced.state).scatter.indexStart)).toEqual(Array.from(wholeBuilds(full.state).scatter.indexStart));
    // Decor: the same placements in the same order, and really spliced -- most
    // of them the very objects the previous build placed, a few re-emitted.
    expect(spliced.composed.decorPlacements, `${id} s${s}: decor`).toEqual(full.composed.decorPlacements);
    expect(Array.from(spliced.state.decorPlacements.starts)).toEqual(Array.from(full.state.decorPlacements.starts));
    const prevObjects = new Set(previous.composed.decorPlacements);
    const reused = spliced.composed.decorPlacements.filter((p) => prevObjects.has(p)).length;
    expect(reused, `${id} s${s}: decor copied`).toBeGreaterThan(spliced.composed.decorPlacements.length * 0.8);
    expect(reused, `${id} s${s}: decor re-emitted`).toBeLessThan(spliced.composed.decorPlacements.length);

    const changed = changedControlTiles(inputs, full.composed.input);
    expect(changed, `${id} s${s}: a collapse updates the control map in place`).not.toBeNull();
    const written = updateControlMapRegion(map, full.composed.input, changed as Uint8Array);
    expect(written).toBeLessThan((map.width * map.height) / 10);
    const fresh = buildControlMap(full.composed.input);
    expect(bytesDiff(map.a, fresh.a), `${id} s${s}: control A`).toBe(0);
    expect(bytesDiff(map.b, fresh.b), `${id} s${s}: control B`).toBe(0);
    inputs = snapshotControlInputs(full.composed.input);
  }
}

describe('a collapse splices the terrain to the bytes a full rebuild makes', () => {
  // The low-end assessment's own mission map (`umm_zeitoun_4_clearance`), with
  // relief: 1 is a warehouse and 54 a house whose reopened pads move the
  // smooth field around them; 29 is the building `pnpm perf:lowend` levels.
  it('umm_zeitoun_4 (relief), five collapses in a row', () => {
    walkCollapses('umm_zeitoun_4', [1, 29, 54, 13, 43]);
  }, 60_000);

  // Flat: a pad reopening changes tone and scatter only.
  it('khan_rafid_3 (flat), three collapses in a row', () => {
    walkCollapses('khan_rafid_3', [0, 40, 120]);
  }, 60_000);

  // The other relief map with the steepest ground under a town. 9 is a
  // decor witness: one tile less margin puts a grass tuft at the wrong height.
  it('beit_sahwan_2 (relief), four collapses in a row', () => {
    walkCollapses('beit_sahwan_2', [0, 9, 60, 150]);
  }, 60_000);

  // The highland theme's open-ground pass (cedars, outcrops, chips) as well.
  it('umm_zeitoun_2 (relief, highland chips), two collapses in a row', () => {
    walkCollapses('umm_zeitoun_2', [14, 19]);
  }, 60_000);
});

// GH-3389: two hill maps with their own land block, whose thin rock is drawn joined across its corners. Each map's houses
// nearest such a corner, one after another.
describe('a collapse near joined thin rock splices to the bytes a full rebuild makes (GH-3389)', () => {
  it.each([['qarn_hadid_3', [29, 0, 37]], ['umm_zeitoun_3', [0, 3, 17]]] as const)('%s, three collapses in a row', (id, houses) => {
    // The shipped file, not the one from before the land block this suite otherwise reads.
    expect(rig(shipped[id]).build(null).composed.input.humps?.joins).toBeDefined();
    walkCollapses(shipped[id], houses);
  }, 60_000);
});

// GH-3187: the same walk with a map's plants in clumps (`land.plants`), written into the JSON here because no shipped map
// carries the block yet. Clumps reach further than a clump member (a tree of a group stands up to two tiles from its
// seed), and an edge distance is read across the whole map, so the splice is held on them too.
describe('a collapse splices a clumped map to the bytes a full rebuild makes (GH-3187)', () => {
  const clumped = (id: MapId): MapJson => ({ ...(maps[id] as MapJson), land: { plants: 'clumps' } });

  it('the rig really draws clumps: tree groups on the plain, and the switch in the input', () => {
    const r = rig(clumped('tel_marum_2'));
    const built = r.build(null);
    expect(built.composed.input.clumps).toBe(true);
    expect(rig('tel_marum_2').build(null).composed.decorPlacements).not.toEqual(built.composed.decorPlacements);
  }, 60_000);

  it('tel_marum_2 with clumps, four collapses in a row', () => {
    walkCollapses(clumped('tel_marum_2'), [0, 4, 7, 10]);
  }, 60_000);

  it('umm_zeitoun_2 with clumps (a town on relief), four collapses in a row', () => {
    walkCollapses(clumped('umm_zeitoun_2'), [14, 19, 50, 90]);
  }, 60_000);

  it('a clumped map\'s decor splice at 2 tiles places the wrong decor, as an unclumped one\'s does', () => {
    const r = rig(clumped('umm_zeitoun'));
    const before = r.build(null);
    r.sim.debugDestroyStructure(0);
    const full = r.build(null);
    const { input } = full.composed;
    const surface = buildTerrainSurface(input);
    const changed = changedTerrainTiles(before.state, input, surface) as Uint8Array;
    const at = (radius: number) =>
      spliceDecorPlacements(before.state.decorPlacements, spliceMask(changed, input.width, input.height, radius), input, surface).placements;
    expect(decorSpliceRadiusFor(input)).toBe(4);
    // umm_zeitoun_2 carries no land block (umm_zeitoun's own file has one since GH-3389).
    expect(decorSpliceRadiusFor(rig('umm_zeitoun_2').build(null).composed.input)).toBe(DECOR_SPLICE_RADIUS_TILES);
    expect(at(decorSpliceRadiusFor(input))).toEqual(full.composed.decorPlacements);
    expect(at(2)).not.toEqual(full.composed.decorPlacements);
  }, 60_000);
});

// GH-3187: the same walk with a map's cliffs cut into blocks (`land.cliffs`). A cut tile reads the ground at its foot (a
// floor in front of a set-back face continues it, and a face is measured against it), and a building's pad at that foot is
// a level terrace until it falls and hillside after. So single houses are stamped here at cliff feet, touching the rock
// and one open tile off it, and collapsed one after another. Swept once over every such house and every structure of the
// four Tel Marum maps (72 collapses, 44 of them stamped houses, 2026-12-27): 0 differences at the shipped margins.
describe('a collapse at a cliff\'s foot splices a cut cliff to the bytes a full rebuild makes (GH-3187)', () => {
  /** `id` with its cliffs cut and its plants in clumps, and up to `most` single houses stamped on open ground at the foot
   *  of a wall of two levels or more: by turns touching the rock and one open tile off it, seven tiles apart at least. */
  function cutWithFootHouses(id: MapId, most: number): { json: MapJson; houses: { x: number; y: number }[] } {
    const base = maps[id] as MapJson;
    const rows = base.rows.map((r) => r.split(''));
    const el = (base.elevation as string[]).map((r) => r.split('').map(Number));
    const houses: { x: number; y: number }[] = [];
    for (let y = 3; y < base.height - 3 && houses.length < most; y++) {
      for (let x = 3; x < base.width - 3 && houses.length < most; x++) {
        if (rows[y]?.[x] !== '.' || houses.some((h) => Math.abs(h.x - x) < 7 && Math.abs(h.y - y) < 7)) continue;
        let clear = true;
        for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (!'.^'.includes(rows[y + j]?.[x + i] ?? '#')) clear = false;
        if (!clear) continue;
        const gap = houses.length % 2 === 0 ? 1 : 2;
        for (const [dx, dy] of [[-1, 0], [0, -1], [1, 0], [0, 1]] as const) {
          if (rows[y + dy * gap]?.[x + dx * gap] !== '^' || (el[y + dy * gap]?.[x + dx * gap] ?? 0) - (el[y]?.[x] ?? 0) < 2) continue;
          if (gap === 2 && rows[y + dy]?.[x + dx] !== '.') continue;
          (rows[y] as string[])[x] = 'h';
          houses.push({ x, y });
          break;
        }
      }
    }
    return { json: { ...base, id: `${id}_foot_houses`, rows: rows.map((r) => r.join('')), land: { cliffs: 'blocks', plants: 'clumps' } }, houses };
  }
  const structuresAt = (json: MapJson, houses: readonly { x: number; y: number }[]): number[] => {
    const parsed = parseMap(json);
    return houses.map((h) => parsed.structures.findIndex((st) => st.tiles.includes(h.y * parsed.width + h.x)));
  };

  it('tel_marum_3 with cut cliffs, eight houses at cliff feet collapsed in a row', () => {
    const { json, houses } = cutWithFootHouses('tel_marum_3', 8);
    expect(houses.length).toBe(8);
    const ids = structuresAt(json, houses);
    expect(ids.every((i) => i >= 0)).toBe(true);
    expect(rig(json).build(null).composed.input.cliffs).toBe(true);
    walkCollapses(json, ids);
  }, 120_000);

  // Falsify: drop `CUT.mask`, `CUT.levels` or `CUT.round` from `cliffCut`'s comparison (`cliff.ts`), one at a time. (`CUT.worn`
  // cannot go red alone: a worn bank leaves the map's edge tiles uncut, so its mask differs too.)
  it('the kept cut is never another rock\'s: each map drawn straight after its near twin is drawn as if it were the first', () => {
    const file = shipped.tel_marum_3 as MapJson;
    const at = file.rows.flatMap((r, y) => [...r].map((c, x) => ({ c, x, y }))).filter((t) => t.c === '^' && t.x > 8 && t.x < 40 && t.y > 8 && t.y < 40);
    const put = (rows: readonly string[], t: { x: number; y: number }, c: string): string[] => rows.map((r, j) => (j === t.y ? r.slice(0, t.x) + c + r.slice(t.x + 1) : r));
    const high = file.elevation as string[];
    const twins: Record<string, MapJson> = {
      worn: { ...file, land: { ...file.land, cliffs: 'worn' } },
      straight: { ...file, land: { cliffs: 'blocks', plants: 'clumps' } },
    };
    for (let i = 0; i < 6; i++) {
      const t = at[Math.floor(((i + 0.5) * at.length) / 6)] as { x: number; y: number };
      twins[`level ${t.x},${t.y}`] = { ...file, elevation: put(high, t, String(Number(high[t.y]?.[t.x]) - 1)) };
      twins[`tile ${t.x},${t.y}`] = { ...file, rows: put(file.rows, t, '#') };
    }
    const first = (json: MapJson): ComposedTerrainBuild => {
      forgetCliffCut();
      return rig(json).build(null);
    };
    const whole = first(file);
    expect(whole.state.round, 'a curved, cut map').not.toBeNull();
    for (const [name, twin] of Object.entries(twins)) {
      const alone = first(twin);
      expect(meshDiff(alone.composed.ground, whole.composed.ground), `${name}: the twin is another rock`).not.toBeNull();
      first(file);
      const after = rig(twin).build(null);
      expect(meshDiff(after.composed.ground, alone.composed.ground), `${name}: ground`).toBeNull();
      expect(after.composed.decorPlacements, `${name}: plants`).toEqual(alone.composed.decorPlacements);
    }
  }, 60_000);

  // GH-3348. Qarn Hadid II is over the cliffs' budget, so some of its steps are left plain, and that list is kept too.
  // Falsify: `keptSpare`'s comparison (`cliff.ts`) -> `had !== null && had.width === width`.
  it('a second map loaded in the same session keeps none of the first one\'s plain steps, and the first comes back whole', () => {
    const cut = (id: MapId): MapJson => ({ ...(maps[id] as MapJson), land: { cliffs: 'blocks', plants: 'clumps', outline: 'strong' } });
    const alone = (id: MapId): ComposedTerrainBuild => {
      forgetCliffCut();
      return rig(cut(id)).build(null);
    };
    const order: MapId[] = ['qarn_hadid_2', 'tel_marum_2', 'qarn_hadid_2', 'umm_zeitoun_4', 'qarn_hadid_2'];
    const want = new Map(order.map((id) => [id, alone(id)]));
    const first = want.get('qarn_hadid_2') as ComposedTerrainBuild;
    expect(cliffContext(first.composed.input, first.state.surface)?.spared, 'the first map leaves steps plain').not.toBeNull();
    forgetCliffCut();
    for (const id of order) {
      const got = rig(cut(id)).build(null);
      expect(meshDiff(got.composed.ground, (want.get(id) as ComposedTerrainBuild).composed.ground), `${id}: ground`).toBeNull();
      expect(meshDiff(got.composed.scatter, (want.get(id) as ComposedTerrainBuild).composed.scatter), `${id}: scatter`).toBeNull();
      expect(got.composed.decorPlacements, `${id}: plants`).toEqual((want.get(id) as ComposedTerrainBuild).composed.decorPlacements);
    }
  }, 60_000);

  // Falsify: the field put back over the whole rock but for the box round the house one node too small, or `spliceGroundMask`
  // without its curve clause.
  it('tel_marum_3 with its outline curved, eight houses at cliff feet collapsed in a row: the bend is redone round each', () => {
    const { json, houses } = cutWithFootHouses('tel_marum_3', 8);
    const curved: MapJson = { ...json, land: { cliffs: 'blocks', plants: 'clumps', outline: 'strong' } };
    const before = rig(curved).build(null).state.round;
    const r = rig(curved);
    for (const s of structuresAt(curved, houses)) r.sim.debugDestroyStructure(s);
    const after = r.build(null).state.round;
    expect(before?.dx.some((v, i) => v !== after?.dx[i]), 'the falls let the rock beside them move').toBe(true);
    walkCollapses(curved, structuresAt(curved, houses));
  }, 120_000);

  // A town on relief with houses against the rock.
  const curvedTown: MapJson = { ...maps.umm_zeitoun_4, land: { cliffs: 'blocks', plants: 'clumps', outline: 'strong' } };

  // Falsify: `ROUND_BARE_MARGIN` at -3 (tiles beside the house keep the old answer), or a field that carries every tile.
  it('umm_zeitoun_4: what each cut tile keeps of its bared ground is what it would work out afresh, after every fall', () => {
    const r = rig(curvedTown);
    let at = r.build(null);
    let checked = 0;
    let bared = 0;
    const houses = parseMap(curvedTown).structures;
    for (let s = 0; s < houses.length; s++) {
      r.sim.debugDestroyStructure(s);
      at = r.build(at);
      const f = at.state.round as RoundField;
      const fresh: RoundField = { ...f, bare: { mask: null, tiles: new Map() } };
      const surface = buildTerrainSurface(at.composed.input);
      const mask = f.bare.mask as Uint8Array;
      for (const [t, kept] of f.bare.tiles) {
        pushRoundFloor({ positions: [], colors: [], indices: [], normals: [], wallAlbedo: [], groundUv: [] }, fresh, mask, surface, t % f.width, Math.floor(t / f.width), [0, 0, 0], 0);
        expect(kept, `fall ${s}, tile ${t}`).toEqual(fresh.bare.tiles.get(t));
        checked++;
        if (kept !== null) bared++;
      }
    }
    expect(checked).toBeGreaterThan(1000);
    expect(bared).toBeGreaterThan(200);
  }, 120_000);

  // A map drawn again, then one building's fall: the curve starts from the map's own, not from the last one made (another
  // building's), or the box it redoes runs from that building to this one. Falsify: `LAST = had.work` taken out.
  it('umm_zeitoun_4: a fall works the rock out again beside itself alone, whatever fell on the map before', () => {
    const map = parseMap(curvedTown);
    const spot = (s: number): [number, number] => {
      const t = map.structures[s]?.tiles[0] as number;
      return [t % map.width, Math.floor(t / map.width)];
    };
    // With no `base` given the whole map is drawn again first.
    const fall = (s: number, base?: ComposedTerrainBuild): [base: RoundField, after: RoundField] => {
      const r = rig(curvedTown);
      const whole = base ?? r.build(null);
      r.sim.debugDestroyStructure(s);
      return [whole.state.round as RoundField, r.build(whole).state.round as RoundField];
    };
    // Every third house whose fall lets the rock move, each straight after the one farthest from it.
    const once = rig(curvedTown).build(null);
    const movers = map.structures.map((_, s) => s).filter((s) => { const [a, b] = fall(s, once); return a !== b; });
    expect(movers.length).toBeGreaterThan(10);
    const apart = (a: number, b: number): number => Math.hypot(spot(a)[0] - spot(b)[0], spot(a)[1] - spot(b)[1]);
    let kept = 0;
    for (const s of movers.filter((_, k) => k % 3 === 0)) {
      fall(movers.reduce((a, b) => (apart(b, s) > apart(a, s) ? b : a)));
      const [before, field] = fall(s);
      const [hx, hy] = spot(s);
      for (const [t, state] of before.bare.tiles) {
        // A tile with nothing bared keeps no array to know it by.
        if (state === null || Math.max(Math.abs((t % map.width) - hx), Math.abs(Math.floor(t / map.width) - hy)) < 12) continue;
        expect(field.bare.tiles.get(t) === state, `house ${s}, tile ${t}`).toBe(true);
        kept++;
      }
    }
    expect(kept).toBeGreaterThan(200);
  }, 120_000);

  it('tel_marum with cut cliffs (the tallest walls), six houses at cliff feet collapsed in a row', () => {
    const { json, houses } = cutWithFootHouses('tel_marum', 6);
    expect(houses.length).toBe(6);
    walkCollapses(json, structuresAt(json, houses));
  }, 120_000);

  it('tel_marum_2 with cut cliffs, its own strongpoints collapsed in a row', () => {
    walkCollapses({ ...(maps.tel_marum_2 as MapJson), land: { cliffs: 'blocks', plants: 'clumps' } }, [0, 4, 7, 10]);
  }, 120_000);

  it('the walk is not vacuous: a house falling at a foot changes the cut rock beside it, and a splice of the house\'s tile alone is wrong', () => {
    const { json, houses } = cutWithFootHouses('tel_marum_3', 8);
    const ids = structuresAt(json, houses);
    let movedRock = 0;
    let wrongAtZero = 0;
    for (const s of ids) {
      const r = rig(json);
      const before = r.build(null);
      r.sim.debugDestroyStructure(s);
      const full = r.build(null);
      const { input } = full.composed;
      const surface = buildTerrainSurface(input);
      const cliff = cliffContext(input, surface);
      expect(cliff).not.toBeNull();
      // Cut tiles whose own vertices differ between the two builds.
      const a = wholeBuilds(before.state).ground;
      const b = wholeBuilds(full.state).ground;
      let moved = false;
      for (let t = 0; t < input.width * input.height && !moved; t++) {
        if (cliff?.mask[t] !== 1) continue;
        const a0 = a.vertexStart[t] as number;
        const b0 = b.vertexStart[t] as number;
        const n = (a.vertexStart[t + 1] as number) - a0;
        if (n !== (b.vertexStart[t + 1] as number) - b0) moved = true;
        for (let i = 0; i < n * 3 && !moved; i++) if (a.mesh.positions[a0 * 3 + i] !== b.mesh.positions[b0 * 3 + i]) moved = true;
      }
      if (moved) movedRock++;
      const changed = changedTerrainTiles(before.state, input, surface) as Uint8Array;
      const tones = rendererOptionsFor(parseMap(json), HIGH, '/').terrainTones;
      const narrow = spliceGround(wholeBuilds(before.state).ground, spliceMask(changed, input.width, input.height, 0), input, tones, BACKGROUND, surface);
      if (meshDiff(narrow.mesh, full.composed.ground) !== null) wrongAtZero++;
    }
    // Measured 2026-12-27: 5 of the 8 move cut rock, and the same 5 are wrong at a reach of 0.
    expect(movedRock).toBeGreaterThanOrEqual(3);
    expect(wrongAtZero).toBeGreaterThanOrEqual(movedRock);
  }, 240_000);
});

// GH-3187: the ground and the scatter are made again on the tiles a fall can reach (`spliceGroundMask`), not on the whole
// margin round it. Held on every building of every map of 48 x 48 tiles as it ships, its land block included: the closer
// splice is the wide one's bytes, and the wide one is a full build's (the walks above).
describe('the closer splice draws what the wide one draws, on every building of every whole-built map', () => {
  const ids = (Object.keys(shipped) as MapId[]).filter((id) => (shipped[id] as MapJson).rows.length <= 48 && parseMap(shipped[id]).structures.length > 0);
  it('covers the maps', () => expect(ids.length).toBeGreaterThan(25));

  it.each(ids)('%s', (id) => {
    const parsed = parseMap(shipped[id]);
    const tones = withLandGround(rendererOptionsFor(parsed, HIGH, '/'), parsed, { preset: 'high' }).options.terrainTones;
    const before = rig(shipped[id] as MapJson, false, parsed).build(null);
    const was = wholeBuilds(before.state);
    // Every building of a map with a block, and one in six of the rest: a fall there is the same rule on the same ground. (All
    // of them were run once, 30 Dec 2026.)
    parsed.structures.forEach((_, s) => {
      if ((shipped[id] as MapJson).land === undefined && s % 6 !== 0) return;
      const r = rig(shipped[id] as MapJson, false, parsed);
      r.sim.debugDestroyStructure(s);
      const { composed, state, rebuiltTiles } = r.build(before);
      const { input } = composed;
      const changed = changedTerrainTiles(before.state, input, state.surface) as Uint8Array;
      const all = spliceMask(changed, input.width, input.height);
      const near = spliceGroundMask(changed, before.state, input, state.surface);
      expect(rebuiltTiles).toBe(near.reduce((a, b) => a + b, 0));
      expect(near.every((v, t) => v <= (all[t] as number) || before.state.round !== null), 'inside the wide one').toBe(true);
      expect(rebuiltTiles).toBeLessThanOrEqual(all.reduce((a, b) => a + b, 0));
      const now = wholeBuilds(state);
      expect(meshDiff(now.ground.mesh, spliceGround(was.ground, all, input, tones, BACKGROUND, state.surface).mesh), `${id} s${s}: ground`).toBeNull();
      expect(meshDiff(now.scatter.mesh, spliceScatter(was.scatter, all, input, tones, BACKGROUND, state.surface, { swardMarks: true }).mesh), `${id} s${s}: scatter`).toBeNull();
    });
  }, 240_000);
});

// GH-3348: the two buildings a shipped mission stands on a road (`data/missions/*.json`, `structures`). Each fall opens a road
// tile again, which used to build the control map whole: 60 ms on Qarn Hadid II, a third of a second on a 124x124 map.
describe('a building on a road falls, and the control map is updated round it to the bytes of a full build', () => {
  it.each([
    ['qarn_hadid_2', 'concrete'],
    ['bir_tarsha_3', 'militia_firing_position'],
  ] as const)('%s: its %s', (id, type) => {
    const mission = Object.values(missions as unknown as Record<string, { map?: { file?: string }; structures?: { type: string; at: [number, number]; size?: [number, number] }[] }>).find((m) => m.map?.file === id && m.structures !== undefined);
    const parsed = parseMap(shipped[id]);
    const onRoad = (mission?.structures ?? []).filter((s) => s.type === type).map((s) => {
      const [w, h] = s.size ?? [1, 1];
      return Array.from({ length: w * h }, (_, i) => (s.at[1] + Math.floor(i / w)) * parsed.width + s.at[0] + (i % w));
    }).find((tiles) => tiles.some((t) => parsed.decor[t] === 1));
    if (onRoad === undefined) throw new Error(`${id}: no ${type} on a road`);
    const r = rig(shipped[id] as MapJson);
    const s = r.sim.addStructure(r.sim.structureTypes.findIndex((t) => t.id === type), onRoad);
    const before = r.build(null).composed.input;
    const map = buildControlMap(before);
    // Before the fall: the input's cover is the sim's own live array.
    const inputs = snapshotControlInputs(before);
    r.sim.debugDestroyStructure(s);
    const after = r.build(null).composed.input;
    const whole = buildControlMap(after);
    expect(bytesDiff(map.b, whole.b), 'the fall gives the road back').toBeGreaterThan(0);
    // Falsify: `d === DECOR_RIDGE` -> `d === DECOR_RIDGE || d === DECOR_ROAD` in `changedControlTiles`.
    const changed = changedControlTiles(inputs, after);
    expect(changed, 'updated in place').not.toBeNull();
    const written = updateControlMapRegion(map, after, changed as Uint8Array);
    expect(bytesDiff(map.a, whole.a) + bytesDiff(map.b, whole.b)).toBe(0);
    expect(written).toBeLessThan((map.width * map.height) / 20);
  }, 30_000);
});

describe('the margins are no wider than the builders read (the falsification, kept)', () => {
  // umm_zeitoun_4's warehouse, structure 1: the witness for both margins,
  // found by sweeping every structure on every shipped map.
  const WITNESS: { id: MapId; structure: number } = { id: 'umm_zeitoun_4', structure: 1 };

  it(`a ground splice at ${SPLICE_RADIUS_TILES - 1} tile(s) draws the wrong ground`, () => {
    const r = rig(WITNESS.id);
    const before = r.build(null);
    r.sim.debugDestroyStructure(WITNESS.structure);
    const full = r.build(null);
    const { input } = full.composed;
    const surface = buildTerrainSurface(input);
    const changed = changedTerrainTiles(before.state, input, surface) as Uint8Array;
    const tones = rendererOptionsFor(parseMap(maps[WITNESS.id]), HIGH, '/').terrainTones;
    const narrow = spliceGround(
      wholeBuilds(before.state).ground,
      spliceMask(changed, input.width, input.height, SPLICE_RADIUS_TILES - 1),
      input,
      tones,
      BACKGROUND,
      surface
    );
    expect(meshDiff(narrow.mesh, full.composed.ground)).not.toBeNull();
  }, 30_000);

  it(`a decor splice at ${DECOR_SPLICE_RADIUS_TILES - 1} tile(s) places the wrong decor`, () => {
    // umm_zeitoun's structure 0: a grass clump member a tile out of the
    // margin, standing on ground the collapse re-shaped.
    const r = rig('umm_zeitoun');
    const before = r.build(null);
    r.sim.debugDestroyStructure(0);
    const full = r.build(null);
    const { input } = full.composed;
    const surface = buildTerrainSurface(input);
    const changed = changedTerrainTiles(before.state, input, surface) as Uint8Array;
    const at = (radius: number) =>
      spliceDecorPlacements(before.state.decorPlacements, spliceMask(changed, input.width, input.height, radius), input, surface)
        .placements;
    expect(at(DECOR_SPLICE_RADIUS_TILES)).toEqual(full.composed.decorPlacements);
    expect(at(DECOR_SPLICE_RADIUS_TILES - 1)).not.toEqual(full.composed.decorPlacements);
  }, 30_000);

  it(`a control-map update at ${CONTROL_SPLICE_MARGIN_TEXELS - 1} texel(s) writes the wrong map`, () => {
    const r = rig(WITNESS.id);
    const before = r.build(null);
    const map = buildControlMap(before.composed.input);
    const inputs = snapshotControlInputs(before.composed.input);
    r.sim.debugDestroyStructure(WITNESS.structure);
    const full = r.build(null);
    const changed = changedControlTiles(inputs, full.composed.input) as Uint8Array;
    const narrow = cloneMap(map);
    updateControlMapRegion(narrow, full.composed.input, changed, CONTROL_SPLICE_MARGIN_TEXELS - 1);
    const fresh = buildControlMap(full.composed.input);
    expect(bytesDiff(narrow.a, fresh.a) + bytesDiff(narrow.b, fresh.b)).toBeGreaterThan(0);
  }, 30_000);
});

// -- The wetland's waterside willow pass (GH-871 P2, Task 6c) -------------

/**
 * A 48x48 wetland: an 8x8 marsh at tiles 20..27 and a two-tile house (`hh`)
 * on its west bank, the inner tile (19, 24) in the ring and the outer one two
 * tiles out. Through the real `Sim`, as the shell collapses it.
 *
 * What this proves, and what it cannot: the spliced placements equal a full
 * build, the `starts` array is the four-pass layout, and the willows really
 * stand on the bank (so the fourth pass ran). It cannot show a splice that
 * skipped pass 3 going red, because no real collapse changes what pass 3
 * emits: a standing house is blocked and its rubble (`rubble_cover` 1 or 2)
 * is cover, so the tile is not plain open ground before OR after, and a
 * fence is drawn out of the terrain's blocked mask (`draw-mask.ts`). The
 * falsifiable splice case is `spliceDecorPlacements` itself, in
 * `decor-place.test.ts`, on a tile that reopens with no rubble.
 */
function wetlandWithHouse(): MapJson {
  const w = 48;
  const rows: string[] = [];
  for (let y = 0; y < w; y++) {
    let line = '';
    for (let x = 0; x < w; x++) {
      if (x >= 20 && x <= 27 && y >= 20 && y <= 27) line += '~';
      else if (y === 24 && (x === 18 || x === 19)) line += 'h';
      else line += '.';
    }
    rows.push(line);
  }
  return { id: 'splice_wetland', name: 'Splice Wetland', width: w, height: w, terrain: 'wetland', rows };
}

describe('a collapse beside the marsh splices the willow pass to the bytes a full rebuild makes', () => {
  it('a house on the bank: the spliced decor equals the full build, four passes of starts', () => {
    const json = wetlandWithHouse();
    expect(parseMap(json).structures.map((s) => s.type)).toEqual(['house']);
    const r = rig(json);
    const before = r.build(null);
    // The wetland path ran: the theme's waterside reached the placer, the marsh
    // laid its reeds, and willows stand on the bank.
    expect(before.composed.input.waterside).toEqual({ tree: 'willow', p: 0.12, reach: 1 });
    expect(before.composed.decorPlacements.filter((p) => p.family === 'reed').length).toBeGreaterThan(30);
    expect(before.composed.decorPlacements.filter((p) => p.family === 'willow').length).toBeGreaterThan(0);
    expect(before.state.decorPlacements.starts.length).toBe(4 * (48 * 48 + 1));

    expect(r.sim.structures.alive[0]).toBe(1);
    r.sim.debugDestroyStructure(0);
    const spliced = r.build(before);
    const full = r.build(null);
    expect(spliced.rebuiltTiles).toBeGreaterThan(0);
    expect(spliced.rebuiltTiles).toBeLessThan((48 * 48) / 10);
    expect(spliced.composed.decorPlacements).toEqual(full.composed.decorPlacements);
    expect(Array.from(spliced.state.decorPlacements.starts)).toEqual(Array.from(full.state.decorPlacements.starts));
    const prevObjects = new Set(before.composed.decorPlacements);
    const reused = spliced.composed.decorPlacements.filter((p) => prevObjects.has(p)).length;
    expect(reused).toBeGreaterThan(spliced.composed.decorPlacements.length * 0.8);
    expect(reused).toBeLessThan(spliced.composed.decorPlacements.length);
  }, 30_000);
});

// -- Control C, the wet bake (GH-871 P4, Task 3) ---------------------------

/**
 * Ein Qasab under rain: every structure collapsed on its own, the control map
 * spliced against a full wet build, to the byte in A, B AND C.
 *
 * C reads the drawn surface (the puddle rule is a slope and a level), so a
 * collapse reaches it further than A and B: a tile whose smoothing field
 * changed moves the normal at every texel two tiles out (a Catmull-Rom sample
 * reads columns -2..+2), `WET_SPLICE_MARGIN_TEXELS` = 16. Swept once over
 * every structure of Ein Qasab (2026-10-30): see the numbers in the last test.
 */
function wetWalk(structures: readonly number[]): { collapses: number; surfaceTiles: number; differing: number } {
  let collapses = 0;
  let surfaceTiles = 0;
  let differing = 0;
  for (const s of structures) {
    const r = rig('ein_qasab', true);
    const before = r.build(null);
    const map = buildControlMap(before.composed.input, before.state.surface);
    expect(map.c, 'C is allocated under rain').not.toBeNull();
    const inputs = snapshotControlInputs(before.composed.input, before.state.surface);
    expect(r.sim.structures.alive[s], `structure ${s} is standing before the shot`).toBe(1);
    r.sim.debugDestroyStructure(s);
    const full = r.build(null);
    const changed = changedControlTiles(inputs, full.composed.input, full.state.surface);
    collapses++;
    if (changed === null) {
      differing++; // a full build was demanded: nothing to splice, nothing to compare
      continue;
    }
    for (let t = 0; t < changed.length; t++) if ((changed[t] & 2) !== 0) surfaceTiles++;
    updateControlMapRegion(map, full.composed.input, changed, undefined, full.state.surface);
    const fresh = buildControlMap(full.composed.input, full.state.surface);
    const c = map.c as Uint8Array;
    const d =
      bytesDiff(map.a, fresh.a) + bytesDiff(map.b, fresh.b) + bytesDiff(c, fresh.c as Uint8Array);
    if (d > 0) differing++;
  }
  return { collapses, surfaceTiles, differing };
}

describe('a collapse on Ein Qasab splices control C to the bytes a full wet build makes', () => {
  const count = parseMap(maps.ein_qasab).structures.length;
  const all = Array.from({ length: count }, (_, i) => i);

  it('has structures to collapse', () => {
    expect(count).toBeGreaterThanOrEqual(8);
  });

  it('every single-structure collapse, spliced, equals the full build in A, B and C', () => {
    const r = wetWalk(all);
    expect(r.collapses).toBe(count);
    expect(r.differing).toBe(0);
  }, 240_000);

  it('the margin is the stencil bound: 16 texels, two tiles of Catmull-Rom', () => {
    expect(WET_SPLICE_MARGIN_TEXELS).toBe(16);
  });
});

/**
 * The wet margin's falsification lives in `control-map.test.ts` (a road beside
 * a constructed hump). It cannot live here any more: with no puddles on open
 * ground (the lead's S-L1 ruling) the only C bytes a surface change can move
 * are a road's rut band, and neither Ein Qasab's collapses nor
 * umm_zeitoun_4's warehouse (structure 1: 11 surface tiles) sit near one.
 * What this keeps: a relief map compiled wet, collapsed, splices to the bytes
 * of a full build at the shipped margin.
 */
describe('a warehouse collapse on a relief map splices C to the full build at the shipped margin', () => {
  // A SMOKE test, not a falsification: this collapse is nowhere near a road, so
  // it moves no byte of C (the margin's falsification is in control-map.test.ts).
  // It proves the splice path runs on a wet relief map and that C, which holds
  // real road puddles here, comes out of it equal to a full build.
  it('umm_zeitoun_4, structure 1: splice smoke test, C equals the full build', () => {
    const r = rig('umm_zeitoun_4', true);
    const before = r.build(null);
    const map = buildControlMap(before.composed.input, before.state.surface);
    const inputs = snapshotControlInputs(before.composed.input, before.state.surface);
    r.sim.debugDestroyStructure(1);
    const full = r.build(null);
    const changed = changedControlTiles(inputs, full.composed.input, full.state.surface) as Uint8Array;
    let surfaceTiles = 0;
    for (const v of changed) if ((v & 2) !== 0) surfaceTiles++;
    expect(surfaceTiles, 'the warehouse reflows the smoothing field').toBeGreaterThan(5);
    updateControlMapRegion(map, full.composed.input, changed, undefined, full.state.surface);
    const fresh = buildControlMap(full.composed.input, full.state.surface);
    let puddleBytes = 0;
    for (let o = 1; o < (fresh.c as Uint8Array).length; o += 4) if ((fresh.c as Uint8Array)[o] >= 128) puddleBytes++;
    expect(puddleBytes, 'C is built and holds road puddles, so the comparison is not of two empty maps').toBeGreaterThan(0);
    expect(bytesDiff(map.c as Uint8Array, fresh.c as Uint8Array)).toBe(0);
  }, 60_000);
});
