// Type declaration for release-align.mjs, so tools/src/ci/release-align.test.ts (strict TypeScript) can import the plain
// Node module. Same arrangement as tools/ci/promotion-pr.d.mts.
export interface TagFact { exists: boolean; type?: string; commit?: string; unknown?: boolean }
export interface Facts {
  version: string;
  mainVersion: string | null;
  tag: TagFact;
  cutTag: TagFact;
  bumpSubject: string | null;
  promoted: string | null;
  release: null | { error: string } | { found: boolean; body?: string };
  releaseNotes: { exists: boolean; version?: string; raw?: unknown };
  next: { exists: boolean; doc?: unknown; fragments?: string[] };
  derived: Record<string, string | null>;
  devVersion: string | null;
  tip: { subject: string | null; ahead: number | null };
}
export interface Line { surface: string; ok: boolean | null; detail: string }
export const DERIVED: readonly { surface: string; patterns: readonly RegExp[] }[];
export function bumpSubject(x: string): string;
export function alignReport(facts: Facts): { lines: Line[]; ok: boolean };
export function formatReport(report: { lines: Line[] }): string;
export function gather(remote: string, x: string): Promise<Facts>;
export function parseLsRemoteTags(text: string): Map<string, { tagSha: string; peeled?: string }>;
export function tagFactFrom(tags: Map<string, { tagSha: string; peeled?: string }> | null, name: string): TagFact;
