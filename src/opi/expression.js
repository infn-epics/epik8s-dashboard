/**
 * Expressions used by displays: rule conditions ("pv0 == 1 && pvStr1 != ''") and
 * formula PVs ("=`A:B`^2 / 1E8"). Parsed and evaluated here; never passed to eval.
 *
 * In a formula, `name` and 'name' are PVs and "text" is a string, and a bare word
 * may be a PV name. In a rule both quotes make strings and bare words are the rule's
 * inputs (pv0, pvInt0, pvStr0, pvSev0).
 */
const OPS = ['**', '===', '!==', '==', '!=', '>=', '<=', '&&', '||', '<', '>', '+', '-', '*', '/', '^', '%', '!', '?', ':', '(', ')', ',', '&', '|'];

function tokenize(src, formula) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i += 1; continue; }
    if (c === '"' || c === "'" || c === '`') {
      const end = src.indexOf(c, i + 1);
      if (end < 0) throw new Error(`Missing closing ${c}`);
      out.push({ t: c === '"' || (c === "'" && !formula) ? 'str' : 'pv', v: src.slice(i + 1, end) });
      i = end + 1;
      continue;
    }
    const num = /^(0x[0-9a-f]+|(\d+\.?\d*|\.\d+)(e[+-]?\d+)?)/i.exec(src.slice(i));
    if (num) { out.push({ t: 'num', v: Number(num[0]) }); i += num[0].length; continue; }
    const id = (formula ? /^[A-Za-z_][\w.$]*(:[\w.$]+)*/ : /^[A-Za-z_][\w.]*/).exec(src.slice(i));
    if (id) {
      i += id[0].length;
      const w = id[0];
      if (w === 'and') out.push({ t: 'op', v: '&&' });
      else if (w === 'or') out.push({ t: 'op', v: '||' });
      else if (w === 'not') out.push({ t: 'op', v: '!' });
      else out.push({ t: 'id', v: w });
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (!op) throw new Error(`Unexpected "${c}"`);
    out.push({ t: 'op', v: op === '===' ? '==' : op === '!==' ? '!=' : op });
    i += op.length;
  }
  return out;
}

const num = (v) => (typeof v === 'string' && v.trim() !== '' ? Number(v) : typeof v === 'object' && v ? Number(v[0]) : Number(v));
const same = (a, b) => (typeof a === 'string' && typeof b === 'string' ? a === b : num(a) === num(b));
const truthy = (v) => (typeof v === 'string' ? v !== '' && v !== 'false' : !!v && !Number.isNaN(v));
const flat = (args) => args.flatMap((a) => (Array.isArray(a) || ArrayBuffer.isView(a) ? [...a] : [a])).map(num);

export const FUNCTIONS = {
  abs: (x) => Math.abs(num(x)), sqrt: (x) => Math.sqrt(num(x)), exp: (x) => Math.exp(num(x)),
  log: (x) => Math.log(num(x)), ln: (x) => Math.log(num(x)), log10: (x) => Math.log10(num(x)),
  sin: (x) => Math.sin(num(x)), cos: (x) => Math.cos(num(x)), tan: (x) => Math.tan(num(x)),
  asin: (x) => Math.asin(num(x)), acos: (x) => Math.acos(num(x)), atan: (x) => Math.atan(num(x)),
  atan2: (a, b) => Math.atan2(num(a), num(b)), pow: (a, b) => num(a) ** num(b),
  floor: (x) => Math.floor(num(x)), ceil: (x) => Math.ceil(num(x)), round: (x) => Math.round(num(x)),
  int: (x) => Math.trunc(num(x)), float: num, str: (x) => String(x), len: (x) => x?.length ?? 0,
  toDegrees: (x) => num(x) * 180 / Math.PI, toRadians: (x) => num(x) * Math.PI / 180,
  fac: (x) => { let r = 1; for (let i = 2; i <= num(x); i += 1) r *= i; return r; },
  min: (...a) => Math.min(...flat(a)), max: (...a) => Math.max(...flat(a)),
  sum: (...a) => flat(a).reduce((s, x) => s + x, 0),
  avg: (...a) => { const f = flat(a); return f.reduce((s, x) => s + x, 0) / f.length; },
  concat: (...a) => a.join(''), strEqual: (a, b) => String(a) === String(b), strLen: (s) => String(s).length,
  strContains: (a, b) => String(a).includes(String(b)), elementAt: (a, i) => a?.[num(i)],
  arraySum: (a) => flat([a]).reduce((s, x) => s + x, 0), arraySize: (a) => a?.length ?? 1,
  arrayMax: (a) => Math.max(...flat([a])), arrayMin: (a) => Math.min(...flat([a])),
  highestSeverity: (...a) => a[0],
};
/** Java and JavaScript string methods used in rule conditions: pvStr0.indexOf("x"). */
const METHODS = {
  indexOf: (s, x) => String(s).indexOf(x), contains: (s, x) => String(s).includes(x), includes: (s, x) => String(s).includes(x),
  startsWith: (s, x) => String(s).startsWith(x), endsWith: (s, x) => String(s).endsWith(x), equals: (s, x) => String(s) === String(x),
};
const CONSTANTS = { true: true, false: false, True: true, False: false, PI: Math.PI, E: Math.E, INF: Infinity, NaN: NaN };

const LEVELS = [['||'], ['&&'], ['|'], ['&'], ['==', '!='], ['<', '>', '<=', '>='], ['+', '-'], ['*', '/', '%']];
const APPLY = {
  '==': same, '!=': (a, b) => !same(a, b),
  '<': (a, b) => num(a) < num(b), '>': (a, b) => num(a) > num(b),
  '<=': (a, b) => num(a) <= num(b), '>=': (a, b) => num(a) >= num(b),
  '+': (a, b) => (typeof a === 'string' || typeof b === 'string' ? String(a) + String(b) : num(a) + num(b)),
  '-': (a, b) => num(a) - num(b), '*': (a, b) => num(a) * num(b), '/': (a, b) => num(a) / num(b), '%': (a, b) => num(a) % num(b),
  '&': (a, b) => num(a) & num(b), '|': (a, b) => num(a) | num(b),
};

/**
 * Compile an expression to { names, run(get) }. `names` are the inputs it reads and
 * `get(name)` supplies them. Arrays are not worked on element by element.
 */
export function compile(src, { formula = false, functions = {} } = {}) {
  const toks = tokenize(src, formula);
  const names = new Set();
  let p = 0;
  const peek = (v) => toks[p]?.t === 'op' && toks[p].v === v;
  const eat = (v) => { if (!peek(v)) throw new Error(`Expected "${v}"`); p += 1; };

  const ref = (name) => { names.add(name); return (get) => get(name); };
  function primary() {
    const tok = toks[p];
    if (!tok) throw new Error('Unexpected end');
    p += 1;
    if (tok.t === 'num' || tok.t === 'str') return () => tok.v;
    if (tok.t === 'pv') return ref(tok.v);
    if (tok.t === 'id') {
      if (peek('(')) {
        const dot = tok.v.lastIndexOf('.');
        const method = dot > 0 && Object.hasOwn(METHODS, tok.v.slice(dot + 1)) ? METHODS[tok.v.slice(dot + 1)] : null;
        const own = Object.hasOwn(functions, tok.v) ? functions[tok.v] : Object.hasOwn(FUNCTIONS, tok.v) ? FUNCTIONS[tok.v] : null;
        if (!own && !method) throw new Error(`Unknown function ${tok.v}`);
        const self = method && !own ? ref(tok.v.slice(0, dot)) : null;
        const fn = own || method;
        p += 1;
        const args = [];
        while (!peek(')')) { args.push(ternary()); if (!peek(')')) eat(','); }
        p += 1;
        return (get) => fn(...(self ? [self(get)] : []), ...args.map((a) => a(get)));
      }
      if (Object.hasOwn(CONSTANTS, tok.v)) return () => CONSTANTS[tok.v];
      return ref(tok.v);
    }
    if (tok.v === '(') { const e = ternary(); eat(')'); return e; }
    throw new Error(`Unexpected "${tok.v}"`);
  }
  function unary() {
    if (peek('!')) { p += 1; const a = unary(); return (g) => !truthy(a(g)); }
    if (peek('-')) { p += 1; const a = unary(); return (g) => -num(a(g)); }
    if (peek('+')) { p += 1; return unary(); }
    const base = primary();
    if (peek('^') || peek('**')) { p += 1; const e = unary(); return (g) => num(base(g)) ** num(e(g)); }
    return base;
  }
  function binary(level) {
    if (level === LEVELS.length) return unary();
    let left = binary(level + 1);
    while (toks[p]?.t === 'op' && LEVELS[level].includes(toks[p].v)) {
      const op = toks[p].v;
      p += 1;
      const a = left;
      const b = binary(level + 1);
      if (op === '&&') left = (g) => truthy(a(g)) && truthy(b(g));
      else if (op === '||') left = (g) => truthy(a(g)) || truthy(b(g));
      else { const f = APPLY[op]; left = (g) => f(a(g), b(g)); }
    }
    return left;
  }
  function ternary() {
    const c = binary(0);
    if (!peek('?')) return c;
    p += 1;
    const a = ternary();
    eat(':');
    const b = ternary();
    return (g) => (truthy(c(g)) ? a(g) : b(g));
  }
  const run = ternary();
  if (p < toks.length) throw new Error(`Unexpected "${toks[p].v}"`);
  return { names: [...names], run, test: (get) => truthy(run(get)) };
}
