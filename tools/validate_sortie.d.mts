// Types for validate_sortie.mjs, so tools/src/validate_sortie.test.ts typechecks.
export declare function sortieFailures(unit: unknown, file: string): string[];
/** `sortieFailures` over every staged unit file under `dir`; `files` and messages are relative to `root`. */
export declare function stagedSortieFailures(dir: string, root: string): { files: string[]; failures: string[] };
