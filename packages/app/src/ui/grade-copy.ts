import { t } from '../i18n/t';

/** A tier's closing line: who says it, and what. Index by stars (1-3; 0 has neither). */
export interface TierLine {
  speaker: 'shai' | 'idit' | 'gal';
  text: string;
}

/**
 * The tier names and their closing lines (spec 2026-09-10 §4.1, decided by the lead). Fixed
 * here so no screen rewrites them; the debrief resolves `speaker` to a plate and portrait
 * the same way the commander bar does. Index by stars; 0 has neither.
 *
 * Functions, not the arrays this module shipped with first -- those called `t()` once, at
 * MODULE LOAD, and froze the result. The pseudo pass caught the identical shape wrong in
 * `role.ts`'s `ROLE_LABEL` (fix round 1): `main.ts`'s boot sets the active catalogue,
 * `?pseudo=1` included, well after every module's top-level code has already run, so a
 * value resolved at import time can never see a locale picked after it. `tierName`/`tierLine`
 * call `t()` on every access instead, which is what lets `main.ts`'s own `TIER_LINES[stars]`
 * become `tierLine(stars)` -- same call site, now reactive -- with no other change there.
 */
export function tierName(stars: number): string {
  switch (stars) {
    case 1:
      return t('grade.tier.1');
    case 2:
      return t('grade.tier.2');
    case 3:
      return t('grade.tier.3');
    default:
      return '';
  }
}

/** Every `speaker` a mission names, at any depth: its radio lines and its debrief. */
function speakersOf(node: unknown, out = new Set<string>()): Set<string> {
  if (typeof node !== 'object' || node === null) return out;
  for (const [k, v] of Object.entries(node)) {
    if (k === 'speaker' && typeof v === 'string') out.add(v);
    else speakersOf(v, out);
  }
  return out;
}

/**
 * `mission` is the mission just played. The two-star line is Idit's until the story takes her: from Mina Sahil I on, every line of
 * hers is Gal's (GH-2176, story item 30). It is read from the mission rather than from a list of ids: Gal is on its net and Idit is
 * not. In Jurf Nadi both speak, and the line stays Idit's.
 */
export function tierLine(stars: number, mission?: unknown): TierLine | null {
  switch (stars) {
    case 1:
      return { speaker: 'shai', text: t('grade.tier.1.line') };
    case 2: {
      const speakers = speakersOf(mission);
      return { speaker: speakers.has('gal') && !speakers.has('idit') ? 'gal' : 'idit', text: t('grade.tier.2.line') };
    }
    case 3:
      return { speaker: 'shai', text: t('grade.tier.3.line') };
    default:
      return null;
  }
}
