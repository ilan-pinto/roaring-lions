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
 *   pnpm identify:meshes -- --check report what is missing or stale, change nothing, exit 1 if anything is
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SOURCE_GENERATOR_KEY = 'rl_source_generator';
export const MESHY_TASKS_KEY = 'rl_meshy_tasks';

const GLB_MAGIC = 0x46546c67; // 'glTF'
const CHUNK_JSON = 0x4e4f534a; // 'JSON'

export interface ManifestSource {
  readonly task: string;
  readonly folder: string | null;
  readonly generator: string | null;
}
export interface ManifestEntry {
  readonly verified: boolean;
  readonly sources: readonly ManifestSource[];
  readonly todo?: string;
}
export interface SourceManifest {
  readonly files: Readonly<Record<string, ManifestEntry>>;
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
  let stamped = 0;
  let pending = 0;
  const problems: string[] = [];
  for (const [rel, entry] of Object.entries(manifest.files)) {
    const stamp = stampOf(entry);
    if (stamp === null) {
      pending++;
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
      if (file === rel) {
        // The encode manifest keys a twin on its SOURCE's bytes; the twin was stamped the same way, so it stays current.
        const key = rel.replace(/^art\/meshes\//, '');
        if (key in encode.sources) encode.sources[key] = sha(after);
      }
    }
  }
  if (!check && stamped > 0) writeFileSync(ENCODE_MANIFEST, JSON.stringify(encode, null, 2) + '\n');
  console.log(`identify:meshes: ${stamped} file(s) stamped, ${pending} manifest entr${pending === 1 ? 'y' : 'ies'} pending`);
  for (const p of problems) console.error(`identify:meshes: ${p}`);
  return problems.length ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exitCode = main();
}
