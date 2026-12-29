/**
 * Change one IOC, soft IOC or service in the text of a values file, and nothing else.
 *
 * The files are written by hand and full of comments, so they are never dumped again as a
 * whole: only the lines of the entry are replaced. Every result is read back and compared
 * with what was meant; an edit that would change anything else is refused.
 */
import { isCollection, isMap as isMapNode, isPair, isScalar, isSeq, parseDocument, visit } from 'yaml';
import { isMap, parseValues } from './beamlineFiles.js';

const ROOT = 'epicsConfiguration';
/** Sections that stand at the top of the file instead, as lists. */
const TOP = new Set(['softiocs']);
const OPTIONS = { uniqueKeys: false };

export function sameValue(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  if (a instanceof Date || b instanceof Date) return a instanceof Date && b instanceof Date && +a === +b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const [ka, kb] = [Object.keys(a), Object.keys(b)];
  return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && sameValue(a[k], b[k]));
}

/** @returns {{ data, error: string|null, warnings: string[] }} */
export function checkValues(text) {
  let data = null;
  try { data = parseValues(text); } catch (e) { return { data: null, error: e.message, warnings: [] }; }
  if (!isMap(data)) return { data: null, error: 'The file must be a YAML mapping', warnings: [] };
  const warnings = parseDocument(text, { uniqueKeys: true }).errors
    .filter((e) => e.code === 'DUPLICATE_KEY')
    .map((e) => {
      const line = e.linePos?.[0]?.line;
      const key = /^\s*(?:-\s+)?([^:#]+):/.exec(text.split('\n')[line - 1] || '')?.[1];
      return `Line ${line}: ${key ? `“${key.trim()}”` : 'a key'} is there twice; the last one counts`;
    });
  return { data, error: null, warnings };
}

// ─── Finding an entry ───────────────────────────────────────────────────

const lastPair = (map, key) => map.items.findLast((p) => String(p.key?.value ?? p.key) === key);
const nameOf = (item) => (isMapNode(item) ? String(lastPair(item, 'name')?.value?.value ?? '') : '');

/** The file keeps line numbers of every node: `range` is [start, end of the value, end of the node]. */
function open(text, section) {
  const doc = parseDocument(text, OPTIONS);
  if (doc.errors.length) throw new Error(doc.errors[0].message);
  const top = isMapNode(doc.contents) ? doc.contents : null;
  const root = top && !TOP.has(section) ? lastPair(top, ROOT) : null;
  const pair = TOP.has(section) ? top && lastPair(top, section) : isMapNode(root?.value) ? lastPair(root.value, section) : null;
  const box = isCollection(pair?.value) ? pair.value : null;
  return { root, pair, box };
}

const lineStart = (text, at) => text.lastIndexOf('\n', at - 1) + 1;
const lineEnd = (text, at) => { const i = text.indexOf('\n', at); return i < 0 ? text.length : i; };

const trimEnd = (text, at) => { let i = at; while (i > 0 && /\s/.test(text[i - 1])) i -= 1; return i; };

/** Offset after the last character the node is made of, without the comments that follow it. */
function contentEnd(node) {
  if (!node) return 0;
  if (isPair(node)) return Math.max(contentEnd(node.key), contentEnd(node.value));
  if (isCollection(node) && !node.flow && node.items.length) return Math.max(...node.items.map(contentEnd));
  return node.range?.[1] ?? 0;
}

/** End of a value that starts at `from`; `from` itself when nothing is written there. */
const valueEnd = (text, node, from) => {
  const empty = !node || (isScalar(node) && node.value === null && !node.source);
  return empty ? from : Math.max(from, trimEnd(text, contentEnd(node)));
};

/** Whole lines of an item of a block collection. */
function blockOf(text, item) {
  const node = isPair(item) ? item.key : item;
  let at = node.range[0];
  const start = lineStart(text, at);
  if (!isPair(item)) at = start + /^\s*/.exec(text.slice(start, at))[0].length; // the dash
  if (/\S/.test(text.slice(start, at))) throw new Error('This entry shares its line with something else: edit it as YAML');
  return { start, end: lineEnd(text, Math.max(at, trimEnd(text, contentEnd(item)))), indent: at - start };
}

function find(text, section, key) {
  const { pair, box } = open(text, section);
  if (!box || box.flow) throw new Error(`“${key}” is not in a list this editor can change: edit it as YAML`);
  const item = isSeq(box) ? box.items.findLast((i) => nameOf(i) === key) : lastPair(box, key);
  if (!item) throw new Error(`“${key}” is not in this file any more`);
  return { box, pair, item, ...blockOf(text, item) };
}

const reindent = (s, n) => s.split('\n').map((l) => (l ? ' '.repeat(n) + l : l)).join('\n');

// ─── Writing values ─────────────────────────────────────────────────────

/** Helm reads YAML 1.1, where these plain words and forms are not strings. */
const NOT_PLAIN = /^(y|yes|n|no|on|off|true|false|null|~|[-+]?(\d[\d_]*)?(\.\d*)?([eE][-+]?\d+)?|0[xob][\da-f_]+|[-+]?\d[\d_]*(:[0-5]?\d)+(\.\d*)?|[-+]?\.(inf|nan)|\d{4}-\d\d?-\d\d?.*)$/i;

function create(doc, value) {
  const node = doc.createNode(value);
  const protect = (n) => { if (typeof n.value === 'string' && NOT_PLAIN.test(n.value)) n.type = 'QUOTE_DOUBLE'; };
  if (isScalar(node)) protect(node); else visit(node, { Scalar: (_, n) => protect(n) });
  return node;
}

/** Write as the file does: are list items indented below their key? */
const indentsLists = (text) => {
  const m = /^( *)(- )?[^\s#-][^\n]*:[ ]*(?:#[^\n]*)?\n(?:[ ]*(?:#[^\n]*)?\n)*( *)- /m.exec(text);
  return !m || m[3].length > m[1].length + (m[2] ? 2 : 0);
};

/** `value` as YAML text, without the newline at the end. Flow is the one-line form. */
function print(value, { indentSeq = true, flow = false, quote = null } = {}) {
  const doc = parseDocument('');
  doc.contents = create(doc, value);
  if (flow && isCollection(doc.contents)) doc.contents.flow = true;
  if (quote && typeof value === 'string' && isScalar(doc.contents)) doc.contents.type = quote;
  return doc.toString({ lineWidth: 0, indentSeq, flowCollectionPadding: false }).replace(/\n+$/, '');
}

const isBlock = (v) => typeof v === 'object' && v !== null && !(v instanceof Date) && Object.keys(v).length > 0;
const plainColumn = (text, at) => at - lineStart(text, at);

/** Same items at both ends of two lists: how many at the start, how many at the end. */
function commonEnds(a, b) {
  let head = 0;
  while (head < a.length && head < b.length && sameValue(a[head], b[head])) head += 1;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && sameValue(a[a.length - 1 - tail], b[b.length - 1 - tail])) tail += 1;
  return [head, tail];
}

/**
 * Collect in `edits` ({ from, to, put }) what turns `node`, whose value is `prev`, into `next`.
 * `from` is where the text of the value may start: after the colon or the dash.
 */
function patch(ctx, node, prev, next, from, column) {
  if (sameValue(prev, next)) return;
  const { text, edits, indentSeq } = ctx;
  const open_ = isCollection(node) && !node.flow && node.items.length > 0;

  if (open_ && isMapNode(node) && isMap(prev) && isMap(next) && Object.keys(next).length) {
    const at = node.items[0].key.range[0];
    const col = plainColumn(text, at);
    const gone = (p) => { const k = String(p.key?.value ?? p.key); return k !== '<<' && !Object.hasOwn(next, k); };
    node.items.forEach((p, i) => {
      if (!gone(p)) return;
      const start = lineStart(text, p.key.range[0]);
      if (!/\S/.test(text.slice(start, p.key.range[0]))) edits.push({ from: start, to: blockOf(text, p).end + 1, put: '' });
      // The first key shares its line with the dash of a list: move the next one up.
      else if (node.items[i + 1]) edits.push({ from: p.key.range[0], to: node.items[i + 1].key.range[0], put: '' });
      else throw new Error('Nothing is left to keep here');
    });
    const added = {};
    for (const [k, v] of Object.entries(next)) {
      const p = lastPair(node, k);
      if (p) patch(ctx, p.value, prev[k], v, text.indexOf(':', p.key.range[1] - 1) + 1, col); else added[k] = v;
    }
    if (Object.keys(added).length) {
      const end = lineEnd(text, trimEnd(text, contentEnd(node)));
      edits.push({ from: end, to: end, put: `\n${reindent(print(added, { indentSeq }), col)}` });
    }
    return;
  }

  if (open_ && isSeq(node) && Array.isArray(prev) && Array.isArray(next) && next.length && prev.length === node.items.length) {
    const blocks = node.items.map((i) => blockOf(text, i));
    const [head, tail] = commonEnds(prev, next);
    const [oldN, newN] = [prev.length - head - tail, next.length - head - tail];
    const both = Math.min(oldN, newN);
    for (let i = head; i < head + both; i += 1) patch(ctx, node.items[i], prev[i], next[i], blocks[i].start + blocks[i].indent + 1, blocks[i].indent);
    for (let i = head + both; i < head + oldN; i += 1) edits.push({ from: blocks[i].start, to: blocks[i].end + 1, put: '' });
    if (newN > both) {
      const put = reindent(print(next.slice(head + both, head + newN), { indentSeq }), blocks[0].indent);
      const i = head + both - 1;
      edits.push(i < 0 ? { from: blocks[0].start, to: blocks[0].start, put: `${put}\n` } : { from: blocks[i].end, to: blocks[i].end, put: `\n${put}` });
    }
    return;
  }

  if (isCollection(node) && node.flow && node.items.length && patchFlow(ctx, node, prev, next, column)) return;

  // Replace the value as a whole; a comment on its line stays.
  const end = valueEnd(text, node, from);
  if (isBlock(next) && !ctx.flow && !(isCollection(node) && node.flow && node.items.length)) {
    const note = open_ ? '' : text.slice(end, lineEnd(text, end)).trim();
    const inner = column + (Array.isArray(next) && !indentSeq ? 0 : 2);
    edits.push({ from, to: open_ ? end : lineEnd(text, end), put: `${note ? ` ${note}` : ''}\n${reindent(print(next, { indentSeq }), inner)}` });
    return;
  }
  const quote = isScalar(node) && /^QUOTE/.test(node.type || '') ? node.type : null;
  let put = print(next, { flow: true, quote });
  if (put.includes('\n')) put = JSON.stringify(next);
  if (isCollection(node) && isBlock(next) && text[node.range[0] + 1] === ' ') put = `${put[0]} ${put.slice(1, -1)} ${put.at(-1)}`;
  edits.push({ from, to: end, put: ` ${put}` });
}

/** The same inside { … } and [ … ]. False when the change is not a simple one: the whole is then written again. */
function patchFlow(ctx, node, prev, next, column) {
  const { text, edits } = ctx;
  const inside = { ...ctx, flow: true };
  const bounds = node.items.map((i) => [(isPair(i) ? i.key : i)?.range?.[0], contentEnd(i)]);
  if (bounds.some(([a]) => a == null)) return false;
  const drop = (i) => edits.push(i + 1 < bounds.length ? { from: bounds[i][0], to: bounds[i + 1][0], put: '' } : { from: bounds[i - 1][1], to: bounds[i][1], put: '' });
  const add = (i, put) => edits.push(i < 0 ? { from: bounds[0][0], to: bounds[0][0], put: `${put}, ` } : { from: bounds[i][1], to: bounds[i][1], put: `, ${put}` });
  const inline = (v) => print(v, { flow: true });

  if (isMapNode(node) && isMap(prev) && isMap(next)) {
    const keys = node.items.map((p) => String(p.key?.value ?? p.key));
    const gone = keys.map((k, i) => (k !== '<<' && !Object.hasOwn(next, k) ? i : -1)).filter((i) => i >= 0);
    const added = Object.keys(next).filter((k) => !keys.includes(k));
    if (gone.length > 1 || (gone.length && (added.length || keys.length === 1))) return false;
    for (const k of new Set(keys)) {
      const p = lastPair(node, k);
      if (Object.hasOwn(next, k)) patch(inside, p.value, prev[k], next[k], text.indexOf(':', p.key.range[1] - 1) + 1, column);
    }
    gone.forEach(drop);
    if (added.length) add(keys.length - 1, added.map((k) => inline({ [k]: next[k] }).slice(1, -1)).join(', '));
    return true;
  }
  if (isSeq(node) && Array.isArray(prev) && Array.isArray(next) && next.length && prev.length === bounds.length) {
    const [head, tail] = commonEnds(prev, next);
    const [oldN, newN] = [prev.length - head - tail, next.length - head - tail];
    if (oldN === newN) {
      for (let i = head; i < head + newN; i += 1) {
        const at = edits.length;
        patch(inside, node.items[i], prev[i], next[i], bounds[i][0], column);
        for (const e of edits.slice(at)) if (e.from === bounds[i][0] && e.to > e.from) e.put = e.put.trimStart();
      }
      return true;
    }
    if (oldN === 1 && newN === 0) { drop(head); return true; }
    if (oldN === 0) { add(head - 1, next.slice(head, head + newN).map(inline).join(', ')); return true; }
  }
  return false;
}

function applyEdits(text, edits) {
  let out = text;
  for (const e of [...edits].sort((a, b) => b.from - a.from || b.to - a.to)) out = out.slice(0, e.from) + e.put + out.slice(e.to);
  return out;
}

/** Read the result back: only `change` may have happened to the data. */
function verified(before, after, change) {
  const want = parseValues(before);
  change(want);
  let got;
  try { got = parseValues(after); } catch { got = undefined; }
  if (!sameValue(got, want)) throw new Error('This change cannot be written here without touching something else: use the YAML view');
  return after;
}

const sectionOf = (data, section) => (TOP.has(section) ? data : data[ROOT])[section];

export function setEntry(text, section, key, value, newKey = key) {
  const { box, item, start, indent } = find(text, section, key);
  const all = sectionOf(parseValues(text), section);
  const ctx = { text, edits: [], indentSeq: indentsLists(text) };
  if (isSeq(box)) patch(ctx, item, all.findLast((i) => String(i?.name) === key), value, start + indent + 1, indent);
  else {
    patch(ctx, item.value, all[key], value, text.indexOf(':', item.key.range[1] - 1) + 1, indent);
    if (newKey !== key) ctx.edits.push({ from: item.key.range[0], to: item.key.range[1], put: print(newKey, { quote: /^QUOTE/.test(item.key.type || '') ? item.key.type : null }) });
  }
  return verified(text, applyEdits(text, ctx.edits), (d) => {
    const list = sectionOf(d, section);
    if (Array.isArray(list)) list[list.findLastIndex((i) => String(i?.name) === key)] = value;
    else { if (newKey !== key) delete list[key]; list[newKey] = value; }
  });
}

export function removeEntry(text, section, key) {
  const { box, pair, start, end, indent } = find(text, section, key);
  let stop = end;
  // Comments indented deeper than the entry belong to it.
  for (;;) {
    const next = text.slice(stop + 1, lineEnd(text, stop + 1));
    if (stop >= text.length || !/^\s*#/.test(next) || next.search(/\S/) <= indent) break;
    stop = lineEnd(text, stop + 1);
  }
  let out = text.slice(0, start) + text.slice(stop + 1);
  if (box.items.length === 1) {
    const colon = text.indexOf(':', pair.key.range[1] - 1) + 1;
    out = `${text.slice(0, colon)} ${isSeq(box) ? '[]' : '{}'}${text.slice(colon, start)}${text.slice(stop + 1)}`;
  }
  return verified(text, out, (d) => {
    const all = sectionOf(d, section);
    if (Array.isArray(all)) all.splice(all.findLastIndex((i) => String(i?.name) === key), 1); else delete all[key];
  });
}

/** Add an entry at the end of its section, or right after the entry `after`. */
export function addEntry(text, section, key, value, after = null) {
  const { root, pair, box } = open(text, section);
  const listed = isSeq(box) || (TOP.has(section) && !box?.items.length);
  const block = print(listed ? [value] : { [key]: value }, { indentSeq: indentsLists(text) });
  const change = (d) => {
    if (!TOP.has(section)) d[ROOT] ||= {};
    const host = TOP.has(section) ? d : d[ROOT];
    if (listed && !Object.keys(host[section] || {}).length) host[section] = [];
    if (Array.isArray(host[section])) {
      const i = after == null ? -1 : host[section].findLastIndex((x) => String(x?.name) === after);
      host[section].splice(i < 0 ? host[section].length : i + 1, 0, value);
    } else { host[section] ||= {}; host[section][key] = value; }
  };
  const insert = (at, s) => `${text.slice(0, at)}\n${s}${text.slice(at)}`;

  if (box?.items.length) {
    if (box.flow) throw new Error('This file writes the section on one line: add the entry as YAML');
    const blocks = box.items.map((i) => blockOf(text, i));
    const wanted = after == null ? -1 : box.items.findLastIndex((i) => (listed ? nameOf(i) : String(i.key?.value)) === after);
    const prev = blocks[wanted < 0 ? blocks.length - 1 : wanted];
    let at = prev.end;
    // Go past the comments that belong to the entry before.
    for (;;) {
      const next = text.slice(at + 1, lineEnd(text, at + 1));
      if (at >= text.length || !/^\s*#/.test(next) || next.search(/\S/) <= prev.indent) break;
      at = lineEnd(text, at + 1);
    }
    const spaced = blocks.length > 1 && /^\s*$/.test(text.slice(lineStart(text, blocks[1].start - 1), blocks[1].start));
    return verified(text, insert(at, (spaced ? '\n' : '') + reindent(block, prev.indent)), change);
  }
  if (pair) { // "iocs:", "iocs: {}" or "iocs: null"
    const from = text.indexOf(':', pair.key.range[1] - 1) + 1;
    const to = valueEnd(text, pair.value, from);
    const indent = pair.key.range[0] - lineStart(text, pair.key.range[0]) + 2;
    const eol = lineEnd(text, to);
    return verified(text, `${text.slice(0, from)}${text.slice(to, eol)}\n${reindent(block, indent)}${text.slice(eol)}`, change);
  }
  if (TOP.has(section)) return verified(text, `${text.replace(/\n*$/, '\n')}\n${section}:\n${reindent(block, 2)}\n`, change);
  if (isMapNode(root?.value) && !root.value.flow && root.value.items.length) {
    const first = blockOf(text, root.value.items[0]);
    const at = first.start;
    return verified(text, `${text.slice(0, at)}${' '.repeat(first.indent)}${section}:\n${reindent(block, first.indent + 2)}\n${text.slice(at)}`, change);
  }
  if (root) throw new Error(`“${ROOT}” is empty in this file: add the entry as YAML`);
  return verified(text, `${text.replace(/\n*$/, '\n')}${ROOT}:\n  ${section}:\n${reindent(block, 4)}\n`, change);
}

