/**
 * The tutorial's last step, as `main.ts`'s `runTick` runs it once `tut.done` turns true (GH-2443): the tutorial
 * flag stored, the HUD note, the step list's objective completed, and the tutorial taken down (`end`: `tut`
 * cleared, the HUD's shown set recomputed, the panel destroyed, the focus ring cleared).
 *
 * A refused flag write (the claim marker `lions.account.claiming` under the guest store's `refusingWhileClaiming`,
 * or a full quota) is logged and the rest runs as before. Unguarded, the throw left `runTick` before `tut` was
 * cleared, so `tut.done` stayed true and the same throw came back every tick: the sim ran on, and the frame, the
 * HUD and the minimap stopped. The flag stays unstored, so the tutorial is offered again next time.
 */
import type { LedgerStore } from '../ledger-store';

export interface TutorialFinish {
  readonly store: Pick<LedgerStore, 'setTutorialDone'>;
  /** The "tutorial complete" note on the HUD. */
  note(): void;
  /** The objective the step list completes (`completes` in the tutorial JSON), if it names one. */
  readonly completes: string | undefined;
  completeObjective(id: string): void;
  /** `tut = null`, `refreshHudShown()`, the panel destroyed, `clearTutorialFocus()`. */
  end(): void;
}

export function finishTutorial(f: TutorialFinish): void {
  try {
    f.store.setTutorialDone(true);
  } catch (err) {
    console.error('the tutorial-done write was refused:', err);
  }
  f.note();
  if (f.completes !== undefined) f.completeObjective(f.completes);
  f.end();
}
