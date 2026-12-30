import { describe, it, expect } from 'vitest';
import { TESTER_PATTERN, TELEMETRY_ORDER_VERBS } from '@lions/data/telemetry';
import { STATS_HTML } from './stats-page';
import { testerLink } from './tester-link';

describe('STATS_HTML: Share with a tester (issue #230)', () => {
  it('renders the name input, Create link button and a read-only output', () => {
    expect(STATS_HTML).toContain('id="share-name"');
    expect(STATS_HTML).toContain('id="share-make"');
    expect(STATS_HTML).toMatch(/<input[^>]*id="share-out"[^>]*readonly/);
  });

  it('renders the helper copy about the link labelling the browser it is opened on', () => {
    expect(STATS_HTML).toContain('sticks to the browser');
    expect(STATS_HTML).toContain('Send each tester their own link.');
  });

  it('each Testers row gets a Share button distinguishable from the timeline button via data-share', () => {
    expect(STATS_HTML).toContain('data-share');
    // the timeline click delegation must be able to tell the two apart
    expect(STATS_HTML).toMatch(/if\(b\.dataset\.share!==undefined\)shareFor\(b\.dataset\.t\);else showTimeline\(b\.dataset\.t\)/);
  });

  it('the origin is read from location.origin, never hardcoded', () => {
    expect(STATS_HTML).toContain('location.origin');
  });

  it('drift guard: the page script is generated from testerLink.toString(), not a hand-copied twin', () => {
    // If this ever fails, someone hand-edited the inline copy instead of
    // regenerating it from tester-link.ts -- the two must never be free to
    // drift apart, per issue #230.
    expect(STATS_HTML).toContain(testerLink.toString());
  });

  it('drift guard: the pattern testerLink enforces is still exactly @lions/data/telemetry TESTER_PATTERN', () => {
    expect(STATS_HTML).toContain(TESTER_PATTERN.source);
  });

  it('the injected copy still validates like the real TESTER_PATTERN (extracted from the page and evaluated)', () => {
    const match = STATS_HTML.match(/const testerLink=(function testerLink\([\s\S]*?\n\});/);
    expect(match).not.toBeNull();
    const rebuilt = new Function(`return (${match![1]});`)() as typeof testerLink;
    expect(rebuilt('https://g.dev/', 'dani')).toEqual({ ok: true, url: 'https://g.dev/?tester=dani' });
    expect(rebuilt('https://g.dev', 'bad name').ok).toBe(false);
  });
});

describe('STATS_HTML: accounts and loadouts (GH-254)', () => {
  it('has the three tables under their headings, after Missions and before Testers', () => {
    const at = (s: string) => STATS_HTML.indexOf(s);
    for (const id of ['id="accounts"', 'id="loadout-units"', 'id="loadout-orders"']) expect(STATS_HTML).toContain(id);
    expect(at('<h2>Missions</h2>')).toBeLessThan(at('<h2>Brigade accounts</h2>'));
    expect(at('<h2>Brigade accounts</h2>')).toBeLessThan(at('<h2>Loadouts</h2>'));
    expect(at('<h2>Loadouts</h2>')).toBeLessThan(at('<h2>Testers</h2>'));
  });

  it('loads both new endpoints with the same filter as the rest of the page', () => {
    expect(STATS_HTML).toContain("getOr('accounts',[])");
    expect(STATS_HTML).toContain("getOr('loadouts',{missions:[]})");
  });

  it('drift guard: the verb columns are generated from TELEMETRY_ORDER_VERBS, not a hand-copied list', () => {
    expect(STATS_HTML).toContain(`const VERBS=${JSON.stringify(TELEMETRY_ORDER_VERBS)};`);
  });

  it('every value the page prints in a table cell goes through esc() or fmt(), everywhere on the page (not just the new tables)', () => {
    const gh254 = STATS_HTML.slice(STATS_HTML.indexOf('/*gh254*/'), STATS_HTML.indexOf('/*/gh254*/'));
    expect(gh254.length).toBeGreaterThan(0);
    // Any string literal that opens (or re-opens, fused onto a preceding
    // </td> or <tr>) a <td tag -- with or without attributes -- must be
    // immediately followed by esc(...) or fmt(...), never a raw read.
    // Catches '<td>'+x, '<td class="n">'+x, '</td><td>'+x, '<tr><td>'+x,
    // wherever on the page it appears, not only inside the gh254 markers.
    const rawTdValue = /'[^']*<td(?:\s[^>']*)?>'\+(?!esc\(|fmt\()/;
    expect(STATS_HTML).not.toMatch(rawTdValue);
  });

  it('load() guards the accounts and loadouts fetches with getOr, not a bare get(), so a missing migration or bad row cannot blank the existing tables', () => {
    expect(STATS_HTML).toMatch(/getOr\('accounts',\[\]\)/);
    expect(STATS_HTML).toMatch(/getOr\('loadouts',\{missions:\[\]\}\)/);
  });

  it('getOr resolves to the given fallback when the underlying fetch fails, and to the real value when it succeeds', async () => {
    const getOrSrc = STATS_HTML.match(/const getOr=(\([\s\S]*?\));/);
    expect(getOrSrc).not.toBeNull();
    const makeGetOr = (mockGet: (path: string) => Promise<unknown>) =>
      new Function('get', `return (${getOrSrc![1]});`)(mockGet) as (path: string, fallback: unknown) => Promise<unknown>;

    const failing = makeGetOr(() => Promise.reject(new Error('boom')));
    await expect(failing('accounts', [])).resolves.toEqual([]);

    const throwingSync = makeGetOr(() => {
      throw new Error('synchronous failure, e.g. building the query string');
    });
    await expect(throwingSync('loadouts', [])).resolves.toEqual([]);

    const succeeding = makeGetOr(() => Promise.resolve([{ player: 'x' }]));
    await expect(succeeding('accounts', [])).resolves.toEqual([{ player: 'x' }]);
  });

  it('regression: the real accountRow rendering shows a readable Upgrades cell for a tier, never a stray comma', () => {
    // Extracts esc/fmt/accountRow verbatim from the page script (the
    // testerLink precedent above) and runs them with sample data, so this
    // exercises the actual runtime code rather than a re-implementation.
    const escSrc = STATS_HTML.match(/const esc=(\([\s\S]*?\));/);
    const fmtSrc = STATS_HTML.match(/const fmt=(\([\s\S]*?\));/);
    const rowSrc = STATS_HTML.match(/function accountRow\(a\)\{[\s\S]*?\n\}/);
    expect(escSrc).not.toBeNull();
    expect(fmtSrc).not.toBeNull();
    expect(rowSrc).not.toBeNull();
    const accountRow = new Function(`
      const esc=${escSrc![1]};
      const fmt=${fmtSrc![1]};
      ${rowSrc![0]}
      return accountRow;
    `)() as (a: {
      player: string;
      tester: string | null;
      credits: number;
      earned: number;
      unlocks: string;
      unlocked: number;
      tiers: string;
      upgrades: number;
      lastSeen: number;
    }) => string;
    const row = accountRow({
      player: 'a1b2c3d4',
      tester: 'dani',
      credits: 100,
      earned: 200,
      unlocks: '["inf_squad"]',
      unlocked: 1,
      tiers: '["inf_squad.armour.1"]',
      upgrades: 1,
      lastSeen: 1700000000000,
    });
    expect(row).toContain('<td class="n" title="inf_squad">1</td><td>inf_squad armour 1</td>');
    expect(row).not.toContain('<td>,</td>');
    // GH-3004: a list comes as the start of its stored text. The names whole in it are shown, with how many more there are; the
    // name the cut went through is not, and neither is anything that is no name.
    const long = accountRow({ player: 'a1b2c3d4', tester: null, credits: 1, earned: 1, unlocks: '["inf_squad","mbt_lavi","ifv_na', unlocked: 64, tiers: '["inf_squad.armour.1","a b",7,"<b>","mbt_lavi.gun.2', upgrades: 256, lastSeen: 1700000000000 });
    expect(long).toContain('<td class="n" title="inf_squad, mbt_lavi and 62 more">64</td><td>inf_squad armour 1 and 255 more</td>');
    const none = accountRow({ player: 'a1b2c3d4', tester: null, credits: 1, earned: 1, unlocks: '', unlocked: 0, tiers: '', upgrades: 0, lastSeen: 1700000000000 });
    expect(none).toContain('<td class="n" title="">0</td><td></td>');
    // A list with no name whole in it says how many it holds; one that is no text at all (bytes, as a list of numbers) draws as none.
    const odd = accountRow({ player: 'a1b2c3d4', tester: null, credits: 1, earned: 1, unlocks: '[[1],[2]]', unlocked: 2, tiers: [91, 34, 97, 34, 93] as unknown as string, upgrades: 1, lastSeen: 1700000000000 });
    expect(odd).toContain('<td class="n" title="2 not shown">2</td><td>1 not shown</td>');
    // A name the game does not have is stored as `~other` in its place: the names are shown, then how many others, then how many more
    // the text sent does not hold.
    const other = accountRow({ player: 'a1b2c3d4', tester: null, credits: 1, earned: 1, unlocks: '["~other","inf_squad","~other","mbt_lavi","~oth', unlocked: 7, tiers: '["~other"]', upgrades: 1, lastSeen: 1700000000000 });
    expect(other).toContain('<td class="n" title="inf_squad, mbt_lavi, 2 other and 3 more">7</td><td>1 other</td>');
    const others = accountRow({ player: 'a1b2c3d4', tester: null, credits: 1, earned: 1, unlocks: '["~other","~other"', unlocked: 64, tiers: '["a.b.1","~other"]', upgrades: 2, lastSeen: 1700000000000 });
    expect(others).toContain('<td class="n" title="2 other and 62 more">64</td><td>a b 1, 1 other</td>');
  });
});

describe('STATS_HTML: the loadouts note (GH-3004)', () => {
  it('says what the other figure counts', () => {
    expect(STATS_HTML).toContain('<h2>Loadouts</h2><p class="muted">A name the page does not know is counted as other: its figures are of different names, not of units, and all the names the game does not have are one name a report.</p>');
  });
});

describe('STATS_HTML: blank a name (GH-1075 A3)', () => {
  it('has both fields and posts to their routes', () => {
    expect(STATS_HTML).toContain('id="blank-id"');
    expect(STATS_HTML).toContain('id="blank-bot"');
    expect(STATS_HTML).toContain("blank('members/blank'");
    expect(STATS_HTML).toContain("blank('bots/blank'");
    expect(STATS_HTML).toContain("Blank a player's name");
    expect(STATS_HTML).toContain('Blank a bot model name');
  });
});
