/**
 * The expressions of soft IOC rules (iocmng: a small part of Python), to show live which part of a
 * condition holds. Parsed and worked out here; never passed to eval.
 *
 * A value nobody knows is `undefined`. It stays undefined through sums and comparisons, but "false and ?"
 * is false and "true or ?" is true, as they will be whatever the missing value is.
 */
const OPS = ['**', '//', '==', '!=', '>=', '<=', '<', '>', '+', '-', '*', '/', '%', '(', ')', ',', '[', ']'];
const WORDS = new Set(['and', 'or', 'not', 'if', 'else', 'in', 'is']);
const CONSTANTS = { True: true, False: false, None: null };
const COMPARE = new Set(['==', '!=', '>=', '<=', '<', '>']);

function tokenize(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i += 1; continue; }
    const rest = src.slice(i);
    const num = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(rest);
    const id = /^[A-Za-z_]\w*/.exec(rest);
    const str = /^(?:"([^"\\]*)"|'([^'\\]*)')/.exec(rest);
    const op = OPS.find((o) => rest.startsWith(o));
    const [t, text, v] = num ? ['num', num[0], Number(num[0])] : id ? [WORDS.has(id[0]) ? 'op' : 'id', id[0], id[0]]
      : str ? ['str', str[0], str[1] ?? str[2]] : op ? ['op', op, op] : [];
    if (!t) throw new Error(`Unexpected "${c}"`);
    out.push({ t, v, at: i, end: i + text.length });
    i += text.length;
  }
  return out;
}

/** { ast, names } of an expression. Every node knows its place in the text (`at`, `end`). */
export function parse(text) {
  const src = String(text ?? '');
  const toks = tokenize(src);
  const names = new Set();
  let p = 0;
  const is = (v) => toks[p]?.t === 'op' && toks[p].v === v;
  const eat = (v) => { if (!is(v)) throw new Error(toks[p] ? `Expected "${v}"` : 'Unexpected end'); p += 1; return toks[p - 1]; };

  function atom() {
    const tok = toks[p];
    if (!tok) throw new Error('Unexpected end');
    p += 1;
    if (tok.t === 'num' || tok.t === 'str') return { k: 'value', v: tok.v, at: tok.at, end: tok.end };
    if (tok.t === 'id') {
      if (is('(')) {
        p += 1;
        const args = [];
        while (!is(')')) { args.push(choice()); if (!is(')')) eat(','); }
        return { k: 'call', fn: tok.v, args, at: tok.at, end: eat(')').end };
      }
      if (Object.hasOwn(CONSTANTS, tok.v)) return { k: 'value', v: CONSTANTS[tok.v], at: tok.at, end: tok.end };
      names.add(tok.v);
      return { k: 'name', v: tok.v, at: tok.at, end: tok.end };
    }
    if (tok.v === '(') { const e = choice(); return { ...e, at: tok.at, end: eat(')').end }; }
    throw new Error(`Unexpected "${tok.v}"`);
  }
  function power() {
    const a = atom();
    if (!is('**')) return a;
    p += 1;
    const b = sign();
    return { k: 'sum', op: '**', a, b, at: a.at, end: b.end };
  }
  function sign() {
    if (!is('-') && !is('+')) return power();
    const tok = toks[p];
    p += 1;
    const a = sign();
    return { k: 'sign', op: tok.v, a, at: tok.at, end: a.end };
  }
  const left = (next, ops) => () => {
    let a = next();
    while (toks[p]?.t === 'op' && ops.includes(toks[p].v)) {
      const op = toks[p].v;
      p += 1;
      const b = next();
      a = { k: 'sum', op, a, b, at: a.at, end: b.end };
    }
    return a;
  };
  const sum = left(left(sign, ['*', '/', '//', '%']), ['+', '-']);
  function comparison() {
    const first = sum();
    const rest = [];
    while (toks[p]?.t === 'op' && COMPARE.has(toks[p].v)) { const op = toks[p].v; p += 1; rest.push([op, sum()]); }
    return rest.length ? { k: 'compare', first, rest, at: first.at, end: rest.at(-1)[1].end } : first;
  }
  function not() {
    if (!is('not')) return comparison();
    const { at } = toks[p];
    p += 1;
    const a = not();
    return { k: 'not', a, at, end: a.end };
  }
  const joined = (word, next) => () => {
    const items = [next()];
    while (is(word)) { p += 1; items.push(next()); }
    return items.length > 1 ? { k: word, items, at: items[0].at, end: items.at(-1).end } : items[0];
  };
  const or = joined('or', joined('and', not));
  function choice() {
    const a = or();
    if (!is('if')) return a;
    p += 1;
    const test = or();
    eat('else');
    const b = choice();
    return { k: 'if', test, a, b, at: a.at, end: b.end };
  }

  const ast = choice();
  if (toks[p]) throw new Error(`Unexpected "${toks[p].v}"`);
  return { ast, names: [...names], text: src };
}

const list = (v) => (Array.isArray(v) || ArrayBuffer.isView(v) ? [...v] : [v]);
const mean = (v) => (v.length ? v.reduce((s, x) => s + x, 0) / v.length : 0);
const variance = (v) => { if (v.length < 2) return 0; const m = mean(v); return v.reduce((s, x) => s + (x - m) ** 2, 0) / v.length; };
const diff = (v) => v.slice(1).map((x, i) => x - v[i]);
/** Python's round: a half goes to the even neighbour. */
const round = (x, digits = 0) => { const f = 10 ** digits; const y = x * f; const r = Math.round(y); return (Math.abs(y % 1) === 0.5 && r % 2 ? r - 1 : r) / f; };
const spread = (args) => (args.length === 1 ? list(args[0]) : args);
export const FUNCTIONS = {
  abs: Math.abs, sqrt: Math.sqrt, exp: Math.exp, pow: (a, b) => a ** b, floor: Math.floor, ceil: Math.ceil, round,
  log: (x, base) => (base === undefined ? Math.log(x) : Math.log(x) / Math.log(base)),
  clamp: (v, low, high) => Math.max(low, Math.min(high, v)),
  min: (...a) => Math.min(...spread(a)), max: (...a) => Math.max(...spread(a)),
  any_of: (...a) => a.some(Boolean), all_of: (...a) => a.every(Boolean), count_true: (...a) => a.filter(Boolean).length,
  mean: (v) => mean(list(v)), variance: (v) => variance(list(v)), std: (v) => Math.sqrt(variance(list(v))),
  rms: (v) => Math.sqrt(mean(list(v).map((x) => x * x))),
  median: (v) => { const s = list(v).sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : s.length ? (s[m - 1] + s[m]) / 2 : 0; },
  length: (v) => list(v).length, sum_of: (v) => list(v).reduce((s, x) => s + x, 0), diff: (v) => diff(list(v)), derivative: (v) => diff(list(v)),
  last: (v, n = 1) => (n === 1 ? list(v).at(-1) : list(v).slice(-n)),
  moving_avg: (v, window) => mean(window ? list(v).slice(-window) : list(v)),
};

const SUMS = {
  '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => a / b, '**': (a, b) => a ** b,
  '//': (a, b) => Math.floor(a / b), '%': (a, b) => ((a % b) + b) % b,
};
const number = (v) => (typeof v === 'boolean' ? Number(v) : v);
const TESTS = {
  '==': (a, b) => number(a) === number(b), '!=': (a, b) => number(a) !== number(b),
  '<': (a, b) => a < b, '>': (a, b) => a > b, '<=': (a, b) => a <= b, '>=': (a, b) => a >= b,
};
const known = (v) => (v === undefined || Number.isNaN(v) ? undefined : v);

/**
 * Work out `node`. `get(name)` gives a value, or undefined when it is not known.
 * `seen(node, value)` hears about every part that was worked out.
 */
export function evaluate(node, get, seen = () => {}) {
  const run = (n) => {
    const v = known(work(n));
    seen(n, v);
    return v;
  };
  const work = (n) => {
    switch (n.k) {
      case 'value': return n.v;
      case 'name': return get(n.v);
      case 'sign': { const a = run(n.a); return a === undefined ? a : n.op === '-' ? -a : +a; }
      case 'sum': {
        const [a, b] = [run(n.a), run(n.b)];
        if (a === undefined || b === undefined || (['/', '//', '%'].includes(n.op) && Number(b) === 0)) return undefined;
        return SUMS[n.op](number(a), number(b));
      }
      case 'compare': {
        let a = run(n.first);
        let out = true;
        for (const [op, next] of n.rest) {
          const b = run(next);
          if (a === undefined || b === undefined) out = out && undefined;
          else if (!TESTS[op](a, b)) out = false;
          a = b;
        }
        return out;
      }
      case 'not': { const a = run(n.a); return a === undefined ? a : !a; }
      case 'and': case 'or': {
        // Every part is worked out, so that each can be shown, but the outcome is the one Python gives.
        const stop = n.k === 'or';
        const all = n.items.map(run);
        const at = all.findIndex((v) => v !== undefined && Boolean(v) === stop);
        if (at >= 0) return all.slice(0, at).includes(undefined) ? stop : all[at];
        return all.includes(undefined) ? undefined : all.at(-1);
      }
      case 'if': { const t = run(n.test); const [a, b] = [run(n.a), run(n.b)]; return t === undefined ? undefined : t ? a : b; }
      case 'call': {
        const args = n.args.map(run);
        const fn = Object.hasOwn(FUNCTIONS, n.fn) ? FUNCTIONS[n.fn] : null;
        if (!fn) return undefined;
        if (n.fn === 'any_of' && args.some(Boolean)) return true;
        if (n.fn === 'all_of' && args.some((a) => a !== undefined && !a)) return false;
        return args.includes(undefined) ? undefined : fn(...args.map((a) => number(a)));
      }
      default: return undefined;
    }
  };
  return run(node);
}

const truth = (v) => (v === undefined ? null : Boolean(v));

/**
 * A condition as pieces of its text, each with whether it holds: true, false, or null when unknown.
 * Text between the tests (and, or, brackets) has no `holds`.
 */
export function explain(parsed, get) {
  const values = new Map();
  const holds = truth(evaluate(parsed.ast, get, (n, v) => values.set(n, v)));
  const tests = [];
  const collect = (n) => {
    if (n.k === 'and' || n.k === 'or') n.items.forEach(collect);
    else if (n.k === 'not' && ['and', 'or', 'not'].includes(n.a.k)) collect(n.a);
    else tests.push(n);
  };
  collect(parsed.ast);
  const pieces = [];
  let at = 0;
  for (const n of tests) {
    if (n.at > at) pieces.push({ text: parsed.text.slice(at, n.at) });
    pieces.push({ text: parsed.text.slice(n.at, n.end), holds: truth(values.get(n)) });
    at = n.end;
  }
  if (at < parsed.text.length) pieces.push({ text: parsed.text.slice(at) });
  return { holds, pieces };
}
