// The shell's answer to a route chunk that failed twice (`shell/chunk.ts`), and since GH-2490 to a screen whose mount
// threw: the error card (`ui/boot-failure.ts`) with a reload control and the way back to the menu, mounted in the route's
// place. The router logs a thrown mount itself; a chunk failure is logged here, with the load's own reason. Its disposer removes only the card, which is the
// router's own contract for a screen (the stage's children are all it removes; the card owns nothing outside it).
import { t } from '../i18n/t';
import { mountErrorCard } from '../ui/boot-failure';
import { ChunkLoadError } from './chunk';
import type { Disposer } from './router';

export function chunkFailedCard(home: string, reload?: () => void): (host: HTMLElement, err: unknown) => Disposer {
  return (host, err) => {
    if (err instanceof ChunkLoadError) console.error('route chunk failed to load:', err.reason);
    const card = mountErrorCard(
      host,
      { title: t('boot.chunk.title'), body: t('boot.chunk.body'), next: t('boot.chunk.next'), reload: true },
      home,
      reload
    );
    return () => card.remove();
  };
}
