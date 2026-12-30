/**
 * The way to the AI gateway, shared by the assistants of the dashboard (displays, soft IOCs).
 *
 * Each assistant has fixed instructions of its own, so no route here is a general chat with the
 * gateway, and the gateway's key never reaches the browser.
 *
 * An answer is a stream of JSON lines, so that proxies do not cut a slow model off:
 *   {"type":"progress","chars":1234}   …   {"type":"result", …}  |  {"type":"error","error":"…"}
 *
 * Environment:
 *   AI_BASE_URL       OpenAI-compatible endpoint, e.g. https://gateway.example/v1   (enables the assistants)
 *   AI_API_KEY        its key, if it needs one
 *   AI_MODEL          model to use when the person has not chosen one
 *   AI_MODELS         comma-separated models to offer (default: every chat model the gateway serves)
 *
 * The models on offer are always among those the gateway serves at that moment: gateways replace them without notice.
 *   AI_TIMEOUT_S      longest wait for one answer (default 240)
 *   AI_WITHOUT_LOGIN  "true" to accept requests when OIDC_ISSUER is unset
 */
import { gitHostFetch } from './git-relay.js';

const MAX_RUNNING = 4;
const MODELS_KEPT_MS = 60000;
/** Models in a gateway's list that cannot hold a conversation. */
const NOT_CHAT = /embed|rerank|whisper|speech|moderation|guard|(^|[-_/])(tts|stt|asr|clip)([-_]|$)/i;

/** The JSON object in an answer that may also hold thoughts, a code fence or a sentence around it. */
export function readJson(text) {
  const t = text.replace(/<think>[\s\S]*?<\/think>/g, '').replace(/^[\s\S]*<\/think>/, '');
  const [a, b] = [t.indexOf('{'), t.lastIndexOf('}')];
  if (a < 0 || b < a) throw new Error('The model did not answer with JSON');
  try { return JSON.parse(t.slice(a, b + 1)); } catch { throw new Error('The model\'s answer was cut off or is not valid JSON'); }
}

/** Text of a streamed (SSE) or whole chat completion. */
async function readCompletion(res, onText) {
  if (!/event-stream/.test(res.headers.get('content-type') || '')) {
    const body = await res.json();
    return { text: body.choices?.[0]?.message?.content || '', finish: body.choices?.[0]?.finish_reason, usage: body.usage };
  }
  let [text, finish, usage, rest] = ['', null, null, ''];
  const decoder = new TextDecoder();
  for await (const chunk of res.body) {
    rest += decoder.decode(chunk, { stream: true });
    const lines = rest.split('\n');
    rest = lines.pop();
    for (const line of lines) {
      if (!line.startsWith('data:') || line.includes('[DONE]')) continue;
      let event;
      try { event = JSON.parse(line.slice(5)); } catch { continue; }
      if (event.error) throw new Error(event.error.message || 'The AI gateway stopped');
      text += event.choices?.[0]?.delta?.content || '';
      finish = event.choices?.[0]?.finish_reason || finish;
      usage = event.usage || usage;
      onText(text.length);
    }
  }
  return { text, finish, usage };
}

/** Ask the gateway. Options it does not know are dropped one at a time, as gateways differ. */
export async function complete({ url, key, model, messages, signal, onText = () => {}, fetchFn = gitHostFetch }) {
  const json = { response_format: { type: 'json_object' } };
  const quick = { chat_template_kwargs: { enable_thinking: false } };
  let refusal = '';
  for (const extra of [{ ...json, ...quick }, quick, {}]) {
    let res;
    try {
      res = await fetchFn(`${url.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST', signal,
        headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify({ model, messages, temperature: 0.2, stream: true, ...extra }),
      });
    } catch (e) {
      if (signal?.aborted) throw signal.reason;
      throw new Error(`The AI gateway cannot be reached: ${e.cause?.code || e.message}`);
    }
    if (res.status === 400 || res.status === 422) { refusal = (await res.text()).slice(0, 200); continue; }
    if (res.status === 401 || res.status === 403) throw new Error('The AI gateway refused the backend\'s key (AI_API_KEY)');
    if (res.status === 429) throw new Error('The AI gateway is busy. Try again in a minute');
    if (res.status === 404) throw Object.assign(new Error(`The AI gateway no longer serves ${model}. Choose another model`), { gone: true });
    if (!res.ok) throw new Error(`The AI gateway answered ${res.status}`);
    const answer = await readCompletion(res, onText);
    if (answer.finish === 'length') throw new Error('The model ran out of room before finishing. Ask for less at once');
    return answer;
  }
  throw new Error(`The AI gateway refused the request for ${model}: ${refusal}`);
}

/**
 * One desk for all assistants: a person has one request at a time, and few run at once.
 * `answer(req, res, { messages, read })` streams the outcome; `read(object)` picks what the browser gets.
 */
export function createAiDesk({ env, authEnabled, fetchFn = gitHostFetch, log = console.log, now = Date.now }) {
  const url = env.AI_BASE_URL;
  const first = (env.AI_MODEL || '').trim();
  const wanted = [...new Set([first, ...(env.AI_MODELS || '').split(',').map((s) => s.trim())].filter(Boolean))];
  const seconds = Number(env.AI_TIMEOUT_S) || 240;
  const off = !url ? 'The AI assistant is not configured (AI_BASE_URL)'
    : !authEnabled && env.AI_WITHOUT_LOGIN !== 'true' ? 'The AI assistant needs Keycloak login, which is off on this backend' : null;
  const running = new Map();
  let [served, until, asking] = [null, 0, null];

  async function ask() {
    try {
      const res = await fetchFn(`${url.replace(/\/+$/, '')}/models`, { headers: env.AI_API_KEY ? { Authorization: `Bearer ${env.AI_API_KEY}` } : {}, signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(`it answered ${res.status}`);
      const ids = ((await res.json()).data || []).map((m) => m?.id).filter((id) => typeof id === 'string' && id && !NOT_CHAT.test(id)).sort();
      if (ids.length) served = ids;
    } catch (e) { log(`[ai] models of the gateway not read: ${e.message}`); }
    until = now() + MODELS_KEPT_MS;
  }

  /** The models on offer, the default first. Without an answer of the gateway: the last known, else the configured ones. */
  async function models() {
    if (off) return [];
    if (now() >= until) await (asking ||= ask().finally(() => { asking = null; }));
    if (!served) return wanted;
    const chosen = env.AI_MODELS ? served.filter((m) => wanted.includes(m)) : [];
    return [...(chosen.length ? chosen : served)].sort((a, b) => (b === first) - (a === first));
  }

  return {
    off,
    models,
    status: async () => ({ enabled: !off, reason: off, models: await models() }),
    async answer(req, res, { name, messages, read }) {
      if (off) return res.status(503).json({ error: off });
      const offered = await models();
      // A remembered choice may be gone, or belong to another gateway: the default answers, and the answer names it.
      const model = offered.includes(req.body.model) ? req.body.model : offered[0];
      if (!model) return res.status(503).json({ error: 'The AI gateway offers no model right now' });
      const who = req.user?.preferred_username || req.user?.sub || 'anonymous';
      if (req.user && running.has(who)) return res.status(429).json({ error: 'Your previous request is still running' });
      if (running.size >= MAX_RUNNING) return res.status(429).json({ error: 'The AI assistant is busy. Try again in a minute' });

      const id = req.user ? who : Symbol('anonymous');
      const stop = new AbortController();
      const started = Date.now();
      running.set(id, stop);
      const limit = setTimeout(() => stop.abort(new Error(`The model did not finish within ${seconds} seconds`)), seconds * 1000);
      res.on('close', () => stop.abort(new Error('The browser went away')));
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
      const send = (o) => { if (!res.writableEnded && !res.destroyed) res.write(`${JSON.stringify(o)}\n`); };
      let chars = 0;
      send({ type: 'progress', chars });
      const beat = setInterval(() => send({ type: 'progress', chars }), 2000);
      let outcome = 'ok';
      try {
        const answer = await complete({ url, key: env.AI_API_KEY, model, messages, signal: stop.signal, onText: (n) => { chars = n; }, fetchFn });
        const { reply, ...rest } = read(readJson(answer.text));
        send({ type: 'result', ...rest, reply: typeof reply === 'string' ? reply.slice(0, 2000) : '', model });
        outcome = `ok, ${answer.usage?.total_tokens ?? '?'} tokens`;
      } catch (e) {
        const { message } = stop.signal.aborted ? stop.signal.reason : e;
        if (e.gone) until = 0;
        outcome = `FAILED: ${message}`;
        send({ type: 'error', error: message });
      } finally {
        clearTimeout(limit); clearInterval(beat); running.delete(id);
        log(`[${name}] ${who} ${model} ${((Date.now() - started) / 1000).toFixed(1)}s ${outcome}`);
        res.end();
      }
      return undefined;
    },
  };
}
