/**
 * A report-only census of every TRACKED GLB under `art/meshes/` and its source (GH-2329).
 *
 *     cd tools && npx tsx src/glb_source_census.ts      (tsx is @lions/tools' dependency; no package.json script)
 *
 * CLAUDE.md: "Do not commit a mesh (GLB) without its `.blend` source". Nothing enforces it
 * (`docs/agent-notes/mesh-units.md`, "The `.blend` exception for Meshy-made skinned figures": "No test or
 * validator checks for a `.blend` beside a GLB"). This script reads the tree and says, per GLB, which of three
 * kinds of source it has, or that it has none:
 *
 *  - `blend`      a tracked `.blend` under `art/src/` or `art/parts/`;
 *  - `generator`  a tracked script under `tools/` whose literal output path is this GLB;
 *  - `exempt`     one of the seven Meshy civilians the lead exempted (22 Nov 2026, GH-1438), and nothing else;
 *  - `orphan`     none of the above. Every orphan is printed by path.
 *
 * It exits 0 whatever it finds: it is a census, not a gate.
 *
 * ONLY TRACKED FILES COUNT. GLBs and sources are both read with `git ls-files`, so a stray scratch GLB (or
 * `.blend`, or script) in a shared working tree is not read, and the git-ignored `art/blend/` (where the Meshy
 * exports most generators read actually live) is never a source.
 *
 * THE RULES. `RULES` below, matched against the GLB's repo path, FIRST MATCH WINS. A matching rule decides the
 * GLB: when its named source is not a tracked file the GLB is an orphan (with the reason), it does NOT fall
 * through to a later rule. After `RULES` comes the default, `STEM_BLEND`: a tracked `<stem>.blend` for a GLB named
 * `<stem>.glb`, in a folder that CORRESPONDS to the GLB's (never anywhere in the tree): `art/meshes/<f>/x.glb` takes
 * `art/src/<f>/x.blend` or `art/parts/<f>/x.blend` (that exact folder, no deeper), plus the extra folders
 * `STEM_BLEND_FOLDERS` lists where today's tree differs (the teams at the root of `art/meshes/` and
 * `art/src/units/`, the wetland pieces in `art/src/terrain/wetland/`, the aircraft in `art/src/aircraft/`). A new
 * GLB in a new folder therefore cannot borrow a stale `.blend` of the same name from somewhere else.
 * A GLB nothing matches is an orphan. So is a path under `art/meshes/` ending in `.GLB` (any case but `.glb`): it
 * is listed, never classified and never dropped.
 *
 * Why the specific rules come BEFORE the stem default: a same-stem `.blend` is not always the shipped file's
 * source. `tools/mesh_ownership.py` records kit builds superseded by Meshy exports while the kit `.blend` stayed
 * in `art/src/` (`house`, `apartment`, `warehouse`, `concrete`, `shanty`, `wall`; `scout_shachaf`, `apc_kipod`,
 * `apc_eitan`, `dozer_d9`), the sprite-era primitive `.blend`s predate their Meshy GLBs (`gun_truck`,
 * `attack_drone`, `recon_drone`, `paramotor`, `rocket_battery`, `technical`), and the GH-2049 real-asset finishes
 * in `art/src/terrain/real/` are "unshipped sources" (46e90e267) while the shipped props are 825cd5519's
 * `export_meshy_props.py` rebuild. Each such GLB has a rule naming what writes it.
 *
 * Every rule cites its evidence: the script line that names the output path, or the owner table that names the
 * script. `blend` sources and `generator` scripts in a rule are literal repo paths (`$1` substitutes the rule's
 * first capture group). The test checks the generator half against the scripts' own text: every tracked GLB a
 * generator rule matches must have its stem in that script as a whole word, after removing the rule's
 * `scriptBuildsSuffix` (a suffix the script assembles itself, e.g. `<id>_wreck.glb`).
 *
 * LIMITS. `blend` by the stem default means a same-stem `.blend` is tracked in a corresponding folder, not that
 * it reproduces the shipped bytes. `generator` means a tracked script names this path as its output, not that its inputs are tracked: most
 * of them import Meshy exports from the git-ignored `art/blend/` (or `art/meshy/<task>/model.glb`, some of which
 * are ignored), so a clone cannot re-run them. The census does not open a GLB or a script.
 */
import { execFileSync } from 'node:child_process';
import { isMain } from '../is-main.mjs';

export type SourceKind = 'blend' | 'generator' | 'exempt';
export type Verdict = SourceKind | 'orphan';

export interface Rule {
  /** A short id, printed in the per-rule counts. */
  readonly id: string;
  /** Matched against the GLB's repo path (`art/meshes/...glb`). */
  readonly match: RegExp;
  readonly kind: SourceKind;
  /** `blend`: the `.blend` path; `generator`: the script path. `$1` is the first capture group. Absent for `exempt`. */
  readonly source?: string;
  /** Where this mapping comes from. */
  readonly evidence: string;
  /**
   * `generator` only: a suffix the script appends itself (an f-string or a loop), stripped from the GLB's stem
   * before the test looks for the stem in the script's text. Absent: the whole stem must appear.
   */
  readonly scriptBuildsSuffix?: RegExp;
}

/** The seven Meshy civilians the lead exempted from the `.blend` rule (mesh-units.md, GH-1438). Nothing else is. */
export const EXEMPT_CIVILIANS = [
  'civilian_child', 'civilian_woman', 'farm_worker', 'office_worker',
  'civilian_elder', 'civilian_mother', 'civilian_labourer',
] as const;

export const RULES: readonly Rule[] = [
  {
    id: 'exempt-meshy-civilians',
    match: /^art\/meshes\/civilians\/(civilian_child|civilian_woman|farm_worker|office_worker|civilian_elder|civilian_mother|civilian_labourer)\.glb$/,
    kind: 'exempt',
    evidence: 'docs/agent-notes/mesh-units.md, "The .blend exception for Meshy-made skinned figures" (lead, 22 Nov 2026, GH-1438)',
  },
  // ---- vehicles --------------------------------------------------------------------------------------------------
  {
    id: 'carrier-host-blend',
    match: /^art\/meshes\/vehicles\/(apc_eitan|apc_kipod|ifv_namer)\.glb$/,
    kind: 'blend',
    source: 'art/src/vehicles/$1_host.blend',
    evidence: 'tools/vehicles/save_carrier_blend.py header: the shipped carrier recorded as art/src/vehicles/<id>_host.blend (GH-943 batch 3); apc_kipod.blend and eitan_apc.blend are the superseded kit builds',
  },
  {
    id: 'meshy-ramp-vehicles',
    match: /^art\/meshes\/vehicles\/(dozer_d9|scout_shachaf)\.glb$/,
    kind: 'generator',
    source: 'tools/vehicles/export_meshy_ramp.py',
    evidence: 'tools/export_mesh_vehicle.py mesh_owner for dozer_d9 and scout_shachaf; export_meshy_ramp.py OUTPUTS',
  },
  { id: 'meshy-tzav', match: /^art\/meshes\/vehicles\/demo_tzav\.glb$/, kind: 'generator', source: 'tools/vehicles/export_meshy_tzav.py', evidence: 'export_meshy_tzav.py OUT_DEMO_TZAV' },
  { id: 'meshy-apache', match: /^art\/meshes\/vehicles\/heli_peten\.glb$/, kind: 'generator', source: 'tools/vehicles/export_meshy_apache.py', evidence: 'export_meshy_apache.py OUT_PATH' },
  { id: 'meshy-apache-gunship', match: /^art\/meshes\/vehicles\/heli_peten_gunship\.glb$/, kind: 'generator', source: 'tools/vehicles/export_meshy_apache_gunship.py', evidence: 'export_meshy_apache_gunship.py OUT' },
  { id: 'meshy-jeep', match: /^art\/meshes\/vehicles\/jeep_shoded\.glb$/, kind: 'generator', source: 'tools/vehicles/export_meshy_jeep.py', evidence: 'export_meshy_jeep.py OUT_PATH' },
  { id: 'meshy-loiter-drone', match: /^art\/meshes\/vehicles\/loiter_drone\.glb$/, kind: 'generator', source: 'tools/vehicles/export_meshy_loiter_drone.py', evidence: 'export_meshy_loiter_drone.py OUT_PATH (f"{UNIT_ID}.glb")' },
  { id: 'meshy-gun-truck', match: /^art\/meshes\/vehicles\/gun_truck\.glb$/, kind: 'generator', source: 'tools/vehicles/export_meshy_gun_truck.py', evidence: 'export_meshy_gun_truck.py OUT_PATH; art/src/vehicles/gun_truck.blend is the 12 Aug primitive (4fd9fd761), before the Meshy GLB (7fa53c4d6)' },
  { id: 'meshy-drones', match: /^art\/meshes\/vehicles\/(attack_drone|recon_drone)\.glb$/, kind: 'generator', source: 'tools/drones/export_meshy_drones.py', evidence: 'export_meshy_drones.py docstring and OUT_DIR (a1662e6cb, GH-286 B0a); the art/src/drones .blends are the August primitives' },
  { id: 'meshy-paramotor', match: /^art\/meshes\/vehicles\/paramotor\.glb$/, kind: 'generator', source: 'tools/vehicles/export_meshy_paramotor.py', evidence: 'export_meshy_paramotor.py OUT_PATH; art/src/drones/paramotor.blend is the 12 Aug primitive (4fd9fd761)' },
  { id: 'meshy-rocket-battery', match: /^art\/meshes\/vehicles\/rocket_battery\.glb$/, kind: 'generator', source: 'tools/vehicles/export_meshy_rocket_battery.py', evidence: 'export_meshy_rocket_battery.py OUT_PATH; art/src/vehicles/rocket_battery.blend is author_rocket_battery.py\'s primitive' },
  { id: 'meshy-truck', match: /^art\/meshes\/vehicles\/technical\.glb$/, kind: 'generator', source: 'tools/vehicles/export_meshy_truck.py', evidence: 'export_meshy_truck.py OUT_PATH; art/src/vehicles/technical.blend is author_technical.py\'s primitive' },
  // ---- buildings -------------------------------------------------------------------------------------------------
  { id: 'meshy-house', match: /^art\/meshes\/buildings\/house(_wreck)?\.glb$/, kind: 'generator', source: 'tools/buildings/export_meshy_house.py', evidence: 'tools/render_building.py HOUSE.mesh_owner; export_meshy_house.py OUT_IDLE / OUT_WRECK' },
  { id: 'meshy-apartment', match: /^art\/meshes\/buildings\/apartment(_wreck)?\.glb$/, kind: 'generator', source: 'tools/buildings/export_meshy_apartment.py', evidence: 'tools/render_building.py APARTMENT.mesh_owner; export_meshy_apartment.py OUT_IDLE / OUT_WRECK' },
  { id: 'meshy-warehouse', match: /^art\/meshes\/buildings\/warehouse(_wreck)?\.glb$/, kind: 'generator', source: 'tools/buildings/export_meshy_warehouse.py', evidence: 'tools/render_building.py WAREHOUSE.mesh_owner; export_meshy_warehouse.py OUT_IDLE / OUT_WRECK' },
  {
    id: 'meshy-ramp-buildings',
    match: /^art\/meshes\/buildings\/(concrete|shanty|wall|camp|hesco|relay|pump_house)(_wreck)?\.glb$/,
    kind: 'generator',
    source: 'tools/buildings/export_meshy_ramp.py',
    evidence: 'export_meshy_ramp.py OUTPUTS; tools/render_building.py CONCRETE/SHANTY/WALL.mesh_owner; camp re-cut by GH-185 (48ad958c2)',
  },
  { id: 'meshy-clinic', match: /^art\/meshes\/buildings\/clinic(_wreck)?\.glb$/, kind: 'generator', source: 'tools/buildings/export_meshy_clinic.py', evidence: 'export_meshy_clinic.py OUT_IDLE / OUT_WRECK' },
  { id: 'meshy-fence', match: /^art\/meshes\/buildings\/fence(_wreck)?\.glb$/, kind: 'generator', source: 'tools/buildings/export_meshy_fence.py', evidence: 'export_meshy_fence.py OUT_IDLE / OUT_WRECK' },
  { id: 'meshy-hall', match: /^art\/meshes\/buildings\/hall(_wreck)?\.glb$/, kind: 'generator', source: 'tools/buildings/export_meshy_hall.py', evidence: 'export_meshy_hall.py OUT_IDLE / OUT_WRECK' },
  { id: 'gate-wrecks', match: /^art\/meshes\/buildings\/(compound_gate|compound_gate_ns)_wreck\.glb$/, kind: 'generator', source: 'tools/buildings/export_gate.py', evidence: 'export_gate.py OUT_GATE_WRECK / OUT_GATE_NS_WRECK (the standing gates fall to the stem .blend the same script saves)' },
  { id: 'barrier-wrecks', match: /^art\/meshes\/buildings\/(sandbag_post|sandbag_wall|t_wall)_wreck\.glb$/, kind: 'generator', source: 'tools/buildings/export_barriers.py', evidence: 'export_barriers.py OUT_*_WRECK (the standing barriers fall to the stem .blend the same script saves)' },
  {
    id: 'field-works',
    match: /^art\/meshes\/buildings\/(kdf_(aid_post|intel_centre|medic_station|outpost|workshop)(_construction|_wreck)?|kdf_forward_camp_(construction|wreck)|militia_(field_clinic|firing_position|observation_post|weapons_workshop)(_wreck)?)\.glb$/,
    kind: 'generator',
    source: 'tools/buildings/export_fw_works.py',
    evidence: 'export_fw_works.py KDF / MILITIA builders, "Writes, per building, art/meshes/buildings/<id>.glb ... <id>_wreck.glb ... <id>_construction.glb" (kdf_forward_camp.glb falls to its BLEND_SOURCES stem .blend)',
    scriptBuildsSuffix: /_(construction|wreck)$/,
  },
  // ---- campaign, decor, props, vfx -------------------------------------------------------------------------------
  { id: 'meshy-world', match: /^art\/meshes\/campaign\/sahar_basin\.glb$/, kind: 'generator', source: 'tools/campaign/export_meshy_world.py', evidence: 'export_meshy_world.py OUT_DEFAULT; art/src/campaign/sahar_basin.blend is tools/render_campaign_map.py\'s August board scene' },
  { id: 'meshy-decor', match: /^art\/meshes\/decor\/(boulder|bush|desert_tree|grass|rock|sand|slab|tree)_[0-2]\.glb$/, kind: 'generator', source: 'tools/terrain/export_meshy_decor.py', evidence: 'export_meshy_decor.py "Writes ... art/meshes/decor/<family>_<variant>.glb", FAMILY_TARGET', scriptBuildsSuffix: /_[0-2]$/ },
  { id: 'meshy-cedar', match: /^art\/meshes\/decor\/cedar_[0-2]\.glb$/, kind: 'generator', source: 'tools/terrain/fit_meshy_cedar.py', evidence: 'fit_meshy_cedar.py "OUTPUT: art/meshes/decor/cedar_{0,1,2}.glb"', scriptBuildsSuffix: /_[0-2]$/ },
  { id: 'light-terebinth', match: /^art\/meshes\/decor\/terebinth_0\.glb$/, kind: 'generator', source: 'tools/terrain/fit_light_terebinth.py', evidence: 'fit_light_terebinth.py "OUTPUT: art/meshes/decor/terebinth_0.glb"; it also saves art/src/terrain/highland/terebinth_0.blend' },
  { id: 'code-olive', match: /^art\/meshes\/decor\/olive_0\.glb$/, kind: 'generator', source: 'tools/terrain/build_olive.py', evidence: 'build_olive.py "OUTPUT: `art/meshes/decor/olive_0.glb` and `art/src/terrain/highland/olive_0.blend`"; built by code, no source model' },
  { id: 'meshy-ditch', match: /^art\/meshes\/decor\/ditch_0\.glb$/, kind: 'generator', source: 'tools/terrain/export_meshy_ditch.py', evidence: 'export_meshy_ditch.py OUT_DIR, art/meshes/decor/ditch_0.glb' },
  {
    id: 'meshy-props',
    match: /^art\/meshes\/props\/(jersey_barrier|laundry_line|rebar|satellite_dish|tyre_pile|water_tank|wrecked_car)\.glb$/,
    kind: 'generator',
    source: 'tools/terrain/export_meshy_props.py',
    evidence: 'export_meshy_props.py PROP_TARGET (825cd5519 rebuilt the seven); the same-stem art/src/terrain/real .blends are GH-2049 unshipped finishes (46e90e267)',
  },
  { id: 'meshy-tunnel', match: /^art\/meshes\/props\/(spoil_heap|tunnel_mouth|tunnel_mouth_collapsed|tunnel_vent|tunnel_vent_collapsed)\.glb$/, kind: 'generator', source: 'tools/terrain/export_meshy_tunnel.py', evidence: 'export_meshy_tunnel.py OUT_MOUTH / OUT_VENT / OUT_SPOIL and their _COLLAPSED' },
  { id: 'meshy-vfx', match: /^art\/meshes\/vfx\/(explosion_burst|muzzle_flash|smoke_plume)\.glb$/, kind: 'generator', source: 'tools/export_mesh_vfx.py', evidence: 'export_mesh_vfx.py SPECS, OUT_DIR art/meshes/vfx/<asset_id>.glb' },
  // ---- infantry teams (art/meshes/<team>.glb); a team with a same-stem .blend falls to the default -----------------
  {
    id: 'meshy-crew-teams',
    match: /^art\/meshes\/(at_nlos_team|atgm_cell|breach_team|charge_squad|digger_crew|manpad_team|militia_cell|mortar_crew|recoilless_team|rpg_team|sarim_rifles|sniper_team)\.glb$/,
    kind: 'generator',
    source: 'tools/units/import_meshy_crew_team.py',
    evidence: 'tools/units/rig.py TEAM_MESH_OWNER',
  },
  { id: 'meshy-moto-rpg', match: /^art\/meshes\/moto_rpg\.glb$/, kind: 'generator', source: 'tools/units/import_meshy_moto_rpg.py', evidence: 'tools/units/rig.py TEAM_MESH_OWNER' },
  { id: 'meshy-dog', match: /^art\/meshes\/ugv_recon_dog\.glb$/, kind: 'generator', source: 'tools/units/import_meshy_dog.py', evidence: 'tools/units/rig.py TEAM_MESH_OWNER' },
  { id: 'meshy-officers', match: /^art\/meshes\/(officer_engineer|officer_fires|officer_infantry)\.glb$/, kind: 'generator', source: 'tools/units/import_meshy_officers.py', evidence: 'import_meshy_officers.py "Writes art/meshes/officer_infantry.glb, officer_fires.glb, officer_engineer.glb"' },
  { id: 'meshy-zikit', match: /^art\/meshes\/recon_zikit\.glb$/, kind: 'generator', source: 'tools/units/import_meshy_zikit_team.py', evidence: 'import_meshy_zikit_team.py "Writes art/meshes/recon_zikit.glb"' },
];

/**
 * The default, after `RULES`: a tracked `<stem>.blend` for a GLB `<stem>.glb`, in a folder corresponding to the
 * GLB's: `art/meshes/<f>` takes `art/src/<f>` and `art/parts/<f>` (exactly those folders), plus
 * `STEM_BLEND_FOLDERS[art/meshes/<f>]`.
 */
export const STEM_BLEND = { id: 'stem-blend', roots: ['art/src', 'art/parts'] } as const;

/** Extra source folders for the stem default, where today's tree does not mirror `art/meshes/`. Literals. */
export const STEM_BLEND_FOLDERS: Readonly<Record<string, readonly string[]>> = {
  // The infantry teams sit at the root of art/meshes/; their importers save the session to art/src/units/
  // (CREW_BLEND_OUT / SKINNED_BLEND_OUT), the grenadier's to art/src/infantry/. art/parts/inf_kit/<team>.blend is
  // the kit fitter's part library, not a team's source, so art/parts is deliberately NOT mapped here.
  'art/meshes': ['art/src/units', 'art/src/infantry'],
  // Wetland P3 (e88bc95c7): reeds, wet grass, the culvert and the bale are procedural Blender saved there.
  'art/meshes/decor': ['art/src/terrain/wetland'],
  'art/meshes/props': ['art/src/terrain/wetland'],
  // The helicopters and the strike jet save their export sessions to art/src/aircraft/.
  'art/meshes/vehicles': ['art/src/aircraft'],
  'art/meshes/vfx': ['art/src/aircraft'],
};

/** The folders the stem default searches for a GLB in `glbFolder` (`art/meshes` or `art/meshes/...`). */
export function stemBlendFolders(glbFolder: string): string[] {
  const rel = glbFolder.slice('art/meshes'.length); // '' or '/vehicles'
  return [...STEM_BLEND.roots.map((r) => `${r}${rel}`), ...(STEM_BLEND_FOLDERS[glbFolder] ?? [])];
}

export interface Entry {
  readonly glb: string;
  readonly folder: string;
  readonly verdict: Verdict;
  /** The rule that decided it: a `RULES` id, `stem-blend`, or `none`. */
  readonly rule: string;
  /** The tracked source(s) found, or, for an orphan, why not. */
  readonly sources: readonly string[];
  readonly reason?: string;
}

export interface FolderCount { blend: number; generator: number; exempt: number; orphan: number; total: number }

export interface Census {
  readonly entries: readonly Entry[];
  readonly folders: ReadonlyMap<string, FolderCount>;
  readonly total: FolderCount;
  readonly orphans: readonly Entry[];
  readonly perRule: ReadonlyMap<string, number>;
  /** `RULES` ids that matched no GLB: a rule gone stale. */
  readonly unusedRules: readonly string[];
}

const basename = (p: string): string => p.slice(p.lastIndexOf('/') + 1);
const dirname = (p: string): string => p.slice(0, p.lastIndexOf('/'));

function substitute(template: string, m: RegExpMatchArray): string {
  return template.replace(/\$(\d)/g, (_, d: string) => m[Number(d)] ?? '');
}

/** Classify one GLB against `rules`, then the stem default. `tracked` is every tracked source path. */
export function classify(glb: string, tracked: ReadonlySet<string>, rules: readonly Rule[] = RULES): Omit<Entry, 'folder'> {
  if (!glb.endsWith('.glb')) {
    return { glb, verdict: 'orphan', rule: 'extension', sources: [], reason: 'its extension is not lowercase .glb; listed, never classified' };
  }
  for (const rule of rules) {
    const m = glb.match(rule.match);
    if (!m) continue;
    if (rule.kind === 'exempt') return { glb, verdict: 'exempt', rule: rule.id, sources: [] };
    const source = substitute(rule.source ?? '', m);
    if (tracked.has(source)) return { glb, verdict: rule.kind, rule: rule.id, sources: [source] };
    return { glb, verdict: 'orphan', rule: rule.id, sources: [], reason: `rule ${rule.id} names ${source || '(no source)'}, which is not a tracked file` };
  }
  const stem = basename(glb).replace(/\.glb$/, '');
  const folders = stemBlendFolders(dirname(glb));
  const blends = folders.map((d) => `${d}/${stem}.blend`).filter((p) => tracked.has(p));
  if (blends.length > 0) return { glb, verdict: 'blend', rule: STEM_BLEND.id, sources: blends };
  return { glb, verdict: 'orphan', rule: 'none', sources: [], reason: `no rule matches and no tracked ${stem}.blend in ${folders.join(', ')}` };
}

const zero = (): FolderCount => ({ blend: 0, generator: 0, exempt: 0, orphan: 0, total: 0 });

/**
 * The census. `glbPaths` and `sourcePaths` are repo-relative paths as `git ls-files` prints them; anything in
 * `glbPaths` that is not under `art/meshes/` with a `.glb` extension (any case) is ignored. Pure: it reads nothing but its arguments.
 */
export function census(glbPaths: readonly string[], sourcePaths: readonly string[], rules: readonly Rule[] = RULES): Census {
  const tracked = new Set(sourcePaths);
  // Any case: a `.GLB` is kept so `classify` can list it, never dropped.
  const glbs = [...new Set(glbPaths)].filter((p) => p.startsWith('art/meshes/') && /\.glb$/i.test(p)).sort();
  const entries: Entry[] = [];
  const folders = new Map<string, FolderCount>();
  const total = zero();
  const perRule = new Map<string, number>();
  for (const glb of glbs) {
    const e: Entry = { ...classify(glb, tracked, rules), folder: dirname(glb) };
    entries.push(e);
    const f = folders.get(e.folder) ?? zero();
    f[e.verdict]++; f.total++; total[e.verdict]++; total.total++;
    folders.set(e.folder, f);
    perRule.set(e.rule, (perRule.get(e.rule) ?? 0) + 1);
  }
  return {
    entries,
    folders: new Map([...folders].sort(([a], [b]) => a.localeCompare(b))),
    total,
    orphans: entries.filter((e) => e.verdict === 'orphan'),
    perRule,
    unusedRules: rules.filter((r) => !perRule.has(r.id)).map((r) => r.id),
  };
}

export function formatCensus(c: Census): string {
  const out: string[] = [];
  const row = (name: string, f: FolderCount): string =>
    `${name.padEnd(24)} ${String(f.blend).padStart(5)} ${String(f.generator).padStart(9)} ${String(f.exempt).padStart(6)} ${String(f.orphan).padStart(6)} ${String(f.total).padStart(5)}`;
  out.push('GLB source census (GH-2329): tracked art/meshes/**.glb against tracked sources. Report only.');
  out.push('');
  out.push(`${'folder'.padEnd(24)} ${'blend'.padStart(5)} ${'generator'.padStart(9)} ${'exempt'.padStart(6)} ${'orphan'.padStart(6)} ${'total'.padStart(5)}`);
  for (const [name, f] of c.folders) out.push(row(name, f));
  out.push(row('TOTAL', c.total));
  out.push('');
  out.push('per rule:');
  for (const [id, n] of [...c.perRule].sort(([a], [b]) => a.localeCompare(b))) out.push(`  ${id.padEnd(26)} ${n}`);
  if (c.unusedRules.length > 0) out.push(`rules that matched no GLB: ${c.unusedRules.join(', ')}`);
  out.push('');
  out.push(`orphans (${c.orphans.length}):`);
  for (const o of c.orphans) out.push(`  ${o.glb}  -- ${o.reason ?? ''}`);
  return out.join('\n');
}

function gitLsFiles(root: string, paths: readonly string[]): string[] {
  const raw = execFileSync('git', ['ls-files', '-z', '--', ...paths], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return raw.split('\0').filter((p) => p.length > 0);
}

if (isMain(import.meta.url, process.argv[1])) {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const glbs = gitLsFiles(root, ['art/meshes']).filter((p) => /\.glb$/i.test(p));
  const sources = gitLsFiles(root, ['art/src', 'art/parts', 'tools']);
  console.log(formatCensus(census(glbs, sources)));
  process.exitCode = 0;
}
