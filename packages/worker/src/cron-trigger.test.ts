/**
 * GH-1417: the Cron Trigger is DAILY, once a day, and nothing else.
 *
 * The two cron passes (`cron.ts`) alternate by the parity of the UTC day, and every delete the public /privacy page promises daily is in
 * both of them: that holds only while the trigger fires every day. A weekly trigger, or two a day, or a missing one, would break the
 * promise ("a day counter is deleted after two days") or the budget (two runs a day each spend the 50). The trigger is the lead's to
 * change (`wrangler.jsonc`), so this test only reads it.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const WRANGLER = readFileSync(new URL('../../../wrangler.jsonc', import.meta.url), 'utf8');

/** The `triggers.crons` array exactly as `wrangler.jsonc` spells it, comments outside it ignored. */
export function cronsOf(text: string): string[] {
  const m = /"triggers"\s*:\s*\{[^}]*?"crons"\s*:\s*(\[[^\]]*\])/.exec(text);
  if (!m?.[1]) throw new Error('wrangler.jsonc has no triggers.crons');
  return JSON.parse(m[1]) as string[];
}

/** A cron expression that fires once a day: a fixed minute, a fixed hour, and `*` for day of month, month and day of week. */
export const isDaily = (expr: string): boolean => /^\d{1,2} \d{1,2} \* \* \*$/.test(expr.trim());

describe('the Cron Trigger (wrangler.jsonc) fires exactly once a day', () => {
  it('has one trigger, and it is daily', () => {
    const crons = cronsOf(WRANGLER);
    expect(crons).toHaveLength(1);
    expect(isDaily(crons[0] ?? '')).toBe(true);
  });

  it('the check is not blind: weekly, twice a day, hourly, every other day and a missing field are all refused', () => {
    for (const bad of ['17 3 * * 1', '17 3,15 * * *', '17 * * * *', '17 3 */2 * *', '17 3 * *', '*/5 3 * * *', '17 3 1 * *', '']) {
      expect(isDaily(bad), bad).toBe(false);
    }
    expect(isDaily('17 3 * * *')).toBe(true);
    expect(cronsOf('{"triggers": {"crons": ["17 3 * * 1", "0 0 * * *"]}}')).toHaveLength(2); // the reader sees every entry
  });
});
