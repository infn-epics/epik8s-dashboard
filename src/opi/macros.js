/** Phoebus macros: $(NAME), ${NAME} and $(NAME=default), nested and escaped as \$(NAME). */

const MACRO = /\\?\$(?:\(([^(){}$]+)\)|\{([^(){}$]+)\})/;

/**
 * Replace the macros in `text`. `lookup(name)` returns a value or undefined.
 * Unknown macros stay visible, as they do in Phoebus.
 */
export function expand(text, lookup) {
  if (typeof text !== 'string' || !text.includes('$')) return text;
  let rest = text;
  let out = '';
  // Values may hold macros themselves; the limit stops $(A) = "$(A)".
  for (let n = 0; n < 200; n += 1) {
    const m = MACRO.exec(rest);
    if (!m) break;
    if (m[0][0] === '\\') { out += rest.slice(0, m.index) + m[0].slice(1); rest = rest.slice(m.index + m[0].length); continue; }
    const spec = m[1] ?? m[2];
    const eq = spec.indexOf('=');
    const name = (eq < 0 ? spec : spec.slice(0, eq)).trim();
    const value = lookup(name) ?? (eq < 0 ? undefined : spec.slice(eq + 1));
    if (value === undefined) {
      out += rest.slice(0, m.index) + m[0];
      rest = rest.slice(m.index + m[0].length);
    } else {
      // Continue from the start of the piece: the value may complete an outer $(…).
      rest = rest.slice(0, m.index) + value + rest.slice(m.index + m[0].length);
    }
  }
  return out + rest;
}

/** Macros of a child scope: `own` values may use the outer ones, and win over them. */
export function mergeMacros(outer, own) {
  if (!own || !Object.keys(own).length) return outer;
  const merged = { ...outer };
  for (const [k, v] of Object.entries(own)) merged[k] = expand(v, (n) => merged[n]);
  return merged;
}

/** Names of the macros still unresolved in a text. */
export function unresolved(text) {
  return typeof text === 'string' ? [...text.matchAll(/\$[({]([^(){}$=]+)[)}]/g)].map((m) => m[1]) : [];
}
