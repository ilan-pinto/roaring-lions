/**
 * GH-1422: Meshy's machine-readable identifier (Meshy Terms of Service of 19 Sep 2026, section 2.4), kept in every
 * Meshy-origin shipped model.
 *
 * The raw Meshy download names itself in the glTF `asset.generator` (`meshy-scene`, `libmeshy`, or the exporter
 * Meshy's pipeline used; the GH-933 census in `docs/ASSET_PROVENANCE.md`). Our Blender re-export and every
 * gltf-transform pass write their own generator, so the raw value is carried instead in `asset.extras`:
 *
 *   - `rl_source_generator`: the distinct raw `asset.generator` values of the file's Meshy sources, in source order;
 *   - `rl_meshy_tasks`: the Meshy task ids those values were read from.
 *
 * The values come from `art/meshy/source-generators.json` (written by `tools/meshy_identifier.py`, confirmed by a
 * person). `pnpm identify:meshes` writes them into the JSON chunk of `art/meshes/<f>` and of its Draco twin
 * `assets/meshes/<f>` and touches no other byte (the BIN chunk is copied as is; the proof is printed per file), so
 * no Blender re-export is needed for a file already shipped. gltf-transform keeps `asset.extras` through a read and
 * a write, so the encode pass and the graft passes carry it (`tools/src/meshy_identifier.test.ts` pins that).
 *
 *   pnpm identify:meshes            stamp every complete manifest entry (both twins), and keep the encode manifest
 *                                   and the picture-freshness ledger current (see `adoptionsFor`)
 *   pnpm identify:meshes -- --check report what is missing or stale, change nothing, exit 1 if anything is
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from '../../is-main.mjs';

export const SOURCE_GENERATOR_KEY = 'rl_source_generator';
export const MESHY_TASKS_KEY = 'rl_meshy_tasks';

const GLB_MAGIC = 0x46546c67; // 'glTF'
const CHUNK_JSON = 0x4e4f534a; // 'JSON'

export interface ManifestSource {
  readonly task: string;
  readonly folder: string | null;
  readonly generator: string | null;
}
/** A Meshy-origin file made from Meshy tasks of its own: it is verified (or pending) on its own sources. */
export interface ManifestEntry {
  readonly verified: boolean;
  readonly sources: readonly ManifestSource[];
  readonly todo?: string;
}
/**
 * GH-2017: a file DERIVED from another manifest file by our own code (a LOD twin decimated from it, say), with no Meshy task
 * of its own. It is not a new Meshy source, so it is never pending on its own: it resolves to its parent's entry, carries the
 * parent's stamp when the parent is complete, and nothing while the parent is pending. The parent must be a source entry
 * (not itself derived) of a Meshy-origin file (`derivedProblems`).
 */
export interface DerivedEntry {
  readonly derived_from: string;
  readonly how: string;
}
export type AnyEntry = ManifestEntry | DerivedEntry;
export interface SourceManifest {
  readonly files: Readonly<Record<string, AnyEntry>>;
}

export function isDerived(e: AnyEntry): e is DerivedEntry {
  return typeof (e as { derived_from?: unknown }).derived_from === 'string';
}

/** The source entry `rel` resolves to: its own, or its parent's when derived; null when the parent is not a source entry. */
export function resolveEntry(files: Readonly<Record<string, AnyEntry>>, rel: string): ManifestEntry | null {
  const e = files[rel];
  if (e === undefined) return null;
  if (!isDerived(e)) return e;
  const parent = files[e.derived_from];
  return parent === undefined || isDerived(parent) ? null : parent;
}

/** The stamp `rel` must carry: its resolved entry's, or null (pending, or a derived entry whose parent is not usable). */
export function stampFor(files: Readonly<Record<string, AnyEntry>>, rel: string): Stamp | null {
  const e = resolveEntry(files, rel);
  return e === null ? null : stampOf(e);
}

/**
 * Every way a derived entry can be wrong, one line each: a parent with no manifest entry, a parent the register does not
 * call Meshy-origin, a parent that is itself derived (no chains: provenance names its source in one step), a parent file
 * missing on disk, and an empty `how`.
 */
export function derivedProblems(
  files: Readonly<Record<string, AnyEntry>>,
  meshyOrigin: ReadonlySet<string>,
  exists: (rel: string) => boolean
): string[] {
  const out: string[] = [];
  for (const [rel, e] of Object.entries(files)) {
    if (!isDerived(e)) continue;
    const p = e.derived_from;
    if (!meshyOrigin.has(p)) out.push(`${rel}: derived_from ${p} is not Meshy-origin in the register`);
    else if (files[p] === undefined) out.push(`${rel}: derived_from ${p} has no manifest entry`);
    else if (isDerived(files[p])) out.push(`${rel}: derived_from ${p} is itself derived (name the source)`);
    if (!exists(p)) out.push(`${rel}: derived_from ${p} is missing on disk`);
    if (typeof e.how !== 'string' || e.how.trim() === '') out.push(`${rel}: derived entry has no \`how\``);
  }
  return out;
}

/** What a GLB must carry: the distinct generators, and the tasks. */
export interface Stamp {
  readonly generators: readonly string[];
  readonly tasks: readonly string[];
}

/** A verified entry with a generator for every source; anything else is pending and is not stamped. */
export function stampOf(entry: ManifestEntry): Stamp | null {
  if (entry.verified !== true || entry.sources.length === 0) return null;
  if (!entry.sources.every((s) => typeof s.generator === 'string' && s.generator.length > 0)) return null;
  const generators: string[] = [];
  for (const s of entry.sources) if (!generators.includes(s.generator as string)) generators.push(s.generator as string);
  return { generators, tasks: entry.sources.map((s) => s.task) };
}

/** A GLB split into its JSON and the bytes after the JSON chunk (BIN and any other chunk), untouched. */
export interface SplitGlb {
  readonly json: Record<string, unknown>;
  readonly tail: Buffer;
}

export function splitGlb(buf: Buffer): SplitGlb {
  if (buf.length < 20 || buf.readUInt32LE(0) !== GLB_MAGIC) throw new Error('not a GLB');
  const len = buf.readUInt32LE(12);
  if (buf.readUInt32LE(16) !== CHUNK_JSON) throw new Error('GLB: first chunk is not JSON');
  const json = JSON.parse(buf.subarray(20, 20 + len).toString('utf8').replace(/[\s\0]+$/, '')) as Record<string, unknown>;
  return { json, tail: buf.subarray(20 + len) };
}

/** A GLB from a JSON object and the untouched tail: the JSON chunk padded with spaces to 4 bytes (glTF 2.0, 4.4.3). */
export function joinGlb(json: Record<string, unknown>, tail: Buffer): Buffer {
  let text = Buffer.from(JSON.stringify(json), 'utf8');
  const pad = (4 - (text.length % 4)) % 4;
  if (pad) text = Buffer.concat([text, Buffer.alloc(pad, 0x20)]);
  const head = Buffer.alloc(20);
  head.writeUInt32LE(GLB_MAGIC, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + text.length + tail.length, 8);
  head.writeUInt32LE(text.length, 12);
  head.writeUInt32LE(CHUNK_JSON, 16);
  return Buffer.concat([head, text, tail]);
}

function assetOf(json: Record<string, unknown>): Record<string, unknown> {
  const a = json.asset;
  if (a === null || typeof a !== 'object') throw new Error('GLB: no asset object');
  return a as Record<string, unknown>;
}

/** The GLB with the stamp written into `asset.extras` (other extras kept). Only the JSON chunk changes. */
export function stampGlb(buf: Buffer, stamp: Stamp): Buffer {
  const { json, tail } = splitGlb(buf);
  const asset = assetOf(json);
  const extras = asset.extras && typeof asset.extras === 'object' ? (asset.extras as Record<string, unknown>) : {};
  asset.extras = { ...extras, [SOURCE_GENERATOR_KEY]: [...stamp.generators], [MESHY_TASKS_KEY]: [...stamp.tasks] };
  return joinGlb(json, tail);
}

/** What `asset.extras` says, or null. */
export function readStamp(buf: Buffer): Stamp | null {
  const extras = assetOf(splitGlb(buf).json).extras as Record<string, unknown> | undefined;
  const g = extras?.[SOURCE_GENERATOR_KEY];
  const t = extras?.[MESHY_TASKS_KEY];
  if (!Array.isArray(g) || !Array.isArray(t)) return null;
  return { generators: g as string[], tasks: t as string[] };
}

/** null when the GLB carries exactly `want`; else why not. */
export function stampProblem(buf: Buffer, want: Stamp): string | null {
  const got = readStamp(buf);
  if (got === null) return `asset.extras.${SOURCE_GENERATOR_KEY} missing`;
  if (got.generators.length === 0) return `asset.extras.${SOURCE_GENERATOR_KEY} empty`;
  if (JSON.stringify(got.generators) !== JSON.stringify(want.generators)) {
    return `asset.extras.${SOURCE_GENERATOR_KEY} is ${JSON.stringify(got.generators)}, the manifest says ${JSON.stringify(want.generators)}`;
  }
  if (JSON.stringify(got.tasks) !== JSON.stringify(want.tasks)) {
    return `asset.extras.${MESHY_TASKS_KEY} is ${JSON.stringify(got.tasks)}, the manifest says ${JSON.stringify(want.tasks)}`;
  }
  return null;
}

const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
export const MANIFEST_PATH = path.join(REPO, 'art', 'meshy', 'source-generators.json');
const ENCODE_MANIFEST = path.join(REPO, 'assets', 'meshes', 'manifest.json');
const ADOPTED = path.join(REPO, 'assets', 'ui', 'art-freshness-adopted.json');
/** The sentence the ledger's `_why` carries once `identify:meshes` has pinned a picture. */
export const ADOPTION_WHY =
  'GH-1422: `pnpm identify:meshes` writes Meshy\'s AI identifier into a GLB\'s JSON chunk only (the BIN chunk, every vertex, texture and clip, is proved byte-identical per file), so it re-pins each picture of that unit that was current against the old bytes.';

/** One photograph of a GLB: a plate, kit plate, close-up or portrait, keyed as `art-freshness.test.ts` keys it. */
export interface Picture {
  readonly ledger: string;
  readonly unit: string;
  readonly recorded: string | undefined;
}

/** Every picture and the GLB hash it was made from, read from the same four sources as `art-freshness.test.ts`'s
 *  `collectRecorded` (the plate and kit-plate manifests, the close-up manifest, the portrait masters). */
export function readPictures(root: string = REPO): Picture[] {
  const json = <T>(rel: string): T => JSON.parse(readFileSync(path.join(root, rel), 'utf8')) as T;
  const out: Picture[] = [];
  for (const [rel, prefix] of [
    ['assets/ui/plates/units/manifest.json', 'plate'],
    ['assets/ui/plates/units/kit/manifest.json', 'kit-plate'],
  ] as const) {
    for (const [id, e] of Object.entries(json<{ plates: Record<string, { glb_sha256?: string }> }>(rel).plates)) {
      out.push({ ledger: `${prefix}:${id}`, unit: id, recorded: e.glb_sha256 });
    }
  }
  const cu = json<{ closeups: Record<string, { unit: string; glb_sha256?: string }> }>('assets/ui/garage/closeups/manifest.json');
  for (const [k, e] of Object.entries(cu.closeups)) out.push({ ledger: `closeup:${k}`, unit: e.unit, recorded: e.glb_sha256 });
  for (const sub of ['', 'lead/']) {
    const dir = path.join(root, 'art/portraits/masters', sub);
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.json'))) {
      const e = JSON.parse(readFileSync(path.join(dir, f), 'utf8')) as { unit: string; source_sha256?: string };
      out.push({ ledger: `portrait:${e.unit}`, unit: e.unit, recorded: e.source_sha256 });
    }
  }
  return out;
}

/** The unit a shipped twin is photographed as: `assets/meshes/vehicles/<u>.glb` or `assets/meshes/<u>.glb`, the two
 *  paths `art-freshness.test.ts` hashes. Anything else (a building, a prop, a backdrop) is pictured by nobody. */
export function pictureUnitOf(twin: string): string | null {
  const m = /^assets\/meshes\/(?:vehicles\/)?([^/]+)\.glb$/.exec(twin);
  return m ? m[1] : null;
}

/**
 * The `art-freshness-adopted.json` entries a metadata-only stamp of `unit`'s shipped GLB earns: every picture of that
 * unit that was CURRENT against the old bytes (made from them, or already adopted against them) is pinned to the new
 * hash, because the stamp moved only the JSON chunk and the BIN chunk (every vertex, every texture, every clip) is
 * byte-identical, which `main` proves per file before it writes. A picture that was already stale stays stale: the
 * stamp never launders an older drift.
 */
export function adoptionsFor(
  pictures: readonly Picture[],
  unit: string,
  oldHash: string,
  newHash: string,
  adopted: Readonly<Record<string, string>>
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of pictures) {
    if (p.unit !== unit) continue;
    if (p.recorded === oldHash || adopted[p.ledger] === oldHash) out[p.ledger] = newHash;
  }
  return out;
}

export function readManifest(file = MANIFEST_PATH): SourceManifest {
  return JSON.parse(readFileSync(file, 'utf8')) as SourceManifest;
}

/** `art/meshes/x.glb` -> its Draco twin `assets/meshes/x.glb`. */
export function twinOf(rel: string): string {
  return rel.replace(/^art\/meshes\//, 'assets/meshes/');
}

function main(): number {
  const check = process.argv.includes('--check');
  const manifest = readManifest();
  const encode = JSON.parse(readFileSync(ENCODE_MANIFEST, 'utf8')) as { sources: Record<string, string> };
  const ledger = JSON.parse(readFileSync(ADOPTED, 'utf8')) as { _why: string; entries: Record<string, string> };
  const pictures = readPictures();
  let adoptedCount = 0;
  let stamped = 0;
  let pending = 0;
  const problems: string[] = [];
  for (const rel of Object.keys(manifest.files)) {
    const stamp = stampFor(manifest.files, rel);
    if (stamp === null) {
      // A derived entry is not a pending source of its own (it waits on its parent's), so only source entries count.
      if (!isDerived(manifest.files[rel])) pending++;
      continue;
    }
    for (const file of [rel, twinOf(rel)]) {
      const abs = path.join(REPO, file);
      if (!existsSync(abs)) {
        problems.push(`${file}: missing`);
        continue;
      }
      const before = readFileSync(abs);
      const why = stampProblem(before, stamp);
      if (why === null) continue;
      if (check) {
        problems.push(`${file}: ${why}`);
        continue;
      }
      const after = stampGlb(before, stamp);
      // The proof, per file: the bytes after the JSON chunk are identical.
      const tailBefore = splitGlb(before).tail;
      const tailAfter = splitGlb(after).tail;
      if (!tailBefore.equals(tailAfter)) throw new Error(`${file}: the BIN chunk changed (it must not)`);
      writeFileSync(abs, after);
      stamped++;
      console.log(`${file.padEnd(58)} file ${sha(before).slice(0, 12)} -> ${sha(after).slice(0, 12)}  bin ${sha(tailBefore).slice(0, 12)} unchanged`);
      const unit = pictureUnitOf(file);
      if (unit !== null) {
        const pins = adoptionsFor(pictures, unit, sha(before), sha(after), ledger.entries);
        for (const [k, v] of Object.entries(pins)) {
          ledger.entries[k] = v;
          adoptedCount++;
          console.log(`  ${k} adopted against the stamped bytes (metadata only)`);
        }
      }
      if (file === rel) {
        // The encode manifest keys a twin on its SOURCE's bytes; the twin was stamped the same way, so it stays current.
        const key = rel.replace(/^art\/meshes\//, '');
        if (key in encode.sources) encode.sources[key] = sha(after);
      }
    }
  }
  if (!check && stamped > 0) writeFileSync(ENCODE_MANIFEST, JSON.stringify(encode, null, 2) + '\n');
  if (!check && adoptedCount > 0) {
    const entries = Object.fromEntries(Object.entries(ledger.entries).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    const why = ledger._why.includes(ADOPTION_WHY) ? ledger._why : `${ledger._why} ${ADOPTION_WHY}`;
    writeFileSync(ADOPTED, JSON.stringify({ ...ledger, _why: why, entries }, null, 2) + '\n');
  }
  console.log(`identify:meshes: ${stamped} file(s) stamped, ${pending} manifest entr${pending === 1 ? 'y' : 'ies'} pending`);
  for (const p of problems) console.error(`identify:meshes: ${p}`);
  return problems.length ? 1 : 0;
}

if (isMain(import.meta.url, process.argv[1])) {
  process.exitCode = main();
}
