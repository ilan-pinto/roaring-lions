// Types for launch-verdict.mjs (the specs import it).
export declare const TAMPER_MODES: readonly ['code', 'header'];
export declare function tamperAsar(asar: Buffer, mode: string): Buffer;
export declare const SAFETY_READINGS: readonly string[];
export interface Ready {
  smoke?: unknown;
  page?: { href: string; title: string; menu: boolean } | null;
}
export declare function pageFailures(ready: Ready | null): string[];
export interface SpoiledCopy {
  ready: Ready | null;
  ended: string;
  refusal: string | null;
  hash: string | null;
}
export declare function changedHash(asar: Buffer, mode: string): string;
export declare function refusalOf(kind: string, copy: SpoiledCopy | undefined): { refused: boolean; why: string };
export interface LaunchReading {
  platform: string;
  ready: Ready | null;
  shippedPrintedSmoke: boolean;
  ended: { shipped?: string; write?: string; read?: string };
  integrity: { label: string; error: string | null }[];
  write: Record<string, unknown> | null;
  read: Record<string, unknown> | null;
  startLog: Partial<Record<'write' | 'read', { outside: string[] | null; error: string | null }>>;
  saveFiles: number;
  spoiled: Partial<Record<'web' | 'code' | 'header', SpoiledCopy>>;
  leftovers: string[];
  token: string;
}
export declare function judge(reading: LaunchReading): string[];
export declare function refusalLine(text: string, hash: string): string | null;
