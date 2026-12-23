/**
 * The build string a room checks on every hello: `${version}+${commit}`, as
 * the browser sends it (`main.ts`: `${__APP_BUILD__}+${__APP_COMMIT__}`).
 * The commit is `packages/app/vite.config.ts`'s `appCommit()` rule repeated
 * statement for statement -- `WORKERS_CI_COMMIT_SHA`, then `GITHUB_SHA`
 * (`??`, so a variable set to '' stops there and git is asked), then
 * `git rev-parse HEAD`; lowercased, and kept only if it is 7-40 hex digits.
 * A harness that composed the build any other way would be refused by a room
 * a browser on the same checkout can join.
 */
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

function appCommit(env: NodeJS.ProcessEnv, root: string): string {
  const fromEnv = env.WORKERS_CI_COMMIT_SHA ?? env.GITHUB_SHA;
  let sha = fromEnv ?? '';
  if (sha === '') {
    try {
      sha = execSync('git rev-parse HEAD', { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    } catch {
      sha = '';
    }
  }
  sha = sha.toLowerCase();
  return /^[0-9a-f]{7,40}$/.test(sha) ? sha : '';
}

/** `root`: the checkout whose app is served (default this one). A harness that serves another checkout's app
 *  (`net:hidden-tab --app-repo`, GH-2958) labels its rooms with THAT build, or the browser is refused. */
export function buildId(env: NodeJS.ProcessEnv = process.env, root: string = ROOT): string {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string };
  return `${pkg.version}+${appCommit(env, root)}`;
}
