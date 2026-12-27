/**
 * Where a computer seat last saw the enemy (the fog PR, GH-3054): the commander's memory of contacts that have left its sight.
 *
 * Its ONLY input is the contact list of the seat's own view (`SideView.contacts`, what `sideView` lists through the seat's own
 * fog), handed over at each decision. Nothing else can put an entry here, so the memory never holds a unit the seat was not shown,
 * and a remembered tile is always one the seat was shown the unit on. (`contact-memory.test.ts` plays real rooms against a second
 * fog of its own to hold that.)
 *
 * An entry leaves when the unit is listed again (the fresh line replaces it), when it is older than the memory length, or when
 * its tile is in the seat's sight now and the unit is not among the contacts: the seat can see that it has gone.
 *
 * A level turns it on (`level-behaviour.ts`: Medium and Hard). A commander built with no level has none, and plays order for
 * order as it did (`no-level-orders.test.ts`).
 */
import type { ContactLine } from './view';

/** A contact as it was last listed, and the tick of the decision that listed it. */
export interface Remembered { line: ContactLine; tick: number }

export class ContactMemory {
  private readonly seen = new Map<number, Remembered>();
  private noted = -1;

  /** `keepTicks`: how long a contact that has left sight is remembered, in sim ticks. */
  constructor(private readonly keepTicks: number) {}

  /**
   * One decision: `contacts` is the view's list at `tick`. `inSight`, when given, answers for a tile from the seat's own fog; an
   * entry whose tile is in sight while its unit is not listed is dropped.
   */
  note(tick: number, contacts: readonly ContactLine[], inSight?: (tile: readonly [number, number]) => boolean): void {
    this.noted = tick;
    for (const c of contacts) this.seen.set(c.id, { line: c, tick });
    for (const [id, r] of this.seen) {
      if (r.tick === tick) continue;
      if (tick - r.tick > this.keepTicks || inSight?.(r.line.tile) === true) this.seen.delete(id);
    }
  }

  /** The contacts remembered and NOT in sight at the last `note`, by id. */
  remembered(): Remembered[] {
    const out: Remembered[] = [];
    for (const r of this.seen.values()) if (r.tick !== this.noted) out.push(r);
    return out.sort((a, b) => a.line.id - b.line.id);
  }
}
