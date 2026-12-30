import { describe, it, expect } from 'vitest';
import { chooseLauncher, findDisplay, isMine, lasting, launcherKey, readMine, writeMine } from '../src/opi/launcher.js';
import { readSettings, writeSetting } from '../src/services/browserSettings.js';

const memory = () => {
  const m = new Map();
  return { get length() { return m.size; }, key: (i) => [...m.keys()][i] ?? null, getItem: (k) => m.get(k) ?? null, removeItem: (k) => { m.delete(k); }, setItem: (k, v) => { m.set(k, String(v)); } };
};
const tree = { root: 'opi', files: ['opi/Launcher.bob', 'opi/mag/Launcher.bob', 'opi/sparc-tools/SPARCbar.bob', 'opi/x/zone.bob'] };
const pick = (o, t = tree) => { const h = chooseLauncher(t, o); return h && [h.file, h.from, h.lost]; };

describe('launcher', () => {
  it('goes by the file name when nothing is set', () => {
    expect(pick()).toEqual(['opi/Launcher.bob', 'name', null]);
    expect(pick({}, { root: 'opi', files: ['opi/a.bob', 'opi/b/My_Launcher.bob'] })).toEqual(['opi/b/My_Launcher.bob', 'name', null]);
    expect(pick({}, { root: 'opi', files: ['opi/a.bob'] })).toBeNull();
    expect(chooseLauncher(null, {})).toBeNull();
  });
  it('takes the one of the beamline, however its path is written', () => {
    for (const p of ['sparc-tools/SPARCbar.bob', 'opi/sparc-tools/SPARCbar.bob', '/opi/sparc-tools/SPARCbar.bob', './sparc-tools/SPARCbar.bob ']) expect(pick({ beamline: p })).toEqual(['opi/sparc-tools/SPARCbar.bob', 'beamline', null]);
    for (const p of ['', undefined, 7, {}, '../x']) expect(findDisplay(tree, p)).toBeNull();
  });
  it('prefers the choice of the person, with its values', () => {
    expect(chooseLauncher(tree, { mine: { file: 'opi/x/zone.bob', macros: { ZONE: 'GUN' } }, beamline: 'sparc-tools/SPARCbar.bob' })).toEqual({ file: 'opi/x/zone.bob', macros: { ZONE: 'GUN' }, from: 'mine', lost: null });
  });
  it('says which wanted display is gone and takes the next', () => {
    expect(pick({ mine: { file: 'opi/old.bob' }, beamline: 'sparc-tools/SPARCbar.bob' })).toEqual(['opi/sparc-tools/SPARCbar.bob', 'beamline', 'opi/old.bob']);
    expect(pick({ beamline: 'gone.bob' })).toEqual(['opi/Launcher.bob', 'name', 'gone.bob']);
  });
  it('keeps a choice per beamline and survives damaged storage', () => {
    const s = memory(); const k = launcherKey({ beamline: 'sparc' });
    expect(readMine(s, k)).toBeNull();
    writeMine(s, k, { file: 'opi/x/zone.bob', macros: { ZONE: 'GUN' } });
    expect(readMine(s, k)).toEqual({ file: 'opi/x/zone.bob', macros: { ZONE: 'GUN' } });
    expect(readMine(s, launcherKey({ beamline: 'btf' }))).toBeNull();
    writeMine(s, k, null); expect(readMine(s, k)).toBeNull();
    for (const bad of ['{', 'null', '[]', '{"file":3}']) { s.setItem(k, bad); expect(readMine(s, k)).toBeNull(); }
  });
  it('tells the same display with other values apart', () => {
    const mine = { file: 'opi/x/zone.bob', macros: { ZONE: 'GUN' } };
    expect(isMine(mine, { file: 'opi/x/zone.bob', macros: { ZONE: 'GUN', DID: 'DP1' } })).toBe(true);
    expect(isMine(mine, { file: 'opi/x/zone.bob', macros: { ZONE: 'AC1' } })).toBe(false);
    expect(isMine(null, { file: 'a', macros: {} })).toBe(false);
    expect(lasting({ A: '1', DID: 'x', DNAME: 'y' })).toEqual({ A: '1' });
  });
  it('follows the person to the account', () => {
    const [a, b] = [memory(), memory()]; const k = launcherKey({ beamline: 'sparc' });
    writeMine(a, k, { file: 'opi/x/zone.bob' });
    for (const [path, v] of Object.entries(readSettings(a))) writeSetting(b, path, v);
    expect(readMine(b, k)).toEqual({ file: 'opi/x/zone.bob', macros: {} });
  });
});
