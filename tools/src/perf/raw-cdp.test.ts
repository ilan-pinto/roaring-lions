// GH-3071: the raw DevTools driver `perf:memory --inspector=off` walks with. Against a fake browser on a local websocket: the
// one property that matters (it never sends a `Network.*` command) and the page methods the walk leans on.
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocketServer, WebSocket } from 'ws';
import type { AddressInfo } from 'node:net';
import { COMMAND_TIMEOUT_MS, Connection, FORBIDDEN_DOMAIN, RawBrowser, RawPage, Session } from './raw-cdp';

const noClose = async (): Promise<void> => undefined;

interface Fake {
  url: string;
  received: { id: number; method: string; params: Record<string, unknown>; sessionId?: string }[];
  /** `reply(method)` -> the `result` to answer with (default `{}`). */
  replies: Record<string, (params: Record<string, unknown>) => unknown>;
  /** methods the fake never answers */
  silent: Set<string>;
  push(msg: object): void;
  close(): void;
}

async function fakeBrowser(): Promise<Fake> {
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise<void>((r) => wss.once('listening', () => r()));
  const fake: Fake = {
    url: `ws://127.0.0.1:${(wss.address() as AddressInfo).port}`,
    received: [],
    replies: {},
    silent: new Set<string>(),
    push: (msg) => wss.clients.forEach((c) => c.send(JSON.stringify(msg))),
    close: () => wss.close(),
  };
  wss.on('connection', (ws) => {
    ws.on('message', (data) => {
      const m = JSON.parse(String(data)) as Fake['received'][number];
      fake.received.push(m);
      if (fake.silent.has(m.method)) return;
      ws.send(JSON.stringify({ id: m.id, result: fake.replies[m.method]?.(m.params) ?? {} }));
    });
  });
  return fake;
}

const open: Fake[] = [];
afterEach(() => {
  for (const f of open.splice(0)) f.close();
});

async function connect(): Promise<{ fake: Fake; conn: Connection }> {
  const fake = await fakeBrowser();
  open.push(fake);
  const ws = new WebSocket(fake.url);
  await new Promise<void>((r) => ws.once('open', () => r()));
  return { fake, conn: Connection.over(ws) };
}

describe('the raw driver never enables the network inspector (GH-3071)', () => {
  it('refuses every Network.* command before it reaches the socket', async () => {
    const { fake, conn } = await connect();
    const s = new Session(conn, 'S1');
    for (const m of ['Network.enable', 'Network.disable', 'Network.setCacheDisabled']) await expect(s.send(m)).rejects.toThrow(/Network domain is never enabled/);
    await s.send('Runtime.enable');
    expect(fake.received.map((r) => r.method)).toEqual(['Runtime.enable']);
    expect(FORBIDDEN_DOMAIN).toBe('Network.');
  });

  it('a page set up and walked the way memory.ts does sends no Network command', async () => {
    const { fake, conn } = await connect();
    const page = new RawPage(new Session(conn, 'S1'), noClose);
    fake.replies['Runtime.evaluate'] = () => ({ result: { value: true } });
    await page.cdp.send('Page.enable');
    await page.cdp.send('Runtime.enable');
    await page.routeScripts((t) => t, []);
    await page.waitForFunction(() => true);
    await page.waitForSelector('.rl-hud__leave', { state: 'attached' });
    await page.evaluate('1 + 1');
    expect(fake.received.length).toBeGreaterThan(4);
    expect(fake.received.filter((r) => r.method.startsWith('Network.'))).toEqual([]);
  });
});

describe('a walk never hangs on a browser that stops answering (GH-3071 review)', () => {
  it('waits at least twice as long as the slowest command it sends: the late script, 277 s on CI (GH-3173)', () => {
    expect(COMMAND_TIMEOUT_MS).toBeGreaterThanOrEqual(2 * 277_000);
  });

  it('rejects a command the browser never answers, with its name', async () => {
    const { fake, conn } = await connect();
    conn.commandTimeoutMs = 150;
    fake.silent.add('Page.neverAnswered');
    const silent = new Session(conn, 'S1').send('Page.neverAnswered');
    await expect(silent).rejects.toThrow(/Page.neverAnswered: no answer from the browser in 0.15 s/);
  });

  it('rejects every pending command of a page whose renderer crashed, and only that page\'s', async () => {
    const { fake, conn } = await connect();
    fake.silent.add('Runtime.evaluate');
    const a = new Session(conn, 'S1').send('Runtime.evaluate', { expression: '1' });
    const b = new Session(conn, 'S2').send('Runtime.evaluate', { expression: '2' });
    await new Promise((r) => setTimeout(r, 50));
    fake.push({ sessionId: 'S1', method: 'Inspector.targetCrashed', params: {} });
    await expect(a).rejects.toThrow(/Runtime.evaluate: the page crashed \(Inspector.targetCrashed\)/);
    conn.commandTimeoutMs = 1; // b is still pending: it is not S1's
    expect(await Promise.race([b.then(() => 'answered', () => 'rejected'), new Promise((r) => setTimeout(() => r('pending'), 50))])).not.toBe('answered');
  });

  it('goto fails on a navigation the browser refused, instead of waiting for a load that never comes', async () => {
    const { fake, conn } = await connect();
    const page = new RawPage(new Session(conn, 'S1'), noClose);
    fake.replies['Page.navigate'] = () => ({ errorText: 'net::ERR_CONNECTION_REFUSED' });
    await expect(page.goto('http://127.0.0.1:1/')).rejects.toThrow(/navigating to http:\/\/127.0.0.1:1\/ failed: net::ERR_CONNECTION_REFUSED/);
  });
});

describe('RawPage', () => {
  it('close closes its own target, and its errors land in the array it was handed (GH-3173: a page per mission read apart)', async () => {
    const shared: string[] = ['earlier'];
    let closed = 0;
    const page = new RawPage(new Session({ send: async () => ({}), on: () => undefined, off: () => undefined } as unknown as Connection, 'S1'), async () => void closed++, shared);
    await page.close();
    expect(closed).toBe(1);
    expect(page.errors).toBe(shared);
  });

  it('close waits until the browser no longer lists the page: closeTarget answers before the page is gone (GH-3180)', async () => {
    const { fake, conn } = await connect();
    // The constructor is private because `launch` starts a browser; this one is the fake.
    const over = RawBrowser as unknown as new (child: null, conn: Connection, cdp: Session, profile: string, what: string) => RawBrowser;
    fake.replies['Target.createTarget'] = () => ({ targetId: 'T1' });
    fake.replies['Target.attachToTarget'] = () => ({ sessionId: 'S1' });
    const page = await new over(null, conn, new Session(conn, undefined), '', 'fake').newPage({ width: 1400, height: 900, dpr: 1, initScripts: [] });
    let asked = 0;
    fake.replies['Target.getTargets'] = () => ({ targetInfos: [{ targetId: 'another page' }, ...(++asked < 3 ? [{ targetId: 'T1' }] : [])] });
    await page.close();
    expect(fake.received.filter((r) => r.method === 'Target.closeTarget').map((r) => r.params)).toEqual([{ targetId: 'T1' }]);
    expect(asked).toBe(3);
  });

  it('evaluate runs a function with its argument serialised, awaits the promise and returns the value', async () => {
    const { fake, conn } = await connect();
    const page = new RawPage(new Session(conn, 'S1'), noClose);
    fake.replies['Runtime.evaluate'] = () => ({ result: { value: 42 } });
    const v = await page.evaluate((k: number) => k * 2, 21);
    expect(v).toBe(42);
    const call = fake.received.find((r) => r.method === 'Runtime.evaluate');
    expect(call?.sessionId).toBe('S1');
    expect(call?.params).toMatchObject({ awaitPromise: true, returnByValue: true });
    expect(String(call?.params.expression)).toMatch(/\)\(21\)$/);
  });

  it('evaluate throws the page exception rather than returning undefined', async () => {
    const { fake, conn } = await connect();
    const page = new RawPage(new Session(conn, 'S1'), noClose);
    fake.replies['Runtime.evaluate'] = () => ({ result: {}, exceptionDetails: { text: 'Uncaught', exception: { description: 'ReferenceError: x is not defined' } } });
    await expect(page.evaluate('x')).rejects.toThrow(/ReferenceError: x is not defined/);
  });

  it('waitForSelector returns null, not a handle, and times out when the selector never appears', async () => {
    const { fake, conn } = await connect();
    const page = new RawPage(new Session(conn, 'S1'), noClose);
    fake.replies['Runtime.evaluate'] = () => ({ result: { value: true } });
    expect(await page.waitForSelector('.x', { state: 'attached', timeout: 500 })).toBeNull();
    fake.replies['Runtime.evaluate'] = () => ({ result: { value: false } });
    await expect(page.waitForSelector('.x', { state: 'attached', timeout: 250 })).rejects.toThrow(/timed out/);
  });

  it('collects page errors from the protocol events', async () => {
    const { fake, conn } = await connect();
    const page = new RawPage(new Session(conn, 'S1'), noClose);
    fake.push({ sessionId: 'S1', method: 'Runtime.exceptionThrown', params: { exceptionDetails: { text: 'boom', exception: { description: 'Error: boom' } } } });
    fake.push({ sessionId: 'S1', method: 'Runtime.consoleAPICalled', params: { type: 'error', args: [{ value: 'bad thing' }] } });
    fake.push({ sessionId: 'S1', method: 'Runtime.consoleAPICalled', params: { type: 'log', args: [{ value: 'fine' }] } });
    fake.push({ sessionId: 'OTHER', method: 'Runtime.exceptionThrown', params: { exceptionDetails: { text: 'not mine' } } });
    await new Promise((r) => setTimeout(r, 100));
    expect(page.errors).toEqual(['Error: boom', 'console.error: bad thing']);
  });

  it('routeScripts rewrites a JavaScript response and lets everything else through untouched', async () => {
    const { fake, conn } = await connect();
    const page = new RawPage(new Session(conn, 'S1'), noClose);
    const failures: string[] = [];
    fake.replies['Fetch.getResponseBody'] = () => ({ body: Buffer.from('a();//# sourceMappingURL=data:x', 'utf8').toString('base64'), base64Encoded: true });
    await page.routeScripts((t) => t.replace(/\/\/# sourceMappingURL=.*/, ''), failures);
    expect(fake.received.find((r) => r.method === 'Fetch.enable')?.params).toMatchObject({ patterns: [{ resourceType: 'Script', requestStage: 'Response' }] });
    fake.push({ sessionId: 'S1', method: 'Fetch.requestPaused', params: { requestId: 'r1', responseStatusCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'text/javascript' }, { name: 'Content-Length', value: '99' }] } });
    fake.push({ sessionId: 'S1', method: 'Fetch.requestPaused', params: { requestId: 'r2', responseStatusCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'text/html' }] } });
    await new Promise((r) => setTimeout(r, 200));
    const fulfilled = fake.received.find((r) => r.method === 'Fetch.fulfillRequest');
    expect(fulfilled?.params.requestId).toBe('r1');
    expect(Buffer.from(String(fulfilled?.params.body), 'base64').toString('utf8')).toBe('a();');
    expect((fulfilled?.params.responseHeaders as { name: string }[]).some((h) => h.name.toLowerCase() === 'content-length')).toBe(false);
    expect(fake.received.filter((r) => r.method === 'Fetch.continueResponse').map((r) => r.params.requestId)).toEqual(['r2']);
    expect(failures).toEqual([]);
  });
});
