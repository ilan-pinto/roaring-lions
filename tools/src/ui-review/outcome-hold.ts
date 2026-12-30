// GH-1409: hold the victory/defeat moment on screen until ui:shots has photographed it.
//
// The moment (`packages/app/src/ui/outcome-moment.ts`) takes itself down on a `window.setTimeout` of `OUTCOME_HOLD_MS` (2600 ms). Under
// SwiftShader a `page.screenshot()` of it takes 4.7 to 6.9 s, and the defeat wait's own polling is slow enough to miss the whole hold. So on
// CI the walk lost both outcome screens on every dev push from 9 to 11 Dec (seven runs read, 24-outcome-victory "dismissed before its
// photograph" in all seven, 25-outcome-defeat skipped or dismissed in all seven), and "every shell screen" was never published.
//
// The fix holds that one timer, and nothing else, while the tool is pointed at it:
//  - `OUTCOME_HOLD_INIT_SCRIPT` goes in with `addInitScript`, so it wraps `setTimeout`/`clearTimeout` before any app script runs. Unarmed it
//    passes every call straight through.
//  - `ARM_OUTCOME_HOLD_SCRIPT`, sent before the step that ends the mission, makes a timer whose delay is exactly `OUTCOME_HOLD_MS` PARK
//    instead of running: it gets a negative id (a real one is always positive, and each parked one has its own) and its callback waits.
//    Only the moment's own timer parks (GH-2570): `outcomeMoment` mounts its `.rl-outcome` before it starts that timer, so a 2600 ms
//    timer parks only while a `.rl-outcome` is in the document and nothing is parked yet. Another 2600 ms timer, before the moment or
//    beside a held one, runs on time.
//  - `RELEASE_OUTCOME_HOLD_SCRIPT` disarms and runs whatever is still parked. A skip click before it has already taken the timer off through
//    `clearTimeout`, which the wrapper honours for a parked id.
//
// What the photograph shows is unchanged: the same node, the same frame. Only how long it stays up changes, which is the one thing a slow
// rasteriser cannot give it. This is a tool-side shim on purpose: no app code learns that a capture is running. Strings, like
// frame-freeze.ts, because they go into the page through `addInitScript`/`page.evaluate`; the test runs these exact bytes.

/** The moment's hold, which the wrapper matches on. A literal, not an import: shoot.ts runs under tsx and must not load app UI modules.
 *  `outcome-hold.test.ts` pins it equal to the app's `OUTCOME_HOLD_MS`. */
export const HELD_TIMER_MS = 2600;

const KEY = '__uiShotsOutcomeHold';

/** Idempotent per document. Unarmed, `setTimeout` and `clearTimeout` behave exactly as before (same arguments, same `this`). */
export const OUTCOME_HOLD_INIT_SCRIPT = `(() => {
  if (window.${KEY}) return;
  const realSet = window.setTimeout;
  const realClear = window.clearTimeout;
  const hold = { armed: false, parked: new Map(), next: -1 };
  window.${KEY} = hold;
  window.setTimeout = function (fn, delay, ...args) {
    if (hold.armed && delay === ${HELD_TIMER_MS} && typeof fn === 'function' && hold.parked.size === 0 && document.querySelector('.rl-outcome') !== null) {
      const id = hold.next--;
      hold.parked.set(id, () => fn(...args));
      return id;
    }
    return realSet.call(window, fn, delay, ...args);
  };
  window.clearTimeout = function (id) {
    if (hold.parked.delete(id)) return;
    return realClear.call(window, id);
  };
})()`;

/** Returns false when the init script is not in this document (a context it was never added to), so the caller can say so. */
export const ARM_OUTCOME_HOLD_SCRIPT = `(() => {
  const hold = window.${KEY};
  if (!hold) return false;
  hold.armed = true;
  return true;
})()`;

/** Disarms, then runs every still-parked callback once. Returns how many ran (0 when a skip click already cleared the timer). */
export const RELEASE_OUTCOME_HOLD_SCRIPT = `(() => {
  const hold = window.${KEY};
  if (!hold) return 0;
  hold.armed = false;
  const parked = [...hold.parked.values()];
  hold.parked.clear();
  for (const run of parked) run();
  return parked.length;
})()`;
