/**
 * Field works (#277): the fixed eyes that are not entities, as a pure
 * function over plain arrays so the rules are provable without a renderer.
 *
 *  - A COMPLETE (`progress >= ONE`), living sensor structure the viewer owns
 *    sees from its centroid at its sensor sight.
 *
 * A garrison's sight bonus is not here: it is part of what the sim says a man sees from his window (`fogWindowOf`, GH-3064).
 *
 * These reveal along the same sight line as a unit (`computeFog`'s
 * `revealFrom`: walls and rising ground). The sim's sensor detection asks for
 * a line of sight too (`Sim.detectionFrom`), but looks out through the
 * structure's own walls, which still shade the fog here: around a 2x2 sensor
 * the fog can show less than the sensor detects. Presentation only; nothing
 * here reaches the sim.
 */
export interface WorksAura {
  /** Sensor sight in tiles, or null when the aura has no sensor. */
  readonly sensorSight: number | null;
}

export interface WorksObserverInput {
  readonly viewer: number;
  readonly structureCount: number;
  readonly alive: ArrayLike<number>;
  readonly owner: ArrayLike<number>;
  /** Structure progress, in the SAME unit as `complete`. */
  readonly progress: ArrayLike<number>;
  readonly complete: number;
  /** Centroid of structure `s`, in tiles. */
  readonly cx: (s: number) => number;
  readonly cy: (s: number) => number;
  /** The aura of structure `s`'s type, null when it has none. */
  readonly auraOf: (s: number) => WorksAura | null;
}

export function collectWorksObservers(
  input: WorksObserverInput
): { x: number; y: number; sight: number }[] | undefined {
  let out: { x: number; y: number; sight: number }[] | undefined;
  for (let s = 0; s < input.structureCount; s++) {
    if (input.alive[s] === 0 || input.owner[s] !== input.viewer) continue;
    if (input.progress[s] < input.complete) continue;
    const aura = input.auraOf(s);
    if (aura === null) continue;
    if (aura.sensorSight !== null) (out ??= []).push({ x: input.cx(s), y: input.cy(s), sight: aura.sensorSight });
  }
  return out;
}
