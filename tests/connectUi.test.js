import { describe, expect, it } from 'vitest';
import { connectUrl } from '../src/context/ConnectContext.jsx';
import { asksArgus, mentionAt, mentioned } from '../src/components/connect/Composer.jsx';
import { fitsHere } from '../src/components/connect/Message.jsx';
import { sections } from '../src/components/connect/ChannelList.jsx';
import { nowOf, placesOf, wish } from '../src/components/connect/Subscriptions.jsx';
import { announceable, toShow } from '../src/components/connect/Announcements.jsx';
import { askedPlace, placeParams } from '../src/services/connect/window.js';
import { canCapture, captureScreen } from '../src/services/connect/capture.js';
import { describe as about } from '../src/services/pageMenu.js';

const config = (argusConnect) => ({ epicsConfiguration: { services: { argusConnect } } });

describe('where Connect is', () => {
  it('is what the configuration says, and nothing without it', () => {
    expect(connectUrl(config({ url: 'https://connect.example/' }))).toBe('https://connect.example');
    for (const off of [undefined, null, {}, { url: '' }, { url: 'javascript:alert(1)' }, { url: 'https://x', enabled: false }, { url: 'https://x', disable: true }]) expect(connectUrl(config(off))).toBeNull();
    expect(connectUrl(null)).toBeNull();
  });
});

describe('naming people', () => {
  it('finds the name being written, with a space in it, and not an address', () => {
    expect(mentionAt('ask @An', 7)).toEqual({ from: 4, q: 'An' });
    expect(mentionAt('@Anna Bi', 8)).toEqual({ from: 0, q: 'Anna Bi' });
    expect(mentionAt('@', 1)).toEqual({ from: 0, q: '' });
    expect(mentionAt('anna@lnf', 8)).toBeNull();
    expect(mentionAt('@Anna Bianchi please', 20)).toBeNull();
  });
  it('mentions only who is still named in the text, once', () => {
    const [anna, bruno] = [{ id: 'a', name: 'Anna Bianchi' }, { id: 'b', name: 'Bruno Conti' }];
    expect(mentioned('@Anna Bianchi look, @Anna Bianchi', [anna, bruno, anna])).toEqual(['a']);
  });
  it('knows when ARGUS is asked, as the server does', () => {
    for (const yes of ['@argus how is the vacuum?', 'and you, @ARGUS?', 'ask @argus.', '(@argus)']) expect(asksArgus(yes)).toBe(true);
    for (const no of ['shift@argus.example', '@argus.example', '@argus-mcp is down', 'argus is down', '@arguscope', 'https://x.example/@argus']) expect(asksArgus(no)).toBe(false);
  });
});

describe('a picture of the screen', () => {
  const refused = (name, message) => ({ getDisplayMedia: async () => { throw Object.assign(new Error(message), { name }); } });
  it('is offered only where the browser can', () => {
    expect(canCapture(undefined)).toBe(false);
    expect(canCapture({})).toBe(false);
    expect(canCapture(refused('x', ''))).toBe(true);
  });
  it('is nothing when nothing was chosen, and an explanation when the computer forbids it', async () => {
    expect(await captureScreen({ media: refused('NotAllowedError', 'Permission denied') })).toBeNull();
    await expect(captureScreen({ media: refused('NotAllowedError', 'Permission denied by system') })).rejects.toThrow('Screen Recording');
    await expect(captureScreen({ media: refused('NotReadableError', '') })).rejects.toThrow('could not show');
  });
});

const channel = (name, over = {}) => ({ id: name, name, kind: 'public', scope: 'btf', topic: '', archived_at: null, last_message_at: null, can: { post: true }, ...over, me: { subscribed: true, favorite: false, ...over.me } });
const byId = (...l) => Object.fromEntries(l.map((c) => [c.id, c]));

describe('the list of channels', () => {
  const all = byId(
    channel('btf'), channel('facility', { scope: null }), channel('sparc', { scope: 'sparc', me: { favorite: true } }), channel('laser', { me: { subscribed: false } }),
    channel('old', { archived_at: '2026-01-01T00:00:00Z' }), channel('Bruno', { kind: 'direct', scope: null, last_message_at: '2026-12-01T00:00:00Z' }), channel('Carla', { kind: 'direct', scope: null, last_message_at: '2026-12-30T00:00:00Z' }),
  );
  const names = (q) => sections(all, q).map(([t, l]) => [t, l.map((c) => c.name)]);
  it('has every channel once, the newest conversation first', () => {
    expect(names()).toEqual([['Favorites', ['sparc']], ['BTF', ['btf']], ['Facility', ['facility']], ['Conversations', ['Carla', 'Bruno']], ['Other channels', ['laser']], ['Archived', ['old']]]);
  });
  it('is reduced by words', () => { expect(names('LAS')).toEqual([['Other channels', ['laser']]]); });
});

describe('announcements', () => {
  const now = Date.parse('2026-12-31T12:00:00Z');
  const b = (id, over = {}) => ({ id, author: { id: 'x' }, priority: 'info', ack_required: false, created_at: '2026-12-31T10:00:00Z', expires_at: null, cancelled_at: null, acknowledged_at: null, ...over });
  const ids = (list, hidden = []) => toShow(list, 'me', hidden, now).map((x) => x.id);
  it('shows the gravest first, and not what is over, withdrawn or confirmed', () => {
    expect(ids([b('info'), b('emergency', { priority: 'emergency' }), b('over', { expires_at: '2026-12-31T11:00:00Z' }), b('withdrawn', { cancelled_at: 'x' }), b('done', { ack_required: true, acknowledged_at: 'x' })])).toEqual(['emergency', 'info']);
  });
  it('cannot be hidden when it asks for a confirmation, except by its author', () => {
    const list = [b('plain'), b('asks', { ack_required: true }), b('mine', { ack_required: true, author: { id: 'me' } })];
    expect(ids(list, ['plain', 'asks', 'mine'])).toEqual(['asks']);
  });
  it('are offered where the person may publish them', () => {
    const state = (me) => ({ me, channels: byId(channel('btf'), channel('news', { kind: 'announcement' }), channel('sparc', { scope: 'sparc' }), channel('all', { kind: 'announcement', scope: null, can: { post: false } })) });
    expect(announceable(state({ is_admin: false, capabilities: { btf: ['read', 'post', 'broadcast'], sparc: ['read', 'post'] } })).map((c) => c.id)).toEqual(['news', 'btf']);
    expect(announceable(state({ is_admin: false, capabilities: { btf: ['read', 'post'] } })).map((c) => c.id)).toEqual(['news']);
    expect(announceable({ me: null, channels: {} })).toEqual([]);
  });
});

describe('what is discussed from a page', () => {
  it('is said in plain words, with an address that is not broken by punctuation', () => {
    const text = about({ page: 'Beamline', address: 'https://d.example/beamline', about: { pv: 'BTF:VAC:GUNSIP01' }, plain: true });
    expect(text).toMatch(/^- Window: Beamline, .*: https:\/\/d\.example\/beamline$/m);
    expect(text).toContain('- PV: BTF:VAC:GUNSIP01');
  });
});

describe('what one is told of', () => {
  it('begins with the beamline of this dashboard and ends with the facility', () => {
    const topics = [{ scope: null }, { scope: 'euaps' }, { scope: 'btf' }, { scope: 'btf' }, { scope: 'sparc' }];
    expect(placesOf(topics, 'sparc')).toEqual(['sparc', 'btf', 'euaps', '']);
    expect(placesOf(topics, '')).toEqual(['', 'btf', 'euaps', 'sparc']);
  });
  it('says each wish in words, and the value of a PV as it is now', () => {
    expect([wish({ when: 'change', value: null }), wish({ when: 'above', value: 1e-8 }), wish({ when: 'below', value: 0 }), wish({ when: 'alarm' })]).toEqual(['each change', 'above 1e-8', 'below 0', 'in alarm']);
    expect(nowOf({ now: { connected: true, value: '12.00', units: 'A' } })).toEqual({ text: '12.00 A', bad: false });
    expect(nowOf({ now: { connected: false } })).toEqual({ text: 'does not answer', bad: true });
    expect(nowOf({ now: null })).toEqual({ text: 'one moment…', bad: false });
    expect(nowOf({ now: { connected: true, value: '1' } }, false).bad).toBe(true); // an old value is not shown as if it were of now
    expect(nowOf({ now: { connected: true, note: 'This PV is a list' } })).toEqual({ text: 'This PV is a list', bad: true });
  });
});

describe('Connect in its own window', () => {
  it('opens where the page was', () => {
    expect(placeParams({ view: 'chat', channel: 'a', thread: null, message: 'm' })).toEqual({ c: 'a', m: 'm' });
    for (const p of [undefined, { view: 'list' }, { view: 'news', channel: 'a' }]) expect(placeParams(p)).toEqual({});
  });
  it('goes only where a page of the same dashboard says', () => {
    const place = { view: 'chat', channel: 'a' };
    expect(askedPlace({ origin: 'https://d', data: { connect: place } }, 'https://d')).toBe(place);
    expect(askedPlace({ origin: 'https://other', data: { connect: place } }, 'https://d')).toBeNull();
    for (const data of [null, 'x', {}, { connect: {} }]) expect(askedPlace({ origin: 'https://d', data }, 'https://d')).toBeNull();
  });
});

describe('what a service offers', () => {
  it('is for the beamline it names, or for any', () => {
    const entry = { kind: 'open_dashboard', target: { path: '/logbook?entry=12', beamline: 'btf' } };
    expect([fitsHere(entry, 'BTF'), fitsHere(entry, 'sparc'), fitsHere(entry, undefined)]).toEqual([true, false, false]);
    expect(fitsHere({ kind: 'live_values', target: { pv: 'A' } }, 'sparc')).toBe(true);
  });
});
