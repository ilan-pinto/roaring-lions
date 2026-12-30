// packages/app/src/i18n/overlay-fetch.ts
/**
 * The one fetch every non-`en` locale file goes through (GH-1406 part 4): the chrome catalogue (`locales/<id>.json`), the mission text
 * (`locales/<lang>/missions.json`) and the unit text (`locales/<lang>/units.json`).
 *
 * `en` is the source text and the two pseudo-locales are `en` through a transform: none of them has a file, so none is ever fetched and
 * none ever warns. Any OTHER id whose file does not arrive is still a null result, so a missing or broken translation degrades to English
 * instead of breaking boot, but it is no longer SILENT: a `console.warn` names the URL and what came back, once per URL a session. A
 * warn, not an error, because `pnpm ui:routes` fails on any console error.
 *
 * Three ways a file fails to arrive, each worded: a status that is not ok, a request that throws, and the one that bit first, a 200 whose body
 * is not JSON. The dev server and the Worker both answer an unknown path with `index.html` and a 200 (the single-page-app fallback), so
 * "res.ok" alone says nothing about whether a translator's file is really there.
 *
 * A fourth (GH-2526): a request that never settles. Everything that awaits a locale file (the boot's chrome catalogue, a mission's
 * overlay) used to wait for it for ever, so the request now gives up at `OVERLAY_DEADLINE_MS`: it is aborted, warned about like the
 * others, and English is played.
 */

/**
 * GH-2526: how long a locale file may take, the response and its body together. The largest file today, `ru/missions.json`, is about
 * 290 KB uncompressed; fifteen seconds lets even a slow mobile connection bring it in. It bounds ONE request: the boot (main.ts) awaits
 * the chrome catalogue and six overlays one after another, so a network that hangs every request holds it up to seven deadlines, and a
 * mission's overlay adds one more. Bounded, where it used to be for ever; fetching the overlays together is a separate change.
 */
export const OVERLAY_DEADLINE_MS = 15_000;

const warned = new Set<string>();

export function resetOverlayWarnings(): void {
  warned.clear();
}

function warnOnce(url: string, message: string): void {
  if (warned.has(url)) return;
  warned.add(url);
  console.warn(`[i18n] ${message}`);
}

export async function fetchLocaleJson<T>(
  lang: string,
  url: string,
  what: string,
  fetchFn: typeof fetch = (...a) => fetch(...a)
): Promise<T | null> {
  if (lang === 'en' || lang === 'pseudo' || lang === 'pseudo-rtl') return null;
  const ac = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // The deadline's warning and the abort run in this one callback, before the aborted request's own rejection is handled, so that
  // rejection finds the URL already warned and the player's console names the timeout, not an abort.
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      warnOnce(url, `${what} for "${lang}" did not load: ${url} did not arrive within ${OVERLAY_DEADLINE_MS / 1000} s; playing in English`);
      ac.abort();
      resolve(null);
    }, OVERLAY_DEADLINE_MS);
  });
  try {
    return await Promise.race([load<T>(lang, url, what, fetchFn, ac.signal), late]);
  } finally {
    clearTimeout(timer);
  }
}

async function load<T>(lang: string, url: string, what: string, fetchFn: typeof fetch, signal: AbortSignal): Promise<T | null> {
  try {
    const res = await fetchFn(url, { signal });
    if (!res.ok) {
      warnOnce(url, `${what} for "${lang}" did not load: ${url} answered ${res.status}; playing in English`);
      return null;
    }
    try {
      return (await res.json()) as T;
    } catch {
      warnOnce(url, `${what} for "${lang}" did not load: ${url} answered ${res.status} but its body is not JSON (a single-page-app fallback page, so the file is not served); playing in English`);
      return null;
    }
  } catch (err) {
    warnOnce(url, `${what} for "${lang}" did not load: ${url} could not be fetched (${err instanceof Error ? err.message : String(err)}); playing in English`);
    return null;
  }
}
