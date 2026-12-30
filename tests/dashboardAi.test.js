import { readFileSync } from 'node:fs';
import { load } from 'js-yaml';
import { describe, expect, it, vi } from 'vitest';
import { EXAMPLE, SYSTEM, mountDashboardAi } from '../k8s-backend/dashboard-ai.js';
import { requiredCapability } from '../k8s-backend/auth.js';
import { buildWidgets, dashboardCatalog, dashboardFormat, specOf } from '../src/dashboards/ai/build.js';
import { ITEMS, readDashboardSpec } from '../src/dashboards/ai/spec.js';
import { draftDisplay } from '../src/opi/ai/draft.js';
import { readOnlyClient } from '../src/services/readOnlyClient.js';
import { getWidgetType } from '../src/widgets/registry.js';

const dev = (name, family, prefix, more = {}) => ({ id: name, name, family, type: more.type || family, pvPrefix: `${prefix}:${name}`, zone: 'LINAC', iocName: 'ioc', ...more });
const devices = [dev('QUAD01', 'mag', 'LAB:MAG'), dev('QUAD02', 'mag', 'LAB:MAG'), dev('FLAG1', 'cam', 'LAB:CAM', { streamUrl: '//x/F.mjpg' }), dev('DOOR', 'io', 'LAB:IO', { type: 'di' })];
const setup = () => dashboardCatalog({ files: null, config: {}, devices });
const overlaps = (ws) => ws.some((a, i) => ws.some((b, j) => i < j && a.layout.x < b.layout.x + b.layout.w && b.layout.x < a.layout.x + a.layout.w && a.layout.y < b.layout.y + b.layout.h && b.layout.y < a.layout.y + a.layout.h));

describe('a dashboard described by a model', () => {
  it('reads the example given to the model, and the prompt names every item', () => {
    expect(readDashboardSpec(EXAMPLE).problems).toEqual([]);
    for (const t of Object.keys(ITEMS)) expect(SYSTEM).toContain(`"type": "${t}"`);
  });
  it('becomes known widgets with their settings, in rows without overlaps', async () => {
    const catalog = await setup();
    const { spec, problems } = readDashboardSpec({ title: 'T', sections: [{ title: 'A', items: [
      { type: 'device', device: 'QUAD01' }, { type: 'device', device: 'FLAG1', view: 'detail', width: 40 }, { type: 'device', device: 'DOOR' },
      { type: 'value', pv: 'LAB:MAG:QUAD01:CURRENT_RB', precision: 3 }, { type: 'light', pv: 'A:B', on: 'alarm' }, { type: 'gauge', pv: 'A:B', min: 0, max: 5 },
      { type: 'input', pv: 'A:B' }, { type: 'slider', pv: 'A:B', min: 0, max: 5 }, { type: 'switch', pv: 'A:B' }, { type: 'choice', pv: 'A:B', options: ['AUTO', 'MAN'] },
      { type: 'button', label: 'Reset', pv: 'A:B', value: 1 }, { type: 'trend', pvs: ['A:B', { pv: 'A:C' }], minutes: 300 }, { type: 'text', text: 'hi' }] }] });
    expect(problems).toEqual([]);
    const ws = buildWidgets(spec, catalog);
    expect(ws.map((w) => w.type)).toEqual(['label', 'power-supply', 'camera', 'led', 'text-update', 'led', 'gauge', 'text-entry', 'slider', 'boolean-button', 'combo-box', 'action-button', 'data-browser', 'label']);
    for (const w of ws) { expect(getWidgetType(w.type)).toBeTruthy(); expect(w.layout.x + w.layout.w).toBeLessThanOrEqual(12); }
    expect(overlaps(ws)).toBe(false);
    expect(ws[1].config).toMatchObject({ pvPrefix: 'LAB:MAG:QUAD01', title: 'QUAD01', maxCurrent: 100 });
    expect(ws[2].config).toMatchObject({ viewMode: 'detail', streamUrl: '//x/F.mjpg' });
    expect(ws[3].config.pv_name).toBe('LAB:IO:DOOR:STATE_RB');
    expect(ws.find((w) => w.type === 'action-button').config).toMatchObject({ confirm: true, confirm_message: 'Reset?', value: '1' });
    expect(ws.find((w) => w.type === 'data-browser').config).toMatchObject({ pvs: 'A:B\nA:C', timeRange: '6h' });
    expect(ws.find((w) => w.type === 'combo-box').config.items).toBe('AUTO\nMAN');
  });
  it('comes back as the same description, sizes included', async () => {
    const catalog = await setup();
    const { spec } = readDashboardSpec(EXAMPLE);
    const once = specOf({ name: 'T', widgets: buildWidgets(spec, catalog) }, catalog);
    expect(once.lost).toEqual([]);
    expect(once.spec.sections.map((s) => [s.title, s.items.map((i) => i.type)])).toEqual(EXAMPLE.sections.map((s) => [s.title, s.items.map((i) => i.type)]));
    const again = buildWidgets(once.spec, catalog);
    expect(again.map((w) => [w.type, w.layout])).toEqual(buildWidgets(spec, catalog).map((w) => [w.type, w.layout]));
    expect(specOf({ name: 'T', widgets: [{ type: 'llrf', config: { title: 'KLY', pvPrefix: 'NOT:HERE' }, layout: { x: 0, y: 0, w: 3, h: 3 } }] }, catalog)).toEqual({ spec: null, lost: ['KLY'] });
  });
});

describe('making one', () => {
  it('sends back unknown devices and PVs, and leaves out what stays wrong', async () => {
    const catalog = await setup();
    const asked = [];
    const ask = async (body) => { asked.push(body); return { reply: 'ok', spec: { title: 'T', sections: [{ title: 'Q', items: [{ type: 'device', device: 'QUAD01' }, { type: 'device', device: 'QUAD99' }] }] } }; };
    const made = await draftDisplay({ request: 'the quadrupoles', catalog, files: null, lookup: async () => false, ask, format: dashboardFormat });
    expect(asked).toHaveLength(3);
    expect(asked[0].context).toContain('QUAD02 | LAB:MAG:QUAD02');
    expect(asked[0].context).not.toMatch(/has panel|FLAG1/);
    expect(asked[1].problems[0]).toMatch(/QUAD99 does not exist/);
    expect(made.widgets.map((w) => w.config.title)).toEqual(['Section', 'QUAD01']);
    expect(made.errors).toHaveLength(1);
  });
  it('leaves out signals that do not exist, and shows pressures so that they can be read', async () => {
    const catalog = await setup();
    const spec = readDashboardSpec({ title: 'T', sections: [{ title: 'Q', items: [{ type: 'button', label: 'Reset', pv: 'A:RESET', value: 1 }, { type: 'trend', pvs: ['A:PRES_RB', 'A:GONE'] }, { type: 'value', pv: 'A:PRES_RB' }, { type: 'value', pv: 'A:TEMP_RB' }] }, { title: 'Empty', items: [{ type: 'trend', pvs: ['A:GONE'] }] }] }).spec;
    const made = await dashboardFormat.assemble(spec, { catalog, known: new Map([['A:PRES_RB', false], ['A:TEMP_RB', false]]), lookup: async () => false });
    expect(made.widgets.map((w) => [w.type, w.config.pvs, w.config.format])).toEqual([['label', undefined, undefined], ['data-browser', 'A:PRES_RB', undefined], ['text-update', undefined, 'exponential'], ['text-update', undefined, 'decimal']]);
    expect(made.errors).toHaveLength(2);
  });
  it('knows every device of the real beamlines', async () => {
    const { loadConfig } = await import('../src/services/configLoader.js');
    for (const name of ['sparc', 'btf', 'euaps']) {
      const text = readFileSync(new URL(`./${name}-values.yaml`, import.meta.url), 'utf8');
      vi.stubGlobal('fetch', async () => new Response(text));
      const loaded = await loadConfig('/values.yaml');
      vi.unstubAllGlobals();
      const catalog = await dashboardCatalog({ files: null, config: load(text), devices: loaded.devices });
      const found = loaded.devices.filter((d) => d.pvPrefix && catalog.find(d.pvPrefix));
      expect(found.length).toBeGreaterThan(20);
      expect([name, found.length]).toEqual([name, loaded.devices.filter((d) => d.pvPrefix).length]);
      const spec = { title: 'all', sections: [{ title: '', items: found.map((d) => ({ type: 'device', device: d.pvPrefix })) }] };
      expect(overlaps(buildWidgets(spec, catalog))).toBe(false);
    }
  });
});

it('the preview reads and never writes', () => {
  class Client { constructor() { this.put = vi.fn(); this.n = 0; } subscribe() { this.n += 1; return this.n; } }
  const real = new Client(); const told = vi.fn();
  const ro = readOnlyClient(real, told);
  ro.put('A', 1);
  expect(ro.subscribe()).toBe(1); expect(real.n).toBe(1);
  expect(real.put).not.toHaveBeenCalled(); expect(told).toHaveBeenCalledWith('A', 1);
  expect(readOnlyClient(null)).toBeNull();
});

describe('the backend route', () => {
  it('is for whoever may read PVs', () => {
    expect(requiredCapability('GET', '/api/v1/dashboards/ai')).toBe('pv.read');
    expect(requiredCapability('POST', '/api/v1/dashboards/ai')).toBe('pv.read');
    expect(requiredCapability('DELETE', '/api/v1/dashboards/ai')).toBeNull();
  });
  it('sends its own instructions and refuses a request without text', () => {
    const routes = {}; const desk = { off: null, status: async () => ({}), answer: vi.fn() };
    mountDashboardAi({ get() {}, post: (p, h) => { routes[p] = h; } }, { desk });
    routes['/api/v1/dashboards/ai']({ body: { request: 'a', context: 'b' } }, {});
    expect(desk.answer.mock.calls[0][2].messages[0].content).toBe(SYSTEM);
    const res = { status: vi.fn(() => res), json: vi.fn() };
    routes['/api/v1/dashboards/ai']({ body: { request: ' ', context: 'b' } }, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });
});
