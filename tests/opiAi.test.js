import { afterEach, describe, expect, it, vi } from 'vitest';
import { complete, createAiDesk, readJson } from '../k8s-backend/ai.js';
import { EXAMPLE, checkRequest, messagesFor, mountOpiAi } from '../k8s-backend/opi-ai.js';
import { requiredCapability } from '../k8s-backend/auth.js';
import { buildDisplay, readSpecOf, relativePath } from '../src/opi/ai/build.js';
import { createCatalog, describe as describeFor, matchDevices } from '../src/opi/ai/catalog.js';
import { checkDisplay } from '../src/opi/ai/check.js';
import { assemble, devicesIn, draftDisplay } from '../src/opi/ai/draft.js';
import { beamPaths } from '../src/opi/ai/paths.js';
import { diffLines, outline, readSpec } from '../src/opi/ai/spec.js';
import { parseDisplay, walk } from '../src/opi/display.js';
import { resolvePath } from '../src/opi/files.js';
import { proposeFile } from '../src/services/gitApi.js';

const PANEL = `<display version="2.0.0"><width>606</width><height>30</height>
  <widget type="textupdate"><pv_name>$(P):$(R):CURRENT_RB</pv_name></widget>
  <widget type="textentry"><pv_name>$(P):$(R):CURRENT_SP</pv_name></widget>
  <widget type="action_button"><actions><action type="write_pv"><pv_name>$(P):$(R):STATE_SP</pv_name><value>ON</value></action></actions></widget>
  <widget type="label"><rules><rule name="r" prop_id="visible"><exp bool_exp="pv0==1"><value>true</value></exp><pv_name>$(P):$(R):STATE_RB</pv_name></rule></rules></widget>
  <widget type="textupdate"><pv_name>loc://x</pv_name></widget><widget type="textupdate"><pv_name>=1+1</pv_name></widget></display>`;
const DETAIL = '<display version="2.0.0"><width>400</width><height>300</height><widget type="textupdate"><pv_name>$(P):$(R):TEMP_RB</pv_name></widget></display>';
const DISK = { 'opi/lib/unimag-opi/mag_channel.bob': PANEL, 'opi/caen/main.bob': DETAIL, 'opi/Launcher.bob': DETAIL };
const files = () => {
  const text = { ...DISK };
  return {
    resolve: resolvePath, tree: async () => ({ root: 'opi', files: Object.keys(text), missing: [] }),
    display: async (p) => { if (!text[p]) throw new Error('not found'); return parseDisplay(text[p]); },
  };
};
const config = { epicsConfiguration: { iocs: [
  { iocprefix: 'LAB:MAG', devgroup: 'mag', devtype: 'caen', zones: 'LINAC', opi: 'caen/main.bob', devices: [{ name: 'QUAD01' }, { name: 'QUAD02' }, { name: 'HCOR01', zones: 'RING' }] },
  { iocprefix: 'LAB:VAC', devgroup: 'vac', devtype: 'tpg', devices: [{ name: 'GAUGE1' }, { name: 'TWIN' }] },
  { iocprefix: 'LAB:VAC2', devgroup: 'vac', devtype: 'tpg', devices: [{ name: 'TWIN' }] },
  { iocprefix: 'LAB:MAG', devgroup: 'mag', devtype: 'caen', devices: [{ name: 'QUAD01' }] },
] } };
const setup = async () => { const f = files(); return { files: f, catalog: await createCatalog({ files: f, config, cameras: [{ name: 'FLAG1', pvPrefix: 'LAB:CAM:FLAG1' }] }), path: 'dashboard/displays/new.bob' }; };
const spec = (...items) => ({ title: 'T', sections: [{ title: 'S', width: 'full', items }] });

describe('the description a model writes', () => {
  it('reads the example given to the model without a complaint', () => {
    expect(readSpec(EXAMPLE).problems).toEqual([]);
  });
  it('leaves out what cannot be used and says why', () => {
    const { spec: s, problems } = readSpec({ title: 'x', sections: [{ title: 'A', items: [
      { type: 'value', pv: '=1+1' }, { type: 'value', pv: 'loc://a' }, { type: 'value', pv: '$(P):X' }, { type: 'slider', pv: 'A:B' }, { type: 'buttons', pv: 'A:B' },
      { type: 'bar', pv: 'A:B', min: 5, max: 5 }, { type: 'value', pv: 'A:B', script: 'rm' }] }] });
    expect(s.sections[0].items).toEqual([{ type: 'bar', pv: 'A:B' }, { type: 'value', pv: 'A:B' }]);
    expect(problems).toHaveLength(6);
  });
  it('survives nonsense', () => {
    for (const v of [null, 'x', [], {}, { sections: [] }, { sections: [null] }, { sections: [{ items: 'x' }] }, { sections: [{ items: [null] }] }]) expect(readSpec(v).spec).toBeNull();
  });
  it('shows what changed between two versions', () => {
    const a = readSpec(spec({ type: 'value', pv: 'A:B' })).spec;
    const b = readSpec(spec({ type: 'value', pv: 'A:B' }, { type: 'value', pv: 'A:C' })).spec;
    expect(diffLines(outline(a), outline(b)).filter((l) => l.sign !== ' ')).toEqual([{ sign: '+', text: '  value A:C' }]);
  });
});

describe('devices and signals', () => {
  it('knows the panel, detailed display and signals of a device', async () => {
    const { catalog } = await setup();
    const d = catalog.find('QUAD01');
    expect(d).toMatchObject({ id: 'LAB:MAG:QUAD01', panel: 'opi/lib/unimag-opi/mag_channel.bob', detail: 'opi/caen/main.bob' });
    expect(Object.fromEntries(await catalog.signals(d))).toEqual({
      'LAB:MAG:QUAD01:CURRENT_RB': false, 'LAB:MAG:QUAD01:CURRENT_SP': true, 'LAB:MAG:QUAD01:STATE_SP': true, 'LAB:MAG:QUAD01:STATE_RB': false, 'LAB:MAG:QUAD01:TEMP_RB': false });
    expect(catalog.devices.filter((x) => x.id === 'LAB:MAG:QUAD01')).toHaveLength(1);
  });
  it('does not pick one of two devices with the same name', async () => {
    const { catalog } = await setup();
    expect(catalog.find('TWIN')).toBeNull();
    expect(catalog.ambiguous('TWIN')).toEqual(['LAB:VAC:TWIN', 'LAB:VAC2:TWIN']);
  });
  it('finds the devices a request is about, in English and Italian', async () => {
    const { catalog } = await setup();
    const names = (q) => matchDevices(catalog.devices, q).map((d) => d.name);
    expect(names('all quadrupoles')).toEqual(['QUAD01', 'QUAD02']);
    expect(names('i correttori')).toEqual(['HCOR01']);
    expect(names('magneti del RING')).toEqual(['HCOR01']);
    expect(names('pressione del vuoto')).toEqual(['GAUGE1', 'TWIN', 'TWIN']);
    expect(names('QUAD02 and the camera')).toEqual(['QUAD02', 'FLAG1']);
    expect(names('something nice')).toEqual([]);
  });
  it('tells the model only names, in one block', async () => {
    const { catalog } = await setup();
    const { text, known } = await describeFor(catalog, { beamline: 'LAB', request: 'quadrupoles' });
    expect(text).toContain('QUAD01 | LAB:MAG:QUAD01 | mag caen QUA | LINAC | yes | yes | S1');
    expect(text).toContain('S1: CURRENT_RB, CURRENT_SP (write)');
    expect(known.get('LAB:MAG:QUAD02:CURRENT_SP')).toBe(true);
  });
});

describe('building the display file', () => {
  const all = [
    { type: 'panel', device: 'QUAD01' }, { type: 'panel', device: 'QUAD02' }, { type: 'value', pv: 'LAB:MAG:QUAD01:CURRENT_RB', precision: 2 }, { type: 'light', pv: 'LAB:MAG:QUAD01:STATE_RB' },
    { type: 'bar', pv: 'LAB:MAG:QUAD01:TEMP_RB', min: 0, max: 80 }, { type: 'gauge', pv: 'LAB:MAG:QUAD01:TEMP_RB' }, { type: 'input', label: 'Set', pv: 'LAB:MAG:QUAD01:CURRENT_SP', readback: 'LAB:MAG:QUAD01:CURRENT_RB' },
    { type: 'buttons', pv: 'LAB:MAG:QUAD01:STATE_SP', options: Array.from({ length: 9 }, (_, i) => ({ label: `Mode ${i}`, value: i })) }, { type: 'trend', pvs: [{ pv: 'LAB:MAG:QUAD01:CURRENT_RB' }] },
    { type: 'waveform', pvs: ['LAB:MAG:QUAD01:CURRENT_RB'] }, { type: 'image', pv: 'pva://LAB:CAM:FLAG1:PVA:OUTPUT' }, { type: 'open', device: 'QUAD01' }, { type: 'open', file: 'opi/Launcher.bob' },
    { type: 'text', text: 'Beam <off> & "safe" -- ]]> $(P)' },
  ];
  it('passes its own checks for every item type, section width and number of columns', async () => {
    const ctx = await setup();
    for (const width of ['full', 'half', 'third']) {
      for (const columns of [undefined, 1, 2, 3, 6]) {
        const read = readSpec({ title: 'All', sections: [{ title: 'A', width, columns, items: all }, { title: 'B', width, columns, items: all }, { width: 'full', items: all }] });
        expect(read.problems).toEqual([]);
        const known = new Map((await describeFor(ctx.catalog, { picked: ['QUAD01', 'FLAG1'] })).known);
        const made = await assemble(read.spec, { ...ctx, known });
        expect([...made.errors, ...made.warnings], `${width} ${columns}`).toEqual([]);
        expect(readSpec(readSpecOf(made.text)).spec).toEqual(read.spec);
      }
    }
  });
  it('asks before every button that writes, naming the PV and the value', async () => {
    const ctx = await setup();
    const { text } = await assemble(readSpec(spec(all[7])).spec, { ...ctx, known: new Map([['LAB:MAG:QUAD01:STATE_SP', true]]) });
    const buttons = [...walk(parseDisplay(text).widget)].filter((w) => w.type === 'action_button');
    expect(buttons).toHaveLength(9);
    for (const b of buttons) { expect(b.props.show_confirm_dialog).toBe(true); expect(b.props.confirm_message).toContain(`LAB:MAG:QUAD01:STATE_SP = ${b.props.actions[0].value}`); }
  });
  it('keeps text as text', async () => {
    const ctx = await setup();
    const { text } = await assemble(readSpec(spec({ type: 'text', text: '</text><widget type="x"/> --> <!--' })).spec, { ...ctx, known: new Map() });
    expect([...walk(parseDisplay(text).widget)].map((w) => w.type)).toEqual(['display', 'label', 'group', 'label']);
  });
  it('links files relative to where the display is saved', () => {
    expect(relativePath('dashboard/displays/a.bob', 'opi/x/y.bob')).toBe('../../opi/x/y.bob');
    expect(relativePath('opi/a.bob', 'opi/x/y.bob')).toBe('x/y.bob');
  });
  it('notices overlaps, missing files and macros, and unasked writes in any display', async () => {
    const problems = await checkDisplay(`<display><width>100</width><height>100</height>
      <widget type="action_button"><name>go</name><actions><action type="write_pv"><pv_name>A</pv_name><value>1</value></action></actions></widget>
      <widget type="embedded"><name>e</name><width>90</width><height>20</height><file>../../opi/lib/unimag-opi/mag_channel.bob</file></widget>
      <widget type="embedded"><name>f</name><y>90</y><width>50</width><height>20</height><file>gone.bob</file></widget></display>`, { path: 'dashboard/displays/a.bob', files: files() });
    expect(problems.join('\n')).toMatch(/“go” writes without asking/);
    expect(problems.join('\n')).toMatch(/needs the macro P, R/);
    expect(problems.join('\n')).toMatch(/gone.bob does not exist/);
    expect(problems.join('\n')).toMatch(/“f” reaches outside/);
    expect(problems.join('\n')).toMatch(/“go” and “e” overlap/);
  });
});

describe('drafting', () => {
  const good = spec({ type: 'panel', device: 'QUAD01' }, { type: 'value', pv: 'LAB:MAG:QUAD01:CURRENT_RB' });
  it('sends the problems back and takes the corrected answer', async () => {
    const ctx = await setup();
    const asked = [];
    const answers = [spec({ type: 'panel', device: 'QUAD1' }, { type: 'value', pv: 'LAB:MAG:QUAD01:CURRENT_READ' }), good];
    const made = await draftDisplay({ request: 'quadrupoles', ...ctx, lookup: async () => false, ask: async (b) => { asked.push(b); return { spec: answers.shift(), reply: 'ok' }; } });
    expect(made).toMatchObject({ errors: [], warnings: [], rounds: 2, reply: 'ok' });
    expect(asked[0].problems).toEqual([]);
    expect(asked[1].problems.join('\n')).toMatch(/QUAD1 does not exist\. Closest: QUAD0/);
    expect(asked[1].problems.join('\n')).toMatch(/CURRENT_READ does not exist\. Closest: LAB:MAG:QUAD01:CURRENT_RB/);
  });
  it('gives up after two corrections and keeps the best version', async () => {
    const ctx = await setup();
    let n = 0;
    const bad = spec({ type: 'panel', device: 'NOPE' }, { type: 'panel', device: 'NADA' }, { type: 'value', pv: 'LAB:MAG:QUAD01:CURRENT_RB' });
    const less = spec({ type: 'panel', device: 'NOPE' }, { type: 'value', pv: 'LAB:MAG:QUAD01:CURRENT_RB' });
    const made = await draftDisplay({ request: 'quadrupoles', ...ctx, ask: async () => ({ spec: [bad, less, bad][n++] }) });
    expect(n).toBe(3);
    expect(made.errors).toHaveLength(1);
    expect(made.text).toContain('CURRENT_RB');
    expect(made.text).not.toContain('Panel NOPE');
  });
  it('keeps the first version when a correction fails, but not when the user stops', async () => {
    const ctx = await setup();
    const bad = spec({ type: 'panel', device: 'NOPE' }, ...good.sections[0].items);
    const run = (error) => { let n = 0; return draftDisplay({ request: 'quadrupoles', ...ctx, ask: async () => { if (n++) throw error; return { spec: bad }; } }); };
    expect((await run(new Error('busy'))).warnings.join()).toMatch(/last correction failed: busy/);
    await expect(run(Object.assign(new Error('x'), { name: 'AbortError' }))).rejects.toThrow('x');
  });
  it('takes a PV the user typed at its word when nobody can tell', async () => {
    const ctx = await setup();
    const s = spec({ type: 'value', pv: 'OTHER:PV:X' });
    const typed = await draftDisplay({ request: 'QUAD01 and OTHER:PV:X', ...ctx, lookup: async () => null, ask: async () => ({ spec: s }) });
    expect(typed.errors).toEqual([]);
    expect(typed.warnings[0]).toMatch(/Could not confirm/);
    const invented = await draftDisplay({ request: 'QUAD01', ...ctx, lookup: async () => null, repairs: 0, ask: async () => ({ spec: s }) });
    expect(invented.errors[0]).toMatch(/not among the known PVs/);
  });
  it('does not call the model when no device matches', async () => {
    const ctx = await setup();
    const ask = vi.fn();
    await expect(draftDisplay({ request: 'something nice', ...ctx, ask })).rejects.toThrow(/No device/);
    expect(ask).not.toHaveBeenCalled();
  });
  it('still sees the devices of the display being changed', async () => {
    const { catalog } = await setup();
    expect(devicesIn(readSpec(good).spec, catalog)).toEqual(['LAB:MAG:QUAD01']);
  });
});

it('takes the devices of a beam path from a saved layout, in beam order', async () => {
  const { catalog } = await setup();
  const node = (id, name, x) => ({ id, type: 'device', position: { x, y: 0 }, data: { label: name, glyphType: 'quadrupole', devices: [{ id: name, name, pvPrefix: `LAB:MAG:${name}` }] } });
  const paths = beamPaths({ nodes: [node('b', 'QUAD02', 200), node('a', 'QUAD01', 0), node('c', 'GONE', 300)], edges: [{ source: 'a', target: 'b' }, { source: 'b', target: 'c' }] }, catalog, { beamline: 'LAB', name: 'x' });
  expect(paths.map((p) => p.devices)).toEqual([['LAB:MAG:QUAD01', 'LAB:MAG:QUAD02']]);
});

describe('the backend route', () => {
  const sse = (text, extra = {}) => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], ...extra })}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } });
  const app = () => { const routes = {}; return { routes, get: (p, h) => { routes[`GET ${p}`] = h; }, post: (p, h) => { routes[`POST ${p}`] = h; } }; };
  const call = async (a, body, user) => {
    const out = { status: 200, text: '', json: null };
    await new Promise((done) => {
      const res = { on() {}, writeHead(s) { out.status = s; }, write(s) { out.text += s; }, end() { done(); }, status(s) { out.status = s; return this; }, json(j) { out.json = j; done(); } };
      a.routes['POST /api/v1/opi/ai']({ body, user }, res);
    });
    out.lines = out.text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
    return out;
  };
  /** A gateway that serves `served`, and answers a question with `chat(url, init)`. */
  const gateway = (chat, served = ['m1', 'm2']) => async (url, init) => (url.endsWith('/models') ? Response.json({ data: served.map((id) => ({ id })) }) : chat(url, init));
  const env = { AI_BASE_URL: 'https://gw.x/v1/', AI_API_KEY: 'secret-key', AI_MODEL: 'm1', AI_MODELS: 'm1,m2' };
  const ok = { request: 'a', context: 'b' };

  it('needs the configuration role to draft, and only login to ask whether it is there', () => {
    expect(requiredCapability('GET', '/api/v1/opi/ai')).toBe('pv.read');
    expect(requiredCapability('POST', '/api/v1/opi/ai')).toBe('config.edit');
  });
  it('is off without a gateway, and without login unless allowed', async () => {
    for (const [e, authEnabled, status] of [[{}, true, 503], [env, false, 503], [{ ...env, AI_WITHOUT_LOGIN: 'true' }, false, 200]]) {
      const a = app(); mountOpiAi(a, { env: e, authEnabled, fetchFn: gateway(async () => sse('{"title":"x"}')), log() {} });
      expect((await call(a, ok)).status).toBe(status);
    }
  });
  it('answers with the description and never shows the key', async () => {
    const a = app(); const seen = []; const logs = [];
    mountOpiAi(a, { env, authEnabled: true, log: (l) => logs.push(l), fetchFn: gateway(async (url, init) => { seen.push({ url, init }); return sse('<think>{no}</think>```json\n{"title":"T","reply":"done","sections":[]}\n```', { usage: { total_tokens: 7 } }); }) });
    const out = await call(a, { ...ok, model: 'm2' }, { preferred_username: 'op' });
    expect(out.lines.at(-1)).toEqual({ type: 'result', spec: { title: 'T', sections: [] }, reply: 'done', model: 'm2' });
    expect(seen[0].url).toBe('https://gw.x/v1/chat/completions');
    expect(seen[0].init.headers.Authorization).toBe('Bearer secret-key');
    expect(out.text + logs.join()).not.toContain('secret-key');
    expect(logs[0]).toMatch(/op m2 .*7 tokens/);
  });
  it('refuses long requests and a second request of the same user', async () => {
    const a = app(); let go;
    mountOpiAi(a, { env, authEnabled: true, log() {}, fetchFn: gateway(() => new Promise((r) => { go = () => r(sse('{}')); })) });
    expect((await call(a, { ...ok, request: 'x'.repeat(5000) }, { sub: 'u' })).status).toBe(400);
    const first = call(a, ok, { sub: 'u' });
    await vi.waitFor(() => expect(go).toBeTypeOf('function'));
    expect((await call(a, ok, { sub: 'u' })).status).toBe(429);
    go(); await first;
  });
  it('offers what the gateway serves now, and answers with the default when the chosen model is gone', async () => {
    let served = ['qwen4', 'm1', 'qwen3-embedding-8b', 'bge-reranker-v2-m3']; let time = 0; let down = false; let lists = 0;
    const fetchFn = async (url) => { if (!url.endsWith('/models')) return served.includes('m1') ? sse('{}') : new Response('', { status: 404 }); lists++; if (down) throw new Error('no route'); return Response.json({ data: served.map((id) => ({ id })) }); };
    const desk = (e = {}) => createAiDesk({ env: { ...env, AI_MODELS: '', ...e }, authEnabled: true, fetchFn, log() {}, now: () => time });
    const d = desk();
    expect((await d.status()).models).toEqual(['m1', 'qwen4']);
    await Promise.all([d.models(), d.models()]); expect(lists).toBe(1);
    down = true; time += 61000; expect(await d.models()).toEqual(['m1', 'qwen4']); // the last known list
    expect(await desk({ AI_MODELS: 'm1,x' }).models()).toEqual(['m1', 'x']); // never answered: what is configured
    down = false;
    expect(await desk({ AI_MODELS: 'x,qwen4' }).models()).toEqual(['m1', 'qwen4']);
    expect(await desk({ AI_MODEL: '', AI_MODELS: '' }).models()).toEqual(['m1', 'qwen4']);
    const a = app(); mountOpiAi(a, { desk: d });
    expect((await call(a, { ...ok, model: 'gone' }, { sub: 'u' })).lines.at(-1)).toMatchObject({ type: 'result', model: 'm1' });
    served = ['qwen4']; // replaced since the list was read
    expect((await call(a, ok, { sub: 'u' })).lines.at(-1).error).toMatch(/no longer serves m1/);
    expect(await d.models()).toEqual(['qwen4']); // read again at once
  });
  it('drops options the gateway does not know, and reports refusals plainly', async () => {
    const bodies = [];
    const answer = await complete({ url: 'https://gw.x', model: 'm', messages: [], fetchFn: async (_u, i) => { bodies.push(JSON.parse(i.body)); return bodies.length < 3 ? new Response('no', { status: 400 }) : sse('{}'); } });
    expect(answer.text).toBe('{}');
    expect(bodies.map((b) => [!!b.response_format, !!b.chat_template_kwargs])).toEqual([[true, true], [false, true], [false, false]]);
    await expect(complete({ url: 'https://gw.x', model: 'm', messages: [], fetchFn: async () => new Response('', { status: 401 }) })).rejects.toThrow(/AI_API_KEY/);
  });
  it('checks what it is sent and finds the JSON in an answer', () => {
    expect(checkRequest({ request: 'a', context: 'b', problems: ['x'], history: ['y'] })).toBeNull();
    for (const b of [undefined, {}, { request: ' ', context: '' }, { ...ok, problems: 'x' }, { ...ok, history: [1] }, { ...ok, spec: 'x' }]) expect(checkRequest(b)).toBeTruthy();
    expect(messagesFor({ ...ok, spec: { title: 'q' }, problems: ['bad'] })[1].content).toMatch(/# Context[\s\S]*# Current display[\s\S]*# Request[\s\S]*# Problems/);
    expect(readJson('Sure: {"a":{"b":1}} bye')).toEqual({ a: { b: 1 } });
    expect(() => readJson('{"a":')).toThrow();
  });
});

describe('opening a merge request', () => {
  afterEach(() => vi.unstubAllGlobals());
  const change = { path: 'dashboard/displays/a.bob', content: '<display/>', base: 'main', branch: 'display/a', title: 'Add a', description: 'd' };
  it('puts the file on a new branch, never on the base', async () => {
    const calls = [];
    vi.stubGlobal('fetch', async (url, init = {}) => {
      const body = init.body ? JSON.parse(init.body) : null; calls.push([init.method || 'GET', url, body]);
      if (url.includes('/git/ref/')) return Response.json({ object: { sha: 's' } });
      if (url.includes('/contents/') && !body) return new Response('', { status: 404 });
      return Response.json(url.includes('/repository/tree') ? [] : { web_url: 'https://g/mr/1', html_url: 'https://h/pr/1' });
    });
    expect(await proposeFile({ platform: 'gitlab', host: 'g', projectPath: 'a/b' }, change, 't')).toEqual({ url: 'https://g/mr/1', branch: 'display/a' });
    expect(await proposeFile({ platform: 'github', host: 'github.com', projectPath: 'a/b' }, change, 't')).toEqual({ url: 'https://h/pr/1', branch: 'display/a' });
    const writes = calls.filter(([m]) => m !== 'GET');
    expect(writes.map(([, , b]) => b.branch ?? b.source_branch ?? b.head ?? b.ref)).toEqual(['display/a', 'display/a', 'refs/heads/display/a', 'display/a', 'display/a']);
    await expect(proposeFile({ platform: 'gitlab', host: 'g', projectPath: 'a/b' }, { ...change, branch: 'main' }, 't')).rejects.toThrow(/differ/);
  });
});
