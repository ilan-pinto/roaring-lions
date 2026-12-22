/**
 * GH-2718 (GH-1417 S4, the lead's D8): the versus chat kill switch, the feedback switch's twin. Two halves, either closes it:
 *   - env `CHAT_CLOSED`, the deploy-free half: any non-empty value other than "0"/"false" closes chat, with no database read;
 *   - the D1 `flags` row `chat` in the telemetry database (`DB`), flipped from /stats/feedback. No row is open, as feedback's is.
 *
 * The match room reads it (`MatchRoom.chatIsOpen`, cached for `CHAT_FLAG_TTL_MS`), and the stats page reads and writes the row.
 * Both Workers bind the same `DB`, so the row the game Worker's /stats writes is the row the relay's rooms read. The env half is
 * per Worker: rooms run on the relay, so `CHAT_CLOSED` is set there (`npx wrangler secret put CHAT_CLOSED --config
 * wrangler.relay.jsonc`), and on the game Worker too while its legacy rooms namespace can serve.
 */
import type { D1Like, Env } from './d1';

/** The env half, alone: true when `CHAT_CLOSED` closes chat. Needs no database. */
export function chatClosedByEnv(env: Pick<Env, 'CHAT_CLOSED'>): boolean {
  const v = (env.CHAT_CLOSED ?? '').trim().toLowerCase();
  return v !== '' && v !== '0' && v !== 'false';
}

/** The kill switch, read the way `feedbackOpen` reads feedback's: the env half first, then the one-row D1 read. */
export async function chatOpen(env: Pick<Env, 'CHAT_CLOSED' | 'DB'>): Promise<boolean> {
  if (chatClosedByEnv(env)) return false;
  const row = await env.DB.prepare(`SELECT value FROM flags WHERE name = 'chat'`).first<{ value: string }>();
  return row?.value !== 'closed';
}

/** The D1 half's writer, for the stats page's Close chat / Open chat button. */
export async function setChatOpen(db: D1Like, open: boolean, now: number): Promise<void> {
  await db
    .prepare(
      `INSERT INTO flags (name, value, updated_at) VALUES ('chat', ?, ?)
       ON CONFLICT (name) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    .bind(open ? 'open' : 'closed', now)
    .run();
}
