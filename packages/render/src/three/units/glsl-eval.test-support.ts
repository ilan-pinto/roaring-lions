/**
 * GH-3111: runs straight-line GLSL as numbers, so a test can ask two PROGRAM TEXTS (the legacy splice, and what the node builder
 * compiles) for the same colour with no browser. Every operation is rounded to a 32-bit float, as a GPU's highp is.
 *
 * It knows `[type] name[.rgb] = expr;` and `/=`, `? :`, `<`, `+ - * /`, swizzles, `vec3`/`vec4` and the calls in `CALLS`. Anything else
 * throws: a program it cannot read must fail the test, never read as agreement.
 */
export type GlslValue = number | number[];

const f = Math.fround;
const COMPONENT: Record<string, number> = { x: 0, y: 1, z: 2, w: 3, r: 0, g: 1, b: 2, a: 3 };

function zip(a: GlslValue, b: GlslValue, op: (x: number, y: number) => number): GlslValue {
  if (typeof a === 'number' && typeof b === 'number') return f(op(a, b));
  const n = typeof a === 'number' ? (b as number[]).length : a.length;
  if (typeof a !== 'number' && typeof b !== 'number' && a.length !== b.length) throw new Error('glsl-eval: vectors of two sizes');
  const at = (v: GlslValue, i: number): number => (typeof v === 'number' ? v : (v[i] as number));
  return Array.from({ length: n }, (_, i) => f(op(at(a, i), at(b, i))));
}

const CALLS: Record<string, (...a: GlslValue[]) => GlslValue> = {
  min: (a, b) => zip(a as GlslValue, b as GlslValue, Math.min),
  max: (a, b) => zip(a as GlslValue, b as GlslValue, Math.max),
  pow: (a, b) => zip(a as GlslValue, b as GlslValue, Math.pow),
  step: (e, x) => zip(e as GlslValue, x as GlslValue, (p, q) => (q < p ? 0 : 1)),
  mix: (a, b, t) => zip(zip(a as GlslValue, zip(1, t as GlslValue, (p, q) => p - q), (p, q) => p * q), zip(b as GlslValue, t as GlslValue, (p, q) => p * q), (p, q) => p + q),
  dot: (a, b) => (zip(a as GlslValue, b as GlslValue, (p, q) => p * q) as number[]).reduce((p, q) => f(p + q)),
  vec3: (...a) => (a.length === 1 && typeof a[0] === 'number' ? [a[0], a[0], a[0]] : a.flat()),
  vec4: (...a) => a.flat(),
};

/** `source` with each `#ifdef NAME` / `#else` / `#endif` (no nesting) settled by the names defined. */
export function glslBranch(source: string, defined: readonly string[]): string {
  return source.replace(/#ifdef (\w+)\n([\s\S]*?)(?:#else\n([\s\S]*?))?#endif/g, (_, name: string, yes: string, no?: string) => (defined.includes(name) ? yes : (no ?? '')));
}

/** Runs `source` over `env` (names to values) and returns the names it left. */
export function runGlsl(source: string, env: Readonly<Record<string, GlslValue>>): Record<string, GlslValue> {
  const vars: Record<string, GlslValue> = { ...env };
  for (const line of source.replace(/\/\/.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean)) {
    const m = /^(?:(?:float|vec3|vec4)\s+)?([A-Za-z_]\w*)(\.rgb)?\s*(\/?=)(?!=)([\s\S]+)$/.exec(line);
    if (!m) throw new Error(`glsl-eval: cannot read the statement "${line}"`);
    const [, name, , how, expr] = m as unknown as [string, string, string | undefined, string, string];
    const value = evaluate(expr, vars);
    vars[name] = how === '/=' ? zip(vars[name] as GlslValue, value, (a, b) => a / b) : value;
  }
  return vars;
}

function evaluate(expr: string, vars: Readonly<Record<string, GlslValue>>): GlslValue {
  const tokens = expr.match(/\d+\.?\d*(?:e[-+]?\d+)?|[A-Za-z_]\w*|\S/g) ?? [];
  let i = 0;
  const eat = (t: string): void => {
    if (tokens[i++] !== t) throw new Error(`glsl-eval: expected "${t}" in "${expr}"`);
  };
  const primary = (): GlslValue => {
    const t = tokens[i++];
    if (t === undefined) throw new Error(`glsl-eval: "${expr}" ends early`);
    let v: GlslValue;
    if (t === '-') return zip(0, primary(), (a, b) => a - b);
    if (t === '(') {
      v = ternary();
      eat(')');
    } else if (/^\d/.test(t)) v = f(Number(t));
    else if (tokens[i] === '(') {
      const call = CALLS[t];
      if (!call) throw new Error(`glsl-eval: no function "${t}"`);
      i++;
      const args = [ternary()];
      while (tokens[i] === ',') {
        i++;
        args.push(ternary());
      }
      eat(')');
      v = call(...args);
    } else {
      const known = vars[t];
      if (known === undefined) throw new Error(`glsl-eval: "${t}" has no value`);
      v = known;
    }
    while (tokens[i] === '.') {
      const from = v;
      const read = [...(tokens[i + 1] as string)].map((c) => (from as number[])[COMPONENT[c] as number]);
      if (typeof from === 'number' || read.some((c) => c === undefined)) throw new Error(`glsl-eval: cannot swizzle in "${expr}"`);
      v = read.length === 1 ? (read[0] as number) : (read as number[]);
      i += 2;
    }
    return v;
  };
  const chain = (next: () => GlslValue, ops: Record<string, (a: number, b: number) => number>): GlslValue => {
    let v = next();
    for (let op = ops[tokens[i] as string]; op; op = ops[tokens[i] as string]) {
      i++;
      v = zip(v, next(), op);
    }
    return v;
  };
  const product = (): GlslValue => chain(primary, { '*': (a, b) => a * b, '/': (a, b) => a / b });
  const sum = (): GlslValue => chain(product, { '+': (a, b) => a + b, '-': (a, b) => a - b });
  const ternary = (): GlslValue => {
    const test = chain(sum, { '<': (a, b) => (a < b ? 1 : 0) });
    if (tokens[i] !== '?') return test;
    i++;
    const yes = ternary();
    eat(':');
    const no = ternary();
    return test === 1 ? yes : no;
  };
  const out = ternary();
  if (i !== tokens.length) throw new Error(`glsl-eval: "${tokens.slice(i).join(' ')}" is left over in "${expr}"`);
  return out;
}
