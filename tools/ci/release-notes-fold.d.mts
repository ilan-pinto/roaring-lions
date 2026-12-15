// Type declaration for release-notes-fold.mjs (same arrangement as release-notes-md.d.mts).
export const FRAGMENT_DIR: string;
export const FRAGMENT_NAME: RegExp;
export const FOLD_SECTIONS: readonly ['units', 'rules', 'fixes'];
export interface FoldResult {
  units: string[];
  rules: string[];
  fixes: string[];
  duplicates: { section: string; entry: string; from: string }[];
  fromFragments: number;
}
export function orderFragments(fragments: readonly { name: string; doc: unknown }[]): { name: string; doc: unknown }[];
export function foldNotes(nextJson: unknown, fragments: readonly { name: string; doc: unknown }[]): FoldResult;
