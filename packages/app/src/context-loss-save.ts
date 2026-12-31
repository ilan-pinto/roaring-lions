/**
 * GH-3314: the browser takes the graphics context away mid-mission. Nothing can be drawn, but the sim is whole in memory and nothing
 * ticks while it is held, so the mission is written as a saved game the campaign map can resume. (A mission stopped by an error is the
 * opposite case and is never written: `mission-stop.ts`.)
 *
 * Who this applies to is `main.ts`'s question (Save and quit's own condition); this decides what is written and what the card is told.
 * The slot holds ONE save. Without the player's yes it is never taken from another mission, nor from a later point of this one
 * (GH-3474: a player who starts again and loses the picture early keeps the save they got further with). Loaded with the save kit,
 * never with the entry chunk.
 */
import type { SuspendedMission } from './mission-save';
import { readSuspended, writeSuspended, type KeyStore } from './mission-save-store';

export type LossView =
  /** Not written yet: the card must not offer Reload, which would end the page before the save is there. */
  | { kind: 'saving' }
  | { kind: 'saved' }
  /** A save of `mission` is in the slot that this one must not replace unasked; nothing has been written. `further` when it is
   *  this same mission, further in. `replace` is the yes. */
  | { kind: 'ask'; mission: string; further: boolean; replace: () => void }
  /** The storage would not keep it: today's card. */
  | { kind: 'unsaved' };

export interface LossSaveDeps {
  /** The held mission as a record, or null when it cannot be read (the encoder, its size, a chunk that will not load). */
  record(): Promise<SuspendedMission | null>;
  store(): KeyStore | null;
  /** The battlefield has been left: nothing is written and no card is touched. */
  disposed(): boolean;
  /** Replaces the card that is up. */
  show(view: LossView): void;
}

/** The mission whose stored save `record` must not replace unasked: another one, or this one further in. Null when the slot may be
 *  written, which includes a save that will not load. */
function savedToKeep(store: KeyStore | null, record: SuspendedMission): string | null {
  const r = readSuspended(store);
  if (r.state !== 'ready') return null;
  return r.record.missionId !== record.missionId || r.record.simTick > record.simTick ? r.record.missionId : null;
}

export async function saveAfterLoss(deps: LossSaveDeps): Promise<void> {
  if (deps.disposed()) return;
  deps.show({ kind: 'saving' });
  const record = await deps.record().catch(() => null);
  if (record === null) {
    if (!deps.disposed()) deps.show({ kind: 'unsaved' });
    return;
  }
  /** `agreed` is the mission the player said may be replaced, or null before any question. */
  const write = (agreed: string | null): void => {
    if (deps.disposed()) return;
    const store = deps.store();
    const kept = savedToKeep(store, record);
    if (kept !== null && kept !== agreed) {
      deps.show({ kind: 'ask', mission: kept, further: kept === record.missionId, replace: () => write(kept) });
      return;
    }
    deps.show({ kind: writeSuspended(store, record).ok ? 'saved' : 'unsaved' });
  };
  write(null);
}
