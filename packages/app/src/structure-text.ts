/**
 * Structure names through the locale overlay (GH-1406), the way unit text goes through `unit-text.ts` and place names through `place-text.ts`.
 *
 * `data/locales/<lang>/structures.json` maps a structure type id to `{ name }` (`data/locales/README.md`). The overlay is set once at boot
 * (`setStructureOverlay`, beside `setUnitOverlay` and `setPlaceOverlay`) and every reader asks at CALL time -- never a table resolved at
 * module load -- so a language chosen after import still shows.
 *
 * Two things this file does NOT do, on purpose:
 *  - It never touches `@lions/data`'s `structures`. The net content digest hashes that JSON, name included, so a peer on another language
 *    must still compute the same digest. The overlay is applied on the way OUT, to a copy.
 *  - It never feeds the sim anything it hashes. `sim.addStructureType` takes a localized copy (a structure type's `name` is display text
 *    the sim never folds into its hash), but ids, hit points and garrison slots are untouched, so a replay in any language is the same replay.
 */
import { applyStructureLocale, structures, type StructureLocaleOverlay } from '@lions/data';
import { fetchLocaleJson } from './i18n/overlay-fetch';

let overlay: StructureLocaleOverlay | null = null;

/** Install (or clear, with `null`) the active locale's structure names. */
export function setStructureOverlay(o: StructureLocaleOverlay | null): void {
  overlay = o;
}

/** A structure type's JSON (or any `{ id, name? }`) with the active overlay on top; the same object when nothing overlays it. */
export function localizedStructure<T extends { id: string; name?: string }>(s: T): T {
  return applyStructureLocale(s, overlay);
}

/**
 * The structure catalogue as `{ id: { name } }` with the active overlay's names, built at CALL time: the shape `placeNamesFor` and the
 * invoice read. Ids the overlay does not name keep their English name.
 */
export function localizedStructureNames(): Readonly<Record<string, { name: string } | undefined>> {
  const out: Record<string, { name: string } | undefined> = {};
  for (const [id, spec] of Object.entries(structures as Readonly<Record<string, { id: string; name?: string }>>)) {
    const localized = localizedStructure(spec);
    if (typeof localized.name === 'string') out[id] = { name: localized.name };
  }
  return out;
}

/**
 * `data/locales/<lang>/structures.json`, served from `${base}locales/` (`vite-plugin-locales.ts`). `en` is the source text and is never
 * fetched. Any other id whose file is missing or unreadable is a null overlay, so a language with no structure names yet plays in English,
 * and a `console.warn` names the URL (`i18n/overlay-fetch.ts`).
 */
export async function loadStructureOverlay(lang: string, base: string): Promise<StructureLocaleOverlay | null> {
  return fetchLocaleJson<StructureLocaleOverlay>(lang, `${base}locales/${lang}/structures.json`, 'structure names');
}
