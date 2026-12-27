// GH-3173: seven vehicles and the strike jet ship the same 2048x2048 metal-roughness picture, one value all over, and each uploaded a copy
// of its own: 21.3 MiB on the graphics card. The loader now makes it the two numbers it holds. What must not move is what is DRAWN:
// the picture used to multiply every roughness a vehicle takes after load, so each of those is checked here against the same file
// loaded without the drop (a page with no SubtleCrypto names no picture, which is the shipped way to get today's materials).
//
// The shipped loader and three's own parser on the real files. Stood in, because node cannot: the fetch and the picture decode.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { coldGltfLoader, gltfLoader } from '../../packages/render/src/three/units/gltf-loader';
import { loadBuildingMeshTemplate } from '../../packages/render/src/three/units/mesh-building';
import { disposeVehicleMeshTemplate, loadVehicleMeshTemplate, type VehicleMeshTemplate } from '../../packages/render/src/three/units/mesh-vehicle';
import { FLAT_METAL_ROUGHNESS } from '../../packages/render/src/three/units/shared-textures';
import { SupportAircraftManager } from '../../packages/render/src/three/units/support-aircraft';
import { setUnitSurfacePass } from '../../packages/render/src/three/units/unit-surface';
import { VehicleScarMaterials } from '../../packages/render/src/three/units/vehicle-damage';
import { decodeImage } from './meshes/bake-luma';

/** three's `RGFormat`, as a literal. */
const RGFormat = 1030;

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const FLAT = ['aa_remetz', 'air_medevac_heli', 'attack_drone', 'demo_tzav', 'gun_truck', 'heli_yanshuf', 'recon_drone'];
/** What every texel of the picture holds as Chromium decodes it, green then blue, over 255. Literals: the table under test is not asked. */
const GREEN = 204 / 255;
const BLUE = 1 / 255;

const STAND_IN = { width: 1, height: 1, close: (): void => {} } as unknown as ImageBitmap;
const g = globalThis as { self?: unknown; createImageBitmap?: unknown };
const had = { self: g.self, createImageBitmap: g.createImageBitmap };

beforeAll(() => {
  g.self = globalThis;
  g.createImageBitmap = async (): Promise<ImageBitmap> => STAND_IN;
  const fromDisk = (file: string): Promise<unknown> => {
    const bytes = readFileSync(path.join(REPO, 'art', 'meshes', file));
    return coldGltfLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
  };
  vi.spyOn(coldGltfLoader(), 'loadAsync').mockImplementation(fromDisk as never);
  vi.spyOn(gltfLoader(), 'loadAsync').mockImplementation(fromDisk as never);
});
afterEach(() => {
  setUnitSurfacePass(true);
  vi.unstubAllGlobals();
});
afterAll(() => {
  g.self = had.self;
  g.createImageBitmap = had.createImageBitmap;
  vi.restoreAllMocks();
});

type Material = VehicleMeshTemplate['materials'][number];
interface Std {
  readonly map: unknown;
  readonly normalMap: unknown;
  readonly roughnessMap: unknown;
  readonly metalnessMap: unknown;
  readonly roughness: number;
  readonly metalness: number;
}

/** Roughness and metalness as the shader gets them: the number, times the picture where there is one. */
const drawn = (m: Material): [number, number] => {
  const s = m as unknown as Std;
  return [s.roughness * (s.roughnessMap ? GREEN : 1), s.metalness * (s.metalnessMap ? BLUE : 1)];
};
/** Every textured part, living and burnt, by name. */
function partsOf(t: VehicleMeshTemplate): Map<string, Material> {
  const out = new Map<string, Material>();
  t.root.traverse((o) => {
    const m = o as unknown as { isMesh?: boolean; name: string; material: Material };
    if (m.isMesh && (m.material as unknown as Std).map) out.set(m.name, m.material);
  });
  return out;
}
function looksOf(t: VehicleMeshTemplate): Record<string, [number, number]> {
  const out: Record<string, [number, number]> = {};
  for (const [name, m] of partsOf(t)) {
    const scars = new VehicleScarMaterials();
    for (const on of [true, false, true]) {
      setUnitSurfacePass(on);
      out[`${name} layer ${on}`] = drawn(m);
      if (on) for (let band = 1; band <= 8; band++) out[`${name} band ${band}`] = drawn(scars.materialFor(m, band));
    }
  }
  return out;
}
const load = (id: string): Promise<VehicleMeshTemplate> => loadVehicleMeshTemplate(`vehicles/${id}.glb`, id, true);
async function loadToday(id: string): Promise<VehicleMeshTemplate> {
  vi.stubGlobal('crypto', {});
  try {
    return await load(id);
  } finally {
    vi.unstubAllGlobals();
  }
}

describe('GH-3173: a vehicle\'s flat metal-roughness picture', () => {
  it.each(FLAT)('%s: is not a texture any more, and every part is drawn as rough and as metallic as before', async (id) => {
    const today = await loadToday(id);
    const now = await load(id);
    const parts = [...partsOf(now).values()].map((m) => m as unknown as Std);
    // The bake was there before, in every part; now none has it, and the other two pictures stay.
    expect([...partsOf(today).values()].every((m) => (m as unknown as Std).roughnessMap !== null)).toBe(true);
    for (const p of parts) expect([p.roughnessMap, p.metalnessMap, p.map === null, p.normalMap === null]).toEqual([null, null, false, false]);
    // The normal map is kept at two bytes a texel, not four (`packNormalMaps`).
    for (const p of parts) expect((p.normalMap as { format: number }).format).toBe(RGFormat);
    expect([...partsOf(now).keys()].some((n) => n.startsWith('WRECK_'))).toBe(true);

    const before = looksOf(today);
    const after = looksOf(now);
    expect(Object.keys(after)).toEqual(Object.keys(before));
    for (const [k, v] of Object.entries(before)) {
      expect([k, after[k][0]]).toEqual([k, expect.closeTo(v[0], 12)]);
      expect([k, after[k][1]]).toEqual([k, expect.closeTo(v[1], 12)]);
    }
    disposeVehicleMeshTemplate(today);
    disposeVehicleMeshTemplate(now);
  });

  it('a picture that is not one value stays a picture (the D9)', async () => {
    const t = await load('dozer_d9');
    for (const m of partsOf(t).values()) expect((m as unknown as Std).roughnessMap).not.toBeNull();
  });

  it('the strike jet drops it too', async () => {
    const jet = async (): Promise<Std[]> => {
      const a = new SupportAircraftManager(...([] as unknown as ConstructorParameters<typeof SupportAircraftManager>));
      await a.load('vehicles/air_medevac_heli.glb', 'vfx/strike_jet.glb');
      return a.materials().slice(-1) as unknown as Std[];
    };
    vi.stubGlobal('crypto', {});
    const [today] = await jet();
    vi.unstubAllGlobals();
    const [now] = await jet();
    expect([today.roughnessMap === null, now.roughnessMap, now.metalnessMap]).toEqual([false, null, null]);
    expect((now.normalMap as { format: number }).format).toBe(RGFormat);
    expect(drawn(now as unknown as Material)[0]).toBeCloseTo(drawn(today as unknown as Material)[0], 12);
    expect(drawn(now as unknown as Material)[1]).toBeCloseTo(drawn(today as unknown as Material)[1], 12);
  });

  it('the shipped files: exactly these carry it, and no other vehicle\'s picture is one value', () => {
    const holders: string[] = [];
    const flat = new Map<string, boolean>();
    for (const dir of ['vehicles', 'vfx']) {
      for (const file of readdirSync(path.join(REPO, 'assets', 'meshes', dir)).filter((f) => f.endsWith('.glb'))) {
        const glb = readFileSync(path.join(REPO, 'assets', 'meshes', dir, file));
        const n = glb.readUInt32LE(12);
        const json = JSON.parse(glb.toString('utf8', 20, 20 + n)) as {
          materials?: { pbrMetallicRoughness?: { metallicRoughnessTexture?: { index: number } } }[];
          textures?: { source: number }[];
          images?: { bufferView: number; mimeType: string }[];
          bufferViews: { byteOffset?: number; byteLength: number }[];
        };
        for (const m of json.materials ?? []) {
          const ref = m.pbrMetallicRoughness?.metallicRoughnessTexture;
          if (ref === undefined) continue;
          const image = json.images?.[json.textures?.[ref.index].source ?? -1];
          if (image === undefined) throw new Error(`${file}: a picture with no image`);
          const view = json.bufferViews[image.bufferView];
          const at = 20 + n + 8 + (view.byteOffset ?? 0);
          const bytes = glb.subarray(at, at + view.byteLength);
          const sha = createHash('sha256').update(bytes).digest('hex');
          if (!flat.has(sha)) {
            const { data, width, height } = decodeImage(bytes, image.mimeType);
            let other = 0;
            for (let i = 4; i < data.length; i += 4) if (Math.abs(data[i + 1] - data[1]) > 5 || Math.abs(data[i + 2] - data[2]) > 5) other++;
            flat.set(sha, other === 0);
            // One value and a patch of a second is 21 MiB on the card at full size: `patch_metal_glb.py --shrink-metallic <file>`.
            if (other < width * height * 0.001) expect([file, other === 0 || width < 2048]).toEqual([file, true]);
          }
          expect([file, sha in FLAT_METAL_ROUGHNESS]).toEqual([file, flat.get(sha)]);
          if (flat.get(sha)) holders.push(file.replace('.glb', ''));
        }
      }
    }
    expect(holders).toEqual([...FLAT, 'strike_jet']);
  });

  // On the node path (WebGPU) one four-byte normal map among them could make three draw both kinds with one program: its cache key holds
  // no format (`packages/render/src/three/world-materials.node.ts`). So the count is of every shipped file, each through its own loader.
  it('every shipped model with a normal map draws it at two bytes a texel', { timeout: 60_000 }, async () => {
    const meshes = path.join(REPO, 'assets', 'meshes');
    const withNormals = readdirSync(meshes, { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.glb'))
      .map((f) => f.split(path.sep).join('/'))
      .filter((f) => {
        const glb = readFileSync(path.join(meshes, f));
        const json = JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12))) as { materials?: { normalTexture?: unknown }[] };
        return (json.materials ?? []).some((m) => m.normalTexture !== undefined);
      })
      .sort();
    const byLoader = (dir: string): string[] => withNormals.filter((f) => f.startsWith(`${dir}/`));
    // A file from another folder goes through a loader this test does not run: give it one here, and `packNormalMaps` there.
    expect([byLoader('buildings').length, byLoader('vehicles').length, withNormals.filter((f) => !/^(buildings|vehicles)\//.test(f))]).toEqual([18, 15, ['vfx/strike_jet.glb']]);
    const formats: Record<string, number[]> = {};
    for (const f of [...byLoader('buildings'), ...byLoader('vehicles')]) {
      const t = f.startsWith('buildings/')
        ? await loadBuildingMeshTemplate(f, 'dust.1', 'flat', true)
        : await loadVehicleMeshTemplate(f, path.basename(f, '.glb'), true);
      const maps = t.materials.map((m) => (m as unknown as { normalMap?: { format: number } | null }).normalMap ?? null).filter((n) => n !== null);
      formats[f] = [...new Set(maps.map((n) => n.format))];
    }
    // The jet's is read above ('the strike jet drops it too').
    expect(formats).toEqual(Object.fromEntries(Object.keys(formats).map((f) => [f, [RGFormat]])));
  });

  // The jet crosses the map in seconds, high up: at the closest zoom its half-size pictures draw the same jet, and a full-size pair
  // costs 24 MiB more in every mission whose player calls an air strike.
  it('the strike jet ships its colour and its normal map at 1024', async () => {
    const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(path.join(REPO, 'art', 'meshes', 'vfx', 'strike_jet.glb'));
    const m = doc.getRoot().listMaterials()[0];
    expect([m.getBaseColorTexture()?.getSize(), m.getNormalTexture()?.getSize()]).toEqual([[1024, 1024], [1024, 1024]]);
  });

  // The kit's steel is one spot of this picture, and each of its triangles is pinned to it. How many read it, by part, was counted
  // on the 2048 files before they were shrunk; so were the two values (green 204 and blue 1, and 153 and 0).
  it.each([
    ['dozer_d9', 512, { kit_sensors_1_hull_hull: 292, kit_sensors_2_hull_hull: 210, kit_sensors_3_hull_hull: 396 }],
    ['scout_shachaf', 640, { kit_firepower_1_turret_metal: 102, kit_firepower_2_turret_metal: 168, kit_firepower_3_turret_metal: 164, kit_sensors_1_hull_hull: 66, kit_sensors_2_hull_hull: 82, kit_sensors_3_hull_hull: 252 }],
    ['veh_ambulance', 640, {}],
    ['spg_cluster', 512, { hull_hull: 540 }],
    ['spg_long_range', 512, { hull_hull: 288 }],
  ] as const)('%s: the picture of two values is %s wide, and the steel still reads the second', async (id, wide, steel) => {
    const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(path.join(REPO, 'art', 'meshes', 'vehicles', `${id}.glb`));
    const texture = doc.getRoot().listMaterials()[0].getMetallicRoughnessTexture();
    const { width, height, data } = decodeImage(texture?.getImage() ?? new Uint8Array(), texture?.getMimeType() ?? '');
    expect([width, height]).toEqual([wide, 512]);
    const at = (x: number, y: number): string => `${data[4 * (y * width + x) + 1]},${data[4 * (y * width + x) + 2]}`;
    const values = new Map<string, number>();
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) values.set(at(x, y), (values.get(at(x, y)) ?? 0) + 1);
    expect([...values]).toEqual([['204,1', width * height - 64], ['153,0', 64]]);
    const read: Record<string, number> = {};
    for (const mesh of doc.getRoot().listMeshes()) {
      for (const p of mesh.listPrimitives()) {
        const uv = p.getAttribute('TEXCOORD_0');
        const index = p.getIndices();
        if (!uv || !index || mesh.getName().startsWith('WRECK_')) continue;
        const metal = (i: number): boolean => {
          const [u, v] = uv.getElement(index.getScalar(i), [0, 0]);
          // Every texel a linear sample there touches.
          const x = Math.floor(u * width - 0.5);
          const y = Math.floor(v * height - 0.5);
          return [at(x, y), at(x + 1, y), at(x, y + 1), at(x + 1, y + 1)].every((c) => c === '153,0');
        };
        for (let i = 0; i < index.getCount(); i += 3) if (metal(i) && metal(i + 1) && metal(i + 2)) read[mesh.getName()] = (read[mesh.getName()] ?? 0) + 1;
      }
    }
    expect(read).toEqual(steel);
  });
});
