/**
 * The control-room chat, kept so that people who join later can read it.
 *
 * A client gets { type: "history", keepDays, messages } when it connects. Attachments are listed there by
 * id and fetched on demand: GET /api/v1/chat/files/:id
 *
 * Environment (and DATA_DIR, see data-dir.js):
 *   CHAT_KEEP_DAYS   how long messages are kept, default 30; 0 keeps nothing
 */
import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createQueue, writeWhole } from './data-dir.js';

const KEEP_MESSAGES = 500;
const KEEP_FILE_BYTES = 200 * 1024 * 1024;
// The only types a browser may open as they are: SVG and HTML can carry scripts.
const IMAGES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp']);

function decode(dataUrl) {
  const m = /^data:([^;,]*)[^,]*;base64,(.*)$/s.exec(dataUrl);
  return m && { type: IMAGES.has(m[1]) ? m[1] : 'application/octet-stream', bytes: Buffer.from(m[2], 'base64') };
}

export function createChatHistory({ dir, keepDays = 30, keepMessages = KEEP_MESSAGES, keepBytes = KEEP_FILE_BYTES, now = Date.now, log = console.error }) {
  const file = join(dir, 'chat', 'messages.jsonl');
  const files = join(dir, 'chat', 'files');
  const inTurn = createQueue();
  const disk = (task) => inTurn('chat', task).catch((e) => log(`[chat] not saved: ${e.message}`));
  let messages = [];

  const attached = () => messages.flatMap((m) => m.attachments);

  /** Forget what is too old or too much, in memory and on disk. */
  function prune() {
    const oldest = now() - keepDays * 86400000;
    const kept = messages.filter((m) => Date.parse(m.ts) >= oldest).slice(-keepMessages);
    let changed = kept.length !== messages.length;
    messages = kept;
    let total = attached().reduce((n, a) => n + a.size, 0);
    for (const a of attached()) {
      if (total <= keepBytes) break;
      if (a.id) { total -= a.size; a.size = 0; a.id = null; changed = true; }
    }
    if (!changed) return Promise.resolve();
    return disk(async () => {
      await writeWhole(file, messages.map((m) => `${JSON.stringify(m)}\n`).join(''));
      const used = new Set(attached().map((a) => a.id));
      for (const f of await readdir(files).catch(() => [])) if (!used.has(f)) await rm(join(files, f), { force: true });
    });
  }

  const ready = disk(async () => {
    await mkdir(files, { recursive: true, mode: 0o700 });
    const text = await readFile(file, 'utf8').catch((e) => { if (e.code === 'ENOENT') return ''; throw e; });
    const old = text.split('\n').flatMap((l) => { try { return l ? [JSON.parse(l)] : []; } catch { return []; } }); // a line cut by a crash
    messages = [...old, ...messages];
    if (text && !text.endsWith('\n')) await appendFile(file, '\n');
  }).then(prune);
  const timer = setInterval(prune, 3600000);
  timer.unref?.();

  return {
    keepDays, ready,
    recent: () => messages,
    /** Remember a message as it was sent to everybody. */
    add(message) {
      const parts = (message.attachments || []).map((a) => ({ name: a.name, ...decode(a.dataUrl) })).filter((a) => a.bytes);
      const attachments = parts.map(({ name, type, bytes }) => ({ id: randomUUID(), name, type, size: bytes.length }));
      const kept = { ...message, attachments };
      messages.push(kept);
      disk(async () => {
        for (const [i, a] of attachments.entries()) await writeFile(join(files, a.id), parts[i].bytes, { mode: 0o600 });
        await appendFile(file, `${JSON.stringify(kept)}\n`, { mode: 0o600 });
      });
      return prune();
    },
    async file(id) {
      const a = attached().find((x) => x.id && x.id === id);
      return a ? { ...a, bytes: await readFile(join(files, a.id)) } : null;
    },
    close: () => clearInterval(timer),
  };
}

/** The history, or null when this backend keeps none. */
export function mountChatHistory(app, { data, env }) {
  const days = env.CHAT_KEEP_DAYS === undefined || env.CHAT_KEEP_DAYS === '' ? 30 : Number(env.CHAT_KEEP_DAYS);
  const history = data.dir && days > 0 ? createChatHistory({ dir: data.dir, keepDays: days }) : null;
  app.get('/api/v1/chat/files/:id', async (req, res) => {
    try {
      const f = await history?.file(req.params.id);
      if (!f) return res.status(404).json({ error: 'This attachment is no longer kept' });
      res.set({ 'Content-Type': f.type, 'Content-Disposition': 'attachment', 'Cache-Control': 'private, max-age=86400' });
      res.send(f.bytes);
    } catch (e) {
      console.error(`[chat] attachment: ${e.message}`);
      res.status(500).json({ error: 'The attachment could not be read' });
    }
  });
  return history;
}
