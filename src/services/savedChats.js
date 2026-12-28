/** Conversations with the assistants, saved in the person's account as items of the kind "chats". */
import { accountApi } from './accountApi.js';

const same = (e) => `${e.ts ?? ''}|${e.role}|${e.text}`;

/** Two copies of one transcript as one, each line once, in order of time. */
export function mergeTranscripts(a, b, max = 300) {
  const seen = new Set(a.map(same));
  return [...a, ...b.filter((e) => !seen.has(same(e)))]
    .map((e, i) => [e, i]).sort(([x, i], [y, j]) => ((x.ts ?? 0) - (y.ts ?? 0)) || i - j).map(([e]) => e).slice(-max);
}

/**
 * Save one conversation. `merge(theirs, ours)` joins it with what another browser saved in the meantime.
 * Resolves with { rev, data } as saved.
 */
export async function saveChat(id, data, rev, merge = (_theirs, ours) => ours, api = accountApi) {
  for (let attempt = 0; ; attempt++) {
    try {
      return { rev: (await api.write('chats', id, data, rev)).rev, data };
    } catch (e) {
      if (e.status !== 409 || attempt === 3) throw e;
      const theirs = e.body?.current;
      rev = theirs?.rev ?? null;
      if (theirs) data = merge(theirs.data, data);
    }
  }
}

/** null when there is none. */
export const readChat = (id, api = accountApi) => api.read('chats', id).catch((e) => { if (e.status === 404) return null; throw e; });
