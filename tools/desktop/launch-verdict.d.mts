// Types for launch-verdict.mjs (the specs import it).
export declare const TAMPER_MODES: readonly ['none', 'code', 'header'];
export declare function tamperAsar(asar: Buffer, mode: string): Buffer;
export declare const SAFETY_READINGS: readonly string[];
export interface LaunchReading {
  tamper: string;
  platform: string;
  ready: { smoke?: unknown } | null;
  shippedPrintedSmoke: boolean;
  refusal: string | null;
  ended: { shipped?: string; write?: string; read?: string };
  integrity: { label: string; error: string | null }[];
  write: Record<string, unknown> | null;
  read: Record<string, unknown> | null;
  saveFiles: number;
  leftovers: string[];
  token: string;
}
export declare function judge(reading: LaunchReading): string[];
export declare function refusalLine(text: string): string | null;
