// The factory's playbooks (design 8.5, ruling Q16): one file per station, at most 20 entries each, every entry in one
// format, nothing private in any of them. The fixtures at the top are literals; the last block reads the real files.
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const DIR = new URL('../../../docs/agent-notes/factory/', import.meta.url);
const STATIONS = ['s1-intake', 's2-design', 's4-build', 's5-verify', 's6-review', 's7-train', 's8-bless', 's9-release'];
const MAX_ENTRIES = 20;
/** `- <YYYY-MM-DD> · <GH-NNN or PR NNNN> · <lesson>`, the separator being the middle dot. */
const ENTRY = /^- \d{4}-\d{2}-\d{2} · (GH-\d+|PR \d+) · \S.*$/;
/** What a public file must never hold: a claude.ai link, an artifact path, a session id, a usage percentage, a token count. */
const BANNED: [string, RegExp][] = [
  ['a claude.ai link', /claude\.ai/i],
  ['an artifact path', /\/artifact\//i],
  ['a session id', /session_[0-9A-Za-z]/i],
  ['a usage percentage', /\d+(\.\d+)?\s*(%|percent\b|per\s+cent\b)\s*(of\s+(the\s+)?(week|usage|quota)|used|usage)/i],
  ['a token count', /\b\d[\d,.]*\s*[kKmM]?\s*tokens?\b/i],
];

/** The lines under `## Entries` that start a list item, as `{line, ok}`. */
function entriesOf(text: string): string[] {
  const at = text.indexOf('\n## Entries');
  if (at < 0) return [];
  return text
    .slice(at)
    .split('\n')
    .filter((l) => l.startsWith('-'));
}
function problemsOf(text: string): string[] {
  const problems: string[] = [];
  if (!/\n## Entries\n/.test(text)) problems.push('no "## Entries" section');
  const entries = entriesOf(text);
  if (entries.length > MAX_ENTRIES) problems.push(`${entries.length} entries; the most is ${MAX_ENTRIES}`);
  for (const e of entries) if (!ENTRY.test(e)) problems.push(`malformed entry: ${e}`);
  for (const [what, re] of BANNED) if (re.test(text)) problems.push(`contains ${what}`);
  return problems;
}

const GOOD = '# S\n\nPurpose.\n\n## Entries\n\n- 2026-11-25 · PR 1755 · a lesson\n- 2026-11-24 · GH-1680 · another\n';

describe('the playbook checks', () => {
  it('accept a well-formed file', () => {
    expect(problemsOf(GOOD)).toEqual([]);
  });

  it('refuse 21 entries and accept 20', () => {
    const line = '- 2026-11-25 · PR 1755 · a lesson\n';
    expect(problemsOf(`## x\n\n## Entries\n\n${line.repeat(20)}`.replace('## x\n\n', '\n'))).toEqual([]);
    expect(problemsOf(`\n## Entries\n\n${line.repeat(21)}`)).toEqual(['21 entries; the most is 20']);
  });

  it('refuse a malformed entry', () => {
    for (const bad of [
      '- 25-11-2026 · PR 1755 · wrong date',
      '- 2026-11-25 · #1755 · hash ref',
      '- 2026-11-25 · PR 1755 · ',
      '- 2026-11-25 - PR 1755 - plain hyphens',
      '- 2026-11-25 · 1755 · no kind',
    ]) {
      expect(problemsOf(`\n## Entries\n\n${bad}\n`), bad).toEqual([`malformed entry: ${bad}`]);
    }
  });

  it('refuse each private string', () => {
    for (const [text, what] of [
      ['see https://claude.ai/code/x', 'a claude.ai link'],
      ['the page at /artifact/abc', 'an artifact path'],
      ['from session_01Abc', 'a session id'],
      ['we were at 83% of the week', 'a usage percentage'],
      ['83 percent used by Tuesday', 'a usage percentage'],
      ['about 80 per cent of the week', 'a usage percentage'],
      ['it cost 12,000 tokens', 'a token count'],
    ] as const) {
      expect(problemsOf(`\n## Entries\n\n- 2026-11-25 · PR 1755 · ${text}\n`), text).toEqual([`contains ${what}`]);
    }
  });
});

describe('the real playbooks', () => {
  it('has a file for every station, each with a purpose and entries', () => {
    for (const station of STATIONS) {
      const file = new URL(`${station}.md`, DIR);
      expect(existsSync(file), station).toBe(true);
      const text = readFileSync(file, 'utf8');
      expect(text.split('\n')[2], station).toMatch(/^Station purpose: \S/);
      expect(entriesOf(text).length, station).toBeGreaterThan(0);
    }
  });

  it('keeps every file within the cap, in format and free of private strings', () => {
    for (const station of STATIONS) {
      expect(problemsOf(readFileSync(new URL(`${station}.md`, DIR), 'utf8')), station).toEqual([]);
    }
  });

  it('has a README that names the template, the format and every station file', () => {
    const readme = readFileSync(new URL('README.md', DIR), 'utf8');
    expect(readme).toContain('## Post-mortem template');
    for (const field of ['What the check missed:', 'Why:', 'Smallest fix:']) expect(readme).toContain(field);
    expect(readme).toContain('- <YYYY-MM-DD> · <escape ref: GH-NNN or PR NNNN> · <lesson>');
    expect(readme).toMatch(/at most 20/);
    for (const station of STATIONS) expect(readme).toContain(`${station}.md`);
    for (const [what, re] of BANNED) expect(re.test(readme), what).toBe(false);
  });
});
