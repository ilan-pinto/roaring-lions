// The challenge and amendment text overlay (GH-1406). Its own module, like `challenge-ids.ts`: the appliers hold no catalogue JSON and the types
// are erased, so the app's entry chunk can install an overlay without pulling the lazily loaded challenge catalogue in with it.
import type { MissionChallengeJson } from './challenges';

// --- locale overlay (GH-1406) --------------------------------------------------------------------------------------------------
// A label and a blurb are DATA text like a mission's name, authored in `en`. A shipped translation is `data/locales/<lang>/challenges.json`
// (`data/locales/README.md`), layered on at the point `@lions/app` hands an amendment or a challenge to a screen (`challenge-text.ts`). It is
// never written into `amendments` or `missionChallenges`: ids, ops and win terms are what the run is built and scored from, and the overlay
// carries none of them, so a run in any language is the same run.

/** One locale's challenge text. Every entry and every field is optional: a text the overlay does not carry keeps its `en` text. */
export interface ChallengeLocaleOverlay {
  /** By amendment id, the library's and every mission's own (an id is unique across both). */
  amendments?: Readonly<Record<string, { label?: string; blurb?: string }>>;
  /** By challenge id (unique across the pilot). */
  challenges?: Readonly<Record<string, { label?: string; blurb?: string }>>;
  /** The stale-translation hashes, `<table>.<id>.<field>` to the first 8 hex of the SHA-256 of the English; the runtime never reads it. */
  src?: Readonly<Record<string, string>>;
}

const textOf = (table: Readonly<Record<string, { label?: string; blurb?: string }>> | undefined, id: string, field: 'label' | 'blurb'): string | undefined => {
  if (table === undefined || !Object.hasOwn(table, id)) return undefined;
  const v = table[id]?.[field];
  return typeof v === 'string' && v !== '' ? v : undefined;
};

/** An amendment with the overlay's label and blurb on top; the SAME object when nothing is replaced, a copy otherwise. */
export function applyAmendmentLocale<T extends { id: string; label: string; blurb: string }>(a: T, overlay: ChallengeLocaleOverlay | null): T {
  if (overlay === null) return a;
  const label = textOf(overlay.amendments, a.id, 'label');
  const blurb = textOf(overlay.amendments, a.id, 'blurb');
  return label === undefined && blurb === undefined ? a : { ...a, ...(label === undefined ? {} : { label }), ...(blurb === undefined ? {} : { blurb }) };
}

/**
 * A mission's challenge with the overlay's text on top: the named challenge's label and blurb and each of the mission's own amendments. Ids,
 * offers, ops and the win terms are untouched; the SAME object when nothing is replaced.
 */
export function applyChallengeLocale(c: MissionChallengeJson, overlay: ChallengeLocaleOverlay | null): MissionChallengeJson {
  if (overlay === null) return c;
  const label = textOf(overlay.challenges, c.challenge.id, 'label');
  const blurb = textOf(overlay.challenges, c.challenge.id, 'blurb');
  const own = c.own?.map((a) => applyAmendmentLocale(a, overlay));
  const ownChanged = own !== undefined && c.own !== undefined && own.some((a, i) => a !== c.own?.[i]);
  if (label === undefined && blurb === undefined && !ownChanged) return c;
  const textChanged = label !== undefined || blurb !== undefined;
  return {
    ...c,
    ...(ownChanged ? { own } : {}),
    // The named challenge is copied only when its own text is replaced: a mission whose own amendment alone is renamed keeps the source's object.
    ...(textChanged ? { challenge: { ...c.challenge, ...(label === undefined ? {} : { label }), ...(blurb === undefined ? {} : { blurb }) } } : {}),
  };
}
