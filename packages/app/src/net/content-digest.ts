/**
 * The data digest a versus client folds into every hash it reports (ruling
 * L4, N2-P3): a digest of THIS client's own shipped content -- the unit,
 * structure and map JSON -- so two clients on different data are a desync on
 * the first hash tick, even while their sims still agree (an `hp` that has
 * not been shot at yet moves no sim hash). The room-minted
 * `MatchConfig.dataDigest` is not what is folded: the room has no content of
 * its own to vouch for, and the same number on both seats catches nothing.
 *
 * Canonical form: JSON with every object's keys sorted (UTF-16 code-unit
 * order, `Array.prototype.sort`'s default) and arrays in order, numbers
 * written as ECMAScript writes them -- the shortest round-trip text, the
 * serialisation RFC 8785 (JCS) builds on for exactly this cross-engine
 * reason. The text is hashed with `fnv1a32` over its UTF-8 bytes: integer
 * arithmetic only from there on. Insertion order never reaches the hash, so a
 * bundler or a JSON loader that orders keys differently cannot desync a match.
 *
 * Every engine must agree on this number: Node and Chromium, Firefox and
 * WebKit are compared on the real data by CI's `net:engines` job
 * (`tools/src/net/two-engine.ts`, reading `__lions.contentDigest()`).
 */
import { doctrines, formations, structures, units, versusModes, versusRules } from '@lions/data';
import { maps } from '@lions/data/content';
import { fnv1a32, fold, type MatchConfig } from '@lions/net';
import { picksOfConfig, resolvedDoctrineOf } from '../doctrine-prepass';
import { factionsBySide } from './versus-force';
import { canonicalJson } from './canonical-json';

export { canonicalJson };

/** What the digest covers. Plain JSON values, keyed as `@lions/data` keys them. */
export interface Content {
  readonly units: Readonly<Record<string, unknown>>;
  readonly structures: Readonly<Record<string, unknown>>;
  readonly maps: Readonly<Record<string, unknown>>;
  /** N3: the skirmish doctrines (menu, purse, cap), keyed by faction. */
  readonly doctrines: Readonly<Record<string, unknown>>;
  /** N3: the versus rules files (camps, income zones), keyed by map id. */
  readonly versusRules: Readonly<Record<string, unknown>>;
  /** GH-976 P2: the versus WIN-MODE files (camps, the points race's zones, rates and target), keyed by map id. Two clients
   *  whose mode files differ would play two different races: the digest catches it on the first hash tick. */
  readonly versusModes: Readonly<Record<string, unknown>>;
  /** GH-859 P1a: the combat formations, in the ORDER a world registers them (`buildMatchWorld`). A group
   *  row keeps its formation as an index into that table, so two peers that registered the same files
   *  in a different order would decode the same bytes against different formations: the order is content,
   *  and an array keeps it (the digest sorts object keys, never array elements). */
  readonly formations: readonly unknown[];
}

/** The digest of `content`: pure, and the same in every engine. */
export function contentDigest(content: Content): number {
  return fnv1a32(canonicalJson({
      doctrines: content.doctrines,
      formations: content.formations,
      maps: content.maps,
      structures: content.structures,
      units: content.units,
      versusModes: content.versusModes,
      versusRules: content.versusRules,
    }));
}

/** The content this build ships. */
export function shippedContent(): Content {
  return { units, structures, maps, doctrines, versusRules, versusModes, formations };
}

let shipped: number | null = null;

/** `contentDigest(shippedContent())`, computed once per process (the shipped
 *  content is fixed for the life of a build). */
export function shippedContentDigest(): number {
  shipped ??= contentDigest(shippedContent());
  return shipped;
}

/**
 * The data digest a ROOM folds into every hash it reports (GH-3050, GH-1383 slice 3; design §2.6): this client's own content, and
 * where either seat holds a doctrine, the RESOLVED doctrines of both sides, computed here from this client's own files. A client
 * that ignores the config's pick, applies it wrongly, or ships a pick file that differs from its peer's in anything in play reports
 * another hash at tick 20, before any shot and before any purchase that would show it in `sim.hash()`.
 *
 * With no pick on either seat the fold is SKIPPED, not folded with a constant: the number is `shippedContentDigest()` itself, so
 * the network hash of every room without a doctrine is what it was before this existed. The pick files are deliberately not in
 * `Content` (they would move that number for every room); a pick not in play changes nothing a match computes.
 */
export function roomDataDigest(config: Pick<MatchConfig, 'seats'> | null): number {
  const base = shippedContentDigest();
  if (config === null) return base;
  const picks = picksOfConfig(config);
  if (picks[0] === null && picks[1] === null) return base;
  const factions = factionsBySide(config);
  const resolved = [resolvedDoctrineOf(factions[0], picks[0]), resolvedDoctrineOf(factions[1], picks[1])];
  return fold(base, fnv1a32(canonicalJson(resolved)));
}
