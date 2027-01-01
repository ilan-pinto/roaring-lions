/** GH-1075 A1 task 1.10: the privacy page for what accounts store. */
import { describe, expect, it } from 'vitest';
import worker from './index';
import { PRIVACY_CONTACT, PRIVACY_MIN_AGE, PRIVACY_UPDATED, handlePrivacy, privacyValues, renderPrivacy } from './privacy-page';
import type { Env } from './d1';
import { STAT_KEEP_MS } from './stat-day';

const GET = (): Request => new Request('https://game.example.workers.dev/privacy');
const fixtureValues = { contact: 'fixture-contact', minAge: 15 };

describe('the privacy page', () => {
  it('the page names what A1 stores', () => {
    const html = renderPrivacy(fixtureValues);
    for (const m of ['SteamID64', 'SteamID', 'display name', 'Player ID', 'session', 'last signed in', 'sign-in challenge', 'keyed hash', 'Cloudflare', '36 months', '90 days', 'Download my data', 'Delete my account', 'anonymous', '?notrack', '15', 'fixture-contact']) {
      expect(html, m).toContain(m);
    }
  });

  it('GH-2901: rate limiting says an IPv6 address is hashed on its network, so a reader knows every address in it counts as one', () => {
    const html = renderPrivacy(fixtureValues);
    expect(html).toContain("For an IPv6 address it is a hash of the address's network (its first half), so every address in that network counts as one.");
  });

  it('A2-32 names_the_a2_data: the coin journal, the save slots, the device id and 30 days', () => {
    const html = renderPrivacy(fixtureValues);
    for (const m of ['coin journal', 'save slots', 'device id', '30 days']) expect(html, m).toContain(m);
    // '30 days' is also the session rule below, so the request-log item is pinned by its own words.
    expect(html).toContain('For 30 days, a log of recent requests');
    expect(html).not.toContain('An empty coin wallet');
  });

  // GH-1410 (approved by the lead, 15 Nov): the lines for client_error, perf_sample and boot, as the privacy review corrected them and the ruling set the retention.
  it('names the anonymous usage, crash and performance reports: what is sent, what is not, the ID, the tester label, retention, and how to turn it off', () => {
    const html = renderPrivacy(fixtureValues);
    const section = html.split('Anonymous usage, crash and performance reports')[1]?.split('<h2>')[0] ?? '';
    for (const m of [
      'sent with every report', // the ID leaves the browser: it is not "stays in this browser" alone
      'that label is sent with every report too', // a tester carries a name, and it rides every event
      'size of your window', 'game build', 'time of each event', 'graphics backend', // the envelope and the session
      'kinds of orders you give', 'brigade credits, purchases and upgrades', // what "how you do" means
      'frame times', 'family of your graphics card', 'how long the game took to start',
      'No email, IP address or browser user agent',
      'can hold fragments of what the game was handling', // crash text is heuristic
      'deleted about 180 days after it was last seen', 'after about 180 days without play', // reports AND the per-ID summary, from the last time the ID was seen
      'Settings, under Privacy', '?notrack', 'Do Not Track', 'Global Privacy Control', '?telemetry',
    ]) {
      expect(section, m).toContain(m);
    }
    // The draft must not claim what the review found false.
    expect(section).not.toContain('no name');
    expect(section).not.toContain('stays in this browser.');
    expect(section).not.toContain('kept for 180 days.');
    expect(section).not.toContain('not aged out'); // the summaries ARE aged out now (`purgePlayers`)
  });

  // GH-3004 (approved by the lead, 23 Dec): the daily counts, word for word, and their 180 days under "For how long".
  it('names the daily counts over all players together: what they hold, that they hold no ID, and that they outlive the reports', () => {
    const html = renderPrivacy(fixtureValues);
    const section = html.split('Anonymous usage, crash and performance reports')[1]?.split('<h2>')[0] ?? '';
    expect(section).toContain(
      '<li>We also keep daily counts over all players together: time played, missions started and won, the units and orders used, crashes, and the graphics-card families seen. They hold no ID, name or label. They are kept for 180 days and are not removed when the reports they were counted from are deleted.</li>'
    );
    // After the line on what is deleted with an ID, which the counts are the exception to; before how to turn reports off.
    expect(section.indexOf('We also keep daily counts')).toBeGreaterThan(section.indexOf('after about 180 days without play'));
    expect(section.indexOf('We also keep daily counts')).toBeLessThan(section.indexOf('Turn the reports off'));
    const howLong = html.split('<h2>For how long</h2>')[1]?.split('<h2>')[0] ?? '';
    expect(howLong).toContain('<li>The daily counts over all players together are kept for 180 days.</li>');
    expect(STAT_KEEP_MS).toBe(180 * 86_400_000); // the 180 days the page says are the ones the daily clean-up keeps
  });

  it('the older Play statistics section lists the Settings switch among the opt-outs', () => {
    const html = renderPrivacy(fixtureValues);
    const stats = html.split('<h2>Play statistics</h2>')[1]?.split('<h2>')[0] ?? '';
    expect(stats).toContain('Settings, under Privacy');
    for (const m of ['?notrack', 'Global Privacy Control', 'Do Not Track']) expect(stats, m).toContain(m);
  });

  it('A3-9 names_the_a3_data: versus records, a guest opponent never stored, the declared bot model', () => {
    const html = renderPrivacy(fixtureValues);
    for (const m of ['versus', 'guest', 'never stored', 'declared']) expect(html.toLowerCase(), m).toContain(m);
    expect(html).toContain('Versus matches you play while signed in');
  });

  it('the guest sentence does not deny the anonymous data the page goes on to list (A1 follow-up 5)', () => {
    const html = renderPrivacy(fixtureValues);
    expect(html).not.toContain('stores nothing about you');
    expect(html).toContain('no personal details');
  });

  it('it never promises what is not true', () => {
    const html = renderPrivacy(fixtureValues);
    expect(html).not.toContain('email address we store');
    const never = html.split('What is never stored')[1]?.split('</ul>')[0] ?? '';
    expect(never).toContain('IP address');
  });

  it('G7 names Google, what is not asked, and the third-party-access line', () => {
    const html = renderPrivacy(fixtureValues);
    for (const m of ['Google', 'do not ask Google for your email', "third-party access page", 'We hold no Google token', '"openid" scope only', 'SteamID', 'Sign-in through Steam is paused']) expect(html, m).toContain(m);
    const never = html.split('What is never stored')[1]?.split('</ul>')[0] ?? '';
    expect(never).toContain('Google email address, name and profile picture');
    expect(PRIVACY_UPDATED).toBe('2027-01-01');   // GH-2877: the queue lock paragraph; GH-2901: the IPv6 sentence; GH-2249: the report and chat bullets; GH-3004: the daily counts; GH-2250: the day of a first missed match
  });

  // GH-1680 C3 (HOLD FOR LEAD: copy): victories write the credit journal and a per-day count of the credits granted.
  it('names the credit data: the balance, the credit journal, the mission and its start, and the day count', () => {
    const html = renderPrivacy(fixtureValues);
    const signedIn = html.split('What is stored for a signed-in player')[1]?.split('<h2>')[0] ?? '';
    for (const m of ['Brigade credits: the balance', 'the credit journal', 'each mission won and when it was started', 'how many credits were earned today', 'deleted after two days']) expect(signedIn, m).toContain(m);
  });

  it('GH-695 D14 names_the_admin_view: what the team sees, the logging, the export, and no provider number', () => {
    const html = renderPrivacy(fixtureValues);
    const team = html.split('What the team can see')[1]?.split('<h2>')[0] ?? '';
    for (const m of ['can view your display name, Player ID, balances and their history', 'can correct your coin or credit balance', 'Every view and every change is logged with the reason', 'the change appears in your export', 'never includes your Google or Steam account number', 'A log of views is kept for 180 days']) expect(team, m).toContain(m);
  });

  it('GH-2877 names_the_queue_lock: what is kept, that it is a keyed hash, its term, that it outlives a deletion, and the report', () => {
    const html = renderPrivacy(fixtureValues);
    const queue = html.split('Public matches, reports and queue locks')[1]?.split('<h2>')[0] ?? '';
    for (const m of [
      'a record of each public room made for you (a keyed hash of your account', 'until shortly after the end of that day (UTC)', 'Your connecting address is not written down with them', 'and for up to two hours a cooldown after a declined or abandoned offer',
      'The day on which you first miss a match is kept in the same way, until shortly after the end of that day (UTC).',
      'You can report another member', 'nothing that names you', 'never posted to GitHub', 'after 180 days the reported Player ID, the messages and your note are removed',
      // GH-2249: the chat's lines, and that chat is kept nowhere else.
      'the room\'s last messages as your game received them', 'at most ten, yours included', 'unchecked',
      'a room relays them and keeps none', 'Your block list stays in this browser and is never sent',
      'lock their sign-in identity out of the public queue', '30 days for a first lock', 'no longer than 365',
      'a keyed hash of the sign-in identity', 'a secret only the server holds', 'even if the account is deleted', 'within two days after its term ends',
      'A started-count row is kept', 'a keyed hash, a number and the day your last public match started, kept for up to 180 days', 'the passkey\'s identifier',
    ]) expect(queue, m).toContain(m);
    expect(queue, 'S1: the lock is not the one thing that outlives a deletion').not.toContain('the one thing that outlives');
    expect(queue, 'GH-2892, the lead\'s ruling of 21 Dec: no per-address count is kept, so the page claims none').not.toContain('that address played');
  });

  it('escapes the contact', () => {
    expect(renderPrivacy({ contact: '<b>x</b>', minAge: 16 })).not.toContain('<b>x</b>');
  });

  it('the page runs no script (A4-2, brought forward)', async () => {
    const res = handlePrivacy(GET(), fixtureValues);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-security-policy')).toContain("script-src 'none'");
    const body = await res.text();
    expect(body).not.toMatch(/<script/i);
    expect(body).not.toMatch(/ on[a-z]+=/i);
    expect(handlePrivacy(new Request(GET(), { method: 'POST' }), fixtureValues).status).toBe(405);
  });

  it('fails closed without the lead\'s values', async () => {
    const res = handlePrivacy(GET(), null);
    expect(res.status).toBe(503);
    expect(await res.text()).toBe('privacy page not ready');
    expect(privacyValues('x@y', null)).toBeNull();
    expect(privacyValues('', 16)).toBeNull();
    expect(privacyValues('TBD', 16)).toBeNull();
    expect(privacyValues('me@example.com', 16)).toBeNull();
    expect(privacyValues('TODO', 16)).toBeNull();
    expect(privacyValues('a@b', 12)).toBeNull();
    expect(privacyValues('a@b', 19)).toBeNull();
    expect(privacyValues('a@b', 16.5)).toBeNull();
    expect(privacyValues('a@b', 16)).not.toBeNull();
  });

  it('is routed by the worker, with no D1 touch', async () => {
    const env = { DB: new Proxy({}, { get: () => { throw new Error('touched DB'); } }), ASSETS: { fetch: async () => new Response('asset') } } as unknown as Env;
    // The real constants are null at merge time, so the routed answer is the closed one; the point is it is not the asset.
    const res = await worker.fetch(GET(), env);
    expect(await res.text()).not.toBe('asset');
  });

  // EXPECTED-FAIL while either constant is null (the lead supplies BOTH the contact and the minimum age).
  // WHEN THE LEAD FILLS BOTH CONSTANTS this goes red ("expected to fail"): change `it.fails` to `it` in the same
  // commit. A contact alone leaves it failing, as it should.
  it('the lead\'s values are filled', () => {
    expect(privacyValues(PRIVACY_CONTACT, PRIVACY_MIN_AGE)).not.toBeNull();
  });
});
