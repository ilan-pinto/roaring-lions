/**
 * The plate manifest's merge rule (`pnpm plates:units`, `unit-plates.ts`),
 * pure so a test can drive it with no browser.
 *
 * GH-2876: the GPU is recorded PER PLATE (`plates[id].gpu`). Before, the one
 * `camera.gpu` was rewritten by every run, `--only=<id>` included, so a
 * one-unit SwiftShader run relabelled every Metal-shot plate as SwiftShader.
 * Now a run writes a GPU only on the plates it photographed. `camera.gpu`
 * stays as a summary: the GPU every plate shares, or `MIXED_GPU` when they
 * differ. Nothing reads it; the per-plate string is the record.
 *
 * Migration: a prior entry with no `gpu` (the pre-GH-2876 shape) takes the
 * prior manifest's `camera.gpu`, so the string it was shipped under is kept.
 */

export interface PlateManifestEntry {
  file: string;
  width: number;
  height: number;
  extent: [number, number];
  /** sha256 of the GLB this plate was photographed from (`glb-hash.ts`). */
  glb_sha256?: string;
  /** `WEBGL_debug_renderer_info`'s unmasked renderer for THIS plate's capture.
   *  Optional only in a pre-GH-2876 manifest read back from disk. */
  gpu?: string;
}

export interface PlateManifest {
  version: 1;
  camera: { zoom: number; dpr: number; gpu: string };
  plates: Record<string, PlateManifestEntry>;
}

/** `camera.gpu` when the plates were not all shot on one GPU. */
export const MIXED_GPU = 'mixed: see each plate';

/** Parses whatever `manifest.json` held; null for an absent or unparseable file. */
export function parsePlateManifest(text: string | null): PlateManifest | null {
  if (text === null) return null;
  try {
    const m = JSON.parse(text) as PlateManifest;
    return m && typeof m === 'object' ? m : null;
  } catch {
    return null;
  }
}

/** The prior manifest with this run's fresh captures merged in. Every fresh
 *  entry must carry its own `gpu`; prior entries are kept as they were, bar
 *  the one-time migration above. Order: a re-shot id keeps its place, a new
 *  id goes last. */
export function mergePlateManifest(
  prior: PlateManifest | null,
  fresh: Record<string, PlateManifestEntry>,
  run: { zoom: number; dpr: number }
): PlateManifest {
  // A prior manifest whose camera.gpu is already MIXED_GPU was written by this
  // rule, so every entry in it carries its own gpu; no legacy string to copy.
  const legacyGpu = typeof prior?.camera?.gpu === 'string' && prior.camera.gpu !== MIXED_GPU ? prior.camera.gpu : undefined;
  const plates: Record<string, PlateManifestEntry> = {};
  for (const [id, e] of Object.entries(prior?.plates ?? {})) {
    plates[id] = e.gpu === undefined && legacyGpu !== undefined ? { ...e, gpu: legacyGpu } : e;
  }
  for (const [id, e] of Object.entries(fresh)) {
    if (typeof e.gpu !== 'string' || e.gpu.length === 0) {
      throw new Error(`plate ${id}: a fresh capture must record its own gpu (GH-2876)`);
    }
    plates[id] = e;
  }
  const gpus = new Set(Object.values(plates).map((e) => e.gpu ?? 'unknown'));
  const gpu = gpus.size === 1 ? [...gpus][0] : gpus.size === 0 ? 'unknown' : MIXED_GPU;
  return { version: 1, camera: { zoom: run.zoom, dpr: run.dpr, gpu }, plates };
}

export function serialisePlateManifest(m: PlateManifest): string {
  return `${JSON.stringify(m, null, 2)}\n`;
}
