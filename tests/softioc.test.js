import { afterEach, describe, expect, it, vi } from 'vitest';
import yaml from 'js-yaml';
import { INSTRUCTIONS, checkRequest, messagesFor, mountSoftIoc, questionsOf } from '../k8s-backend/softioc.js';
import { requiredCapability } from '../k8s-backend/auth.js';
import { readUpdate } from '../src/opi/pvs.js';
import { proposeFiles } from '../src/services/gitApi.js';
import { createCatalog } from '../src/opi/ai/catalog.js';
import { goneFrom, termsOf } from '../src/components/softioc/ProcedurePlan.jsx';
import { answersText } from '../src/components/softioc/Questions.jsx';
import { assemble, behaviourOf, checkLinks, draftSoftIoc, failuresOf, outsideOf, runScenarios, testChanges } from '../src/softioc/draft.js';
import { evaluate, explain, parse } from '../src/softioc/expression.js';
import { addressOf, listSoftIocs } from '../src/softioc/inventory.js';
import { edgesOf, follow, linksOf, readLogic } from '../src/softioc/logic.js';
import { filesOf, suggestPrefix, targetFile, validName, validPrefix } from '../src/softioc/proposal.js';
import { stateOf } from '../src/components/softioc/useSoftIocs.js';

const CONFIG = `
parameters: {mode: continuous, interval: 2, limit: 1.0e-7}
arguments:
  inputs:
    Pressure: {type: float, link: "ca://LAB:VAC:G1:PRES_RB", unit: mbar}
    Rf: {type: int, link: "LAB:RF:ON"}
  outputs:
    Shutter: {type: int, link: "LAB:SHT:S1_SP"}
    Tripped: {type: bool, znam: OK, onam: TRIPPED, latch: true}
    Margin: {type: float}
    Spare: {type: float}
transforms: [{output: Margin, expression: "limit / Pressure if Pressure > 0 else 0"}]
rule_defaults: {Tripped: 0}
rules:
  - {id: BAD, condition: "Pressure > limit and Rf == 1", tolerance: 5, outputs: {Tripped: 1}, actuators: {Shutter: 0, Rf: 0}}
`;
const at = (values) => (name) => (name in values ? { connected: true, value: values[name] } : { connected: false });
const value = (text, values = {}) => evaluate(parse(text).ast, (n) => values[n]);

describe('expressions of rules', () => {
  it('works them out as Python does', () => {
    for (const [text, want] of [['2 ** 3 ** 2', 512], ['-2 ** 2', -4], ['7 // 2 + 7 % 4', 6], ['-7 // 2', -4], ['1 < 2 < 3', true], ['not 1 == 2', true], ['max(1, 5) - min([2, 3][0], 4)', undefined], ['clamp(9, 0, 5)', 5], ['round(2.5)', 2], ['1 if 0 else 3', 3], ['"a" == \'a\'', true]]) {
      if (want === undefined) { expect(() => parse(text)).toThrow(); continue; }
      expect(value(text), text).toBe(want);
    }
  });
  it('does not guess a value that is not known', () => {
    expect(value('a > 1')).toBeUndefined();
    expect(value('a > 1 and b == 2', { b: 3 })).toBe(false);
    expect(value('a > 1 or b == 2', { b: 2 })).toBe(true);
    expect(value('a > 1 or b == 2', { b: 3 })).toBeUndefined();
  });
  it('tells which parts hold', () => {
    const { holds, pieces } = explain(parse('(a == 0 or b == 0) and c == 1'), (n) => ({ a: 0, b: 1, c: 0 })[n]);
    expect(holds).toBe(false);
    expect(pieces.map((p) => p.text).join('')).toBe('(a == 0 or b == 0) and c == 1');
    expect(pieces.filter((p) => p.holds !== undefined).map((p) => [p.text, p.holds])).toEqual([['a == 0', true], ['b == 0', false], ['c == 1', false]]);
  });
  it('never runs what it reads', () => {
    for (const text of ['a.b', '__import__("os")', 'a; b', 'lambda: 1', 'a = 1', '']) { let out; try { out = value(text); } catch { continue; } expect(out, text).toBeUndefined(); }
  });
});

describe('the logic of a config.yaml', () => {
  const logic = readLogic(CONFIG);
  it('knows what is read, worked out and written', () => {
    expect(linksOf(logic)).toEqual({ follows: ['LAB:VAC:G1:PRES_RB', 'LAB:RF:ON'], writes: ['LAB:RF:ON', 'LAB:SHT:S1_SP'] });
    expect([logic.mode, logic.interval, logic.used, logic.problems]).toEqual(['continuous', 2, { limit: 1e-7 }, []]);
    expect(edgesOf(logic).filter((e) => e.kind === 'act').map((e) => e.to)).toEqual(['Shutter', 'Rf']);
  });
  it('follows the values of now', () => {
    const [margin, bad] = logic.steps;
    let now = follow(logic, at({ Pressure: 5e-7, Rf: 1 }));
    expect([now.get(margin).value.toFixed(2), now.get(bad).holds]).toEqual(['0.20', true]);
    now = follow(logic, at({ Rf: 1 }));
    expect([now.get(margin).value, now.get(bad).holds ?? null]).toEqual([undefined, null]);
  });
  it('reports what nothing defines, and takes parameters declared elsewhere', () => {
    const text = 'arguments: {inputs: {T: {source: driver}}, outputs: {Hot: {type: bool}}}\nrules: [{id: HOT, condition: "T > max_t", outputs: {Hot: 1}}]';
    expect(readLogic(text).problems).toEqual(['HOT: max_t is not defined']);
    expect(readLogic(text, { max_t: 30 })).toMatchObject({ problems: [], used: { max_t: 30 } });
  });
});

describe('the soft IOCs of a beamline', () => {
  const config = {
    beamline: 'LAB', softiocDefaults: { image: 'img:1' }, softiocs: [{ name: 'Lock', iocprefix: 'LAB:LOCK', module: 'lock', className: 'Lock', gitRepoConfig: { url: 'https://g.x/a/lab.git', path: 'config/iocs/lock' } }, { name: 'other', iocprefix: 'LAB:O', gitRepoConfig: { url: 'https://g.x/a/other' } }],
    iocDefaults: { chiller: { start: 'pyioc-run', image: 'ghcr.io/x/chiller:1' } },
    epicsConfiguration: { iocs: [{ name: 'chl', devtype: 'chiller', iocprefix: 'LAB:CHL', devices: [{ name: 'C1', server: '10.0.0.1', port: 4001 }] }, { name: 'orbit', devtype: 'softioc', iocprefix: 'LAB:ORB' }, { name: 'mot', devtype: 'motor', iocprefix: 'LAB:MOT' }] },
  };
  const list = listSoftIocs(config, { repo: 'git@g.x:a/lab.git', files: [{ path: 'deploy/values.yaml', data: config }] });
  const by = (n) => list.find((s) => s.name === n);
  it('finds each kind, and leaves ordinary IOCs out', () => {
    expect(list.map((s) => [s.name, s.kind])).toEqual([['chl', 'device'], ['Lock', 'box'], ['orbit', 'script'], ['other', 'box']]);
    expect(by('Lock')).toMatchObject({ app: 'lab-lock-softioc', pod: 'lock-0', folder: 'config/iocs/lock', here: true, program: 'lock.Lock', image: 'img:1', files: ['deploy/values.yaml'] });
    expect(by('other')).toMatchObject({ here: false, program: null });
    expect([by('chl').devices[0].prefix, addressOf(by('chl').devices[0])]).toEqual(['LAB:CHL:C1', '10.0.0.1:4001']);
  });
  it('tells a procedure from a logic box', () => {
    const [one] = listSoftIocs({ beamline: 'LAB', softiocs: [{ name: 'scan', iocprefix: 'LAB:PROC:SCAN', softiocType: 'procedure', module: 'procedure', className: 'Procedure' }] });
    expect([one.kind, one.app]).toEqual(['procedure', 'lab-scan-softioc']);
  });
  it('says plainly how one is doing', () => {
    const pod = (c, phase = 'Running') => ({ pods: new Map([['lock-0', { status: { phase, containerStatuses: [c] } }]]), apps: new Map([['lab-lock-softioc', {}]]) });
    const say = (cluster, status) => stateOf(by('Lock'), cluster, () => (status === undefined ? { connected: false } : { connected: true, value: status })).text;
    expect(say(pod({ ready: true }), 1)).toBe('Running');
    expect(say(pod({ ready: true }), 2)).toBe('Paused');
    expect(say(pod({ ready: true }), 4)).toBe('Error');
    expect(say(pod({ restartCount: 9, state: { waiting: { reason: 'CrashLoopBackOff' } } }), 1)).toBe('Keeps stopping');
    expect(say({ pods: new Map(), apps: new Map() })).toBe('Not running');
    expect(say({ pods: null, apps: null })).toBe('Unknown');
    expect(stateOf({ ...by('Lock'), disabled: true }, { pods: new Map() }, () => ({})).text).toBe('Disabled');
  });
});

describe('PVs that PVWS cannot reach', () => {
  it('does not take a bare time stamp for a connection', () => {
    expect(readUpdate({ type: 'update', pv: 'NO:SUCH', readonly: true, seconds: 1, nanos: 2 }).connected).toBeUndefined();
    expect(readUpdate({ pv: 'x', vtype: 'VDouble', value: 0 }).connected).toBe(true);
    expect(readUpdate({ pv: 'x', text: '' }).connected).toBe(true);
    expect(readUpdate({ pv: 'x', value: null }).connected).toBe(false);
  });
});

describe('drafting with a model', () => {
  const description = (link, want = 0) => ({ name: 'lock', pvs: [{ name: 'P', source: { link } }, { name: 'S', source: { target: 'LAB:SHT:S1_SP' } }], tests: [{ name: 'bad', set: { P: 1 }, expect: { S: want } }] });
  const check = async ({ description: d }) => ({ errors: d.name ? [] : ['name: required'], warnings: d.mode === 'reactive' ? ['mode reactive'] : [], description: d, kind: 'box', files: { 'config.yaml': 'x' }, entry: {} });
  const lookup = async (pv) => ['LAB:VAC:P', 'LAB:SHT:S1_SP'].includes(pv);
  /** A bench whose shutter always closes. */
  const bench = async ({ description: d }, say, signal) => { say({ t: 'bench', id: 'b' }); say({ t: 'ready' }); d.tests.forEach((t, i) => say({ t: 'test', i, state: t.expect.S === 0 ? 'passed' : 'failed', why: t.expect.S === 0 ? '' : 'S is 0, expected 1' })); say({ t: 'tested' }); if (signal.aborted) throw new DOMException('x', 'AbortError'); };
  const tools = { check, lookup, bench, act: async () => {} };

  it('refuses invented PVs, but only warns about those the person wrote', async () => {
    const found = await checkLinks(description('LAB:VAC:PRESS'), { known: new Map([['LAB:VAC:P', false]]), lookup });
    expect(found.errors[0]).toMatch(/^PV LAB:VAC:PRESS does not exist/);
    expect(await checkLinks(description('LAB:VAC:PRESS'), { known: new Map(), lookup, request: 'watch LAB:VAC:PRESS' })).toMatchObject({ errors: [], warnings: [expect.stringMatching(/Not found/)] });
  });
  it('passes on what the workshop warns about', async () => {
    expect((await assemble({ ...description('LAB:VAC:P'), mode: 'reactive' }, { check, lookup })).warnings).toEqual(['mode reactive']);
  });
  it('reads the results of a bench', async () => {
    const tests = await runScenarios(description('LAB:VAC:P', 1), tools);
    expect(failuresOf(tests)).toEqual(['Test “bad” failed: S is 0, expected 1']);
    const broken = await runScenarios(description('LAB:VAC:P'), { ...tools, bench: async () => { throw new Error('busy'); } });
    expect(failuresOf(broken)).toEqual(['Test “bad” did not run', 'The bench stopped: busy']);
  });
  const none = () => createCatalog({ files: { tree: async () => ({ root: 'opi', files: [], missing: [] }) }, config: {}, cameras: [] });
  it('gives the model its mistakes, but runs nothing by itself', async () => {
    const answers = [description('LAB:VAC:PRESS'), description('LAB:VAC:P', 1)];
    const asked = [];
    const made = await draftSoftIoc({ check, lookup, request: 'close it', catalog: await none(), ask: async (b) => { asked.push(b.problems); return { description: answers[asked.length - 1], reply: 'ok', model: 'm' }; }, bench: () => { throw new Error('nobody approved this'); } });
    expect(asked).toEqual([[], [expect.stringMatching(/does not exist/)]]);
    expect(made).toMatchObject({ rounds: 2, errors: [], tests: null, reply: 'ok' });
  });
  it('lets the model ask, with the conversation so far', async () => {
    const talk = [{ who: 'user', text: 'scan a magnet' }, { who: 'ai', text: 'Which one?', questions: [{ text: 'Which magnet, LAB:MAG:Q9:SP?', options: [] }] }, { who: 'ai', bad: true, text: 'The gateway is busy' }];
    let seen;
    const made = await draftSoftIoc({ check, lookup: async () => false, request: 'the first', talk, catalog: await none(), ask: async (b) => { seen = b; return { description: null, questions: [{ text: 'How far?', options: ['1 A'] }], reply: 'Good' }; } });
    expect(seen.history).toEqual(['Person: scan a magnet', 'You: Which one?\n- Which magnet, LAB:MAG:Q9:SP?']);
    expect(made).toMatchObject({ description: null, questions: [{ text: 'How far?' }] });
    // A PV that only the model wrote is not one the person named.
    const invented = await draftSoftIoc({ check, lookup: async () => false, request: 'go', talk, repairs: 0, catalog: await none(), ask: async () => ({ description: description('LAB:MAG:Q9:SP'), reply: '' }) });
    expect(invented.errors[0]).toMatch(/LAB:MAG:Q9:SP does not exist/);
  });
  it('corrects failed tests when asked, and knows an approved behaviour again', async () => {
    let seen;
    await draftSoftIoc({ check, lookup, request: 'correct it', description: description('LAB:VAC:P', 1), problems: ['Test “bad” failed: S is 0, expected 1'], catalog: await none(), ask: async (b) => { seen = b; return { description: description('LAB:VAC:P'), reply: '' }; } });
    expect(seen.problems).toEqual(['Test “bad” failed: S is 0, expected 1']);
    expect(behaviourOf(description('LAB:VAC:P', 1))).toBe(behaviourOf(description('LAB:VAC:P')));
    expect(behaviourOf(description('LAB:VAC:P'))).not.toBe(behaviourOf(description('LAB:VAC:Q')));
  });
  it('knows what a procedure writes, and runs the tests the workshop adds', async () => {
    const scan = { name: 'scan', pvs: [{ name: 'C', access: 'rw', source: { link: 'LAB:MAG:SP' } }, { name: 'R', source: { link: 'LAB:MAG:RB' } }, { name: 'N', access: 'rw', source: 'soft' }], steps: [{ do: 'set', pv: 'C', to: 1 }], tests: [{ name: 'well', expect: { STATE: 'DONE' } }] };
    expect([...outsideOf(scan)]).toEqual([['LAB:MAG:SP', true], ['LAB:MAG:RB', false]]);
    const run = await runScenarios(scan, { act: async () => {}, scenarios: [{ name: 'starts idle', auto: true }, ...scan.tests], bench: async (_b, say) => { say({ t: 'ready' }); [0, 1].forEach((i) => say({ t: 'test', i, state: 'passed' })); say({ t: 'tested' }); } });
    expect(run.results.map((r) => [r.name, r.state])).toEqual([['starts idle', 'passed'], ['well', 'passed']]);
  });
  it('says when a correction changed a test instead of the logic', () => {
    const d = (tests, simulate) => ({ steps: [1], tests, simulate });
    const before = d([{ name: 'best', expect: { Best: 2, ROWS: 9 } }, { name: 'vacuum', do: [1] }, { name: 'gone' }]);
    expect(testChanges(before, before)).toEqual([]);
    expect(testChanges(null, before)).toEqual([]);
    expect(testChanges(before, d([{ name: 'best', expect: { Best: 1 } }, { name: 'vacuum', do: [2] }, { name: 'more' }], { A: 1 }))).toEqual([
      'Test “best” now expects Best 1 (was 2), ROWS not checked (was 9)', 'Test “vacuum” now does something else', 'Test “gone” was removed', 'Test “more” is new', 'The simulated machine behaves differently',
    ]);
  });
  it('shows a limit that was widened and a condition that is gone', () => {
    const pv = (limits, extra) => ({ name: 'C', access: 'rw', limits, choices: [], unit: 'A', default: 1, source: { kind: 'link', link: 'LAB:MAG:SP' }, ...extra });
    expect(termsOf(pv([-5, 5]))).not.toBe(termsOf(pv([-50, 50])));
    expect(termsOf(pv([-5, 5]))).toBe(termsOf(pv([-5, 5], { default: 2, description: 'x' })));
    const before = { plan: [{ text: 'Needs vacuum' }, { text: 'Set C' }], pvs: [pv([-5, 5]), pv(null, { name: 'V', source: { kind: 'link', link: 'LAB:VAC:P' } })] };
    expect(goneFrom(before, [{ text: 'Set C' }], [pv([-5, 5])])).toEqual(['Needs vacuum', '**V** (`LAB:VAC:P`)']);
    expect(goneFrom(undefined, [], [])).toEqual([]);
  });
  it('sends answers as one message', () => {
    const q = [{ text: 'Which magnet?', options: ['Q1'] }, { text: 'How many points?', options: [] }];
    expect(answersText(q, { 0: 'Q1', 1: ' 9 ' })).toBe('Which magnet? → Q1\nHow many points? → 9');
    expect(answersText(q, { 1: '  ' })).toBe('');
  });
});

describe('the merge request', () => {
  const version = { kind: 'box', entry: { devgroup: 'vac', module: 'iocmng.declarative', className: 'DeclarativeTask', description: 'd' }, files: { 'config.yaml': 'c', 'start.sh.j2': 's', 'description.yaml': 'y' } };
  const values = { path: 'deploy/values-softiocs.yaml', text: '# kept\nsoftiocs:\n  # first\n  - name: a\n    iocprefix: LAB:A\n', data: { softiocs: [] } };
  it('adds the files and the entry, and keeps the rest of the values file', () => {
    const files = filesOf({ version, name: 'lock', prefix: 'LAB:LOCK', repo: 'https://g/a.git', branch: 'main', values });
    expect(files.map((f) => f.path)).toEqual(['config/softiocs/lock/config.yaml', 'config/softiocs/lock/start.sh.j2', 'config/softiocs/lock/description.yaml', 'deploy/values-softiocs.yaml']);
    const text = files.at(-1).content;
    expect(text.startsWith(values.text.trimEnd())).toBe(true);
    expect(yaml.load(text).softiocs[1]).toMatchObject({ name: 'lock', iocprefix: 'LAB:LOCK', gitRepoConfig: { path: 'config/softiocs/lock', branch: 'main' } });
  });
  it('starts the list in a file that has none', () => {
    const files = filesOf({ version, name: 'lock', prefix: 'LAB:LOCK', repo: 'r', branch: 'main', values: { path: 'v', text: 'beamline: lab\n' } });
    expect(yaml.load(files.at(-1).content)).toMatchObject({ beamline: 'lab', softiocs: [{ name: 'lock' }] });
  });
  it('changes only the logic of one that exists, and takes no device project', () => {
    expect(filesOf({ version, existing: { folder: 'config/iocs/lock' } }).map((f) => f.path)).toEqual(['config/iocs/lock/config.yaml', 'config/iocs/lock/description.yaml']);
    expect(() => filesOf({ version: { ...version, kind: 'device' } })).toThrow(/project of its own/);
  });
  it('checks names and chooses the file', () => {
    expect([validName('gun-lock'), validName('Gun'), validName('../x'), validPrefix('LAB:VAC'), validPrefix('LAB VAC'), validPrefix(':X')]).toEqual([true, false, false, true, false, false]);
    expect(suggestPrefix('lab', 'vac', 'gun-lock')).toBe('LAB:VAC:GUNLOCK');
    expect(targetFile([{ path: 'deploy/values.yaml', data: {} }, values]).path).toBe(values.path);
    expect(targetFile([{ path: 'deploy/values.yaml', data: {} }]).path).toBe('deploy/values.yaml');
  });
  describe('on the Git server', () => {
    afterEach(() => vi.unstubAllGlobals());
    it('is one commit on a new branch', async () => {
      const calls = [];
      vi.stubGlobal('fetch', async (url, init = {}) => { calls.push([init.method || 'GET', url, init.body && JSON.parse(init.body)]); return Response.json({ web_url: 'https://g/mr/1' }); });
      const out = await proposeFiles({ platform: 'gitlab', host: 'g', projectPath: 'a/b' }, { files: [{ path: 'n', content: '1', exists: false }, { path: 'v', content: '2', exists: true }], base: 'main', branch: 'softioc/x', title: 'T' }, 't');
      expect(out.url).toBe('https://g/mr/1');
      expect(calls.map(([m]) => m)).toEqual(['POST', 'POST']);
      expect(calls[0][2]).toMatchObject({ branch: 'softioc/x', start_branch: 'main', actions: [{ action: 'create', file_path: 'n' }, { action: 'update', file_path: 'v' }] });
    });
  });
});

describe('the backend', () => {
  const env = { PYIOC_WORKSHOP_URL: 'http://shop:8791/', PYIOC_WORKSHOP_KEY: 'shop-secret-key-1', AI_BASE_URL: 'https://gw', AI_MODEL: 'm', AI_API_KEY: 'k' };
  const mount = (options) => { const routes = {}; const app = { get: (p, h) => { routes[`GET ${p}`] = h; }, post: (p, h) => { routes[`POST ${p}`] = h; } }; mountSoftIoc(app, { env, authEnabled: true, log() {}, ...options }); return routes; };
  const call = async (routes, what, body, user = { sub: 'u1' }) => {
    const out = { status: 200, body: null };
    const res = { headersSent: false, status(s) { out.status = s; return res; }, json(b) { out.body = b; return res; }, end() {}, on() {} };
    await routes[what]({ body, user, path: what }, res);
    return out;
  };
  it('is off until it is configured, and without login unless allowed', async () => {
    const reason = async (e, authEnabled) => (await call(mount({ env: e, authEnabled }), 'GET /api/v1/softioc')).body.workshop.reason;
    expect(await reason({}, true)).toMatch(/PYIOC_WORKSHOP_URL/);
    expect(await reason({ ...env, PYIOC_WORKSHOP_KEY: '' }, true)).toMatch(/KEY is not set/);
    expect(await reason(env, false)).toMatch(/Login is off/);
    expect(await reason({ ...env, PYIOC_WORKSHOP_WITHOUT_LOGIN: 'true' }, false)).toBeNull();
    expect((await call(mount({ env: {} }), 'POST /api/v1/softioc/check', {})).status).toBe(503);
  });
  it('tells the workshop who asks, and keeps its key to itself', async () => {
    const seen = [];
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const routes = mount({ fetchFn: async (url, init) => { seen.push([url, init.headers]); return url.endsWith('/check') ? Response.json({ ok: true }) : new Response('{}', { status: 401 }); } });
    expect((await call(routes, 'POST /api/v1/softioc/check', { description: {} })).body).toEqual({ ok: true });
    expect(seen[0]).toEqual(['http://shop:8791/check', expect.objectContaining({ 'X-Workshop-User': 'u1', 'X-Workshop-Key': env.PYIOC_WORKSHOP_KEY })]);
    expect(await call(routes, 'POST /api/v1/softioc/act', { bench: 'b', do: 'stop' })).toMatchObject({ status: 502, body: { error: expect.stringMatching(/PYIOC_WORKSHOP_KEY/) } });
    expect((await call(routes, 'POST /api/v1/softioc/act', { do: 'format' })).status).toBe(400);
    expect((await call(routes, 'POST /api/v1/softioc/check', {}, null)).status).toBe(403);
    const down = await call(mount({ fetchFn: async () => { throw new TypeError(`no ${env.PYIOC_WORKSHOP_KEY}`); } }), 'POST /api/v1/softioc/check', {});
    expect(down).toEqual({ status: 502, body: { error: 'The soft IOC workshop does not answer' } });
    expect(JSON.stringify(error.mock.calls)).not.toContain(env.PYIOC_WORKSHOP_KEY);
    error.mockRestore();
  });
  it('checks a request and keeps data apart from instructions', () => {
    expect(checkRequest({ request: 'a', context: 'b' })).toBeNull();
    for (const b of [undefined, { request: '', context: '' }, { request: 'a' }, { request: 'a', context: 'b', description: 'x' }, { request: 'a', context: 'b', problems: [1] }]) expect(checkRequest(b)).toBeTruthy();
    const [system, user] = messagesFor({ request: 'R', context: 'C', problems: ['bad'] }, 'GUIDE');
    expect(system.content).toBe(`${INSTRUCTIONS}\n\nGUIDE`);
    expect(user.content).toMatch(/# Context\nC[\s\S]*# Request\nR[\s\S]*- bad/);
  });
  it('shows only questions it can show', () => {
    expect(questionsOf([{ text: ' Which? ', options: ['a', 2, '', null, 'c', 'd', 'e'] }, 'Plain?', { options: ['x'] }, null, { text: 'Third' }, { text: 'Fourth' }])).toEqual([{ text: 'Which?', options: ['a', '2', 'c', 'd'] }, { text: 'Plain?', options: [] }, { text: 'Third', options: [] }]);
    expect(questionsOf('no')).toEqual([]);
  });
  it('gives the model the guide of procedures too, and passes its questions on', async () => {
    const sent = [];
    const say = { questions: [{ text: 'Which magnet?', options: ['Q1'] }], reply: 'One thing', description: null };
    const routes = mount({
      fetchFn: async (url) => Response.json(url.endsWith('/guide') ? { text: 'BOXES', procedure: 'STEPS' } : {}),
      aiFetch: async (url, init) => { if (url.endsWith('/models')) return Response.json({ data: [{ id: 'm' }] }); sent.push(JSON.parse(init.body)); return Response.json({ choices: [{ message: { content: JSON.stringify(say) }, finish_reason: 'stop' }] }); },
    });
    const lines = [];
    const res = { headersSent: false, status() { return res; }, json(b) { lines.push(b); }, on() {}, writeHead() {}, write(l) { lines.push(JSON.parse(l)); }, end() {} };
    await routes['POST /api/v1/softioc/ai']({ body: { request: 'scan', context: 'c', history: ['Person: hello'] }, user: { sub: 'u1' }, path: 'ai' }, res);
    expect(sent[0].messages[0].content).toMatch(/BOXES\n\nSTEPS$/);
    expect(sent[0].messages[1].content).toMatch(/# Conversation so far\nPerson: hello/);
    expect(lines.at(-1)).toMatchObject({ type: 'result', description: null, questions: say.questions, reply: 'One thing' });
  });
  it('needs the right role', () => {
    const need = (m, p) => requiredCapability(m, p);
    expect(need('GET', '/api/v1/softioc')).toBe(need('POST', '/api/v1/softioc/check'));
    expect(new Set(['bench', 'act', 'ai'].map((x) => need('POST', `/api/v1/softioc/${x}`)))).toEqual(new Set(['config.edit']));
    expect(need('POST', '/api/v1/softioc/other')).toBeNull();
    expect(need('DELETE', '/api/v1/softioc')).toBeNull();
  });
});
