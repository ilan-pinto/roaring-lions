/**
 * The armed field-works click and the works card's Cancel, as commands down the
 * order sink (GH-277 follow-up).
 *
 * "Check, then send" (N2, D3), the rule `build`, `support` and `setRally`
 * already follow: the click asks the runtime's read-only `constructReason` /
 * `canCancelWorks`, and an accepted request goes to the sink as a `raiseWorks`
 * / `cancelWorks` command. The runtime prices and runs it in `applyQueued`,
 * before the next tick, re-checking as it goes -- so the order reaches the sim
 * the one way every other order does, and a room's transport carries it.
 * Nothing here calls `requestConstruct` or `requestCancelWorks`: a click never
 * spends.
 *
 * No DOM. The runtime is read, never written.
 */
import type { Command, MissionRuntime, WorksRefusal } from '@lions/sim';

/** The slice of `MissionRuntime` a works click reads. The questions are ONE side's: a mission's runtime answers for side 0
 *  by default, and a versus field-works room hands a view bound to the seat's side (`net/room-works.ts`). */
export interface WorksRuntime {
  /** `side` is the runtime's own default where the view is bound to a seat (`net/room-works.ts` ignores it); `dir` and `len`
   *  ask for a run (GH-73 B2), absent for a footprint work. */
  constructReason(typeId: string, tx?: number, ty?: number, builders?: readonly number[], side?: 0 | 1, dir?: number, len?: number): WorksRefusal | null;
  canCancelWorks(site: number): boolean;
}

/** Everything the battlefield asks of the runtime its field works are raised through, for one side. */
export type WorksSeat = WorksRuntime & Pick<MissionRuntime, 'worksOffers' | 'worksAt' | 'unstakedWorksAt' | 'unstakedWorksAtSite' | 'sealCutKind'>;

export type WorksOutcome = { ok: true } | { ok: false; why: WorksRefusal | null };

/** Raise works `typeId` at tile (tx, ty) with `builders` (empty: the runtime's
 *  nearest idle carrier). Sends one `raiseWorks` command when the runtime would
 *  accept it now; sends nothing and names the refusal otherwise. */
export function callWorks(
  rt: WorksRuntime,
  sink: { queueCommand(cmd: Command): void },
  typeId: string,
  tx: number,
  ty: number,
  builders: readonly number[],
  /** The side the command acts for: the one `rt` answers for (0 off a field-works room). */
  side: 0 | 1 = 0,
  /** GH-73 (B2): a run's direction and length (`input/works-run.ts`); absent for a footprint work. */
  run?: { dir: number; len: number }
): WorksOutcome {
  const why = rt.constructReason(typeId, tx, ty, builders.length > 0 ? builders : undefined, side, run?.dir, run?.len);
  if (why !== null) return { ok: false, why };
  sink.queueCommand(
    run === undefined
      ? { kind: 'raiseWorks', side, works: typeId, x: tx, y: ty, ids: [...builders] }
      : { kind: 'raiseWorks', side, works: typeId, x: tx, y: ty, ids: [...builders], dir: run.dir, len: run.len }
  );
  return { ok: true };
}

/** Take down the player's own site `site`: one `cancelWorks` command when the
 *  runtime would accept it now, nothing otherwise. */
export function callCancelWorks(rt: WorksRuntime, sink: { queueCommand(cmd: Command): void }, site: number, side: 0 | 1 = 0): boolean {
  if (!rt.canCancelWorks(site)) return false;
  sink.queueCommand({ kind: 'cancelWorks', side, site });
  return true;
}
