// GH-2746: the player copy that named free play is brought into line. The Sur option now says what it adds, since the Sur
// missions field its four units. And free play left the main menu (GH-2751), so no screen a player reaches by the menu offers
// it. Every oracle is a literal.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import en from '../i18n/en.json';
import { SANDBOX_FLAGS } from '../sandbox-help';
import { SANDBOX_SUR } from '../sandbox-force';

const catalogue = en as Record<string, string>;
const ROOT = join(import.meta.dirname, '..', '..', '..', '..');

describe('the Sur option says what it adds (GH-2746)', () => {
  it('its label and its dev-help blurb name the four units, and claim nothing about the campaign', () => {
    expect(catalogue['freePlay.option.sur']).toBe('Sarim riflemen, a recoilless team, a MANPAD team and a Grad battery join the enemy');
    const sur = SANDBOX_FLAGS.find((f) => f.name === 'sur');
    expect(sur?.blurb).toBe('the Sarim roster for the enemy: two rifle squads, a recoilless team, a MANPAD team and a Grad battery');
    expect(sur?.labelKey).toBe('freePlay.option.sur');
  });
  it('the four are the option\'s own types', () => {
    expect([...new Set(SANDBOX_SUR.map(([id]) => id))].sort()).toEqual(['manpad_team', 'recoilless_team', 'rocket_battery', 'sarim_rifles']);
  });
  it('the old claim was false: each of the four is fielded by a shipped mission', () => {
    const missions = readdirSync(join(ROOT, 'data/missions')).filter((f) => f.endsWith('.json')).map((f) => readFileSync(join(ROOT, 'data/missions', f), 'utf8'));
    for (const id of ['manpad_team', 'recoilless_team', 'rocket_battery', 'sarim_rifles']) {
      expect(missions.some((m) => m.includes(`"${id}"`)), id).toBe(true);
    }
  });
});

describe('only Free Play\'s own screens name free play (GH-2746, after GH-2751)', () => {
  it('the Stores line and the demo gate no longer offer it; the demo gate points at Skirmish (the lead, 19 Dec)', () => {
    expect(catalogue['stores.adds.where.campaignOnly']).toBe('Campaign only');
    expect(catalogue['demo.gate.title']).toBe('In the full game');
    expect(catalogue['demo.gate.freePlay']).toBe('Play the computer on any versus map in Skirmish.');
  });
  it('every catalogue string that says "free play" is one a player meets only inside Free Play, or by its address', () => {
    const naming = Object.entries(catalogue).filter(([, v]) => /free[ -]?play/i.test(v)).map(([k]) => k).sort();
    expect(naming).toEqual([
      'hud.leave.confirm.body.sandbox', // the leave dialog, inside a free-play run
      'hud.leave.confirm.title.sandbox',
      'hud.leave.title.sandbox',
      'hud.strip.freePlay', // the HUD strip, inside a free-play run
      'main.note.sandboxMapUnknown', // a /free-play/<map> address naming a map this build lacks
      'menu.aside.freePlay', // the menu entry, DEV builds only (GH-2751)
      'menu.sandbox.title', // the picker's own title
    ]);
  });
});
