// The README is the project's front page, and it stated a stale mission count for weeks. This pins the numbers and tables it states to the data and
// the code they describe, so a change to either fails here until the README is updated with it. It checks what can be checked mechanically
// (counts, the unit unlock column, the versus map table, the pause and forfeit rules, the scripts, the links and images); the prose claims
// each carry their evidence in the pull request that last rewrote the file.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FACTION_MATCHUP_MAPS, MAP_CAP_MINUTES, MATCH_CAP_MINUTES_DEFAULT, PAUSES_PER_SEAT, PAUSE_MS, FORFEIT_MS, VERSUS_FAIR_MAPS, winModesOffered, type WinMode } from '@lions/net';
import { maps as shippedMaps } from '@lions/data/content';

const maps: Readonly<Record<string, { name: string; rows: readonly string[] }>> = shippedMaps;

const ROOT = join(__dirname, '..', '..');
const README = readFileSync(join(ROOT, 'README.md'), 'utf8');
const json = <T>(p: string): T => JSON.parse(readFileSync(join(ROOT, p), 'utf8')) as T;

/** The README's pipe tables: every row's trimmed cells, by the heading line above it. */
function tableRows(after: string): string[][] {
  const start = README.indexOf(after);
  expect(start, `README has no "${after}"`).toBeGreaterThanOrEqual(0);
  const rows: string[][] = [];
  let seen = false;
  for (const line of README.slice(start).split('\n').slice(1)) {
    if (line.startsWith('|')) {
      seen = true;
      if (/^\|[-| ]+\|$/.test(line)) continue;
      rows.push(line.split('|').slice(1, -1).map((c) => c.trim()));
    } else if (seen) break;
  }
  return rows.slice(1); // drop the header row
}

const WORD: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, seventeen: 17, eighteen: 18, nineteen: 19, 'twenty-one': 21, 'twenty-two': 22, 'twenty-four': 24, 'twenty-five': 25 };

interface Region { towns: { id: string; name: string; missions: string[] }[] }
const world = json<{ regions: Region[] }>('data/campaign/world.json');
const missionFiles = readdirSync(join(ROOT, 'data/missions')).filter((f) => f.endsWith('.json'));

describe('README: campaign numbers', () => {
  it('"three fronts, 48 missions" is the count on the campaign map', () => {
    const onMap = world.regions.flatMap((r) => r.towns.flatMap((t) => t.missions));
    expect(world.regions).toHaveLength(3);
    expect(README).toContain(`three fronts, ${onMap.length} missions`);
  });
  it('the tutorial is the one mission file outside the map ("the forty-ninth")', () => {
    const onMap = new Set(world.regions.flatMap((r) => r.towns.flatMap((t) => t.missions)));
    const off = missionFiles.map((f) => f.replace(/\.json$/, '')).filter((id) => !onMap.has(id));
    expect(off).toEqual(['beit_sahwan_0_tutorial']);
    expect(missionFiles).toHaveLength(49); // Was 40 before Khan Rafid IV, Jurf Nadi I to IV and the four Mina Sahil missions
    expect(README).toContain('is the forty-ninth mission file');
  });
  // The count of mission files read from data/missions, which is what ships (a staged mission is a draft under docs/campaign, not in this directory):
  // the README's words are DERIVED from it, so adding a mission without touching the README goes red here, not after a promotion.
  const ORDINAL: Record<number, string> = { 40: 'fortieth', 41: 'forty-first', 42: 'forty-second', 43: 'forty-third', 44: 'forty-fourth', 45: 'forty-fifth', 46: 'forty-sixth', 47: 'forty-seventh', 48: 'forty-eighth', 49: 'forty-ninth', 50: 'fiftieth', 51: 'fifty-first', 52: 'fifty-second', 53: 'fifty-third', 54: 'fifty-fourth', 55: 'fifty-fifth', 56: 'fifty-sixth', 57: 'fifty-seventh', 58: 'fifty-eighth', 59: 'fifty-ninth', 60: 'sixtieth' };
  it('the README\'s ordinal and its "N with the tutorial" are the mission files on disk, not a number typed beside a number (GH-2080)', () => {
    const n = missionFiles.length;
    expect(ORDINAL[n], `add the ordinal for ${n} mission files to ORDINAL, and move the README (the Campaign row and "The tutorial ... is the ... mission file") with it`).toBeDefined();
    expect(README).toContain(`is the ${ORDINAL[n]} mission file`);
    expect(README).toContain(`${n - 1} missions (${n} with the tutorial)`);
  });
  it('every town count in the front table is the town\'s mission count', () => {
    for (const r of world.regions) for (const t of r.towns) expect(README, t.name).toContain(`${t.name} (${t.missions.length})`);
  });
  it('"Twenty-five missions" with income zones is the number of mission files that declare them', () => {
    const n = missionFiles.filter((f) => json<{ resources?: { income_zones?: unknown[] } }>(`data/missions/${f}`).resources?.income_zones !== undefined).length;
    const m = /\*\*Held ground pays\.\*\* ([\w-]+) missions/.exec(README);
    expect(m, 'the Held ground line').not.toBeNull();
    expect(WORD[(m?.[1] ?? '').toLowerCase()]).toBe(n);
  });
  it('"56 listed maps" (GH-2003: The Long Crest; was 55; was 48 before Khan Rafid IV listed its one, Jurf Nadi its two and Mina Sahil its four, 43 before Bir Tarsha listed its five) is the maps on disk minus the picker\'s unlisted ids', () => {
    const src = readFileSync(join(ROOT, 'packages/app/src/ui/menu.ts'), 'utf8');
    const ids = /UNLISTED_MAP_IDS[^=]*=\s*new Set\(\[([^\]]*)\]\)/.exec(src)?.[1].match(/'([a-z0-9_]+)'/g) ?? [];
    expect(ids.length).toBeGreaterThan(0);
    const listed = readdirSync(join(ROOT, 'data/maps')).filter((f) => f.endsWith('.json')).length - ids.length;
    expect(README).toContain(`any of the ${listed} listed maps`);
  });
});

describe('README: credits, coins and the unit table', () => {
  it('the credit payout weights are the code\'s', () => {
    const src = readFileSync(join(ROOT, 'packages/sim/src/credits.ts'), 'utf8');
    const w = Object.fromEntries([...src.matchAll(/^\s+(win|carryingSecondary|unitHome|conductPoint): (\d+),/gm)].map((m) => [m[1], Number(m[2])]));
    expect(README).toContain(`${w.win} for the win, ${w.carryingSecondary} per carrying secondary objective, ${w.unitHome} per starting-force unit brought home, and ${w.conductPoint} per Conduct point`);
  });
  it('the Roar coin earn table and the coin rate are the code\'s', () => {
    const earn = readFileSync(join(ROOT, 'packages/app/src/roar-earn.ts'), 'utf8');
    const get = (label: RegExp): number => Number(label.exec(earn)?.[1]);
    expect(README).toContain(`${get(/welcome issue\s+(\d+)/)} on the first victory, ${get(/first win of a mission\s+(\d+)/)} for the first win of each mission, ${get(/a new star\s+(\d+)/)} per new star, ${get(/campaign complete\s+(\d+)/)} for finishing the campaign`);
    const stores = readFileSync(join(ROOT, 'packages/economy/src/stores.ts'), 'utf8');
    expect(README).toContain(`1 coin = ${/CREDITS_PER_COIN = (\d+)/.exec(stores)?.[1]} credits`);
  });
  it('nothing is sold for money, which the README says outright (the premium ruling of 4 Dec 2026)', () => {
    expect(README).toContain('the game is bought once and nothing in it is sold for money, so there are no coin packs');
    expect(README).not.toMatch(/switched off/);
  });
  it('says coins buy units (the lead\'s rule of 18 Nov 2026), that a match against a person fields the standard kit for both (GH-2045 removed the Bring-your-brigade room), and no longer promises cosmetics only', () => {
    expect(README).toContain('**coins buy new units**');
    expect(README).not.toMatch(/cosmetics only/i);
    expect(README).not.toMatch(/pay-to-win/i);
    // GH-2045: the "Bring your brigade" room kind and its claim are gone, so the README names neither, and says the match is the standard kit.
    expect(README).not.toMatch(/bring your brigade/i);
    expect(README).not.toContain('in a match against another player too');
    expect(README).toContain('A match against another player fields the standard kit for both sides');
    expect(README).not.toMatch(/fields only what you earn/i);
    const en = JSON.parse(readFileSync(join(ROOT, 'packages/app/src/i18n/en.json'), 'utf8')) as Record<string, string>;
    expect(en['versus.host.kit'], 'the host screen no longer has the room option').toBeUndefined();
    const lede = JSON.parse(readFileSync(join(ROOT, 'packages/app/src/i18n/en.json'), 'utf8'))['stores.lede'] as string;
    expect(lede, 'the Stores screen still says coins buy what credits buy').toContain('Coins buy what credits buy');
  });
  const units = new Map<string, { id: string; unlock?: { roe_rating_min?: number; stars_min?: number; price?: number } }>();
  for (const f of readdirSync(join(ROOT, 'data/units/kdf'))) {
    const d = json<{ id: string; name: string; unlock?: { roe_rating_min?: number; stars_min?: number; price?: number } }>(`data/units/kdf/${f}`);
    units.set(d.name, d);
  }
  const rows = tableRows('### KDF (the player\'s brigade)');
  it('every KDF unit but the wounded man is in the table, and every name in it is a unit', () => {
    const named = rows.flatMap((r) => r[0].split(', '));
    for (const n of named) expect(units.has(n), n).toBe(true);
    const missing = [...units.keys()].filter((n) => !named.includes(n) && n !== 'Wounded Soldier');
    expect(missing).toEqual([]);
  });
  it('each "Opens" cell is the unit\'s unlock in the data (start, Conduct N, N stars, credits)', () => {
    for (const r of rows) {
      const names = r[0].split(', ');
      const opens = r[r.length - 1].split(', ');
      names.forEach((n, i) => {
        const cell = opens.length === names.length ? opens[i] : opens[0];
        const u = units.get(n)?.unlock;
        const expected = u === undefined ? 'start' : u.roe_rating_min !== undefined ? `Conduct ${u.roe_rating_min}` : u.stars_min !== undefined ? `${u.stars_min} stars` : 'credits';
        expect(cell, n).toBe(expected);
      });
    }
  });
});

describe('README: versus', () => {
  const LABEL: Record<WinMode, string> = { camp: 'Destroy the camp', points: 'Points race', flag: 'Capture the flag' };
  const rows = tableRows('**Choose the ground and how it is won.**');
  const byName = (cell: string): string => {
    const ids = Object.keys(maps).filter((id) => {
      const [a, b] = maps[id].name.split(' — ');
      return cell === (b === undefined ? a : /\(large\)$/.test(a) ? a : `${a}, ${b}`);
    });
    expect(ids, cell).toHaveLength(1);
    return ids[0];
  };
  it('lists exactly the maps a room can be hosted on, with their size, pairing and mirror win modes', () => {
    // GH-2003: every map a room can be hosted on (`VERSUS_FAIR_MAPS`), including one that offers no mode besides annihilation (The Long Crest), which the old filter on offered modes would have dropped.
    const offered = [...VERSUS_FAIR_MAPS];
    expect(rows.map((r) => byName(r[0])).sort()).toEqual(offered.sort());
    for (const r of rows) {
      const id = byName(r[0]);
      const n = maps[id].rows.length;
      expect(r[1], id).toBe(`${n} x ${n}`);
      expect(r[2], id).toBe(FACTION_MATCHUP_MAPS.includes(id) ? 'yes' : 'no');
      const modes = winModesOffered(id, 'mirror').map((m) => LABEL[m]).sort();
      expect(r[3].split(', ').sort(), id).toEqual(modes.length > 0 ? modes : ['none (annihilation only)']);
    }
  });
  it('"only Destroy the camp, on both Wadi Tarfan maps" is what a KDF-against-Sarim room is offered', () => {
    const cells = Object.keys(maps).flatMap((id) => (['kdf', 'sarim'] as const).map((side) => [id, side, winModesOffered(id, side)] as const)).filter(([, , m]) => m.length > 0);
    expect([...new Set(cells.map(([id]) => id))].sort()).toEqual(['wadi_tarfan', 'wadi_tarfan_l']);
    expect(cells.every(([, , m]) => m.length === 1 && m[0] === 'camp')).toBe(true);
    expect(README).toContain('except *Destroy the camp*, which both Wadi Tarfan maps also offer there');
  });
  it('the two camp menus listed are the doctrines\' menus, by unit name', () => {
    const name = (id: string): string => (json<{ name: string }>(`data/units/${existsSync(join(ROOT, `data/units/kdf/${id}.json`)) ? 'kdf' : 'enemy'}/${id}.json`)).name;
    for (const side of ['kdf', 'sarim'] as const) {
      const menu = json<{ menu: string[] }>(`data/doctrines/${side}.json`).menu.map(name).sort();
      const line = new RegExp(`^- The ${side === 'kdf' ? 'KDF' : 'Sarim'} menu: (.+)\\.$`, 'm').exec(README)?.[1];
      expect(line, side).toBeDefined();
      expect((line ?? '').split(', ').sort(), side).toEqual(menu);
    }
  });
  it('the pause, forfeit and time-cap rules are the protocol\'s', () => {
    expect(README).toContain(`three pauses each, ${PAUSE_MS / 1000} seconds each`);
    expect(PAUSES_PER_SEAT).toBe(3);
    expect(README).toContain(`gone for ${FORFEIT_MS / 1000} seconds forfeits`);
    const big = Object.entries(MAP_CAP_MINUTES).filter(([, m]) => m !== MATCH_CAP_MINUTES_DEFAULT);
    expect(big.map(([, m]) => m)).toEqual(big.map(() => 35));
    expect(README).toContain(`${MATCH_CAP_MINUTES_DEFAULT} minutes, 35 on Rujm Sawda and the three 96 x 96 maps`);
    expect(big.map(([id]) => id).sort()).toEqual(['long_crest', 'milh_flats_l', 'rujm_sawda', 'wadi_tarfan_l']); // GH-2003: The Long Crest is the third 96 x 96 map
  });
});

describe('README: what is and is not in the build', () => {
  it('English is the only selectable language, which the README says; it must change when the first other one ships', () => {
    const src = readFileSync(join(ROOT, 'packages/app/src/i18n/locales.ts'), 'utf8');
    const ids = [...(/export const LOCALES[^=]*=\s*\[([\s\S]*?)\];/.exec(src)?.[1] ?? '').matchAll(/id: '([^']+)'/g)].map((m) => m[1]);
    expect(ids).toEqual(['en']);
    expect(README).toContain('**English is the only language you can choose today.**');
  });
  it('says how many voice takes ship and who made them, counted from data/audio.json and the files on disk (GH-2080, GH-2073)', () => {
    const audio = json<{ voices: { languages: Record<string, string>; lines: Record<string, { variants: { file: string; generator: string; source: string }[] }> } }>('data/audio.json');
    const lines = Object.values(audio.voices.lines);
    const variants = lines.flatMap((l) => l.variants);
    // data/audio.json names exactly the voice takes on disk, so its counts are the game's (a take it did not name would hide its maker).
    const onDisk = readdirSync(join(ROOT, 'assets/audio/voice'), { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith('.ogg'))
      .map((e) => relative(join(ROOT, 'assets/audio'), join(e.parentPath, e.name)).split(sep).join('/'))
      .sort();
    expect(onDisk.length, 'the voice directory has files').toBeGreaterThan(0);
    expect(variants.map((v) => v.file).sort()).toEqual(onDisk);
    // Every take is one of the two kinds docs/ASSET_PROVENANCE.md records: the lead's own voice, or an AI placeholder, which is
    // what the commercial gate calls a take whose licence is unconfirmed (tools/validate_audio.py UNCONFIRMED_LICENCE, copied
    // here as a literal). A licensed ElevenLabs take (a paid plan) is neither, so it fails below until the README says what it is.
    const lead = variants.filter((v) => /^none \(human voice, recorded by the project lead\)/.test(v.generator)).length;
    const ai = variants.filter((v) => /elevenlabs/i.test(v.generator) && /licen[cs]e (not (yet )?confirmed|unconfirmed)/i.test(v.source)).length;
    expect(lead + ai, 'a take that is neither the lead nor an unlicensed placeholder: say what it is in the README Language row').toBe(variants.length);
    // "Most voice slots are still silent": more declared keys with no take than with one.
    expect(lines.filter((l) => l.variants.length === 0).length * 2, 'most voice slots have a take now: reword the README').toBeGreaterThan(lines.length);
    // "for the KDF only": the KDF speaks Hebrew, and no other side's language has a take.
    expect(audio.voices.languages.kdf).toBe('he');
    expect(Object.keys(audio.voices.lines).filter((k) => !k.startsWith('he.') && audio.voices.lines[k].variants.length > 0)).toEqual([]);
    const row = README.split('\n').find((l) => l.startsWith('| **Language**')) ?? '';
    expect(row).toContain(`Most voice slots are still silent; of the ${variants.length} takes in the game, ${lead} are recorded by the lead and ${ai} are AI-generated placeholders (ElevenLabs).`);
    expect(row).not.toMatch(/only some lines are recorded so far|The few lines in the game are recorded by the lead/);
  });
  it('claims only the voices that ship: Hebrew for the KDF, and no Arabic until a voice/ar directory exists (GH-2080)', () => {
    const shipped = readdirSync(join(ROOT, 'assets/audio/voice')).sort();
    expect(shipped, 'a new voice language ships: say so in the README Language row and update this list').toEqual(['he']);
    const row = README.split('\n').find((l) => l.startsWith('| **Language**')) ?? '';
    expect(row).toContain('Unit voices are Hebrew, for the KDF only.');
    if (!shipped.includes('ar')) expect(row).not.toMatch(/arabic/i);
  });
  it('the difficulty picker and the chat filter are in the build and block and report are not, which the README says', () => {
    // GH-1394 slice 2 (PR 1548) shipped the picker: the posture UI reads the three posture labels and writes the ledger key.
    const ui = readdirSync(join(ROOT, 'packages/app/src/ui')).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
    const reads = ui.filter((f) => /difficulty\.(easier|standard|harder)/.test(readFileSync(join(ROOT, 'packages/app/src/ui', f), 'utf8')));
    expect(reads, 'the picker is in the build: the README\'s Difficulty bullet says so').toContain('posture-copy.ts');
    expect(existsSync(join(ROOT, 'packages/app/src/ui/posture-ui.ts'))).toBe(true);
    expect(README).toContain('- **Difficulty.** Choose Easier, Standard or Harder');
    expect(README).not.toContain('Difficulty (coming)');
    // GH-1417 S2 (PR 1492) shipped the word filter: the matcher exists and the mask setting is a Settings row.
    expect(existsSync(join(ROOT, 'packages/app/src/ui/chat-filter.ts')), 'the filter is in the build: the README\'s Chat paragraph says so').toBe(true);
    expect(README).toContain('A **word filter** runs on your own screen');
    expect(README).toContain('**Mask swear words**');
    expect(existsSync(join(ROOT, 'packages/app/src/chat/block-list.ts')), 'block list exists: update the Chat paragraph').toBe(false);
    expect(README).toContain('Block and report buttons are designed but **not in the build yet**');
  });
  it('claims the store copy refuses are not made here either', () => {
    // A doc's file name is not a claim (the contributor index links `docs/agent-notes/webgpu-backend.md`), so markdown file
    // names, as link targets or code spans, are cut before the words are matched; any other prose or code span still counts.
    const prose = README.replace(/\]\([^)\s]*\.md\)/g, ']').replace(/`[^`\s]*\.md`/g, '');
    for (const w of [/co-?op\b/i, /WebGPU/i, /Steam Deck/i, /matchmaking is/i]) expect(prose, String(w)).not.toMatch(w);
  });
  it('the challenge payout is the code\'s', () => {
    const coins = /export const CHALLENGE_COINS = (\d+);/.exec(readFileSync(join(ROOT, 'packages/economy/src/challenge-earn.ts'), 'utf8'))?.[1];
    expect(coins).toBeDefined();
    expect(README).toContain(`and ${coins} for each beaten challenge`);
    expect(README).toContain(`Beating it pays ${coins} Roar coins, once`);
  });
  it('names Skirmish only while the main menu has it (GH-2058, PR 2087; the lead: "no skirmish unless it exists")', () => {
    // The ban on the word held until the menu grew the entry (6 Dec 2026). Now the README's menu table names it, so pin the
    // entry to the code instead: remove Skirmish from the menu and this goes red until the README drops it too.
    const menu = readFileSync(join(ROOT, 'packages/app/src/ui/menu.ts'), 'utf8');
    const en = json<Record<string, string>>('packages/app/src/i18n/en.json');
    expect(README).toContain('| **Skirmish** | Play the computer on this device, at Easy, Medium or Hard. |');
    expect(menu).toContain("add(t('menu.nav.skirmish'), routes.skirmish()");
    expect(en['menu.nav.skirmish']).toBe('Skirmish');
    const levels = json<{ levels: { id: string; label_key: string }[] }>('data/computer/levels.json').levels;
    expect(levels.map((l) => en[l.label_key]).join(', ')).toBe('Easy, Medium, Hard');
  });
  it('the units picture is a KDF task force, not a free play one (GH-2746: free play left the menu, GH-2751)', () => {
    expect(README).toContain('![A KDF task force: two Lavi tanks, two Namers, an Eitan, the D9,');
    expect(README).not.toContain('The free play task force');
  });
  it('walks the Skirmish screen in its own words (GH-2749): the side labels and the Start button are the catalogue\'s', () => {
    const en = json<Record<string, string>>('packages/app/src/i18n/en.json');
    expect(README).toContain('your side (*KDF* or *Sarim* on the three maps that offer that match, or *Mirror*, not yet offered on The Long Crest)');
    expect(README).toContain('Choose the ground, your side');
    expect(README).toContain('then *Start the match*');
    expect([en['versus.lobby.faction.mirror'], en['skirmish.setup.start'], en['skirmish.setup.step.map']]).toEqual(['Mirror', 'Start the match', 'Choose the ground']);
    expect(en['versus.faction']).toBe('{f, select, sarim {Sarim} other {KDF}}');
  });
});

describe('README: scripts, links and images', () => {
  const scripts = json<{ scripts: Record<string, string> }>('package.json').scripts;
  it('every `pnpm <script>` it names exists in package.json', () => {
    const named = new Set([...README.matchAll(/(?:^|`)pnpm ([a-z][a-z0-9:-]*)/gm)].map((m) => m[1]));
    const builtin = new Set(['install']);
    for (const s of named) expect(s in scripts || builtin.has(s), `pnpm ${s}`).toBe(true);
    expect(named.size).toBeGreaterThan(8);
  });
  it('every relative link and image points at a file or directory that exists', () => {
    const targets = [...README.matchAll(/\]\(([^)#\s]+)(#[^)]*)?\)/g)].map((m) => m[1]).filter((p) => !/^https?:/.test(p));
    expect(targets.length).toBeGreaterThan(8);
    for (const p of targets) expect(existsSync(join(ROOT, p)), p).toBe(true);
  });
  it('every in-page anchor it links to is a heading in the file', () => {
    const slug = (h: string): string => h.toLowerCase().replace(/[^a-z0-9 -]/g, '').trim().replace(/ /g, '-');
    const heads = new Set([...README.matchAll(/^#{1,4} (.+)$/gm)].map((m) => slug(m[1])));
    for (const m of README.matchAll(/\]\(#([^)]+)\)/g)) expect(heads.has(m[1]), `#${m[1]}`).toBe(true);
  });
});
