// Types for asar-integrity.mjs, so tools/src/desktop_win32.test.ts typechecks.
export declare const WINDOWS_ASAR: string;
export declare function asarHeaderHash(asar: Buffer): string;
export declare function checkWindowsAsarIntegrity(exe: Buffer, asar: Buffer): string;
