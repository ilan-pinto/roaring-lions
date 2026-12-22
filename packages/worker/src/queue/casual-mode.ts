/**
 * GH-687 slice 1 and GH-2877 slice 4 (casual queue design section 7 item 5): who may queue, decided by `flags.casual` in ACCOUNTS.
 *
 * `casualMode(value, env)` is the ONE function that turns the flag into a mode:
 *   - absent or any other value: `closed`;
 *   - `'testers'`: the allow-list (`queue_tester`) admits;
 *   - `'open'`: every eligible member, ONLY while `QUEUE_LOCK_PEPPER` is bound. Without the secret no lock key can be computed and the
 *     lock read cannot run, so `'open'` reads as `'testers'` and a `console.error` names the cause, once an isolate (the lead's ruling
 *     "A + B", 14 Dec). Each step falls to the NARROWER audience, never the wider.
 * Slices 1 to 3 had no `open` result; this slice adds it in the same pull request as the report path and the lock read, and only there.
 */
import type { D1Like, Env } from '../d1';

export type CasualMode = 'closed' | 'testers' | 'open';

/** The values the `/stats` switch may write. */
export const CASUAL_VALUES: readonly CasualMode[] = ['closed', 'testers', 'open'];

type PepperEnv = Pick<Env, 'QUEUE_LOCK_PEPPER'>;

/** True when 'open' would be honoured: the pepper is bound and not empty. The switch page and the write refuse 'open' otherwise. */
export const openHonoured = (env: PepperEnv): boolean => typeof env.QUEUE_LOCK_PEPPER === 'string' && env.QUEUE_LOCK_PEPPER !== '';

let warned = false;

export function casualMode(value: string | null | undefined, env: PepperEnv): CasualMode {
  if (value === 'testers') return 'testers';
  if (value === 'open') {
    if (openHonoured(env)) return 'open';
    if (!warned) {
      warned = true;
      console.error("queue: flags.casual is 'open' but QUEUE_LOCK_PEPPER is not bound, so it reads as 'testers' (no lock key can be made)");
    }
    return 'testers';
  }
  return 'closed';
}

/** How long the upgrade trusts a read of the flag in this isolate. The object re-reads at every wake, uncached. */
export const CASUAL_FLAG_TTL_MS = 60_000;

let cached: { mode: CasualMode; at: number; db: D1Like } | null = null;

/** Tests only: forget the isolate's cached reading, and the once-an-isolate log. */
export function resetCasualCache(): void {
  cached = null;
  warned = false;
}

/** The mode now. `fresh` skips the cache (the object's wake). A failing read THROWS: the caller refuses (fails closed), and a
 *  failure is never cached. A cached reading belongs to the database it was read from. */
export async function readCasualMode(db: D1Like, env: PepperEnv, now: number, fresh = false): Promise<CasualMode> {
  if (!fresh && cached !== null && cached.db === db && now >= cached.at && now - cached.at < CASUAL_FLAG_TTL_MS) return cached.mode;
  const row = await db.prepare(`SELECT value FROM flags WHERE name = 'casual'`).first<{ value: string }>();
  const mode = casualMode(row?.value ?? null, env);
  cached = { mode, at: now, db };
  return mode;
}
