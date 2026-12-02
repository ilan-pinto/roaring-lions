// The build stamp a per-seed file carries (GH-1889 T0): the commit id of the sim that played it, so the S4 gate's
// `--arm=build` can tell two builds from two files of one. Read once per probe invocation, never guessed: when git
// cannot say, this throws and the probe writes no file, because an unstamped or wrongly stamped file would pair two
// different builds as one (or one as two).

import { execFileSync } from 'node:child_process';

/** Runs `git <args>` in the repository and returns stdout. Injected so a test names no real tree. */
export type GitRunner = (args: readonly string[]) => string;

const defaultGit: GitRunner = (args) => execFileSync('git', [...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

/** The paths whose uncommitted change means the played sim is not the commit: the sim, the data it reads, the tools
 *  that drive a game (`:/` pathspecs: from the repository root whatever the working directory). A dirty tree is stamped `<sha>+dirty`, which pairs with nothing but itself. */
const PLAYED_PATHS = [':/packages', ':/data', ':/tools/src/backtest'] as const;

/**
 * The stamp: `PROBE_BUILD` when set (a CI job that already knows its commit, or a worktree with no .git), else
 * `git rev-parse HEAD`, with `+dirty` appended when a path in `PLAYED_PATHS` has uncommitted changes.
 */
export function buildStamp(env: Readonly<Record<string, string | undefined>> = process.env, git: GitRunner = defaultGit): string {
  if (env.PROBE_BUILD !== undefined) {
    if (env.PROBE_BUILD.trim() === '') throw new Error('build stamp: PROBE_BUILD is set but empty');
    return env.PROBE_BUILD.trim();
  }
  let head: string;
  try {
    head = git(['rev-parse', 'HEAD']).trim();
  } catch (e) {
    throw new Error(`build stamp: git could not name the commit (${e instanceof Error ? e.message : String(e)}); set PROBE_BUILD`, { cause: e });
  }
  if (head === '') throw new Error('build stamp: git named no commit; set PROBE_BUILD');
  let dirty: string;
  try {
    dirty = git(['status', '--porcelain', '-uall', '--', ...PLAYED_PATHS]).trim();
  } catch (e) {
    throw new Error(`build stamp: git could not read the tree's state (${e instanceof Error ? e.message : String(e)}); set PROBE_BUILD`, { cause: e });
  }
  return dirty === '' ? head : `${head}+dirty`;
}
