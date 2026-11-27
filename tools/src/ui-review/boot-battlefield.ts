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
  evaluate(fn: (mark: string) => void, arg: string): Promise<unknown>;
  waitForFunction(fn: (mark: string) => boolean, arg: string, options: { timeout: number }): Promise<unknown>;
}

/** The slice of `Diag` a skip needs. */
export interface SkipSink {
  skip(name: string, reason: string): void;
}

/**
 * The walk's `skipState`: a skip is logged, and written into the --diag trace if one is recording. `getSink` is read at each skip, not
 * once, because shoot.ts starts the recording after it defines this (a sink captured at creation would be null for the whole walk).
 */
export function makeSkipState(getSink: () => SkipSink | null, log: (line: string) => void = console.log): (name: string, reason: string) => void {
  return (name, reason) => {
    log(`  ${name} skipped: ${reason}`);
    getSink()?.skip(name, reason);
  };
}

/** How long `__lions` gets to appear, as 07c has always given it. */
export const LIONS_WAIT_MS = 60000;

let bootCount = 0;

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
  // The page the walk is on when this starts may still be a battlefield with `__lions` defined (07c's, under 07d, 27 and 28). A goto that
  // timed out before the new document committed would let that OLD `__lions` satisfy the wait, and the state would be photographed on the
  // previous mission. So the old document is marked first and `__lions` only counts on a document that does not carry the mark: a new
  // document starts with a fresh `window`. If the mark cannot be written (a blank or crashed page) there is no old battlefield to confuse.
  const mark = `rl-boot-${bootCount++}`;
  await page.evaluate((m) => { (window as unknown as { __rlBootMark?: string }).__rlBootMark = m; }, mark).catch(() => undefined);
  let loadProblem: string | null = null;
  try {
    await page.goto(url, { waitUntil: 'load' });
  } catch (err) {
    loadProblem = oneLine(err);
    console.log(`  ${label}: the page did not finish loading (${loadProblem}); waiting for __lions anyway`);
  }
  const reached = await page
    .waitForFunction(
      (m) => {
        const w = window as unknown as { __lions?: unknown; __rlBootMark?: string };
        return w.__lions !== undefined && w.__rlBootMark !== m;
      },
      mark,
      { timeout: lionsWaitMs }
    )
    .then(() => true)
    .catch(() => false);
  if (!reached) {
    onSkip(label, `window.__lions did not appear within ${lionsWaitMs / 1000} s${loadProblem === null ? '' : `; page.goto: ${loadProblem}`}`);
  }
  return reached;
}
