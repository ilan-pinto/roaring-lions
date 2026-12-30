// Type declaration for validate_narrative.mjs, so a TypeScript test under the
// strict tsconfig (tools/src/*.test.ts) can import the plain-JS gate module
// without an implicit-any error. The gate itself stays plain Node with no
// build step (see validate_data.mjs's own header comment) — this file exists
// only for tests' benefit, the same role validate_map_grid.d.mts plays for
// validate_map_grid.mjs.
export function removeTriggerFailures(mission: object, label: string): string[];
export function narrativeTextFailures(mission: object, label: string): string[];
export const OBJECTIVE_REPEAT_MIN_WORDS: number;
export function objectiveRepeatFailures(mission: object, file: string): string[];
export function commanderRankFailures(commander: object, world: object, label: string): string[];
export function triggerLabelFailures(mission: object, file: string): string[];
export function whenGoneFailures(mission: object, file: string): string[];
export function overlayFailures(file: string, overlay: object, missions: Map<string, object>): string[];
export function unitOverlayFailures(file: string, overlay: object | null, units: Map<string, object>): string[];
/** GH-1406 part 5: the stale-translation guard's hash, and the generated English unit catalogue. */
export function sourceHash(text: string): string;
export function buildEnglishUnits(units: readonly object[]): Record<string, object>;
export function englishUnitFailures(file: string, catalogue: unknown, units: readonly object[]): string[];
/** GH-1406: place names (the world, its regions and towns, the maps). */
export const MAX_PLACE_NAME: number;
export function buildEnglishPlaces(world: object, maps: Iterable<object>): { world: string; regions: Record<string, string>; towns: Record<string, string>; maps: Record<string, string>; src: Record<string, string> };
export function englishPlaceFailures(file: string, catalogue: unknown, world: object, maps: Iterable<object>): string[];
export function placeOverlayFailures(file: string, overlay: unknown, world: object, maps: Map<string, object>, opts?: { staged?: boolean; lag?: string[] }): string[];
/** GH-1406: structure type names (`data/structures.json`). */
export const MAX_STRUCTURE_NAME: number;
export function buildEnglishStructures(structures: readonly object[]): Record<string, { name: string; src: { name: string } }>;
export function englishStructureFailures(file: string, catalogue: unknown, structures: readonly object[]): string[];
export function structureOverlayFailures(file: string, overlay: unknown, structures: Map<string, object>, opts?: { staged?: boolean; lag?: string[] }): string[];
/** GH-1406: challenge and amendment text. */
export const MAX_CHALLENGE_LABEL: number;
export const MAX_CHALLENGE_BLURB: number;
export function buildEnglishChallenges(library: object, missions: readonly object[]): { amendments: Record<string, object>; challenges: Record<string, object>; src: Record<string, string> };
export function englishChallengeFailures(file: string, catalogue: unknown, library: object, missions: readonly object[]): string[];
export function challengeOverlayFailures(file: string, overlay: unknown, library: object, missions: readonly object[], opts?: { staged?: boolean; lag?: string[] }): string[];
/** GH-1406: a campaign region's faction and doctrine (data/campaign/world.json). */
export const MAX_REGION_FACTION: number;
export const MAX_REGION_DOCTRINE: number;
export function buildEnglishRegionText(world: object): Record<string, { faction: string; doctrine: string; src: { faction: string; doctrine: string } }>;
export function englishRegionTextFailures(file: string, catalogue: unknown, world: object): string[];
export function regionTextOverlayFailures(file: string, overlay: unknown, world: object, opts?: { staged?: boolean; lag?: string[] }): string[];
/** GH-1406: the commander file's text (rank titles, promotion lines, villain lines). */
export const MAX_COMMANDER_RANK: number;
export const MAX_COMMANDER_LINE: number;
export function buildEnglishCommander(commander: object): { ranks: Record<string, object>; villains: Record<string, object>; src: Record<string, string> };
export function englishCommanderFailures(file: string, catalogue: unknown, commander: object): string[];
export function commanderOverlayFailures(file: string, overlay: unknown, commander: object, opts?: { staged?: boolean; lag?: string[] }): string[];
export function englishMissionText(mission: object): Record<string, unknown>;
export function narrativeIdFailures(mission: object, file: string): string[];
/** GH-1406 part 5: an entry's strings by path, their source hashes, and the generated English mission catalogue. */
export function entryPaths(entry: object | null | undefined): Map<string, string>;
export function sourceHashes(englishEntry: object): Record<string, string>;
export function buildEnglishCatalogue(missions: readonly object[]): Record<string, object>;
export function englishCatalogueFailures(file: string, catalogue: unknown, missions: readonly object[]): string[];
