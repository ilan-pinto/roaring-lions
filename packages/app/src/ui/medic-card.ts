// GH-1946 (the medic heal design, section 5): the medic's own card line. A selected medic that has the tend job in its data says what it is doing,
// or, idle, what it does -- on the card and never in the world (the standing rule: no status marks in the world). Own units only. Pure data in,
// a catalogue key and its arguments out; `hud.ts` prints it.
import { MED_TENDING, MED_TENDING_ORDERED } from '@lions/sim';

export interface MedicCardInput {
  /** The type's `rescue.tendRadiusSq` in Q16.16, 0 for a medic without the job (and for every non-medic). */
  readonly tendRadiusSq: number;
  /** `sim.state.medState` of this medic. */
  readonly state: number;
  /** The tended squad's name when the state is a tend, else null. */
  readonly patientName: string | null;
}

export type MedicCardLine =
  | { readonly key: 'hud.card.medic.tending'; readonly params: { readonly name: string } }
  | { readonly key: 'hud.card.medic.idle'; readonly params: { readonly n: number } };

/** The line, or null when the unit is not a medic with the job. The radius is shown in whole tiles (the app's float boundary, like a range). */
export function medicCardLine(c: MedicCardInput): MedicCardLine | null {
  if (c.tendRadiusSq <= 0) return null;
  if ((c.state === MED_TENDING || c.state === MED_TENDING_ORDERED) && c.patientName !== null) return { key: 'hud.card.medic.tending', params: { name: c.patientName } };
  return { key: 'hud.card.medic.idle', params: { n: Math.round(Math.sqrt(c.tendRadiusSq / 65536)) } };
}
