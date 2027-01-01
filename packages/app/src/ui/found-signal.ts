// packages/app/src/ui/found-signal.ts
/**
 * An opponent was found: the player who looked away is told (network slice 1). One sound, and the browser tab's title changed until
 * the player answers or the offer ends. The Accept window is 15 seconds, and a missed one costs both players.
 *
 * The sound is a shipped cue the caller plays through the game's one mixer, so mute and the volume sliders hold. The title is the
 * document's: `off` puts back exactly the title `on` replaced. Both are idempotent, and the screen that makes it calls `off` in its
 * disposer (nothing else in the app writes the title).
 */
export interface FoundSignal {
  on(title: string): void;
  off(): void;
}

export function foundSignal(doc: Pick<Document, 'title'>, sound: () => void): FoundSignal {
  /** The title before `on`; null while the signal is off. */
  let before: string | null = null;
  return {
    on: (title) => {
      before ??= doc.title;
      doc.title = title;
      sound();
    },
    off: () => {
      if (before === null) return;
      doc.title = before;
      before = null;
    },
  };
}
