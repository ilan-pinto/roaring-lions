// GH-2953: does a cross-built Windows .exe carry the hash of the app.asar beside it?
//
// The package has the `EnableEmbeddedAsarIntegrityValidation` fuse on, so Electron on Windows refuses to start when the
// .exe's embedded record (an `INTEGRITY` resource the packager writes) is missing, names another file or holds another
// hash. No host this script runs on can launch the .exe to find that out, so `build-local.mjs` reads both files back.
// Pure (buffers in, a string or a throw out); tested by tools/src/desktop_win32.test.ts.

import { createHash } from 'node:crypto';

/** The path Electron looks up, relative to the .exe, with Windows' separator. */
export const WINDOWS_ASAR = 'resources\\app.asar';

/**
 * SHA-256 (hex) of an asar archive's header, which is what Electron validates: the file starts with four little-endian
 * uint32s (4, the header's pickled size, its payload size, its length in bytes) and then the header's JSON.
 */
export function asarHeaderHash(asar) {
  if (asar.length < 16 || asar.readUInt32LE(0) !== 4) throw new Error('app.asar has no asar header');
  const length = asar.readUInt32LE(12);
  if (length === 0 || 16 + length > asar.length) throw new Error('app.asar has a truncated header');
  return createHash('sha256').update(asar.subarray(16, 16 + length)).digest('hex');
}

/**
 * Throws unless `exe` carries exactly the record for `asar`; returns the hash. It looks for the record's bytes, not for the
 * resource entry (`INTEGRITY`/`ELECTRONASAR`) that holds them: the pinned packager writes that name.
 */
export function checkWindowsAsarIntegrity(exe, asar) {
  const value = asarHeaderHash(asar);
  const record = Buffer.from(JSON.stringify([{ file: WINDOWS_ASAR, alg: 'SHA256', value }]), 'utf8');
  if (!exe.includes(record)) throw new Error(`the .exe does not carry the integrity record of its app.asar (want ${record.toString('utf8')}): it would refuse to start on Windows`);
  return value;
}
