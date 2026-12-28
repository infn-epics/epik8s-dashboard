import { afterEach, describe, expect, it, vi } from 'vitest';
import { deployedFiles, mergeValues, parseValueFiles, parseValues, readDeployed } from '../src/config/beamlineFiles.js';
import { addEntry, checkValues, removeEntry, setEntry } from '../src/config/editValues.js';
import { entriesOf, iocToWrite, keyAfter, openFile, reviewFiles } from '../src/config/entries.js';
import { lineDiff } from '../src/config/lineDiff.js';
import { applyForm, iocToForm, newIoc } from '../src/models/iocForm.js';
import { IOC_TEMPLATES } from '../src/models/iocTemplates.js';
import { createOpiFiles } from '../src/opi/files.js';
import { loadConfig } from '../src/services/configLoader.js';
import { commitFiles } from '../src/services/gitApi.js';

const APP = `apiVersion: argoproj.io/v1alpha1
kind: Application
spec:
  sources:
    - repoURL: 'https://example.org/chart.git'
      helm:
          ignoreMissingValueFiles: true
          valueFiles:
            - $beamline/deploy/values.yaml
            # - $beamline/deploy/values-old.yaml
            - "$beamline/deploy/values-tl.yaml"   # transfer line
            - $beamline/deploy/values-acc.yaml
            - $beamline/deploy/values-gone.yaml
    - repoURL: {{ .Values.giturl }}
      ref: beamline
`;
const INLINE = 'kind: Application\nspec:\n  source:\n    helm:\n      values: |\n          {{- toYaml .Values | nindent 12 }}\n';
const REPO = {
  'deploy/templates/epik8.yaml': APP,
  'deploy/values.yaml': 'beamline: btf\nnamespace: btf\nepicsConfiguration:\n  services: {gateway: {}}\n  iocs:\n    a: {iocprefix: A, zones: main}\n    n: {iocprefix: N, port: 1}\n',
  'deploy/values-acc.yaml': 'epicsConfiguration:\n  iocs:\n    n: {port: 3}\n    c: {iocprefix: C}\n',
  'deploy/values-tl.yaml': 'epicsConfiguration:\n  iocs:\n    n: {port: 2}\n    t: {iocprefix: T}\n',
  'deploy/values-draft.yaml': 'epicsConfiguration:\n  iocs:\n    draft: {}\n',
};
const missing = (p) => Object.assign(new Error(`${p} not found`), { status: 404 });
const readFrom = (repo) => async (p) => { if (!(p in repo)) throw missing(p); return repo[p]; };

describe('value files of a beamline', () => {
  it('reads the list from the Application, without the commented lines', () => {
    expect(parseValueFiles(APP)).toEqual(['deploy/values.yaml', 'deploy/values-tl.yaml', 'deploy/values-acc.yaml', 'deploy/values-gone.yaml']);
    expect(parseValueFiles(INLINE)).toBeNull();
    expect(parseValueFiles('helm:\n  valueFiles:\n  - a.yaml\n  - {{ .Values.x }}/b.yaml\n  other: 1\n  - c')).toEqual(['a.yaml']);
  });
  it('knows only values.yaml when the Application passes its own values on, and nothing without one', async () => {
    expect(await deployedFiles({ dir: 'deploy/', read: readFrom({ 'deploy/templates/epik8s.yaml': INLINE }) })).toEqual({ template: 'deploy/templates/epik8s.yaml', paths: ['deploy/values.yaml'] });
    expect(await deployedFiles({ dir: '', read: readFrom({}) })).toBeNull();
  });
  it('finds a template of any name when folders can be listed', async () => {
    const found = await deployedFiles({ dir: 'deploy/', read: readFrom({ 'deploy/templates/x.yaml': 'kind: ConfigMap', 'deploy/templates/y.yaml': APP }), list: async () => ['.gitignore', 'x.yaml', 'y.yaml'] });
    expect(found.template).toBe('deploy/templates/y.yaml');
  });
  it('skips a listed file that does not exist, but not a missing values.yaml or a refusal', async () => {
    const read = async (p) => ({ text: await readFrom(REPO)(p) });
    const { files, missing: gone } = await readDeployed({ dir: 'deploy/', read });
    expect(files.map((f) => f.name)).toEqual(['values.yaml', 'values-tl.yaml', 'values-acc.yaml']);
    expect(gone).toEqual(['deploy/values-gone.yaml']);
    await expect(readDeployed({ dir: 'other/', read })).rejects.toMatchObject({ status: 404 });
    const refuse = async (p) => { if (p.endsWith('acc.yaml')) throw Object.assign(new Error('no'), { status: 403 }); return read(p); };
    await expect(readDeployed({ dir: 'deploy/', read: refuse })).rejects.toMatchObject({ status: 403 });
  });
  it('merges as helm does', () => expect(mergeValues({ a: { b: 1, c: [1, 2] }, d: 1 }, { a: { c: [3] }, d: null })).toEqual({ a: { b: 1, c: [3] }, d: null }));

  it('gives the displays the deployed files, in the order of the Application', async () => {
    const files = createOpiFiles('', () => null, async (url) => {
      const u = new URL(url, 'http://x');
      if (u.pathname.endsWith('/tree')) return new Response(JSON.stringify({ files: ['opi/a.bob'] }));
      const p = u.searchParams.get('path');
      return p in REPO ? new Response(REPO[p]) : new Response('{"error":"Not found"}', { status: 404 });
    });
    const { iocs } = (await files.config('../deploy/values.yaml', 'opi/a.bob')).epicsConfiguration;
    expect(Object.keys(iocs)).toEqual(['a', 'n', 't', 'c']);
    expect(iocs.n).toMatchObject({ iocprefix: 'N', port: 3, _source: 'values-acc.yaml' });
  });
});

describe('loading from a repository', () => {
  afterEach(() => vi.unstubAllGlobals());
  const serve = (repo) => vi.fn(async (url) => {
    const u = new URL(url);
    const file = /repository\/files\/([^/?]+)$/.exec(u.pathname);
    if (file) {
      const p = decodeURIComponent(file[1]);
      return p in repo ? new Response(JSON.stringify({ content: btoa(repo[p]), blob_id: 'b', last_commit_id: 'c1' })) : new Response('{}', { status: 404 });
    }
    const dir = u.searchParams.get('path');
    const names = Object.keys(repo).filter((p) => p.startsWith(`${dir}/`) && !p.slice(dir.length + 1).includes('/'));
    return names.length ? new Response(JSON.stringify(names.map((p) => ({ path: p, name: p.slice(dir.length + 1), type: 'blob' })))) : new Response('{}', { status: 404 });
  });
  const load = (repo, path) => { vi.stubGlobal('fetch', serve(repo)); return loadConfig(path, { giturl: 'https://git.example.org/a/btf.git', gitbranch: 'dev' }); };

  it('merges every deployed file', async () => {
    const { config } = await load(REPO, '/values.yaml');
    expect(Object.keys(config.epicsConfiguration.iocs)).toEqual(['a', 'n', 't', 'c']);
    expect(config.epicsConfiguration.iocs.n.port).toBe(3);
    expect(config._files).toEqual(['deploy/values.yaml', 'deploy/values-tl.yaml', 'deploy/values-acc.yaml']);
  });
  it('reads one file when it is named', async () => {
    const { config } = await load(REPO, 'deploy/values-tl.yaml');
    expect(Object.keys(config.epicsConfiguration.iocs)).toEqual(['n', 't']);
  });
  it('finds a values.yaml at the top of the repository', async () => {
    expect((await load({ 'values.yaml': 'beamline: x\n' }, '/values.yaml')).config.beamline).toBe('x');
  });
  it('says which file is broken, and does not drop it silently', async () => {
    await expect(load({ ...REPO, 'deploy/values-tl.yaml': 'a: [1' }, '/values.yaml')).rejects.toThrow(/deploy\/values-tl\.yaml/);
  });
});

const FILE = `# Beamline
beamline: btf   # short name

epicsConfiguration:
  iocs:
    # ---- magnets ----
    mag-1:
      name: mag-1
      iocprefix: "BTF:MAG"
      # do not raise
      limit: 40 # A
      iocparam:
        - name: "server"
          value: "192.168.1.2"
      devices:
      - name: QUA1 ## positive
        id: 5
      - name: QUA2
        id: 6
      # - name: QUA3

    ion-1:   { name: ion-1,  server: 192.168.1.3, port: 1 } # one line

    cam-1:
          name: cam-1
          empty:
          devices: []
  services:
    gateway:
      enabled: true
`;
const ioc = (key) => parseValues(FILE).epicsConfiguration.iocs[key];
const edit = (key, f) => { const v = structuredClone(ioc(key)); f(v); return lineDiff(FILE, setEntry(FILE, 'iocs', key, v), 0).hunks.flatMap((h) => h.rows.map((r) => r.kind + r.text)); };

describe('editing one entry', () => {
  it('changes the line of the value, and keeps its quotes and comment', () => {
    expect(edit('mag-1', (v) => { v.limit = 41; })).toEqual(['-      limit: 40 # A', '+      limit: 41 # A']);
    expect(edit('mag-1', (v) => { v.iocprefix = 'BTF:M'; })).toEqual(['-      iocprefix: "BTF:MAG"', '+      iocprefix: "BTF:M"']);
    expect(edit('mag-1', (v) => { v.devices[0].name = 'QUA9'; })).toEqual(['-      - name: QUA1 ## positive', '+      - name: QUA9 ## positive']);
  });
  it('writes nothing for no change', () => expect(setEntry(FILE, 'iocs', 'mag-1', ioc('mag-1'))).toBe(FILE));
  it('adds and drops keys and devices, in the style of the file', () => {
    expect(edit('mag-1', (v) => { v.note = 'x'; })).toEqual(['+      note: x']);
    expect(edit('mag-1', (v) => { v.devices.push({ name: 'Q3', id: 7 }); })).toEqual(['+      - name: Q3', '+        id: 7']);
    expect(edit('mag-1', (v) => { v.devices.shift(); })).toEqual(['-      - name: QUA1 ## positive', '-        id: 5']);
    expect(edit('mag-1', (v) => { delete v.devices[1].name; })).toEqual(['-      - name: QUA2', '-        id: 6', '+      - id: 6']);
    expect(edit('mag-1', (v) => { delete v.limit; })).toEqual(['-      limit: 40 # A']);
    expect(edit('mag-1', (v) => { v.devices = []; }).at(-1)).toBe('+      devices: []');
  });
  it('fills what was empty, whatever the indentation', () => {
    expect(edit('cam-1', (v) => { v.empty = 3; })).toEqual(['-          empty:', '+          empty: 3']);
    expect(edit('cam-1', (v) => { v.devices = [{ name: 'C' }]; })).toEqual(['-          devices: []', '+          devices:', '+            - name: C']);
    expect(setEntry('epicsConfiguration:\n  iocs:\n    a:\n      p: # later\n      q: 1\n', 'iocs', 'a', { p: 2, q: 1 })).toContain('      p: 2 # later\n      q: 1');
  });
  it('stays on the line of a one-line entry', () => {
    expect(edit('ion-1', (v) => { v.port = 2; })[1]).toBe('+    ion-1:   { name: ion-1,  server: 192.168.1.3, port: 2 } # one line');
    expect(edit('ion-1', (v) => { v.wait = 'yes'; })[1]).toBe('+    ion-1:   { name: ion-1,  server: 192.168.1.3, port: 1, wait: "yes" } # one line');
    expect(edit('ion-1', (v) => { delete v.server; })[1]).toBe('+    ion-1:   { name: ion-1,  port: 1 } # one line');
  });
  it('quotes words Helm would not read as text', () => {
    for (const [v, line] of [['on', '"on"'], ['12:30', '"12:30"'], ['007', '"007"'], ['', '""'], ['192.168.1.9', '192.168.1.9'], ['1e3', '"1e3"']]) {
      expect(edit('mag-1', (x) => { x.note = v; })).toEqual([`+      note: ${line}`]);
    }
  });
  it('renames, removes and adds', () => {
    const renamed = setEntry(FILE, 'iocs', 'mag-1', { ...ioc('mag-1'), name: 'mag-2' }, 'mag-2');
    expect(lineDiff(FILE, renamed, 0)).toMatchObject({ added: 2, removed: 2 });
    const without = removeEntry(FILE, 'iocs', 'mag-1');
    expect(Object.keys(parseValues(without).epicsConfiguration.iocs)).toEqual(['ion-1', 'cam-1']);
    expect(without).toContain('# ---- magnets ----');
    const more = addEntry(FILE, 'iocs', 'mag-1-copy', { name: 'mag-1-copy' }, 'mag-1');
    expect(Object.keys(parseValues(more).epicsConfiguration.iocs)).toEqual(['mag-1', 'mag-1-copy', 'ion-1', 'cam-1']);
    expect(lineDiff(FILE, more, 0).removed).toBe(0);
  });
  it('starts and empties a section', () => {
    for (const text of ['a: 1\n', 'epicsConfiguration:\n  iocs: {}\n', 'epicsConfiguration:\n  iocs: # none yet\n', 'epicsConfiguration:\n  services:\n    g: {}\n']) {
      const more = addEntry(text, 'iocs', 'x', { name: 'x', devices: [{ name: 'D' }] });
      expect(parseValues(more).epicsConfiguration.iocs).toEqual({ x: { name: 'x', devices: [{ name: 'D' }] } });
      expect(parseValues(removeEntry(more, 'iocs', 'x')).epicsConfiguration.iocs).toEqual({});
    }
  });
  it('works on IOCs written as a list, and with a repeated key', () => {
    const list = 'epicsConfiguration:\n  iocs:\n    - name: a\n      port: 1\n      port: 2\n    - name: b\n';
    expect(checkValues(list).warnings).toEqual(['Line 5: “port” is there twice; the last one counts']);
    expect(setEntry(list, 'iocs', 'a', { name: 'a', port: 9 })).toBe(list.replace('port: 2', 'port: 9'));
    expect(parseValues(addEntry(list, 'iocs', 'c', { name: 'c' }, 'a')).epicsConfiguration.iocs.map((i) => i.name)).toEqual(['a', 'c', 'b']);
    expect(removeEntry(list, 'iocs', 'b')).toBe('epicsConfiguration:\n  iocs:\n    - name: a\n      port: 1\n      port: 2\n');
  });
  it('refuses an edit that would change another entry too', () => {
    const shared = 'epicsConfiguration:\n  iocs:\n    a:\n      p: &p\n        x: 1\n    b:\n      p: *p\n';
    expect(() => setEntry(shared, 'iocs', 'a', { p: { x: 2 } })).toThrow(/without touching something else/);
    expect(() => removeEntry(shared, 'iocs', 'a')).toThrow(/without touching something else/);
    expect(parseValues(setEntry(shared, 'iocs', 'b', { p: { x: 2 } })).epicsConfiguration.iocs).toEqual({ a: { p: { x: 1 } }, b: { p: { x: 2 } } });
  });
});

describe('entries of several files', () => {
  const files = ['values', 'values-tl', 'values-acc'].map((n) => openFile({ path: `deploy/${n}.yaml`, name: `${n}.yaml`, text: REPO[`deploy/${n}.yaml`] }));
  it('has a row for every definition and says where else it is', () => {
    const rows = entriesOf(files, 'iocs');
    expect(rows.map((r) => r.key)).toEqual(['a', 'n', 'n', 't', 'n', 'c']);
    expect(rows[1]).toMatchObject({ file: 'deploy/values.yaml', data: { name: 'n', port: 1 }, files: ['deploy/values.yaml', 'deploy/values-tl.yaml', 'deploy/values-acc.yaml'] });
    expect(iocToWrite(rows[1], { ...rows[1].data, port: 5 })).toEqual({ iocprefix: 'N', port: 5 });
  });
  it('asks for the main keys once, over all files', () => {
    expect(reviewFiles(files).errors).toEqual([]);
    expect(reviewFiles(files.slice(1)).errors.map((e) => e.text)).toEqual(['“beamline” is missing', '“namespace” is missing']);
    const bad = openFile({ path: 'x.yaml', name: 'x.yaml', text: 'epicsConfiguration:\n  iocs:\n    a: {name: b}\n    c: 1\n' });
    expect(reviewFiles([...files, bad]).errors.map((e) => e.text)).toEqual(['IOC “c” must be a mapping']);
    expect(reviewFiles([...files, bad]).warnings.map((e) => e.text)).toEqual(['IOC “a” is named “b” inside']);
    const [odd] = entriesOf([bad], 'iocs');
    expect([keyAfter(odd, 'b'), keyAfter(odd, 'z')]).toEqual(['a', 'z']);
    expect(reviewFiles([openFile({ path: 'x', name: 'x', text: 'a: [' })]).errors).toHaveLength(1);
  });
});

describe('the IOC form', () => {
  const tpl = IOC_TEMPLATES.motor;
  const motor = { name: 'm', template: 'motor', devtype: 'pollux', iocprefix: 'P', autosync: true, iocparam: [{ name: 'server', value: '10.0.0.1' }, { name: 'port', value: 4001 }, { name: 'baud', value: 9600 }], devices: [{ name: 'A', axid: 1, zones: ['Z'], extra: '' }] };
  it('gives the IOC back when nothing was changed', () => {
    const { form, devices } = iocToForm(motor, tpl);
    expect(form).toMatchObject({ _server: '10.0.0.1', _port: '4001' });
    expect(applyForm(motor, tpl, form, devices)).toEqual(motor);
  });
  it('changes one parameter and keeps the others', () => {
    const { form, devices } = iocToForm(motor, tpl);
    expect(applyForm(motor, tpl, { ...form, _port: '4002' }, devices).iocparam).toEqual([motor.iocparam[0], { name: 'port', value: 4002 }, motor.iocparam[2]]);
    expect(applyForm(motor, tpl, form, [...devices, { name: 'B', dllm: '', zones: 'X, Y' }]).devices).toEqual([motor.devices[0], { name: 'B', zones: ['X', 'Y'] }]);
  });
  it('uses the server written on the IOC itself', () => {
    const flat = { name: 'm', template: 'motor', server: '10.0.0.1' };
    const { form, devices } = iocToForm(flat, tpl);
    expect(applyForm(flat, tpl, { ...form, _server: '10.0.0.2' }, devices)).toEqual({ ...flat, server: '10.0.0.2' });
  });
  it('names the parameters of a new IOC as the chart reads them', () => {
    expect(newIoc(tpl, { name: ' new ', iocprefix: 'P', zones: 'A, B', asset: '', _server: 'h', _port: '1', _devtype: 'pollux' }, [{ name: 'D', axid: 0 }, {}]))
      .toMatchObject({ name: 'new', template: 'motor', zones: ['A', 'B'], iocparam: [{ name: 'server', value: 'h' }, { name: 'port', value: '1' }], devices: [{ name: 'D', axid: 0 }] });
  });
});

describe('committing', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('puts all files in one GitLab commit that refuses to overwrite a newer version', async () => {
    const fetchMock = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', fetchMock);
    await commitFiles({ platform: 'gitlab', host: 'h', projectPath: 'a/b' }, [{ path: 'x', content: '1', ref: 'c1' }, { path: 'y', content: '2' }], 'main', 'msg', 'tok');
    const posts = fetchMock.mock.calls.filter(([, o]) => o.method === 'POST');
    expect(posts).toHaveLength(1);
    expect(JSON.parse(posts[0][1].body).actions).toEqual([{ action: 'update', file_path: 'x', content: '1', last_commit_id: 'c1' }, { action: 'update', file_path: 'y', content: '2' }]);
  });
});

it('shows changes with the lines around them', () => {
  const a = Array.from({ length: 30 }, (_, i) => `l${i + 1}`);
  const b = [...a]; b[4] = 'new'; b.splice(20, 1);
  const d = lineDiff(a.join('\n'), b.join('\n'), 1);
  expect([d.added, d.removed]).toEqual([1, 2]);
  expect(d.hunks.map((h) => [h.line, h.rows.map((r) => r.kind + r.text)])).toEqual([[4, [' l4', '-l5', '+new', ' l6']], [20, [' l20', '-l21', ' l22']]]);
});
