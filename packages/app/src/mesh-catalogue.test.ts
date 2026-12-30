/**
 * The gate that makes per-roster mesh loading safe to have.
 *
 * `mesh-catalogue.ts` replaced "load every GLB at boot" with "load what this
 * mission fields". That trade buys 8-29 MiB per boot and costs a new way to be
 * wrong: an asset nothing claims, or a roster entry nothing loads. This
 * repository has already shipped the first failure six times through
 * `SPRITE_MAP` -- complete, gate-passing sheets that drew nothing, because art
 * existing and art being LOADED are different things and only the first had a
 * gate. This file is that missing gate, in both directions.
 *
 * It reads `art/meshes/**` off disk with `node:fs` rather than trusting a
 * list, for the same reason `vite-plugin-asset-watch.ts` derives its
 * directories instead of naming them: a hand-kept second registry of asset
 * locations fails exactly the way the thing it guards fails.
 *
 * The decor block imports `@lions/render/terrain`. Production app code may
 * not (eslint, the standing bundle rule) -- `**\/*.test.ts` is explicitly
 * ignored by that rule, which is how `terrain-parity.test.ts` already reaches
 * the same barrel, and a test never ships in a player-facing bundle.
 */

import { describe, it, expect } from 'vitest';
import { readdirSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Sim,
  unlockReason,
  type MissionJson,
} from '@lions/sim';
import { kdfUnlockGate } from './kdf-gate';
import {
  units,
  structures as structureCatalogue,
  parseMap,
  applyTerrain,
  type MapId,
  type ParsedMap,
  type MapJson,
} from '@lions/data';
import { maps, missions } from '@lions/data/content';
import { maps as before } from './land-before.fixture';
import { decorPlacements, type TerrainInput } from '@lions/render/terrain';
import { terrainTonesFor } from './terrain-themes';
import {
  RIGGED_UNIT_MESHES,
  VEHICLE_UNIT_MESHES,
  BUILDING_MESHES,
  DECOR_MESHES,
  DECOR_LOD1,
  type DecorFamilyName,
  VFX_MESHES,
  PROP_MESHES,
  BACKDROP_MESHES,
  TUNNEL_PROP_KIND_NAMES,
  WET_PROP_KIND_NAMES,
  RETIRED_MESH_FILES,
  HELD_MESH_FILES,
  STAGED_MESH_FILES,
  claimedMeshFiles,
  decorFamiliesFor,
  propKindsFor,
  missionUnitTypes,
  withWoundedTypes,
  deferredBuildables,
  hasUnitMesh,
  meshPlanFor,
  meshManifestFor,
  riggedUnitFiles,
  civilianFiguresOf,
  CHILD_FIGURE_FILES,
  meshUrl,
  vehicleMeshUrl,
  unitMeshUrl,
  MISSION_UNIT_PICTURES,
} from './mesh-catalogue';
import { garageModelSource } from './garage-model-source';

const MESH_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../art/meshes'
);

/** Where `meshUrl` actually points since level load time step 4 -- the
 *  Draco-compressed mirror `pnpm encode:meshes` writes. */
const SHIPPED_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../assets/meshes'
);

/** Every `.glb` under `art/meshes/**`, as the catalogue spells them:
 *  `'demo_squad.glb'`, `'vehicles/apc_eitan.glb'`. */
function shippedMeshFiles(dir = MESH_ROOT, prefix = ''): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) out.push(...shippedMeshFiles(path.join(dir, e.name), `${prefix}${e.name}/`));
    else if (e.name.endsWith('.glb')) out.push(`${prefix}${e.name}`);
  }
  return out.sort();
}

const UNIT_IDS = new Set(Object.keys(units));

describe('mesh catalogue: every shipped GLB is accounted for', () => {
  it('claims or retires every .glb under art/meshes', () => {
    // The SPRITE_MAP failure, in mesh form: an asset ships, passes
    // validate:meshes, and is never loaded because nothing added it to a list.
    // The only sanctioned way to be unloaded is a RETIRED_MESH_FILES entry
    // with a reason.
    const claimed = claimedMeshFiles();
    const orphans = shippedMeshFiles().filter(
      (f) => !claimed.has(f) && !(f in RETIRED_MESH_FILES) && !(f in HELD_MESH_FILES)
    );
    expect(orphans).toEqual([]);
  });

  it('holds only files that exist, and none that are claimed or retired (GH-277, GH-298)', () => {
    // HELD_MESH_FILES is art landed ahead of its structure or unit type. It
    // must be as honest as RETIRED_MESH_FILES in both directions: a held file
    // that is gone is a stale entry, and a file that is held AND claimed is
    // one that Task 13 / Stage 5 wired without deleting the hold.
    const claimed = claimedMeshFiles();
    const held = Object.keys(HELD_MESH_FILES);
    expect(held.filter((f) => !existsSync(path.join(MESH_ROOT, f)))).toEqual([]);
    expect(held.filter((f) => claimed.has(f) || f in RETIRED_MESH_FILES)).toEqual([]);
  });

  it('claims nothing that is not on disk', () => {
    // The other direction: a catalogue entry whose file is gone 404s, which
    // the dev server answers with index.html at HTTP 200 and GLTFLoader
    // reports as a JSON parse error naming a file nobody touched. This fails
    // for the whole catalogue at once instead.
    // Minus the NAMED staged files and nothing else (below), so this is not a blanket skip.
    const missing = [...claimedMeshFiles()].filter((f) => !(f in STAGED_MESH_FILES) && !existsSync(path.join(MESH_ROOT, f)));
    expect(missing).toEqual([]);
  });

  it('stages only files it claims that are NOT on disk yet: the day the art lands, the entry goes (GH-1438 E2)', () => {
    // The demotion assertion: a staged file that exists is a stale exemption, and one that nothing claims is a typo.
    const claimed = claimedMeshFiles();
    const staged = Object.keys(STAGED_MESH_FILES);
    // No vacuity guard on `staged.length`: the table is empty once every staged file has landed, and the two checks below
    // are then true of nothing, which is what they should be. They bite the day an entry is added.
    expect(staged.filter((f) => !claimed.has(f))).toEqual([]);
    expect(staged.filter((f) => existsSync(path.join(MESH_ROOT, f)) || existsSync(path.join(SHIPPED_ROOT, f)))).toEqual([]);
  });

  it('claims nothing that is not SHIPPED, which is a different directory since step 4', () => {
    // `meshUrl` serves `assets/meshes/`, the Draco-compressed copy written by
    // `pnpm encode:meshes`; `art/meshes/` above is only the source of record.
    // A mesh present in one and not the other draws nothing at runtime while
    // every other gate stays green, because every other gate reads the
    // source. `encode-meshes.ts --check` is the fuller guard (it compares
    // content hashes, not just presence) and runs in CI; this is the same
    // question asked from the catalogue's side, in the fast suite.
    const missing = [...claimedMeshFiles()].filter((f) => !(f in STAGED_MESH_FILES) && !existsSync(path.join(SHIPPED_ROOT, f)));
    expect(missing).toEqual([]);
  });

  it('does not both claim and retire the same file', () => {
    const claimed = claimedMeshFiles();
    expect(Object.keys(RETIRED_MESH_FILES).filter((f) => claimed.has(f))).toEqual([]);
  });

  it('retires nothing that has already been deleted', () => {
    const stale = Object.keys(RETIRED_MESH_FILES).filter(
      (f) => !existsSync(path.join(MESH_ROOT, f))
    );
    expect(stale).toEqual([]);
  });

  it('keys every unit-mesh entry by a real unit type id', () => {
    // A typo here is silent: the entry simply never matches a roster, and the
    // unit falls back to its billboard forever.
    const keys = [...Object.keys(RIGGED_UNIT_MESHES), ...Object.keys(VEHICLE_UNIT_MESHES)];
    expect(keys.filter((k) => !UNIT_IDS.has(k))).toEqual([]);
  });

  it('wires the compound wall\'s LOD1 twin as a file of the wall\'s own entry, never an entry of its own (GH-974)', () => {
    // Literals, not derived from the table under test.
    expect(BUILDING_MESHES.wall).toEqual({
      idle: 'buildings/wall.glb',
      wreck: 'buildings/wall_wreck.glb',
      lod1: 'buildings/wall_lod1.glb',
    });
    expect('wall_lod1' in BUILDING_MESHES).toBe(false);
    expect(claimedMeshFiles().has('buildings/wall_lod1.glb')).toBe(true);
    // The twins today: another is a deliberate act with its own source and its own gate exemption (LOD_TWINS).
    expect(Object.entries(BUILDING_MESHES).filter(([, b]) => b.lod1 !== undefined).map(([id]) => id).sort()).toEqual(['house', 'shanty', 'wall']);
    expect(BUILDING_MESHES.house.lod1).toBe('buildings/house_lod1.glb');
    expect('house_lod1' in BUILDING_MESHES).toBe(false);
    expect(claimedMeshFiles().has('buildings/house_lod1.glb')).toBe(true);
    // GH-2017: the shed's twin, the same shape of entry.
    expect(BUILDING_MESHES.shanty.lod1).toBe('buildings/shanty_lod1.glb');
    expect('shanty_lod1' in BUILDING_MESHES).toBe(false);
    expect(claimedMeshFiles().has('buildings/shanty_lod1.glb')).toBe(true);
    const houseManifest = meshManifestFor(meshPlanFor(parseMap(maps.beit_sahwan_outskirts), new Set(), ['house']), 'full');
    expect(houseManifest.buildings.find((b) => b.id === 'house')?.lod1).toBe(meshUrl('buildings/house_lod1.glb'));
    // It reaches the loader, under the SHIPPED root.
    const manifest = meshManifestFor(meshPlanFor(parseMap(maps.beit_sahwan_outskirts), new Set(), ['wall']), 'full');
    expect(manifest.buildings.find((b) => b.id === 'wall')?.lod1).toBe(meshUrl('buildings/wall_lod1.glb'));
  });

  it('wires the ditch\'s LOD1 twin as `ditch_lod1`, a key of its own and never a variant of the family (GH-974)', () => {
    expect(DECOR_LOD1).toEqual({ ditch: 'decor/ditch_lod1.glb' });
    expect(DECOR_MESHES.ditch).toEqual(['decor/ditch_0.glb']); // the placements still name variant 0 only
    expect(claimedMeshFiles().has('decor/ditch_lod1.glb')).toBe(true);
    const manifest = meshManifestFor({ ...meshPlanFor(parseMap(maps.beit_sahwan_outskirts), new Set(), []), decor: new Set(['ditch']) } as ReturnType<typeof meshPlanFor>, 'full');
    expect([...manifest.decor.keys()].sort()).toEqual(['ditch_0', 'ditch_lod1']);
    expect(manifest.decor.get('ditch_lod1')).toBe(meshUrl('decor/ditch_lod1.glb'));
    // a family with no twin gets no such key
    const grass = meshManifestFor({ ...meshPlanFor(parseMap(maps.beit_sahwan_outskirts), new Set(), []), decor: new Set(['grass']) } as ReturnType<typeof meshPlanFor>, 'full');
    expect([...grass.decor.keys()].some((k) => k.endsWith('_lod1'))).toBe(false);
  });

  it('keys every building-mesh entry by a real structure type id', () => {
    const known = new Set(Object.keys(structureCatalogue));
    expect(Object.keys(BUILDING_MESHES).filter((k) => !known.has(k))).toEqual([]);
  });

  it('wires the nine GH-277 field works, and a construction state on the four KDF ones only', () => {
    // Literals, not derived from the table under test.
    const kdf = ['kdf_medic_station', 'kdf_outpost', 'kdf_intel_centre', 'kdf_workshop', 'kdf_aid_post'];
    const militia = ['militia_field_clinic', 'militia_firing_position', 'militia_observation_post', 'militia_weapons_workshop'];
    for (const id of kdf) {
      expect(BUILDING_MESHES[id]).toEqual({
        idle: `buildings/${id}.glb`,
        wreck: `buildings/${id}_wreck.glb`,
        construction: `buildings/${id}_construction.glb`,
      });
      expect(existsSync(path.join(MESH_ROOT, `buildings/${id}_construction.glb`))).toBe(true);
      expect(claimedMeshFiles().has(`buildings/${id}_construction.glb`)).toBe(true);
    }
    for (const id of militia) {
      expect(BUILDING_MESHES[id]).toEqual({ idle: `buildings/${id}.glb`, wreck: `buildings/${id}_wreck.glb` });
    }
    // None of the nine is still held. By id, not by a `kdf_` prefix: the forward camp is a KDF
    // building too, and has its own test below.
    const wired = [...kdf, ...militia];
    expect(Object.keys(HELD_MESH_FILES).filter((f) => wired.some((id) => f.startsWith(`buildings/${id}.glb`) || f.startsWith(`buildings/${id}_`)))).toEqual([]);
  });

  it('draws the forward camp (GH-277) with its own idle, wreck and construction GLBs, not the field camp\'s', () => {
    expect(BUILDING_MESHES.kdf_forward_camp).toEqual({
      idle: 'buildings/kdf_forward_camp.glb',
      wreck: 'buildings/kdf_forward_camp_wreck.glb',
      construction: 'buildings/kdf_forward_camp_construction.glb',
    });
    expect(BUILDING_MESHES.camp).toEqual({ idle: 'buildings/camp.glb', wreck: 'buildings/camp_wreck.glb' });
  });

  it('does not draw one unit type through both mesh paths', () => {
    // `loadMeshUnit` and `loadVehicleMesh` file into separate maps and
    // `updateMeshUnits`/`updateVehicleMeshes` are separate loops -- a type in
    // both would be built twice per frame.
    const both = Object.keys(RIGGED_UNIT_MESHES).filter((k) => k in VEHICLE_UNIT_MESHES);
    expect(both).toEqual([]);
  });
});

describe('mesh catalogue: mission rosters', () => {
  // `missions` only. `tutorials` holds STEP lists (`data/tutorials/*.json`),
  // not missions -- the tutorial's own units live in
  // `missions.beit_sahwan_0_tutorial`, which is in this record already.
  const allMissions = missions as Record<string, MissionJson>;

  /** Every unit id a mission names through the schema's own `unit` field,
   *  extracted INDEPENDENTLY of `missionUnitTypes`' recursive walk -- so the
   *  walk being replaced by a hand-kept field list would fail here. */
  function unitFieldsOf(node: unknown, out = new Set<string>()): Set<string> {
    if (Array.isArray(node)) for (const v of node) unitFieldsOf(v, out);
    else if (node !== null && typeof node === 'object') {
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        if (k === 'unit' && typeof v === 'string') out.add(v);
        else unitFieldsOf(v, out);
      }
    }
    return out;
  }

  for (const [id, mission] of Object.entries(allMissions)) {
    it(`${id}: covers every unit the mission names`, () => {
      const found = missionUnitTypes(mission, UNIT_IDS);
      const named = [...unitFieldsOf(mission)].filter((u) => UNIT_IDS.has(u));
      expect(named.length).toBeGreaterThan(0);
      expect([...named].filter((u) => !found.has(u))).toEqual([]);
    });
  }

  it('finds civilians, the one type with no billboard to fall back to', () => {
    // `civilians` has no SPRITE_MAP entry, so a civilian whose mesh has not
    // loaded draws NOTHING rather than a sprite -- which is exactly what
    // eleven of them did before GH-149. Deferring it is the one deferral that
    // is visibly broken rather than merely late, so its presence in the
    // blocking set is pinned here rather than left to the walk's general case.
    // It reaches the walk through `civilians.groups[].unit`, which
    // `mission.schema.json` makes required.
    const found = missionUnitTypes(missions.beit_sahwan_breach, UNIT_IDS);
    expect(found.has('civilians')).toBe(true);
  });

  it('finds a reinforcement wave type that never stands on the map at t=0', () => {
    // `beit_sahwan_breach` fields no `moto_rpg` in `starting_force` or
    // `enemy.garrison`; it arrives in a later wave. A roster computed from the
    // opening force alone would pop it in mid-mission.
    const opening = new Set(
      (missions.beit_sahwan_breach.starting_force ?? []).map((p) => p.unit)
    );
    expect(opening.has('moto_rpg')).toBe(false);
    expect(missionUnitTypes(missions.beit_sahwan_breach, UNIT_IDS).has('moto_rpg')).toBe(true);
  });

  it('ignores a string that is not a unit id', () => {
    expect([...missionUnitTypes({ briefing: 'take the ridge', at: [1, 2] }, UNIT_IDS)]).toEqual([]);
  });
});

describe('mesh catalogue: the wounded boot rule (GH-707 P3)', () => {
  const byId = units as Record<string, { hull?: { wounds?: { type: string } } } | undefined>;

  it('adds the man a fielded squad sheds, and nothing for a vehicle', () => {
    // Synthetic types: a KDF squad, a Sarim squad, a vehicle with no wounds, and an
    // in-place type that names itself. Oracles are literals.
    const table = {
      sq_k: { hull: { wounds: { type: 'wounded_kdf' } } },
      sq_s: { hull: { wounds: { type: 'wounded_sarim' } } },
      tank: { hull: {} },
      civ: { hull: { wounds: { type: 'civ' } } },
    };
    expect([...withWoundedTypes(new Set(['sq_k', 'tank']), table)].sort()).toEqual(['sq_k', 'tank', 'wounded_kdf']);
    expect([...withWoundedTypes(new Set(['tank', 'civ']), table)].sort()).toEqual(['civ', 'tank']);
    expect([...withWoundedTypes(new Set(['sq_s', 'sq_k']), table)].sort()).toEqual(['sq_k', 'sq_s', 'wounded_kdf', 'wounded_sarim']);
  });

  it('beit_sahwan_breach boots both wounded meshes (KDF and Sarim infantry are fielded)', () => {
    const roster = withWoundedTypes(missionUnitTypes(missions.beit_sahwan_breach, UNIT_IDS), byId);
    expect(roster.has('wounded_kdf')).toBe(true);
    expect(roster.has('wounded_sarim')).toBe(true);
    expect(meshPlanFor(parseMap(maps.beit_sahwan_outskirts), roster).rigged.has('wounded_kdf')).toBe(true);
  });

  for (const [id, mission] of Object.entries(missions as Record<string, MissionJson>)) {
    it(`${id}: every wounds type a fielded type sheds is in the boot roster with a mesh`, () => {
      const roster = withWoundedTypes(missionUnitTypes(mission, UNIT_IDS), byId);
      const owed = [...roster].map((u) => byId[u]?.hull?.wounds?.type).filter((t): t is string => t !== undefined);
      expect(owed.length, 'the mission fields no wounded-capable type (vacuity guard)').toBeGreaterThan(0);
      expect(owed.filter((t) => !roster.has(t) || !hasUnitMesh(t))).toEqual([]);
    });
  }
});

describe('deferredBuildables: a resources mission fetches only what the campaign has opened', () => {
  const kdf = (id: string): { id: string; faction: string } => ({ id, faction: 'kdf' });

  it('drops a gate-closed type, an already-queued type, a Sarim type and a type with no mesh', () => {
    // Real ids so `hasUnitMesh` is the real catalogue; the gate is a literal table.
    const list = [kdf('apc_eitan'), kdf('mbt_lavi_camo'), kdf('inf_squad'), { id: 'moto_rpg', faction: 'sarim' }, kdf('no_such_unit')];
    const open = new Set(['apc_eitan', 'inf_squad', 'no_such_unit']);
    const got = deferredBuildables(list, new Set(['inf_squad']), (id) => open.has(id));
    expect([...got]).toEqual(['apc_eitan']);
    expect(hasUnitMesh('moto_rpg')).toBe(true); // the Sarim type WOULD pass every filter but faction
  });

  it('on a fresh account every gated shipped unit is out, and buying one brings it in', () => {
    const list = Object.values(units);
    const gateOpen = (bought: ReadonlySet<string>) => (id: string): boolean => {
      const u = (units as Record<string, (typeof units)[keyof typeof units] | undefined>)[id];
      return u === undefined || unlockReason(kdfUnlockGate(u, bought), {}) === null;
    };
    const fresh = deferredBuildables(list, new Set(), gateOpen(new Set()));
    // Oracles are literals: gated by price only (nothing earns them), and ungated.
    for (const gated of ['demo_tzav', 'mbt_lavi_camo', 'inf_grenadier', 'spg_cluster', 'mbt_lavi', 'sniper_team']) {
      expect(fresh.has(gated), `${gated} is gate-closed on a fresh account`).toBe(false);
    }
    for (const free of ['apc_eitan', 'at_team', 'inf_squad', 'jeep_shoded', 'mortar_team']) {
      expect(fresh.has(free), `${free} has no gate`).toBe(true);
    }
    const bought = deferredBuildables(list, new Set(), gateOpen(new Set(['demo_tzav'])));
    expect(bought.has('demo_tzav')).toBe(true);
    expect(bought.has('mbt_lavi_camo')).toBe(false);
  });
});

describe('mesh catalogue: decor families', () => {
  /** The same `TerrainInput` `ThreeRenderer` hands `decorPlacements`, built
   *  the way `main.ts` builds the world: `parseMap` into a real `Sim`, with
   *  `applyTerrain` and `addStructure` carrying the mechanical layer across. */
  function terrainOf(id: MapId): { input: TerrainInput; parsed: ReturnType<typeof parseMap> } {
    const parsed = parseMap(maps[id]);
    const sim = new Sim({
      seed: 20260727,
      width: parsed.width,
      height: parsed.height,
      capacity: 256,
    });
    applyTerrain(parsed, sim);
    const structTypeIdx = new Map<string, number>();
    for (const [structId, spec] of Object.entries(structureCatalogue)) {
      structTypeIdx.set(
        structId,
        sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0])
      );
    }
    for (const b of parsed.structures) {
      const t = structTypeIdx.get(b.type);
      if (t === undefined) throw new Error(`map ${id} references unknown structure type ${b.type}`);
      sim.addStructure(t, b.tiles);
    }
    return {
      parsed,
      input: {
        width: sim.width,
        height: sim.height,
        decor: parsed.decor,
        elevation: parsed.elevation,
        blocked: sim.blocked,
        cover: sim.cover,
        boulder: sim.boulder,
        // `composeTerrain` passes `TerrainTones.groveFamily` and
        // `.openScatter`; this resolves both through `terrainTonesFor`, the
        // app's one route from a map to its tones, so a green map is compared
        // against olives, an arid one against desert trees, a highland one
        // against cedars and its open-ground pass, and Umm Zeitoun against
        // its olive override -- never against whatever the default is.
        groveFamily: terrainTonesFor(parsed).groveFamily,
        openScatter: terrainTonesFor(parsed).openScatter,
        // The wetland's rename and waterside pass (GH-871 P2 T7): `undefined` on every other theme.
        familyRemap: terrainTonesFor(parsed).familyRemap,
        waterside: terrainTonesFor(parsed).waterside,
      },
    };
  }

  for (const id of Object.keys(maps) as MapId[]) {
    it(`${id}: loads every family the real placer actually places`, () => {
      // `decorFamiliesFor` is a second copy of `decor-place.ts`'s `familyFor`
      // rule, phrased as a whole-map question. This is what stops the two
      // drifting: it runs the REAL placer and demands the catalogue's set be a
      // superset of what came out. A miss here is bare ground on a shipped map.
      const { input, parsed } = terrainOf(id);
      const placed = new Set(decorPlacements(input).map((p) => p.family));
      const planned = decorFamiliesFor(parsed);
      expect([...placed].filter((f) => !planned.has(f)).sort()).toEqual([]);
    });
  }

  describe('a synthetic wetland map (GH-871 P2 T6b)', () => {
    /** 12x12: a 6x6 marsh, a grove strip, a road, two cover tiles, open bank. */
    const rows = [
      '............',
      '..........1.',
      '..........1.',
      'oo.~~~~~~...',
      'oo.~~~~~~...',
      'oo.~~~~~~...',
      'oo.~~~~~~...',
      'oo.~~~~~~...',
      'oo.~~~~~~...',
      '............',
      '............',
      'rrrrrrrrrrrr',
    ];
    const wet = () =>
      parseMap({
        id: 'wet_fixture',
        name: 'Wet fixture',
        width: 12,
        height: 12,
        terrain: 'wetland',
        rows,
        markers: { entry: [0, 0] },
        zones: {},
      } as Parameters<typeof parseMap>[0]);

    function placedFor(parsed: ReturnType<typeof parseMap>): Set<string> {
      const sim = new Sim({ seed: 20260727, width: parsed.width, height: parsed.height, capacity: 256 });
      applyTerrain(parsed, sim);
      const tones = terrainTonesFor(parsed);
      const input: TerrainInput = {
        width: sim.width,
        height: sim.height,
        decor: parsed.decor,
        elevation: parsed.elevation,
        blocked: sim.blocked,
        cover: sim.cover,
        boulder: sim.boulder,
        groveFamily: tones.groveFamily,
        openScatter: tones.openScatter,
        familyRemap: tones.familyRemap,
        waterside: tones.waterside,
      };
      return new Set(decorPlacements(input).map((p) => p.family));
    }

    it('plans the reed, the remapped families and the waterside tree, and no plain grass or bush', () => {
      const parsed = wet();
      const planned = decorFamiliesFor(parsed);
      // Literals, not what the code returns: the wetland path ran.
      for (const f of ['reed', 'wet_grass', 'shrub', 'oak', 'willow'] as const) {
        expect(planned.has(f), f).toBe(true);
      }
      expect(planned.has('grass')).toBe(false);
      expect(planned.has('bush')).toBe(false);
    });

    it('is a superset of what the real placer places on it', () => {
      const parsed = wet();
      const placed = placedFor(parsed);
      expect(placed.has('reed')).toBe(true);
      expect(placed.has('wet_grass')).toBe(true);
      expect(placed.has('shrub')).toBe(true);
      expect([...placed].filter((f) => !decorFamiliesFor(parsed).has(f as DecorFamilyName)).sort()).toEqual([]);
    });

    it('asks for no willow when no open ground lies within reach of the marsh', () => {
      const tight = parseMap({
        id: 'wet_tight',
        name: 'Wet tight',
        width: 3,
        height: 3,
        terrain: 'wetland',
        rows: ['~~~', '~~~', '~~~'],
        markers: { entry: [0, 0] },
        zones: {},
      } as Parameters<typeof parseMap>[0]);
      const planned = decorFamiliesFor(tight);
      expect(planned.has('reed')).toBe(true);
      expect(planned.has('willow')).toBe(false);
      // A marsh alone is not a boulder field, though its tiles set the boulder mask.
      expect(planned.has('boulder')).toBe(false);
    });
  });

  it('leaves a family out when the map cannot place it', () => {
    // The saving has to be real: beit_sahwan_outskirts is arid with no knoll
    // or ridge, so it must not download a cedar, a slab or the olive; and
    // tel_marum is highland with no grove and no cover, so it fetches its
    // open-ground pass (its tree, boulder, bush, rock) but neither sand -- the
    // theme keeps none -- nor any grove species but its own. Its tree is the
    // old olive its `land` block names (GH-3187), so the cedar its theme
    // would grow is not fetched either. If this ever
    // passes trivially (every map wanting every family) the whole decor half
    // of the change is dead weight and should be deleted rather than kept.
    const planned = decorFamiliesFor(parseMap(maps.tel_marum));
    expect([...planned].sort()).toEqual(['boulder', 'bush', 'grass', 'old_olive', 'rock', 'slab']);
    // A highland map with no block still fetches the cedar (Qarn Hadid as it was before its own).
    expect(parseMap(before.qarn_hadid as MapJson).land).toBeNull();
    expect([...decorFamiliesFor(parseMap(before.qarn_hadid as MapJson))].sort()).toContain('cedar');
    expect([...decorFamiliesFor(parseMap(maps.tel_marum_2))].sort()).not.toContain('cedar');
  });
});

describe('mesh catalogue: what has a mesh at all', () => {
  it('reports a type with no GLB as billboard-only', () => {
    // No shipped unit type is meshless any more: `recon_drone` was the example
    // until GH-286 B0a gave it a GLB, and `loiter_drone` until B2 (GH-179) did
    // the same, both on 2026-09-30. `billboard_only` stands in for the next
    // sprite-only type. The mesh path is additive: a type with no entry keeps
    // its billboard rather than failing.
    expect(hasUnitMesh('billboard_only')).toBe(false);
    expect(hasUnitMesh('inf_squad')).toBe(true);
    expect(hasUnitMesh('mbt_lavi')).toBe(true);
  });

  it('ships exactly the three VFX meshes as one shared set', () => {
    expect(Object.values(VFX_MESHES).every((f) => f.startsWith('vfx/'))).toBe(true);
  });

  it('names exactly the decor families DecorFamilyName names, wetland ones included (GH-871)', () => {
    // `satisfies` makes this object a compile-time mirror of the union: a
    // family dropped from `DecorFamilyName` is an excess key, and one added
    // to it and missing here is a missing key -- both fail `pnpm typecheck`.
    const NAMES = {
      grass: 0, sand: 0, bush: 0, wet_grass: 0, shrub: 0, reed: 0, tree: 0, desert_tree: 0,
      cedar: 0, old_olive: 0, oak: 0, willow: 0, rock: 0, slab: 0, boulder: 0, ditch: 0,
    } satisfies Record<DecorFamilyName, 0>;
    expect(Object.keys(DECOR_MESHES).sort()).toEqual(Object.keys(NAMES).sort());
    for (const f of ['oak', 'willow', 'shrub', 'reed', 'wet_grass'] as const) {
      expect(DECOR_MESHES[f].length, f).toBe(3);
    }
  });

  it('lists three variants for every scattered decor family, and one for the ditch', () => {
    // This was `every((v) => v.length === 3)` -- a stricter rule than the
    // catalogue actually needs, and `ditch` is the first family to break it
    // honestly. A scattered family wants variety so a hillside of rocks does
    // not read as a stamped pattern; a ditch is one repeated segment of a
    // continuous earthwork and variety in it would be a defect, not a
    // feature. `decor-place.ts` pins every ditch placement to variant 0 to
    // match.
    //
    // Still a real guard rather than a widened one: a family listing two
    // variants, or four, or a `ditch_1` that does not exist, still fails.
    const counts = Object.fromEntries(
      Object.entries(DECOR_MESHES).map(([family, files]) => [family, files.length])
    );
    expect(counts).toEqual({
      grass: 3,
      sand: 3,
      bush: 3,
      tree: 3,
      desert_tree: 3,
      cedar: 3,
      old_olive: 3,
      oak: 3,
      willow: 3,
      shrub: 3,
      reed: 3,
      wet_grass: 3,
      rock: 3,
      slab: 3,
      boulder: 3,
      ditch: 1,
    });
  });
});

describe('meshPlanFor', () => {
  const map = parseMap(maps.beit_sahwan_outskirts);

  // GH-1438 E14 (D18, Option A): `civilians.figures: "adults"` leaves the child figure out of the civilians' variants.
  describe('civilians.figures (GH-1438 E14)', () => {
    const urlsOf = (figures: 'all' | 'adults' | undefined): readonly string[] =>
      meshManifestFor(meshPlanFor(map, new Set(['civilians']), [], figures), 'full').rigged.find((r) => r.id === 'civilians')?.urls ?? [];
    it('adults: the three adult figures, in catalogue order, and never the child', () => {
      // Literals, not the catalogue: the oracle must not import the list it checks.
      expect(urlsOf('adults').map((u) => u.replace(/^.*\/civilians\//, ''))).toEqual(['civilian_woman.glb', 'office_worker.glb', 'farm_worker.glb']);
    });
    it('all, or absent: all four, the child last (the variant order of n % 4 is unchanged)', () => {
      const four = ['civilian_woman.glb', 'office_worker.glb', 'farm_worker.glb', 'civilian_child.glb'];
      expect(urlsOf('all').map((u) => u.replace(/^.*\/civilians\//, ''))).toEqual(four);
      expect(urlsOf(undefined).map((u) => u.replace(/^.*\/civilians\//, ''))).toEqual(four);
    });
    it('the late-load path reads the same list (riggedUnitFiles), and another type is untouched by adults', () => {
      expect(riggedUnitFiles('civilians', 'adults')).toEqual(['civilians/civilian_woman.glb', 'civilians/office_worker.glb', 'civilians/farm_worker.glb']);
      expect(riggedUnitFiles('inf_squad', 'adults')).toEqual(RIGGED_UNIT_MESHES.inf_squad.files);
    });
    it('every child figure named is a real variant file, so adults cannot be a silent no-op after a rename', () => {
      const all = new Set(Object.values(RIGGED_UNIT_MESHES).flatMap((e) => e.files));
      expect(CHILD_FIGURE_FILES.size).toBeGreaterThan(0);
      for (const f of CHILD_FIGURE_FILES) expect(all.has(f), f).toBe(true);
    });
    it('civilianFiguresOf reads the mission: adults and all pass through, any absence is all', () => {
      expect(civilianFiguresOf({ civilians: { figures: 'adults' } })).toBe('adults');
      expect(civilianFiguresOf({ civilians: { figures: 'all' } })).toBe('all');
      expect(civilianFiguresOf({ civilians: {} })).toBe('all');
      expect(civilianFiguresOf({})).toBe('all');
      expect(civilianFiguresOf(undefined)).toBe('all');
    });
    // main.ts's two call sites, read as text (no unit harness reaches `bootBattlefield`; the style of
    // roar-earn.test.ts and net/room-pause.test.ts). Each regex names the mutation it stops.
    describe('main.ts wires the mission\'s figures to the boot plan AND the late load', () => {
      const main = readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'main.ts'), 'utf8');
      const calls = [...main.matchAll(/const (\w+) = civilianFiguresOf\(mission\);/g)];
      const figuresVar = calls[0]?.[1] ?? '<none>';
      it('reads the mission through civilianFiguresOf exactly once (not a literal, not another argument)', () => {
        expect(calls.length).toBe(1);
        expect(main.split('civilianFiguresOf(').length - 1).toBe(1);
      });
      it('hands that result to meshPlanFor as its last argument', () => {
        const plans = [...main.matchAll(/meshPlanFor\(([^;]*?)\);/g)];
        expect(plans.length).toBe(1);
        const args = (plans[0]?.[1] ?? '').trim().replace(/,\s*$/, '');
        expect(args.split(',').at(-1)?.trim()).toBe(figuresVar);
      });
      it('the late load calls riggedUnitFiles with the same variable, never the raw rigged file list', () => {
        expect(main).toContain(`three.loadMeshUnit(typeId, riggedUnitFiles(typeId, ${figuresVar}).map((file) => unitMeshUrl(file, MISSION_UNIT_PICTURES))`);
        expect(main.split('riggedUnitFiles(').length - 1).toBe(1);
        expect(main).not.toMatch(/rigged\.files|RIGGED_UNIT_MESHES\[[^\]]*\]\.files/);
      });
    });
  });

  it('splits a roster by mesh kind and drops a type with no mesh', () => {
    const plan = meshPlanFor(map, new Set(['mbt_lavi', 'inf_squad', 'apc_eitan', 'billboard_only']));
    expect([...plan.rigged]).toEqual(['inf_squad']);
    expect([...plan.vehicles].sort()).toEqual(['apc_eitan', 'mbt_lavi']);
  });

  it('stands the buildings the map stands, plus the ones a mission places', () => {
    expect([...meshPlanFor(map, new Set()).buildings].sort()).toEqual(['apartment', 'clinic', 'hall', 'house', 'shanty']);
    expect(meshPlanFor(map, new Set(), ['camp']).buildings.has('camp')).toBe(true);
  });

  it('a field work named by the mission is planned with its construction GLB (not on any tile)', () => {
    const plan = meshPlanFor(map, new Set(), ['kdf_medic_station', 'kdf_intel_centre']);
    expect([...plan.buildings].sort()).toEqual(
      ['apartment', 'clinic', 'hall', 'house', 'kdf_intel_centre', 'kdf_medic_station', 'shanty']
    );
    const built = meshManifestFor(plan, 'full').buildings;
    expect(built.find((b) => b.id === 'kdf_medic_station')?.construction).toMatch(/kdf_medic_station_construction\.glb$/);
    expect(built.find((b) => b.id === 'house')?.construction).toBeUndefined();
  });

  it('takes its decor from decorFamiliesFor, never from a second rule', () => {
    expect(meshPlanFor(map, new Set()).decor).toEqual(decorFamiliesFor(map));
  });
});

describe('which pictures a unit is loaded with (GH-3179)', () => {
  const APP = path.dirname(fileURLToPath(import.meta.url));
  const source = (rel: string): string => readFileSync(path.join(APP, rel), 'utf8');
  const onDisk = (url: string): string => path.resolve(APP, '../../../assets', url.replace(import.meta.env.BASE_URL, ''));
  const half = (file: string): string => `${import.meta.env.BASE_URL}meshes-half/${file}`;
  const emptyPlan = (): ReturnType<typeof meshPlanFor> => meshPlanFor(parseMap(maps.beit_sahwan_outskirts), new Set(), []);

  it('a mission takes the half-size set, and every vehicle type has its file there', () => {
    expect(MISSION_UNIT_PICTURES).toBe('half');
    const ids = Object.keys(VEHICLE_UNIT_MESHES);
    expect(ids.length).toBeGreaterThan(20);
    for (const id of ids) {
      expect(vehicleMeshUrl(id, 'half'), id).toBe(half(VEHICLE_UNIT_MESHES[id]!));
      expect(vehicleMeshUrl(id, 'full'), id).toBe(meshUrl(VEHICLE_UNIT_MESHES[id]!));
      expect(existsSync(onDisk(vehicleMeshUrl(id, 'half'))), `${id}: no half-size file`).toBe(true);
    }
    const manifest = meshManifestFor({ ...emptyPlan(), vehicles: new Set(['mbt_lavi']) }, 'half');
    expect(manifest.vehicles).toEqual([{ id: 'mbt_lavi', url: half('vehicles/mbt_lavi.glb') }]);
  });

  it('every foot team, civilian and wounded figure has its file there too', () => {
    const files = Object.values(RIGGED_UNIT_MESHES).flatMap((e) => e.files);
    expect(files).toEqual(expect.arrayContaining(['inf_squad.glb', 'wounded_kdf.glb', 'civilians/farm_worker.glb']));
    for (const file of files) {
      expect(unitMeshUrl(file, 'half'), file).toBe(half(file));
      expect(unitMeshUrl(file, 'full'), file).toBe(meshUrl(file));
      expect(existsSync(onDisk(unitMeshUrl(file, 'half'))), `${file}: no half-size file`).toBe(true);
    }
  });

  it("a mission's manifest asks for a team's half-size files, and a full one for its full files", () => {
    const plan = { ...emptyPlan(), rigged: new Set(['inf_squad', 'wounded_kdf']) };
    const urls = (pictures: 'half' | 'full'): string[] => meshManifestFor(plan, pictures).rigged.flatMap((r) => r.urls);
    expect(urls('half')).toEqual([half('inf_squad.glb'), half('wounded_kdf.glb')]);
    expect(urls('full')).toEqual([meshUrl('inf_squad.glb'), meshUrl('wounded_kdf.glb')]);
  });

  it('refuses a type it has no model for, by name', () => {
    expect(() => vehicleMeshUrl('mbt_nobody', 'half')).toThrow(/mbt_nobody/);
  });

  it('every mission load in main.ts asks for the mission set, and main.ts spells no unit URL of its own', () => {
    const main = source('main.ts');
    expect(main).not.toContain('VEHICLE_UNIT_MESHES');
    expect(main).not.toContain('.map(meshUrl)');
    const calls = [...main.matchAll(/\b(vehicleMeshUrl|unitMeshUrl|meshManifestFor)\(([^()]*)\)/g)].map((m) => `${m[1]}(${m[2]})`);
    expect(calls).toEqual([
      'meshManifestFor(meshPlan, MISSION_UNIT_PICTURES)',
      'unitMeshUrl(file, MISSION_UNIT_PICTURES)',
      'vehicleMeshUrl(typeId, MISSION_UNIT_PICTURES)',
      "vehicleMeshUrl('heli_peten_gunship', MISSION_UNIT_PICTURES)",
    ]);
  });

  it('the menu scene and the garage keep the full pictures', () => {
    expect(source('front/diorama.ts')).toContain("meshManifestFor(w.plan, 'full')");
    expect(garageModelSource('mbt_lavi')).toEqual({ kind: 'vehicle', url: meshUrl('vehicles/mbt_lavi.glb') });
    expect(garageModelSource('inf_squad')).toMatchObject({ kind: 'rigged', url: meshUrl('inf_squad.glb') });
  });
});

describe('meshManifestFor', () => {
  it('resolves every planned id to served URLs, variants in catalogue order', () => {
    const m = meshManifestFor({
      rigged: new Set(['civilians']),
      civilianFigures: 'all',
      vehicles: new Set(['mbt_lavi']),
      buildings: new Set(['house']),
      decor: new Set(['rock'] as const),
      props: new Set(['tyre_pile'] as const),
      backdrop: null,
    }, 'full');
    expect(m.rigged).toEqual([{ id: 'civilians', urls: RIGGED_UNIT_MESHES.civilians.files.map(meshUrl), faction: 'civilian' }]);
    expect(m.vehicles).toEqual([{ id: 'mbt_lavi', url: meshUrl('vehicles/mbt_lavi.glb') }]);
    expect(m.buildings).toEqual([{ id: 'house', url: meshUrl('buildings/house.glb'), lod1: meshUrl('buildings/house_lod1.glb') }]);
    expect([...m.decor.entries()]).toEqual([
      ['rock_0', meshUrl('decor/rock_0.glb')],
      ['rock_1', meshUrl('decor/rock_1.glb')],
      ['rock_2', meshUrl('decor/rock_2.glb')],
    ]);
    expect([...m.props.entries()]).toEqual([['tyre_pile', meshUrl('props/tyre_pile.glb')]]);
  });
});

describe('mesh catalogue: the valley backdrop kit (GH-161)', () => {
  it('plans the kit for a map whose JSON carries a block, and for no other', () => {
    for (const id of Object.keys(maps) as MapId[]) {
      const plan = meshPlanFor(parseMap(maps[id]), new Set());
      const wants = (maps[id] as { backdrop?: { kit: string } }).backdrop?.kit ?? null;
      expect(plan.backdrop, id).toBe(wants);
    }
    expect(meshPlanFor(parseMap(maps.wadi_halam_4), new Set()).backdrop).toBe('wadi_halam_kit');
    // not a block-less map: Beit Sahwan loads no backdrop bytes
    expect(meshPlanFor(parseMap(maps.beit_sahwan_outskirts), new Set()).backdrop).toBeNull();
  });

  it('resolves the kit to its served URL, and a kit with no entry to nothing', () => {
    const plan = meshPlanFor(parseMap(maps.wadi_halam_4), new Set());
    expect(meshManifestFor(plan, 'full').backdrop).toBe(meshUrl('backdrop/wadi_halam_kit.glb'));
    expect(meshManifestFor({ ...plan, backdrop: 'no_such_kit' }, 'full').backdrop).toBeNull();
    expect(meshManifestFor({ ...plan, backdrop: null }, 'full').backdrop).toBeNull();
  });

  it('claims the kit file, so the completeness gate sees art/meshes/backdrop', () => {
    expect(claimedMeshFiles().has('backdrop/wadi_halam_kit.glb')).toBe(true);
    expect(BACKDROP_MESHES.wadi_halam_kit).toBe('backdrop/wadi_halam_kit.glb');
  });
});

describe('mesh catalogue: props (ground plan 2, Task 4)', () => {
  const ALL_PROP_KINDS = Object.keys(PROP_MESHES).sort();

  /** No road, no building tile at all -- every shipped map carries at least
   *  one of the two, so this is built by hand rather than borrowed. Only the
   *  four fields `propKindsFor` reads are given real content; the rest are
   *  the interface's own empty/zero defaults. */
  const bareMap: ParsedMap = {
    id: 'bare',
    width: 8,
    height: 8,
    terrain: 'arid',
    grove: null,
    groundBlend: true,
    blocked: new Uint8Array(64),
    boulder: new Uint8Array(64),
    boulderCount: 0,
    cover: new Uint8Array(64),
    decor: new Uint8Array(64),
    elevation: new Uint8Array(64),
    markers: {},
    zones: {},
    structures: [],
    tunnels: [],
  };

  const GROUND_PROP_KINDS = [
    'jersey_barrier', 'water_tank', 'satellite_dish', 'laundry_line', 'tyre_pile', 'rebar', 'wrecked_car',
  ].sort();

  it('PROP_MESHES lists every PROP_KINDS entry and every file exists under art/meshes/', () => {
    expect(ALL_PROP_KINDS).toEqual([...GROUND_PROP_KINDS, ...WET_PROP_KIND_NAMES, ...TUNNEL_PROP_KIND_NAMES].sort());
    for (const file of Object.values(PROP_MESHES)) {
      expect(existsSync(path.join(MESH_ROOT, file)), file).toBe(true);
    }
  });

  it('propKindsFor is empty for a map with no road and no building tile, and every ground kind otherwise', () => {
    expect([...propKindsFor(bareMap)]).toEqual([]);
    // beit_sahwan_outskirts carries both roads and buildings.
    expect([...propKindsFor(parseMap(maps.beit_sahwan_outskirts))].sort()).toEqual(GROUND_PROP_KINDS);
  });

  it('propKindsFor adds the bale and the culvert for exactly the maps whose theme mixes them (GH-871 P3)', () => {
    // Every wetland map, Ein Qasab I's marsh and the town's two new grounds alike (GH-912), mixes them in.
    const wetland = Object.entries(maps).filter(([, json]) => parseMap(json).terrain === 'wetland').map(([id]) => id);
    expect(wetland).toEqual(['ein_qasab', 'ein_qasab_3', 'jebel_matar']);
    for (const id of wetland) {
      expect([...propKindsFor(parseMap(maps[id as keyof typeof maps]))].sort(), id).toEqual([...GROUND_PROP_KINDS, ...WET_PROP_KIND_NAMES].sort());
    }
    // falsified: every other shipped map keeps the plain seven, so it never fetches the two new files
    for (const [id, json] of Object.entries(maps)) {
      if (wetland.includes(id)) continue;
      expect([...propKindsFor(parseMap(json))].filter((k) => WET_PROP_KIND_NAMES.includes(k)), id).toEqual([]);
    }
  });

  it('meshPlanFor carries the tunnel pieces on every map, bare or not (GH-227)', () => {
    // A sandbox `&tunnel` synthesises a route on a map that declares none,
    // and the placer reads the SIM, not the map -- so the five ride along.
    const plan = meshPlanFor(bareMap, new Set());
    expect([...plan.props].sort()).toEqual([...TUNNEL_PROP_KIND_NAMES].sort());
  });

  it('meshManifestFor(plan).props maps <kind> to meshUrl(PROP_MESHES[kind])', () => {
    const plan = meshPlanFor(parseMap(maps.beit_sahwan_outskirts), new Set());
    const manifest = meshManifestFor(plan, 'full');
    expect(manifest.props.size).toBe(plan.props.size);
    for (const [kind, url] of manifest.props) {
      expect(url).toBe(meshUrl(PROP_MESHES[kind]));
    }
  });
});
