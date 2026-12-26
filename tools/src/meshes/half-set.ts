/**
 * The second, half-size set of unit meshes, which a MISSION loads (GH-3179; the lead: "Yes, half size" for vehicles, 25 Dec
 * 2026, and "Yes, smaller ones" for soldiers and civilians, 26 Dec 2026).
 *
 * `assets/meshes/<path>` (full pictures: the Garage, the menu scene and the plates) -> `assets/meshes-half/<path>`
 * (pictures halved each way but the metal-roughness one, everything else byte for byte; `tools/vehicles/half_set.py`). It
 * sits BESIDE `assets/meshes/`, not inside it, so that directory stays a one-to-one mirror of `art/meshes/`. Which paths:
 * every unit, by its folder (`hasHalfCopy`), never by a list.
 *
 * `pnpm encode:meshes` writes it and `-- --check` judges it. Each copy is recorded in `assets/meshes/manifest.json` with
 * the hash of the full file it was cut from and its own hash, so it reads as stale when the mesh changes, when the copy
 * is missing or replaced by anything else, and when `HALF_RECIPE` is bumped. **Bump `HALF_RECIPE` when the filter
 * changes** (`patch_metal_glb.half_picture`): the hashes cannot see that.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';

export const HALF_DIR = 'meshes-half';
export const HALF_RECIPE = '1: mean of four texels, colour in linear light, JPEG q95 4:4:4';

export interface HalfEntry {
  /** sha256 of the full shipped file the copy was cut from. */
  readonly from: string;
  /** sha256 of the copy itself. */
  readonly sha: string;
}

export interface HalfManifest {
  readonly recipe: string;
  /** Relative path under `assets/meshes-half/` -> what it was made from and what it is. */
  readonly files: Record<string, HalfEntry>;
}

/** Which mesh paths (relative to `assets/meshes/`) have a half-size copy, pictures or not: the foot teams and the wounded at
 *  the root, the civilians and the vehicles. Buildings, decor, props, the backdrop and the effects have folders of their own. */
export const hasHalfCopy = (rel: string): boolean => !rel.includes('/') || rel.startsWith('civilians/') || rel.startsWith('vehicles/');

const shaOf = (file: string): string | null => (existsSync(file) ? createHash('sha256').update(readFileSync(file)).digest('hex') : null);

function glbs(dir: string, prefix = ''): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .flatMap((e) => {
      const rel = prefix ? `${prefix}/${e.name}` : e.name;
      if (e.isDirectory()) return glbs(path.join(dir, e.name), rel);
      return e.name.endsWith('.glb') ? [rel] : [];
    });
}

export interface HalfState {
  /** Copies that are missing, cut from another file, altered, or cut by another recipe. */
  stale: string[];
  /** Copies with no unit mesh behind them. */
  orphans: string[];
}

/** Compare the copies under `assets/` with the manifest and the full files. Reads only. */
export function halfState(assets: string, rels: readonly string[], manifest: HalfManifest | undefined): HalfState {
  const wanted = rels.filter(hasHalfCopy);
  const stale = wanted.filter((rel) => {
    const entry = manifest?.recipe === HALF_RECIPE ? manifest.files[rel] : undefined;
    if (entry === undefined) return true;
    return shaOf(path.join(assets, 'meshes', rel)) !== entry.from || shaOf(path.join(assets, HALF_DIR, rel)) !== entry.sha;
  });
  const orphans = glbs(path.join(assets, HALF_DIR)).filter((rel) => !wanted.includes(rel));
  return { stale, orphans };
}

/** Cut the stale copies, drop the orphans, and return the manifest block that now describes the directory. */
export function writeHalfSet(repo: string, rels: readonly string[], manifest: HalfManifest | undefined): HalfManifest {
  const assets = path.join(repo, 'assets');
  const { stale, orphans } = halfState(assets, rels, manifest);
  if (stale.length > 0) {
    const args = stale.flatMap((rel) => [path.join(assets, 'meshes', rel), path.join(assets, HALF_DIR, rel)]);
    const run = spawnSync('python3', [path.join(repo, 'tools', 'vehicles', 'half_set.py'), ...args], { stdio: 'inherit' });
    if (run.status !== 0) throw new Error(`half_set.py failed (status ${run.status}); it needs python3 with Pillow and numpy`);
    console.log(`half-size set: cut ${stale.length} cop${stale.length === 1 ? 'y' : 'ies'}: ${stale.join(', ')}`);
  }
  for (const rel of orphans) rmSync(path.join(assets, HALF_DIR, rel));
  if (orphans.length > 0) console.log(`half-size set: removed ${orphans.join(', ')}`);
  const files: Record<string, HalfEntry> = {};
  for (const rel of rels.filter(hasHalfCopy)) {
    const from = shaOf(path.join(assets, 'meshes', rel));
    const sha = shaOf(path.join(assets, HALF_DIR, rel));
    if (from === null || sha === null) throw new Error(`half-size set: ${rel} has no ${from === null ? 'full file' : 'copy'}`);
    files[rel] = { from, sha };
  }
  return { recipe: HALF_RECIPE, files };
}
