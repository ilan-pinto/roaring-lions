// GH-3288: what a class drawn from an EMITTER really draws. The renderer never reads such a class's `fireball_f`
// (`blast_from: 'emitter'` in data/vfx/munitions.json), so the report must not either: it takes the emitter's own fire quad
// at the strength the landing code passes, through the renderer's own size model. REPORT ONLY. The ids, the strengths and
// the model are imported, never copied; which landing a CLASS is read at is the one thing written here.
import { AIR_STRIKE_IMPACT_EMITTER_ID, SHELL_IMPACT_EMITTER_ID } from '../../../packages/render/src/three/blast-spec';
import { jetsBody } from '../../../packages/render/src/three/ejecta-jets';
import { FIREBALL_MEASURE_MS, flipbookFireRadius, type MunitionClassRow } from '../../../packages/render/src/three/munitions';
import { AIR_STRIKE_IMPACT_POWER } from '../../../packages/render/src/three/support-air';
import { MISSILE_IMPACT_EMITTER_ID } from '../../../packages/render/src/three/units/missile-fx';
import { MISSILE_PROFILES } from '../../../packages/render/src/three/units/missiles';
import { SHELL_PROFILES } from '../../../packages/render/src/three/units/shells';
import type { FlipbookLayerSpec } from '../../../packages/render/src/vfx/emitters';

export const EMITTER_LANDINGS: Readonly<Record<string, { readonly emitter: string; readonly power: number }>> = {
  // gl_40. Cluster bomblets and dive bomblets share the class and land at strengths of their own.
  grenade: { emitter: SHELL_IMPACT_EMITTER_ID, power: SHELL_PROFILES.grenade.impactPower },
  // A mortar team's bomb, not a round of the called barrage.
  mortar: { emitter: SHELL_IMPACT_EMITTER_ID, power: SHELL_PROFILES.mortar.impactPower },
  // The RPG, which flies unguided.
  direct_he: { emitter: MISSILE_IMPACT_EMITTER_ID, power: MISSILE_PROFILES.unguided.impactPower },
  air_strike: { emitter: AIR_STRIKE_IMPACT_EMITTER_ID, power: AIR_STRIKE_IMPACT_POWER },
};

/** The fireball radius, tiles, at FIREBALL_MEASURE_MS, of each class listed above. A class with no fire quad is left out. */
export function emitterFireTiles(classes: Readonly<Record<string, Partial<Pick<MunitionClassRow, 'jets'>>>>, readEmitter: (id: string) => { flipbook: FlipbookLayerSpec[] }): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [cls, { emitter, power }] of Object.entries(EMITTER_LANDINGS)) {
    const layers = readEmitter(emitter).flipbook;
    // A class that throws ejecta jets draws the reshaped body, as ThreeRenderer does.
    const jets = classes[cls]?.jets;
    const fire = (jets ? jetsBody(layers, undefined, jets.body) : layers)[0];
    if (fire?.type !== 'fire') continue;
    out[cls] = flipbookFireRadius(fire.scale.base + (fire.scale.per_power ?? 0) * power, FIREBALL_MEASURE_MS, fire.duration_ms[0]);
  }
  return out;
}
