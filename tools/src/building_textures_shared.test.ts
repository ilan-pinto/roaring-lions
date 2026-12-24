// GH-3146: the shipped loader, three's own GLTF parser and the real files, end to end: a ruin that carries its standing
// building's pictures ends up drawing with the standing building's texture OBJECTS, and one with its own bake does not.
//
// Nothing of the code under test is replaced. `loadBuildingMeshTemplate`, `keyGltfTextures`, the cold-texture plugin,
// `SharedTextures` and `GLTFParser` are the shipped ones. What node cannot do is stood in: the fetch of a file (the loader's
// `loadAsync` reads it from disk and hands the bytes to the same loader's `parseAsync`), and the decode of a picture (a
// standing building's textures are warmed with a 1x1 stand-in bitmap, which is what "warm" means to the pool). The files are
// the uncompressed sources under `art/meshes/buildings/` (node has no Draco decoder); `building_textures.test.ts` reads the
// shipped ones, and the last test here says the two trees carry the same pictures.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { coldGltfLoader, gltfLoader, hasColdTextures, warmColdTextures } from '../../packages/render/src/three/units/gltf-loader';
import { loadBuildingMeshTemplate, type BuildingMeshTemplate } from '../../packages/render/src/three/units/mesh-building';
import { imageKeyOf, SharedTextures } from '../../packages/render/src/three/units/shared-textures';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SOURCES = path.join(REPO, 'art', 'meshes', 'buildings');
const SHIPPED = path.join(REPO, 'assets', 'meshes', 'buildings');

const STAND_IN = { width: 1, height: 1, close: (): void => {} } as unknown as ImageBitmap;
const g = globalThis as { self?: unknown; createImageBitmap?: unknown };
const had = { self: g.self, createImageBitmap: g.createImageBitmap };

beforeAll(() => {
  // three's GLTFLoader reads `self.URL`, and the cold plugin stands down where there is no `createImageBitmap`.
  g.self = globalThis;
  g.createImageBitmap = async (): Promise<ImageBitmap> => STAND_IN;
  const fromDisk = (file: string): Promise<unknown> => {
    const bytes = readFileSync(path.join(SOURCES, file));
    return coldGltfLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
  };
  vi.spyOn(coldGltfLoader(), 'loadAsync').mockImplementation(fromDisk as never);
  vi.spyOn(gltfLoader(), 'loadAsync').mockImplementation(fromDisk as never);
});
afterAll(() => {
  g.self = had.self;
  g.createImageBitmap = had.createImageBitmap;
  vi.restoreAllMocks();
});

/** A texture, as the code under test types it (`tools/` does not resolve `three` itself). */
type Texture = Parameters<typeof imageKeyOf>[0];
type Slots = { map: Texture | null; normalMap: Texture | null; roughnessMap: Texture | null; metalnessMap: Texture | null };
/** The one textured material of a building: its other meshes (a synthesised roof cap, a sandbag) take a palette ramp and no picture. */
function slotsOf(t: BuildingMeshTemplate): Slots {
  const textured = [...new Set(t.materials)].filter((m) => (m as unknown as Slots).map);
  expect(textured.length).toBe(1);
  return textured[0] as unknown as Slots;
}

/** A type's standing building, loaded and warm as at level load, then its ruin, cold as at the first hit: both adopted. */
async function standingAndRuin(pool: SharedTextures, type: string): Promise<{ standing: BuildingMeshTemplate; ruin: BuildingMeshTemplate }> {
  const standing = await loadBuildingMeshTemplate(`${type}.glb`, 'dust.1', 'flat', true, false);
  await warmColdTextures(standing.root, async () => STAND_IN);
  pool.adopt(standing.materials);
  const ruin = await loadBuildingMeshTemplate(`${type}_wreck.glb`, 'dust.1', 'flat', true, true);
  pool.adopt(ruin.materials);
  return { standing, ruin };
}

describe('the shipped loader on the real building files', () => {
  it.each(['camp', 'concrete', 'fence', 'hesco', 'militia_field_clinic', 'militia_observation_post', 'militia_weapons_workshop', 'pump_house', 'relay', 'shanty', 'wall'])(
    '%s: the ruin draws with the standing building\'s textures and has nothing left to decode',
    async (type) => {
      // Red before GH-3146, and red without the naming in `loadBuildingMeshTemplate`: the ruin kept a cold texture of its own in
      // every slot, decoded at the type's first hit and uploaded on the ruin's first frame.
      const { standing, ruin } = await standingAndRuin(new SharedTextures(), type);
      const s = slotsOf(standing);
      const r = slotsOf(ruin);
      expect(s.map).not.toBeNull();
      expect(r.map).toBe(s.map);
      expect(r.normalMap).toBe(s.normalMap);
      expect(r.roughnessMap).toBe(s.roughnessMap);
      expect(r.metalnessMap).toBe(s.metalnessMap);
      expect(hasColdTextures(ruin.root)).toBe(false);
    }
  );

  it.each(['apartment', 'clinic', 'hall', 'house', 'warehouse'])('%s: the ruin has its own base colour and keeps it, cold', async (type) => {
    const { standing, ruin } = await standingAndRuin(new SharedTextures(), type);
    expect(slotsOf(ruin).map).not.toBe(slotsOf(standing).map);
    expect(hasColdTextures(ruin.root)).toBe(true);
  });

  it('names each picture by its own bytes in the file: the wall\'s three maps, three names', async () => {
    const { standing } = await standingAndRuin(new SharedTextures(), 'wall');
    const slots = slotsOf(standing);
    // The oracle: node's own SHA-256 over each image the file's one material names, slot by slot.
    const glb = readFileSync(path.join(SOURCES, 'wall.glb'));
    const jsonLength = glb.readUInt32LE(12);
    const json = JSON.parse(glb.toString('utf8', 20, 20 + jsonLength)) as {
      materials: { pbrMetallicRoughness: { baseColorTexture: { index: number }; metallicRoughnessTexture: { index: number } }; normalTexture: { index: number } }[];
      textures: { source: number }[];
      images: { bufferView: number }[];
      bufferViews: { byteOffset?: number; byteLength: number }[];
    };
    const bin = glb.subarray(20 + jsonLength + 8);
    const sha = (texture: number): string => {
      const view = json.bufferViews[json.images[json.textures[texture].source].bufferView];
      return createHash('sha256').update(bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength)).digest('hex');
    };
    const m = json.materials[0];
    const want = [sha(m.pbrMetallicRoughness.baseColorTexture.index), sha(m.normalTexture.index), sha(m.pbrMetallicRoughness.metallicRoughnessTexture.index)];
    expect(new Set(want).size).toBe(3);
    expect([slots.map, slots.normalMap, slots.roughnessMap].map((t) => t && imageKeyOf(t))).toEqual(want);
    // And the standing building still draws three different textures: no slot was pointed at another slot's picture.
    expect(new Set([slots.map, slots.normalMap, slots.roughnessMap]).size).toBe(3);
  });

  it('the sources read here and the files that ship carry the same pictures', () => {
    const shas = (dir: string, file: string): string[] => {
      const glb = readFileSync(path.join(dir, file));
      const jsonLength = glb.readUInt32LE(12);
      const json = JSON.parse(glb.toString('utf8', 20, 20 + jsonLength)) as { images?: { bufferView: number }[]; bufferViews: { byteOffset?: number; byteLength: number }[] };
      const bin = glb.subarray(20 + jsonLength + 8);
      return (json.images ?? []).map((im) => {
        const view = json.bufferViews[im.bufferView];
        return createHash('sha256').update(bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength)).digest('hex');
      }).sort();
    };
    for (const type of ['apartment', 'camp', 'clinic', 'concrete', 'fence', 'hall', 'hesco', 'house', 'militia_field_clinic', 'militia_observation_post', 'militia_weapons_workshop', 'pump_house', 'relay', 'shanty', 'wall', 'warehouse']) {
      for (const file of [`${type}.glb`, `${type}_wreck.glb`]) expect([file, shas(SOURCES, file)]).toEqual([file, shas(SHIPPED, file)]);
    }
  });
});
