// Types for smoke-retry.mjs (the spec imports it).
export declare const GRAPHICS_ERROR: string;
export declare const MAX_RETRIES: number;
export interface SmokeResult {
  pass: boolean;
  reason?: string;
}
export declare function isGraphicsError(result: SmokeResult): boolean;
export declare function smokeWithRetry<T extends SmokeResult>(once: () => Promise<T>, out: { log: (line: string) => void; summaryFile: string | undefined }): Promise<T>;
