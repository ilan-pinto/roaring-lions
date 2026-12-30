/**
 * GH-2922: every rate limiter the game Worker calls is bound in `wrangler.jsonc`. Each limiter is read as `if (env.X && ip)` or is
 * optional in `Env`, so an unbound one is not an error: the route just runs with no per-minute limit, silently, in production. That
 * is how `/api/crash` shipped without `CRASH_LIMIT` (GH-1414 held the binding for the lead; nothing noticed it was never added).
 *
 * "Calls" is read from the code, not from a list: the `Env` members typed `RateLimiter` (`d1.ts`) are the limiters, and a limiter is
 * called when a non-test source under `packages/worker/src` reads it, as a property (`env.X`, `ctx.env.X`) or by destructuring
 * (`const { X } = env`). Found through the TypeScript AST, so a mention in a comment or a string is not a call. The relay's own
 * reads are pinned by `relay-config.test.ts` (`relayBindingProblems`); this is the game Worker's.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { readCfg, type WranglerCfg } from './wrangler-cfg';
import { REPO_ROOT } from './worker-bundle';

const SRC = REPO_ROOT + 'packages/worker/src';

const parse = (file: string, text: string): ts.SourceFile => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

/** A type that names `RateLimiter`: itself, or a union with it in (`RateLimiter | undefined`). */
const namesRateLimiter = (t: ts.TypeNode): boolean =>
  (ts.isTypeReferenceNode(t) && ts.isIdentifier(t.typeName) && t.typeName.text === 'RateLimiter') || (ts.isUnionTypeNode(t) && t.types.some(namesRateLimiter));

/** The `Env` members whose type is `RateLimiter` (or a union with it), in declaration order. */
export function declaredLimiters(d1Source: string): string[] {
  return envMembers(d1Source).filter((m) => namesRateLimiter(m.type)).map((m) => m.name);
}

/** One line for each `Env` member named like a limiter (`*_LIMIT`) that `declaredLimiters` does not see: a type written some other way
 *  (`NonNullable<...>`, Cloudflare's own `RateLimit`) would otherwise drop out of both scans, and its binding with them. */
export function unseenLimiterProblems(d1Source: string): string[] {
  const seen = new Set(declaredLimiters(d1Source));
  return envMembers(d1Source).filter((m) => m.name.endsWith('_LIMIT') && !seen.has(m.name)).map((m) => `Env.${m.name} is named like a limiter but is not typed RateLimiter`);
}

function envMembers(d1Source: string): { name: string; type: ts.TypeNode }[] {
  const out: { name: string; type: ts.TypeNode }[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isInterfaceDeclaration(n) && n.name.text === 'Env') {
      for (const m of n.members) if (ts.isPropertySignature(m) && m.type !== undefined && ts.isIdentifier(m.name)) out.push({ name: m.name.text, type: m.type });
    }
    ts.forEachChild(n, visit);
  };
  visit(parse('d1.ts', d1Source));
  return out;
}

/** The names in `limiters` that `sources` read, as a property access or a destructured binding; sorted, once each. */
export function calledLimiters(sources: readonly { file: string; text: string }[], limiters: readonly string[]): string[] {
  const want = new Set(limiters);
  const seen = new Set<string>();
  for (const { file, text } of sources) {
    const visit = (n: ts.Node): void => {
      if (ts.isPropertyAccessExpression(n) && want.has(n.name.text)) seen.add(n.name.text);
      if (ts.isBindingElement(n) && ts.isObjectBindingPattern(n.parent)) {
        const key = n.propertyName ?? n.name;
        if (ts.isIdentifier(key) && want.has(key.text)) seen.add(key.text);
      }
      ts.forEachChild(n, visit);
    };
    visit(parse(file, text));
  }
  return [...seen].sort();
}

/** One line for each called limiter the config does not bind. */
export function unboundLimiterProblems(called: readonly string[], cfg: WranglerCfg): string[] {
  const bound = new Set((cfg.ratelimits ?? []).map((r) => r.name));
  return called.filter((n) => !bound.has(n)).map((n) => `the Worker calls ${n} but wrangler.jsonc binds no ratelimit ${n}`);
}

function workerSources(dir: string): { file: string; text: string }[] {
  return readdirSync(dir).sort().flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return workerSources(path);
    if (!name.endsWith('.ts') || name.endsWith('.test.ts') || name.endsWith('.d.ts')) return [];
    return [{ file: path.slice(SRC.length + 1), text: readFileSync(path, 'utf8') }];
  });
}

const game = readCfg('wrangler.jsonc');
const d1Source = readFileSync(join(SRC, 'd1.ts'), 'utf8');
const declared = declaredLimiters(d1Source);
const sources = workerSources(SRC);
const called = calledLimiters(sources, declared);

/** The ten limiters the Worker calls today. A literal, so a scan that found nothing (or a parse that read no `Env`) cannot pass. */
const KNOWN = ['ACCOUNT_LIMIT', 'ACCOUNT_OP_LIMIT', 'CRASH_LIMIT', 'FEEDBACK_LIMIT', 'INGEST_LIMIT', 'LOGIN_LIMIT', 'QUEUE_LIMIT', 'ROOM_LIMIT', 'SNAP_LIMIT', 'WS_LIMIT'];

describe('every rate limiter the game Worker calls is bound (GH-2922)', () => {
  it('wrangler.jsonc binds every limiter the code calls', () => {
    expect(unboundLimiterProblems(called, game)).toEqual([]);
  });

  it('the scan finds the ten limiters, and every one Env declares is called', () => {
    expect(called).toEqual(KNOWN);
    expect([...declared].sort()).toEqual(KNOWN);
    expect(unseenLimiterProblems(d1Source)).toEqual([]);
  });

  it('CRASH_LIMIT is 5 a minute in its own namespace, 1010 (as FEEDBACK_LIMIT, the nearest sibling)', () => {
    const r = (game.ratelimits ?? []).find((x) => x.name === 'CRASH_LIMIT');
    expect(r).toEqual({ name: 'CRASH_LIMIT', namespace_id: '1010', simple: { limit: 5, period: 60 } });
  });

  it('falsification: a config without CRASH_LIMIT names it, and only it', () => {
    const without: WranglerCfg = { ...game, ratelimits: (game.ratelimits ?? []).filter((r) => r.name !== 'CRASH_LIMIT') };
    expect(unboundLimiterProblems(called, without)).toEqual(['the Worker calls CRASH_LIMIT but wrangler.jsonc binds no ratelimit CRASH_LIMIT']);
    expect(unboundLimiterProblems(called, { ...game, ratelimits: undefined })).toHaveLength(10);
  });

  it('falsification: a new limiter read by property or by destructuring is a call; a comment, a string or another name is not', () => {
    const names = ['NEW_LIMIT', 'OTHER_LIMIT', 'THIRD_LIMIT', 'QUIET_LIMIT'];
    const text = [
      'export async function a(env: Env) { if (env.NEW_LIMIT) await env.NEW_LIMIT.limit({ key: "k" }); }',
      'export function b(env: Env) { const { OTHER_LIMIT } = env; return OTHER_LIMIT; }',
      'export function c(env: Env) { const { THIRD_LIMIT: t } = env; return t; }',
      '// env.QUIET_LIMIT in a comment',
      'export const s = "env.QUIET_LIMIT";',
      'export function d(env: Env) { return env.NOT_A_LIMITER; }',
    ].join('\n');
    expect(calledLimiters([{ file: 'x.ts', text }], names)).toEqual(['NEW_LIMIT', 'OTHER_LIMIT', 'THIRD_LIMIT']);
    expect(unboundLimiterProblems(['NEW_LIMIT'], game)).toEqual(['the Worker calls NEW_LIMIT but wrangler.jsonc binds no ratelimit NEW_LIMIT']);
  });

  it('falsification: Env\'s RateLimiter members are found, and nothing else', () => {
    const d1 = 'export interface RateLimiter { limit(o: { key: string }): Promise<{ success: boolean }> }\n'
      + 'export interface Env { A_LIMIT?: RateLimiter; B: string; C_LIMIT: RateLimiter; D?: RateLimiter[]; F_LIMIT?: RateLimiter | undefined; G_LIMIT?: NonNullable<RateLimiter> }\n'
      + 'export interface Other { E_LIMIT?: RateLimiter }';
    expect(declaredLimiters(d1)).toEqual(['A_LIMIT', 'C_LIMIT', 'F_LIMIT']);
    expect(unseenLimiterProblems(d1)).toEqual(['Env.G_LIMIT is named like a limiter but is not typed RateLimiter']);
  });
});
