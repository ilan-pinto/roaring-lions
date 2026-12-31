// GH-3249: the smoke run is started again when, and only when, it ends in the one graphics error CI is known to give.
//
// What is known: the run fails with `Error: UnknownVizError` and nothing else, about one push in twenty-five, and passes when run again. The
// error is Chromium's, not the game's: the one call in the run that asks Chromium for a drawn frame is `capturePage()`, after the mission has
// booted, in a window that is never shown and draws in software. Why it fails is not proven (the desktop spike document, 9.7, has the readings).
// The call is in main.mjs, which ships inside the package, so nothing is changed there: the same bundle is started again from here.
//
// Any other result is final at once, and a run that passes has passed the whole check. The error is never silent: each time it is met leaves a
// `::warning` (an annotation on the job, readable without opening its log) and the same line in the job's summary, both written BEFORE the next
// start, so a start that then dies without a word cannot take the count with it.
import { appendFileSync } from 'node:fs';

/** The whole `reason` of the known failure, as main.mjs prints it. Compared exactly: an error that only mentions the name is another error. */
export const GRAPHICS_ERROR = 'Error: UnknownVizError';
/** Starts after the first one. */
export const MAX_RETRIES = 2;

export function isGraphicsError(result) {
  return result.pass === false && result.reason === GRAPHICS_ERROR;
}

/** Runs `once` (one start of the smoke bundle, resolving with its result) and returns the last result. */
export async function smokeWithRetry(once, { log, summaryFile }) {
  for (let start = 1; ; start++) {
    const result = await once();
    if (!isGraphicsError(result)) return result;
    const last = start > MAX_RETRIES;
    const line = `UnknownVizError at start ${start} of ${MAX_RETRIES + 1}; ${last ? 'not started again' : 'started again'}`;
    log(`::warning title=Desktop graphics error::${line}`);
    if (summaryFile) appendFileSync(summaryFile, `- Desktop graphics error: ${line}\n`);
    if (last) return result;
  }
}
