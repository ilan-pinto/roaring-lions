import { callsignOrDefault, isDoctrineId, type Faction, type Pace, type SeatConfig } from '@lions/net';
import { isShippedMap } from './map-ids';

/** What `/api/match` and the room's `/create` both read from a create body:
 *  one default map and one cap, so the route and the room cannot disagree. */
export const DEFAULT_MAP = 'beit_sahwan_outskirts';
/** `map` and `build` are ids, not prose; this bounds what a client can make the room store. */
export const MAX_FIELD_CHARS = 64;

/** A string field, capped; `fallback` when absent or not a string. */
export function textField(v: unknown, fallback: string): string {
  return (typeof v === 'string' ? v : fallback).slice(0, MAX_FIELD_CHARS);
}

/** A room's map (#559 F5): `DEFAULT_MAP` when the body names none, the id
 *  when it is a map the game ships, and null -- refused -- for anything else. */
export function mapField(v: unknown): string | null {
  if (v === undefined || v === null) return DEFAULT_MAP;
  return typeof v === 'string' && isShippedMap(v) ? v : null;
}

/** A callsign is a label a player typed, shown in the lobby and the HUD; the
 *  route and the room clean it the same way as the client does, by the one
 *  function in `@lions/net` (`callsign.ts`). Absent, empty or nothing-but-
 *  control-characters is 'Lion'. */
export { MAX_CALLSIGN_CHARS } from '@lions/net';
export function callsignField(v: unknown): string {
  return callsignOrDefault(v);
}

export type SeatKind = SeatConfig['kind'];
/** A seat's kind (N4a): `bot` only when the body says exactly that; anything else is a human. */
export function seatKindField(v: unknown): SeatKind {
  return v === 'bot' ? 'bot' : 'human';
}

/** Decision D5: a paced round is 1 s to 1 min of ticks, and a bot is waited for 1 s to 10 min. */
export const ROUND_TICKS_RANGE = { min: 20, max: 1200 } as const;
export const ROUND_WALL_MS_RANGE = { min: 1000, max: 600_000 } as const;
const clamp = (v: number, r: { min: number; max: number }): number => Math.min(r.max, Math.max(r.min, Math.trunc(v)));
/** A room's pace (N4a, D5): `paced` with both numbers finite, clamped into
 *  the D5 ranges; anything else is realtime. Whether a paced room really
 *  paces is decided at start (`mintConfig`): only when a seat is a bot. */
export function paceField(v: unknown): Pace {
  if (typeof v !== 'object' || v === null) return { kind: 'realtime' };
  const p = v as Record<string, unknown>;
  if (p.kind !== 'paced' || typeof p.roundTicks !== 'number' || typeof p.roundWallMs !== 'number') return { kind: 'realtime' };
  if (!Number.isFinite(p.roundTicks) || !Number.isFinite(p.roundWallMs)) return { kind: 'realtime' };
  return { kind: 'paced', roundTicks: clamp(p.roundTicks, ROUND_TICKS_RANGE), roundWallMs: clamp(p.roundWallMs, ROUND_WALL_MS_RANGE) };
}

export type Kit = SeatConfig['kit'];
/**
 * GH-2045: the Worker offers standard-kit rooms only. The "Bring your brigade" room kind and the kit claim a seat sent with
 * it (`tiers`, `picks`, `specials`) are gone, so a create or join body that still names either is REFUSED, before any room, counter or
 * storage is touched, and the caller answers 400 with this text. A `kit` of `matched` (what a build before this sent) and an empty
 * claim (what every guest's join carried) are the standard room and pass; the claim is never read, stored or minted.
 *
 * Own data properties only (`Object.getOwnPropertyDescriptor`), never the prototype chain or a getter, and `Object.keys` counts a
 * JSON-parsed `__proto__` key as an entry, so a claim cannot hide under a reserved name.
 */
export function kitClaimRefusal(body: object): string | null {
  const own = (k: string): unknown => Object.getOwnPropertyDescriptor(body, k)?.value;
  const kit = own('kit');
  if (kit !== undefined && kit !== 'matched') return 'kit not offered';
  for (const k of ['tiers', 'picks'] as const) {
    const v = own(k);
    if (typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).length > 0) return 'kit claim not offered';
    if (Array.isArray(v) && v.length > 0) return 'kit claim not offered';
  }
  const specials = own('specials');
  if (Array.isArray(specials) && specials.length > 0) return 'kit claim not offered';
  if (typeof specials === 'object' && specials !== null && !Array.isArray(specials) && Object.keys(specials).length > 0) return 'kit claim not offered';
  return null;
}

/**
 * GH-3050 (GH-1383 slice 3): a doctrine pick named in a `/create` or join body, for the seat it would sit in. REFUSED, never cleaned
 * (the lead's rule 4): a pick that is present at all while the gate is shut or the room has no camp (`open` is both: the gate, and `doctrineAllowed` of the room), one on a seat the room picks for
 * (a computer), anything but a string, an empty or reserved one, and an id of the other faction. Absent is no claim: the seat picks
 * from the lobby (and, while the gate is open, cannot be Ready until it has). `null` is not absent.
 *
 * Own data property only (`Object.getOwnPropertyDescriptor`), as `kitClaimRefusal` reads, so no inherited key is a claim.
 */
export function doctrineClaim(body: object, o: { open: boolean; faction: Faction; kind: SeatKind }): { pick: string | null; refused?: string } {
  const d = Object.getOwnPropertyDescriptor(body, 'doctrine');
  if (d === undefined || d.value === undefined) return { pick: null };
  if (!o.open) return { pick: null, refused: 'doctrine not offered' };
  if (o.kind === 'bot') return { pick: null, refused: 'a computer seat takes no doctrine' };
  if (!isDoctrineId(o.faction, d.value)) return { pick: null, refused: 'bad doctrine' };
  return { pick: d.value };
}
