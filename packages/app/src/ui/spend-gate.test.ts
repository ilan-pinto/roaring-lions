// GH-2351: creditBlock's order of reasons, and the catalogue key each reason reads through.
//
// Every oracle here is a literal: the expected reason, the expected key string and the catalogue markers are written
// out, never read back from spend-gate.ts. The catalogue is a stand-in whose value for each key is that key in angle
// brackets, so a wrong key reads as the wrong marker (or as the bare key t() returns for a missing one), independent of
// the English text in en.json.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import en from '../i18n/en.json';
import { setCatalogue } from '../i18n/t';
import { blockText, creditBlock, netText } from './spend-gate';

const MARKED = {
  'stores.pending': '<stores.pending>',
  'stores.pendingCoin': '<stores.pendingCoin>',
  'stores.offlineCredits': '<stores.offlineCredits>',
  'stores.syncing': '<stores.syncing>',
  'stores.offlineNow': '<stores.offlineNow>',
};

const set = (...keys: string[]): ReadonlySet<string> => new Set(keys);

describe('creditBlock: the order of reasons (GH-2351)', () => {
  it('a frozen campaign reads pending over every other reason', () => {
    // Every later rule would also fire here; frozen must win over all of them.
    expect(creditBlock('mbt_lavi', 'armour', set('mbt_lavi.armour'), true, 'offline', set('mbt_lavi.armour'))).toBe('pending');
    expect(creditBlock('mbt_lavi', 'armour', set('mbt_lavi.armour'), true, 'syncing')).toBe('pending');
    expect(creditBlock('mbt_lavi', 'armour', undefined, true, 'offline')).toBe('pending');
    expect(creditBlock('mbt_lavi', null, set('unit:mbt_lavi'), true, 'syncing')).toBe('pending');
    // And alone, with nothing else in flight and the connection fine.
    expect(creditBlock('mbt_lavi', 'armour', undefined, true)).toBe('pending');
    expect(creditBlock('mbt_lavi', 'armour', set(), true, 'ok', set())).toBe('pending');
  });

  it('a credit Buy of the same key reads pending before a coin Buy of it reads pendingCoin', () => {
    expect(creditBlock('mbt_lavi', 'armour', set('mbt_lavi.armour'), false, 'ok', set('mbt_lavi.armour'))).toBe('pending');
    expect(creditBlock('mbt_lavi', null, set('unit:mbt_lavi'), false, null, set('unit:mbt_lavi'))).toBe('pending');
    // A credit Buy in flight with no coin Buy of it at all.
    expect(creditBlock('mbt_lavi', 'armour', undefined, false, undefined, set('mbt_lavi.armour'))).toBe('pending');
  });

  it('a credit Buy in flight reads pending over the connection', () => {
    expect(creditBlock('mbt_lavi', 'armour', undefined, false, 'offline', set('mbt_lavi.armour'))).toBe('pending');
    expect(creditBlock('mbt_lavi', 'armour', undefined, false, 'syncing', set('mbt_lavi.armour'))).toBe('pending');
  });

  it('a coin Buy of the same key reads pendingCoin over the connection', () => {
    expect(creditBlock('mbt_lavi', 'armour', set('mbt_lavi.armour'), false, 'offline')).toBe('pendingCoin');
    expect(creditBlock('mbt_lavi', 'armour', set('mbt_lavi.armour'), false, 'syncing')).toBe('pendingCoin');
    expect(creditBlock('mbt_lavi', null, set('unit:mbt_lavi'), false, 'offline', set())).toBe('pendingCoin');
    expect(creditBlock('mbt_lavi', 'armour', set('mbt_lavi.armour'), false)).toBe('pendingCoin');
  });

  it('then offline and syncing, each read as itself', () => {
    expect(creditBlock('mbt_lavi', 'armour', undefined, false, 'offline')).toBe('offline');
    expect(creditBlock('mbt_lavi', 'armour', set(), false, 'syncing', set())).toBe('syncing');
    expect(creditBlock('mbt_lavi', null, set('other.track'), false, 'offline', set('other.track'))).toBe('offline');
  });

  it('ok, null and an absent net never block', () => {
    expect(creditBlock('mbt_lavi', 'armour', undefined, false, 'ok')).toBeNull();
    expect(creditBlock('mbt_lavi', 'armour', undefined, false, null)).toBeNull();
    expect(creditBlock('mbt_lavi', 'armour', undefined, false)).toBeNull();
    expect(creditBlock('mbt_lavi', null, set(), false, 'ok', set())).toBeNull();
  });
});

describe('creditBlock: the key a Buy waits for (GH-2351)', () => {
  it('a tier waits on unitId.track, a unit unlock on unit:<id>', () => {
    expect(creditBlock('apc_eitan', 'mobility', set('apc_eitan.mobility'), false)).toBe('pendingCoin');
    expect(creditBlock('apc_eitan', null, set('unit:apc_eitan'), false)).toBe('pendingCoin');
    expect(creditBlock('apc_eitan', 'mobility', undefined, false, null, set('apc_eitan.mobility'))).toBe('pending');
    expect(creditBlock('apc_eitan', null, undefined, false, null, set('unit:apc_eitan'))).toBe('pending');
  });

  it('a pending Buy of another track on the same unit does not block', () => {
    expect(creditBlock('apc_eitan', 'mobility', set('apc_eitan.armour'), false)).toBeNull();
    expect(creditBlock('apc_eitan', 'mobility', undefined, false, 'ok', set('apc_eitan.armour'))).toBeNull();
  });

  it('a pending Buy of the same track on another unit does not block', () => {
    expect(creditBlock('apc_eitan', 'mobility', set('ifv_namer.mobility'), false)).toBeNull();
    expect(creditBlock('apc_eitan', 'mobility', undefined, false, 'ok', set('ifv_namer.mobility'))).toBeNull();
  });

  it('a unit unlock and a tier of the same unit do not block each other', () => {
    expect(creditBlock('apc_eitan', null, set('apc_eitan.mobility'), false)).toBeNull();
    expect(creditBlock('apc_eitan', 'mobility', set('unit:apc_eitan'), false)).toBeNull();
    expect(creditBlock('apc_eitan', null, undefined, false, null, set('apc_eitan.mobility'))).toBeNull();
    expect(creditBlock('apc_eitan', 'mobility', undefined, false, null, set('unit:apc_eitan'))).toBeNull();
    // Another unit's unlock does not block this one's.
    expect(creditBlock('apc_eitan', null, set('unit:ifv_namer'), false)).toBeNull();
  });
});

describe('blockText and netText: the catalogue key for each case (GH-2351)', () => {
  beforeEach(() => setCatalogue('en', MARKED));
  afterEach(() => setCatalogue('en', en));

  it('the stand-in keys are real catalogue keys', () => {
    expect(Object.keys(en)).toEqual(
      expect.arrayContaining(['stores.pending', 'stores.pendingCoin', 'stores.offlineCredits', 'stores.syncing', 'stores.offlineNow'])
    );
  });

  it('blockText resolves each reason through its own key', () => {
    expect(blockText('pending')).toBe('<stores.pending>');
    expect(blockText('pendingCoin')).toBe('<stores.pendingCoin>');
    expect(blockText('offline')).toBe('<stores.offlineCredits>');
    expect(blockText('syncing')).toBe('<stores.syncing>');
  });

  it('netText resolves offline and syncing through their keys, and ok is null', () => {
    expect(netText('offline')).toBe('<stores.offlineNow>');
    expect(netText('syncing')).toBe('<stores.syncing>');
    expect(netText('ok')).toBeNull();
  });
});
