// Types for validate_duplicate_keys.mjs, so tools/src/validate_duplicate_keys.test.ts typechecks.
export declare function duplicateKeys(text: string): { path: (string | number)[]; first: number; line: number }[];
export declare function duplicateKeyFailures(file: string, text: string): string[];
