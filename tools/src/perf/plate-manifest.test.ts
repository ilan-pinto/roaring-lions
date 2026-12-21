import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  MIXED_GPU,
  mergePlateManifest,
  parsePlateManifest,
  serialisePlateManifest,
  type PlateManifest,
  type PlateManifestEntry,
} from './plate-manifest';

// GH-2876: a one-unit `plates:units --only=<id>` run must never relabel the
// GPU of any plate it did not photograph.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const M3 = 'ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro, Unspecified Version)';
const SWIFT = 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)';

/** The GPU a plate is recorded as, whichever shape the manifest has. */
function gpuOf(m: PlateManifest, id: string): string | undefined {
  return m.plates[id].gpu ?? m.camera.gpu;
}

function entry(id: string, w: number, gpu: string): PlateManifestEntry {
  return { file: `${id}.jpg`, width: 1800, height: 1200, extent: [w, w / 2], glb_sha256: 'a'.repeat(64), gpu };
}

const RUN = { zoom: 3.2, dpr: 2 };

function onDisk(rel: string): PlateManifest {
  const m = parsePlateManifest(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
  if (m === null) throw new Error(`${rel} did not parse`);
  return m;
}

describe('plate manifest merge (GH-2876)', () => {
  // Three Metal plates on disk, then a SwiftShader run of one of them.
  const before = mergePlateManifest(null, { a: entry('a', 400, M3), b: entry('b', 500, M3), c: entry('c', 600, M3) }, RUN);
  const after = mergePlateManifest(parsePlateManifest(serialisePlateManifest(before)), { b: entry('b', 520, SWIFT) }, RUN);

  it('a one-id run leaves every other entry, and its GPU, byte-identical', () => {
    for (const id of ['a', 'c']) {
      expect(JSON.stringify(after.plates[id])).toBe(JSON.stringify(before.plates[id]));
      expect(gpuOf(after, id)).toBe(M3);
    }
  });

  it('the plate it did photograph carries this run\'s GPU', () => {
    expect(gpuOf(after, 'b')).toBe(SWIFT);
    expect(after.plates.b.extent).toEqual([520, 260]);
  });

  it('keeps entry order: a re-shot id stays where it was, a new id goes last', () => {
    const more = mergePlateManifest(after, { d: entry('d', 700, M3) }, RUN);
    expect(Object.keys(more.plates)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('camera.gpu is the shared GPU, or mixed once the plates differ', () => {
    expect(before.camera.gpu).toBe(M3);
    expect(after.camera.gpu).toBe(MIXED_GPU);
    const reshot = mergePlateManifest(after, { b: entry('b', 500, M3) }, RUN);
    expect(reshot.camera.gpu).toBe(M3);
  });

  it('migrates a pre-GH-2876 manifest: an entry with no gpu keeps the old camera.gpu string', () => {
    const legacy: PlateManifest = {
      version: 1,
      camera: { zoom: 3.2, dpr: 2, gpu: M3 },
      plates: { a: entry('a', 400, M3), c: entry('c', 600, M3) },
    };
    delete legacy.plates.a.gpu;
    delete legacy.plates.c.gpu;
    const merged = mergePlateManifest(legacy, { b: entry('b', 520, SWIFT) }, RUN);
    expect(merged.plates.a).toEqual({ ...legacy.plates.a, gpu: M3 });
    expect(merged.plates.c).toEqual({ ...legacy.plates.c, gpu: M3 });
    expect(Object.keys(merged.plates.a).at(-1)).toBe('gpu');
  });

  it('serialises as two-space JSON with a trailing newline, gpu last in each plate', () => {
    const text = serialisePlateManifest(before);
    expect(text.endsWith('}\n')).toBe(true);
    expect(text).toContain(`\n  "camera": {\n    "zoom": 3.2,`);
    expect(text).toContain(`"glb_sha256": "${'a'.repeat(64)}",\n      "gpu": "${M3}"\n    }`);
  });

  it('refuses a fresh capture with no gpu of its own', () => {
    const bare = entry('b', 520, SWIFT);
    delete bare.gpu;
    expect(() => mergePlateManifest(before, { b: bare }, RUN)).toThrow(/must record its own gpu/);
  });

  for (const rel of ['assets/ui/plates/units/manifest.json', 'assets/ui/plates/units/kit/manifest.json']) {
    it(`${rel}: a one-id run keeps every other entry's GPU string`, () => {
      const shipped = onDisk(rel);
      const ids = Object.keys(shipped.plates);
      expect(ids.length).toBeGreaterThan(1);
      const was = Object.fromEntries(ids.map((id) => [id, gpuOf(shipped, id)]));
      for (const id of ids) expect(typeof was[id]).toBe('string');
      const [shot, ...rest] = ids;
      const merged = mergePlateManifest(shipped, { [shot]: entry(shot, 300, SWIFT) }, RUN);
      for (const id of rest) {
        expect(gpuOf(merged, id)).toBe(was[id]);
        expect(JSON.stringify(merged.plates[id])).toBe(JSON.stringify(shipped.plates[id]));
      }
    });

    it(`${rel}: every plate records its own gpu, and camera.gpu summarises them`, () => {
      const shipped = onDisk(rel);
      const gpus = new Set(Object.values(shipped.plates).map((e) => e.gpu));
      expect(gpus.size).toBeGreaterThan(0);
      for (const g of gpus) expect(typeof g === 'string' && g.length > 0).toBe(true);
      expect(shipped.camera.gpu).toBe(gpus.size === 1 ? [...gpus][0] : MIXED_GPU);
    });
  }
});
