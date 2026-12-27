/** Profile routes (GH-1075 A1): `me` and `PATCH profile`. */
import { avatarFrames, isAvatarPreset, isShelfPreset, resolveAvatar, resolveBadge, shelfCosmeticOf, unitBadges, type AvatarView } from '@lions/data/avatar';
import { cleanCallsign, QUEUE_ACCOUNT_MIN_AGE_MS } from '@lions/net';
import { accountJson, readAccountBody } from './http';
import { budgetedOp, opJson } from './budget';
import { ownsCosmetic, parseOwned } from './cosmetics';
import { OpReject, validOpId } from './op';
import type { AccountCtx } from './routes';
import { isFresh, requireSession, sessionJson } from './session';

interface IdentityRow {
  id: string;
  provider: string;
  label: string | null;
  created_at: number;
  last_used_day: number | null;
  subject: string;
}

const DAY_MS = 86_400_000;

const badgeField = (badge: string | null): { badge?: string } => (badge === null ? {} : { badge });

/** The stored column ('p:<id>' preset, 'u' upload, NULL none) as the view `me` and PATCH answer with. Never null. */
function viewOf(publicId: string, stored: string | null, rev: number | null, owned: readonly string[], frame: string | null): AvatarView {
  return resolveAvatar({
    publicId,
    preset: stored !== null && stored.startsWith('p:') ? stored.slice(2) : null,
    uploadRev: stored === 'u' ? (rev ?? 0) : null,
    // GH-1416 C3b: a shelf crest or frame counts only while the member owns it (resolveAvatar's own rule), so a revoked or never-granted one reads as the default.
    owned,
    frame,
  });
}

export async function me(ctx: AccountCtx): Promise<Response> {
  const got = await requireSession(ctx);
  if (got instanceof Response) return got;
  const db = ctx.env.ACCOUNTS;
  if (db === undefined) return accountJson(503, { error: 'accounts are not configured' });
  const { session, setCookie } = got;
  const who = await db
    .prepare(
      `SELECT m.public_id AS public_id, m.created_at AS created_at, p.display_name AS display_name, p.show_record AS show_record,
              p.avatar AS avatar, p.avatar_rev AS avatar_rev, p.frame AS frame, p.badge AS badge, w.cosmetics AS cosmetics
       FROM member m LEFT JOIN profile p ON p.member_id = m.id LEFT JOIN wallet w ON w.member_id = m.id WHERE m.id = ?1`,
    )
    .bind(session.memberId)
    .first<{ public_id: string; created_at: number; display_name: string | null; show_record: number | null; avatar: string | null; avatar_rev: number | null; frame: string | null; badge: string | null; cosmetics: string | null }>();
  if (who === null) return accountJson(401, { error: 'signed_out' });
  const owned = parseOwned(who.cosmetics);
  const ids = await db
    .prepare(
      `SELECT id, provider, label, created_at, last_used_day, subject FROM member_identity
       WHERE member_id = ?1 AND state = 'active' ORDER BY created_at, id`,
    )
    .bind(session.memberId)
    .all<IdentityRow>();
  const identities = ids.results.map((r) => ({
    id: r.id,
    provider: r.provider,
    label: r.label,
    createdAt: r.created_at,
    lastUsedDay: r.last_used_day,
    ...(r.provider === 'steam' ? { steamId: r.subject } : {}),
  }));
  return sessionJson(
    200,
    {
      publicId: who.public_id,
      displayName: who.display_name ?? '',
      showRecord: who.show_record === 1,
      avatar: viewOf(who.public_id, who.avatar, who.avatar_rev, owned, who.frame),
      // GH-1416 C3b: the cosmetic ids the member owns. Empty until the shelf opens and a purchase writes one.
      cosmetics: owned,
      // GH-1416 C4b: the chosen unit badge, only while owned. Absent (not null) when there is none, so every answer for a member without one is as it was.
      ...badgeField(resolveBadge(who.badge, owned)),
      createdDay: Math.floor(who.created_at / DAY_MS),
      // When public matches open for a new account (the queue refuses it until then). Absent once they have: only a new account's own
      // answer carries it, and it is read from the row this statement already read.
      ...(ctx.now < who.created_at + QUEUE_ACCOUNT_MIN_AGE_MS ? { publicFrom: who.created_at + QUEUE_ACCOUNT_MIN_AGE_MS } : {}),
      fresh: isFresh(session, ctx.now),
      identities,
    },
    setCookie,
  );
}

const NAME_MIN = 3;
const NAME_MAX = 20;

export async function patchProfile(ctx: AccountCtx): Promise<Response> {
  const got = await requireSession(ctx);
  if (got instanceof Response) return got;
  const db = ctx.env.ACCOUNTS;
  if (db === undefined) return accountJson(503, { error: 'accounts are not configured' });
  const { session, setCookie } = got;
  const body = await readAccountBody<{ op_id?: unknown; displayName?: unknown; showRecord?: unknown; avatar?: unknown; frame?: unknown; badge?: unknown }>(ctx.req);
  if (body === 'too_large') return sessionJson(413, { error: 'too_large' }, setCookie);
  if (body === null || typeof body !== 'object' || !validOpId(body.op_id)) return sessionJson(400, { error: 'op_id' }, setCookie);
  let name: string | null = null;
  if (body.displayName !== undefined) {
    name = typeof body.displayName === 'string' ? cleanCallsign(body.displayName) : '';
    const n = [...name].length;
    if (n < NAME_MIN || n > NAME_MAX) return sessionJson(400, { error: 'name' }, setCookie);
  }
  if (body.showRecord !== undefined && typeof body.showRecord !== 'boolean') return sessionJson(400, { error: 'body' }, setCookie);
  // A preset id from the catalogue sets it; null resets to the default; anything else (an unknown id, a number, 'u') is 400.
  // GH-1416 C3b: a SHELF crest is also well-formed here, but whether the member owns it is read inside the op (below), where the wallet is read.
  if (body.avatar !== undefined && body.avatar !== null && !isAvatarPreset(body.avatar) && !isShelfPreset(body.avatar)) return sessionJson(400, { error: 'avatar' }, setCookie);
  // A frame is a frame cosmetic's id (the three of avatarFrames) or null for none; ownership is read inside the op too.
  if (body.frame !== undefined && body.frame !== null && !(typeof body.frame === 'string' && Object.hasOwn(avatarFrames, body.frame))) return sessionJson(400, { error: 'frame' }, setCookie);
  // A badge is the art id of a badge cosmetic (`unitBadges`) or null for none; ownership of what unlocks it is read inside the op too.
  if (body.badge !== undefined && body.badge !== null && !(typeof body.badge === 'string' && Object.hasOwn(unitBadges, body.badge))) return sessionJson(400, { error: 'badge' }, setCookie);
  if (name === null && body.showRecord === undefined && body.avatar === undefined && body.frame === undefined && body.badge === undefined) return sessionJson(400, { error: 'body' }, setCookie);
  const avatarWanted = body.avatar === undefined ? undefined : body.avatar === null ? null : `p:${body.avatar}`;
  const show = body.showRecord === undefined ? null : body.showRecord ? 1 : 0;
  const out = await budgetedOp(ctx, { memberId: session.memberId, opId: body.op_id, kind: 'profile.patch' }, async () => {
    const cur = await db
      .prepare(
        `SELECT p.display_name AS display_name, p.show_record AS show_record, p.avatar AS avatar, p.avatar_rev AS avatar_rev, p.frame AS frame, p.badge AS badge,
                m.public_id AS public_id, w.cosmetics AS cosmetics
         FROM profile p JOIN member m ON m.id = p.member_id LEFT JOIN wallet w ON w.member_id = p.member_id WHERE p.member_id = ?1`,
      )
      .bind(session.memberId)
      .first<{ display_name: string; show_record: number; avatar: string | null; avatar_rev: number; frame: string | null; badge: string | null; public_id: string; cosmetics: string | null }>();
    const owned = parseOwned(cur?.cosmetics);
    // GH-1416 C3b: the server holds the entitlement before it resolves a paid choice. An unowned shelf crest or frame writes nothing and answers 400.
    if (typeof body.avatar === 'string' && isShelfPreset(body.avatar) && !ownsCosmetic(owned, shelfCosmeticOf(body.avatar) ?? '')) throw new OpReject(400, { error: 'avatar' });
    if (typeof body.frame === 'string' && !ownsCosmetic(owned, body.frame)) throw new OpReject(400, { error: 'frame' });
    if (typeof body.badge === 'string' && resolveBadge(body.badge, owned) === null) throw new OpReject(400, { error: 'badge' });
    const avatar = avatarWanted === undefined ? (cur?.avatar ?? null) : avatarWanted;
    const badge = body.badge === undefined ? (cur?.badge ?? null) : (body.badge as string | null);
    const frame = body.frame === undefined ? (cur?.frame ?? null) : (body.frame as string | null);
    const displayName = name ?? cur?.display_name ?? '';
    const showRecord = (show ?? cur?.show_record ?? 0) === 1;
    return {
      statements: [
        db
          .prepare('UPDATE profile SET display_name = ?2, show_record = ?3, updated_at = ?4, avatar = ?5, frame = ?6, badge = ?7 WHERE member_id = ?1')
          .bind(session.memberId, displayName, showRecord ? 1 : 0, ctx.now, avatar, frame, badge),
      ],
      status: 200,
      response: { displayName, showRecord, avatar: viewOf(cur?.public_id ?? '', avatar, cur?.avatar_rev ?? 0, owned, frame), ...badgeField(resolveBadge(badge, owned)) },
    };
  });
  return opJson(out, setCookie);
}
