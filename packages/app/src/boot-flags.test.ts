// GH-1381 review notes 1 and 2: the boot's side and extras, through the function `main.ts` calls (it cannot be booted
// by a unit test; `content-wiring.test.ts` pins that it calls this and nothing else).
import { describe, expect, it } from 'vitest';
import { bootFlags } from './boot-flags';

const q = (s: string): URLSearchParams => new URLSearchParams(s);
const on = (flags: Record<string, boolean>): string[] => Object.entries(flags).filter(([, v]) => v).map(([k]) => k);
const FREE = { missionId: null, inRoom: false } as const;

describe('bootFlags', () => {
  it('a Sarim Free play drops the field-works dock and the synthesised tunnel the URL asked for, and says so', () => {
    const lines: string[] = [];
    const got = bootFlags(q('works&tunnel&civ&side=sarim'), FREE, (l) => lines.push(l));
    expect(got.side).toBe('sarim');
    expect(on(got.flags)).toEqual(['civ']);
    expect(lines).toEqual([
      '[lions] sandbox flag &tunnel is ignored on the Sarim side: it adds KDF kit or Sarim opposition',
      '[lions] sandbox flag &works is ignored on the Sarim side: it adds KDF kit or Sarim opposition',
    ]);
  });

  it('a KDF Free play keeps them, silently: every link without a side is today\'s', () => {
    const lines: string[] = [];
    const got = bootFlags(q('works&tunnel&civ'), FREE, (l) => lines.push(l));
    expect(got.side).toBe('kdf');
    expect(on(got.flags)).toEqual(['tunnel', 'civ', 'works']);
    expect(lines).toEqual([]);
  });

  it('a mission plays the KDF whatever &side says, and prints that the side was ignored', () => {
    const lines: string[] = [];
    const got = bootFlags(q('side=sarim'), { missionId: 'tel_marum_1', inRoom: false }, (l) => lines.push(l));
    expect(got.side).toBe('kdf');
    expect(lines).toEqual(['[lions] &side=sarim is ignored: only Free play picks a side']);
  });

  it('a room plays the KDF, says the side was ignored, and drops every extra', () => {
    const lines: string[] = [];
    const got = bootFlags(q('side=sarim&civ'), { missionId: null, inRoom: true }, (l) => lines.push(l));
    expect(got.side).toBe('kdf');
    expect(on(got.flags)).toEqual([]);
    expect(lines).toEqual(['[lions] &side=sarim is ignored: only Free play picks a side', '[net] sandbox flag &civ is ignored in a room']);
  });

  it('the lead, 18 Nov 2026: a KDF Free play has field works without being asked, silently', () => {
    const lines: string[] = [];
    const got = bootFlags(q(''), FREE, (l) => lines.push(l));
    expect([got.side, on(got.flags)]).toEqual(['kdf', ['works']]);
    expect(lines).toEqual([]);
  });

  it('&works on a KDF Free play is an alias: the same boot with it and without it', () => {
    expect(bootFlags(q('works&civ'), FREE, () => undefined)).toEqual(bootFlags(q('civ'), FREE, () => undefined));
  });

  it('the lead, 18 Nov: &works=0 (=off, =false) turns field works off for that boot, silently; &works or nothing keeps them', () => {
    for (const v of ['0', 'off', 'false']) {
      const lines: string[] = [];
      expect(on(bootFlags(q(`works=${v}`), FREE, (l) => lines.push(l)).flags), v).toEqual([]);
      expect(lines, v).toEqual([]);
    }
    expect(on(bootFlags(q('works'), FREE, () => undefined).flags)).toEqual(['works']);
    expect(on(bootFlags(q(''), FREE, () => undefined).flags)).toEqual(['works']);
  });

  it('GH-1360 S4: &layout=table keeps the spawn tables\' offsets in a Free play (either side), and says nothing; absent or =assembly is the assembly', () => {
    for (const side of ['kdf', 'sarim']) {
      const lines: string[] = [];
      expect(bootFlags(q(`layout=table&side=${side}`), FREE, (l) => lines.push(l)).layout, side).toBe('table');
      expect(lines, side).toEqual([]);
    }
    expect(bootFlags(q(''), FREE, () => undefined).layout).toBe('assembly');
    expect(bootFlags(q('layout=assembly'), FREE, () => undefined).layout).toBe('assembly');
  });

  it('GH-1360 S4: a mission and a room ignore &layout=table, and say so; an unknown layout is the assembly, said', () => {
    for (const boot of [{ missionId: 'beit_sahwan_1_recon', inRoom: false }, { missionId: null, inRoom: true }] as const) {
      const lines: string[] = [];
      expect(bootFlags(q('layout=table'), boot, (l) => lines.push(l)).layout).toBe('assembly');
      expect(lines.join('\n')).toContain('&layout=table is ignored');
    }
    const lines: string[] = [];
    expect(bootFlags(q('layout=rows'), FREE, (l) => lines.push(l)).layout).toBe('assembly');
    expect(lines.join('\n')).toContain('&layout=rows is not a layout');
  });

  // GH-3031 slice 4. Mutations: the key read in a mission (the Breach button shows in a shipped mission); on without being asked.
  it('GH-3031: &breach offers the Breach order in a Free play (either side), silently, and never without being asked', () => {
    for (const side of ['kdf', 'sarim'] as const) {
      const lines: string[] = [];
      expect(bootFlags(q(`breach&side=${side}`), FREE, (l) => lines.push(l)).breach, side).toBe(true);
      expect(lines.join('\n')).not.toContain('breach');
    }
    expect(bootFlags(q(''), FREE, () => undefined).breach).toBe(false);
    expect(bootFlags(q('works&civ&roe'), FREE, () => undefined).breach).toBe(false);
  });

  it('GH-3031: a mission and a room ignore &breach, and say so', () => {
    for (const boot of [{ missionId: 'deir_amun_2_foothold', inRoom: false }, { missionId: null, inRoom: true }, { missionId: 'beit_sahwan_1_recon', inRoom: true }] as const) {
      const lines: string[] = [];
      expect(bootFlags(q('breach'), boot, (l) => lines.push(l)).breach).toBe(false);
      expect(lines).toContain('[lions] &breach is ignored: only Free play offers the Breach order');
    }
  });

  it('GH-2064: &cap=<256-1024> sets a Free play sim\'s capacity (either side), silently; absent is the default 256', () => {
    for (const side of ['kdf', 'sarim']) {
      const lines: string[] = [];
      expect(bootFlags(q(`cap=512&side=${side}`), FREE, (l) => lines.push(l)).capacity, side).toBe(512);
      expect(lines, side).toEqual([]);
    }
    expect(bootFlags(q(''), FREE, () => undefined).capacity).toBe(256);
    expect(bootFlags(q('cap=256'), FREE, () => undefined).capacity).toBe(256);
    expect(bootFlags(q('cap=1024'), FREE, () => undefined).capacity).toBe(1024);
  });

  it('GH-2064: a mission and a room (a versus room included) ignore &cap and build the default 256 sim, and say so', () => {
    for (const boot of [{ missionId: 'beit_sahwan_1_recon', inRoom: false }, { missionId: 'umm_zeitoun_4_clearance', inRoom: false }, { missionId: null, inRoom: true }] as const) {
      const lines: string[] = [];
      expect(bootFlags(q('cap=1024'), boot, (l) => lines.push(l)).capacity, JSON.stringify(boot)).toBe(256);
      expect(lines, JSON.stringify(boot)).toEqual(['[lions] &cap=1024 is ignored: only Free play sets the sim capacity']);
    }
  });

  it('GH-2064: a capacity outside 256-1024, or not an integer, is the default 256, said', () => {
    for (const raw of ['255', '1025', '0', '-300', '300.5', '3e2', 'big', '']) {
      const lines: string[] = [];
      expect(bootFlags(q(`cap=${raw}`), FREE, (l) => lines.push(l)).capacity, raw).toBe(256);
      expect(lines, raw).toEqual([`[lions] &cap=${raw} is not a capacity (an integer 256-1024); using 256`]);
    }
  });

  it('&works=0 on the Sarim side is nothing to drop: no works and no warning', () => {
    const lines: string[] = [];
    expect(on(bootFlags(q('works=0&side=sarim'), FREE, (l) => lines.push(l)).flags)).toEqual([]);
    expect(lines).toEqual([]);
  });

  it('a Sarim Free play that did not ask for field works gets none, and nothing is said', () => {
    const lines: string[] = [];
    const got = bootFlags(q('side=sarim'), FREE, (l) => lines.push(l));
    expect([got.side, on(got.flags)]).toEqual(['sarim', []]);
    expect(lines).toEqual([]);
  });

  it('a mission takes no field works default, with or without &works', () => {
    const mission = { missionId: 'tel_marum_1', inRoom: false } as const;
    expect(on(bootFlags(q(''), mission, () => undefined).flags)).toEqual([]);
    expect(on(bootFlags(q('works'), mission, () => undefined).flags)).toEqual(['works']);
  });

  it('a room takes no field works default, and says nothing about one it was not asked for', () => {
    const lines: string[] = [];
    const got = bootFlags(q(''), { missionId: null, inRoom: true }, (l) => lines.push(l));
    expect(on(got.flags)).toEqual([]);
    expect(lines).toEqual([]);
  });

  it('an unknown side warns and plays the KDF, keeping its extras', () => {
    const lines: string[] = [];
    const got = bootFlags(q('side=rif&works'), FREE, (l) => lines.push(l));
    expect([got.side, on(got.flags)]).toEqual(['kdf', ['works']]);
    expect(lines).toEqual(['[lions] &side=rif is not a side (kdf | sarim); playing the KDF']);
  });
});
