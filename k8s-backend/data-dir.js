/**
 * The folder where the backend keeps what people save: accounts (user-data.js) and chat (chat-history.js).
 *
 * Everything goes below DATA_DIR/.epik8s-dashboard. The file browser refuses any path with that name
 * (isPrivatePath), so the data stays private even when DATA_DIR is on a share people can browse,
 * and whatever the mount point the share is seen through.
 *
 * Environment:
 *   DATA_DIR            a folder on a persistent volume, writable by uid 1001   (enables saving)
 *   DATA_WITHOUT_LOGIN  "true" to save when OIDC_ISSUER is unset. Everybody then shares one account
 */
import { constants } from 'node:fs';
import { access, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

export const PRIVATE_DIR = '.epik8s-dashboard';

export const isPrivatePath = (path) => String(path).toLowerCase().split('/').includes(PRIVATE_DIR);

/** { dir, off, check() }: `off` says why nothing can be saved here, `check()` also tries the folder. */
export function dataDirFromEnv(env, authEnabled) {
  const off = !env.DATA_DIR ? 'This backend has no folder to save in (DATA_DIR)'
    : !authEnabled && env.DATA_WITHOUT_LOGIN !== 'true' ? 'Saving needs Keycloak login, which is off on this backend' : null;
  const dir = off ? null : join(env.DATA_DIR, PRIVATE_DIR);
  return {
    dir, off,
    async check() {
      if (off) return off;
      try {
        await mkdir(dir, { recursive: true, mode: 0o700 });
        await access(dir, constants.W_OK);
        return null;
      } catch (e) {
        console.error(`[data] ${dir}: ${e.message}`);
        return `The backend cannot write to its data folder (${e.code})`;
      }
    },
  };
}

/** Readers see the old file or the new one, never half of it. */
export async function writeWhole(path, content) {
  const part = `${path}.${randomUUID()}.part`;
  try {
    await writeFile(part, content, { mode: 0o600 });
    await rename(part, path);
  } catch (e) {
    await rm(part, { force: true }).catch(() => {});
    throw e;
  }
}

/** Runs tasks with the same key one after the other. */
export function createQueue() {
  const last = new Map();
  return (key, task) => {
    const run = (last.get(key) || Promise.resolve()).then(task, task);
    const settled = run.catch(() => {});
    last.set(key, settled);
    settled.then(() => { if (last.get(key) === settled) last.delete(key); });
    return run;
  };
}
