// packages/app/src/net/search-ask.ts
/**
 * "Find another opponent" on a public match's end panel: the next visit to `/versus/public` starts searching at once, with the sides and
 * maps the player ticked last time. One shot and memory only: a reload, a typed link or the back button lands on Set up, so a search is
 * never started by anything but that button. The route takes the ask at every mount, whether or not the queue is open, so an ask that
 * found the queue closed cannot start a search later.
 */
let asked = false;

export function askSearch(): void {
  asked = true;
}

export function takeSearchAsk(): boolean {
  const was = asked;
  asked = false;
  return was;
}
