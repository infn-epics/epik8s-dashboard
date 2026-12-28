import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import { readBeamModels, checkBeamModel, isBeamModel } from '../src/beamModel/read.js';
import { linksOfModel, pathsOfLinks, sameLinks } from '../src/beamModel/topology.js';
import { exportBeamModel, importBeamModel } from '../src/beamModel/convert.js';
import { flowToLayout, layoutToFlow } from '../src/beamModel/layoutFile.js';

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const validate = new Ajv2020({ strict: false, allErrors: true }).compile(read('./fixtures/beam_model/beam-model.schema.json'));
const expectValid = (model) => {
  validate(model);
  expect(validate.errors || []).toEqual([]);
  expect(checkBeamModel(model).errors).toEqual([]);
};
const LAYOUTS = ['SPARC', 'BTF-Padme', 'EUAPS-layout'];
const MODELS = ['linac', 'transfer', 'laser', 'aperture', 'collider_ir'];
// The DAFNE ring stays in the Argus repository; use it when it is checked out next to this one.
const RING = new URL('../../argus-knowledge-hub/backend/tests/fixtures/beam_model/ring.beam.json', import.meta.url);
const model = (name) => readBeamModels(name === 'ring' ? JSON.parse(readFileSync(RING, 'utf8')) : read(`./fixtures/beam_model/${name}.beam.json`))[0];
const ALL_MODELS = existsSync(RING) ? [...MODELS, 'ring'] : MODELS;

describe('layout file', () => {
  it.each(LAYOUTS)('%s survives the canvas unchanged', (name) => {
    const layout = read(`./fixtures/layouts/${name}.json`);
    const out = flowToLayout({ beamline: layout.beamline, name: layout.layout, ...layoutToFlow(layout) });
    const byId = new Map(out.elements.map(e => [e.id, e]));
    for (const el of layout.elements) expect(byId.get(el.id)).toMatchObject({ ...el, x: Math.round(el.x), y: Math.round(el.y) });
    expect(out.elements).toHaveLength(layout.elements.length);
    expect(out.connections).toEqual(layout.connections);
  });

  it('writes the position a node was moved to, not the imported one', () => {
    const { nodes, edges } = layoutToFlow({ elements: [{ id: 'q1', type: 'device', label: 'Q1', x: 10, y: 20 }] });
    nodes[0].position = { x: 300, y: 400 };
    // Layouts saved by older versions still have the stale copy in `data`.
    nodes[0].data.x = 10;
    expect(flowToLayout({ nodes, edges }).elements[0]).toMatchObject({ x: 300, y: 400 });
  });

  it('puts parents before children and frees orphans', () => {
    const { nodes } = layoutToFlow({ elements: [
      { id: 'a', type: 'device', parentId: 'g', x: 1, y: 1 }, { id: 'b', type: 'device', parentId: 'gone', x: 1, y: 1 },
      { id: 'g', type: 'group', x: 0, y: 0 }] });
    expect(nodes.findIndex(n => n.id === 'g')).toBeLessThan(nodes.findIndex(n => n.id === 'a'));
    expect(nodes.find(n => n.id === 'b').parentId).toBeUndefined();
  });
});

describe('topology', () => {
  const roundTrip = (links) => {
    const { paths, connections } = pathsOfLinks(links);
    return linksOfModel({
      paths: paths.map((p, i) => ({ id: `p${i}`, ...p })),
      connections: connections.map(c => ({ kind: c.kind, from: { path: `p${c.from[0]}`, component: c.from[1] || undefined }, to: { path: `p${c.to[0]}`, component: c.to[1] || undefined } })),
    });
  };
  it.each([
    ['chain', [['a', 'b'], ['b', 'c']]],
    ['ring', [['a', 'b'], ['b', 'c'], ['c', 'a']]],
    ['ring with an exit', [['a', 'b'], ['b', 'c'], ['c', 'a'], ['b', 'x'], ['x', 'y']]],
    ['injection into a ring', [['i', 'j'], ['j', 'b'], ['a', 'b'], ['b', 'a']]],
    ['branch that merges back', [['a', 'b'], ['b', 'c'], ['c', 'd'], ['b', 'e'], ['e', 'd']]],
    ['branch into the middle', [['a', 'b'], ['b', 'c'], ['x', 'y'], ['y', 'z'], ['b', 'y']]],
    ['back to the middle', [['a', 'b'], ['b', 'c'], ['c', 'b']]],
  ])('%s keeps every link', (_, links) => {
    expect(sameLinks(roundTrip(links), links)).toBe(true);
  });
  it('a cycle becomes a closed path', () => {
    expect(pathsOfLinks([['a', 'b'], ['b', 'c'], ['c', 'a']])).toEqual({ paths: [{ placements: ['a', 'b', 'c'], topology: 'closed' }], connections: [] });
  });
});

describe('export', () => {
  it.each(LAYOUTS)('%s gives a valid model and comes back as the same drawing', (name) => {
    const source = read(`./fixtures/layouts/${name}.json`);
    const { model: doc, layout } = exportBeamModel(source);
    expectValid(doc);
    expect(doc.paths.length).toBeGreaterThan(0);
    const back = importBeamModel(doc, layout);
    expect(back.summary.added).toEqual([]);
    expect(back.summary.removed).toEqual([]);
    const strip = ({ component: _c, ...e }) => e;
    const byId = (list) => Object.fromEntries(list.map(e => [e.id, strip(e)]));
    expect(byId(back.layout.elements)).toEqual(byId(source.elements));
    const pair = (c) => `${c.from}>${c.to}`;
    expect(back.layout.connections.map(pair).sort()).toEqual(source.connections.map(pair).sort());
  });

  it('exporting twice gives the same ids', () => {
    const first = exportBeamModel(read('./fixtures/layouts/SPARC.json'));
    const second = exportBeamModel(first.layout, first.model);
    expect(second.model).toEqual(first.model);
  });

  it('keeps power supplies and I/O in the layout file and says so', () => {
    const { model: doc, report } = exportBeamModel({ beamline: 'T', layout: 'L', connections: [], elements: [
      { id: '1', type: 'device', glyphType: 'ps', label: 'PS1', x: 0, y: 0 }, { id: '2', type: 'device', glyphType: 'quadrupole', label: 'Q1', x: 0, y: 0 }] });
    expect(doc.components.map(c => c.id)).toEqual(['Q1']);
    expect(report.join(' ')).toContain('PS1');
  });
});

describe('import', () => {
  it.each(ALL_MODELS)('%s: draws and exports without losing anything', (name) => {
    const doc = model(name);
    const { layout } = importBeamModel(doc);
    expect(layout.elements.length).toBeGreaterThan(0);
    const { nodes, edges } = layoutToFlow(layout);
    const again = exportBeamModel({ ...flowToLayout({ beamline: 'x', name: 'y', nodes, edges }), drawnComponents: layout.drawnComponents }, doc);
    expectValid(again.model);
    const sorted = (m) => ({ ...m, components: [...m.components].sort((a, b) => a.id.localeCompare(b.id)) });
    expect(sorted(again.model)).toEqual(sorted(doc));
  });

  it('uses survey, then s, then path order', () => {
    expect(importBeamModel(model('laser')).mode).toBe('survey');
    expect(importBeamModel(model('linac')).mode).toBe('s');
    const bare = model('linac');
    delete bare.datasets;
    expect(importBeamModel(bare).mode).toBe('order');
  });

  it.each(['linac', 'transfer'])('%s: no two elements overlap', (name) => {
    const { layout } = importBeamModel(model(name));
    const spots = layout.elements.map(e => `${e.x},${e.y}`);
    expect(new Set(spots).size).toBe(spots.length);
  });

  it('a deleted element leaves the model, with its values', () => {
    const doc = model('linac');
    const { layout } = importBeamModel(doc);
    const gone = layout.elements.find(e => e.component === 'QUAL01');
    layout.elements = layout.elements.filter(e => e !== gone);
    layout.connections = [...layout.connections.filter(c => c.from !== gone.id && c.to !== gone.id), { from: 'c-ACC01', to: 'c-BPML01' }];
    const { model: out, report } = exportBeamModel(layout, doc);
    expectValid(out);
    expect(JSON.stringify(out)).not.toContain('QUAL01');
    expect(out.paths[0].id).toBe('linac-line');
    expect(out.datasets[0].values.ACC02.physics.voltage).toBe(60);
    expect(report.join(' ')).toContain('QUAL01');
  });

  it('merges a newer model into the open drawing', () => {
    const doc = model('linac');
    const { layout } = importBeamModel(doc);
    layout.elements.find(e => e.component === 'GUN01').x = -999;
    doc.components.push({ id: 'NEW1', type: 'quadrupole' });
    doc.paths[0].placements.push('NEW1');
    const next = importBeamModel(doc, layout);
    expect(next.summary.added).toEqual(['NEW1']);
    expect(next.layout.elements.find(e => e.component === 'GUN01').x).toBe(-999);
  });

  it('reads v1 documents and refuses other files', () => {
    const [v2] = readBeamModels(read('./fixtures/beam_model/linac.v1.json'));
    expectValid(v2);
    expect(importBeamModel(v2).summary.components).toBeGreaterThan(5);
    expect(isBeamModel({ elements: [] })).toBe(false);
    expect(() => readBeamModels({ schema_version: 'argus.beam-model/9' })).toThrow(/version/);
  });

  it('refuses an inconsistent model with the reason', () => {
    const doc = model('linac');
    doc.paths[0].placements.push('NOPE');
    expect(() => importBeamModel(doc)).toThrow(/NOPE/);
  });
});
