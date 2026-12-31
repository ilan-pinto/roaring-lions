// @vitest-environment jsdom
/**
 * GH-3455: the question the pause menu's Save and quit asks before it replaces a stored save. The two sentences are written out here:
 * swapping them in the dialog turns both tests red.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { confirmReplace } from './mission-save-replace';

const NAMES: Record<string, string> = { mine: 'Tel Marum II', other: 'Beit Sahwan I' };
const asked = async (kept: { mission: string; further: boolean }): Promise<{ text: string; answer: boolean }> => {
  const answer = confirmReplace(kept, (id) => NAMES[id]);
  const dialog = document.querySelector<HTMLElement>('.rl-confirm');
  const text = dialog?.textContent ?? '';
  const cancel = [...(dialog?.querySelectorAll('button') ?? [])].find((b) => b.textContent === 'Cancel');
  cancel?.click();
  return { text, answer: await answer };
};

afterEach(() => { document.body.innerHTML = ''; });

describe('confirmReplace', () => {
  it('a later save of this mission: says it is further on, and a Cancel is a no', async () => {
    const r = await asked({ mission: 'mine', further: true });
    expect(r.text).toContain('You have a save from further on in Tel Marum II. Saving now replaces it.');
    expect(r.text).not.toContain('is saved now');
    expect(r.answer).toBe(false);
  });
  it('another mission\'s save: today\'s words', async () => {
    const r = await asked({ mission: 'other', further: false });
    expect(r.text).toContain('Beit Sahwan I is saved now. Saving this mission replaces it, and it cannot be resumed afterwards.');
    expect(r.text).not.toContain('further on');
    expect(r.answer).toBe(false);
  });
  it('nothing to keep: no question', async () => {
    expect(await confirmReplace(null, () => undefined)).toBe(true);
    expect(document.querySelector('.rl-confirm')).toBeNull();
  });
});
