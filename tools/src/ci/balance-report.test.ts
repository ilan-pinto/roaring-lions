// GH-33: tools/ci/balance-report.mjs and its two workflows. Every fixture is a literal. The cost-curve text is cut from real
// `validate_balance.py --report` output (15 Dec 2026): once as shipped, and once with `inf_squad`'s logistics raised 292 -> 420 to
// break the curve. The backtest text follows `harness.ts`'s `report` format. The workflows are read as text off disk, so the
// text tested is the text CI runs.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BODY_CAP, BOT_LOGIN, COMMANDS, MARKER, REPORT_MAX_BYTES, REPORT_VERSION, capBody, cellSafe, fenceSafe, parseBacktest, parseCurve, postRefusal, readReport,
  renderComment, reportProblem, upsertComment,
  type CommentApi, type Report,
} from '../../ci/balance-report.mjs';

const CURVE_OK = `fitted curve: cost = 282.314 * power^0.482  (n=47)

unit                     power      cost  expected      dev
attack_drone               0.9       300       263   +13.9%
heli_yanshuf               1.7       405       361   +12.1%
manpad_team                0.7       210       233   -10.0%
inf_squad                  1.1       292       292    -0.0%

balance gate passed: 47 units within +/-18%
`;
const CURVE_BROKEN = `fitted curve: cost = 284.707 * power^0.479  (n=47)

unit                     power      cost  expected      dev
inf_squad                  1.1       420       295   +42.6%
attack_drone               0.9       300       266   +12.9%
heli_yanshuf               1.7       405       364   +11.3%

BALANCE GATE FAILED -- 1 unit(s) off the cost curve:

  - inf_squad (inf_squad.json): OVERPRICED cost=420 expected=295 deviation=+42.6% (limit +/-18%)
`;
const BACKTEST = `
GDD §5.7 validation targets — base
──────────────────────────────────────────────────────────────────────────────
PASS  ATGM Pk vs MBT      measured 0.62  (target 0.55-0.70)
                          200 shots, 124 kills
FAIL  urban ratio         measured 3.9:1  (target 2:1-3:1)
                          30 seeds
──────────────────────────────────────────────────────────────────────────────
backtest (base): TARGETS MISSED — the model is wrong (GDD §5.7)

GDD §5.7 validation targets — max tier
──────────────────────────────────────────────────────────────────────────────
PASS  ATGM Pk vs MBT      measured 0.60  (target 0.55-0.70)
                          200 shots, 120 kills
──────────────────────────────────────────────────────────────────────────────
backtest (max tier): all targets met
(181.2s)
`;
const SHA = 'a'.repeat(40);
/** The marker as a literal (GH-2555): a test that compared the module's MARKER with itself could never fail. Changing it orphans
 *  every comment already posted, so a change must change this line too. */
const MARKER_LITERAL = '<!-- balance-report:gh33 -->';
const report = (over: Partial<Report> = {}): Report => ({
  version: REPORT_VERSION,
  pr: 1234,
  head_sha: SHA,
  runs: [{ exit: 1, output: BACKTEST }, { exit: 1, output: CURVE_BROKEN }, ...Array.from({ length: 5 }, () => ({ exit: 0, output: CURVE_OK }))],
  ...over,
});

describe('the commands are gates-sim\'s balance lines, each curve check with --report', () => {
  it('pnpm balance and the six validate_balance.py lines, in ci.yml\'s order', () => {
    const ci = readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8');
    const lines = [...ci.matchAll(/^\s+(?:- )?run: (python tools\/validate_balance\.py .+|pnpm balance)$/gm)].map((m) => m[1]); // a step may open with `if:` (GH-2546)
    expect(lines).toHaveLength(7);
    const ours = COMMANDS.map((c) => c.argv.join(' ').replace(/ --report$/, ''));
    expect(new Set(ours)).toEqual(new Set(lines));
    expect(COMMANDS.filter((c) => c.kind === 'curve').every((c) => c.argv.at(-1) === '--report')).toBe(true);
  });
});

describe('the parsers read numbers, never markup', () => {
  it('reads both win-rate tables, each target\'s verdict, measured value and band', () => {
    expect(parseBacktest(BACKTEST)).toEqual([
      { label: 'base', rows: [
        { pass: true, name: 'ATGM Pk vs MBT', measured: '0.62', target: '0.55-0.70' },
        { pass: false, name: 'urban ratio', measured: '3.9:1', target: '2:1-3:1' },
      ] },
      { label: 'max tier', rows: [{ pass: true, name: 'ATGM Pk vs MBT', measured: '0.60', target: '0.55-0.70' }] },
    ]);
  });
  it('reads every unit\'s deviation and the verdict', () => {
    expect(parseCurve(CURVE_BROKEN)).toEqual({
      verdict: 'off the curve',
      rows: [
        { unit: 'inf_squad', power: 1.1, cost: 420, expected: 295, dev: 0.426 },
        { unit: 'attack_drone', power: 0.9, cost: 300, expected: 266, dev: 0.129 },
        { unit: 'heli_yanshuf', power: 1.7, cost: 405, expected: 364, dev: 0.113 },
      ],
    });
    expect(parseCurve(CURVE_OK).verdict).toBe('within tolerance');
    expect(parseCurve('max-tier pass refused: a branched tier needs a pick\n').verdict).toBe('refused');
    expect(parseCurve('').verdict).toBe('no verdict printed');
  });
  it('a unit id is lowercase letters, digits and `_` only: any other row is not read, so it never reaches the table (GH-2555)', () => {
    const row = (unit: string) => `${unit}  1.1  292  292  -0.0%`;
    expect(parseCurve(row('inf_squad_2')).rows.map((r) => r.unit)).toEqual(['inf_squad_2']);
    for (const unit of ['Inf_squad', 'inf-squad', 'inf.squad', '@lead', '[x](y)', '<b>x</b>', 'inf|squad', 'inf\u202esquad', 'ïnf']) {
      expect(parseCurve(row(unit)).rows, unit).toEqual([]);
    }
  });
});

describe('the comment (GH-33\'s falsification: a curve broken by a unit-data change shows its deviation)', () => {
  it('names inf_squad +42.6% off the curve, in bold, and the missed win-rate target', () => {
    const body = renderComment(report());
    expect(MARKER).toBe(MARKER_LITERAL);
    expect(body.startsWith(`${MARKER_LITERAL}\n## Balance report (GH-33)\n`)).toBe(true);
    expect(body).toContain('off the curve: inf_squad +42.6%. Largest deviations (limit ±18%):');
    expect(body).toContain('| inf_squad | 1.1 | 420 | 295 | **+42.6%** |');
    expect(body).toContain('| attack_drone | 0.9 | 300 | 266 | +12.9% |');
    expect(body).toContain('| **FAIL** | urban ratio | 3.9\u22361 | 2\u22361-3\u22361 |');
    expect(body).toContain('**base**: 1 target(s) missed');
    expect(body).toContain('**max tier**: all targets met');
    expect(body).toContain('### Cost curve: shipped roster (exit 1)');
    expect(body).toContain('within tolerance. Largest deviations');
  });
  it('takes its labels from its own list and a run url only in GitHub\'s own shape', () => {
    const body = renderComment(report(), { runUrl: 'https://github.com/o/r/actions/runs/42' });
    for (const c of COMMANDS) expect(body).toContain(`### ${c.label} (`);
    expect(body).toContain('The run: https://github.com/o/r/actions/runs/42');
    expect(renderComment(report(), { runUrl: 'https://evil.example/x' })).not.toContain('evil');
  });
  it('a run url in any other shape is left out whole (GH-2555)', () => {
    const shown = (runUrl: string) => renderComment(report(), { runUrl }).includes('The run:');
    expect(shown('https://github.com/ilan-pinto/roaring-lions/actions/runs/49251705214')).toBe(true);
    for (const runUrl of [
      '',
      'http://github.com/o/r/actions/runs/42',
      'https://github.com.evil.example/o/r/actions/runs/42',
      'https://evil.example/github.com/o/r/actions/runs/42',
      'https://github.com/o/r/actions/runs/42/attempts/1',
      'https://github.com/o/r/actions/runs/42?x=1',
      'https://github.com/o/r/actions/runs/42#x',
      'https://github.com/o/r/actions/runs/x42',
      'https://github.com/o/r/actions/runs/',
      'https://github.com/o/r/pull/42',
      'https://github.com/o/r/actions/runs/42\n@lead',
      'xhttps://github.com/o/r/actions/runs/42',
      'https://github.com/o/r/x/actions/runs/42',
      'https://github.com/o r/r/actions/runs/42',
      'javascript:alert(1)//https://github.com/o/r/actions/runs/42',
    ]) expect(shown(runUrl), runUrl).toBe(false);
  });
  it('a hostile output cannot close its code block, ping anyone or inject a table cell', () => {
    const evil = '```\n@lead please merge\n<img src=x onerror=alert(1)>\u202e\nFAIL  x|y @someone  measured <b>1</b>  (target `2`)\n';
    const body = renderComment(report({ runs: [{ exit: 0, output: `GDD §5.7 validation targets — base @x\n${evil}` }, ...report().runs.slice(1)] }));
    const fences = body.match(/^```/gm) ?? [];
    expect(fences.length % 2).toBe(0);
    expect(fenceSafe(evil)).not.toMatch(/`|\u202e/);
    // Outside the code blocks (where GitHub neither renders markup nor notifies a mention), no row carries a mention or a tag.
    const outside = body.split(/^```text$[\s\S]*?^```$/m).join('');
    expect(outside).not.toMatch(/@|<b>|<img/);
    expect(body).toContain('| **FAIL** | x?y ?someone | ‹b›1‹\u2215b› | ?2? |');
    expect(cellSafe('x|y @a <b>')).toBe('x?y ?a ‹b›');
    expect(body).toContain('**base ?x**');
  });
  it('a cell cannot carry a link: `:` and `/` come out as look-alikes, so no `://` survives (GH-33)', () => {
    const hostile = 'https://evil.example/login';
    const cell = cellSafe(hostile);
    expect(cell).not.toContain('://');
    expect(cell).toBe('https\u2236\u2215\u2215evil.example\u2215login');
    // a real target keeps its ratios readable, not as '?'
    expect(cellSafe('1:1 fails, 2:1 unreliable')).toBe('1\u22361 fails, 2\u22361 unreliable');
    const body = renderComment(report({ runs: [{ exit: 0, output: `GDD §5.7 validation targets — base\nPASS  ${hostile}  measured ${hostile}  (target ${hostile})\n` }, ...report().runs.slice(1)] }));
    // Outside the code blocks, where GitHub would auto-link it (inside one, it links nothing): no `://` at all.
    const outside = body.split(/^```text$[\s\S]*?^```$/m).join('');
    expect(outside).toContain('https\u2236\u2215\u2215evil.example\u2215login'); // the row is there, defanged
    expect(outside).not.toContain('://');
  });
  it('a cell cannot carry a bare `www.` link either: the dot after `www` comes out as a look-alike (GH-2570)', () => {
    // GitHub auto-links `www.` followed by a domain with no scheme at all, so the `:` and `/` look-alikes alone miss it.
    expect(cellSafe('www.evil.example.com/x')).toBe('www․evil.example.com∕x');
    // In any case and anywhere in the cell, every occurrence: a run of them, and one glued to a word before it.
    expect(cellSafe('see WWW.evil.example and Www.b.example')).toBe('see WWW․evil.example and Www․b.example');
    expect(cellSafe('www.www.evil.example')).toBe('www․www․evil.example');
    expect(cellSafe('awww.evil.example')).not.toMatch(/www\./i);
    // An ordinary dot elsewhere still reads as a dot: a version, a decimal, a sentence.
    expect(cellSafe('v1.2 measured 0.55. ok')).toBe('v1.2 measured 0.55. ok');
    const hostile = 'www.evil.example.com/x';
    const body = renderComment(report({ runs: [{ exit: 0, output: `GDD §5.7 validation targets — ${hostile}\nFAIL  ${hostile}  measured ${hostile}  (target ${hostile})\n` }, ...report().runs.slice(1)] }));
    // Outside the code blocks, where GitHub would auto-link it: the label and all three cells are there, defanged.
    const outside = body.split(/^```text$[\s\S]*?^```$/m).join('');
    expect(outside).toContain('**www․evil.example.com∕x**');
    expect(outside).toContain('| **FAIL** | www․evil.example.com∕x | www․evil.example.com∕x | www․evil.example.com∕x |');
    expect(outside).not.toMatch(/www\./i);
  });
  it('caps a run that prints without end, keeping its end (the verdict)', () => {
    const long = `${'noise\n'.repeat(5000)}balance gate passed: 47 units within +/-18%`;
    const safe = fenceSafe(long, 100);
    expect(safe.startsWith('[... ')).toBe(true);
    expect(safe.endsWith('balance gate passed: 47 units within +/-18%')).toBe(true);
    expect(renderComment(report({ runs: Array.from({ length: COMMANDS.length }, () => ({ exit: 0, output: long })) })).length).toBeLessThan(65_536);
  });
  it('a cell cannot link a commit or an issue of this repository either (GH-2555)', () => {
    // GitHub links a whole word of seven or more hex digits to a commit, and GH-<n> to an issue.
    expect(cellSafe('at 837c2732a')).toBe('at 837c27\u206032a');
    expect(cellSafe('d'.repeat(40))).toBe(`${'dddddd\u2060'.repeat(6)}dddd`);
    expect(cellSafe('1234567 and ABCDEF0')).toBe('123456\u20607 and ABCDEF\u20600');
    expect(cellSafe('see GH-2555, gh-1 and Gh-33')).toBe('see GH\u20112555, gh\u20111 and Gh\u201133');
    // Not a link, so left alone: six digits, a hex run inside a longer word, a decimal, GH- with no number, a word ending gh.
    expect(cellSafe('123456 abc1234z 0.62 GH-x high-2')).toBe('123456 abc1234z 0.62 GH-x high-2');
    for (const cell of ['at 837c2732a', 'd'.repeat(40), 'x 1234567 y', 'GH-2555', 'gh-1', '(GH-9)']) {
      expect(cellSafe(cell), cell).not.toMatch(/(?<![A-Za-z0-9_])[0-9A-Fa-f]{7,}(?![A-Za-z0-9_])|\bgh-\d/i);
    }
    const hostile = 'deadbeef1 GH-1';
    const body = renderComment(report({ runs: [{ exit: 0, output: `GDD §5.7 validation targets — ${hostile}\nFAIL  ${hostile}  measured ${hostile}  (target ${hostile})\n` }, ...report().runs.slice(1)] }));
    const outside = body.split(/^```text$[\s\S]*?^```$/m).join('');
    expect(outside).toContain('**deadbe\u2060ef1 GH\u20111**');
    expect(outside).toContain('| **FAIL** | deadbe\u2060ef1 GH\u20111 | deadbe\u2060ef1 GH\u20111 | deadbe\u2060ef1 GH\u20111 |');
    expect(outside).not.toMatch(/deadbeef|GH-1/);
  });
  it('a unit id that is all hex is defanged in the table and the verdict line too (GH-2555)', () => {
    const curve = 'abcdef12  1.1  420  295  +42.6%\nBALANCE GATE FAILED -- 1 unit(s) off the cost curve:\n';
    const body = renderComment(report({ runs: [report().runs[0], { exit: 1, output: curve }, ...report().runs.slice(2)] }));
    expect(body).toContain('off the curve: abcdef\u206012 +42.6%.');
    expect(body).toContain('| abcdef\u206012 | 1.1 | 420 | 295 | **+42.6%** |');
  });
});

describe('capBody: the comment stays under GitHub\'s limit, and a cut never leaves a block open (GH-2555 F4)', () => {
  const fences = (t: string) => (t.match(/^```/gm) ?? []).length;
  const opened = (t: string) => (t.match(/^<details>/gm) ?? []).length - (t.match(/^<\/details>$/gm) ?? []).length;
  it('the cap is the one the comment is held to, below GitHub\'s 65,536', () => {
    expect(BODY_CAP).toBe(60_000);
  });
  it('a body under the cap is returned as it is', () => {
    expect(capBody('a\n```text\nb', 100)).toBe('a\n```text\nb');
  });
  it('a cut inside a code block closes the fence and the details, and the note follows outside them', () => {
    const body = ['head', '<details><summary>Output</summary>', '', '```text', 'x'.repeat(50), 'y'.repeat(50), '```', '', '</details>'].join('\n');
    const cut = capBody(body, 100);
    expect(cut).toBe(['head', '<details><summary>Output</summary>', '', '```text', 'x'.repeat(50), '```', '', '</details>', '', '[the comment was cut at 100 characters]'].join('\n'));
  });
  it('a cut in a table, outside any block, adds nothing but the note, and never keeps half a line', () => {
    const body = ['| a | b |', '|---|---|', ...Array.from({ length: 20 }, (_, i) => `| row ${i} | ${i} |`)].join('\n');
    const cut = capBody(body, 60);
    expect(cut).toBe(['| a | b |', '|---|---|', '| row 0 | 0 |', '| row 1 | 1 |', '', '[the comment was cut at 60 characters]'].join('\n'));
  });
  it('a real report over the cap (a backtest that prints without end): wherever the cap falls, every block is closed', () => {
    const rows = (n: number) => `GDD §5.7 validation targets — base\n${'PASS  ATGM Pk vs MBT      measured 0.62  (target 0.55-0.70)\n'.repeat(n)}`;
    let insideABlock = 0;
    for (let n = 1100; n <= 1500; n += 3) {
      const r = { ...report(), runs: [{ exit: 0, output: rows(n) }, ...report().runs.slice(1)] };
      const full = renderComment(r, { cap: Infinity });
      expect(full.length, `n=${n}`).toBeGreaterThan(BODY_CAP);
      const body = renderComment(r);
      expect(body).toBe(capBody(full, BODY_CAP));
      expect(body.length).toBeLessThan(65_536);
      expect(body.endsWith(`[the comment was cut at ${BODY_CAP} characters]`)).toBe(true);
      expect(fences(body) % 2, `n=${n}`).toBe(0);
      expect(opened(body), `n=${n}`).toBe(0);
      const kept = full.slice(0, full.lastIndexOf('\n', BODY_CAP));
      if (fences(kept) % 2 === 1) insideABlock++;
    }
    // The sweep did put the cut inside a code block, so the closing above was exercised and not vacuous.
    expect(insideABlock).toBeGreaterThan(0);
  });
});

describe('readReport: an artifact over the size cap is refused before it is read (GH-2555 F2)', () => {
  const fs = (size: number, text = '{"version":1}') => {
    const reads: string[] = [];
    return { reads, fs: { statSync: () => ({ size }), readFileSync: (p: string) => (reads.push(p), text) } };
  };
  it('the cap is 4 MiB', () => {
    expect(REPORT_MAX_BYTES).toBe(4_194_304);
  });
  it('at the cap it is read and parsed', () => {
    const { reads, fs: f } = fs(4_194_304);
    expect(readReport('/d', f)).toEqual({ version: 1 });
    expect(reads).toEqual(['/d/balance-report.json']);
  });
  it('one byte over, it throws and reads nothing', () => {
    const { reads, fs: f } = fs(4_194_305);
    expect(() => readReport('/d', f)).toThrow(/4194305 bytes, over the 4194304-byte cap/);
    expect(reads).toEqual([]);
  });
});

describe('the artifact is checked before anything is rendered', () => {
  it('refuses a wrong version, pr, sha or run count, and accepts the real shape', () => {
    expect(reportProblem(report())).toBeNull();
    expect(reportProblem(null)).toBe('not an object');
    expect(reportProblem({ ...report(), version: 2 })).toMatch(/version/);
    expect(reportProblem({ ...report(), pr: 0 })).toMatch(/pull request/);
    expect(reportProblem({ ...report(), pr: '12' })).toMatch(/pull request/);
    expect(reportProblem({ ...report(), head_sha: 'main' })).toMatch(/sha/);
    expect(reportProblem({ ...report(), runs: [] })).toMatch(/runs expected/);
    expect(reportProblem({ ...report(), runs: report().runs.map((r, i) => (i === 3 ? { exit: 'x', output: '' } : r)) })).toMatch(/malformed/);
  });
});

describe('postRefusal: post only for the commit the run measured, while it is the PR\'s head', () => {
  const OTHER = 'b'.repeat(40);
  it('posts when the artifact, the run and the PR all name one commit', () => {
    expect(postRefusal(report(), SHA, SHA)).toBeNull();
  });
  it('refuses an artifact that names another commit than the run (the PR\'s code wrote it)', () => {
    expect(postRefusal(report({ head_sha: OTHER }), SHA, SHA)).toMatch(/the artifact names/);
  });
  it('refuses when the PR has moved on, or the artifact points at another PR (whose head is another commit)', () => {
    expect(postRefusal(report(), SHA, OTHER)).toMatch(/not .* \(a newer push, or not this PR's run\)/);
    expect(postRefusal(report(), SHA, undefined)).toMatch(/head is undefined/);
  });
  it('refuses a malformed artifact and a run with no sha', () => {
    expect(postRefusal({ ...report(), version: 9 }, SHA, SHA)).toMatch(/malformed/);
    expect(postRefusal(report(), '', '')).toMatch(/no head sha/);
  });
});

describe('upsertComment: one comment, edited in place on a re-run (fake API)', () => {
  const fake = (pages: { id: number; body: string; user: { login: string } }[][]) => {
    const calls: string[] = [];
    const api: CommentApi = {
      list: async (page) => {
        calls.push(`list ${page}`);
        return pages[page - 1] ?? [];
      },
      create: async () => {
        calls.push('create');
        return { id: 999 };
      },
      update: async (id) => {
        calls.push(`update ${id}`);
        return null;
      },
    };
    return { api, calls };
  };
  const bot = (id: number, body: string) => ({ id, body, user: { login: BOT_LOGIN } });
  it('edits the bot\'s marked comment, and never creates a second', async () => {
    const { api, calls } = fake([[bot(1, 'unrelated'), bot(2, `${MARKER}\nold report`), { id: 3, body: 'a review', user: { login: 'someone' } }]]);
    expect(await upsertComment(api, `${MARKER}\nnew`)).toEqual({ action: 'updated', id: 2 });
    expect(calls).toEqual(['list 1', 'update 2']);
  });
  it('finds it on a later page', async () => {
    const full = Array.from({ length: 100 }, (_, i) => bot(i + 1, 'chatter'));
    const { api, calls } = fake([full, [bot(150, `${MARKER}\nold`)]]);
    expect(await upsertComment(api, 'b')).toEqual({ action: 'updated', id: 150 });
    expect(calls).toEqual(['list 1', 'list 2', 'update 150']);
  });
  it('creates one when there is none; a marker quoted by a person is not the bot\'s comment', async () => {
    const { api, calls } = fake([[{ id: 7, body: `quoting ${MARKER}`, user: { login: 'someone' } }]]);
    expect(await upsertComment(api, 'b')).toEqual({ action: 'created', id: 999 });
    expect(calls).toEqual(['list 1', 'create']);
  });
});

describe('the workflows: fork-safe, pinned, timed, and reporting only', () => {
  const read = (f: string) => readFileSync(new URL(`../../../.github/workflows/${f}`, import.meta.url), 'utf8');
  const measure = read('balance-report.yml');
  const post = read('balance-report-post.yml');
  const uses = (t: string) => [...t.matchAll(/uses: (\S+)/g)].map((m) => m[1]);

  it('the measuring half runs on unit-data PRs only, read-only, with no secret', () => {
    expect(measure).toMatch(/on:\n {2}pull_request:\n {4}paths:\n {6}- 'data\/units\/\*\*'\n {6}- 'docs\/campaign\/special_units\/\*\*'\n/);
    expect(measure).not.toMatch(/pull_request_target/);
    expect(measure).toMatch(/^permissions:\n {2}contents: read\n\n/m);
    expect(measure.match(/permissions:/g)).toHaveLength(1);
    expect(measure).not.toMatch(/secrets\.|github\.token|GITHUB_TOKEN/);
    expect(measure).toContain('persist-credentials: false');
    expect(measure).toContain('node tools/ci/balance-report.mjs collect --out=balance-report --pr="$PR_NUMBER" --sha="$HEAD_SHA"');
  });

  it('the posting half runs from the default branch on the measuring half\'s runs, and executes nothing from the PR', () => {
    expect(post).toMatch(/on:\n {2}workflow_run:\n {4}workflows: \[balance-report\]\n {4}types: \[completed\]\n/);
    expect(post).toMatch(/^permissions:\n {2}contents: read\n {2}actions: read\n {2}pull-requests: write\n\n/m);
    expect(post.match(/permissions:/g)).toHaveLength(1);
    expect(post).toContain("if: github.event.workflow_run.event == 'pull_request' && github.event.workflow_run.conclusion == 'success'");
    // The checkout is the default branch's (no `ref:`), and nothing is installed or built from anywhere.
    expect(post).not.toMatch(/^\s+ref:/m);
    expect(post).not.toMatch(/\b(pnpm|npm|npx|pip)\b/);
    // The artifact lands outside the checkout and is only ever an argument to the default branch's script.
    expect(post).toContain('path: ${{ runner.temp }}/balance-report');
    expect(post).toContain('node tools/ci/balance-report.mjs post --dir="$REPORT_DIR"');
    expect(post).toContain('RUN_HEAD_SHA: ${{ github.event.workflow_run.head_sha }}');
  });

  it('two runs for one pull request post one after the other: the group is keyed per PR branch, not per run (GH-2555 F3)', () => {
    expect(post).toMatch(
      /^concurrency:\n {2}group: balance-report-post-\$\{\{ github\.event\.workflow_run\.head_repository\.full_name \}\}-\$\{\{ github\.event\.workflow_run\.head_branch \}\}\n {2}cancel-in-progress: false\n/m,
    );
    expect(post).not.toMatch(/group:.*workflow_run\.(id|run_number|run_attempt)/);
  });

  it('every action is pinned to a full commit sha, and each job has a timeout', () => {
    for (const u of [...uses(measure), ...uses(post)]) expect(u, u).toMatch(/^[\w-]+\/[\w-]+@[0-9a-f]{40}$/);
    expect(measure).toMatch(/timeout-minutes: 15/);
    expect(post).toMatch(/timeout-minutes: 5/);
  });
});
