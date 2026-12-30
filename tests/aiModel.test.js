import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AI_MODEL_KEY, chooseModel, chosenModel, modelInUse } from '../src/services/aiModel.js';
import { readSettings, writeSetting } from '../src/services/browserSettings.js';
import { askModel } from '../src/services/opiApi.js';
import { setAccessToken } from '../src/services/oidc.js';

const token = (name) => `x.${btoa(JSON.stringify({ sub: '1', preferred_username: name }))}.x`;
const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } }; };

beforeEach(() => { vi.stubGlobal('localStorage', store()); vi.stubGlobal('window', Object.assign(new EventTarget(), { location: { hostname: 'localhost', search: '', href: 'http://localhost/' } })); });
afterEach(() => { setAccessToken(null); vi.unstubAllGlobals(); });

describe('the AI model of a person', () => {
  it('is remembered for each person of a shared browser', () => {
    setAccessToken(token('anna')); chooseModel('m1');
    setAccessToken(token('bruno')); expect(chosenModel()).toBe(''); chooseModel('m2');
    setAccessToken(token('anna')); expect(chosenModel()).toBe('m1');
    setAccessToken(null); expect(chosenModel()).toBe('');
  });
  it('gives way to the default while it is not on offer, without being forgotten', () => {
    expect(modelInUse(['a', 'b'], 'b')).toBe('b');
    expect(modelInUse(['a', 'b'], 'gone')).toBe('a');
    expect(modelInUse([], 'gone')).toBe('');
  });
  it('follows the account, one entry per person', () => {
    chooseModel('m1', 'anna'); chooseModel('m2', 'bruno');
    expect(readSettings(localStorage)).toEqual({ [JSON.stringify([AI_MODEL_KEY, 'anna'])]: 'm1', [JSON.stringify([AI_MODEL_KEY, 'bruno'])]: 'm2' });
    writeSetting(localStorage, JSON.stringify([AI_MODEL_KEY, 'anna']), 'm3');
    expect([chosenModel('anna'), chosenModel('bruno')]).toEqual(['m3', 'm2']);
  });
  it('survives a damaged entry', () => {
    for (const v of ['x', '[]', 'null', '{"anyone":3}']) { localStorage.setItem(AI_MODEL_KEY, v); expect(chosenModel()).toBe(''); }
  });
  it('goes with every question to an assistant', async () => {
    const sent = [];
    vi.stubGlobal('fetch', async (_u, i) => { sent.push(JSON.parse(i.body)); return new Response('{"type":"result"}\n'); });
    await askModel('/x', { a: 1 }); chooseModel('m1'); await askModel('/x', { a: 1 });
    expect(sent).toEqual([{ a: 1 }, { a: 1, model: 'm1' }]);
  });
});
