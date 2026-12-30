// GH-2373: the commander bar's portrait lookup. It resolves the five commander portraits that stand at the top of
// assets/ui/portraits/, and nothing else: never a unit card from assets/ui/portraits/units/, by bare name or by path.
// Every name below is a literal, written out from data/campaign/commander.json and the directory listing.
import { describe, expect, it } from 'vitest';
import { commanderPortraitUrl } from './portrait-catalogue';

/** The portrait files data/campaign/commander.json names, written out. */
const COMMANDER_PORTRAITS = ['shai_hammai.png', 'idit_zohar.png', 'nadir_sahim.png', 'karim_adhal.png', 'jubran_hallaq.png'];

describe('commanderPortraitUrl', () => {
  it('is undefined for no portrait and for a name with no file', () => {
    expect(commanderPortraitUrl(undefined)).toBeUndefined();
    expect(commanderPortraitUrl('nope.png')).toBeUndefined();
    expect(commanderPortraitUrl('')).toBeUndefined();
  });

  // Under vitest a `?url` import resolves to the unhashed source path, so a URL holds its file name; a production build
  // would hash or inline it, but these tests never run against build output.
  it("resolves Shai's portrait to a non-empty URL naming its file", () => {
    const url = commanderPortraitUrl('shai_hammai.png');
    expect(typeof url).toBe('string');
    expect(url).not.toBe('');
    expect(url).toMatch(/shai_hammai\.png/);
  });

  it('resolves every portrait commander.json names, each to its own file', () => {
    for (const file of COMMANDER_PORTRAITS) {
      const url = commanderPortraitUrl(file);
      expect(url, file).toBeTypeOf('string');
      expect(url, file).toContain(file);
    }
  });

  it('never resolves a unit card, by its bare name or by its path under units/', () => {
    // assets/ui/portraits/units/inf_squad.png exists; assets/ui/portraits/inf_squad.png does not.
    expect(commanderPortraitUrl('inf_squad.png')).toBeUndefined();
    expect(commanderPortraitUrl('units/inf_squad.png')).toBeUndefined();
    expect(commanderPortraitUrl('mbt_lavi.png')).toBeUndefined();
  });
});
