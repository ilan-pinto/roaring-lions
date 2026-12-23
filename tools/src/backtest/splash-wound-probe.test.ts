// GH-2946: `readWoundRounds` counts what the same-round rule spares. Every literal is a hand-written event list.
import { describe, expect, it } from 'vitest';
import type { SimEvent } from '@lions/sim';
import { readWoundRounds } from './splash-wound-probe';

const down = (tick: number, entity: number, by: number): SimEvent => ({ kind: 'woundedDown', tick, entity, parent: -1, by });
const dead = (tick: number, entity: number, by: number, cause: 'splash' | 'direct' | 'bleed'): SimEvent => ({ kind: 'destroyed', tick, entity, by, cause });

describe('readWoundRounds (GH-2946)', () => {
  it('a man the same shooter splashes on the tick he fell is a same-round kill', () => {
    expect(readWoundRounds([down(10, 7, 3), dead(10, 7, 3, 'splash')])).toEqual({ down: 1, sameRound: 1, otherRound: 0, later: 0 });
  });
  it("another shooter's splash on that tick, or a splash on a later tick, is not", () => {
    const r = readWoundRounds([down(10, 7, 3), down(10, 8, 3), dead(10, 7, 4, 'splash'), dead(11, 8, 3, 'splash')]);
    expect(r).toEqual({ down: 2, sameRound: 0, otherRound: 1, later: 1 });
  });
  it('a bleed-out or a direct hit is no splash, and a man never wounded is no wound', () => {
    expect(readWoundRounds([down(10, 7, 3), dead(10, 7, 3, 'direct'), dead(12, 9, 3, 'splash')])).toEqual({ down: 1, sameRound: 0, otherRound: 0, later: 0 });
  });
});
