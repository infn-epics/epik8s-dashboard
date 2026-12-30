import { describe, it, expect, vi } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseXml, escapeXml, childText } from '../src/opi/xml.js';
import { expand, mergeMacros, unresolved } from '../src/opi/macros.js';
import { compile } from '../src/opi/expression.js';
import { DEFAULTS, parseDisplay, resolveProps, walk, withProp, plotTraces } from '../src/opi/display.js';
import PvHub, { formatPv, numberOf, readUpdate, stringOf, valueToWrite } from '../src/opi/pvs.js';
import { createOpiFiles, resolvePath } from '../src/opi/files.js';
import { choicesOf, deviceRows, loadConfiguration, locSafe, locUnsafe } from '../src/opi/devices.js';
import { buttonScript, onValueScript } from '../src/opi/scripts.js';

const frame = () => new Promise((r) => setTimeout(r, 20));
const run = (src, vars = {}, o) => compile(src, o).run((n) => vars[n]);

describe('xml', () => {
  it('reads tags, attributes, entities, comments and CDATA', () => {
    const d = parseXml('<?xml version="1.0"?><!-- x --><a b="1 &lt; 2"><c>x &amp; &#176;</c><d><![CDATA[<raw>]]></d><e/></a>');
    expect(d.attrs.b).toBe('1 < 2');
    expect(childText(d, 'c')).toBe('x & °');
    expect(childText(d, 'd')).toBe('<raw>');
    expect(d.children).toHaveLength(3);
  });
  it('says on which line a file is broken', () => expect(() => parseXml('<a>\n<b>\n</a>')).toThrow(/line 3/));
  it('escapes what it writes', () => expect(childText(parseXml(`<a><b>${escapeXml('a<b & "c"')}</b></a>`), 'b')).toBe('a<b & "c"'));
});

describe('macros', () => {
  const look = (m) => (n) => m[n];
  it('replaces both forms, defaults and nested names', () => {
    expect(expand('$(P):${R}', look({ P: 'A', R: 'B' }))).toBe('A:B');
    expect(expand('$(X=7)', look({}))).toBe('7');
    expect(expand('$(M$(N))', look({ N: '1', M1: 'one' }))).toBe('one');
  });
  it('leaves unknown and escaped macros as they are', () => {
    expect(expand('$(P):x', look({}))).toBe('$(P):x');
    expect(expand('\\$(P)', look({ P: 'A' }))).toBe('$(P)');
    expect(unresolved('$(P):${R}')).toEqual(['P', 'R']);
  });
  it('stops on a macro that refers to itself', () => expect(typeof expand('$(A)', look({ A: '$(A)' }))).toBe('string'));
  it('lets inner macros use the outer ones', () => expect(mergeMacros({ P: 'A' }, { Q: '$(P):1' })).toEqual({ P: 'A', Q: 'A:1' }));
});

describe('expressions', () => {
  it('evaluates rule conditions', () => {
    expect(run('pv0 > 1 && pvStr1 == "ON"', { pv0: 2, pvStr1: 'ON' })).toBe(true);
    expect(run('(pv0<0) or not (pv1 === 1)', { pv0: 1, pv1: 1 })).toBe(false);
    expect(run('pvStr0.indexOf("x") >= 0', { pvStr0: 'axb' })).toBe(true);
    expect(run('pv0 == 1 ? "a" : "b"', { pv0: 0 })).toBe('b');
  });
  it('evaluates formula PVs and names their inputs', () => {
    const f = compile('`A:B`^2 / 2', { formula: true });
    expect(f.names).toEqual(['A:B']);
    expect(f.run(() => 4)).toBe(8);
  });
  it('refuses anything else, so a display cannot run code', () => {
    for (const s of ['alert(1)', 'constructor.constructor("x")()', 'a = 1', 'toString()']) expect(() => compile(s)).toThrow();
  });
});

const BOB = `<display version="2.0.0"><name>T $(P)</name><width>300</width><macros><P>OWN</P></macros>
<widget type="textupdate"><name>a</name><pv_name>$(P):V</pv_name><precision>3</precision><rules><rule name="r" prop_id="visible"><exp bool_exp="pv0==0"><value>false</value></exp><pv_name>$(P):S</pv_name></rule></rules></widget>
<widget type="tabs"><name>t</name><tabs><tab><name>one</name><children><widget type="led"><name>inside</name></widget></children></tab></tabs></widget>
<widget type="xyplot"><name>p</name><marker><marker><pv_name>M1</pv_name></marker><marker><pv_name>M2</pv_name></marker></marker><traces><trace><y_pv>Y</y_pv></trace></traces></widget>
<widget type="action_button"><name>b</name><text>$(actions)</text><actions><action type="write_pv"><pv_name>$(P):SP</pv_name><value>0</value><description>Off</description></action></actions>
<scripts><script file="x.py"><pv_name>A</pv_name><pv_name trigger="false">B</pv_name></script></scripts></widget>
<widget type="hologram"><name>h</name></widget></display>`;

describe('displays', () => {
  const { widget, warnings } = parseDisplay(BOB);
  const by = (n) => [...walk(widget)].find((w) => w.props.name === n);
  it('reads widgets, tabs, rules and actions', () => {
    expect([...walk(widget)].map((w) => w.type)).toEqual(['display', 'textupdate', 'tabs', 'led', 'xyplot', 'action_button', 'hologram']);
    expect(widget.macros).toEqual({ P: 'OWN' });
    expect(by('a').rules[0]).toMatchObject({ prop: 'visible', pvs: ['$(P):S'] });
    expect(by('p').props.marker.map((m) => m.pv_name)).toEqual(['M1', 'M2']);
    expect(plotTraces(by('p').props)[0].y_pv).toBe('Y');
  });
  it('says what it cannot draw', () => expect(warnings.join()).toContain('hologram'));
  it('keeps which script PVs trigger', () => expect(by('b').scripts[0].triggers).toEqual([true, false]));
  it('replaces macros, keeping types', () => {
    expect(resolveProps(by('a'), { P: 'X' })).toMatchObject({ pv_name: 'X:V', precision: 3 });
    expect(resolveProps(by('b'), { P: 'X' }).text).toBe('Off');
  });
  it('sets nested properties on a copy', () => {
    const p = by('p').props;
    expect(withProp(p, 'traces[0].visible', 'false').traces[0]).toMatchObject({ y_pv: 'Y' });
    expect(p.traces[0].visible).toBeUndefined();
  });
  it('gives widgets without a size that of Phoebus', () => {
    const size = Object.fromEntries(['led', 'multi_state_led', 'byte_monitor', 'action_button', 'tabs'].map((t) => [t, [DEFAULTS[t].width ?? 100, DEFAULTS[t].height ?? 20]]));
    expect(size).toEqual({ led: [20, 20], multi_state_led: [20, 20], byte_monitor: [160, 20], action_button: [100, 30], tabs: [400, 300] });
  });
  it('refuses a file that is not a display', () => expect(() => parseDisplay('<html/>')).toThrow(/Not a display/));
});

describe('PVs', () => {
  it('decodes PVWS arrays and drops', () => {
    const b = Buffer.from(new Float64Array([1, 2.5]).buffer).toString('base64');
    expect([...readUpdate({ type: 'update', pv: 'x', b64dbl: b }).value]).toEqual([1, 2.5]);
    expect(readUpdate({ pv: 'x', value: null }).connected).toBe(false);
  });
  it('formats as Phoebus does', () => {
    const pv = { connected: true, value: 1234.5678, precision: 1, units: 'A' };
    expect(formatPv(pv, { show_units: true })).toBe('1234.6 A');
    expect(formatPv(pv, { format: 3, precision: 2 })).toBe('1.23E3');
    expect(formatPv({ connected: true, value: 255 }, { format: 4 })).toBe('0xFF');
    expect(formatPv({ connected: true, value: 1, labels: ['Off', 'On'] })).toBe('On');
  });
  it('writes the index of an enum choice and the number typed', () => {
    expect(valueToWrite('On', { labels: ['Off', 'On'], value: 0, connected: true })).toBe(1);
    expect(valueToWrite('12.5', { value: 1, connected: true })).toBe(12.5);
  });
  it('shares a local PV between spellings and keeps its value', async () => {
    const hub = new PvHub(null);
    const seen = vi.fn();
    const off = hub.subscribe('loc://a<VLong>(3)', seen);
    expect(numberOf(hub.peek('loc://a'))).toBe(3);
    hub.writeLocal('loc://a', 5);
    await frame();
    expect(seen.mock.calls.at(-1)[0].value).toBe(5);
    expect(hub.locals('loc://a')).toHaveLength(1);
    off();
    expect(hub.locals('loc://a')).toHaveLength(0); // no longer on screen: a tick there must not be acted on
    expect(numberOf(hub.peek('loc://a'))).toBe(5);
  });
  it('computes formula PVs, with the worst severity of the inputs', async () => {
    const cbs = {};
    const hub = new PvHub({ subscribe: (n, cb) => { cbs[n] = cb; return () => {}; } });
    hub.subscribe('=`A`+`B`', () => {});
    expect(hub.peek('=`A`+`B`').connected).toBe(false);
    cbs.A({ value: 1, severity: 'NONE' }); cbs.B({ value: 2, severity: 'MAJOR' });
    await frame();
    expect(hub.peek('=`A`+`B`')).toMatchObject({ value: 3, severity: 'MAJOR' });
  });
  it('gives rules an empty text while disconnected', () => expect(stringOf({ connected: false, text: 'old' })).toBe(''));
});

describe('files', () => {
  it('resolves paths inside the repository only', () => {
    expect(resolvePath('../b.bob', 'opi/x/a.bob')).toBe('opi/b.bob');
    expect(resolvePath('../../../etc/passwd', 'opi/a.bob')).toBeNull();
    expect(resolvePath('https://x/y.bob', 'opi/a.bob')).toBe('https://x/y.bob');
  });
  it('fetches once, looks in the folders above, and merges the values files', async () => {
    const disk = {
      'deploy/values.yaml': 'epicsConfiguration: {iocs: {a: {iocprefix: P, devgroup: mag, devices: [{name: QUA1}]}}}',
      'deploy/values-tl.yaml': 'epicsConfiguration: {iocs: {b: {iocprefix: T, devgroup: mag, devices: [{name: DIP1, geo: 1, geo: 2}]}}}',
    };
    const calls = [];
    const files = createOpiFiles('http://b', () => 'tok', async (url, o) => {
      calls.push(url); expect(o.headers.Authorization).toBe('Bearer tok');
      const path = decodeURIComponent(url.split('path=')[1] || '');
      if (url.endsWith('/tree')) return { ok: true, json: async () => ({ files: Object.keys(disk) }) };
      return disk[path] ? { ok: true, text: async () => disk[path] } : { ok: false, status: 404, json: async () => ({ error: 'Not found' }) };
    });
    const conf = await files.config('../../deploy/values.yaml', 'opi/a/b/c.bob');
    expect(deviceRows(conf, { group: 'mag' }).map((r) => r.NAME)).toEqual(['DIP1', 'QUA1']); // geo first
    const n = calls.length;
    await files.config('../../deploy/values.yaml', 'opi/a/b/c.bob');
    expect(calls.filter((u) => u.includes('values.yaml')).length).toBeLessThanOrEqual(n);
  });
});

describe('device lists', () => {
  const conf = { facility: 'BTF', iocDefaults: { t: { devtype: 'ocem' } }, epicsConfiguration: { iocs: [
    { iocprefix: 'P', devgroup: 'mag', template: 't', zones: ['Z1', 'Z2'], iocroot: 'R', devices: [{ name: 'QUA*1', geo: 5 }, { name: 'DIP1', geo: 1, zones: 'Z3' }] },
    { iocprefix: 'P', devgroup: 'mag', disable: true, devices: [{ name: 'OFF1' }] },
    { iocprefix: 'V', devgroup: 'vac', facility: 'LINAC', devices: [{ name: 'SIP1' }, { name: 'X', devfunc: 'ccg' }] },
  ] } };
  it('orders along the beam, guesses functions and skips disabled IOCs', () => {
    expect(deviceRows(conf, { group: 'mag' })).toEqual([
      { NAME: 'DIP1', R: 'R:DIP1', P: 'P', FUNC: 'DIP', TYPE: 'ocem', ZONE: 'Z3', FACILITY: 'BTF' },
      { NAME: 'QUA*1', R: 'R:QUA*1', P: 'P', FUNC: 'QUA', TYPE: 'ocem', ZONE: 'Z1,Z2', FACILITY: 'BTF' },
    ]);
    expect(deviceRows(conf, { group: 'vac' }).map((r) => r.FUNC)).toEqual(['0', '2']);
  });
  it('filters by zone, function and facility', () => {
    expect(deviceRows(conf, { group: 'mag', zone: 'Z2,Z9' })).toHaveLength(1);
    expect(deviceRows(conf, { group: 'mag', func: 'DIP' })).toHaveLength(1);
    expect(deviceRows(conf, { group: 'vac', facility: 'linac' })).toHaveLength(2);
    expect(deviceRows(conf, { group: 'vac', facility: 'BTF' })).toHaveLength(0);
    expect(choicesOf(deviceRows(conf, { group: 'mag' })).zones).toEqual(['ALL', 'Z1', 'Z2', 'Z3']);
  });
  it('gives a named values-*.yaml the defaults of values.yaml', async () => {
    const disk = { 'd/values.yaml': conf, 'd/values-x.yaml': { epicsConfiguration: { iocs: { q: { iocprefix: 'P', devgroup: 'mag', template: 't', devices: [{ name: 'SOL1' }] } } } } };
    const c = await loadConfiguration('d/values-x.yaml', async (p) => disk[p], async () => []);
    expect(deviceRows(c, { group: 'mag' })).toMatchObject([{ NAME: 'SOL1', TYPE: 'ocem', FACILITY: 'BTF' }]);
  });
  it('encodes names for local PVs and back', () => {
    expect(locSafe('QUAA*001')).toBe('QUAA.x2A.001');
    expect(locUnsafe(locSafe('a.b*c d'))).toBe('a.b*c d');
  });
});

describe('script replacements', () => {
  const hub = () => {
    const h = new PvHub(null);
    for (const [n, v] of [['P:A.x2A.1', 1], ['P:B', 0], ['P:C', 1]]) { h.subscribe(`loc://selection:${n}<VLong>(0)`, () => {}); h.writeLocal(`loc://selection:${n}`, v); }
    return h;
  };
  it('writes to the ticked devices only', () => {
    expect(buttonScript({ file: 'scripts/TurnOffSelected.py' }, hub()).writes).toEqual([{ pv: 'P:A*1:STATE_SP', value: 'OFF' }, { pv: 'P:C:STATE_SP', value: 'OFF' }]);
  });
  it('steps from the setpoint read, or writes nothing when one is unknown', () => {
    const h = hub();
    h.subscribe('loc://step(0.1)', () => {});
    const step = () => buttonScript({ file: 'StepSelectedUp.py' }, h, 'loc://step');
    expect(step()).toMatchObject({ writes: [], problem: expect.stringContaining('P:A*1') });
    h.peek = ((peek) => (n) => (n.endsWith('CURRENT_SP') ? { connected: true, value: 10.1 } : peek.call(h, n)))(h.peek);
    expect(step().writes[0]).toEqual({ pv: 'P:A*1:CURRENT_SP', value: 10.2 });
  });
  it('knows no other script', () => {
    expect(buttonScript({ file: 'anything.py' }, hub())).toBeNull();
    expect(buttonScript({ embedded: true, text: 'import os\nos.remove("x")' }, hub())).toBeNull();
    expect(buttonScript({ embedded: true, text: 'from org.x import ScriptUtil\nScriptUtil.closeDisplay(widget)' }, hub())).toEqual({ close: true });
    expect(onValueScript({ file: 'toString' })).toBeUndefined();
  });
});

// The real displays, when their repositories are checked out beside this one.
const TREES = ['epik8s-btf/opi', 'epik8-sparc/opi', 'epik8s-euaps/opi', 'epik8s-dt'].map((p) => join(process.cwd(), '..', p)).filter(existsSync);
describe.skipIf(!TREES.length)('displays of the beamlines', () => {
  it('all parse', () => {
    const bad = [];
    for (const dir of TREES) {
      for (const f of readdirSync(dir, { recursive: true })) {
        if (f.endsWith('.bob')) { try { parseDisplay(readFileSync(join(dir, f), 'utf8')); } catch (e) { bad.push(`${f}: ${e.message}`); } }
      }
    }
    expect(bad).toEqual([]);
  }, 60000);
});
