import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import Markdown from '../src/components/common/Markdown.jsx';
import { canRestore, caution, diffTable, groupRows, isClose, showValue } from '../src/services/snapshotDiff.js';

const row = (live, stored, more) => ({ pv: 'P', state: 'differs', live: { value: live }, stored: { value: stored }, ...more });
const state = (now, then) => ({ pv: 'S', state: 'differs', live: { value: now, enum: { labels: ['OFF', 'ON'] } }, stored: { value: then, enum: { labels: ['OFF', 'ON'] } } });

describe('snapshot against the machine', () => {
  it('names states and shortens lists', () => {
    expect(showValue(state(0, 1).stored)).toBe('ON');
    expect(showValue({ value: 12.5, display: { units: 'A' } })).toBe('12.5 A');
    expect(showValue({ value: [1, 2, 3, 4, 5] })).toBe('[1, 2, 3, 4, … 5 values]');
    expect(showValue(null)).toBe('');
  });
  it('ignores small differences, never states', () => {
    expect(isClose(row(100, 100.5), { amount: 1, unit: '%' })).toBe(true);
    expect(isClose(row(0, 0.5), { amount: 1, unit: '%' })).toBe(false);
    expect(isClose(row(1, 1.5), { amount: 0.5, unit: 'abs' })).toBe(true);
    expect(isClose(row(1, 2), { amount: 0, unit: 'abs' })).toBe(false);
    expect(isClose(state(0, 1), { amount: 5, unit: 'abs' })).toBe(false);
  });
  it('marks what deserves a second look', () => {
    expect(caution(row(10, 11))).toBeNull();
    expect(caution(row(10, 20))).toBe('changes by 100 %');
    expect(caution(row(10, -10))).toBe('changes sign');
    expect(caution(row(10, 0))).toBe('goes to zero');
    expect(caution(state(1, 0))).toBe('changes from ON to OFF');
    expect(caution(row(null, 3, { state: 'silent' }))).toBe('does not answer now');
  });
  it('does not offer what cannot be written', () => {
    expect(canRestore(row(1, 2))).toBe(true);
    expect(canRestore(row(1, 2, { readOnly: true }))).toBe(false);
    expect(canRestore(row(null, 2, { state: 'silent' }))).toBe(false);
    expect(canRestore({ stored: null, state: 'nothing' })).toBe(false);
  });
  it('groups rows and writes a table', () => {
    const g = groupRows([row(1, 1.001), row(1, 9), { pv: 'X', state: 'silent' }], { amount: 1, unit: '%' });
    expect([g.close.length, g.differ.length, g.silent.length]).toEqual([1, 1, 1]);
    expect(diffTable([row(1, 9)])).toContain('| P | 1 | 9 |');
  });
});

describe('Markdown of entries', () => {
  const html = (text) => renderToStaticMarkup(<Markdown text={text} />);
  it('shows what people use', () => {
    expect(html('# A\n\n**b** and `c`\n- one\n- two')).toBe('<div class="md"><h4>A</h4><p><strong>b</strong> and <code>c</code></p><ul><li>one</li><li>two</li></ul></div>');
    expect(html('| PV | V |\n| --- | --- |\n| a\\|b | 1 |')).toContain('<td>a|b</td><td>1</td>');
    expect(html('[x](https://a.b/c?d=1)')).toContain('href="https://a.b/c?d=1"');
  });
  it('lets no HTML and no other addresses through', () => {
    expect(html('<img src=x onerror=alert(1)>')).toContain('&lt;img');
    expect(html('[x](javascript:alert(1))')).not.toContain('href');
    expect(html('![p](https://a.b/c.png)')).not.toMatch(/<img|href/);
  });
  it('always ends, whatever the text', () => { for (const t of ['|', '| a', '```', '> ', '#', '- ', '1.', '\n\n|\n|']) expect(html(t)).toContain('md'); });
});
