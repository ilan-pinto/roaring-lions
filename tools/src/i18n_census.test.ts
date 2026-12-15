// GH-2283: the en.json census is report-only, so these tests pin what it CLASSIFIES, never how many orphans the
// catalogue has today. Red first: a planted unused key is listed as an orphan, and a planted literal reference
// removes it (both on a fixture and on the real tree).
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { census, namedIn, readTree, type CensusInput } from './i18n_census';

const ROOT = path.resolve(__dirname, '../..');

function input(over: Partial<CensusInput>): CensusInput {
  return { keys: [], app: [], appTests: [], outside: new Set(), ...over };
}

describe('GH-2283: the en.json census', () => {
  it('lists a planted unused key as an orphan, and a planted literal reference removes it', () => {
    const keys = ['menu.title', 'menu.planted'];
    const app = [{ file: 'a.ts', text: "t('menu.title');" }];
    expect(census(input({ keys, app })).byClass.orphan).toEqual(['menu.planted']);
    const named = [...app, { file: 'b.ts', text: "export const K = 'menu.planted';" }];
    const after = census(input({ keys, app: named }));
    expect(after.byClass.orphan).toEqual([]);
    expect(after.byClass.literal).toEqual(['menu.title', 'menu.planted']);
  });

  it('matches template keys by prefix and lists them apart as dynamic, never as orphans', () => {
    const keys = ['versus.win.annihilation.hint', 'versus.win.points.hint', 'role.aa', 'stores.adds.h.armour', 'unused.x'];
    const app = [
      {
        file: 'a.ts',
        text: [
          't(`versus.win.${m}.hint`);',
          "const P = 'role.';",
          "t('stores.adds.h.' + key);",
        ].join('\n'),
      },
    ];
    const c = census(input({ keys, app }));
    expect(c.byClass.dynamic).toEqual(['versus.win.annihilation.hint', 'versus.win.points.hint', 'role.aa', 'stores.adds.h.armour']);
    expect(c.byClass.orphan).toEqual(['unused.x']);
    expect(c.via.get('role.aa')?.shape).toBe('role.{}');
    expect(c.via.get('stores.adds.h.armour')?.shape).toBe('stores.adds.h.{}');
  });

  it('a hole that must span segments is "broad", listed apart from both dynamic and orphan', () => {
    const c = census(input({ keys: ['net.advisor.scope.a.b.hint'], app: [{ file: 'a.ts', text: 't(`net.advisor.scope.${s}.hint`);' }] }));
    expect(c.byClass.broad).toEqual(['net.advisor.scope.a.b.hint']);
    expect(c.byClass.dynamic).toEqual([]);
    expect(c.byClass.orphan).toEqual([]);
  });

  it('a template with too little fixed text is not a key template, so it cannot swallow the catalogue', () => {
    const shapes = (text: string) => namedIn({ file: 'a.ts', text }).templates.map((t) => t.shape);
    expect(shapes('f(`${x},${y}`); f(`${a}.${b}`); f(`tick ${n}`); f(a + b);')).toEqual([]);
    expect(shapes('f(`${kind}.label`);')).toEqual(['{}.label']);
    const c = census(input({ keys: ['hud.a', 'hud.b'], app: [{ file: 'a.ts', text: 'f(`${a}.${b}`);' }] }));
    expect(c.byClass.orphan).toEqual(['hud.a', 'hud.b']);
  });

  it('a key named only outside the app is "outside"; one named only by an app test is an orphan, marked', () => {
    const c = census(
      input({
        keys: ['formation.wedge.label', 'menu.end.title'],
        outside: new Set(['formation.wedge.label']),
        appTests: [{ file: 'x.test.ts', text: "t('menu.end.title');" }],
      }),
    );
    expect(c.byClass.outside).toEqual(['formation.wedge.label']);
    expect(c.byClass.orphan).toEqual(['menu.end.title']);
    expect([...c.testOnly]).toEqual(['menu.end.title']);
  });

  it('a comment is not a use', () => {
    const c = census(input({ keys: ['menu.title'], app: [{ file: 'a.ts', text: "// t('menu.title')\n/* 'menu.title' */" }] }));
    expect(c.byClass.orphan).toEqual(['menu.title']);
  });

  it('on the real tree: reads the whole catalogue, and a planted key and its planted reference behave the same', () => {
    const tree = readTree(ROOT);
    // Not vacuous: the catalogue and the app were read (2,308 keys and 412 app sources when this landed).
    expect(tree.keys.length).toBeGreaterThan(2000);
    expect(tree.app.length).toBeGreaterThan(300);
    expect(tree.outside.size).toBeGreaterThan(1000);
    const planted = 'gh2283.planted.unused';
    const red = census({ ...tree, keys: [...tree.keys, planted] });
    expect(red.byClass.orphan).toContain(planted);
    const green = census({ ...tree, keys: [...tree.keys, planted], app: [...tree.app, { file: 'p.ts', text: `t('${planted}');` }] });
    expect(green.byClass.orphan).not.toContain(planted);
    expect(green.byClass.literal).toContain(planted);
    // Every key lands in exactly one class.
    const all = Object.values(green.byClass).flat();
    expect(all.length).toBe(green.total);
    expect(new Set(all).size).toBe(green.total);
  });
});
