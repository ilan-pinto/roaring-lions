// Type declaration for flags.mjs (GH-1751).
export const KNOWN_FLAGS: readonly string[];
export const USAGE: string;
export function parseDesktopFlags(argv: readonly string[]): { ok: true; flags: Set<string> } | { ok: false; unknown: string };
