/**
 * Small XML reader for display files. It returns plain objects and runs the same
 * in the browser, in tests and in the backend, where there is no DOMParser.
 * DTDs are skipped and entities other than the predefined ones are left as text.
 */
const ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

export function decodeEntities(s) {
  return s.includes('&')
    ? s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
      if (e[0] !== '#') return ENTITIES[e] ?? m;
      const code = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    })
    : s;
}

export function escapeXml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

const NAME = /[^\s/>=]+/y;
const ATTR = /\s*([^\s/>=]+)\s*=\s*("([^"]*)"|'([^']*)')/y;

/** Parse to { tag, attrs, children, text }. Throws with the line number on malformed input. */
export function parseXml(src) {
  let i = src.charCodeAt(0) === 0xfeff ? 1 : 0;
  const fail = (msg) => { throw new Error(`${msg} (line ${src.slice(0, i).split('\n').length})`); };
  const skipTo = (end) => { const j = src.indexOf(end, i); if (j < 0) fail(`Missing "${end}"`); i = j + end.length; return j; };
  const root = { tag: '', attrs: {}, children: [], text: '' };
  const stack = [root];
  while (i < src.length) {
    const top = stack[stack.length - 1];
    const lt = src.indexOf('<', i);
    const text = src.slice(i, lt < 0 ? src.length : lt);
    if (text) {
      if (top !== root) top.text += decodeEntities(text);
      else if (text.trim()) fail('Text outside the document');
    }
    if (lt < 0) break;
    i = lt;
    if (src.startsWith('<!--', i)) { skipTo('-->'); continue; }
    if (src.startsWith('<![CDATA[', i)) { i += 9; const s = i; top.text += src.slice(s, skipTo(']]>')); continue; }
    if (src.startsWith('<?', i)) { skipTo('?>'); continue; }
    if (src.startsWith('<!', i)) { skipTo('>'); continue; }
    if (src[i + 1] === '/') {
      i += 2;
      const s = i;
      const tag = src.slice(s, skipTo('>')).trim();
      if (stack.length < 2 || top.tag !== tag) fail(`Unexpected </${tag}>`);
      stack.pop();
      continue;
    }
    i += 1;
    NAME.lastIndex = i;
    const m = NAME.exec(src);
    if (!m) fail('Expected a tag name');
    i = NAME.lastIndex;
    const node = { tag: m[0], attrs: {}, children: [], text: '' };
    for (;;) {
      ATTR.lastIndex = i;
      const a = ATTR.exec(src);
      if (!a) break;
      node.attrs[a[1]] = decodeEntities(a[3] ?? a[4]);
      i = ATTR.lastIndex;
    }
    while (/\s/.test(src[i] || '')) i += 1;
    top.children.push(node);
    if (src.startsWith('/>', i)) i += 2;
    else if (src[i] === '>') { i += 1; stack.push(node); } else fail(`Malformed <${node.tag}>`);
  }
  if (stack.length > 1) fail(`<${stack[stack.length - 1].tag}> is not closed`);
  if (!root.children.length) fail('Empty document');
  return root.children[0];
}

export const child = (node, tag) => node.children.find((c) => c.tag === tag);
export const childText = (node, tag) => child(node, tag)?.text;
