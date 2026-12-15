// Avatar presets (GH-1075 P1). Leaf module: imports only the catalogue JSON, so the Worker can take it
// without pulling in every map. The default is derived and total: a member who never chose has a crest,
// the same crest on the app and the Worker, because both call this one function.

import presetsJson from '../../../data/avatars/presets.json';
// GH-1416 C3a: the three crest frames. The token a frame draws with (`data-frame` on `.rl-avatar`) is the cosmetic's own `art` id, so it is read from the
// cosmetic and never written a second time here.
import frameRope from '../../../data/cosmetics/frame_rope.json';
import frameSteel from '../../../data/cosmetics/frame_steel.json';
import frameWreath from '../../../data/cosmetics/frame_wreath.json';
// GH-1416 C4b: the five unit-badge cosmetics, for the badge a member chose (an ART id, as the shelf names it) and the cosmetic that unlocks it.
import badgeCompanyTabs from '../../../data/cosmetics/badge_company_tabs.json';
import badgeCrewNameplates from '../../../data/cosmetics/badge_crew_nameplates.json';
import badgeTapeMarj from '../../../data/cosmetics/badge_tape_marj.json';
import badgeTapeNaharin from '../../../data/cosmetics/badge_tape_naharin.json';
import badgeTapeSur from '../../../data/cosmetics/badge_tape_sur.json';

export interface CrestPreset { readonly id: string; readonly family: 'crest'; readonly label: string }
export interface UnitPreset { readonly id: string; readonly family: 'unit'; readonly side: 'kdf' | 'sarim'; readonly unit: string; readonly label: string }
/** A crest from the cosmetics shelf (GH-1416 C3a). NOT a free preset: it is in `shelfPresets`, never in `avatarPresets`, so nothing that offers or accepts a
 *  choice from the free catalogue (the picker, the Worker's set-avatar route) can take it. It resolves only for a member who owns `cosmetic`. */
export interface ShelfPreset { readonly id: string; readonly family: 'shelf'; readonly cosmetic: string }
export type AvatarPreset = CrestPreset | UnitPreset;

const catalogue = presetsJson.presets as readonly (AvatarPreset | ShelfPreset)[];
/** The FREE presets: what a member may choose without owning anything. */
export const avatarPresets: readonly AvatarPreset[] = catalogue.filter((p): p is AvatarPreset => p.family !== 'shelf');
/** The shelf's crests (GH-1416 C3a), each naming the cosmetic that unlocks it. */
export const shelfPresets: readonly ShelfPreset[] = catalogue.filter((p): p is ShelfPreset => p.family === 'shelf');
/** FROZEN at catalogue version 1: append-never, reorder-never. A change is a defaultPoolV2, a ruling. */
export const defaultAvatarPool: readonly string[] = presetsJson.defaultPool;
/** Reached only if the catalogue itself is corrupt (a default that is not a preset). */
export const LAST_RESORT_AVATAR = 'crest-chevrons';

/** FNV-1a, 32 bit, over the UTF-8 bytes of `text`. */
export function fnv1a32(text: string): number {
  let h = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) {
    h = Math.imul(h ^ byte, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** A FREE preset. A shelf crest is not one (`isShelfPreset`): a caller that must take only what anyone may choose keeps using this. */
export function isAvatarPreset(id: unknown): id is string {
  return typeof id === 'string' && avatarPresets.some((p) => p.id === id);
}

export function isShelfPreset(id: unknown): id is string {
  return typeof id === 'string' && shelfPresets.some((p) => p.id === id);
}

/** The cosmetic that unlocks a shelf preset, or null for any other id. */
export function shelfCosmeticOf(id: unknown): string | null {
  return shelfPresets.find((p) => p.id === id)?.cosmetic ?? null;
}

/** The crest frames, by the cosmetic that grants each: cosmetic id to the `data-frame` token it draws with. */
export const avatarFrames: Readonly<Record<string, string>> = Object.fromEntries(
  [frameRope, frameSteel, frameWreath].map((c) => [c.id, c.art[0] as string]),
);

/** The unit badges, by the art id a member chooses: art id to the cosmetic that unlocks it (a set unlocks all of its art). */
export const unitBadges: Readonly<Record<string, string>> = Object.fromEntries(
  [badgeCompanyTabs, badgeCrewNameplates, badgeTapeMarj, badgeTapeNaharin, badgeTapeSur].flatMap((c) => c.art.map((a) => [a, c.id] as const)),
);

/** The cosmetic ids a member owns, as `me` will carry them (GH-1416 C3b). */
export type OwnedCosmetics = readonly string[] | ReadonlySet<string>;
const owns = (owned: OwnedCosmetics | undefined, id: string | null): boolean =>
  id !== null && owned !== undefined && (Array.isArray(owned) ? (owned as readonly string[]).includes(id) : (owned as ReadonlySet<string>).has(id));

/** The crest a member has until they choose: defaultPool[fnv1a32(publicId) mod pool length]. */
export function defaultAvatar(publicId: string): string {
  const pool = defaultAvatarPool;
  return pool[fnv1a32(publicId) % pool.length] ?? LAST_RESORT_AVATAR;
}

/** What `me` returns (spec section 7.3). `fallback` is the chosen preset, or the default. */
export type AvatarView =
  | { readonly kind: 'preset'; readonly id: string; readonly chosen: boolean; readonly frame?: string }
  | { readonly kind: 'upload'; readonly rev: number; readonly fallback: string; readonly frame?: string };

export interface AvatarInput {
  readonly publicId: string;
  /** The stored choice, or null/undefined for none. An id the catalogue does not hold counts as none. */
  readonly preset?: string | null;
  /** The upload's revision, when the member has an upload. */
  readonly uploadRev?: number | null;
  /** What the member owns from the shelf (GH-1416 C3a). Absent means nothing: a shelf crest or frame then resolves as no choice. */
  readonly owned?: OwnedCosmetics;
  /** The chosen frame's COSMETIC id. Drawn only when it is a known frame and the member owns it. */
  readonly frame?: string | null;
}

/**
 * Never null. Chain: upload, then the chosen preset, then the default crest, then the chevrons. A shelf crest or frame counts only while the member
 * owns it (GH-1416 C3a): an unowned choice is no choice and the result is the default, so a paid crest is never drawn for someone who has not got it.
 */
export function resolveAvatar(input: AvatarInput): AvatarView {
  const ownedShelf = isShelfPreset(input.preset) && owns(input.owned, shelfCosmeticOf(input.preset));
  const chosen = isAvatarPreset(input.preset) || ownedShelf ? (input.preset as string) : null;
  const fallback = chosen ?? (isAvatarPreset(defaultAvatar(input.publicId)) ? defaultAvatar(input.publicId) : LAST_RESORT_AVATAR);
  const token = typeof input.frame === 'string' && owns(input.owned, input.frame) ? avatarFrames[input.frame] : undefined;
  const frame = token === undefined ? {} : { frame: token };
  if (typeof input.uploadRev === 'number') return { kind: 'upload', rev: input.uploadRev, fallback, ...frame };
  return { kind: 'preset', id: fallback, chosen: chosen !== null, ...frame };
}

/** The badge a member sees on their unit icons: the chosen art id, only while they own the cosmetic that unlocks it; null otherwise (GH-1416 C4b). */
export function resolveBadge(art: string | null | undefined, owned: OwnedCosmetics | undefined): string | null {
  if (typeof art !== 'string' || !Object.hasOwn(unitBadges, art)) return null;
  return owns(owned, unitBadges[art] ?? null) ? art : null;
}
