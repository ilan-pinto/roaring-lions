/**
 * GH-687 slice 1 (casual queue design section 7 item 5): who may queue, decided by `flags.casual` in ACCOUNTS.
 *
 * `casualMode(value, env)` is the ONE function that turns the flag into a mode. Slice 1 has no `open` result at all: absent or
 * any other value is `closed`, `'testers'` admits the allow-list, and `'open'` ALSO reads `'testers'` (the lead's ruling "A + B",
 * 14 Dec), so a hand-written D1 row cannot open the queue to everyone. Slice 4 adds the `open` result in the pull request that
 * adds the report path and the identity lock, and only there. Each step falls to the NARROWER audience, never the wider.
 */
import type { D1Like, Env } from '../d1';

export type CasualMode = 'closed' | 'testers';

export function casualMode(value: string | null | undefined, env: Pick<Env, never>): CasualMode {
  void env;   // slice 4 reads `QUEUE_LOCK_PEPPER` here: `'open'` is honoured only while it is bound
  if (value === 'testers' || value === 'open') return 'testers';
  return 'closed';
}

/** How long the upgrade trusts a read of the flag in this isolate. The object re-reads at every wake, uncached. */
export const CASUAL_FLAG_TTL_MS = 60_000;

let cached: { mode: CasualMode; at: number; db: D1Like } | null = null;

/** Tests only: forget the isolate's cached reading. */
export function resetCasualCache(): void {
  cached = null;
}

/** The mode now. `fresh` skips the cache (the object's wake). A failing read THROWS: the caller refuses (fails closed), and a
 *  failure is never cached. A cached reading belongs to the database it was read from. */
export async function readCasualMode(db: D1Like, env: Pick<Env, never>, now: number, fresh = false): Promise<CasualMode> {
  if (!fresh && cached !== null && cached.db === db && now >= cached.at && now - cached.at < CASUAL_FLAG_TTL_MS) return cached.mode;
  const row = await db.prepare(`SELECT value FROM flags WHERE name = 'casual'`).first<{ value: string }>();
  const mode = casualMode(row?.value ?? null, env);
  cached = { mode, at: now, db };
  return mode;
}
