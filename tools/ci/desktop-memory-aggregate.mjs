// The `tab-memory-gate` aggregate of .github/workflows/desktop.yml (GH-2155). The per-tab memory walk (`tab-memory`, GH-2070) runs
// only when a pull request touches what the desktop build is made of, and a job that does not run reports NOTHING, so the walk
// itself cannot be a required check: an unrelated PR would wait on it forever. This job always runs (`if: always()`) and always
// reports, so IT can be the required check (making it required is a settings change, the lead's):
//
//   node tools/ci/desktop-memory-aggregate.mjs        (env NEEDS_JSON = toJSON(needs), needs = [changes, tab-memory])
//
// Green when the walk succeeded, or when the walk was SKIPPED and the `changes` filter said exactly 'false' (the PR touches none of
// the desktop paths). Red for everything else: a failed, cancelled or missing walk; a skipped walk when the filter said anything but
// 'false' (a push, a dispatch, or a filter that wrote nothing all run the walk, so a skip there is a skip nobody asked for); and a
// `changes` job that did not succeed, because then nobody knows whether the walk was needed.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** The two jobs the aggregate must `need`. tools/src/ci/desktop-workflow.test.ts pins this against desktop.yml's `needs:` list. */
export const NEEDS = ['changes', 'tab-memory'];

/** `needs` is the parsed `toJSON(needs)`: { id: { result, outputs } }. Returns { ok, reason }. */
export function decide(needs) {
  const changes = needs?.changes;
  const walk = needs?.['tab-memory'];
  if (changes?.result !== 'success') return { ok: false, reason: `changes did not succeed (${changes?.result ?? 'missing from needs'}): nobody knows whether the walk was needed` };
  const desktop = changes.outputs?.desktop ?? '';
  const result = walk?.result;
  if (result === 'success') return { ok: true, reason: 'tab-memory succeeded: the tab is inside its budget' };
  if (result === 'skipped' && desktop === 'false') return { ok: true, reason: 'tab-memory skipped: this pull request touches none of the desktop paths' };
  if (result === 'skipped') return { ok: false, reason: `tab-memory was skipped, but the filter said '${desktop}', not 'false': the walk was needed` };
  return { ok: false, reason: `tab-memory did not succeed (${result ?? 'missing from needs'})` };
}

function main() {
  let needs;
  try {
    needs = JSON.parse(process.env.NEEDS_JSON ?? '');
  } catch {
    console.error('tab-memory-gate: NEEDS_JSON is not JSON; red');
    process.exit(1);
  }
  const { ok, reason } = decide(needs);
  console.log(`tab-memory-gate: ${ok ? 'pass' : 'FAIL'}: ${reason}`);
  process.exit(ok ? 0 : 1);
}

function isEntry(moduleUrl, argv1) {
  if (!argv1) return false;
  try {
    return realpathSync(fileURLToPath(moduleUrl)) === realpathSync(argv1);
  } catch {
    return false;
  }
}

if (isEntry(import.meta.url, process.argv[1])) main();
