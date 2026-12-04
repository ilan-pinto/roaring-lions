// GH-1999 (D-C4, the lead's ruling of 4 Dec 2026): the cosmetics permanence line, `shelf.permanent`. Nothing renders it until C6; what is pinned
// here is that the catalogue holds the ruled line, that the card-fit record (docs/mocks/gh1999-permanence/measure.json, written by src/frames.mjs
// from that same key) describes THAT string, and that the wording stays clear of what the lead ruled out.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..');
const en = JSON.parse(readFileSync(join(ROOT, 'packages/app/src/i18n/en.json'), 'utf8')) as Record<string, string>;
const measure = JSON.parse(readFileSync(join(ROOT, 'docs/mocks/gh1999-permanence/measure.json'), 'utf8')) as {
  line: string;
  frames: Record<string, { lines: number }>;
  measures: Array<Record<string, string | number>>;
};

/** The ruled wording, as a literal: an oracle that read it from en.json would pass for any string. */
const RULED = 'Yours to keep. It never expires and stays on your account.';

/** Words the lead's D-C1, free-to-play and "never suggests the item helps a player win" rulings keep out of the line, plus the two that
 *  overclaim against the privacy page (an account is deleted on request and after 36 months idle, and the wallet row goes with it). */
const BANNED = [
  'unlock', 'boost', 'edge', 'power', 'upgrade', 'reward', 'perk', 'advantage', 'win',
  'premium', 'exclusive', 'full experience',
  'limited', 'rare', 'last chance', 'only',
  'for good', 'permanent', 'forever',
];
const screen = (line: string): string[] => BANNED.filter((w) => new RegExp(`\\b${w}`, 'i').test(line));

describe('the permanence line (GH-1999, D-C4)', () => {
  it('is in the catalogue as the lead ruled it', () => {
    expect(en['shelf.permanent']).toBe(RULED);
  });

  it('is the line the card-fit record measured', () => {
    expect(measure.line).toBe(en['shelf.permanent']);
  });

  it('fits the card in two lines in English, at both widths and both densities', () => {
    const english = measure.measures.filter((m) => m.variant === 'en');
    expect(english).toHaveLength(1);
    const cells = Object.entries(english[0]).filter(([k]) => k.includes('@'));
    expect(cells).toHaveLength(4);
    for (const [cell, reading] of cells) expect(String(reading), cell).toMatch(/^2 line\(s\)/);
  });

  it('reads more than two lines under the length stress, so "two lines" is a reading that can change', () => {
    const stress = measure.measures.filter((m) => m.variant === 'x1.4 stress');
    expect(stress).toHaveLength(1);
    const lines = Object.entries(stress[0]).filter(([k]) => k.includes('@')).map(([, v]) => Number(String(v).split(' ')[0]));
    expect(Math.min(...lines)).toBeGreaterThan(2);
  });

  it('shows the line on all four item kinds, in two lines, at both densities', () => {
    for (const kind of ['crest', 'frame', 'badge', 'banner']) {
      for (const dpr of [1, 2]) expect(measure.frames[`frame ${kind} @${dpr}x`]?.lines, `${kind} @${dpr}x`).toBe(2);
    }
  });

  it('reads both ends of the line counter before its readings are trusted', () => {
    expect(measure.frames.controls).toEqual({ OK: 1, '160 characters': 7 });
  });

  it('passes the wording screen, and the screen can go red', () => {
    expect(screen(en['shelf.permanent'])).toEqual([]);
    expect(screen('Unlocks an edge: yours for good.')).toEqual(['unlock', 'edge', 'for good']);
    expect(screen('Permanent: yours for good, and kept on your account.')).toEqual(['for good', 'permanent']);
  });
});
