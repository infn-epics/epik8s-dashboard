import { describe, it, expect } from 'vitest';
import { alignSelected, distributeSelected, removeSelected } from '../src/components/views/layout/arrange.js';
import { sortImportFiles } from '../src/components/views/layout/importFiles.js';

const node = (id, x, y, extra = {}) => ({ id, type: 'device', position: { x, y }, data: { width: 100, height: 50 }, selected: true, ...extra });
const at = (nodes) => Object.fromEntries(nodes.map(n => [n.id, [n.position.x, n.position.y]]));

describe('arranging the selection', () => {
  it('aligns to the leftmost, also across modules', () => {
    const nodes = [node('g', 500, 500, { type: 'group', selected: false }), node('a', 10, 0), node('b', -450, 0, { parentId: 'g' })];
    expect(at(alignSelected(nodes, 'left'))).toEqual({ g: [500, 500], a: [10, 0], b: [-490, 0] });
  });
  it('spaces evenly and keeps the outer two', () => {
    const nodes = [node('a', 0, 0), node('b', 110, 0), node('c', 400, 0)];
    expect(at(distributeSelected(nodes, 'x'))).toEqual({ a: [0, 0], b: [200, 0], c: [400, 0] });
  });
  it('leaves everything alone when too little is selected', () => {
    const nodes = [node('a', 0, 0)];
    expect(alignSelected(nodes, 'left')).toBe(nodes);
  });
});

describe('removing', () => {
  it('takes the links along and leaves the elements of a removed module where they are', () => {
    const nodes = [node('g', 100, 100, { type: 'group' }), node('a', 5, 5, { parentId: 'g', selected: false }), node('b', 0, 0, { selected: false })];
    const edges = [{ id: '1', source: 'g', target: 'b' }, { id: '2', source: 'a', target: 'b' }];
    const left = removeSelected(nodes, edges);
    expect(at(left.nodes)).toEqual({ a: [105, 105], b: [0, 0] });
    expect(left.nodes[0].parentId).toBeUndefined();
    expect(left.edges.map(e => e.id)).toEqual(['2']);
  });
});

describe('sorting import files', () => {
  const file = (name, data) => ({ name, text: JSON.stringify(data) });
  const beam = { schema_version: 'argus.beam-model/2', model: { id: 'm' }, components: [] };
  it('tells a model from its layout, in any order', () => {
    const { models, layout } = sortImportFiles([file('a.json', { elements: [{ id: 'x' }] }), file('a.beam.json', beam)]);
    expect(models).toHaveLength(1);
    expect(layout.elements).toHaveLength(1);
  });
  it('names the file it cannot read', () => {
    expect(() => sortImportFiles([{ name: 'x.json', text: '{' }])).toThrow(/x\.json/);
    expect(() => sortImportFiles([file('y.json', { foo: 1 })])).toThrow(/y\.json/);
  });
});
