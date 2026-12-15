/**
 * Challenge and amendment text through the locale overlay (GH-1406), the way unit text goes through `unit-text.ts` and structure names through
 * `structure-text.ts`.
 *
 * `data/locales/<lang>/challenges.json` carries a label and a blurb for each amendment (the library's and every mission's own) and for each
 * mission's named challenge (`data/locales/README.md`). The overlay is set once at boot (`setChallengeOverlay`, beside the other overlays) and
 * every reader asks at CALL time -- never a table resolved at module load -- so a language chosen after import still shows.
 *
 * Two things this file does NOT do, on purpose:
 *  - It never touches `@lions/data`'s `amendments` or `missionChallenges`. The run is built (the ops) and scored (the win terms) from them, and
 *    the overlay carries only text, on a copy, so a run in any language is the same run.
 *  - It never reads or writes an id: ids, offers, ops and win terms are the source's, whatever the language.
 */
import { applyAmendmentLocale, applyChallengeLocale, type AmendmentJson, type ChallengeLocaleOverlay, type MissionChallengeJson } from '@lions/data';
import { fetchLocaleJson } from './i18n/overlay-fetch';

let overlay: ChallengeLocaleOverlay | null = null;

/** Install (or clear, with `null`) the active locale's challenge and amendment text. */
export function setChallengeOverlay(o: ChallengeLocaleOverlay | null): void {
  overlay = o;
}

/** An amendment with the active overlay's label and blurb; the same object when nothing overlays it. */
export function localizedAmendment(a: AmendmentJson): AmendmentJson {
  return applyAmendmentLocale(a, overlay);
}

/** A mission's challenge with the active overlay's text (the challenge's own and the mission's own amendments); the same object when nothing overlays it. */
export function localizedChallenge(c: MissionChallengeJson): MissionChallengeJson {
  return applyChallengeLocale(c, overlay);
}

/**
 * `data/locales/<lang>/challenges.json`, served from `${base}locales/` (`vite-plugin-locales.ts`). `en` is the source text and is never
 * fetched. Any other id whose file is missing or unreadable is a null overlay, so a language with no challenge text yet plays in English, and a
 * `console.warn` names the URL (`i18n/overlay-fetch.ts`).
 */
export async function loadChallengeOverlay(lang: string, base: string): Promise<ChallengeLocaleOverlay | null> {
  return fetchLocaleJson<ChallengeLocaleOverlay>(lang, `${base}locales/${lang}/challenges.json`, 'challenge text');
}
