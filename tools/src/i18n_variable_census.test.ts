// GH-2325: the variable census's fixtures. Every source here is a LITERAL, never
// read from the app tree, so the matcher is judged against inputs whose answer
// is written down beside them.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { censusSource } from './i18n_variable_census';

const found = (src: string) => censusSource('fixture.ts', src).findings.map((f) => [f.variable, f.literal, f.sinks.map((s) => s.sink)]);

describe('censusSource: reported', () => {
  it('a literal reaching textContent through a const', () => {
    expect(found(`const label = 'Deploy now';\nel.textContent = label;`)).toEqual([['label', 'Deploy now', ['.textContent']]]);
  });
  it('the line of the literal and the line of the sink', () => {
    const r = censusSource('f.ts', `const label = 'Deploy now';\n\nel.textContent = label;`);
    expect(r.findings[0]).toMatchObject({ file: 'f.ts', line: 1, sinks: [{ sink: '.textContent', line: 3 }] });
  });
  it("setAttribute('aria-label', v) and setAttribute('title', v)", () => {
    expect(found(`const a = 'Close the panel';\nb.setAttribute('aria-label', a);`)).toEqual([['a', 'Close the panel', ["setAttribute('aria-label')"]]]);
    expect(found(`let a = 'Close the panel';\nb.setAttribute('title', a);`)).toEqual([['a', 'Close the panel', ["setAttribute('title')"]]]);
  });
  it('every property sink', () => {
    for (const p of ['textContent', 'innerText', 'innerHTML', 'title', 'placeholder', 'ariaLabel']) {
      expect(found(`const v = 'Leave the mission';\nel.${p} = v;`)).toEqual([['v', 'Leave the mission', [`.${p}`]]]);
    }
  });
  it('through an alias, a template, a concatenation and ??', () => {
    expect(found(`const a = 'Deploy now';\nconst b = a;\nel.title = b;`)).toEqual([['a', 'Deploy now', ['.title']]]);
    expect(found('const a = `Deploy now`;\nel.innerHTML = `<b>${a}</b>`;')).toEqual([['a', 'Deploy now', ['.innerHTML']]]);
    expect(found(`const a = 'Deploy';\nel.textContent = a + ' now';`)).toEqual([['a', 'Deploy', ['.textContent']]]);
    expect(found(`const a = 'Deploy';\nel.textContent = x ?? a;`)).toEqual([['a', 'Deploy', ['.textContent']]]);
  });
  it('both branches of a literal conditional, and a later literal assignment', () => {
    expect(found(`const a = on ? 'Pause game' : 'Resume game';\nel.textContent = a;`).map((f) => f[1])).toEqual(['Pause game', 'Resume game']);
    expect(found(`let a = t('k');\nif (x) a = 'Waiting for host';\nel.textContent = a;`).map((f) => f[1])).toEqual(['Waiting for host']);
  });
  it('a parameter default, and an object-literal textContent', () => {
    expect(found(`function f(el, label = 'Untitled') { el.title = label; }`)).toEqual([['label', 'Untitled', ['.title']]]);
    expect(found(`const v = 'Deploy now';\nObject.assign(el, { textContent: v });`)).toEqual([['v', 'Deploy now', ['{ textContent }']]]);
    expect(found(`const textContent = 'Deploy now';\nObject.assign(el, { textContent });`)).toEqual([['textContent', 'Deploy now', ['{ textContent }']]]);
  });
  it('the literal operand of ??, || and + in an initializer, and ??= / ||=', () => {
    expect(found(`const label = opts.label ?? 'Untitled';\nel.textContent = label;`)).toEqual([['label', 'Untitled', ['.textContent']]]);
    expect(found(`const who = name || 'Unknown unit';\nel.title = who;`)).toEqual([['who', 'Unknown unit', ['.title']]]);
    expect(found(`const s = 'Deploy ' + n;\nel.textContent = s;`)).toEqual([['s', 'Deploy ', ['.textContent']]]);
    expect(found(`const s = 'Deploy ' + n + ' units';\nel.textContent = s;`).map((f) => f[1])).toEqual(['Deploy ', ' units']);
    expect(found(`let s = opts.s;\ns ??= 'Untitled';\nel.textContent = s;`)).toEqual([['s', 'Untitled', ['.textContent']]]);
    expect(found(`let s = opts.s;\ns ||= 'Unknown unit';\nel.textContent = s;`)).toEqual([['s', 'Unknown unit', ['.textContent']]]);
    // a non-literal side contributes nothing
    expect(found(`const s = a ?? b;\nel.textContent = s;`)).toEqual([]);
  });
  it('the compound sink +=', () => {
    expect(found(`const a = 'Deploy now';\nel.textContent += a;`)).toEqual([['a', 'Deploy now', ['.textContent']]]);
    expect(found('const a = `Deploy now`;\nel.innerHTML += `<b>${a}</b>`;')).toEqual([['a', 'Deploy now', ['.innerHTML']]]);
  });
});

describe('censusSource: not reported', () => {
  it('a variable that is only the CONDITION of a conditional', () => {
    expect(found(`const a = 'Ready now';\nel.textContent = a ? t('x') : t('y');`)).toEqual([]);
  });
  it('a method called on the variable ends the flow, uncounted', () => {
    const r = censusSource('f.ts', `const a = 'Ready now';\nel.textContent = a.trim();`);
    expect(r.findings).toEqual([]);
    expect(r.intoCall).toEqual([]);
  });
  it('the same string wrapped in t()', () => {
    const r = censusSource('f.ts', `const label = 'Deploy now';\nel.textContent = t(label);`);
    expect(r.findings).toEqual([]);
    expect(r.reachedT).toBe(1);
  });
  it('a string that never reaches a sink', () => {
    expect(found(`const label = 'Deploy now';\nconsole.log(label);\nconst o = { label };\nlist.push(label);`)).toEqual([]);
    expect(found(`const label = 'Deploy now';`)).toEqual([]);
  });
  it('a non-text attribute and a non-text property', () => {
    expect(found(`const a = 'Close the panel';\nb.setAttribute('data-x', a);\nb.className = a;`)).toEqual([]);
  });
  it('a sink fed by a DIFFERENT binding of the same name (scope, not spelling)', () => {
    expect(found(`const label = 'Deploy now';\nfunction f(el, label) { el.textContent = label; }`)).toEqual([]);
  });
  it('a helper call is out of scope, and is counted as such', () => {
    const r = censusSource('f.ts', `const label = 'Deploy now';\nel('p', 'cls', label);`);
    expect(r.findings).toEqual([]);
    expect(r.intoCall).toEqual([{ line: 1, variable: 'label', callee: 'el' }]);
  });
  it('E1 no-words and E2 i18n-ok are excluded and counted', () => {
    const r = censusSource('f.ts', `const a = '—';\nconst b = '1×';\nconst c = 'Deploy';\nel.textContent = a;\nel.title = b;\nel.textContent = c; // i18n-ok: dev`);
    expect(r.findings).toEqual([]);
    expect(r.excluded.map((e) => [e.rule, e.literal])).toEqual([
      ['no-words', '—'],
      ['no-words', '1×'],
      ['i18n-ok', 'Deploy'],
    ]);
  });
});

describe('the CLI', () => {
  it('exits 0 with findings, prints a count per file and a total', () => {
    const root = mkdtempSync(join(tmpdir(), 'gh2325-'));
    try {
      const src = join(root, 'packages/app/src/ui');
      mkdirSync(src, { recursive: true });
      writeFileSync(join(src, 'a.ts'), `const a = 'Deploy now';\nconst b = 'Close it';\nel.textContent = a;\nel.title = b;\n`);
      writeFileSync(join(src, 'b.ts'), `const a = 'Deploy now';\nel.textContent = a;\n`);
      writeFileSync(join(src, 'c.ts'), `const a = 'Deploy now';\nel.textContent = t(a);\n`);
      writeFileSync(join(src, 'a.test.ts'), `const a = 'Deploy now';\nel.textContent = a;\n`);
      const tools = fileURLToPath(new URL('..', import.meta.url));
      const run = spawnSync(join(tools, 'node_modules/.bin/tsx'), ['src/i18n_variable_census.ts', `--root=${root}`, '--list'], { cwd: tools, encoding: 'utf8' });
      expect(run.status).toBe(0);
      expect(run.stdout).toContain('   2  packages/app/src/ui/a.ts');
      expect(run.stdout).toContain('   1  packages/app/src/ui/b.ts');
      expect(run.stdout).not.toContain('c.ts');
      expect(run.stdout).not.toContain('a.test.ts');
      expect(run.stdout).toContain('total: 3 finding(s) in 2 file(s), of 3 file(s) walked');
      expect(run.stdout).toContain(`packages/app/src/ui/b.ts:1:a:"Deploy now" -> .textContent@2`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);
});
