// REPORT ONLY, always exits 0 (GH-2418): every D1 read the Worker writes, classed by what bounds the rows it RETURNS.
// `pnpm d1:read-bounds`. It complements the D1 call-count pins (packages/worker/src/*-budget.test.ts count the QUERIES a
// request makes); this reads the ROWS one query can return.
//
// A read is every string in packages/worker/src (test files and test kits left out) that begins with SELECT or WITH and
// has a SELECT of its own: a literal, a template, or a whole `+` chain of them. A `${NAME}` naming a `const` of the same
// file whose value is a string or number is replaced by that value; any other `${...}` is shown as {expr}, and the read
// is marked "built from fragments". A const statement head that every use splices into another statement is not a read
// of its own (its uses are). Each read is classed by `classify`:
//   limit      a LIMIT at the statement's own top level (a LIMIT inside a subquery bounds only the subquery; LIMIT -1 is
//              none);
//   key        every table it reads is pinned to one row (or to a list of rows, `key IN (?1, ?2)`) by equalities on a
//              primary or unique key, to a bound value or to a column of a table already pinned; the keys are read from
//              an in-memory SQLite that ran each database's migrations in order (packages/worker/migrations and
//              migrations-accounts), so a DROP or a rebuild counts;
//   aggregate  an aggregate (COUNT, SUM, TOTAL, one-argument MAX and MIN, AVG, GROUP_CONCAT; never a window function)
//              with no GROUP BY, or no FROM at all: one row;
//   unbounded  anything else: its rows grow with its tables.
// What the class bounds is the rows RETURNED. D1 bills rows READ: a limit or aggregate read that pins no key may still
// scan its table, and the report names those tables ("may scan").
// Its limits, printed with every run: a fragment the tool cannot read (a `${...}` it cannot resolve) can ADD a bound it
// does not see, or REMOVE one it does (an OR, a GROUP BY, a join), so every bounded read built from fragments is listed
// as unverified; a statement in a helper called with different tables is one read here; a bare column in a join pins
// nothing; an OR at the top of a WHERE drops every equality in it; IS, a correlated value and a subquery pin nothing;
// INSERT, UPDATE and DELETE are not classed (those that return rows or read a subquery are listed).
// Durable Object storage SQL (match/match-room.ts, snapshot-sql.ts, fake-do.ts) is not D1 and is left out.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

export type ReadClass = 'limit' | 'key' | 'aggregate' | 'unbounded';
/** A key of a table: its columns, and for a partial unique index the `col = 'literal'` its WHERE requires. */
export interface TableKey {
  cols: string[];
  where?: Record<string, string>;
}
export type KeyTable = ReadonlyMap<string, readonly TableKey[]>;
export interface Classified {
  cls: ReadClass;
  /** Every table of the top-level FROM, in order. */
  tables: string[];
  /** The tables of the top-level FROM no key pins: what a limit or aggregate read may still scan. */
  scans: string[];
  why: string;
}

const CLAUSE_END = /\b(where|group\s+by|order\s+by|limit|having|window|union|intersect|except)\b/;
const JOIN_SEP = /(,|\b(?:natural\s+)?(?:(?:left|right|full)(?:\s+outer)?\s+|inner\s+|cross\s+)?join\b)/;
const ITEM = /^(\(s\d+\)|[a-z_][a-z0-9_]*)(?:\s+(?:as\s+)?(?!on\b|using\b)([a-z_][a-z0-9_]*))?(?:\s+(on|using)\b(.*))?$/;
const OPERAND = String.raw`[a-z0-9_.?:@$§'-]+`;
const EQUALITY = new RegExp(String.raw`^\s*(${OPERAND})\s*==?\s*(${OPERAND})\s*$`);
const IN_LIST = /^\s*([a-z0-9_.]+)\s+in\s+\(g\d+\)\s*$/;
const NOT_COLUMN = new Set(['null', 'true', 'false']);

/** Comments removed, string literals replaced by `'§n'` (their text kept in `lits`, case and all), quoted identifiers
 *  ("x", [x], `x`) replaced by `"§q"` (so `"limit"` is not a LIMIT and a quoted table is not read as a bare one),
 *  whitespace collapsed, lower case. One pass, so a quote inside a comment or a comment marker inside a string is text. */
function normalise(sql: string): { text: string; lits: string[] } {
  const lits: string[] = [];
  let out = '';
  for (let i = 0; i < sql.length; ) {
    const c = sql[i] ?? '';
    const next = sql[i + 1] ?? '';
    if (c === '-' && next === '-') {
      const j = sql.indexOf('\n', i);
      i = j < 0 ? sql.length : j;
      out += ' ';
    } else if (c === '/' && next === '*') {
      const j = sql.indexOf('*/', i + 2);
      i = j < 0 ? sql.length : j + 2;
      out += ' ';
    } else if (c === "'") {
      let s = '';
      let j = i + 1;
      for (; j < sql.length; j++) {
        if (sql[j] === "'") {
          if (sql[j + 1] === "'") {
            s += "'";
            j++;
            continue;
          }
          break;
        }
        s += sql[j];
      }
      lits.push(s);
      out += `'§${lits.length - 1}'`;
      i = j + 1;
    } else if (c === '"' || c === '`' || c === '[') {
      const close = c === '[' ? ']' : c;
      let j = i + 1;
      for (; j < sql.length; j++) {
        if (sql[j] === close) {
          if (close !== ']' && sql[j + 1] === close) {
            j++;
            continue;
          }
          break;
        }
      }
      out += ' "§q" ';
      i = j + 1;
    } else {
      out += c;
      i++;
    }
  }
  return { text: out.replace(/\s+/g, ' ').trim().toLowerCase(), lits };
}

/** The statement's own top level: every parenthesised group replaced by a placeholder, `(sN)` for a subquery and
 *  `(gN)` for anything else, its text kept in `groups[N]` (so `expand` puts it back). */
function topLevel(text: string): { top: string; groups: string[] } {
  let out = '';
  let depth = 0;
  let start = 0;
  const groups: string[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === ')') {
      if (depth === 0) continue;
      if (--depth === 0) {
        const inner = text.slice(start + 1, i);
        out += `(${/^\s*(select|with)\b/.test(inner) ? 's' : 'g'}${groups.length})`;
        groups.push(inner);
      }
    } else if (depth === 0) out += ch;
  }
  if (depth > 0) out += text.slice(start); // an unclosed group: left as it is
  return { top: out, groups };
}
const expand = (s: string, groups: readonly string[]): string => s.replace(/\([sg](\d+)\)/g, (_, n: string) => `(${groups[Number(n)] ?? ''})`);

/** The text with every SUBQUERY emptied (a parenthesis opening on SELECT or WITH), function arguments kept: what an
 *  aggregate in the select list is looked for in, so `COALESCE(SUM(x), 0)` counts and `(SELECT COUNT(*) ...)` does not. */
function noSubqueries(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(' && /^\(\s*(select|with)\b/.test(text.slice(i, i + 12))) {
      let depth = 0;
      for (; i < text.length; i++) {
        if (text[i] === '(') depth++;
        if (text[i] === ')' && --depth === 0) break;
      }
      out += '()';
    } else out += text[i];
  }
  return out;
}

/** A select list that makes one row: an aggregate call, and no window function (`OVER` makes a row per row). MAX and MIN
 *  with two or more arguments are SQLite's scalar functions, not aggregates. */
function aggregateList(list: string): boolean {
  if (/\bover\b/.test(list)) return false;
  for (const m of list.matchAll(/\b(count|sum|total|max|min|avg|group_concat)\s*\(/g)) {
    if (m[1] === 'max' || m[1] === 'min') {
      let depth = 0;
      let comma = false;
      for (let i = (m.index ?? 0) + m[0].length - 1; i < list.length; i++) {
        const ch = list[i];
        if (ch === '(') depth++;
        else if (ch === ')') {
          if (--depth === 0) break;
        } else if (ch === ',' && depth === 1) comma = true;
      }
      if (comma) continue;
    }
    return true;
  }
  return false;
}

interface FromItem {
  table: string;
  alias: string;
  /** How it joins: the first item, an inner join (or a comma), a LEFT join, or a RIGHT/FULL join. */
  kind: 'first' | 'inner' | 'left' | 'outer';
  on: string;
}

/** The top-level FROM clause, item by item; null when an item is not a bare table or subquery with an optional alias (a
 *  quoted name, a table-valued function, an alias used twice): such a read is never called pinned. */
function fromItems(fromClause: string): FromItem[] | null {
  const parts = fromClause.split(JOIN_SEP);
  const items: FromItem[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    const sep = i === 0 ? '' : (parts[i - 1] ?? '');
    const m = ITEM.exec((parts[i] ?? '').trim());
    if (m === null) return null;
    const table = m[1] ?? '';
    const alias = m[2] ?? table;
    if (items.some((x) => x.alias === alias)) return null;
    const kind = i === 0 ? 'first' : /\bleft\b/.test(sep) ? 'left' : /\b(right|full)\b/.test(sep) ? 'outer' : 'inner';
    items.push({ table, alias, kind, on: m[3] === 'on' ? (m[4] ?? '') : '' });
  }
  return items;
}

/** Classify one SELECT by what bounds its rows. Pure: `keys` is the only outside fact it reads. */
export function classify(sql: string, keys: KeyTable): Classified {
  const { text, lits } = normalise(sql);
  return classifyText(text, lits, keys, 0, new Set());
}

const BOUNDED_RANK: Record<ReadClass, number> = { key: 0, aggregate: 1, limit: 2, unbounded: 3 };

/** The count of a top-level `LIMIT` clause (`LIMIT n`, `LIMIT n OFFSET m`, SQLite's `LIMIT m, n`) when it is a bound:
 *  a non-negative integer, a bound value, or '' (an unresolved `${...}`); null when there is no LIMIT or its count is
 *  anything else (a negative number is no limit, and an expression can come out negative). */
function limitCount(main: string): string | null {
  const at = /\blimit\b/.exec(main);
  if (at === null) return null;
  const clause = main.slice(at.index + 5).trim();
  const offset = /\boffset\b/.exec(clause);
  const count = (offset !== null ? clause.slice(0, offset.index) : clause.includes(',') ? clause.slice(clause.indexOf(',') + 1) : clause).trim();
  return /^(\d+|\?\d*|[:@$][a-z0-9_]+|)$/.test(count) ? count : null;
}

function classifyText(text: string, lits: readonly string[], keys: KeyTable, depth: number, shadowed: ReadonlySet<string>): Classified {
  // A fragment cut mid-group (an unresolved `${...}` inside parentheses) is no statement: never call it bounded.
  if ((text.match(/\(/g) ?? []).length !== (text.match(/\)/g) ?? []).length) {
    return { cls: 'unbounded', tables: [], scans: [], why: 'unbalanced parentheses: a fragment, not a whole statement' };
  }
  const { top, groups } = topLevel(text);
  const sel = /\bselect\b/.exec(top);
  if (sel === null) return { cls: 'unbounded', tables: [], scans: [], why: 'no top-level SELECT found' };
  const main = top.slice(sel.index);
  // A CTE named like a table is the CTE, not the table: it takes none of the table's keys.
  const ctes = new Set([...shadowed, ...[...top.slice(0, sel.index).matchAll(/(?:\bwith(?:\s+recursive)?|,)\s*([a-z_][a-z0-9_]*)\s*(?:\(g\d+\)\s*)?as\b/g)].map((m) => m[1] ?? '')]);
  const flat = noSubqueries(text);
  const flatSel = /\bselect\b/.exec(flat);
  const flatMain = flatSel === null ? '' : flat.slice(flatSel.index);
  const flatFrom = /\bfrom\b/.exec(flatMain);
  const selectList = flatFrom === null ? flatMain : flatMain.slice(0, flatFrom.index);

  const fromAt = /\bfrom\b/.exec(main);
  let items: FromItem[] | null = [];
  if (fromAt !== null) {
    const rest = main.slice(fromAt.index + 4);
    const end = CLAUSE_END.exec(rest);
    items = fromItems(end === null ? rest : rest.slice(0, end.index));
  }
  const named = (items ?? []).filter((x) => !x.table.startsWith('(')).map((x) => x.table);

  // Equalities, each with the aliases it may pin: the WHERE's top-level AND terms (none if it has a top-level OR), an
  // inner JOIN's ON terms, and a LEFT JOIN's ON terms about the joined table only (they never filter the left side).
  const facts: { term: string; only: string | null }[] = [];
  for (const it of items ?? []) {
    if (/\bor\b/.test(it.on)) continue; // an OR at the top of an ON drops every equality in it, as in a WHERE
    if (it.kind === 'inner') for (const term of it.on.split(/\band\b/)) facts.push({ term, only: null });
    if (it.kind === 'left') for (const term of it.on.split(/\band\b/)) facts.push({ term, only: it.alias });
  }
  const whereAt = /\bwhere\b/.exec(main);
  if (whereAt !== null) {
    const after = main.slice(whereAt.index + 5);
    const end = /\b(group\s+by|order\s+by|limit|having|window|union|intersect|except)\b/.exec(after);
    const where = end === null ? after : after.slice(0, end.index);
    if (!/\bor\b/.test(where)) for (const term of where.split(/\band\b/)) facts.push({ term, only: null });
  }
  const aliasOf = new Map((items ?? []).map((x) => [x.alias, x] as const));
  const colOf = (ref: string): { alias: string; col: string } | null => {
    const parts = ref.split('.');
    if (parts.length === 2) return aliasOf.has(parts[0] ?? '') ? { alias: parts[0] ?? '', col: parts[1] ?? '' } : null;
    // A bare column is the table's only when there is one table.
    const only = items?.length === 1 ? items[0] : undefined;
    return only !== undefined && /^[a-z_][a-z0-9_]*$/.test(ref) && !NOT_COLUMN.has(ref) ? { alias: only.alias, col: ref } : null;
  };
  const isConst = (v: string): boolean => /^(\?\d*|[:@$][a-z0-9_]+|-?\d+(\.\d+)?|'§\d+')$/.test(v);
  const consts = new Map<string, { lit: string | null; list: boolean }>(); // `alias.col` -> what it is pinned to
  const links: [string, string][] = [];
  for (const { term, only } of facts) {
    const ok = (a: string): boolean => only === null || a === only;
    const inList = IN_LIST.exec(term);
    if (inList !== null) {
      const c = colOf(inList[1] ?? '');
      if (c !== null && ok(c.alias)) consts.set(`${c.alias}.${c.col}`, { lit: null, list: true });
      continue;
    }
    const m = EQUALITY.exec(term);
    if (m === null) continue;
    const [l, r] = [m[1] ?? '', m[2] ?? ''];
    for (const [a, b] of [[l, r], [r, l]] as const) {
      const ca = colOf(a);
      if (ca === null || !ok(ca.alias)) continue;
      if (isConst(b)) {
        const lit = /^'§(\d+)'$/.exec(b);
        consts.set(`${ca.alias}.${ca.col}`, { lit: lit === null ? null : (lits[Number(lit[1])] ?? ''), list: false });
      } else {
        const cb = colOf(b);
        if (cb !== null) links.push([`${ca.alias}.${ca.col}`, `${cb.alias}.${cb.col}`]);
      }
    }
  }
  const pinned = new Set<string>();
  let byList = false;
  const bound = (ac: string): boolean => consts.has(ac) || links.some(([a, b]) => a === ac && pinned.has(b.split('.')[0] ?? ''));
  for (let grew = true; grew; ) {
    grew = false;
    for (const it of items ?? []) {
      if (pinned.has(it.alias) || it.table.startsWith('(')) continue;
      const key = (ctes.has(it.table) ? [] : (keys.get(it.table) ?? [])).find(
        (k) => k.cols.every((c) => bound(`${it.alias}.${c}`)) && Object.entries(k.where ?? {}).every(([c, v]) => consts.get(`${it.alias}.${c}`)?.lit === v)
      );
      if (key !== undefined) {
        pinned.add(it.alias);
        if (key.cols.some((c) => consts.get(`${it.alias}.${c}`)?.list === true)) byList = true;
        grew = true;
      }
    }
  }
  const scans = items === null ? ['(a FROM item it cannot read)'] : items.filter((x) => !pinned.has(x.alias) && !x.table.startsWith('(')).map((x) => x.table);
  const out = (cls: ReadClass, why: string, s = scans): Classified => ({ cls, tables: named, scans: s, why });

  const limit = limitCount(main);
  if (limit !== null) return out('limit', `LIMIT ${limit === '' ? '{expr}' : limit} at the top level`);
  if (/\b(union|intersect|except)\b/.test(main)) {
    // A compound is bounded when every branch is (a UNION is at most their sum; INTERSECT and EXCEPT at most that).
    const branches = depth > 3 ? [] : main.split(/\b(?:union(?:\s+all)?|intersect|except)\b/).map((b) => classifyText(expand(b, groups), lits, keys, depth + 1, ctes));
    const worst = branches.reduce<Classified | null>((w, b) => (w === null || BOUNDED_RANK[b.cls] > BOUNDED_RANK[w.cls] ? b : w), null);
    if (worst === null || worst.cls === 'unbounded') return out('unbounded', `a compound SELECT with an unbounded branch${worst === null ? '' : ` (${worst.why})`}`);
    return out(worst.cls, `a compound SELECT every branch of which is bounded (the loosest: ${worst.why})`, [...new Set(branches.flatMap((b) => b.scans))]);
  }
  const grouped = /\bgroup\s+by\b/.test(main);
  if (fromAt === null) return out('aggregate', 'no FROM: one row');
  if (aggregateList(selectList) && !grouped) return out('aggregate', 'an aggregate with no GROUP BY: one row');
  if (items === null) return out('unbounded', 'a FROM item it cannot read (quoted, a function, an alias twice)');
  const derived = items.filter((x) => x.table.startsWith('('));
  if (derived.length > 0) {
    // One subquery and nothing else: the read has no more rows than it.
    const only = items.length === 1 && depth <= 3 ? classifyText(groups[Number(/\d+/.exec(items[0]?.table ?? '')?.[0])] ?? '', lits, keys, depth + 1, ctes) : null;
    if (only !== null && only.cls !== 'unbounded') return out(only.cls, `reads one bounded subquery (${only.why})`, only.scans);
    return out('unbounded', 'reads from a subquery');
  }
  if (items.length > 0 && items.every((x) => pinned.has(x.alias))) return out('key', byList ? 'every table pinned by a key, one by an IN list' : 'every table pinned by a key equality');
  return out('unbounded', `not pinned by a key: ${scans.join(', ')}${grouped ? ' (GROUP BY)' : ''}`);
}

/** A partial index's WHERE as `col = 'literal'` terms, the literal's case kept (SQLite compares it exactly); null when
 *  any term is something else, and such an index is no key here. */
function partialWhere(indexSql: string): Record<string, string> | null {
  const at = /\bwhere\b/i.exec(indexSql);
  if (at === null) return null;
  const where: Record<string, string> = {};
  for (const term of indexSql.slice(at.index + 5).replace(/;\s*$/, '').split(/\band\b/i)) {
    const w = /^\s*"?([A-Za-z_][A-Za-z0-9_]*)"?\s*=\s*'((?:[^']|'')*)'\s*$/.exec(term);
    if (w === null) return null;
    where[(w[1] ?? '').toLowerCase()] = (w[2] ?? '').replace(/''/g, "'");
  }
  return where;
}

/** The keys of the schema `migrations` leave behind, run in order on an in-memory SQLite (D1 is SQLite): every table's
 *  rowid (unless WITHOUT ROWID), primary key and unique indexes (partial ones with their WHERE), and every view as a
 *  table no key pins. A DROP, a rebuild or a rename is what SQLite says it is. */
export function keysOf(migrations: readonly string[]): Map<string, TableKey[]> {
  const db = new DatabaseSync(':memory:');
  try {
    for (const m of migrations) db.exec(m);
    const keys = new Map<string, TableKey[]>();
    const objects = db.prepare("SELECT type, name, sql FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%'").all();
    for (const o of objects) {
      const name = String(o.name);
      if (o.type === 'view') {
        keys.set(name.toLowerCase(), []);
        continue;
      }
      const list: TableKey[] = [];
      if (!/\bwithout\s+rowid\b/i.test(String(o.sql))) list.push({ cols: ['rowid'] });
      const pk = db
        .prepare('SELECT name, pk FROM pragma_table_info(?) WHERE pk > 0 ORDER BY pk')
        .all(name)
        .map((c) => String(c.name).toLowerCase());
      if (pk.length > 0) list.push({ cols: pk });
      for (const ix of db.prepare('SELECT name, "unique" AS u, partial FROM pragma_index_list(?) ORDER BY name').all(name)) {
        if (Number(ix.u) !== 1) continue;
        const cols = db.prepare('SELECT name FROM pragma_index_info(?) ORDER BY seqno').all(String(ix.name)).map((c) => c.name);
        if (cols.length === 0 || cols.some((c) => c === null)) continue; // an expression index: no column to pin
        const colNames = cols.map((c) => String(c).toLowerCase());
        if (Number(ix.partial) === 1) {
          const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?").get(String(ix.name));
          const where = partialWhere(String(row?.sql ?? ''));
          if (where === null) continue;
          list.push({ cols: colNames, where });
        } else if (!list.some((k) => k.where === undefined && k.cols.join() === colNames.join())) list.push({ cols: colNames });
      }
      keys.set(name.toLowerCase(), list);
    }
    return keys;
  } finally {
    db.close();
  }
}

// ---- the walk (not pure: it reads the tree) ----

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const WORKER_SRC = join(ROOT, 'packages/worker/src');
/** Not D1 (Durable Object storage), or test infrastructure that only tests run. */
const LEFT_OUT = /^(match\/(match-room|snapshot-sql|fake-do)\.ts|test-d1(-meter)?\.ts|(.*[-/])?kit\.ts|.*\.test-helper\.ts)$/;

/** Every table a statement names anywhere (subqueries and CTE bodies included): what tells its database. */
export function tablesNamed(sql: string): string[] {
  const { text } = normalise(sql);
  return [...new Set([...text.matchAll(/\b(?:from|join)\s+([a-z_][a-z0-9_]*)/g)].map((m) => m[1] ?? ''))];
}
/** True when the statement has a SELECT at its own top level: a WITH prefix alone is a fragment, not a read. */
export const isStatement = (sql: string): boolean => /\bselect\b/.test(topLevel(normalise(sql).text).top);

export interface Read {
  file: string;
  line: number;
  fn: string;
  sql: string;
  dynamic: boolean;
  db: string;
  result: Classified;
}
/** Everything one walk found: the reads, the statement heads and fragments that are not reads alone, and the INSERT,
 *  UPDATE and DELETE statements that return rows or read a subquery (not classed). */
export interface Walk {
  reads: Read[];
  fragments: string[];
  writes: string[];
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith('.ts') && !name.endsWith('.test.ts')) out.push(p);
  }
  return out;
}

/** The `const NAME = <expression>` declarations of a file, by name (a name declared twice is left out: ambiguous). */
function constsOf(src: ts.SourceFile): Map<string, ts.Expression> {
  const found = new Map<string, ts.Expression | null>();
  const visit = (n: ts.Node): void => {
    if (ts.isVariableDeclarationList(n) && (n.flags & ts.NodeFlags.Const) !== 0) {
      for (const d of n.declarations) {
        if (ts.isIdentifier(d.name) && d.initializer !== undefined) found.set(d.name.text, found.has(d.name.text) ? null : d.initializer);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(src);
  return new Map([...found].filter((e): e is [string, ts.Expression] => e[1] !== null));
}

/** The text of a string-ish expression, a same-file const substituted (its name added to `used`), anything else
 *  shown as {expr}; null if `n` is not string-ish at all. */
function textOf(n: ts.Node, env: ReadonlyMap<string, ts.Expression>, used: string[], depth = 0): { text: string; dynamic: boolean } | null {
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return { text: n.text, dynamic: false };
  if (ts.isNumericLiteral(n)) return { text: n.text, dynamic: false };
  if (ts.isIdentifier(n)) {
    const init = env.get(n.text);
    if (init === undefined || depth > 4) return null;
    const t = textOf(init, env, used, depth + 1);
    if (t !== null) used.push(n.text);
    return t;
  }
  if (ts.isParenthesizedExpression(n)) return textOf(n.expression, env, used, depth);
  const part = (e: ts.Node): { text: string; dynamic: boolean } => textOf(e, env, used, depth + 1) ?? { text: '{expr}', dynamic: true };
  if (ts.isTemplateExpression(n)) {
    const spans = n.templateSpans.map((s) => ({ ...part(s.expression), tail: s.literal.text }));
    return { text: n.head.text + spans.map((s) => s.text + s.tail).join(''), dynamic: spans.some((s) => s.dynamic) };
  }
  if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const l = textOf(n.left, env, used, depth);
    const r = textOf(n.right, env, used, depth);
    if (l === null && r === null) return null;
    return { text: (l?.text ?? '{expr}') + (r?.text ?? '{expr}'), dynamic: (l?.dynamic ?? true) || (r?.dynamic ?? true) };
  }
  return null;
}

function fnName(n: ts.Node): string {
  for (let p: ts.Node | undefined = n.parent; p !== undefined; p = p.parent) {
    if ((ts.isFunctionDeclaration(p) || ts.isMethodDeclaration(p)) && p.name !== undefined) return p.name.getText();
    if ((ts.isArrowFunction(p) || ts.isFunctionExpression(p)) && (ts.isVariableDeclaration(p.parent) || ts.isPropertyAssignment(p.parent))) return p.parent.name.getText();
    if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) && /^[A-Z0-9_]+$/.test(p.name.text)) return p.name.text;
  }
  return '(module)';
}

export function collectReads(srcRoot = WORKER_SRC, dbOf: (tables: string[]) => string = () => '?', keys: KeyTable = new Map()): Walk {
  const result: Walk = { reads: [], fragments: [], writes: [] };
  for (const path of walk(srcRoot)) {
    const file = relative(srcRoot, path).split('\\').join('/');
    if (LEFT_OUT.test(file)) continue;
    const src = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
    const env = constsOf(src);
    const spliced = new Map<string, number>(); // const name -> uses spliced into a statement
    const heads: { name: string; read: Read; at: string }[] = [];
    const visit = (n: ts.Node): void => {
      const up = n.parent as ts.Node | undefined;
      const outer = up === undefined || (!(ts.isBinaryExpression(up) && up.operatorToken.kind === ts.SyntaxKind.PlusToken) && !ts.isParenthesizedExpression(up));
      const used: string[] = [];
      // A bare identifier is the use of a const, never a statement of its own.
      const t = outer && !ts.isIdentifier(n) ? textOf(n, env, used) : null;
      if (t !== null && /^\s*(select|with|insert|update|delete|replace)\b/i.test(t.text)) {
        for (const u of used) spliced.set(u, (spliced.get(u) ?? 0) + 1);
        const sql = t.text.replace(/\{expr\}/g, ' ');
        const line = src.getLineAndCharacterOfPosition(n.getStart()).line + 1;
        const at = `${file}:${line}  ${fnName(n)}  ${t.text.trim().replace(/\s+/g, ' ').slice(0, 80)}`;
        const flat = normalise(sql).text;
        // A write: INSERT, UPDATE or DELETE, or a WITH prefix to one.
        const write = !/^\s*(select|with)\b/i.test(t.text) || (!isStatement(sql) && /\b(insert|update|delete|replace)\b/.test(topLevel(flat).top));
        if (write) {
          if (/\breturning\b/.test(flat) || /\(\s*(select|with)\b/.test(flat)) result.writes.push(at);
        } else if (!isStatement(sql)) result.fragments.push(at);
        else {
          const read: Read = { file, line, fn: fnName(n), sql: t.text, dynamic: t.dynamic, db: dbOf(tablesNamed(sql)), result: classify(sql, keys) };
          result.reads.push(read);
          if (up !== undefined && ts.isVariableDeclaration(up) && ts.isIdentifier(up.name) && env.get(up.name.text) === n) heads.push({ name: up.name.text, read, at });
        }
        return;
      }
      ts.forEachChild(n, visit);
    };
    visit(src);
    // A const statement whose every use was spliced into another statement is a head, not a read.
    for (const h of heads) {
      const refs = countRefs(src, h.name);
      if (refs > 0 && spliced.get(h.name) === refs) {
        result.reads.splice(result.reads.indexOf(h.read), 1);
        result.fragments.push(`${h.at}  (a head: every use of it is spliced into another statement)`);
      }
    }
  }
  return result;
}

/** How many times `name` is used in `src` as a value (its declaration and property names left out). */
function countRefs(src: ts.SourceFile, name: string): number {
  let n = 0;
  const visit = (x: ts.Node): void => {
    if (ts.isIdentifier(x) && x.text === name) {
      const p = x.parent;
      const declares = (ts.isVariableDeclaration(p) && p.name === x) || (ts.isPropertyAccessExpression(p) && p.name === x) || (ts.isPropertyAssignment(p) && p.name === x);
      if (!declares) n++;
    }
    ts.forEachChild(x, visit);
  };
  visit(src);
  return n;
}

const migrationsIn = (dir: string): string[] => readdirSync(dir).filter((n) => n.endsWith('.sql')).sort().map((f) => readFileSync(join(dir, f), 'utf8'));
/** One table both databases hold (flags, rate_day) keeps only the keys both give it. */
function mergeKeys(a: Map<string, TableKey[]>, b: Map<string, TableKey[]>): KeyTable {
  const out = new Map<string, TableKey[]>();
  for (const t of new Set([...a.keys(), ...b.keys()])) {
    const ka = a.get(t);
    const kb = b.get(t);
    out.set(t, ka === undefined ? (kb ?? []) : kb === undefined ? ka : ka.filter((k) => kb.some((j) => JSON.stringify(j) === JSON.stringify(k))));
  }
  return out;
}

/** The keys of the two databases as their migrations leave them, and the two merged (what `classify` is given). */
export function workerKeys(): { telemetry: Map<string, TableKey[]>; accounts: Map<string, TableKey[]>; merged: KeyTable } {
  const telemetry = keysOf(migrationsIn(join(ROOT, 'packages/worker/migrations')));
  const accounts = keysOf(migrationsIn(join(ROOT, 'packages/worker/migrations-accounts')));
  return { telemetry, accounts, merged: mergeKeys(telemetry, accounts) };
}

function main(): void {
  const { telemetry, accounts, merged } = workerKeys();
  const dbOf = (tables: string[]): string => {
    const inT = tables.some((t) => telemetry.has(t) && !accounts.has(t));
    const inA = tables.some((t) => accounts.has(t) && !telemetry.has(t));
    if (inT && inA) return 'both?';
    if (inT || inA) return inT ? 'DB' : 'ACCOUNTS';
    // A table both databases declare (flags, rate_day) says nothing alone: such a read is on either.
    return tables.some((t) => telemetry.has(t) && accounts.has(t)) ? 'either' : '?';
  };
  const { reads, fragments, writes } = collectReads(WORKER_SRC, dbOf, merged);
  const firstLine = (s: string): string => {
    const l = s.trim().split('\n')[0]?.trim().replace(/\s+/g, ' ') ?? '';
    return l.length > 80 ? l.slice(0, 79) + '…' : l;
  };
  console.log('D1 read bounds (GH-2418), report only. Rows per query, not queries per request (the *-budget tests count those).');
  console.log('A class bounds the rows a read RETURNS; D1 bills rows READ, so "may scan" names the tables a limit or aggregate');
  console.log('read pins no key on. Limits: a fragment it cannot read can add or remove a bound (such bounded reads are listed');
  console.log('as unverified); a helper statement is one read whatever tables it is called with; a bare column in a join, a');
  console.log('top-level OR, IS, a subquery and a correlated value pin nothing; INSERT, UPDATE and DELETE are not classed.\n');
  const byFile = new Map<string, Read[]>();
  for (const r of reads) byFile.set(r.file, [...(byFile.get(r.file) ?? []), r]);
  for (const [file, rs] of [...byFile].sort(([a], [b]) => a.localeCompare(b))) {
    console.log(`${file}`);
    for (const r of rs) {
      const scan = r.result.cls === 'limit' || r.result.cls === 'aggregate' ? (r.result.scans.length > 0 ? `  [may scan ${r.result.scans.join(', ')}]` : '') : '';
      console.log(`  ${String(r.line).padStart(4)}  ${r.result.cls.padEnd(9)} ${r.db.padEnd(8)} ${r.dynamic ? 'dyn ' : '    '}${firstLine(r.sql)}${scan}`);
    }
  }
  const count = (c: ReadClass): number => reads.filter((r) => r.result.cls === c).length;
  console.log(`\n${reads.length} reads: ${count('limit')} limit, ${count('key')} key, ${count('aggregate')} aggregate, ${count('unbounded')} unbounded (${reads.filter((r) => r.dynamic).length} built from fragments)`);
  const unverified = reads.filter((r) => r.dynamic && r.result.cls !== 'unbounded');
  console.log(`\nBounded on their literal text only (a fragment it cannot read could undo the bound): ${unverified.length}`);
  for (const r of unverified) console.log(`  ${r.file}:${r.line}  ${r.fn}  ${r.result.cls}  ${r.result.why}`);
  const scanning = reads.filter((r) => (r.result.cls === 'limit' || r.result.cls === 'aggregate') && r.result.scans.length > 0);
  console.log(`\nLimit and aggregate reads that may scan a table (rows returned bounded, rows read not): ${scanning.length}`);
  for (const r of scanning) console.log(`  ${r.file}:${r.line}  ${r.fn}  ${r.result.cls}  may scan ${r.result.scans.join(', ')}`);
  console.log(`\nHeads and fragments that are not a read alone: ${fragments.length}`);
  for (const f of fragments) console.log(`  ${f}`);
  console.log(`\nINSERT, UPDATE and DELETE that return rows or read a subquery (not classed): ${writes.length}`);
  for (const w of writes) console.log(`  ${w}`);
  console.log('\nUnbounded reads (file:line, function, database, the tables no key pins, why):');
  for (const r of reads.filter((x) => x.result.cls === 'unbounded')) {
    console.log(`  ${r.file}:${r.line}  ${r.fn}  ${r.db}  [${r.result.scans.join(', ')}]  ${r.result.why}${r.dynamic ? '  (built from fragments)' : ''}`);
  }
}

const invoked = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  try {
    main();
  } catch (err) {
    console.log(`d1-read-bounds: could not finish (${err instanceof Error ? err.message : String(err)}); report only, exit 0`);
  }
  process.exitCode = 0;
}
