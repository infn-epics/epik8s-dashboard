import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import Markdown from '../src/components/common/Markdown.jsx';
import { Drawing, Values } from '../src/components/connect/Plot.jsx';
import { isMarkdown, line } from '../src/services/connect/card.js';
import { across, csv, extent, indexAt, number, path, readPlot, ticks, timeTicks } from '../src/services/connect/plot.js';

const H = 3600000;
const from = new Date(2027, 0, 1, 8).getTime();
const steps = { name: 'BTF:VAC:GUNSIP01:PRES [mbar]', style: 'steps', x: [from - 5 * H, from + H, from + 2 * H], y: [3e-9, 5e-9, null], low: [2.9e-9, 4.8e-9, null], high: [3.1e-9, 5.3e-9, null] };
const made = (more = {}) => JSON.stringify({ version: 1, kind: 'trend', title: 'trend: P, I', x: { type: 'time', label: '', from, to: from + 4 * H }, url: 'https://archiver.example/?pv=P',
  panels: [{ label: 'mbar', series: [steps] }, { label: 'A', series: [{ name: 'I [A]', style: 'steps', x: [from - 50 * H], y: [4.3001] }] }], ...more });

describe('a plot of ARGUS', () => {
  it('is read only when it can be drawn', () => {
    const p = readPlot(made());
    expect(p.panels.map((x) => x.series[0].colour)).toEqual([1, 2]);
    for (const bad of ['', '[]', '{}', made({ version: 2 }), made({ panels: [] }), made({ panels: [{ series: [{ ...steps, y: [1] }] }] }), made({ panels: [{ series: [{ ...steps, y: ['<b>', 1, 2] }] }] }),
      made({ panels: [{ series: [{ ...steps, style: 'html' }] }] }), made({ panels: [{ series: [{ name: 'x', style: 'line', x: [1], y: [null] }] }] })]) expect(readPlot(bad)).toBeNull();
    // eslint-disable-next-line no-script-url
    expect(readPlot(made({ url: 'javascript:alert(1)' })).url).toBeNull();
  });

  it('holds a value until the next one, and the last until the end of what was asked', () => {
    const p = readPlot(made());
    expect(across(p)).toEqual([from, from + 4 * H]);
    expect([-6, -1, 0.5, 1, 9].map((h) => indexAt(steps, from + h * H))).toEqual([-1, 0, 0, 1, 2]);
    const px = (t) => (t - from) / H; const py = (v) => v;
    expect(path(p.panels[1].series[0], px, py, from + 4 * H)).toBe('M-50.0 4.3H4.0');
    expect(path({ ...steps, y: [1, 2, null] }, px, py, from + 4 * H)).toBe('M-5.0 1.0H1.0V2.0'); // it ends where the gap begins
  });

  it('has a scale for each unit, and a constant in the middle of it', () => {
    const p = readPlot(made());
    const [low, high] = extent(p.panels[0], across(p));
    expect(low).toBeLessThan(2.9e-9); expect(high).toBeGreaterThan(5.3e-9);
    const [a, b] = extent(p.panels[1], across(p));
    expect((a + b) / 2).toBeCloseTo(4.3001); expect(b - a).toBeGreaterThan(0.1);
  });

  it('finds the bin and the nearest point', () => {
    const bars = { style: 'bars', x: [0, 1, 2, 3], y: [4, 0, 7] };
    expect([-1, 0, 0.5, 2.5, 4].map((x) => indexAt(bars, x))).toEqual([-1, 0, 0, 2, -1]);
    const one = { style: 'line', x: [0, 10, 20], y: [1, 2, 3] };
    expect([-5, 4, 6, 99].map((x) => indexAt(one, x))).toEqual([0, 0, 1, 2]);
  });

  it('writes round numbers, as many digits as they need', () => {
    const said = (a, b, n) => { const t = ticks(a, b, n); return t.at.map((v) => number(v, t.step)); };
    expect(said(0, 10, 4)).toEqual(['0', '2.5', '5.0', '7.5', '10.0']);
    expect(said(4.2997, 4.3004, 3)).toEqual(['4.29975', '4.30000', '4.30025']);
    expect(said(2.6e-9, 5.6e-9, 3)).toEqual(['3e-9', '4e-9', '5e-9']);
    expect(said(-3, 3, 3)).toEqual(['-2', '0', '2']);
    expect(ticks(0, 5.3, 2, true).at).toEqual([0, 5]); expect(ticks(0, 1.06, 3, true).at).toEqual([0, 1]);
    expect([0, 4.3001, 3.2e-9, 1234567, null].map((v) => number(v))).toEqual(['0', '4.3001', '3.2e-9', '1.235e6', '–']);
  });

  it('writes full hours, and the day where it changes', () => {
    const t = timeTicks(from, from + 30 * H, 5);
    expect(t.length).toBeGreaterThan(2); expect(t.length).toBeLessThanOrEqual(6);
    for (const { t: at } of t) expect(new Date(at).getMinutes()).toBe(0);
    expect(t.find(({ t: at }) => new Date(at).getHours() === 0).label).toMatch(/2/);
    expect(timeTicks(from, from + 40 * 24 * H, 5).every(({ t: at }) => new Date(at).getHours() === 0)).toBe(true); // also over a change of the clock
  });

  it('is drawn, with its values in words', () => {
    globalThis.CSS ||= { escape: (s) => s };
    const plot = readPlot(made());
    const html = renderToStaticMarkup(<><Drawing plot={plot} width={360} tall={90} at={{ x: from + 1.5 * H }} onAt={() => {}} /><Values plot={plot} at={{ x: from + 1.5 * H }} /></>);
    expect(html).toContain('aria-label="Trend of BTF:VAC:GUNSIP01:PRES [mbar], I [A], from');
    expect(html.match(/cn-plot-line/g)).toHaveLength(2);
    expect(html).not.toMatch(/NaN|Infinity|undefined/);
    expect(html).toContain('<b>5e-9</b>'); expect(html).toContain('<b>4.3001</b>');
    for (const [kind, x, s] of [['histogram', { type: 'number', label: 'A' }, { name: 'I', style: 'bars', x: [0, 1, 2], y: [3, 4] }], ['fft', { type: 'log', label: 'frequency (Hz)' }, { name: 'I', style: 'line', x: [0.001, 0.1, 5], y: [3, 4, 1] }],
      ['scatter', { type: 'number', label: 'A' }, { name: 'samples', style: 'points', x: [3, 1, 2], y: [3, 4, 5] }]]) {
      const other = readPlot(made({ kind, x, panels: [{ label: 'y', series: [s] }] }));
      expect(renderToStaticMarkup(<><Drawing plot={other} width={360} tall={90} at={{ x: 1, point: 1 }} onAt={() => {}} /><Values plot={other} at={null} /></>)).not.toMatch(/NaN|Infinity|undefined/);
    }
  });

  it('goes to a spreadsheet whole, and without formulas', () => {
    const rows = csv(readPlot(made({ panels: [{ label: 'a', series: [{ ...steps, name: '=1+1,"x"' }] }] }))).split('\r\n');
    expect(rows[0]).toBe('series,time,value,min,max');
    expect(rows[2]).toBe(`"'=1+1,""x""",${new Date(from + H).toISOString()},5e-9,4.8e-9,5.3e-9`);
    expect(rows[3].endsWith(',,,')).toBe(true);
  });
});

describe('Markdown in messages', () => {
  const html = (text) => renderToStaticMarkup(<Markdown text={text} />);
  it('leaves the names of PVs as they are', () => {
    for (const name of ['BTF:MAG:*:*:CURRENT_RB', 'BTF:**:STATE_RB and BTF:**:X', '2*3*4', 'a * b * c']) expect(html(name)).toBe(`<div class="md"><p>${name}</p></div>`);
    expect(html('**P**, *now* (*then*)')).toBe('<div class="md"><p><strong>P</strong>, <em>now</em> (<em>then</em>)</p></div>');
  });
  it('keeps the numbers of a list, and the point after an address out of it', () => {
    expect(html('3. open\n4. close')).toContain('<ol start="3">');
    expect(html('see https://x.example/a.')).toContain('href="https://x.example/a"');
    expect(html('![x](https://x.example/p.png) <img src=x>')).toBe('<div class="md"><p><span>x</span> &lt;img src=x&gt;</p></div>');
  });
  it('is for people and ARGUS, and not for what machines send', () => {
    expect(['chat.text', 'chat.broadcast', 'argus.response', 'alarm.raised', 'logbook.entry'].map((type) => isMarkdown({ type }))).toEqual([true, true, true, false, false]);
    expect(line({ type: 'chat.text', schema_version: 1, text: '**Look** at `BTF:MAG:*:I`', payload: {}, attachments: [] })).toBe('Look at BTF:MAG:*:I');
  });
});
