/**
 * The commander file's text through the locale overlay (GH-1406), the way place names go through `place-text.ts`.
 *
 * `data/locales/<lang>/commander.json` carries a translation of each rank's title ("Captain") and the line spoken on a promotion, and of the three
 * lines a villain's card shows (`data/locales/README.md`). The overlay is set once at boot (`setCommanderOverlay`, beside the other overlays) and every
 * reader asks at CALL time -- never a table resolved at module load -- so a language chosen after import still shows.
 *
 * It never touches the commander JSON: ranks are identified by their stars and villains by their region id, and the texts are replaced on a copy
 * (`applyCommanderLocale`) right after `parseCommander`, so the HUD's commander line, the loading screen, the debrief's promotion row and the region
 * card all read the same translated data. People's and villains' names are proper nouns and are never replaced.
 */
import { applyCommanderLocale, type CommanderLocaleOverlay } from '@lions/data';
import type { CommanderData } from './campaign';
import { fetchLocaleJson } from './i18n/overlay-fetch';

let overlay: CommanderLocaleOverlay | null = null;

/** Install (or clear, with `null`) the active locale's commander text. */
export function setCommanderOverlay(o: CommanderLocaleOverlay | null): void {
  overlay = o;
}

/** The parsed commander data with the active overlay's text on top; the same object when nothing is replaced. */
export function localizedCommander(commander: CommanderData): CommanderData {
  return applyCommanderLocale(commander, overlay);
}

/**
 * `data/locales/<lang>/commander.json`, served from `${base}locales/` (`vite-plugin-locales.ts`). `en` is the source text and is never fetched. Any
 * other id whose file is missing or unreadable is a null overlay, so a language with no commander text yet plays in English, and a `console.warn`
 * names the URL (`i18n/overlay-fetch.ts`).
 */
export async function loadCommanderOverlay(lang: string, base: string): Promise<CommanderLocaleOverlay | null> {
  return fetchLocaleJson<CommanderLocaleOverlay>(lang, `${base}locales/${lang}/commander.json`, 'commander text');
}
