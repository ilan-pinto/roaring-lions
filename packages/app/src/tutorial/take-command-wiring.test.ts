/**
 * GH-2077: `main.ts` cannot be booted by a unit test, so the one edit that lets the tutorial's take-command beat tell a squad click from
 * an empty-ground click is held by what it says. The behaviour is `runtime.test.ts` ("the shipped take command beat"); this is the
 * only thing that proves the live caller hands `advance` a way to name a selected unit's type. Without it the gate fails CLOSED (the
 * beat never clears), which a boot would show and this test shows first.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const main = readFileSync(join(__dirname, '..', 'main.ts'), 'utf8');

describe('the tutorial intent listener (GH-2077)', () => {
  const at = main.indexOf('intentListeners.push((intent) => {\n      if (!tut) return;');
  const body = at < 0 ? '' : main.slice(at, at + 700);

  it('is found', () => {
    expect(at).toBeGreaterThan(0);
  });

  it('hands advance a typeIdOf that resolves an entity to its unit type id through the sim', () => {
    expect(body).toMatch(/kind: 'intent', intent, typeIdOf: \(id\) => sim\.unitTypes\[sim\.state\.typeIdx\[id\]\]/);
  });
});
