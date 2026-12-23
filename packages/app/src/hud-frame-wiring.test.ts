/**
 * GH-3096: `main.ts` cannot be booted by a unit test, so the one call that lets a selection reach the HUD while the clock stands
 * still is held by what the source says. The behaviour behind it is tested in `ui/hud.test.ts` ("a selection made between ticks").
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const main = readFileSync(join(__dirname, 'main.ts'), 'utf8');

/** The call where it must stand: at the frame loop body's own depth (four spaces), straight after the block that prunes the
 *  selection, with nothing but comment lines between, and behind one test alone: the pause MENU, under which nothing can be
 *  selected. A guard on the line above, another test on its line, a move into that block, or a move out of the loop all break
 *  the match. */
const PLACED =
  /\n {4}if \(versusRoom\) \{\n {6}const kept = pruneHiddenHostiles\(renderer\.selection, seatSight\);\n {6}if \(kept !== renderer\.selection\) renderer\.selection = kept;\n {4}\}\n(?: {4}\/\/[^\n]*\n)* {4}if \(pauseHandle === null\) hud\.onFrame\(\);\n/;

describe('the frame loop tells the HUD about every frame (main.ts)', () => {
  it('calls hud.onFrame() once', () => {
    expect(main.match(/\bhud\.onFrame\(/g)).toHaveLength(1);
  });

  it('the call stands at the loop body\'s own depth, straight after the selection is pruned, behind the pause menu alone', () => {
    expect(main).toMatch(PLACED);
  });

  it('and inside the frame: after the clock is advanced, before the frame is drawn', () => {
    const clock = main.search(/\n {4}const \{ ticks, frameMs \} = advanceClock\(clock, now, gameSpeed, /);
    const call = main.search(PLACED);
    const draw = main.search(/\n {4}renderer\.frame\(alpha, lastFrameMs/);
    expect(clock).toBeGreaterThan(0);
    expect(call).toBeGreaterThan(clock);
    expect(draw).toBeGreaterThan(call);
    // nothing between the clock and the call leaves the frame early, at any depth and in either form (comment lines aside)
    const code = main.slice(clock, call).split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    expect(code.length).toBeGreaterThan(2000);
    expect(code).not.toMatch(/\breturn\b/);
  });
});

describe('a group assigned by its key shows on the group bar at once (main.ts)', () => {
  it('the bar is refreshed in two places: the tick, and the assignment itself', () => {
    expect(main.match(/\bgroupsBar\.refresh\(/g)).toHaveLength(2);
  });

  it('the assignment refreshes it straight after the group is written, inside the assign branch', () => {
    expect(main).toMatch(
      /\n {8}groups\.set\(slot, mine\);\n(?: {8,}[^\n]*\n){1,6}? {8}for \(const i of mine\) renderer\.unitGroup\[i\] = slot;\n(?: {8}\/\/[^\n]*\n)* {8}groupsBar\.refresh\(\);\n/
    );
  });
});
