/**
 * GH-3314: the browser takes the graphics context away mid-mission. Nothing can be drawn, but the sim is whole in memory and nothing
 * ticks while it is held, so the mission is written as a saved game the campaign map can resume. (A mission stopped by an error is the
 * opposite case and is never written: `mission-stop.ts`.)
 *
 * Who this applies to is `main.ts`'s question (Save and quit's own condition); this decides what is written and what the card is told.
 * The slot holds ONE save: another mission's is replaced only on the player's yes. Loaded with the save kit, never with the entry chunk.
 */
import type { SuspendedMission } from './mission-save';
import { savedMissionOtherThan, writeSuspended, type KeyStore } from './mission-save-store';

export type LossView =
  | { kind: 'saved' }
  /** `other` mission's save is in the slot; nothing has been written. `replace` is the player's yes. */
  | { kind: 'ask'; other: string; replace: () => void }
  /** The storage would not keep it: today's card. */
  | { kind: 'unsaved' };

export interface LossSaveDeps {
  missionId: string;
  /** The held mission as a record, or null when it cannot be read (the encoder, its size, a chunk that will not load). */
  record(): Promise<SuspendedMission | null>;
  store(): KeyStore | null;
  /** The battlefield has been left: nothing is written and no card is touched. */
  disposed(): boolean;
  /** Replaces the card that is up. Not called when there is nothing to save, so that card stays as it is. */
  show(view: LossView): void;
}

export async function saveAfterLoss(deps: LossSaveDeps): Promise<void> {
  const record = await deps.record().catch(() => null);
  if (record === null) return;
  /** `agreed` is the mission the player said may be replaced, or null before any question. */
  const write = (agreed: string | null): void => {
    if (deps.disposed()) return;
    const store = deps.store();
    const other = savedMissionOtherThan(store, deps.missionId);
    if (other !== null && other !== agreed) {
      deps.show({ kind: 'ask', other, replace: () => write(other) });
      return;
    }
    deps.show({ kind: writeSuspended(store, record).ok ? 'saved' : 'unsaved' });
  };
  write(null);
}
