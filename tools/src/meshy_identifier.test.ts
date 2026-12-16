/**
 * GH-1422 (Meshy Terms of Service section 2.4): every Meshy-origin shipped GLB carries Meshy's machine-readable
 * identifier, the raw `asset.generator`, as `asset.extras.rl_source_generator`.
 *
 * The register (`docs/ASSET_PROVENANCE.md`, the list `art/ATTRIBUTION.md` defers to) says which files are
 * Meshy-origin; `art/meshy/source-generators.json` says, per file, which raw generators it must carry. Each check
 * below was seen red under the mutation named beside it (the commit message lists them).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRDracoMeshCompression } from '@gltf-transform/extensions';
import { draco } from '@gltf-transform/functions';
import draco3d from 'draco3dgltf';
import {
  adoptionsFor,
  derivedProblems,
  isDerived,
  resolveEntry,
  stampFor,
  type AnyEntry,
  type ManifestEntry,
  pictureUnitOf,
  readPictures,
  readManifest,
  readStamp,
  splitGlb,
  stampGlb,
  stampOf,
  stampProblem,
  twinOf,
  type Stamp,
} from './meshes/meshy-identifier';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const manifest = readManifest();
const entries = Object.entries(manifest.files);
/** Source entries only: a derived entry (GH-2017) is never pending, verified or stamped on its own. */
const sourceEntries = entries.filter((kv): kv is [string, ManifestEntry] => !isDerived(kv[1]));

/** The register's Meshy-origin set, from the one register parser. */
const meshyOrigin = JSON.parse(
  execFileSync('python3', [path.join(REPO, 'tools', 'meshy_identifier.py'), '--list-meshy-origin'], { cwd: REPO, encoding: 'utf8' })
) as string[];

// Literal oracle: a value Meshy writes, and a task id shaped like one.
const STAMP: Stamp = { generators: ['meshy-scene'], tasks: ['0123abcd-0000-4000-8000-000000000000'] };
const FIXTURE = 'art/meshes/props/round_bale.glb';

describe('the manifest covers the register', () => {
  it('the register names at least one Meshy-origin GLB', () => {
    // mutation: is_meshy_cell returns False -> an empty list, and every loop below would pass vacuously
    expect(meshyOrigin.length).toBeGreaterThan(100);
  });
  it('has exactly one entry per Meshy-origin GLB, and no other', () => {
    // mutation: delete one entry from source-generators.json -> the file is named as missing
    expect(Object.keys(manifest.files).sort()).toEqual([...meshyOrigin].sort());
  });
  it('every entry is either complete or pending, never half-verified', () => {
    // mutation: set verified true on an entry with a null generator -> named here
    const half = sourceEntries.filter(([, e]) => e.verified === true && stampOf(e) === null).map(([f]) => f);
    expect(half).toEqual([]);
  });
  it('pending entries are a ratchet: the count may only fall', () => {
    // 151 on 30 Nov 2026: the raw downloads are on the Mac, and no entry is verified in the cloud. Lower this as
    // entries are verified and stamped; never raise it.
    // GH-2017: a derived entry waits on its parent's sources and is not a new pending source, so it is not counted.
    const pending = sourceEntries.filter(([, e]) => stampOf(e) === null).length;
    expect(pending).toBeLessThanOrEqual(151);
  });
  it('every derived entry names a Meshy-origin source entry that exists', () => {
    // mutation: shanty_lod1's derived_from pointed at house_lod1.glb (not Meshy-origin) -> named here
    expect(derivedProblems(manifest.files, new Set(meshyOrigin), (f) => existsSync(path.join(REPO, f)))).toEqual([]);
  });
});

describe('a derived entry resolves to its parent, and the gate refuses a bad parent (red first, GH-2017)', () => {
  // Literal fixtures: never the shipped manifest.
  const SRC_DONE: ManifestEntry = { verified: true, sources: [{ task: 'aaaa', folder: null, generator: 'meshy-scene' }] };
  const SRC_PENDING: ManifestEntry = { verified: false, sources: [{ task: 'bbbb', folder: null, generator: null }] };
  const files: Record<string, AnyEntry> = {
    'art/meshes/a.glb': SRC_DONE,
    'art/meshes/b.glb': SRC_PENDING,
    'art/meshes/a_lod1.glb': { derived_from: 'art/meshes/a.glb', how: 'decimated' },
    'art/meshes/b_lod1.glb': { derived_from: 'art/meshes/b.glb', how: 'decimated' },
  };
  const origin = new Set(['art/meshes/a.glb', 'art/meshes/b.glb', 'art/meshes/a_lod1.glb', 'art/meshes/b_lod1.glb']);
  const all = (): boolean => true;
  it('carries its parent\'s stamp when the parent is complete, and none while it is pending', () => {
    // mutation: resolveEntry returns the derived entry itself -> stampOf reads no sources and a_lod1 gets null
    expect(resolveEntry(files, 'art/meshes/a_lod1.glb')).toBe(SRC_DONE);
    expect(stampFor(files, 'art/meshes/a_lod1.glb')).toEqual({ generators: ['meshy-scene'], tasks: ['aaaa'] });
    expect(stampFor(files, 'art/meshes/b_lod1.glb')).toBeNull();
  });
  it('accepts a well-formed derived entry', () => {
    expect(derivedProblems(files, origin, all)).toEqual([]);
  });
  it('refuses a parent with no manifest entry, a non-Meshy parent, a derived parent, a missing file and no how', () => {
    // mutation: drop any one arm of derivedProblems -> its line is missing here
    const bad: Record<string, AnyEntry> = {
      ...files,
      'art/meshes/x.glb': { derived_from: 'art/meshes/nowhere.glb', how: 'decimated' },
      'art/meshes/y.glb': { derived_from: 'art/meshes/a_lod1.glb', how: 'decimated' },
      'art/meshes/z.glb': { derived_from: 'art/meshes/a.glb', how: ' ' },
    };
    const originY = new Set([...origin, 'art/meshes/nowhere.glb']);
    expect(derivedProblems(bad, origin, all)).toEqual([
      'art/meshes/x.glb: derived_from art/meshes/nowhere.glb is not Meshy-origin in the register',
      'art/meshes/y.glb: derived_from art/meshes/a_lod1.glb is itself derived (name the source)',
      'art/meshes/z.glb: derived entry has no `how`',
    ]);
    expect(derivedProblems(bad, originY, (f) => f !== 'art/meshes/nowhere.glb')).toEqual([
      'art/meshes/x.glb: derived_from art/meshes/nowhere.glb has no manifest entry',
      'art/meshes/x.glb: derived_from art/meshes/nowhere.glb is missing on disk',
      'art/meshes/y.glb: derived_from art/meshes/a_lod1.glb is itself derived (name the source)',
      'art/meshes/z.glb: derived entry has no `how`',
    ]);
    expect(resolveEntry(bad, 'art/meshes/y.glb')).toBeNull();
  });
});

describe('every complete entry is stamped, in both twins', () => {
  const complete = entries.flatMap(([f]) => {
    const s = stampFor(manifest.files, f);
    return s ? [[f, s] as const] : [];
  });
  it('each carries exactly its manifest stamp', () => {
    const problems: string[] = [];
    for (const [rel, stamp] of complete) {
      for (const file of [rel, twinOf(rel)]) {
        const abs = path.join(REPO, file);
        const why = existsSync(abs) ? stampProblem(readFileSync(abs), stamp) : 'missing';
        if (why !== null) problems.push(`${file}: ${why}`);
      }
    }
    expect(problems).toEqual([]);
  });
  // Its own timeout: it reads both twins of every pending entry (about 300 GLBs); cold, that ran 9 s against vitest's 5 s default.
  it('a pending entry carries no stamp (an unverified identifier is a claim nobody checked)', { timeout: 60_000 }, () => {
    const stamped = entries
      .filter(([f]) => stampFor(manifest.files, f) === null)
      .flatMap(([f]) => [f, twinOf(f)])
      .filter((f) => existsSync(path.join(REPO, f)) && readStamp(readFileSync(path.join(REPO, f))) !== null);
    expect(stamped).toEqual([]);
  });
});

describe('the gate refuses a GLB without the identifier (red first)', () => {
  const raw = readFileSync(path.join(REPO, FIXTURE));
  const stamped = stampGlb(raw, STAMP);
  it('accepts the stamped fixture', () => {
    expect(stampProblem(stamped, STAMP)).toBeNull();
  });
  it('refuses the identifier stripped', () => {
    // mutation: stampProblem returns null when got is null -> this goes green on an unstamped file
    const { json, tail } = splitGlb(stamped);
    delete ((json.asset as Record<string, unknown>).extras as Record<string, unknown>).rl_source_generator;
    const glb = rebuild(json, tail);
    expect(stampProblem(glb, STAMP)).toMatch(/rl_source_generator missing/);
    expect(stampProblem(raw, STAMP)).toMatch(/rl_source_generator missing/);
  });
  it('refuses an empty or altered identifier', () => {
    expect(stampProblem(stampGlb(raw, { generators: [], tasks: STAMP.tasks }), STAMP)).toMatch(/empty/);
    // mutation: drop the generators comparison -> an altered value passes
    expect(stampProblem(stampGlb(raw, { generators: ['Khronos glTF Blender I/O v4.4.55'], tasks: STAMP.tasks }), STAMP)).toMatch(
      /manifest says \["meshy-scene"\]/
    );
    expect(stampProblem(stampGlb(raw, { generators: STAMP.generators, tasks: ['x'] }), STAMP)).toMatch(/rl_meshy_tasks/);
  });
  it('the stamp changes the JSON chunk only: every byte after it is identical', () => {
    // mutation: joinGlb pads the tail -> the bytes differ
    expect(splitGlb(stamped).tail.equals(splitGlb(raw).tail)).toBe(true);
    expect(stamped.length % 4).toBe(0);
    expect(stamped.readUInt32LE(8)).toBe(stamped.length);
    const before = splitGlb(raw).json;
    const after = splitGlb(stamped).json;
    const { extras, ...assetAfter } = after.asset as Record<string, unknown>;
    expect(extras).toEqual({ rl_source_generator: ['meshy-scene'], rl_meshy_tasks: STAMP.tasks });
    expect({ ...after, asset: assetAfter }).toEqual(before);
  });
  it('restamping keeps the other extras and is idempotent', () => {
    const { json, tail } = splitGlb(raw);
    (json.asset as Record<string, unknown>).extras = { keep: 1 };
    const once = stampGlb(rebuild(json, tail), STAMP);
    expect(((splitGlb(once).json.asset as Record<string, unknown>).extras as Record<string, unknown>).keep).toBe(1);
    expect(stampGlb(once, STAMP).equals(once)).toBe(true);
  });
});

describe('gltf-transform keeps the identifier (encode:meshes, the graft passes)', () => {
  it('survives a NodeIO read, a Draco encode and a write', async () => {
    // mutation: stampGlb writes asset.extras under a key gltf-transform drops (e.g. asset.rl_source_generator) -> red
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
      'draco3d.decoder': await draco3d.createDecoderModule(),
      'draco3d.encoder': await draco3d.createEncoderModule(),
    });
    const doc = await io.readBinary(new Uint8Array(stampGlb(readFileSync(path.join(REPO, FIXTURE)), STAMP)));
    doc.createExtension(KHRDracoMeshCompression).setRequired(true);
    await doc.transform(draco());
    const out = Buffer.from(await io.writeBinary(doc));
    expect(stampProblem(out, STAMP)).toBeNull();
  });
});

function rebuild(json: Record<string, unknown>, tail: Buffer): Buffer {
  // A second, independent writer for the fixtures: JSON padded with spaces, header recomputed.
  let text = Buffer.from(JSON.stringify(json));
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const head = Buffer.alloc(20);
  head.write('glTF', 0, 'ascii');
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + text.length + tail.length, 8);
  head.writeUInt32LE(text.length, 12);
  head.write('JSON', 16, 'ascii');
  return Buffer.concat([head, text, tail]);
}

describe('a stamp keeps the pictures of a stamped unit current (art-freshness.test.ts)', () => {
  // Literal oracle: hashes written out, never computed by the code under test.
  const OLD = 'a'.repeat(64);
  const NEW = 'b'.repeat(64);
  const OTHER = 'c'.repeat(64);
  const pictures = [
    { ledger: 'plate:at_team', unit: 'at_team', recorded: OLD }, // current against the old bytes: adopted
    { ledger: 'portrait:at_team', unit: 'at_team', recorded: OTHER }, // already stale: never laundered
    { ledger: 'closeup:at_team_armour', unit: 'at_team', recorded: OTHER }, // stale on record, adopted against OLD: re-pinned
    { ledger: 'plate:mortar_team', unit: 'mortar_team', recorded: OLD }, // another unit: untouched
    { ledger: 'kit-plate:at_team', unit: 'at_team', recorded: undefined }, // no hash recorded: stays failing
  ];
  const adopted = { 'closeup:at_team_armour': OLD };
  it('pins exactly the pictures that were current before the stamp', () => {
    // mutation: drop the `adopted[p.ledger] === oldHash` arm -> the close-up is missing; drop the recorded arm -> the plate is
    expect(adoptionsFor(pictures, 'at_team', OLD, NEW, adopted)).toEqual({ 'plate:at_team': NEW, 'closeup:at_team_armour': NEW });
  });
  it('never adopts a picture that was already stale, or another unit', () => {
    // mutation: `if (p.unit !== unit) continue` removed -> plate:mortar_team appears; the hash test inverted -> the portrait appears
    const got = adoptionsFor(pictures, 'at_team', OLD, NEW, adopted);
    expect(got['portrait:at_team']).toBeUndefined();
    expect(got['kit-plate:at_team']).toBeUndefined();
    expect(got['plate:mortar_team']).toBeUndefined();
    expect(adoptionsFor(pictures, 'at_team', OTHER.replace('c', 'd'), NEW, adopted)).toEqual({});
  });
  it('maps a shipped twin to the unit art-freshness hashes it as, and nothing else', () => {
    expect(pictureUnitOf('assets/meshes/at_team.glb')).toBe('at_team');
    expect(pictureUnitOf('assets/meshes/vehicles/apc_eitan.glb')).toBe('apc_eitan');
    expect(pictureUnitOf('assets/meshes/buildings/house.glb')).toBeNull();
    expect(pictureUnitOf('art/meshes/at_team.glb')).toBeNull();
  });
  it('reads the same pictures art-freshness does: every adopted ledger entry names one of them', () => {
    // mutation: drop the close-up source from readPictures -> every adopted closeup:* entry is named here
    const ledgers = new Set(readPictures().map((p) => p.ledger));
    expect(ledgers.size).toBeGreaterThan(100);
    const adoptedFile = JSON.parse(readFileSync(path.join(REPO, 'assets/ui/art-freshness-adopted.json'), 'utf8')) as { entries: Record<string, string> };
    expect(Object.keys(adoptedFile.entries).filter((k) => !ledgers.has(k))).toEqual([]);
  });
});
