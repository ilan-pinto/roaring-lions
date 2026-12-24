// Types for validate_tags.mjs, so tools/src/validate_tags.test.ts typechecks.
export declare function unitTags(mission: unknown): Set<string>;
export declare function markableTags(mission: unknown): Set<string>;
export declare function tagKilledFailures(mission: unknown, file: string): string[];
export declare function intelTagFailures(mission: unknown, file: string): string[];
export declare function tagIdentifiedFailures(mission: unknown, file: string): string[];
export declare function groupDownFailures(mission: unknown, file: string, canWound: (unit: string) => boolean): string[];
