// GH-2202: @lions/net cannot import @lions/data (the Worker imports net and not data), so the computer level names a config may
// carry are a twin of the data catalogue's. This pins them to each other, and both to a literal list.
import { COMPUTER_LEVEL_IDS, computerLevels } from '@lions/data';
import { COMPUTER_LEVELS } from '@lions/net';
import { describe, expect, it } from 'vitest';

describe('the computer level names', () => {
  it('are easy, medium and hard, in that order, in the net twin and the data catalogue alike', () => {
    expect([...COMPUTER_LEVELS]).toEqual(['easy', 'medium', 'hard']);
    expect([...COMPUTER_LEVEL_IDS]).toEqual(['easy', 'medium', 'hard']);
    expect(computerLevels.levels.map((l) => l.id)).toEqual(['easy', 'medium', 'hard']);
  });
});
