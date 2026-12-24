/**
 * GH-3114: a small INTERPRETER for the fragment `main()` three's `GLSLNodeBuilder` generates, so a spec can run the program a node
 * material really compiles to on numbers, instead of re-stating its wiring by hand.
 *
 * It reads exactly the shape that builder writes and nothing more: one statement a line; `name = expr;` and `name.xyzw = expr;`;
 * `if ( expr ) {`, `} else {`, `}`; expressions over floats, uints (`123u`, `uint(int(x))`), bools and vec2/3/4 with swizzles; the
 * built-ins listed in `CALLS`. Anything else THROWS, naming the line: a three version that writes a new form fails loudly here.
 *
 * Two properties the specs lean on:
 *  - a variable READ before any statement assigned it throws (GLSL would read garbage). So a value computed only inside a skipped
 *    `if` and read outside it is an error, not a silent wrong number;
 *  - `texture` and `textureGrad` are a callback, which sees the sampler's uniform value, the uv and (for `textureGrad`) the two
 *    gradients: the spec decides what an image holds and learns where, and at what footprint, it was sampled;
 *  - one fragment has no neighbours, so `dFdx`, `dFdy` and `fwidth` are a callback too: the spec says what the screen-space rate
 *    of the argument is, knowing it by its value. With no callback they return zero of the argument's shape.
 *
 * Test support only: no production module imports this file. three-free.
 */

/** A uint32, kept apart from a float so `*`, `+`, `^` and `>>` wrap as the GPU's do. */
class U {
  constructor(readonly u: number) {}
}
export type Value = number | boolean | U | readonly number[];
/** A sampler uniform's value, as the spec handed it in (a texture object). */
export type Sampler = object;
export interface RunOptions {
  /** A uniform, varying or other input by its GLSL name. `undefined` for an unknown name throws at the read. */
  readonly input: (name: string) => Value | Sampler | undefined;
  /** One texture sample: the sampler's input value, the uv, and for `textureGrad` its two gradient arguments. */
  readonly sample: (
    sampler: Sampler,
    uv: readonly [number, number],
    grad?: readonly [readonly [number, number], readonly [number, number]]
  ) => readonly [number, number, number, number];
  /** `dFdx`, `dFdy` or `fwidth` of an expression whose value at this fragment is `value`. Absent: zero of the value's shape. */
  readonly derivative?: (kind: 'dFdx' | 'dFdy' | 'fwidth', value: Value) => Value;
  /** Stop after the first statement that assigns this variable whole (default: run to the end). */
  readonly until?: string;
}

type Tok = { readonly t: 'num' | 'id' | 'op'; readonly s: string };
const TOKEN = /\s*(?:(\d+\.\d*(?:[eE][-+]?\d+)?|\.\d+(?:[eE][-+]?\d+)?|\d+(?:[eE][-+]?\d+)?)(u?)|([A-Za-z_][A-Za-z0-9_]*)|(>>|<<|<=|>=|==|!=|&&|\|\||[-+*/^<>(),.!]))/y;

function tokenize(src: string, where: string): Tok[] {
  const out: Tok[] = [];
  TOKEN.lastIndex = 0;
  let at = 0;
  while (at < src.length) {
    if (/^\s*$/.test(src.slice(at))) break;
    TOKEN.lastIndex = at;
    const m = TOKEN.exec(src);
    if (!m) throw new Error(`glsl-interp: cannot read "${src.slice(at, at + 24)}" (${where})`);
    if (m[1] !== undefined) out.push({ t: 'num', s: m[1] + (m[2] ?? '') });
    else if (m[3] !== undefined) out.push({ t: 'id', s: m[3] });
    else out.push({ t: 'op', s: m[4] as string });
    at = TOKEN.lastIndex;
  }
  return out;
}

const isVec = (x: unknown): x is readonly number[] => Array.isArray(x);
const num = (x: Value, where: string): number => {
  if (typeof x === 'number') return x;
  throw new Error(`glsl-interp: a float was expected (${where})`);
};
const map2 = (a: Value, b: Value, f: (x: number, y: number) => number, where: string): Value => {
  if (isVec(a) && isVec(b)) {
    if (a.length !== b.length) throw new Error(`glsl-interp: vec${a.length} with vec${b.length} (${where})`);
    return a.map((x, i) => f(x, b[i] as number));
  }
  if (isVec(a)) return a.map((x) => f(x, num(b, where)));
  if (isVec(b)) return b.map((y) => f(num(a, where), y));
  return f(num(a, where), num(b, where));
};
const map1 = (a: Value, f: (x: number) => number, where: string): Value => (isVec(a) ? a.map(f) : f(num(a, where)));
const SWIZZLE: Readonly<Record<string, number>> = { x: 0, y: 1, z: 2, w: 3, r: 0, g: 1, b: 2, a: 3 };
const smooth = (e0: number, e1: number, x: number): number => {
  const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1);
  return t * t * (3 - 2 * t);
};

/** Runs `main()`'s statements over `env` (the variables). Returns `env`. */
export function runGlslMain(source: string, opts: RunOptions): Map<string, Value> {
  const start = source.indexOf('void main()');
  if (start < 0) throw new Error('glsl-interp: no main()');
  const lines = source.slice(start).split('\n');
  const env = new Map<string, Value>();

  const read = (name: string, where: string): Value | Sampler => {
    const v = env.get(name);
    if (v !== undefined) return v;
    const given = opts.input(name);
    if (given === undefined) throw new Error(`glsl-interp: "${name}" is read before anything set it (${where})`);
    return given;
  };

  const call = (name: string, args: Array<Value | Sampler>, where: string): Value => {
    const v = (i: number): Value => args[i] as Value;
    const n = (i: number): number => num(v(i), `${name} ${where}`);
    switch (name) {
      case 'vec2':
      case 'vec3':
      case 'vec4': {
        const size = Number(name[3]);
        const flat = args.flatMap((a) => (isVec(a) ? [...a] : [num(a as Value, `${name} ${where}`)]));
        if (flat.length === 1) return Array.from({ length: size }, () => flat[0] as number);
        if (flat.length !== size) throw new Error(`glsl-interp: ${name} of ${flat.length} components (${where})`);
        return flat;
      }
      case 'float': {
        const a = v(0);
        return a instanceof U ? a.u : typeof a === 'boolean' ? Number(a) : num(a, where);
      }
      case 'int':
        return Math.trunc(n(0));
      case 'uint': {
        const a = v(0);
        return a instanceof U ? a : new U(num(a, where) >>> 0);
      }
      case 'bool': {
        const a = v(0);
        return a instanceof U ? a.u !== 0 : typeof a === 'boolean' ? a : num(a, where) !== 0;
      }
      case 'texture':
      case 'textureGrad': {
        const uv = v(1);
        if (!isVec(uv) || uv.length !== 2) throw new Error(`glsl-interp: ${name} needs a vec2 uv (${where})`);
        if (name === 'texture') return opts.sample(args[0] as Sampler, [uv[0] as number, uv[1] as number]);
        const gx = v(2);
        const gy = v(3);
        if (!isVec(gx) || gx.length !== 2 || !isVec(gy) || gy.length !== 2) throw new Error(`glsl-interp: textureGrad needs two vec2 gradients (${where})`);
        return opts.sample(args[0] as Sampler, [uv[0] as number, uv[1] as number], [
          [gx[0] as number, gx[1] as number],
          [gy[0] as number, gy[1] as number],
        ]);
      }
      case 'dFdx':
      case 'dFdy':
      case 'fwidth':
        return opts.derivative === undefined ? map1(v(0), () => 0, where) : opts.derivative(name, v(0));
      case 'floor':
        return map1(v(0), Math.floor, where);
      case 'abs':
        return map1(v(0), Math.abs, where);
      case 'max':
        return map2(v(0), v(1), Math.max, where);
      case 'min':
        return map2(v(0), v(1), Math.min, where);
      case 'pow':
        return map2(v(0), v(1), Math.pow, where);
      case 'step':
        return map2(v(0), v(1), (edge, x) => (x < edge ? 0 : 1), where);
      case 'mix': {
        const t = v(2);
        return map2(map2(v(0), map1(t, (x) => 1 - x, where), (x, y) => x * y, where), map2(v(1), t, (x, y) => x * y, where), (x, y) => x + y, where);
      }
      case 'smoothstep': {
        const x = v(2);
        if (isVec(x)) return x.map((xi) => smooth(n(0), n(1), xi));
        return smooth(n(0), n(1), num(x, where));
      }
      case 'clamp':
        return map1(v(0), (x) => Math.min(Math.max(x, n(1)), n(2)), where);
      case 'dot': {
        const a = v(0);
        const b = v(1);
        if (!isVec(a) || !isVec(b) || a.length !== b.length) throw new Error(`glsl-interp: dot of unlike vectors (${where})`);
        return a.reduce((acc, x, i) => acc + x * (b[i] as number), 0);
      }
      case 'normalize': {
        const a = v(0);
        if (!isVec(a)) throw new Error(`glsl-interp: normalize of a scalar (${where})`);
        const len = Math.hypot(...a);
        return a.map((x) => x / len);
      }
      default:
        throw new Error(`glsl-interp: no built-in "${name}" (${where})`);
    }
  };

  /** A precedence-climbing parser that evaluates as it goes. */
  const evaluate = (toks: readonly Tok[], where: string): Value | Sampler => {
    let p = 0;
    const peek = (): Tok | undefined => toks[p];
    const take = (s?: string): Tok => {
      const t = toks[p++];
      if (t === undefined || (s !== undefined && t.s !== s)) throw new Error(`glsl-interp: "${s ?? 'a token'}" expected, got "${t?.s ?? 'the end'}" (${where})`);
      return t;
    };
    const LEVELS: ReadonlyArray<readonly string[]> = [['||'], ['&&'], ['^'], ['==', '!='], ['<', '>', '<=', '>='], ['<<', '>>'], ['+', '-'], ['*', '/']];
    const binary = (op: string, a: Value, b: Value): Value => {
      if (a instanceof U || b instanceof U) {
        if (!(a instanceof U) || !(b instanceof U)) throw new Error(`glsl-interp: uint ${op} with a non-uint (${where})`);
        switch (op) {
          case '*':
            return new U(Math.imul(a.u, b.u) >>> 0);
          case '+':
            return new U((a.u + b.u) >>> 0);
          case '^':
            return new U((a.u ^ b.u) >>> 0);
          case '>>':
            return new U(a.u >>> b.u);
          default:
            throw new Error(`glsl-interp: uint operator "${op}" (${where})`);
        }
      }
      if (typeof a === 'boolean' || typeof b === 'boolean') {
        if (op === '&&') return Boolean(a) && Boolean(b);
        if (op === '||') return Boolean(a) || Boolean(b);
        throw new Error(`glsl-interp: bool operator "${op}" (${where})`);
      }
      switch (op) {
        case '+':
          return map2(a, b, (x, y) => x + y, where);
        case '-':
          return map2(a, b, (x, y) => x - y, where);
        case '*':
          return map2(a, b, (x, y) => x * y, where);
        case '/':
          return map2(a, b, (x, y) => x / y, where);
        case '<':
          return num(a, where) < num(b, where);
        case '>':
          return num(a, where) > num(b, where);
        case '<=':
          return num(a, where) <= num(b, where);
        case '>=':
          return num(a, where) >= num(b, where);
        case '==':
          return num(a, where) === num(b, where);
        case '!=':
          return num(a, where) !== num(b, where);
        default:
          throw new Error(`glsl-interp: operator "${op}" (${where})`);
      }
    };
    const primary = (): Value | Sampler => {
      const t = take();
      let val: Value | Sampler;
      if (t.t === 'num') val = t.s.endsWith('u') ? new U(Number(t.s.slice(0, -1)) >>> 0) : Number(t.s);
      else if (t.t === 'op' && t.s === '(') {
        val = expr(0);
        take(')');
      } else if (t.t === 'op' && t.s === '-') {
        const inner = primary() as Value;
        val = map1(inner, (x) => -x, where);
      } else if (t.t === 'op' && t.s === '!') {
        val = !(primary() as boolean);
      } else if (t.t === 'id') {
        if (peek()?.s === '(') {
          take('(');
          const args: Array<Value | Sampler> = [];
          if (peek()?.s !== ')') {
            args.push(expr(0));
            while (peek()?.s === ',') {
              take(',');
              args.push(expr(0));
            }
          }
          take(')');
          val = call(t.s, args, where);
        } else if (t.s === 'true' || t.s === 'false') val = t.s === 'true';
        else val = read(t.s, where);
      } else throw new Error(`glsl-interp: unexpected "${t.s}" (${where})`);
      while (peek()?.s === '.') {
        take('.');
        const sw = take().s;
        if (!isVec(val)) throw new Error(`glsl-interp: .${sw} of a non-vector (${where})`);
        const picked = [...sw].map((c) => {
          const i = SWIZZLE[c];
          if (i === undefined || i >= (val as readonly number[]).length) throw new Error(`glsl-interp: swizzle .${sw} (${where})`);
          return (val as readonly number[])[i] as number;
        });
        val = picked.length === 1 ? (picked[0] as number) : picked;
      }
      return val;
    };
    const expr = (level: number): Value | Sampler => {
      if (level >= LEVELS.length) return primary();
      let left = expr(level + 1);
      while (peek() !== undefined && (LEVELS[level] as readonly string[]).includes((peek() as Tok).s)) {
        const op = take().s;
        const right = expr(level + 1);
        left = binary(op, left as Value, right as Value);
      }
      return left;
    };
    const out = expr(0);
    if (p !== toks.length) throw new Error(`glsl-interp: trailing "${toks[p]?.s}" (${where})`);
    return out;
  };

  /** One frame per open `if`: whether its enclosing code runs, and whether the branch now being read runs. */
  const stack: Array<{ outer: boolean; cond: boolean; live: boolean }> = [];
  const live = (): boolean => stack.every((f) => f.live);
  for (let i = 1; i < lines.length; i++) {
    const raw = (lines[i] as string).trim();
    const where = `main line ${i + 1}: ${raw.slice(0, 60)}`;
    if (raw === '' || raw.startsWith('//')) continue;
    const opened = /^if \((.*)\) \{$/.exec(raw);
    if (opened) {
      const outer = live();
      const cond = outer ? evaluate(tokenize(opened[1] as string, where), where) : false;
      if (typeof cond !== 'boolean') throw new Error(`glsl-interp: an if on a non-bool (${where})`);
      stack.push({ outer, cond, live: outer && cond });
      continue;
    }
    if (raw === '} else {') {
      const f = stack[stack.length - 1];
      if (f === undefined) throw new Error(`glsl-interp: else with no if (${where})`);
      f.live = f.outer && !f.cond;
      continue;
    }
    if (raw === '}') {
      if (stack.length === 0) return env;
      stack.pop();
      continue;
    }
    const assign = /^([A-Za-z_][A-Za-z0-9_]*)(?:\.([xyzwrgba]))? = (.*);$/.exec(raw);
    if (!assign) throw new Error(`glsl-interp: a statement this interpreter does not read (${where})`);
    if (!live()) continue;
    const [, name, comp, rhs] = assign as unknown as [string, string, string | undefined, string];
    const value = evaluate(tokenize(rhs, where), where) as Value;
    if (comp === undefined) env.set(name, value);
    else {
      const cur = env.get(name);
      if (!isVec(cur)) throw new Error(`glsl-interp: .${comp} of an unset or scalar variable (${where})`);
      const next = [...cur];
      next[SWIZZLE[comp] as number] = num(value, where);
      env.set(name, next);
    }
    if (comp === undefined && opts.until === name) return env;
  }
  throw new Error('glsl-interp: main() never closed');
}
