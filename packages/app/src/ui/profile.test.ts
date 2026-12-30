// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultAvatar } from '@lions/data';
import type { AccountClient, AccountError, IdentityView, MeResult } from '../account/client';
import { ACCOUNT_BINDING_KEY, readBinding } from '../account/binding';
import { readClaiming } from '../account/claim';
import { canonicalCampaign } from '@lions/economy';
import type { ClaimBody, ClaimResult } from '@lions/economy';
import { memoryLedgerStore } from '../ledger-store';
import { LEDGER_KEY } from '../main-keys';
import { confirmedState } from '../account/fixtures';
import { sha256Hex } from '../account/signed-in';
import { parseSlot } from '@lions/economy';
import { unusedA2Client } from '../account/fixtures';
import { setCatalogue, t } from '../i18n/t';
import { setPlaceOverlay } from '../place-text';
import en from '../i18n/en.json';
import { pseudo } from '../i18n/pseudo';
import type { MatchView, MatchesView } from '@lions/economy';
import { showProfile, type ProfileDeps } from './profile';
import { showStores } from './stores';
import { spendable } from '../roar-wallet';
import { accountLedgerStore } from '../account/account-store';
import { ACCOUNT_CACHE_KEY, writeCache } from '../account/cache';
import { writeBinding } from '../account/binding';
import { cacheOf, memStorage, opIds, world } from '../account/fixtures';
import { HELD_KEY, readHeld } from '../account/local-held';
import { outboxKey, writeOutbox, heartbeatKey } from '../account/outbox';
import { signOut as syncSignOut, startSync, wipeMember } from '../account/sync';
import { clientFor, FakeServer, makeScheduler } from '../account/sync-kit';

const flush = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

function memStore(initial: Record<string, string> = {}) {
  const m = new Map(Object.entries(initial));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
}

const steam = { id: 'ident-1', provider: 'steam', label: null, createdAt: 1, lastUsedDay: null, steamId: '76561197960287930' };
const signedIn = (identities: IdentityView[] = [steam]): MeResult => ({ kind: 'signedIn', publicId: 'ABCD2345', displayName: 'Ilan', showRecord: false, avatar: { kind: 'preset', id: 'crest-chevrons', chosen: false }, createdDay: 0, fresh: true, identities });

function stub(over: Partial<AccountClient> = {}): AccountClient & { calls: string[] } {
  const calls: string[] = [];
  const c: AccountClient = {
    enabled: true,
    open: async () => true,
    me: async () => ({ kind: 'signedOut' }),
    steamStart: async () => ({ url: 'https://steam.example/login' }),
    providers: async () => ["steam"],
    googleStart: async () => ({ url: "https://google.example/login" }),
    logout: async () => (calls.push('logout'), 'ok'),
    logoutAll: async () => (calls.push('logoutAll'), 'ok'),
    patchProfile: async (p) => (calls.push('patch:' + JSON.stringify(p)), 'ok'),
    deleteIdentity: async (id) => (calls.push('rm:' + id), 'ok'),
    exportData: async () => new Blob(['{}']),
    deleteAccount: async (o) => (calls.push('delete:' + JSON.stringify(o)), 'ok'),
    gone: async () => 'unknown',
    ...unusedA2Client,
    matches: async () => ({ ok: true, status: 200, body: { matches: [], next: null, record: { won: 0, lost: 0, drawn: 0 } } }),
    coins: async () => ({ ok: true, status: 200, body: { rows: [], next: null } }),
    ...over,
  };
  return Object.assign(c, { calls });
}

function mount(client: AccountClient, over: Partial<ProfileDeps> = {}, store = memStore()) {
  const stage = document.createElement('div');
  document.body.appendChild(stage);
  const navigated: string[] = [];
  const reloads: number[] = [];
  const dispose = showProfile(stage, {
    client,
    store,
    query: new URLSearchParams(),
    telemetryPlayer: () => 'tel-player',
    rotateTelemetry: () => undefined,
    pauseTelemetry: () => () => undefined,
    navigate: (h) => void navigated.push(h),
    reload: () => void reloads.push(1),
    ...over,
  });
  return { stage, dispose, navigated, store, reloads };
}

const btn = (stage: HTMLElement, label: string): HTMLButtonElement => {
  const b = [...stage.querySelectorAll<HTMLButtonElement>('button')].find((x) => x.textContent === label);
  if (!b) throw new Error('no button ' + label);
  return b;
};

describe('showProfile', () => {
  it('shows the sign-in button and the privacy line to a guest', async () => {
    const { stage } = mount(stub());
    await flush();
    expect(btn(stage, t('profile.signIn'))).toBeTruthy();
    expect(stage.textContent).toContain(t('profile.privacy'));
  });

  it('G7: the privacy line is provider-neutral and the sign-up hint states the age', () => {
    expect(t('profile.signUpHint')).toContain('You must be 16 or older');
    expect(t('profile.privacy')).toContain('account number from Google');
    expect(t('profile.privacy')).toContain('SteamID if you link Steam');
  });

  it('offers Create an account and Sign in as two buttons that both start steam-login (switch open)', async () => {
    const starts: string[] = [];
    const { stage } = mount(stub({ steamStart: async (p) => (starts.push(p), { url: 'https://steam.example/x' }) }));
    await flush();
    expect(btn(stage, t('profile.signUp'))).toBeTruthy();
    expect(btn(stage, t('profile.signIn'))).toBeTruthy();
    expect(stage.textContent).toContain(t('profile.signUpHint'));
    expect(stage.textContent).not.toContain(t('profile.signUpClosed'));
    btn(stage, t('profile.signUp')).click();
    await flush();
    btn(stage, t('profile.signIn')).click();
    await flush();
    expect(starts).toEqual(['steam-login', 'steam-login']);
  });

  it('hides sign-up and says so when the switch is closed or unreachable; sign-in stays', async () => {
    for (const open of [async () => false, async () => Promise.reject(new Error('x'))]) {
      const { stage, dispose } = mount(stub({ open }));
      await flush();
      expect(Array.from(stage.querySelectorAll('button')).some((b) => b.textContent === t('profile.signUp'))).toBe(false);
      expect(btn(stage, t('profile.signIn'))).toBeTruthy();
      expect(stage.textContent).toContain(t('profile.signUpClosed'));
      dispose();
    }
  });

  it('links to /privacy, as a guest and when signed in', async () => {
    for (const me of [{ kind: 'signedOut' } as MeResult, signedIn()]) {
      const { stage, dispose } = mount(stub({ me: async () => me }));
      await flush();
      expect(stage.querySelector('a[href="/privacy"]')?.textContent).toBe(t('profile.privacyLink'));
      dispose();
    }
  });

  it('sign-in starts steam-login and navigates to the returned url', async () => {
    const starts: string[] = [];
    const { stage, navigated } = mount(stub({ steamStart: async (p) => (starts.push(p), { url: 'https://steam.example/x' }) }));
    await flush();
    btn(stage, t('profile.signIn')).click();
    await flush();
    expect(starts).toEqual(['steam-login']);
    expect(navigated).toEqual(['https://steam.example/x']);
  });

  it('shows the name and the SteamID when signed in', async () => {
    const { stage } = mount(stub({ me: async () => signedIn() }));
    await flush();
    expect(stage.querySelector<HTMLInputElement>('input[type=text]')?.value).toBe('Ilan');
    expect(stage.textContent).toContain(t('profile.identity.steam', { id: '76561197960287930' }));
    expect(stage.textContent).toContain(t('profile.publicId', { id: 'ABCD2345' }));
  });

  it('shows the result line for r=closed', async () => {
    const { stage } = mount(stub(), { query: new URLSearchParams('accounts&r=closed') });
    await flush();
    expect(stage.textContent).toContain(t('profile.result.closed'));
  });

  it('ignores an unknown r', async () => {
    const { stage } = mount(stub(), { query: new URLSearchParams('r=bogus') });
    await flush();
    expect(stage.querySelector('.rl-profile__status')?.textContent).toBe('');
  });

  it('disables Remove for the only identity and enables it with two', async () => {
    const one = mount(stub({ me: async () => signedIn() }));
    await flush();
    expect(btn(one.stage, t('profile.identity.remove')).disabled).toBe(true);
    expect(one.stage.textContent).toContain(t('profile.identity.last'));
    const two = mount(stub({ me: async () => signedIn([steam, { ...steam, id: 'ident-2' }]) }));
    await flush();
    const removes = [...two.stage.querySelectorAll<HTMLButtonElement>('button')].filter((b) => b.textContent === t('profile.identity.remove'));
    expect(removes.length, 'one Remove button per identity').toBe(2);
    for (const b of removes) expect(b.disabled).toBe(false);
  });

  it('an identity with no label and no Steam id shows translated copy, never the raw provider token', async () => {
    const { stage } = mount(stub({ me: async () => signedIn([steam, { id: 'ident-pk', provider: 'passkey', label: null, createdAt: steam.createdAt, lastUsedDay: null }]) }));
    await flush();
    expect(stage.textContent).toContain(t('profile.identity.other'));
    expect(stage.textContent).not.toContain('passkey');
  });

  it('rejects a 2-character name without calling the server, and saves a good one', async () => {
    const c = stub({ me: async () => signedIn() });
    const { stage } = mount(c);
    await flush();
    const input = stage.querySelector<HTMLInputElement>('input[type=text]');
    if (!input) throw new Error('no input');
    input.value = 'ab';
    btn(stage, t('profile.name.save')).click();
    await flush();
    expect(stage.textContent).toContain(t('profile.name.invalid'));
    expect(c.calls.filter((x) => x.startsWith('patch'))).toEqual([]);
    input.value = ' Ilan P ';
    btn(stage, t('profile.name.save')).click();
    await flush();
    expect(c.calls).toContain('patch:{"displayName":"Ilan P"}');
  });

  it('sign out with no account store logs out, forgets the device id (§0.46) and reloads', async () => {
    const DEV = '0b5f6d3e-1c2a-4f7b-9d8e-123456789abc';
    const store = memStore({ [ACCOUNT_BINDING_KEY]: JSON.stringify({ version: 1, publicId: 'ABCD2345', deviceId: DEV }) });
    const c = stub({ me: async () => signedIn() });
    const { stage, reloads } = mount(c, {}, store);
    await flush();
    btn(stage, t('profile.signOut')).click();
    await flush();
    expect(c.calls).toContain('logout');
    expect(reloads).toHaveLength(1);
    expect(readBinding(store)).toEqual({ version: 1, publicId: 'ABCD2345' }); // the binding stays, the claim id and mark go
  });

  it('a failed sign out says so and does not claim success (A1 follow-up 1)', async () => {
    const err: AccountError = { error: 'error', status: 500 };
    const c = stub({ me: async () => signedIn(), logout: async () => err, logoutAll: async () => err });
    const { stage } = mount(c);
    await flush();
    for (const label of [t('profile.signOut'), t('profile.signOutAll')]) {
      btn(stage, label).click();
      await flush();
      expect(stage.textContent).toContain(t('profile.error'));
      expect(stage.textContent).not.toContain(t('profile.signedOut'));
    }
  });

  it.each([
    ['reauth', 'profile.reauth'],
    ['last_identity', 'profile.identity.last'],
  ] as const)('removing an identity answered %s shows its own message (A1 follow-up 2)', async (code, key) => {
    const two = [steam, { ...steam, id: 'ident-2' }];
    const c = stub({ me: async () => signedIn(two), deleteIdentity: async () => ({ error: code, status: code === 'reauth' ? 403 : 409 }) });
    const { stage } = mount(c);
    await flush();
    [...stage.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === t('profile.identity.remove'))?.click();
    await flush();
    const status = stage.querySelector('.rl-bad');
    expect(status?.textContent).toBe(t(key));
    expect(status?.textContent).not.toBe(t('profile.error'));
  });

  it('shows the deleted line when the tombstone answers', async () => {
    const store = memStore({ [ACCOUNT_BINDING_KEY]: JSON.stringify({ version: 1, publicId: 'ABCD2345' }) });
    const { stage } = mount(stub({ gone: async () => 'deleted' }), {}, store);
    await vi.waitFor(() => expect(stage.textContent).toContain(t('profile.deleted')));
    expect(store.m.has(ACCOUNT_BINDING_KEY)).toBe(false);
  });

  it('delete confirms first, honours the unchecked telemetry box, then clears the binding', async () => {
    const store = memStore({ [ACCOUNT_BINDING_KEY]: JSON.stringify({ version: 1, publicId: 'ABCD2345' }) });
    const c = stub({ me: async () => signedIn() });
    const { stage } = mount(c, {}, store);
    await flush();
    const box = stage.querySelector<HTMLInputElement>('.rl-profile__telemetry input');
    expect(box?.checked).toBe(false);
    btn(stage, t('profile.delete')).click();
    expect(c.calls.some((x) => x.startsWith('delete'))).toBe(false);
    expect(document.querySelector('.rl-confirm')).not.toBeNull();
    (document.querySelector('.rl-confirm__yes') as HTMLButtonElement).click();
    await flush();
    expect(c.calls).toContain('delete:{}');
    expect(stage.textContent).toContain(t('profile.delete.done'));
    expect(store.m.has(ACCOUNT_BINDING_KEY)).toBe(false);
  });

  it('delete with the box ticked sends the telemetry player', async () => {
    const c = stub({ me: async () => signedIn() });
    const { stage } = mount(c);
    await flush();
    const box = stage.querySelector<HTMLInputElement>('.rl-profile__telemetry input');
    if (!box) throw new Error('no box');
    box.checked = true;
    btn(stage, t('profile.delete')).click();
    (document.querySelector('.rl-confirm__yes') as HTMLButtonElement).click();
    await flush();
    expect(c.calls).toContain('delete:{"telemetryPlayer":"tel-player"}');
  });

  it('cancelling the confirm deletes nothing', async () => {
    const c = stub({ me: async () => signedIn() });
    const { stage } = mount(c);
    await flush();
    btn(stage, t('profile.delete')).click();
    (document.querySelector('.rl-confirm__no') as HTMLButtonElement).click();
    await flush();
    expect(c.calls.some((x) => x.startsWith('delete'))).toBe(false);
  });

  it('delete on reauth shows the line and a sign-in button that starts steam-login', async () => {
    const starts: string[] = [];
    const err: AccountError = { error: 'reauth', status: 403 };
    const c = stub({ me: async () => signedIn(), deleteAccount: async () => err, steamStart: async (p) => (starts.push(p), { url: 'https://s/x' }) });
    const { stage } = mount(c);
    await flush();
    btn(stage, t('profile.delete')).click();
    (document.querySelector('.rl-confirm__yes') as HTMLButtonElement).click();
    await flush();
    expect(stage.textContent).toContain(t('profile.reauth'));
    expect(stage.querySelector('.rl-profile__reauth')).not.toBeNull();
    (stage.querySelector('.rl-profile__reauth') as HTMLButtonElement).click();
    await flush();
    expect(starts).toEqual(['steam-login']);
  });

  it('downloads through an object URL and revokes it after the click', async () => {
    const created: string[] = [];
    const revoked: string[] = [];
    const clicks: { href: string; download: string }[] = [];
    URL.createObjectURL = () => (created.push('blob:x'), 'blob:x');
    URL.revokeObjectURL = (u: string) => void revoked.push(u);
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicks.push({ href: this.href, download: this.download });
      expect(revoked).toEqual([]);
    });
    const { stage } = mount(stub({ me: async () => signedIn() }));
    await flush();
    btn(stage, t('profile.export')).click();
    await flush();
    click.mockRestore();
    expect(clicks).toHaveLength(1);
    expect(clicks[0]?.download).toBe('roaring-lions-account.json');
    expect(revoked).toEqual(['blob:x']);
  });

  it('adds nothing after dispose when me() resolves late, and closes an open confirm', async () => {
    let release: (m: MeResult) => void = () => {};
    const late = new Promise<MeResult>((r) => (release = r));
    const { stage, dispose } = mount(stub({ me: () => late }));
    const detached = stage.firstElementChild;
    expect(detached).not.toBeNull();
    dispose();
    release(signedIn());
    await flush();
    expect(stage.children).toHaveLength(0);
    expect(stage.querySelector('button')).toBeNull();
    // The removed wrap is where a late render would land: it must stay as it was (only the Main menu link).
    expect(detached?.querySelector('button')).toBeNull();

    const c = stub({ me: async () => signedIn() });
    const m = mount(c);
    await flush();
    btn(m.stage, t('profile.delete')).click();
    expect(document.querySelector('.rl-confirm')).not.toBeNull();
    m.dispose();
    expect(document.querySelector('.rl-confirm')).toBeNull();
    await flush();
    expect(c.calls.some((x) => x.startsWith('delete'))).toBe(false);
  });
});

describe('the claim panel (GH-1075 A2)', () => {
  function claimRig(opts: { progress: boolean; claimedAt?: number; withClaim?: boolean }) {
    const guest = memoryLedgerStore(opts.progress ? { [LEDGER_KEY]: JSON.stringify({ 'campaign.completed_missions': ['m1'] }) } : {});
    const storage = {
      getItem: (k: string) => guest.map.get(k) ?? null,
      setItem: (k: string, v: string) => void guest.map.set(k, v),
      removeItem: (k: string) => void guest.map.delete(k),
    };
    storage.setItem(ACCOUNT_BINDING_KEY, JSON.stringify({ version: 1, publicId: 'ABCD2345', ...(opts.claimedAt === undefined ? {} : { claimedAt: opts.claimedAt }) }));
    const calls = { claim: 0, state: 0, downloads: [] as { name: string; json: string }[], claimed: 0 };
    const client = stub({
      me: async () => signedIn(),
      claim: async (body: ClaimBody) => {
        calls.claim++;
        const result: ClaimResult = {
          coins: 0, earned: 0, coupons: [], carried: [], notCarried: [], slots: [], state: confirmedState(),
          campaign: body.campaign === null ? null : { deviceId: 'campaign', status: 'stored', serverId: 'c', digest: await sha256Hex(canonicalCampaign(body.campaign)) },
        };
        return { ok: true as const, status: 200 as const, body: result };
      },
      state: async () => (calls.state++, { ok: true as const, status: 200 as const, body: confirmedState() }),
    });
    const m = mount(client, {
      store: storage,
      claim: opts.withClaim === false ? undefined : { guest, download: (name, json) => void calls.downloads.push({ name, json }), onClaimed: () => void calls.claimed++, now: () => 42 },
    }, storage as never);
    return { ...m, guest, storage, calls };
  }

  it('shows the gain, a download, Move it and Not now to a signed-in guest device with progress', async () => {
    const r = claimRig({ progress: true });
    await flush();
    expect(r.stage.textContent).toContain(t('account.claim.lead'));
    for (const k of ['account.claim.download', 'account.claim.move', 'account.claim.notNow']) expect(btn(r.stage, t(k))).toBeTruthy();
    btn(r.stage, t('account.claim.notNow')).click();
    expect(r.stage.querySelector('.rl-profile__claim')).toBeNull();
    expect(r.calls.claim).toBe(0);
  });

  it('Download a copy first hands over the active campaign as a slot, and changes nothing', async () => {
    const r = claimRig({ progress: true });
    await flush();
    btn(r.stage, t('account.claim.download')).click();
    expect(r.calls.downloads).toHaveLength(1);
    const slot = parseSlot(r.calls.downloads[0].json);
    expect(slot.ledger['campaign.completed_missions']).toEqual(['m1']);
    expect(r.guest.map.has(LEDGER_KEY)).toBe(true);
  });

  it('Move it claims, removes the guest keys, and re-enters the app', async () => {
    const r = claimRig({ progress: true });
    await flush();
    btn(r.stage, t('account.claim.move')).click();
    for (let i = 0; i < 100 && r.calls.claimed === 0; i++) await new Promise((res) => setTimeout(res, 5)); // Web Crypto resolves off the microtask queue
    expect(r.calls.claim).toBe(1);
    expect(r.guest.map.has(LEDGER_KEY)).toBe(false);
    expect(readBinding(r.storage)?.claimedAt).toBe(42);
    expect(r.calls.claimed).toBe(1);
  });

  it('an empty device shows no panel, makes no claim request, sets claimedAt and loads the state (§0.41)', async () => {
    const r = claimRig({ progress: false });
    for (let i = 0; i < 10; i++) await flush();
    expect(r.stage.querySelector('.rl-profile__claim')).toBeNull();
    expect(r.calls.claim).toBe(0);
    expect(r.calls.state).toBe(1);
    expect(readBinding(r.storage)?.claimedAt).toBeDefined();
  });

  it('shows no panel on a claimed device, or when the screen was given no claim', async () => {
    for (const o of [{ progress: true, claimedAt: 5 }, { progress: true, withClaim: false }]) {
      const r = claimRig(o);
      for (let i = 0; i < 10; i++) await flush();
      expect(r.stage.querySelector('.rl-profile__claim')).toBeNull();
      expect(r.calls.claim).toBe(0);
    }
  });
});

describe('C1: sign-out and deletion go through the sync module over the account store (§0.46)', () => {
  const DEV = '0b5f6d3e-1c2a-4f7b-9d8e-123456789abc';
  function accountRig() {
    const server = new FakeServer();
    server.failWith.set('A', 0); // the queued op cannot be sent: sign-out must file it
    const storage = memStorage();
    const sched = makeScheduler();
    writeBinding(storage, { version: 1, publicId: 'pub1', deviceId: DEV, claimedAt: 5 });
    const cache = cacheOf(server.snapshot());
    writeCache(storage, cache);
    const client = { ...clientFor(server, { me: () => ({ kind: 'signedIn', publicId: 'pub1', displayName: 'D', showRecord: false, avatar: { kind: 'preset', id: 'crest-chevrons', chosen: false }, createdDay: 0, fresh: false, identities: [steam] }) }), logoutAll: async () => (server.calls.push({ name: 'logoutAll' }), 'ok' as const), deleteAccount: async () => 'ok' as const };
    const store = accountLedgerStore({ storage, cache, world, onChange: () => {}, newOpId: opIds(), tabId: 'T1' });
    const sync = startSync({ store, client, storage, now: sched.now, schedule: sched.schedule });
    store.sync.setOps([{ kind: 'campaign', opId: 'A', campaign: { ledger: {}, brigade: store.readAccount(), tutorialDone: false } }]);
    // a sibling tab of the same member, with a heartbeat
    writeOutbox(storage, 'T2', [{ kind: 'slot.delete', opId: 'D', slotId: 'x' }], 'pub1');
    storage.setItem(heartbeatKey('T2'), '1');
    const wired: Partial<ProfileDeps> = {
      signOut: (logout) => syncSignOut({ sync, store, client, logout, storage, now: sched.now, schedule: sched.schedule }),
      wipeDeleted: () => {
        sync.stop();
        wipeMember({ store, storage, now: sched.now });
      },
      store: storage,
    };
    return { server, storage, client, wired };
  }
  const cleared = (storage: ReturnType<typeof memStorage>): void => {
    expect(storage.getItem(ACCOUNT_CACHE_KEY)).toBeNull();
    expect(storage.getItem(outboxKey('T1'))).toBeNull();
    expect(storage.getItem(outboxKey('T2'))).toBeNull();
    expect(storage.getItem(heartbeatKey('T2'))).toBeNull();
    const b = readBinding(storage);
    expect(b?.claimedAt).toBeUndefined();
    expect(b?.deviceId).toBeUndefined();
  };

  it('"Sign out" and "Sign out everywhere" flush, file what is left, clear the cache, every outbox key, claimedAt and deviceId, then reload', async () => {
    for (const label of [t('profile.signOut'), t('profile.signOutAll')]) {
      const r = accountRig();
      const { stage, reloads } = mount(r.client, r.wired);
      await vi.waitFor(() => expect(btn(stage, label)).toBeTruthy());
      btn(stage, label).click();
      await vi.waitFor(() => expect(reloads).toHaveLength(1), { timeout: 3000 });
      cleared(r.storage);
      expect(readHeld(r.storage).map((h) => [h.id, h.reason]).sort()).toEqual([['A', 'refused']]);
      expect(r.server.calls.some((c) => c.name === (label === t('profile.signOut') ? 'logout' : 'logoutAll'))).toBe(true);
      expect(r.storage.getItem(HELD_KEY)).not.toBeNull();
    }
  });

  it('a rejected sign-out shows profile.error, does not reload and clears nothing', async () => {
    const r = accountRig();
    const failing = { ...r.client, logout: async () => ({ error: 'error', status: 500 }) as AccountError };
    const { stage, reloads } = mount(failing, { ...r.wired, signOut: (logout) => syncSignOut({ sync: { flush: async () => {}, stop: () => {} }, store: accountLedgerStore({ storage: r.storage, cache: cacheOf(), world, onChange: () => {}, newOpId: opIds(), tabId: 'T1' }), client: failing, logout, storage: r.storage, now: () => 1, schedule: () => () => {} }) });
    await vi.waitFor(() => expect(btn(stage, t('profile.signOut'))).toBeTruthy());
    btn(stage, t('profile.signOut')).click();
    await vi.waitFor(() => expect(stage.textContent).toContain(t('profile.error')));
    expect(reloads).toHaveLength(0);
    expect(r.storage.getItem(ACCOUNT_CACHE_KEY)).not.toBeNull();
  });

  it('deleting the account stops the loop, wipes the member\'s cache and every outbox key, clears the binding, then reloads', async () => {
    const r = accountRig();
    const { stage, reloads } = mount(r.client, r.wired);
    await vi.waitFor(() => expect(btn(stage, t('profile.delete'))).toBeTruthy());
    btn(stage, t('profile.delete')).click();
    (document.querySelector('.rl-confirm__yes') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(reloads).toHaveLength(1), { timeout: 3000 });
    expect(r.storage.getItem(ACCOUNT_CACHE_KEY)).toBeNull();
    expect(r.storage.getItem(outboxKey('T1'))).toBeNull();
    expect(r.storage.getItem(outboxKey('T2'))).toBeNull();
    expect(readBinding(r.storage)).toBeNull();
  });

  it('NB4: a sign-out that completes after the player left the profile still reloads', async () => {
    const release: { go: () => void } = { go: () => {} };
    const gate = new Promise<void>((r) => (release.go = r));
    const { stage, dispose, reloads } = mount(stub({ me: async () => signedIn() }), { signOut: async () => gate });
    await vi.waitFor(() => expect(btn(stage, t('profile.signOut'))).toBeTruthy());
    btn(stage, t('profile.signOut')).click();
    dispose();
    release.go();
    await vi.waitFor(() => expect(reloads).toHaveLength(1));
  });
});

describe('the history and the record (GH-1075 A3)', () => {
  afterEach(() => {
    setCatalogue('en', en);
    setPlaceOverlay(null);
  });
  const view = (over: Partial<MatchView> & { opponent: MatchView['opponent'] }): MatchView => ({
    code: 'ABCDE',
    startedAt: 1_700_000_000_000,
    endedAt: 1_700_000_600_000,
    map: 'tel_marum',
    matchup: 'kdf-v-sarim',
    winMode: null,
    kit: 'k',
    reason: 'annihilation',
    winnerSeat: 0,
    ticks: 100,
    agreed: true,
    seat: 0,
    side: 'kdf',
    ...over,
  });
  const answer = (matches: MatchView[], over: Partial<MatchesView> = {}): MatchesView => ({ matches, next: null, record: { won: 2, lost: 1, drawn: 0 }, ...over });
  const withMatches = (a: MatchesView | ((before?: string) => MatchesView), over: Partial<AccountClient> = {}) =>
    stub({
      me: async () => signedIn(),
      matches: async (before) => ({ ok: true, status: 200, body: typeof a === 'function' ? a(before) : a }),
      ...over,
    });
  const rows = (stage: HTMLElement): string[] => [...stage.querySelectorAll('.rl-profile__match')].map((x) => x.textContent ?? '');

  it('history_shows_guest_never_a_callsign', async () => {
    const stray = { callsign: 'ZZ-SENTINEL-CALL' }; // a server bug, simulated: on the match and on the opponent
    const guest = { ...view({ opponent: { kind: 'guest', ...stray } as MatchView['opponent'] }), ...stray } as MatchView;
    const { stage } = mount(withMatches(answer([guest])));
    await flush();
    expect(rows(stage)[0]).toContain(t('profile.history.guest'));
    expect(stage.textContent).not.toContain('ZZ-SENTINEL-CALL');
    expect(stage.innerHTML).not.toContain('ZZ-SENTINEL-CALL');
    setCatalogue('pseudo', en, pseudo);
    const again = mount(withMatches(answer([guest])));
    await flush();
    expect(rows(again.stage)[0]).toContain(pseudo(en['profile.history.guest']));
  });

  it('history_kinds', async () => {
    const { stage } = mount(
      withMatches(
        answer([
          view({ opponent: { kind: 'member', name: 'Dana', publicId: 'K7Q2M4XA' } }),
          view({ opponent: { kind: 'bot', model: null }, winnerSeat: 1 }),
          view({ opponent: { kind: 'deleted' }, winnerSeat: null }),
          view({ opponent: { kind: 'guest' }, agreed: false }),
        ])
      )
    );
    await flush();
    const r = rows(stage);
    expect(r[0]).toContain('Dana · K7Q2M4XA');
    expect(r[0]).toContain(t('profile.history.won'));
    expect(r[0]).toContain('Tel Marum');
    expect(r[0]).not.toContain(t('profile.history.unconfirmed'));
    expect(r[1]).toContain(t('profile.history.lost'));
    expect(r[1]).toContain(t('profile.history.bot'));
    expect(r[2]).toContain(t('profile.history.deleted'));
    expect(r[2]).toContain(t('profile.history.drawn'));
    expect(r[3]).toContain(t('profile.history.unconfirmed'));
  });

  it('history_map_names_follow_the_place_overlay (GH-1406): a translated map name, the English without one, the id for a map nobody lists', async () => {
    setPlaceOverlay({ maps: { tel_marum: 'Tertre de Marum' } });
    const { stage } = mount(
      withMatches(
        answer([
          view({ opponent: { kind: 'bot', model: null } }),
          view({ opponent: { kind: 'bot', model: null }, map: 'bir_tarsha' }),
          view({ opponent: { kind: 'bot', model: null }, map: 'retired_map' }),
        ])
      )
    );
    await flush();
    const r = rows(stage);
    expect(r[0]).toContain('Tertre de Marum');
    expect(r[0]).not.toContain('Tel Marum');
    expect(r[1]).toContain('Bir Tarsha');
    expect(r[2]).toContain('retired_map');
  });

  it('history_bot_models', async () => {
    const a = answer([
      view({ opponent: { kind: 'bot', model: { id: 'claude-haiku-5-5' } } }),
      view({ opponent: { kind: 'bot', model: { id: 'other', name: '<i>MyNet</i>' } } }),
      view({ opponent: { kind: 'bot', model: null } }),
    ]);
    setCatalogue('pseudo', en, pseudo);
    const { stage } = mount(withMatches(a));
    await flush();
    const r = rows(stage);
    expect(r[0]).toContain(t('bot.model.claude-haiku-5-5'));
    expect(r[1]).toContain('<i>MyNet</i>');
    expect(stage.querySelector('.rl-profile__match i')).toBeNull();
    expect(r[2]?.endsWith(t('profile.history.bot'))).toBe(true);
  });

  it('history_record_counts_everything', async () => {
    const { stage } = mount(withMatches(answer([view({ opponent: { kind: 'guest' } })], { record: { won: 7, lost: 3, drawn: 2 } })));
    await flush();
    const rec = stage.querySelector('.rl-profile__record');
    expect(rec?.getAttribute('aria-label')).toBe(t('profile.record', { won: 7, lost: 3, drawn: 2 }));
    expect([...(rec?.querySelectorAll('.rl-profile__tile-n') ?? [])].map((x) => x.textContent)).toEqual(['7', '3', '2']);
    expect([...(rec?.querySelectorAll('.rl-profile__tile-label') ?? [])].map((x) => x.textContent)).toEqual([t('profile.history.won'), t('profile.history.lost'), t('profile.history.drawn')]);
    expect(rec?.hasAttribute('hidden')).toBe(false);
  });

  it('show_record_toggle', async () => {
    const c = withMatches(answer([]));
    const { stage } = mount(c);
    await flush();
    const cb = stage.querySelector<HTMLInputElement>('.rl-profile__show-record input')!;
    cb.checked = true;
    cb.dispatchEvent(new Event('change'));
    await flush();
    expect(c.calls.filter((x) => x.startsWith('patch:'))).toEqual(['patch:{"showRecord":true}']);
    expect(cb.checked).toBe(true);

    const bad = withMatches(answer([]), { patchProfile: async () => ({ error: 'error', status: 500 }) });
    const m = mount(bad);
    await flush();
    const cb2 = m.stage.querySelector<HTMLInputElement>('.rl-profile__show-record input')!;
    cb2.checked = true;
    cb2.dispatchEvent(new Event('change'));
    await flush();
    expect(cb2.checked).toBe(false);
    expect(m.stage.querySelector('.rl-profile__status')?.textContent).toBe(t('profile.error'));
  });

  it('more_pages', async () => {
    const seen: (string | undefined)[] = [];
    const { stage } = mount(
      withMatches((before) => {
        seen.push(before);
        return before === undefined
          ? answer([view({ opponent: { kind: 'guest' } })], { next: '1731400000.K7Q2' })
          : answer([view({ opponent: { kind: 'deleted' } })], { next: null });
      })
    );
    await flush();
    expect(rows(stage)).toHaveLength(1);
    btn(stage, t('profile.history.more')).click();
    await flush();
    expect(seen).toEqual([undefined, '1731400000.K7Q2']);
    expect(rows(stage)).toHaveLength(2);
    expect(stage.querySelector<HTMLButtonElement>('.rl-profile__more')?.hidden).toBe(true);
  });
});

// GH-1075 G6: the profile screen follows the server's provider list.
describe('showProfile: Google sign-in (GH-1075 G6)', () => {
  const googleRow: IdentityView = { id: 'ident-g', provider: 'google', label: null, createdAt: 1, lastUsedDay: null };
  const buttons = (stage: HTMLElement): string[] => [...stage.querySelectorAll('button')].map((b) => b.textContent ?? '');
  const signedInWith = (identities: IdentityView[], fresh = true): MeResult => ({ ...(signedIn(identities) as Extract<MeResult, { kind: 'signedIn' }>), fresh });

  it('with providers [] a guest sees the closed line and no sign-in or sign-up button', async () => {
    const { stage } = mount(stub({ providers: async () => [] }));
    await flush();
    expect(stage.textContent).toContain(t('profile.signInClosed'));
    expect(stage.querySelectorAll('button')).toHaveLength(0);
    expect(stage.textContent).not.toContain(t('profile.signUpHint'));
  });

  it('with [google] a guest sees the Google buttons and no Steam button or Steam hint', async () => {
    const { stage } = mount(stub({ providers: async () => ['google'] }));
    await flush();
    expect(buttons(stage)).toEqual([t('profile.google.signUp'), t('profile.google.signIn')]);
    expect(buttons(stage).join(' ')).not.toContain('Steam');
    expect(stage.textContent).not.toContain(t('profile.signIn'));
    expect(stage.textContent).not.toContain(t('profile.signUp'));
    expect(stage.querySelector('img.rl-profile__g')?.getAttribute('src')).toBe('/brand/google-g.svg');
  });

  it('Google sign-up hides while the switch is closed; sign-in stays, with the closed line', async () => {
    const { stage } = mount(stub({ providers: async () => ['google'], open: async () => false }));
    await flush();
    expect(buttons(stage)).toEqual([t('profile.google.signIn')]);
    expect(stage.textContent).toContain(t('profile.signUpClosed'));
  });

  it('both buttons start google-login and navigate to the returned url', async () => {
    const starts: string[] = [];
    const { stage, navigated } = mount(stub({ providers: async () => ['google'], googleStart: async (p) => (starts.push(p), { url: 'https://accounts.example/x' }) }));
    await flush();
    btn(stage, t('profile.google.signUp')).click();
    await flush();
    btn(stage, t('profile.google.signIn')).click();
    await flush();
    expect(starts).toEqual(['google-login', 'google-login']);
    expect(navigated).toEqual(['https://accounts.example/x', 'https://accounts.example/x']);
  });

  it('a Google network failure says Google did not answer', async () => {
    const { stage } = mount(stub({ providers: async () => ['google'], googleStart: async () => ({ error: 'network', status: 0 }) }));
    await flush();
    btn(stage, t('profile.google.signIn')).click();
    await flush();
    expect(stage.querySelector('.rl-profile__status')?.textContent).toBe(t('profile.result.google'));
  });

  it('?google shows the Google buttons with the flag closed (providers [])', async () => {
    const { stage } = mount(stub({ providers: async () => [] }), { query: new URLSearchParams('google') });
    await flush();
    expect(buttons(stage)).toEqual([t('profile.google.signUp'), t('profile.google.signIn')]);
    expect(stage.textContent).not.toContain(t('profile.signInClosed'));
  });

  it('a signed-in member without Google gets Link Google (google-link); with Google they do not', async () => {
    const starts: string[] = [];
    const c = stub({ providers: async () => ['google'], me: async () => signedIn(), googleStart: async (p) => (starts.push(p), { url: 'https://accounts.example/l' }) });
    const { stage, navigated } = mount(c);
    await flush();
    btn(stage, t('profile.link.google')).click();
    await flush();
    expect(starts).toEqual(['google-link']);
    expect(navigated).toEqual(['https://accounts.example/l']);
    const held = mount(stub({ providers: async () => ['google'], me: async () => signedInWith([googleRow]) }));
    await flush();
    expect(buttons(held.stage)).not.toContain(t('profile.link.google'));
    expect(held.stage.textContent).toContain(t('profile.identity.google'));
  });

  it('Link Steam shows only when steam is listed', async () => {
    const off = mount(stub({ providers: async () => ['google'], me: async () => signedInWith([googleRow]) }));
    await flush();
    expect(buttons(off.stage)).not.toContain(t('profile.link.steam'));
    const on = mount(stub({ providers: async () => ['google', 'steam'], me: async () => signedInWith([googleRow]) }));
    await flush();
    expect(buttons(on.stage)).toContain(t('profile.link.steam'));
  });

  it('a stale session asks for the fresh sign-in before linking, and the button uses the held provider (Google first)', async () => {
    const starts: string[] = [];
    const stale = mount(stub({ providers: async () => ['google'], me: async () => signedInWith([steam], false), googleStart: async (p) => (starts.push('nolink:' + p), { url: 'x' }) }));
    await flush();
    btn(stale.stage, t('profile.link.google')).click();
    await flush();
    expect(starts).toEqual([]); // no google-link was started on a stale session
    expect(stale.stage.querySelector('.rl-profile__status')?.textContent).toBe(t('profile.reauth'));
    // Remove on a stale session: the server's reauth shows the line and the button.
    const two = mount(stub({ providers: async () => ['google', 'steam'], me: async () => signedInWith([steam, googleRow]), deleteIdentity: async () => ({ error: 'reauth', status: 403 }), googleStart: async (p) => (starts.push(p), { url: 'https://accounts.example/r' }) }));
    await flush();
    [...two.stage.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === t('profile.identity.remove'))?.click();
    await flush();
    btn(two.stage, t('profile.reauth.action')).click();
    await flush();
    expect(starts).toEqual(['google-login']);
  });

  it('the server answering reauth to google-link shows the reauth line and button', async () => {
    const c = stub({ providers: async () => ['google'], me: async () => signedIn(), googleStart: async () => ({ error: 'reauth', status: 403 }) });
    const { stage } = mount(c);
    await flush();
    btn(stage, t('profile.link.google')).click();
    await flush();
    expect(stage.querySelector('.rl-profile__status')?.textContent).toBe(t('profile.reauth'));
    expect(stage.querySelector('.rl-profile__reauth')).not.toBeNull();
  });

  it('p selects wording only: linked and taken, and an unknown p falls back to neutral text', async () => {
    const say = async (q: string): Promise<string> => {
      const { stage, dispose } = mount(stub(), { query: new URLSearchParams(q) });
      await flush();
      const text = stage.querySelector('.rl-profile__status')?.textContent ?? '';
      dispose();
      return text;
    };
    expect(await say('r=linked&p=google')).toBe('Google is linked.');
    expect(await say('r=linked&p=steam')).toBe('Steam is linked.');
    expect(await say('r=linked&p=bogus')).toBe(t('profile.result.linked'));
    expect(await say('r=linked')).toBe(t('profile.result.linked'));
    expect(await say('r=taken&p=google')).toBe(t('profile.result.taken.google'));
    expect(await say('r=google&p=google')).toBe(t('profile.result.google'));
    expect(await say('r=already&p=google')).toBe(t('profile.result.already'));
    // The same screen either way: p changed no button.
    const a = mount(stub({ providers: async () => ['google'] }), { query: new URLSearchParams('r=taken&p=google') });
    const b = mount(stub({ providers: async () => ['google'] }), { query: new URLSearchParams('r=taken&p=steam') });
    await flush();
    expect(buttons(a.stage)).toEqual(buttons(b.stage));
  });

  it('the taken text names no owner', () => {
    for (const key of ['profile.result.taken', 'profile.result.taken.google', 'profile.result.taken.steam']) {
      expect(t(key)).not.toContain('{');
      expect(t(key)).toMatch(/another player\.$/);
    }
  });

  it('a sub sentinel never reaches the page (A1-10): a Google row, a stray field, and the return query', async () => {
    const SENTINEL = '118273645500991234567';
    const leaky = { ...googleRow, steamId: SENTINEL, subject: SENTINEL, sub: SENTINEL } as IdentityView;
    const { stage } = mount(stub({ providers: async () => ['google'], me: async () => signedInWith([leaky, steam]) }), { query: new URLSearchParams(`r=taken&p=google&sub=${SENTINEL}&subject=${SENTINEL}`) });
    await flush();
    expect(stage.textContent).toContain(t('profile.identity.google'));
    expect(stage.innerHTML).not.toContain(SENTINEL);
  });

  it('an account switch after sign-in is made visible; the same account is not', async () => {
    const bound = (publicId: string) => memStore({ [ACCOUNT_BINDING_KEY]: JSON.stringify({ version: 1, publicId }) });
    const other = mount(stub({ me: async () => signedIn() }), { query: new URLSearchParams('r=ok&p=google') }, bound('ZZZZ9999'));
    await flush();
    expect(other.stage.querySelector('.rl-profile__status')?.textContent).toBe(t('profile.result.switched', { name: 'Ilan' }));
    const same = mount(stub({ me: async () => signedIn() }), { query: new URLSearchParams('r=ok&p=google') }, bound('ABCD2345'));
    await flush();
    expect(same.stage.querySelector('.rl-profile__status')?.textContent).toBe(t('profile.result.ok'));
    const fresh = mount(stub({ me: async () => signedIn() }), { query: new URLSearchParams('r=ok&p=google') }, memStore());
    await flush();
    expect(fresh.stage.querySelector('.rl-profile__status')?.textContent).toBe(t('profile.result.ok'));
  });
});

// GH-1075 P6: the avatar sheet is mounted on document.body, so the screen's disposer owns it.
describe('showProfile: the avatar sheet (GH-1075 P6)', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });
  const openSheet = async (c: ReturnType<typeof stub>) => {
    const m = mount(c);
    await flush();
    btn(m.stage, t('profile.avatar.change')).click();
    await vi.waitFor(() => expect(document.body.querySelector('.rl-avatar-picker')).not.toBeNull());
    return m;
  };

  it('Change avatar opens the sheet once; Save sends {avatar} through PATCH profile and redraws the avatar', async () => {
    const c = stub({ me: async () => signedIn() });
    const m = await openSheet(c);
    btn(m.stage, t('profile.avatar.change')).click(); // a second click opens nothing more
    await flush();
    expect(document.body.querySelectorAll('.rl-avatar-picker')).toHaveLength(1);
    (document.body.querySelector('[data-preset="crest-wave"]') as HTMLButtonElement).click();
    (document.body.querySelector('.rl-avatar-picker__save') as HTMLButtonElement).click();
    await flush();
    expect(c.calls.filter((x) => x.startsWith('patch:'))).toEqual(['patch:{"avatar":"crest-wave"}']);
    expect(document.body.querySelector('.rl-avatar-picker')).toBeNull();
    expect(m.stage.querySelector('.rl-profile__avatar .rl-avatar')?.getAttribute('data-avatar')).toBe('crest-wave');
  });

  it('disposing the screen with the sheet open removes it from the body', async () => {
    const m = await openSheet(stub({ me: async () => signedIn() }));
    m.dispose();
    expect(document.body.querySelector('.rl-avatar-picker')).toBeNull();
  });

  // Falsification audit (GH-1075): the "second click opens nothing more" line above waits only six microtasks, which a
  // lazy import() has not finished by, so it cannot see a second sheet that opens later. These wait on a timer.
  const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 40));

  it('a second Change avatar click while the sheet is open opens no second sheet, even after the lazy import settles', async () => {
    const m = await openSheet(stub({ me: async () => signedIn() }));
    btn(m.stage, t('profile.avatar.change')).click();
    await settle();
    expect(document.body.querySelectorAll('.rl-avatar-picker')).toHaveLength(1);
  });

  it('the sheet can be opened again after it was closed', async () => {
    const m = await openSheet(stub({ me: async () => signedIn() }));
    (document.body.querySelector('.rl-avatar-picker__cancel') as HTMLButtonElement).click();
    expect(document.body.querySelector('.rl-avatar-picker')).toBeNull();
    btn(m.stage, t('profile.avatar.change')).click();
    await vi.waitFor(() => expect(document.body.querySelector('.rl-avatar-picker')).not.toBeNull());
    expect(document.body.querySelectorAll('.rl-avatar-picker')).toHaveLength(1);
  });

  it('Use my default, then Save, redraws the member\'s derived default crest as not chosen', async () => {
    const c = stub({ me: async () => signedIn() });
    const m = await openSheet(c);
    (document.body.querySelector('[data-preset="crest-wave"]') as HTMLButtonElement).click();
    (document.body.querySelector('.rl-avatar-picker__save') as HTMLButtonElement).click();
    await flush();
    expect(m.stage.querySelector('.rl-profile__avatar .rl-avatar')?.getAttribute('data-avatar')).toBe('crest-wave');
    btn(m.stage, t('profile.avatar.change')).click();
    await vi.waitFor(() => expect(document.body.querySelector('.rl-avatar-picker')).not.toBeNull());
    (document.body.querySelector('.rl-avatar-picker__default') as HTMLButtonElement).click();
    (document.body.querySelector('.rl-avatar-picker__save') as HTMLButtonElement).click();
    await flush();
    expect(c.calls.filter((x) => x.startsWith('patch:'))).toEqual(['patch:{"avatar":"crest-wave"}', 'patch:{"avatar":null}']);
    expect(m.stage.querySelector('.rl-profile__avatar .rl-avatar')?.getAttribute('data-avatar')).toBe(defaultAvatar('ABCD2345'));
    // still "not chosen": opening the sheet again and saving untouched sends null, not the default crest's id
    btn(m.stage, t('profile.avatar.change')).click();
    await vi.waitFor(() => expect(document.body.querySelector('.rl-avatar-picker')).not.toBeNull());
    (document.body.querySelector('.rl-avatar-picker__save') as HTMLButtonElement).click();
    await flush();
    // The whole sequence, not the last element: the earlier null is already the last one before this Save, so `.pop()` alone passes
    // when this Save sends nothing.
    expect(c.calls.filter((x) => x.startsWith('patch:'))).toEqual(['patch:{"avatar":"crest-wave"}', 'patch:{"avatar":null}', 'patch:{"avatar":null}']);
  });

  it('a click that is still loading the sheet when the screen is disposed opens nothing', async () => {
    const m = mount(stub({ me: async () => signedIn() }));
    await flush();
    btn(m.stage, t('profile.avatar.change')).click();
    m.dispose();
    await new Promise((r) => setTimeout(r, 50));
    expect(document.body.querySelector('.rl-avatar-picker')).toBeNull();
  });
});

// GH-1075 P7: the redesigned layout, two columns of cards.
describe('showProfile: the redesigned layout (GH-1075 P7)', () => {
  const titles = (root: ParentNode): string[] => [...root.querySelectorAll('.rl-page-card__title')].map((x) => x.textContent ?? '');
  const named = (c: ReturnType<typeof stub>) => mount(c);

  it('signed in: header, record, history on the left; sign-in, data and the danger zone on the right, in that order', async () => {
    const { stage } = named(stub({ me: async () => signedIn() }));
    await flush();
    const main = stage.querySelector('.rl-page-cols__col--main') as HTMLElement;
    const side = stage.querySelector('.rl-page-cols__col--side') as HTMLElement;
    expect([...main.children].map((x) => x.className.replace('rl-page-card ', ''))).toEqual(['rl-profile__card--head', 'rl-profile__card--record', 'rl-profile__card--history']);
    expect(titles(main)).toEqual([t('profile.section.record'), t('profile.history.title')]);
    expect(titles(side)).toEqual([t('profile.section.signIn'), t('profile.section.data'), t('profile.section.danger')]);
    expect(main.nextElementSibling).toBe(side);
  });

  // GH-1510: the card builder moved to ui/page-card.ts and is shared with Settings, so the profile pins its own
  // heading level here rather than leaning on settings-panel.test.ts to notice a change.
  it('every card title is an <h2>, the first child of its <section> card', async () => {
    const { stage } = named(stub({ me: async () => signedIn() }));
    await flush();
    const heads = [...stage.querySelectorAll('.rl-page-card__title')];
    expect(heads).toHaveLength(5);
    for (const h of heads) {
      expect(h.tagName).toBe('H2');
      expect(h.parentElement?.tagName).toBe('SECTION');
      expect(h.parentElement?.classList.contains('rl-page-card')).toBe(true);
      expect(h.parentElement?.firstElementChild).toBe(h);
    }
  });

  it('the header card shows the avatar, the name, the Player ID and the month the member joined', async () => {
    const me = { ...(signedIn() as Extract<MeResult, { kind: 'signedIn' }>), createdDay: 20_000 }; // 4 Oct 2024
    const { stage } = named(stub({ me: async () => me }));
    await flush();
    const head = stage.querySelector('.rl-profile__card--head') as HTMLElement;
    expect(head.querySelector('img.rl-avatar__img')?.getAttribute('src')).toBe('/ui/avatars/crests/crest-chevrons.svg');
    expect(head.querySelector<HTMLInputElement>('input[type=text]')?.value).toBe('Ilan');
    expect(head.querySelector('.rl-profile__public-id')?.textContent).toBe(t('profile.publicId', { id: 'ABCD2345' }));
    expect(head.querySelector('.rl-profile__since')?.textContent).toBe(t('profile.memberSince', { date: 'October 2024' }));
  });

  it('Copy writes the Player ID to the clipboard and says Copied', async () => {
    const written: string[] = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (s: string) => void written.push(s) } });
    const { stage } = named(stub({ me: async () => signedIn() }));
    await flush();
    btn(stage, t('profile.copyId')).click();
    await flush();
    expect(written).toEqual(['ABCD2345']);
    expect(btn(stage, t('profile.copied'))).toBeTruthy();
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
  });

  it('has exactly ONE Download button, and it is in the Your data card, not the danger zone', async () => {
    const { stage } = named(stub({ me: async () => signedIn() }));
    await flush();
    const downloads = [...stage.querySelectorAll('button')].filter((b) => b.textContent === t('profile.export'));
    expect(downloads).toHaveLength(1);
    expect(downloads[0]?.closest('.rl-profile__card--data')).not.toBeNull();
    expect(stage.querySelector('.rl-profile__card--danger')?.querySelector('button')?.textContent).toBe(t('profile.delete'));
    expect(stage.querySelector('.rl-profile__card--danger')?.contains(downloads[0] ?? null)).toBe(false);
  });

  it('each way to sign in shows its state: Linked, or Paused when the server has switched that provider off', async () => {
    const google: IdentityView = { id: 'ident-g', provider: 'google', label: null, createdAt: 1, lastUsedDay: null };
    const { stage } = named(stub({ me: async () => signedIn([steam, google]), providers: async () => ['google'] }));
    await flush();
    const states = [...stage.querySelectorAll('.rl-profile__identity')].map((li) => li.querySelector('.rl-profile__identity-state')?.textContent);
    expect(states).toEqual([t('profile.identity.paused'), t('profile.identity.linked')]);
  });

  it('the guest card: the mark, the headline, three perks and the sign-in buttons', async () => {
    const { stage } = named(stub({ providers: async () => ['google'] }));
    await flush();
    const g = stage.querySelector('.rl-profile__guest') as HTMLElement;
    expect(g.querySelector('[data-avatar="guest"]')).not.toBeNull();
    expect(g.querySelector('.rl-profile__guest-headline')?.textContent).toBe(t('profile.guest.headline'));
    expect(g.querySelectorAll('.rl-profile__perks li')).toHaveLength(3);
    expect(stage.querySelector('.rl-page-cols')).toBeNull();
  });

  it('closed, signed-out and deleted states keep the guest card; the line sits above it', async () => {
    const closed = named(stub({ providers: async () => [] }));
    await flush();
    expect(closed.stage.querySelector('.rl-profile__guest .rl-profile__closed')?.textContent).toBe(t('profile.signInClosed'));
    expect(closed.stage.querySelector('.rl-profile__guest-headline')).not.toBeNull();
    for (const [gone, text] of [['unknown', 'profile.signedOut'], ['deleted', 'profile.deleted']] as const) {
      const store = memStore({ [ACCOUNT_BINDING_KEY]: JSON.stringify({ version: 1, publicId: 'ABCD2345' }) });
      const m = mount(stub({ gone: async () => gone }), {}, store);
      await vi.waitFor(() => expect(m.stage.textContent).toContain(t(text)));
      const card = m.stage.querySelector('.rl-profile__guest');
      expect(card).not.toBeNull();
      expect(card?.previousElementSibling?.textContent).toBe(t(text));
    }
  });

  it('?pseudo=1 brackets every chrome label on both the signed-in page and the guest card', async () => {
    setCatalogue('pseudo', en, pseudo);
    try {
      const a = named(stub({ me: async () => signedIn() }));
      await flush();
      const g = named(stub({ providers: async () => ['google'] }));
      await flush();
      for (const root of [a.stage, g.stage]) {
        const chrome = [
          ...root.querySelectorAll('button'),
          ...root.querySelectorAll('.rl-page-card__title, .rl-profile__guest-headline, .rl-profile__perks li, .rl-profile__tile-label, .rl-profile__identity-state, .rl-profile__since, .rl-profile__show-record, label'),
        ].map((x) => x.textContent ?? '');
        expect(chrome.length).toBeGreaterThan(5);
        // The display name and the Player ID are data and never go through t(); everything else is bracketed.
        for (const text of chrome) expect(text, text).toMatch(/^⟦.*⟧$|^$/);
      }
    } finally {
      setCatalogue('en', en);
    }
  });
});

describe('the Roar coins card (GH-1370 C3)', () => {
  const coinSrc = (size: number): string => `/ui/roar_coin/roar_coin_${size}.png`;
  const walletOf = (free: number, paid: number) => {
    const store = memoryLedgerStore();
    const w = store.readRoar();
    store.writeRoar({ ...w, coins: { free, paid } });
    return store;
  };
  const coinsDep = (store: ReturnType<typeof memoryLedgerStore>, onAccount: boolean): NonNullable<ProfileDeps['coins']> => ({
    read: () => store.readRoar(),
    onAccount,
    available: true,
    coinSrc,
  });
  const card = (stage: HTMLElement): HTMLElement | null => stage.querySelector('.rl-profile__card--coins');

  afterEach(() => {
    document.body.replaceChildren();
  });

  it('shows the same number as the Stores for the same store state', async () => {
    const store = walletOf(300, 0);
    const { stage } = mount(stub({ me: async () => signedIn() }), { coins: coinsDep(store, true) });
    await flush();
    const host = document.createElement('div');
    document.body.appendChild(host);
    showStores(host, { units: [], ledger: {}, credits: 0, owned: {}, coinSrc, missionName: () => undefined, wallet: { coins: spendable(store.readRoar()), receipts: [] } });
    const stores = host.querySelector('.rl-stores__wallet-n')?.textContent;
    expect(stores).toBe('300');
    expect(card(stage)?.querySelector('.rl-profile__coins-n')?.textContent).toBe(stores);
  });

  it('is the second card of the main column, under the header', async () => {
    const { stage } = mount(stub({ me: async () => signedIn() }), { coins: coinsDep(walletOf(5, 0), true) });
    await flush();
    const kids = [...(stage.querySelector('.rl-page-cols__col--main')?.children ?? [])];
    expect(kids[0]?.classList.contains('rl-profile__card--head')).toBe(true);
    expect(kids[1]).toBe(card(stage));
  });

  it('is not drawn for a signed-out guest', async () => {
    const { stage } = mount(stub(), { coins: coinsDep(walletOf(340, 0), false) });
    await flush();
    expect(card(stage)).toBeNull();
    expect(stage.querySelector('.rl-profile__coins-n')).toBeNull();
  });

  it('reads "On this device" when the store is not the account store, "On your account" when it is', async () => {
    const a = mount(stub({ me: async () => signedIn() }), { coins: coinsDep(walletOf(10, 0), false) });
    await flush();
    expect(card(a.stage)?.textContent).toContain(t('profile.coins.device'));
    expect(card(a.stage)?.textContent).not.toContain(t('profile.coins.account'));
    const b = mount(stub({ me: async () => signedIn() }), { coins: coinsDep(walletOf(10, 0), true) });
    await flush();
    expect(card(b.stage)?.textContent).toContain(t('profile.coins.account'));
  });

  it('draws the account history in the card (C4): rows from client.coins, headed on an unclaimed device', async () => {
    const asked: (string | undefined)[] = [];
    const client = stub({
      me: async () => signedIn(),
      coins: async (b) => (asked.push(b), { ok: true as const, status: 200 as const, body: { rows: [{ at: 1_700_000_000_000, delta: 10, what: { kind: 'earn' as const, source: 'welcome' } }], next: null } }),
    });
    const a = mount(client, { coins: coinsDep(walletOf(10, 0), false) });
    await flush();
    expect(asked).toEqual([undefined]);
    expect(card(a.stage)?.querySelector('.rl-profile__coin-main')?.textContent).toBe(t('profile.coins.row.welcome'));
    expect(card(a.stage)?.textContent).toContain(t('profile.coins.history'));
    const b = mount(client, { coins: coinsDep(walletOf(10, 0), true) });
    await flush();
    expect(card(b.stage)?.textContent).not.toContain(t('profile.coins.history'));
  });

  it('says what to do at a zero balance, and that the wallet is unavailable when it is', async () => {
    const zero = mount(stub({ me: async () => signedIn() }), { coins: coinsDep(walletOf(0, 0), true) });
    await flush();
    expect(card(zero.stage)?.textContent).toContain(t('profile.coins.empty'));
    const off = mount(stub({ me: async () => signedIn() }), { coins: { ...coinsDep(walletOf(0, 0), false), available: false } });
    await flush();
    expect(card(off.stage)?.textContent).toContain(t('profile.coins.offline'));
    expect(card(off.stage)?.querySelector('.rl-profile__coins-note')?.textContent).toBe(t('profile.coins.offline'));
  });
});

describe('GH-2488: a failure on the profile leaves its controls usable', () => {
  /** Unhandled rejections seen while a test runs: each test below asserts there were none. */
  function watchRejections(): { seen: unknown[]; stop: () => void } {
    const seen: unknown[] = [];
    const on = (e: unknown): void => void seen.push(e);
    process.on('unhandledRejection', on);
    return { seen, stop: () => void process.off('unhandledRejection', on) };
  }
  const settle = async (ms: number): Promise<void> => {
    await new Promise((res) => setTimeout(res, ms));
    await flush();
  };

  it('a claim answered 200 with a non-JSON body (body null) shows the claim error and re-enables Move', async () => {
    const w = watchRejections();
    try {
      const storage = memStore();
      const guest = memoryLedgerStore({ [LEDGER_KEY]: JSON.stringify({ 'campaign.completed_missions': ['m1'] }) });
      storage.setItem(ACCOUNT_BINDING_KEY, JSON.stringify({ version: 1, publicId: 'ABCD2345' }));
      let claims = 0;
      const client = stub({ me: async () => signedIn(), claim: async () => (claims++, { ok: true as const, status: 200 as const, body: null as never }) });
      const { stage } = mount(client, { claim: { guest, download: () => undefined, onClaimed: () => undefined, now: () => 42 } }, storage);
      await flush();
      btn(stage, t('account.claim.move')).click();
      for (let i = 0; i < 100 && (stage.querySelector('.rl-profile__claim-state')?.textContent ?? '') !== t('account.claim.error'); i++) await settle(5);
      await settle(20);
      const state = stage.querySelector('.rl-profile__claim-state') as HTMLElement;
      expect(claims).toBe(1);
      expect(state.textContent).toBe(t('account.claim.error'));
      expect(state.classList.contains('rl-bad')).toBe(true);
      const move = btn(stage, t('account.claim.retry'));
      expect(move.disabled).toBe(false);
      // Not now follows the failed verdict: the claim was marked in flight before the answer threw, so it is held.
      expect(readClaiming(storage)).not.toBeNull();
      expect(btn(stage, t('account.claim.notNow')).disabled).toBe(true);
      move.click();
      for (let i = 0; i < 100 && claims < 2; i++) await settle(5);
      expect(claims).toBe(2);
      expect(w.seen).toEqual([]);
    } finally {
      w.stop();
    }
  });

  it('a claim that throws before anything is marked in flight shows the claim error and leaves Not now free', async () => {
    const w = watchRejections();
    try {
      const storage = memStore();
      const guest = memoryLedgerStore({ [LEDGER_KEY]: JSON.stringify({ 'campaign.completed_missions': ['m1'] }) });
      storage.setItem(ACCOUNT_BINDING_KEY, JSON.stringify({ version: 1, publicId: 'ABCD2345' }));
      const { stage } = mount(stub({ me: async () => signedIn() }), { claim: { guest, download: () => undefined, onClaimed: () => undefined, now: () => 42 } }, storage);
      await flush();
      // Only once the panel is up: the claim's own build then throws, before beginClaim marks anything.
      guest.snapshotCampaign = () => {
        throw new Error('snapshot refused');
      };
      btn(stage, t('account.claim.move')).click();
      await settle(20);
      expect(stage.querySelector('.rl-profile__claim-state')?.textContent).toBe(t('account.claim.error'));
      expect(readClaiming(storage)).toBeNull();
      expect(btn(stage, t('account.claim.retry')).disabled).toBe(false);
      expect(btn(stage, t('account.claim.notNow')).disabled).toBe(false);
      expect(w.seen).toEqual([]);
    } finally {
      w.stop();
    }
  });

  it('an avatar picker that fails to load (twice: importWithRetry) shows the profile error, and the button still works', async () => {
    const w = watchRejections();
    try {
      let loads = 0;
      const { stage } = mount(stub({ me: async () => signedIn() }), { loadAvatarPicker: () => (loads++, Promise.reject(new Error('chunk gone'))) });
      await flush();
      const change = btn(stage, t('profile.avatar.change'));
      change.click();
      await settle(500); // importWithRetry waits 400 ms before its second try
      expect(loads).toBe(2);
      expect(stage.querySelector('.rl-profile__status')?.textContent).toBe(t('profile.error'));
      expect(stage.querySelector('.rl-profile__status')?.classList.contains('rl-bad')).toBe(true);
      expect(document.body.querySelector('.rl-avatar-picker')).toBeNull();
      expect(change.disabled).toBe(false);
      change.click();
      await settle(500);
      expect(loads).toBe(4);
      expect(w.seen).toEqual([]);
    } finally {
      w.stop();
    }
  });

  it('a match history answered 200 with body null is shown as a failure, not a throw', async () => {
    const w = watchRejections();
    try {
      const { stage } = mount(stub({ me: async () => signedIn(), matches: async () => ({ ok: true as const, status: 200 as const, body: null as never }) }));
      await settle(5);
      expect(stage.querySelector('.rl-profile__status')?.textContent).toBe(t('profile.error'));
      expect(stage.querySelector('.rl-profile__status')?.classList.contains('rl-bad')).toBe(true);
      expect(stage.querySelectorAll('.rl-profile__match')).toHaveLength(0);
      expect((stage.querySelector('.rl-profile__more') as HTMLButtonElement).disabled).toBe(false);
      expect(w.seen).toEqual([]);
    } finally {
      w.stop();
    }
  });

  it('a match history answered 200 without a record, or without a matches array, is a failure too', async () => {
    const w = watchRejections();
    try {
      for (const body of [{ record: { won: 1, lost: 0, drawn: 0 }, next: null }, { matches: [], next: null }]) {
        document.body.replaceChildren();
        const { stage } = mount(stub({ me: async () => signedIn(), matches: async () => ({ ok: true as const, status: 200 as const, body: body as never }) }));
        await settle(5);
        expect(stage.querySelector('.rl-profile__status')?.textContent, JSON.stringify(body)).toBe(t('profile.error'));
      }
      expect(w.seen).toEqual([]);
    } finally {
      w.stop();
    }
  });
});
