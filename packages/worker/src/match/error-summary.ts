/**
 * GH-2715: what a catch may log of an error it did not make. Never the error object itself (its message and stack go to the
 * log whole), and never quoted text: a `SyntaxError` from `JSON.parse` on a stored row quotes that row (`Unexpected token 'd',
 * "dana@exam"... is not valid JSON`), which is a member's data. The name, then the message up to its FIRST quote character
 * (double, single or back), and nothing after it, cut to `ERROR_MESSAGE_MAX` code points: enough to tell a D1 error from a parse
 * error from a timeout, and no more. Quotes are not paired: a stored `'` or `"` makes pairing pick the wrong closing quote and
 * print the text between bare (`['dana@ex.com']`: V8 writes the token as `'''`), so nothing after the first quote is kept.
 *
 * Under `match/` though the game Worker's catch uses it too: the room imports it, so it is in the relay's bundle, and the
 * relay's Workers Builds watch paths cover `match/*` (`relay-config.test.ts`, F8). Anywhere else, a new relay module would be a
 * dashboard change (relay-split.md, section 3).
 */
export const ERROR_MESSAGE_MAX = 120;

/** Any quote character: the message is cut at the first one. */
const QUOTE = /["'`]/;

export function errorSummary(e: unknown): string {
  if (!(e instanceof Error)) return typeof e;
  // Read once, bounded before any pattern runs over it.
  const raw = String(e.message).slice(0, 4 * ERROR_MESSAGE_MAX);
  const at = raw.search(QUOTE);
  const bare = at < 0 ? raw : `${raw.slice(0, at)}…`;
  const cps = [...bare];
  const message = cps.length > ERROR_MESSAGE_MAX ? `${cps.slice(0, ERROR_MESSAGE_MAX).join('')}…` : bare;
  return message === '' ? e.name : `${e.name}: ${message}`;
}
