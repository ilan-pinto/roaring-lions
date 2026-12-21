/**
 * GH-687 slice 1 (casual queue design sections 3.3 and 3.4): making ONE public room for two members who both accepted.
 *
 * Order, and why:
 *  1. ONE admission through `admitRoom(env, 'public', now)` (ONE guarded bump of the `rooms/public` row: its 22, the 30 open places and the day's 37 at once, GH-2879), with
 *     NO address argument: the per-address counter is a friend room's, and a queue's two players are not one address. A refusal is
 *     the day's cap.
 *     GH-2892 (slice 2): that bump is the CHARGE, taken at the start (one guarded statement) and given back when the room is never made or
 *     never starts (`public-place.ts`; the object's refund at the room's end). A PUBLIC mint FAILS CLOSED: `admitRoom`'s `failClosed`
 *     option makes a missing database, a throw and a timeout a REFUSAL (`why: 'count'`, which the object answers by requeuing both players),
 *     never `admitRoom`'s fail-open admission, which is right only for a friend room a person asked for. No room is made and nothing is held.
 *  2. `mintCode()`, `mintInst()` and a random `offerId`; each seat's `player` is a FRESH random value, never the member id.
 *  3. POST `CREATE_PUBLIC_PATH` to the room's stub (`roomsOf`, so the `ROOMS_NEW` rollback moves public rooms too):
 *     201 made; 409 with the SAME `offerId` is this offer's room already made (a retry after a lost answer) and is success; any
 *     other 409 means another room holds the code, so a NEW code is minted (same `inst`, `offerId` and players); 400 is never
 *     retried; a network error or a 5xx retries with the SAME code and `offerId`. At most `ATTEMPTS` tries in all.
 *  4. A room that was never made gives its place back (`refundRoom`).
 */
import type { Env } from '../d1';
import { mintCode } from '../match/code';
import { admitRoom, refundRoom } from '../match/room-budget';
import { roomsOf } from '../match/routes';
import { mintInst, signTicket } from '../match/ticket';
import type { SeatMemberInfo } from '../account/seat-member';
import { CREATE_PUBLIC_PATH, type CasualMap, type CreatePublicBody } from './contract';
import { randomHex } from './keys';
import { withTimeout } from './timeout';
import type { Matchup } from '@lions/net';
import { errorSummary } from '../match/error-summary';

export const MINT_ATTEMPTS = 5;
/** The most outside calls ONE mint can make: the member re-check (1, the caller's), the budget bump (1), `MINT_ATTEMPTS` creates, the refund (1). */
export const MINT_CALLS = 1 + 1 + MINT_ATTEMPTS + 1;   // the refund's slot is also the late give-back's of a count that timed out (that path makes no create)
/** A seat ticket's life, as `match/routes.ts` signs it. */
export const TICKET_MS = 6 * 3600 * 1000;

export interface MintInput {
  /** The offer's id and the code to try first: the caller writes its `busy` row BEFORE the room is made (review F5), so both are its. */
  offerId: string;
  code: string;
  map: CasualMap;
  matchup: Matchup;
  build: string;
  seats: [SeatMemberInfo, SeatMemberInfo];
  /** Called before each outside call (the budget bump, each create, the refund): the wake's call count (GH-2234 N3). */
  onCall?: () => void;
}

export type MintResult =
  | { ok: true; code: string; inst: string; offerId: string; tickets: [string, string] }
  | { ok: false; why: 'cap' | 'unavailable' | 'count' };

export async function mintRoom(env: Env, now: number, input: MintInput): Promise<MintResult> {
  const secret = env.TICKET_SECRET;
  const rooms = roomsOf(env);
  if (!secret || !rooms) return { ok: false, why: 'unavailable' };
  input.onCall?.();
  const counted = await admitRoom(env, 'public', now, undefined, { failClosed: true });
  // A count that timed out may still LAND, and `admitRoom` then gives that place back: one more outside call the wake would not see. Its slot is
  // reserved here (GH-2892 security review S1), so a wake's REAL calls stay within `WAKE_CALLS`.
  if (counted.failed === true) { input.onCall?.(); return { ok: false, why: 'count' }; }
  if (!counted.ok) return { ok: false, why: 'cap' };

  const inst = mintInst();
  const offerId = input.offerId;
  const players: [string, string] = [randomHex(16), randomHex(16)];
  let code = input.code;
  for (let attempt = 0; attempt < MINT_ATTEMPTS; attempt++) {
    const body: CreatePublicBody = {
      code, matchId: code, inst, offerId, map: input.map, matchup: input.matchup, build: input.build,
      seats: [{ player: players[0], member: input.seats[0] }, { player: players[1], member: input.seats[1] }],
    };
    input.onCall?.();
    // One attempt is ONE 2.5 s bound, the answer and, for a 409, its body together (GH-2234: the body used to take a second 2.5 s).
    // A hung stub or body is a lost answer, so the SAME code and offer go again, and the five tries bound the stall.
    let status: number;
    let other: unknown;
    try {
      ({ status, other } = await withTimeout((async () => {
        const res = await rooms.get(rooms.idFromName(code)).fetch(new Request(`https://room${CREATE_PUBLIC_PATH}`, { method: 'POST', body: JSON.stringify(body) }));
        if (res.status !== 409) return { status: res.status, other: undefined as unknown };
        const v: unknown = await res.json().catch(() => undefined);
        return { status: res.status, other: typeof v === 'object' && v !== null ? (v as { offerId?: unknown }).offerId : undefined };
      })()));
    } catch {
      continue;   // a lost answer: the room may exist, so the SAME code and offer go again
    }
    if (status === 400) break;
    let made = status === 201 || status === 200;
    if (status === 409) {
      if (other === offerId) made = true;
      else { code = mintCode(); continue; }   // another room holds this code
    }
    if (!made) continue;   // a 5xx: the same code and offer again
    const exp = now + TICKET_MS;
    const tickets: [string, string] = [
      await signTicket(secret, { matchId: code, inst, seat: 0, player: players[0], exp }),
      await signTicket(secret, { matchId: code, inst, seat: 1, player: players[1], exp }),
    ];
    return { ok: true, code, inst, offerId, tickets };
  }
  // Bounded (GH-2234 N3): a hung database must not hold the wake; a refund that times out is lost, as one that throws is.
  input.onCall?.();
  await withTimeout(refundRoom(env, counted.ticket, now)).catch((e: unknown) => { console.error('queue: the place could not be given back in time', errorSummary(e)); });
  return { ok: false, why: 'unavailable' };
}
