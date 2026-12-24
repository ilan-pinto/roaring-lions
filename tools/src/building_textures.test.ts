// GH-3146: which ruins carry their standing building's pictures, read from the shipped files.
//
// The runtime names each embedded picture by the SHA-256 of its bytes and lets a model draw with another model's texture when
// the name and the sampling match (`packages/render/src/three/units/shared-textures.ts`). This spec says, from the FILES ON
// DISK alone, which ruins that covers. The digest here is node's own (`node:crypto`), not the runtime's, and the expected
// lists are literals: a re-bake that gives a ruin its own picture, or takes one away, turns this red and says which.
//
// What a red here means in play: a ruin on the first list that leaves it decodes and uploads a 2048 texture of its own on the
// frame it is first drawn (21.3 MiB with mipmaps, a 28 to 39 ms stall on an M3 Pro, GH-3146).
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { imageDigest } from '../../packages/render/src/three/units/shared-textures';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BUILDINGS = path.resolve(HERE, '..', '..', 'assets', 'meshes', 'buildings');

interface Picture {
  readonly sha: string;
  /** The glTF sampler, as JSON: wrap and filter, which the runtime's sampling comes from. */
  readonly sampler: string;
  readonly bytes: Buffer;
}
type Slot = 'base' | 'normal' | 'metalRoughness';

/** The pictures of a GLB's materials, slot by slot, from its JSON and binary chunks. */
function picturesIn(file: string): Partial<Record<Slot, Picture>>[] {
  const glb = readFileSync(path.join(BUILDINGS, file));
  const jsonLength = glb.readUInt32LE(12);
  const json = JSON.parse(glb.toString('utf8', 20, 20 + jsonLength)) as {
    materials?: { pbrMetallicRoughness?: { baseColorTexture?: { index: number }; metallicRoughnessTexture?: { index: number } }; normalTexture?: { index: number } }[];
    textures?: { source: number; sampler?: number }[];
    images?: { bufferView: number }[];
    samplers?: unknown[];
    bufferViews: { byteOffset?: number; byteLength: number }[];
  };
  const bin = glb.subarray(20 + jsonLength + 8);
  const picture = (ref: { index: number } | undefined): Picture | undefined => {
    if (ref === undefined) return undefined;
    const texture = json.textures?.[ref.index];
    const view = texture === undefined ? undefined : json.bufferViews[json.images?.[texture.source]?.bufferView ?? -1];
    if (texture === undefined || view === undefined) throw new Error(`${file}: texture ${ref.index} has no embedded image`);
    const bytes = bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength);
    return { sha: createHash('sha256').update(bytes).digest('hex'), sampler: JSON.stringify(json.samplers?.[texture.sampler ?? -1] ?? null), bytes };
  };
  return (json.materials ?? []).map((m) => {
    const out: Partial<Record<Slot, Picture>> = {};
    const base = picture(m.pbrMetallicRoughness?.baseColorTexture);
    const normal = picture(m.normalTexture);
    const metalRoughness = picture(m.pbrMetallicRoughness?.metallicRoughnessTexture);
    if (base) out.base = base;
    if (normal) out.normal = normal;
    if (metalRoughness) out.metalRoughness = metalRoughness;
    return out;
  });
}

const same = (a: Picture | undefined, b: Picture | undefined): boolean => a !== undefined && b !== undefined && a.sha === b.sha && a.sampler === b.sampler;

/** Every textured ruin with a standing twin, and which of its slots carry the standing building's picture. */
function ruins(): { type: string; slots: Slot[]; shared: Slot[] }[] {
  const out: { type: string; slots: Slot[]; shared: Slot[] }[] = [];
  for (const file of readdirSync(BUILDINGS).filter((f) => f.endsWith('_wreck.glb')).sort()) {
    const type = file.slice(0, -'_wreck.glb'.length);
    const ruin = picturesIn(file);
    if (ruin.length === 0) continue;
    const standing = picturesIn(`${type}.glb`);
    // One material a textured building, standing and fallen: the runtime shares slot against slot whatever the count, but
    // this spec's lists are written for one.
    expect([type, ruin.length, standing.length]).toEqual([type, 1, 1]);
    const slots = Object.keys(ruin[0]) as Slot[];
    out.push({ type, slots, shared: slots.filter((s) => same(ruin[0][s], standing[0][s])) });
  }
  return out;
}

describe('the shipped ruins and their standing buildings', () => {
  it('eleven ruins carry exactly the standing building\'s pictures, every slot, under the same sampler', () => {
    const all = ruins().filter((r) => r.shared.length === r.slots.length).map((r) => r.type);
    expect(all).toEqual([
      'camp',
      'concrete',
      'fence',
      'hesco',
      'militia_field_clinic',
      'militia_observation_post',
      'militia_weapons_workshop',
      'pump_house',
      'relay',
      'shanty',
      'wall',
    ]);
  });

  it('five ruins have a base colour of their own, and nothing else', () => {
    // These are the ones a ruin still uploads in play. Each is one 2048 base colour map.
    const own = ruins().filter((r) => r.shared.length < r.slots.length);
    expect(own.map((r) => [r.type, r.slots, r.shared])).toEqual([
      ['apartment', ['base'], []],
      ['clinic', ['base'], []],
      ['hall', ['base'], []],
      ['house', ['base'], []],
      ['warehouse', ['base'], []],
    ]);
  });

  it('two standing buildings carry one base colour: the clinic and the militia field clinic', () => {
    const clinic = picturesIn('clinic.glb')[0];
    const field = picturesIn('militia_field_clinic.glb')[0];
    expect(same(clinic.base, field.base)).toBe(true);
    expect(same(clinic.base, picturesIn('hall.glb')[0].base)).toBe(false);
  });

  it('the runtime names a picture as this spec does', async () => {
    const wall = picturesIn('wall.glb')[0].base;
    expect(wall).toBeDefined();
    if (wall) expect(await imageDigest(new Uint8Array(wall.bytes))).toBe(wall.sha);
  });
});
