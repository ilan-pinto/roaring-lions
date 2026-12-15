// GH-1226 S7 (design 2026-11-12 section 5, "The instruments that compare legacy with node", and GH-1167's decision 12): the PARITY HIDE.
//
// The parity report (`ci/parity-run.ts`) reads layer-toggle deltas, legacy against the two node arms, on `relief`, `aftermath`, `rubble` and `ragdoll`:
// all highland, all with rock in frame. The node ground's height blend recolours exactly that ground, so a node arm drawn WITH it shifts every
// ground-related delta (`ground-albedo`, `macro`, `slope-light`, ...) for a reason that is not parity. Those node arms therefore hold the
// `height-blend` layer HIDDEN for every reading but the height-blend checks' own, and print `height-blend: hidden` in their lines, as the grass
// field is hidden from the L-vs-G tools (`perf/webgpu-grass-lib.ts`).
//
// Pure, so the decision can be driven red by a constructed input (`height-blend-gate.test.ts`). The gate (`ci/three-baseline-gate.ts`) is the only caller.
import type { GpuArm } from './backend';

/** The debug layer (`three/debug-layers.ts`): the node ground's blend `amp` to 0 and back, a no-op on legacy. */
export const HEIGHT_BLEND_LAYER = 'height-blend';

/** The scenarios whose node readings are compared with legacy's (the parity rows) and whose ground the blend recolours. */
export const HEIGHT_BLEND_PARITY_SCENARIOS: readonly string[] = ['relief', 'aftermath', 'rubble', 'ragdoll'];

/** The token every line of a node arm that holds the layer hidden carries. */
export const HEIGHT_BLEND_HIDDEN_CONDITION = 'height-blend: hidden';

/** True when the gate holds `height-blend` hidden for this arm and scenario: a NODE arm on a parity scenario. Legacy never does (the layer is a no-op there). */
export function holdsHeightBlendHidden(arm: GpuArm, scenarioId: string): boolean {
  return arm !== 'legacy' && HEIGHT_BLEND_PARITY_SCENARIOS.includes(scenarioId);
}

/** What the gate does around one check of this scenario and arm: `own` for the height-blend checks themselves (show the layer for the question, hide it again after), `held` for every other check (the layer stays hidden throughout), `none` when nothing is held. */
export function heightBlendStep(arm: GpuArm, scenarioId: string, checkLayer: string): 'none' | 'held' | 'own' {
  if (!holdsHeightBlendHidden(arm, scenarioId)) return 'none';
  return checkLayer === HEIGHT_BLEND_LAYER ? 'own' : 'held';
}

/** The line a node arm prints for a scenario that holds the layer hidden. */
export function heightBlendHiddenLine(arm: GpuArm, scenarioId: string): string | null {
  return holdsHeightBlendHidden(arm, scenarioId)
    ? `${HEIGHT_BLEND_HIDDEN_CONDITION} (the ${arm} arm holds the layer hidden for every reading but its own checks, so the parity deltas compare like with like)`
    : null;
}
