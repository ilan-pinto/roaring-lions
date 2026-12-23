/**
 * GH-3085: runs a piece of GLSL on numbers, so a test can compare what two shaders COMPUTE instead of how they are spelled. It is
 * enough of the language for the ground's two fragment shaders (three's generated one and `mesh.ts`'s own text): scalars, vectors,
 * `uint` hashing, arrays, functions, `if`, `for`. Anything it does not know THROWS, a variable read before it has a value included.
 * Test support only: nothing ships it.
 */

/** A `uint`: kept apart from a float, because its sums wrap at 32 bits. */
class Uint {
  readonly n: number;
  constructor(n: number) {
    this.n = n >>> 0;
  }
}
export type GlslValue = number | boolean | Uint | GlslValue[] | { readonly sampler: string };
type Env = Map<string, GlslValue>;
type Expr = (e: Env) => GlslValue;
type Stmt = (e: Env) => GlslValue | undefined;
type Fn = (...a: GlslValue[]) => GlslValue;

const TYPES = new Set(['float', 'int', 'uint', 'bool', 'vec2', 'vec3', 'vec4', 'ivec2', 'sampler2D']);
const TOKEN = /\s+|\/\/[^\n]*|((?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?u?|[A-Za-z_]\w*|\+\+|[-+*/]=|[<>=!]=|&&|\|\||>>|<<|[-+*/<>=!?:;,.(){}[\]^&|])/y;

function tokens(src: string): string[] {
  const out: string[] = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < src.length) {
    const at = TOKEN.lastIndex;
    const m = TOKEN.exec(src);
    if (m === null) throw new Error(`glsl: cannot read "${src.slice(at, at + 40)}"`);
    if (m[1] !== undefined) out.push(m[1]);
  }
  return out;
}

const num = (v: GlslValue): number => {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v instanceof Uint) return v.n;
  throw new Error('glsl: a scalar was expected');
};
/** A builtin on scalars, applied per component with scalars spread over vectors. */
const each = (f: (...x: number[]) => number): Fn => (...a) => {
  const n = Math.max(...a.map((x) => (Array.isArray(x) ? x.length : 0)));
  if (n === 0) return f(...a.map(num));
  if (a.some((x) => Array.isArray(x) && x.length !== n)) throw new Error('glsl: vectors of different lengths');
  return Array.from({ length: n }, (_, i) => f(...a.map((x) => num(Array.isArray(x) ? (x[i] as GlslValue) : x))));
};
const ARITH: Record<string, (a: number, b: number) => number> = { '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => a / b };
const WRAP: Record<string, (a: number, b: number) => number> = { '+': (a, b) => a + b, '*': Math.imul, '^': (a, b) => a ^ b, '>>': (a, b) => a >>> b };
const COMPARE: Record<string, (a: number, b: number) => boolean> = { '<': (a, b) => a < b, '>': (a, b) => a > b, '<=': (a, b) => a <= b, '>=': (a, b) => a >= b };
function binary(op: string, a: GlslValue, b: GlslValue): GlslValue {
  if (a instanceof Uint && b instanceof Uint) {
    const w = WRAP[op];
    if (w !== undefined) return new Uint(w(a.n, b.n));
  } else if (!(a instanceof Uint) && !(b instanceof Uint)) {
    const f = ARITH[op];
    if (f !== undefined) return each(f)(a, b);
    const c = COMPARE[op];
    if (c !== undefined) return c(num(a), num(b));
  }
  throw new Error(`glsl: no operator ${op} for these operands`);
}
const vector = (n: number): Fn => (...a) => {
  const flat = a.flat() as GlslValue[];
  if (a.length === 1 && !Array.isArray(a[0])) return Array.from({ length: n }, () => num(a[0] as GlslValue));
  if (flat.length < n) throw new Error(`glsl: vec${n} of ${flat.length} parts`);
  return flat.slice(0, n).map(num);
};
const clamp01 = (x: number): number => Math.min(Math.max(x, 0), 1);
const BUILTINS: Record<string, Fn> = {
  vec2: vector(2), vec3: vector(3), vec4: vector(4),
  ivec2: (...a) => (vector(2)(...a) as number[]).map(Math.trunc),
  float: (x) => num(x), int: (x) => Math.trunc(num(x)), uint: (x) => new Uint(num(x)), bool: (x) => num(x) !== 0,
  floor: each(Math.floor), abs: each(Math.abs), max: each(Math.max), min: each(Math.min), pow: each(Math.pow),
  step: each((e, x) => (x < e ? 0 : 1)),
  mix: each((a, b, t) => a * (1 - t) + b * t),
  clamp: each((x, a, b) => Math.min(Math.max(x, a), b)),
  smoothstep: each((a, b, x) => {
    const t = clamp01((x - a) / (b - a));
    return t * t * (3 - 2 * t);
  }),
  dot: (a, b) => (each((x, y) => x * y)(a, b) as number[]).reduce((x, y) => x + y, 0),
};
const PRECEDENCE: readonly (readonly string[])[] = [['^'], ['<', '>', '<=', '>='], ['>>'], ['+', '-'], ['*', '/']];
const SWIZZLE = /^(?:[xyzw]{1,4}|[rgba]{1,4})$/;

/** Reads `src` (function definitions, then statements) and returns a run of it: the variables as they stand at the end. */
export function glslProgram(src: string, host: Record<string, Fn>): (given: Record<string, GlslValue>) => (name: string) => GlslValue {
  const t = tokens(src);
  let p = 0;
  const functions: Record<string, Fn> = { ...BUILTINS, ...host };
  const peek = (): string => t[p] ?? '';
  const eat = (want?: string): string => {
    const x = t[p++] ?? '';
    if (want !== undefined && x !== want) throw new Error(`glsl: expected "${want}", read "${x}" after "${t.slice(Math.max(0, p - 9), p - 1).join(' ')}"`);
    return x;
  };
  const list = (end: string): Expr[] => {
    const out: Expr[] = [];
    while (peek() !== end) {
      out.push(expression());
      if (peek() !== end) eat(',');
    }
    eat(end);
    return out;
  };
  const read = (name: string): Expr => (e) => {
    const v = e.get(name);
    if (v === undefined) throw new Error(`glsl: ${name} is read before it has a value`);
    return v;
  };
  const primary = (): Expr => {
    const x = eat();
    let v: Expr;
    if (x === '(') {
      v = expression();
      eat(')');
    } else if (/^[\d.]/.test(x)) {
      const k = x.endsWith('u') ? new Uint(Number(x.slice(0, -1))) : Number(x);
      v = () => k;
    } else if (TYPES.has(x) && peek() === '[') {
      eat('['); eat(); eat(']'); eat('(');
      const items = list(')');
      v = (e) => items.map((i) => i(e));
    } else if (peek() === '(') {
      eat('(');
      const args = list(')');
      v = (e) => {
        const f = functions[x];
        if (f === undefined) throw new Error(`glsl: no function ${x}`);
        return f(...args.map((a) => a(e)));
      };
    } else v = read(x);
    for (;;) {
      const of = v;
      if (peek() === '[') {
        eat('[');
        const i = expression();
        eat(']');
        v = (e) => {
          const got = (of(e) as GlslValue[])[num(i(e))];
          if (got === undefined) throw new Error('glsl: an array element is read before it has a value');
          return got;
        };
      } else if (peek() === '.') {
        eat('.');
        const s = eat();
        if (!SWIZZLE.test(s)) throw new Error(`glsl: no field .${s}`);
        const at = [...s].map((c) => ('xyzw'.includes(c) ? 'xyzw' : 'rgba').indexOf(c));
        v = (e) => {
          const from = of(e) as GlslValue[];
          const got = at.map((i) => {
            if (!Array.isArray(from) || from[i] === undefined) throw new Error(`glsl: .${s} of a value without it`);
            return from[i] as GlslValue;
          });
          return got.length === 1 ? (got[0] as GlslValue) : got;
        };
      } else return v;
    }
  };
  const unary = (): Expr => {
    if (peek() !== '-') return primary();
    eat('-');
    const x = unary();
    return (e) => binary('-', 0, x(e));
  };
  const level = (i: number): Expr => {
    if (i === PRECEDENCE.length) return unary();
    let left = level(i + 1);
    while ((PRECEDENCE[i] as readonly string[]).includes(peek())) {
      const op = eat();
      const a = left;
      const b = level(i + 1);
      left = (e) => binary(op, a(e), b(e));
    }
    return left;
  };
  function expression(): Expr {
    const c = level(0);
    if (peek() !== '?') return c;
    eat('?');
    const yes = expression();
    eat(':');
    const no = expression();
    return (e) => (num(c(e)) !== 0 ? yes(e) : no(e));
  }
  const run = (body: readonly Stmt[], e: Env): GlslValue | undefined => {
    for (const s of body) {
      const r = s(e);
      if (r !== undefined) return r;
    }
    return undefined;
  };
  const block = (): Stmt[] => {
    if (peek() !== '{') return [statement()];
    eat('{');
    const out: Stmt[] = [];
    while (peek() !== '}') out.push(statement());
    eat('}');
    return out;
  };
  /** `x = ..`, `x += ..`, `x[i] = ..`, `x.rgb *= ..`, `x++`; a declaration is an assignment that may have no value. */
  const assignment = (): Stmt => {
    const declared = TYPES.has(peek());
    if (declared) eat();
    const name = eat();
    let index: Expr | null = null;
    if (peek() === '[') {
      eat('[');
      index = expression();
      eat(']');
    }
    let part: number[] | null = null;
    if (peek() === '.') {
      eat('.');
      part = [...eat()].map((c) => ('xyzw'.includes(c) ? 'xyzw' : 'rgba').indexOf(c));
    }
    if (declared && index !== null) {
      if (peek() !== '=') return (e) => void e.set(name, []);
      index = null;
    }
    if (declared && peek() === ';') return () => undefined;
    const op = eat();
    const value: Expr = op === '++' ? () => 1 : expression();
    if (!['=', '++', '+=', '-=', '*=', '/='].includes(op)) throw new Error(`glsl: "${name} ${op}" is not an assignment`);
    const at = index;
    return (e) => {
      if (part !== null) {
        const whole = [...(read(name)(e) as GlslValue[])];
        const was = part.map((i) => whole[i] as GlslValue);
        const now = op === '=' ? value(e) : binary(op[0] as string, was, value(e));
        part.forEach((i, k) => (whole[i] = Array.isArray(now) ? (now[k] as GlslValue) : now));
        e.set(name, whole);
        return undefined;
      }
      const v = op === '=' ? value(e) : binary(op[0] as string, read(name)(e), value(e));
      if (at === null) e.set(name, v);
      else (e.get(name) as GlslValue[])[num(at(e))] = v;
      return undefined;
    };
  };
  function statement(): Stmt {
    if (peek() === ';') {
      eat();
      return () => undefined;
    }
    if (peek() === 'return') {
      eat();
      const v = expression();
      eat(';');
      return (e) => v(e);
    }
    if (peek() === 'if') {
      eat(); eat('(');
      const c = expression();
      eat(')');
      const yes = block();
      let no: Stmt[] = [];
      if (peek() === 'else') {
        eat();
        no = block();
      }
      return (e) => run(num(c(e)) !== 0 ? yes : no, e);
    }
    if (peek() === 'for') {
      eat(); eat('(');
      const first = assignment();
      eat(';');
      const c = expression();
      eat(';');
      const next = assignment();
      eat(')');
      const body = block();
      return (e) => {
        for (first(e); num(c(e)) !== 0; next(e)) run(body, e);
        return undefined;
      };
    }
    const s = assignment();
    eat(';');
    return s;
  }
  const body: Stmt[] = [];
  while (p < t.length) {
    if (!(TYPES.has(peek()) && t[p + 2] === '(')) {
      body.push(statement());
      continue;
    }
    eat();
    const name = eat();
    eat('(');
    const params: string[] = [];
    while (peek() !== ')') {
      eat();
      params.push(eat());
      if (peek() === ',') eat();
    }
    eat(')');
    const inner = block();
    functions[name] = (...a) => {
      const r = run(inner, new Map(params.map((k, i) => [k, a[i] as GlslValue])));
      if (r === undefined) throw new Error(`glsl: ${name} returned nothing`);
      return r;
    };
  }
  return (given) => {
    const e: Env = new Map(Object.entries(given));
    run(body, e);
    return (name) => read(name)(e);
  };
}
