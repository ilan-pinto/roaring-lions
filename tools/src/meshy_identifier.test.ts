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
    const half = entries.filter(([, e]) => e.verified === true && stampOf(e) === null).map(([f]) => f);
    expect(half).toEqual([]);
  });
  it('pending entries are a ratchet: the count may only fall', () => {
    // 151 on 30 Nov 2026: the raw downloads are on the Mac, and no entry is verified in the cloud. Lower this as
    // entries are verified and stamped; never raise it.
    const pending = entries.filter(([, e]) => stampOf(e) === null).length;
    expect(pending).toBeLessThanOrEqual(151);
  });
});

describe('every complete entry is stamped, in both twins', () => {
  const complete = entries.flatMap(([f, e]) => {
    const s = stampOf(e);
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
  it('a pending entry carries no stamp (an unverified identifier is a claim nobody checked)', () => {
    const stamped = entries
      .filter(([, e]) => stampOf(e) === null)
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
