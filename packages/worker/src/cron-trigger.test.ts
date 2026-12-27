/**
 * GH-1417: the Cron Trigger of the daily passes fires once a day. GH-3004: the only other line is the hourly one, which runs no pass.
 *
 * The two cron passes (`cron.ts`) alternate by the parity of the UTC day, and every delete the public /privacy page promises daily is in
 * both of them: that holds only while the trigger fires every day. A weekly trigger, or two a day, or a missing one, would break the
 * promise ("a day counter is deleted after two days") or the budget (two runs a day each spend the 50). The trigger is the lead's to
 * change (`wrangler.jsonc`), so this test only reads it.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { STAT_TOTALS_CRON } from './cron';

const WRANGLER = readFileSync(new URL('../../../wrangler.jsonc', import.meta.url), 'utf8');

/** The `triggers.crons` array exactly as `wrangler.jsonc` spells it, comments outside it ignored. */
export function cronsOf(text: string): string[] {
  const m = /"triggers"\s*:\s*\{[^}]*?"crons"\s*:\s*(\[[^\]]*\])/.exec(text);
  if (!m?.[1]) throw new Error('wrangler.jsonc has no triggers.crons');
  return JSON.parse(m[1]) as string[];
}

/** A cron expression that fires once a day: a fixed minute, a fixed hour, and `*` for day of month, month and day of week. */
export const isDaily = (expr: string): boolean => /^\d{1,2} \d{1,2} \* \* \*$/.test(expr.trim());

describe('the daily Cron Trigger (wrangler.jsonc) fires exactly once a day', () => {
  it('has one daily trigger, and beside it only the hourly line of the /stats totals (GH-3004), spelled as the handler reads it', () => {
    const crons = cronsOf(WRANGLER);
    expect(crons).toEqual(['17 3 * * *', '43 * * * *']);
    expect(crons.filter(isDaily)).toHaveLength(1);
    expect(STAT_TOTALS_CRON).toBe('43 * * * *');
  });

  it('the check is not blind: weekly, twice a day, hourly, every other day and a missing field are all refused', () => {
    for (const bad of ['17 3 * * 1', '17 3,15 * * *', '17 * * * *', '17 3 */2 * *', '17 3 * *', '*/5 3 * * *', '17 3 1 * *', '']) {
      expect(isDaily(bad), bad).toBe(false);
    }
    expect(isDaily('17 3 * * *')).toBe(true);
    expect(cronsOf('{"triggers": {"crons": ["17 3 * * 1", "0 0 * * *"]}}')).toHaveLength(2); // the reader sees every entry
  });
});
