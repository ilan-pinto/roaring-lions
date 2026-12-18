/**
 * GH-2715: what a catch may log of an error it did not make. Never the error object itself (its message and stack go to the
 * log whole), and never quoted text: a `SyntaxError` from `JSON.parse` on a stored row quotes that row (`Unexpected token 'd',
 * "dana@exam"... is not valid JSON`), which is a member's data. The name, then the message with every quoted span replaced
 * and cut to `ERROR_MESSAGE_MAX` code points: enough to tell a D1 error from a parse error from a timeout, and no more.
 *
 * Under `match/` though the game Worker's catch uses it too: the room imports it, so it is in the relay's bundle, and the
 * relay's Workers Builds watch paths cover `match/*` (`relay-config.test.ts`, F8). Anywhere else, a new relay module would be a
 * dashboard change (relay-split.md, section 3).
 */
export const ERROR_MESSAGE_MAX = 120;

/** A span in double, single or back quotes, to the same quote or the end of the text (a cut message may not close it). Each
 *  branch always matches from its quote, so nothing backtracks. An apostrophe takes the rest of the message: over, never under. */
const QUOTED = /"[^"]*(?:"|$)|'[^']*(?:'|$)|`[^`]*(?:`|$)/g;

export function errorSummary(e: unknown): string {
  if (!(e instanceof Error)) return typeof e;
  // Read once, bounded before any pattern runs over it.
  const raw = String(e.message).slice(0, 4 * ERROR_MESSAGE_MAX);
  const bare = raw.replace(QUOTED, '…');
  const cps = [...bare];
  const message = cps.length > ERROR_MESSAGE_MAX ? `${cps.slice(0, ERROR_MESSAGE_MAX).join('')}…` : bare;
  return message === '' ? e.name : `${e.name}: ${message}`;
}
