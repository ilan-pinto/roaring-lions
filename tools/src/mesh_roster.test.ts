// The precondition gate for retiring the sprite sheets (WP-A3.3, GH-189,
// plan `docs/superpowers/plans/2026-10-04-retire-pixi.md`, Tasks 5-8).
//
// Once the billboard path is gone, a unit type with no GLB, or a GLB with no
// death/wreck clip, has nothing to fall back to. This spec says, from the
// FILES ON DISK alone, that every unit and every structure has the mesh it
// will need -- it imports nothing from the code under test (not
// `mesh-catalogue.ts`, not `main.ts`), so a table that drifts with the code
// cannot vouch for itself here. The oracle is the directory layout plus the
// data files, and the expected clip names are literals.
//
// Layout it relies on, which `mesh-catalogue.ts` also follows:
//   art/meshes/<unit id>.glb            a rigged team
//   art/meshes/vehicles/<unit id>.glb   a rigid vehicle (wreck by wreck:meshes)
//   art/meshes/civilians/*.glb          the one type drawn as four variants
//   art/meshes/buildings/<type>.glb + <type>_wreck.glb
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const MESHES = path.join(REPO, 'art', 'meshes');

/** The four civilian variants, as literals: `civilians` is the one type with
 *  no `<id>.glb` of its own. */
const CIVILIAN_VARIANTS = ['civilian_child', 'civilian_woman', 'farm_worker', 'office_worker'];

function walkJson(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walkJson(p));
    else if (e.name.endsWith('.json')) out.push(p);
  }
  return out;
}

function unitIds(): string[] {
  return walkJson(path.join(REPO, 'data', 'units'))
    .map((f) => (JSON.parse(readFileSync(f, 'utf8')) as { id: string }).id)
    .sort();
}

function structureTypes(): string[] {
  const s = JSON.parse(readFileSync(path.join(REPO, 'data', 'structures.json'), 'utf8')) as {
    types: Record<string, unknown>;
  };
  return Object.keys(s.types).sort();
}

/** The glTF JSON chunk of a binary GLB: 12-byte header, then chunk 0 (JSON). */
function glbJson(file: string): {
  animations?: { name?: string }[];
  scenes?: { extras?: Record<string, unknown> }[];
  scene?: number;
} {
  const buf = readFileSync(file);
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error(`${file}: not a GLB (bad magic)`);
  const len = buf.readUInt32LE(12);
  const type = buf.readUInt32LE(16);
  if (type !== 0x4e4f534a) throw new Error(`${file}: first chunk is not JSON`);
  return JSON.parse(buf.subarray(20, 20 + len).toString('utf8'));
}

function clipNames(file: string): string[] {
  return (glbJson(file).animations ?? []).map((a) => a.name ?? '');
}

const rel = (p: string): string => path.relative(REPO, p);

/** Where a unit type's mesh lives, or null. */
function unitMeshFiles(id: string): { kind: 'rigged' | 'vehicle' | 'civilian'; files: string[] } | null {
  if (id === 'civilians') {
    return { kind: 'civilian', files: CIVILIAN_VARIANTS.map((v) => path.join(MESHES, 'civilians', `${v}.glb`)) };
  }
  const rigged = path.join(MESHES, `${id}.glb`);
  if (existsSync(rigged)) return { kind: 'rigged', files: [rigged] };
  const vehicle = path.join(MESHES, 'vehicles', `${id}.glb`);
  if (existsSync(vehicle)) return { kind: 'vehicle', files: [vehicle] };
  return null;
}

describe('mesh roster precondition (every unit and structure has its mesh on disk)', () => {
  const ids = unitIds();
  const structures = structureTypes();

  it('reads a real roster (vacuity guard)', () => {
    expect(ids.length).toBeGreaterThan(30);
    expect(structures.length).toBeGreaterThan(5);
  });

  it('every data/units id has a GLB', () => {
    const missing = ids.filter((id) => unitMeshFiles(id) === null);
    expect(missing, `unit types with no art/meshes/<id>.glb or vehicles/<id>.glb`).toEqual([]);
    const missingFiles = ids
      .flatMap((id) => unitMeshFiles(id)?.files ?? [])
      .filter((f) => !existsSync(f))
      .map(rel);
    expect(missingFiles, 'variant GLBs missing on disk').toEqual([]);
  });

  it('every vehicle GLB carries idle and wreck', () => {
    const dir = path.join(MESHES, 'vehicles');
    const files = readdirSync(dir).filter((f) => f.endsWith('.glb'));
    expect(files.length).toBeGreaterThan(10);
    const bad = files
      .map((f) => path.join(dir, f))
      .filter((f) => {
        const clips = clipNames(f);
        return !clips.includes('idle') || !clips.includes('wreck');
      })
      .map((f) => `${rel(f)} [${clipNames(f).join(', ')}]`);
    expect(bad, 'vehicle GLBs missing idle/wreck').toEqual([]);
  });

  it('every unit vehicle GLB is one of those (no unit type escapes the vehicle check)', () => {
    const vehicleIds = ids.filter((id) => unitMeshFiles(id)?.kind === 'vehicle');
    expect(vehicleIds.length).toBeGreaterThan(10);
  });

  it('every rigged team GLB carries down or wreck', () => {
    const files = ids
      .map((id) => unitMeshFiles(id))
      .filter((m): m is NonNullable<typeof m> => m !== null && m.kind !== 'vehicle')
      .flatMap((m) => m.files)
      .filter((f) => existsSync(f));
    expect(files.length).toBeGreaterThan(15);
    const bad = files
      .filter((f) => {
        const clips = clipNames(f);
        return !clips.includes('down') && !clips.includes('wreck');
      })
      .map((f) => `${rel(f)} [${clipNames(f).join(', ')}]`);
    expect(bad, 'rigged GLBs with neither down nor wreck').toEqual([]);
  });

  // A structure type whose art is a separate change draws proxy leaves beside a console.error until it lands. NAMED,
  // never a blanket skip, and a literal list (this spec imports nothing from the code under test). The next spec fails
  // the day a staged type's GLB lands: delete its entry then. Empty since the compound gate's art landed (GH-1438 E2).
  const STAGED_STRUCTURE_ART: string[] = [];

  it('stages only structure types that exist and whose art is still absent (demotion)', () => {
    expect(STAGED_STRUCTURE_ART.filter((t) => !structures.includes(t))).toEqual([]);
    const landed = STAGED_STRUCTURE_ART.flatMap((t) => [`${t}.glb`, `${t}_wreck.glb`])
      .map((f) => path.join(MESHES, 'buildings', f))
      .filter((f) => existsSync(f))
      .map(rel);
    expect(landed, 'staged art has landed: remove it from STAGED_STRUCTURE_ART').toEqual([]);
  });

  it('every structure type has a building GLB and a _wreck GLB', () => {
    const missing = structures
      .filter((t) => !STAGED_STRUCTURE_ART.includes(t))
      .flatMap((t) =>
        [`${t}.glb`, `${t}_wreck.glb`]
          .map((f) => path.join(MESHES, 'buildings', f))
          .filter((f) => !existsSync(f))
          .map(rel)
      );
    expect(missing, 'structure meshes missing').toEqual([]);
  });

  it('a LOD twin (buildings/<type>_lod1.glb, GH-974) is neither a unit nor a structure id: it is a file of its own type', () => {
    const dir = path.join(MESHES, 'buildings');
    const twins = readdirSync(dir).filter((f) => f.endsWith('_lod1.glb')).map((f) => f.slice(0, -'.glb'.length));
    expect(twins.length, 'reads the shipped twin (vacuity guard)').toBeGreaterThan(0);
    for (const twin of twins) {
      const base = twin.slice(0, -'_lod1'.length);
      expect(structures, `${twin} is the twin of a structure type`).toContain(base);
      expect(structures, `${twin} must not be a structure type`).not.toContain(twin);
      expect(ids, `${twin} must not be a unit id`).not.toContain(twin);
      expect(existsSync(path.join(dir, `${base}.glb`)) && existsSync(path.join(dir, `${base}_wreck.glb`))).toBe(true);
    }
  });

});

// GH-177's second half (contract v7): which vehicles carry running gear, as
// LITERALS from the lead's approved table (A1, A2, A3-A5, A9 in
// docs/superpowers/specs/2026-10-12-wheels-and-tracks-design.md). Imports
// nothing from the pass, the recipes or the contract module, for this file's
// reason: a list that drifts with the code cannot vouch for itself.
const RUNNING_GEAR: Record<string, { wheels: number; steered: number; tracks: number }> = {
  // E6 (GH-274 chunk A2): the Remetz Laser Carrier, a 6x6 whose front axle steers (A9).
  aa_remetz: { wheels: 6, steered: 2, tracks: 0 },
  apc_eitan: { wheels: 8, steered: 0, tracks: 0 },
  apc_kipod: { wheels: 6, steered: 0, tracks: 0 },
  demo_tzav: { wheels: 0, steered: 0, tracks: 2 }, // GH-274: the Tzav's fused road wheels do not spin (A3/A4)
  dozer_d9: { wheels: 0, steered: 0, tracks: 2 },
  gun_truck: { wheels: 4, steered: 2, tracks: 0 },
  ifv_namer: { wheels: 12, steered: 0, tracks: 2 },
  jeep_shoded: { wheels: 4, steered: 2, tracks: 0 },
  mbt_lavi: { wheels: 0, steered: 0, tracks: 2 },
  mbt_lavi_camo: { wheels: 0, steered: 0, tracks: 2 },
  officer_armour: { wheels: 0, steered: 0, tracks: 2 },
  rocket_battery: { wheels: 6, steered: 0, tracks: 0 },
  spg_long_range: { wheels: 12, steered: 0, tracks: 2 },
  spg_cluster: { wheels: 12, steered: 0, tracks: 2 },
  scout_shachaf: { wheels: 4, steered: 2, tracks: 0 },
  technical: { wheels: 4, steered: 2, tracks: 0 },
  // GH-709: the armoured ambulance is the Namer's hull and gear (the same recipe object).
  veh_ambulance: { wheels: 12, steered: 0, tracks: 2 },
};

function runningGearOf(file: string): { wheels: { steer?: boolean }[]; tracks: unknown[] } | undefined {
  const j = glbJson(file);
  return (j.scenes?.[j.scene ?? 0]?.extras ?? {}).rl_running_gear as { wheels: { steer?: boolean }[]; tracks: unknown[] } | undefined;
}

function airUnitIds(): string[] {
  return walkJson(path.join(REPO, 'data', 'units'))
    .map((f) => JSON.parse(readFileSync(f, 'utf8')) as { id: string; mobility?: { domain?: string } })
    .filter((u) => u.mobility?.domain === 'air')
    .map((u) => u.id)
    .sort();
}

describe('running gear on the roster (contract v7)', () => {
  const dir = path.join(MESHES, 'vehicles');

  it('every approved vehicle carries the approved wheels, steering and tracks', () => {
    const got: Record<string, { wheels: number; steered: number; tracks: number } | null> = {};
    for (const id of Object.keys(RUNNING_GEAR)) {
      const g = runningGearOf(path.join(dir, `${id}.glb`));
      got[id] = g ? { wheels: g.wheels.length, steered: g.wheels.filter((w) => w.steer).length, tracks: g.tracks.length } : null;
    }
    expect(got).toEqual(RUNNING_GEAR);
  });

  it('no other vehicle GLB carries any, and no air unit at all', () => {
    const others = readdirSync(dir)
      .filter((f) => f.endsWith('.glb'))
      .map((f) => f.slice(0, -4))
      .filter((id) => !(id in RUNNING_GEAR))
      .filter((id) => runningGearOf(path.join(dir, `${id}.glb`)) !== undefined);
    expect(others).toEqual([]);
    const air = airUnitIds();
    expect(air.length, 'reads real air units (vacuity guard)').toBeGreaterThan(2);
    expect(air.filter((id) => id in RUNNING_GEAR)).toEqual([]);
  });
});

// GH-707 P3: `hull.figures` mirrors the GLB's figure count (the sim must not read
// art), and every foot team carries `hull.wounds`. The man count is read from the
// BYTES, by a rule that imports nothing from the code under test: rig.py gives each
// man one `<prefix>_death_root` node (his prone body), which counts him once however
// many pose variants (`<prefix>w_`, `<prefix>k_`) he also carries -- `extras.
// rl_figures` cannot be used, it is empty or partial on several teams (sniper_team,
// atgm_cell, mortar_team ...). A file with no death root (a smooth-skinned Meshy
// figure: the civilians, the wounded) counts its hip bones, `Hips` or `<prefix>_pelvis`.
function glbMen(file: string): number {
  const names = ((glbJson(file) as { nodes?: { name?: string }[] }).nodes ?? []).map((n) => n.name ?? '');
  const deathRoots = names.filter((n) => n.endsWith('_death_root')).length;
  if (deathRoots > 0) return deathRoots;
  return names.filter((n) => n === 'Hips' || /^[a-z0-9]+_pelvis$/.test(n)).length;
}

interface WoundUnit {
  id: string;
  role?: string;
  hull: { figures?: number; wounds?: { type: string; in_place?: boolean } };
  mobility?: { domain?: string; wheeled?: boolean };
}

function woundUnits(): WoundUnit[] {
  return walkJson(path.join(REPO, 'data', 'units')).map((f) => JSON.parse(readFileSync(f, 'utf8')) as WoundUnit);
}

describe('hull.figures and hull.wounds on the roster (GH-707 P3)', () => {
  const all = woundUnits();
  const byId = new Map(all.map((u) => [u.id, u]));

  it('every hull.figures equals the men its GLB draws (each civilian variant: 1)', () => {
    const declared = all.filter((u) => u.hull.figures !== undefined);
    expect(declared.length, 'reads real figure declarations (vacuity guard)').toBeGreaterThan(15);
    const got: Record<string, number[]> = {};
    const want: Record<string, number[]> = {};
    for (const u of declared) {
      const mesh = unitMeshFiles(u.id);
      expect(mesh, `${u.id} has hull.figures and no GLB`).not.toBeNull();
      got[u.id] = (mesh?.files ?? []).map(glbMen);
      want[u.id] = (mesh?.files ?? []).map(() => u.hull.figures ?? 0);
    }
    expect(got).toEqual(want);
  });

  it('every foot team on the ground carries hull.wounds (the lead: all infantry, both sides)', () => {
    // Foot: a rigged team GLB (or the civilians), not air, not wheeled, and not itself a
    // wounded man or a robot (`drone`). `wheeled` defaults as the sim's does, from the role
    // (the sim's FOOT_ROLES, as a literal): moto_rpg is a `technical`, so a motorcycle, out.
    const footRoles = new Set(['infantry', 'at_team', 'artillery', 'engineer', 'sniper', 'support']);
    const foot = all.filter((u) => {
      const kind = unitMeshFiles(u.id)?.kind;
      const wheeled = u.mobility?.wheeled ?? !footRoles.has(u.role ?? '');
      return (kind === 'rigged' || kind === 'civilian') && u.mobility?.domain !== 'air' && !wheeled
        && u.role !== 'wounded' && u.role !== 'drone';
    });
    expect(foot.length, 'reads real foot teams (vacuity guard)').toBeGreaterThan(15);
    expect(foot.filter((u) => u.hull.wounds === undefined || u.hull.figures === undefined).map((u) => u.id)).toEqual([]);
  });

  it('every hull.wounds.type names a role-wounded unit, or the unit itself when in place', () => {
    const bad = all
      .filter((u) => u.hull.wounds !== undefined)
      .filter((u) => {
        const w = u.hull.wounds!;
        if (w.in_place === true) return w.type !== u.id;
        return byId.get(w.type)?.role !== 'wounded';
      })
      .map((u) => `${u.id} -> ${u.hull.wounds?.type}`);
    expect(bad).toEqual([]);
  });

  // GH-3124: the readers ask for a team's gun by name (`weapon`, or `launcher` for a painted tube) and pass over a
  // node of any other name without a word, so a gun that goes missing under both names must fail here.
  it('every armed team on disk carries a weapon or launcher mesh', () => {
    const gunMeshes = ['weapon', 'launcher'];
    // Armed with no gun: its one weapon is the vest, a `charge` mesh. An entry that grows a gun leaves this list.
    const noGun = ['charge_squad'];
    const teams = walkJson(path.join(REPO, 'data', 'units'))
      .map((f) => JSON.parse(readFileSync(f, 'utf8')) as { id: string; weapons?: unknown[] })
      .filter((u) => (u.weapons?.length ?? 0) > 0 && unitMeshFiles(u.id)?.kind === 'rigged');
    expect(teams.length, 'reads real armed teams (vacuity guard)').toBeGreaterThan(15);
    const gunless = teams
      .filter((u) => !unitMeshFiles(u.id)!.files.some((f) => {
        const glb = glbJson(f) as { nodes?: { mesh?: number; skin?: number }[]; meshes?: { name?: string }[] };
        return (glb.nodes ?? []).some((n) => n.mesh !== undefined && n.skin !== undefined && gunMeshes.includes(glb.meshes?.[n.mesh]?.name ?? ''));
      }))
      .map((u) => u.id)
      .sort();
    expect(gunless).toEqual(noGun);
  });
});
