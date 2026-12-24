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
import jpeg from 'jpeg-js';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { coldGltfLoader, gltfLoader } from '../../packages/render/src/three/units/gltf-loader';
import { disposeVehicleMeshTemplate, loadVehicleMeshTemplate, type VehicleMeshTemplate } from '../../packages/render/src/three/units/mesh-vehicle';
import { FLAT_METAL_ROUGHNESS } from '../../packages/render/src/three/units/shared-textures';
import { SupportAircraftManager } from '../../packages/render/src/three/units/support-aircraft';
import { setUnitSurfacePass } from '../../packages/render/src/three/units/unit-surface';
import { VehicleScarMaterials } from '../../packages/render/src/three/units/vehicle-damage';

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
          images?: { bufferView: number }[];
          bufferViews: { byteOffset?: number; byteLength: number }[];
        };
        for (const m of json.materials ?? []) {
          const ref = m.pbrMetallicRoughness?.metallicRoughnessTexture;
          if (ref === undefined) continue;
          const view = json.bufferViews[json.images?.[json.textures?.[ref.index].source ?? -1].bufferView ?? -1];
          const at = 20 + n + 8 + (view.byteOffset ?? 0);
          const bytes = glb.subarray(at, at + view.byteLength);
          const sha = createHash('sha256').update(bytes).digest('hex');
          if (!flat.has(sha)) {
            const { data } = jpeg.decode(bytes, { useTArray: true, maxMemoryUsageInMB: 1024 });
            let same = true;
            for (let i = 4; i < data.length && same; i += 4) same = data[i + 1] === data[1] && data[i + 2] === data[2];
            flat.set(sha, same);
          }
          expect([file, sha in FLAT_METAL_ROUGHNESS]).toEqual([file, flat.get(sha)]);
          if (flat.get(sha)) holders.push(file.replace('.glb', ''));
        }
      }
    }
    expect(holders).toEqual([...FLAT, 'strike_jet']);
  });
});
