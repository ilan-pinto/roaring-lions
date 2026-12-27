// GH-1751: the command-line flags of `pnpm desktop:package` (build-local.mjs), parsed without side effects so a spec
// can run them.
//
// The documented form is `pnpm desktop:package --smoke`: pnpm passes the flags straight through. `pnpm desktop:package
// -- --smoke` hands the script a leading bare `--` under pnpm 11, which it used to refuse as "unknown flag --". A
// LEADING bare `--` is now dropped, so both forms work; a `--` anywhere else is still an unknown flag.

import { WINDOWS_FLAG } from './policy.mjs';

export const KNOWN_FLAGS = ['--skip-build', '--smoke', '--no-tar', '--report-commercial', '--crash-reports', '--smoke-crash', '--smoke-zip', WINDOWS_FLAG];

export const USAGE = `usage: pnpm desktop:package [${KNOWN_FLAGS.join('] [')}]   (e.g. pnpm desktop:package --smoke; no \`--\` is needed)`;

/**
 * @param {readonly string[]} argv  process.argv.slice(2)
 * @returns {{ok: true, flags: Set<string>} | {ok: false, unknown: string}}
 */
export function parseDesktopFlags(argv) {
  const rest = argv[0] === '--' ? argv.slice(1) : argv;
  const known = new Set(KNOWN_FLAGS);
  for (const a of rest) if (!known.has(a)) return { ok: false, unknown: a };
  return { ok: true, flags: new Set(rest) };
}
