/**
 * The Markdown people write in logbook entries and messages, as React elements. No HTML gets through: text stays text,
 * and links go only to web addresses.
 */
const INLINE = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\s][^*\n]*\*|!?\[[^\]\n]*\]\([^)\s]+\)|https?:\/\/[^\s<>)]*[^\s<>).,;:!?'"\]])/g;
// Stars mark words, and not the inside of a name such as BTF:MAG:*:*:CURRENT_RB.
const before = (text) => !text || /[\s([{"'“‘—–-]$/.test(text);
const after = (text) => !text || /^[\s)\]}"'”’.,;:!?—–-]/.test(text);

function inline(text, key = '') {
  return text.split(INLINE).map((t, i, all) => {
    const k = `${key}${i}`;
    if (i % 2 === 0) return t;
    if (t[0] === '*' && !(before(all[i - 1]) && after(all[i + 1]) && !/\s\*+$/.test(t))) return t;
    if (t[0] === '`') return <code key={k}>{t.slice(1, -1)}</code>;
    if (t.startsWith('**')) return <strong key={k}>{inline(t.slice(2, -2), `${k}.`)}</strong>;
    if (t[0] === '*') return <em key={k}>{t.slice(1, -1)}</em>;
    const link = /^(!?)\[([^\]]*)\]\(([^)]+)\)$/.exec(t);
    const [label, href] = link ? [link[2] || link[3], link[3]] : [t, t];
    // Pictures in the text are attachments, which the entry shows below it.
    return !link?.[1] && /^https?:\/\//.test(href) ? <a key={k} href={href} target="_blank" rel="noopener noreferrer">{label}</a> : <span key={k}>{label}</span>;
  });
}

const cells = (line) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
const LIST = /^\s*([-*+]|\d+[.)])\s+/;

export default function Markdown({ text }) {
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  const out = [];
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    const key = i;
    const take = (test) => { const from = i; while (i < lines.length && test(lines[i])) i += 1; return lines.slice(from, i); };
    if (!line.trim()) { i += 1; continue; }
    if (/^\s*```/.test(line)) {
      i += 1;
      const code = take((l) => !/^\s*```/.test(l));
      i += 1;
      out.push(<pre key={key}>{code.join('\n')}</pre>);
    } else if (/^#{1,6}\s/.test(line)) {
      i += 1;
      out.push(<h4 key={key}>{inline(line.replace(/^#+\s+/, ''))}</h4>);
    } else if (/^\s*\|/.test(line) && /^\s*\|?[\s:|-]+$/.test(lines[i + 1] || '')) {
      const [head, , ...rows] = take((l) => /^\s*\|/.test(l));
      out.push(<div key={key} className="md-table"><table><thead><tr>{cells(head).map((c, j) => <th key={j}>{inline(c)}</th>)}</tr></thead><tbody>{rows.map((r, n) => <tr key={n}>{cells(r).map((c, j) => <td key={j}>{inline(c)}</td>)}</tr>)}</tbody></table></div>);
    } else if (LIST.test(line)) {
      const Tag = /^\s*\d/.test(line) ? 'ol' : 'ul';
      out.push(<Tag key={key} start={Tag === 'ol' ? parseInt(line, 10) : undefined}>{take((l) => LIST.test(l)).map((l, j) => <li key={j}>{inline(l.replace(LIST, ''))}</li>)}</Tag>);
    } else if (/^\s*>/.test(line)) {
      out.push(<blockquote key={key}>{inline(take((l) => /^\s*>/.test(l)).map((l) => l.replace(/^\s*>\s?/, '')).join('\n'))}</blockquote>);
    } else {
      out.push(<p key={key}>{inline(take((l) => l.trim() && !/^(#{1,6}\s|\s*```|\s*>|\s*\|)/.test(l) && !LIST.test(l)).join('\n') || (i += 1, line))}</p>);
    }
  }
  return <div className="md">{out}</div>;
}
