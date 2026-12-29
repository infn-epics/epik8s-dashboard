/** Backend calls behind the soft IOC pages: see k8s-backend/softioc.js. */
import { askModel, call, openStream } from './opiApi.js';

const post = (path, body, signal) => call(`/api/v1/softioc/${path}`, { method: 'POST', body: JSON.stringify(body), signal });

/** { workshop: { enabled, reason }, ai: { enabled, reason, models } } */
export const softIocStatus = () => call('/api/v1/softioc').catch((e) => {
  if (e.status !== 404 && e.status !== 403) throw e;
  const reason = e.status === 404 ? 'This backend has no soft IOC workshop yet: update it' : e.message;
  return { workshop: { enabled: false, reason }, ai: { enabled: false, reason, models: [] } };
});

/**
 * What epik8s-pyioc makes of a description, or of the config.yaml of a box: `{ description }` or `{ config, name }`.
 * → { ok, errors, description, lost, kind, files, tests, notes, entry | defaults }
 */
export const checkDescription = (body, signal) => post('check', body, signal);

/** One question to the assistant → { description | null, reply, model } */
export const askSoftIoc = (body, options) => askModel('/api/v1/softioc/ai', body, options);

/** Run it on simulated inputs: messages come until the bench ends or `signal` fires. */
export const openBench = (body, onMessage, signal) => openStream('/api/v1/softioc/bench', body, onMessage, signal);
export const actOnBench = (bench, action) => post('act', { bench, ...action });
