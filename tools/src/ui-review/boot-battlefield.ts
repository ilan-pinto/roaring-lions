// Boot a battlefield page for ui:shots without letting one slow boot end the walk (GH-1830).
//
// ui:shots is report-only. Under SwiftShader a battlefield boot is the slowest thing the walk does, and CI runs showed it ending the whole
// walk at 11 and 14 captures when a `page.goto(..., 'load')` hit its 30 s timeout (the `__lions` waits already logged and skipped; the
// goto in front of them threw). `bootBattlefield` turns BOTH failures into a skipped state: the caller is told, the skip is logged, and
// `onSkip` records it (shoot.ts writes it into the `--diag` trace, so the summary lists it and a skip is never silent).
//
// A goto that times out is not a skip by itself: the page may still reach `__lions` inside the longer wait, and then the state is taken.
// Only a `__lions` that never appears skips the state. Pure of Playwright: it needs only `goto` and `waitForFunction`, so a test can
// hand it a fake page.

export interface BootPage {
  goto(url: string, options: { waitUntil: 'load' }): Promise<unknown>;
  waitForFunction(fn: () => boolean, arg: null, options: { timeout: number }): Promise<unknown>;
}

/** How long `__lions` gets to appear, as 07c has always given it. */
export const LIONS_WAIT_MS = 60000;

const oneLine = (err: unknown): string => String(err instanceof Error ? err.message : err).split('\n')[0].slice(0, 160);

/**
 * Navigate to `url` and wait for `window.__lions`. Returns true when the battlefield is up. Returns false, after calling
 * `onSkip(label, reason)` once, when `__lions` never appeared; the reason also names a goto that timed out. Never throws for a slow boot.
 */
export async function bootBattlefield(
  page: BootPage,
  url: string,
  label: string,
  onSkip: (label: string, reason: string) => void,
  lionsWaitMs = LIONS_WAIT_MS
): Promise<boolean> {
  let loadProblem: string | null = null;
  try {
    await page.goto(url, { waitUntil: 'load' });
  } catch (err) {
    loadProblem = oneLine(err);
    console.log(`  ${label}: the page did not finish loading (${loadProblem}); waiting for __lions anyway`);
  }
  const reached = await page
    .waitForFunction(() => (window as unknown as { __lions?: unknown }).__lions !== undefined, null, { timeout: lionsWaitMs })
    .then(() => true)
    .catch(() => false);
  if (!reached) {
    onSkip(label, `window.__lions did not appear within ${lionsWaitMs / 1000} s${loadProblem === null ? '' : `; page.goto: ${loadProblem}`}`);
  }
  return reached;
}
