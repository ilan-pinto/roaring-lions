/**
 * A campaign region's faction and doctrine through the locale overlay (GH-1406), the way place names go through `place-text.ts`.
 *
 * `data/locales/<lang>/regions.json` carries a translation of each region's `faction` and `doctrine` (`data/locales/README.md`), the one line the
 * region card on the campaign board shows. The overlay is set once at boot (`setRegionTextOverlay`, beside the other overlays) and every reader
 * asks at CALL time -- never a table resolved at module load -- so a language chosen after import still shows.
 *
 * It never touches the world JSON: ids, towns, missions and gates are the source's, and the texts are replaced on a copy (`applyRegionTextLocale`),
 * so the net content digest and every lookup see the same world in any language.
 */
import { applyRegionTextLocale, type RegionTextLocaleOverlay, type RegionTextWorld } from '@lions/data';
import { fetchLocaleJson } from './i18n/overlay-fetch';

let overlay: RegionTextLocaleOverlay | null = null;

/** Install (or clear, with `null`) the active locale's region text. */
export function setRegionTextOverlay(o: RegionTextLocaleOverlay | null): void {
  overlay = o;
}

/** A world (the raw JSON or the parsed one) with the active overlay's faction and doctrine on its regions; the same object when nothing is replaced. */
export function localizedRegionText<W extends RegionTextWorld>(world: W): W {
  return applyRegionTextLocale(world, overlay);
}

/**
 * `data/locales/<lang>/regions.json`, served from `${base}locales/` (`vite-plugin-locales.ts`). `en` is the source text and is never fetched. Any
 * other id whose file is missing or unreadable is a null overlay, so a language with no region text yet plays in English, and a `console.warn`
 * names the URL (`i18n/overlay-fetch.ts`).
 */
export async function loadRegionTextOverlay(lang: string, base: string): Promise<RegionTextLocaleOverlay | null> {
  return fetchLocaleJson<RegionTextLocaleOverlay>(lang, `${base}locales/${lang}/regions.json`, 'region text');
}
