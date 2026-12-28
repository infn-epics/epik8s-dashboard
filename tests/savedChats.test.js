import { describe, it, expect } from 'vitest';
import { mergeTranscripts, readChat, saveChat } from '../src/services/savedChats.js';

const line = (ts, text, role = 'user') => ({ ts, text, role });
const refuse = (status, body) => Object.assign(new Error(String(status)), { status, body });

describe('saved conversations', () => {
  it('joins two copies in order of time, each line once', () => {
    expect(mergeTranscripts([line(1, 'a'), line(3, 'c')], [line(2, 'b'), line(3, 'c'), line(3, 'c', 'assistant')]).map((e) => e.text)).toEqual(['a', 'b', 'c', 'c']);
    expect(mergeTranscripts([line(1, 'a')], [line(2, 'b')], 1)).toEqual([line(2, 'b')]);
  });
  it('joins what another browser saved in between', async () => {
    const calls = [];
    const api = { write: async (...a) => { calls.push(a); if (calls.length === 1) throw refuse(409, { current: { rev: 'r2', data: { entries: ['theirs'] } } }); return { rev: 'r3' }; } };
    const done = await saveChat('argus', { entries: ['ours'] }, 'r1', (t, o) => ({ entries: [...t.entries, ...o.entries] }), api);
    expect(done).toEqual({ rev: 'r3', data: { entries: ['theirs', 'ours'] } });
    expect(calls[1][3]).toBe('r2');
  });
  it('passes other failures on, and tells "none" from "failed"', async () => {
    await expect(saveChat('x', {}, null, undefined, { write: async () => { throw refuse(413); } })).rejects.toThrow('413');
    expect(await readChat('x', { read: async () => { throw refuse(404); } })).toBeNull();
    await expect(readChat('x', { read: async () => { throw refuse(500); } })).rejects.toThrow('500');
  });
});
