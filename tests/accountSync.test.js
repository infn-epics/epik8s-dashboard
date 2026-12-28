import { describe, it, expect, beforeEach, vi } from 'vitest';

/** A browser's storage. */
function memory() {
  const m = new Map();
  let room = Infinity;
  return {
    get length() { return m.size; }, key: (i) => [...m.keys()][i] ?? null, getItem: (k) => m.get(k) ?? null, removeItem: (k) => { m.delete(k); },
    setItem(k, v) { if (String(v).length > room) throw new Error('QuotaExceededError'); m.set(k, String(v)); },
    limit: (n) => { room = n; },
  };
}
/** The backend: one store per person, as in k8s-backend/user-data.js. */
function backend() {
  const people = {};
  let n = 0;
  const fail = (status, body) => Object.assign(new Error(`${status}`), { status, body });
  return {
    people, down: false,
    as(sub) {
      const mine = (people[sub] ||= new Map());
      const guard = (f) => async (...a) => { if (this.down) throw new Error('Failed to fetch'); await null; return structuredClone(f(...a)); };
      const check = (key, rev) => { const old = mine.get(key); if ((old?.rev ?? null) !== rev) throw fail(409, { current: old && structuredClone(old) }); };
      return {
        status: guard(() => ({ enabled: true, items: [...mine].map(([k, v]) => ({ kind: k.split('/')[0], id: k.split('/')[1], rev: v.rev, name: v.data.name })) })),
        read: guard((k, id) => { const v = mine.get(`${k}/${id}`); if (!v) throw fail(404); return v; }),
        write: guard((k, id, data, rev) => {
          if (mine.get(`${k}/${id}`) && JSON.stringify(mine.get(`${k}/${id}`).data) === JSON.stringify(data)) return mine.get(`${k}/${id}`);
          check(`${k}/${id}`, rev); const v = { rev: `r${++n}`, data: structuredClone(data) }; mine.set(`${k}/${id}`, v); return v;
        }),
        remove: guard((k, id, rev) => { check(`${k}/${id}`, rev); mine.delete(`${k}/${id}`); return {}; }),
      };
    },
  };
}

vi.stubGlobal('window', { addEventListener() {}, dispatchEvent() {} });
vi.stubGlobal('localStorage', memory());
const store = await import('../src/services/dashboardStorage.js');
const { syncAccount, dashboardsToOffer, answerOffer, forgetAccount, dropAccountCopy } = await import('../src/services/accountSync.js');

let server; let A; let B; let clock;
beforeEach(() => { server = backend(); A = memory(); B = memory(); clock = 1000; });
const on = (browser, who = 'ann') => { vi.stubGlobal('localStorage', browser); store.setDashboardAccount(who); };
const said = [];
const sync = async (browser, who = 'ann') => { on(browser, who); return syncAccount({ account: who, api: server.as(who), now: () => ++clock, say: (m) => said.push(m) }); };
const dash = (id, name, ...widgets) => ({ id, name, widgets });
const names = (browser, who) => { on(browser, who); return store.listDashboards().map((d) => d.name).sort(); };

describe('dashboards', () => {
  it('follow a person to another browser, with changes and deletions', async () => {
    on(A); store.saveDashboard(dash('d', 'Vacuum')); await sync(A);
    await sync(B); expect(names(B)).toEqual(['Vacuum']);
    store.saveDashboard(dash('d', 'Vacuum 2')); await sync(B); await sync(A);
    expect(names(A)).toEqual(['Vacuum 2']);
    store.deleteDashboard('d'); await sync(A);
    expect(server.people.ann.has('dashboards/d')).toBe(false);
    await sync(B); expect(names(B)).toEqual([]);
  });
  it('are kept twice when changed in two places', async () => {
    on(A); store.saveDashboard(dash('d', 'X')); await sync(A); await sync(B);
    on(A); store.saveDashboard(dash('d', 'X', { id: 'a' }));
    on(B); store.saveDashboard(dash('d', 'X', { id: 'b' }));
    await sync(A); await sync(B); await sync(A);
    for (const b of [A, B]) { expect(names(b)).toEqual(['X', 'X (from this browser)']); expect(store.listDashboards().map((d) => d.widgets[0].id).sort()).toEqual(['a', 'b']); }
    expect(said.at(-1)).toMatch(/also changed elsewhere/);
  });
  it('are not changed by only opening them', async () => {
    on(A); store.saveDashboard(dash('d', 'X')); await sync(A);
    const { rev } = server.people.ann.get('dashboards/d');
    store.saveDashboard({ ...store.getDashboard('d') }); await sync(A);
    expect(server.people.ann.get('dashboards/d').rev).toBe(rev);
  });
  it('come back when a browser lost them, and a change wins over a deletion elsewhere', async () => {
    on(A); store.saveDashboard(dash('d', 'X')); store.saveDashboard(dash('e', 'Y')); await sync(A); await sync(B);
    A.setItem('epik8s-dashboards@ann', '{broken'); await sync(A);
    expect(names(A)).toEqual(['X', 'Y']);
    store.deleteDashboard('d'); await sync(A);
    on(B); store.saveDashboard(dash('d', 'X edited')); await sync(B); await sync(A);
    expect(names(A)).toEqual(['X edited', 'Y']);
    on(B); store.saveDashboard(dash('e', 'Y edited')); await sync(B);
    on(A); store.deleteDashboard('e'); await sync(A); expect(names(A)).toEqual(['X edited', 'Y edited']);
  });
  it('wait for the backend, and survive a full browser', async () => {
    on(A); store.saveDashboard(dash('d', 'X')); server.down = true;
    await expect(sync(A)).rejects.toThrow(/fetch/); server.down = false;
    await sync(A); expect(server.people.ann.has('dashboards/d')).toBe(true);
    B.limit(5); expect((await sync(B)).problems.join()).toMatch(/no room/);
    B.limit(Infinity); await sync(B); expect(names(B)).toEqual(['X']);
    expect(server.people.ann.has('dashboards/d')).toBe(true);
  });
  it('keep an edit made while a round is running', async () => {
    on(A); store.saveDashboard(dash('d', 'X')); await sync(A); await sync(B);
    store.saveDashboard(dash('d', 'from B')); await sync(B);
    const running = sync(A); await null; await null; store.saveDashboard(dash('d', 'typed in A')); await running; await sync(A);
    expect(names(A)).toEqual(['from B', 'typed in A (from this browser)']);
  });
  it('made without login are offered, not taken', async () => {
    on(A, null); store.saveDashboard(dash('d', 'Local')); await sync(A);
    expect(names(A)).toEqual([]);
    expect(dashboardsToOffer('ann').map((d) => d.name)).toEqual(['Local']);
    answerOffer('ann', dashboardsToOffer('ann'), true); await sync(A);
    expect(server.people.ann.has('dashboards/d')).toBe(true);
    expect(dashboardsToOffer('ann')).toEqual([]);
    await sync(A, 'bob'); expect(server.people.bob.has('dashboards/d')).toBe(false);
    expect(names(A, null)).toEqual(['Local']);
  });
});

describe('settings', () => {
  const layouts = (b, v) => (v ? b.setItem('epik8s-beamline-layouts', JSON.stringify({ btf: v })) : JSON.parse(b.getItem('epik8s-beamline-layouts')).btf);
  it('merge the names of two browsers, and the later value stays', async () => {
    A.setItem('epik8s-theme', 'light'); layouts(A, { one: { n: 1 } }); await sync(A);
    B.setItem('epik8s-theme', 'dark'); layouts(B, { two: { n: 2 } }); await sync(B); await sync(A);
    expect(layouts(A)).toEqual({ one: { n: 1 }, two: { n: 2 } });
    expect(B.getItem('epik8s-theme')).toBe('light');
    B.setItem('epik8s-theme', 'dark'); await sync(B); await sync(A); expect(A.getItem('epik8s-theme')).toBe('dark');
    layouts(A, { two: { n: 2 } }); await sync(A); await sync(B); expect(layouts(B)).toEqual({ two: { n: 2 } });
    B.removeItem('epik8s-beamline-layouts'); await sync(B); await sync(A); expect(layouts(A)).toEqual({ two: { n: 2 } });
  });
  it('never include secrets or addresses', async () => {
    for (const k of ['epik8s-gittoken', 'epik8s-giturl', 'epik8s-voice-overrides', 'epik8s-datasources', 'epik8s-softioc-values', 'epik8s-auth-session']) A.setItem(k, 'SECRET');
    A.setItem('epik8s-theme', 'light'); await sync(A);
    expect(JSON.stringify([...server.people.ann])).not.toContain('SECRET');
    // …and an account cannot write them either.
    server.people.ann.get('settings/browser').data.entries['["epik8s-gittoken"]'] = { t: 1e15, v: 'EVIL' };
    server.people.ann.get('settings/browser').rev = 'x'; await sync(A);
    expect(A.getItem('epik8s-gittoken')).toBe('SECRET');
  });
  it('of one person do not go to the next one at the same computer', async () => {
    A.setItem('epik8s-theme', 'light'); layouts(A, { ann: { n: 1 } }); await sync(A);
    server.as('bob'); await sync(A, 'bob');
    expect(JSON.stringify([...server.people.bob])).not.toContain('ann');
    A.setItem('epik8s-theme', 'dark'); layouts(A, { ann: { n: 1 }, bob: { n: 2 } }); await sync(A, 'bob');
    expect(Object.keys(server.people.bob.get('settings/browser').data.entries).sort()).toEqual(['["epik8s-beamline-layouts","btf","bob"]', '["epik8s-theme"]']);
    await sync(A); expect(A.getItem('epik8s-theme')).toBe('light');
    expect(JSON.stringify([...server.people.ann])).not.toContain('bob');
  });
  it('changed offline are saved after somebody else used the computer', async () => {
    A.setItem('epik8s-theme', 'light'); await sync(A);
    A.setItem('epik8s-theme', 'blue'); const api = server.as('ann'); 
    on(A); await syncAccount({ account: 'ann', now: () => ++clock, api: { ...api, write: async () => { throw new Error('offline'); } } }).catch(() => {});
    A.setItem('epik8s-theme', 'dark'); await sync(A, 'bob');
    await sync(A); expect(A.getItem('epik8s-theme')).toBe('blue');
    await sync(B); expect(B.getItem('epik8s-theme')).toBe('blue');
  });
});

describe('leaving', () => {
  it('removes what is saved and keeps what is not', async () => {
    on(A); store.saveDashboard(dash('d', 'X')); await sync(A);
    store.saveDashboard(dash('d', 'X2')); expect(forgetAccount('ann')).toBe(false);
    await sync(A); expect(forgetAccount('ann')).toBe(true);
    expect(A.getItem('epik8s-dashboards@ann')).toBeNull();
    await sync(A); expect(names(A)).toEqual(['X2']);
  });
  it('an emptied account stays empty in every browser', async () => {
    A.setItem('epik8s-theme', 'light'); on(A); store.saveDashboard(dash('d', 'X')); await sync(A); await sync(B);
    server.people.ann.clear(); on(A); dropAccountCopy('ann'); await sync(A); await sync(B); await sync(A);
    expect([...server.people.ann]).toEqual([]);
    expect(names(B)).toEqual([]);
    B.setItem('epik8s-theme', 'dark'); await sync(B);
    expect(Object.values(server.people.ann.get('settings/browser').data.entries)).toEqual([expect.objectContaining({ v: 'dark' })]);
  });
});
