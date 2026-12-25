/**
 * GH-3181: what the renderer's first frame warmed in the mission being read, as one line of `perf:memory`'s output.
 *
 * The first frame draws a figure of every soldier type and vehicle type the mission has loaded, so none freezes the frame it is first
 * seen in (GH-3167, GH-3181), but only while what the renderer counts of itself is under a ceiling (`units/warm-budget.ts`). A mission
 * over it warms NOTHING and keeps every one of those freezes, silently. This line is where that shows. Report only: it gates nothing.
 */
import { WARM_CEILING_BYTES } from '../../../packages/render/src/three/units/warm-budget';

export interface WarmReading {
  /** `ThreeRenderer.soldierWarmReport`; null before the first frame, or on a renderer without it. */
  soldier: { heldMiB: number; warmed: string[] } | null;
  /** `ThreeRenderer.vehicleWarmReport`, the same. `cold`: the types that would have passed the ceiling, left as they were. */
  vehicle: { heldMiB: number; warmed: string[]; cold: string[] } | null;
}

/** Evaluated in the page: both reports of the running mission's renderer, or null where there is none (the menu, the board). */
export const WARM_SCRIPT = `(() => {
  const r = window.__lions && window.__lions.renderer;
  if (!r) return null;
  return { soldier: r.soldierWarmReport ?? null, vehicle: r.vehicleWarmReport ?? null };
})()`;

const CEILING_MIB = WARM_CEILING_BYTES / 1048576;

/** The line, or null when there is nothing to say (no mission, or its first frame has not run). */
export function warmLine(w: WarmReading | null, ceilingMiB: number = CEILING_MIB): string | null {
  if (w === null || (w.soldier === null && w.vehicle === null)) return null;
  const held = (w.soldier ?? w.vehicle)?.heldMiB ?? 0;
  const soldiers = w.soldier?.warmed.length ?? 0;
  const vehicles = w.vehicle?.warmed.length ?? 0;
  const cold = w.vehicle?.cold ?? [];
  const head = `first frame: ${held.toFixed(1)} of ${ceilingMiB.toFixed(0)} MiB counted`;
  if (held > ceilingMiB) return `${head}, OVER: nothing warmed, so every soldier and vehicle type still freezes the frame it is first seen in`;
  return (
    `${head}; warmed ${soldiers} soldier model(s) and ${vehicles} vehicle type(s)` +
    (w.soldier === null ? ' (no soldier report)' : '') +
    (cold.length > 0 ? `; left as they were: ${cold.join(', ')}` : '')
  );
}
