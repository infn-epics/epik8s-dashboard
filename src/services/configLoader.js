import { parseDevices } from '../models/device.js';
import { parseGitUrl, fetchFileFromGit, listGitFolder } from './gitApi.js';
import { proxyUrl } from './devProxy.js';
import { isMap, mergeValues, parseValues, readDeployed } from '../config/beamlineFiles.js';

/** Where the beamline repositories keep their configuration; the first that has one is used. */
const FOLDERS = ['deploy/', ''];

/** What the user asked for: a folder with a values.yaml, one other file, or null to look for it. */
function askedFor(valuesPath) {
  const path = String(valuesPath || '').replace(/^\/+/, '');
  if (!path || path === 'values.yaml') return null;
  return path.endsWith('/values.yaml') ? { dir: path.slice(0, -'values.yaml'.length) } : { file: path };
}

/**
 * Configuration of a beamline repository, with every value file that is deployed.
 * @returns {{ config: Object, files: string[] }}
 */
async function loadFromRepository(giturl, branch, token, valuesPath) {
  const repo = parseGitUrl(giturl);
  if (!repo) throw new Error(`Cannot parse git URL: ${giturl}`);
  const read = async (path) => ({ text: await fetchFileFromGit(repo, path, branch, token) });
  const parse = ({ path, text }) => {
    let data;
    try { data = parseValues(text); } catch (e) { throw Object.assign(new Error(`${path}: ${e.message}`), { malformed: true }); }
    if (data != null && !isMap(data)) throw Object.assign(new Error(`${path}: not a YAML mapping`), { malformed: true });
    return data || {};
  };
  const asked = askedFor(valuesPath);
  if (asked?.file) return { config: parse({ path: asked.file, ...(await read(asked.file)) }), files: [asked.file] };

  const problems = [];
  for (const dir of asked ? [asked.dir] : FOLDERS) {
    try {
      const { files } = await readDeployed({ dir, read, list: (folder) => listGitFolder(repo, folder, branch, token) });
      return { config: files.map(parse).reduce(mergeValues, {}), files: files.map((f) => f.path) };
    } catch (e) {
      if (e.status !== 404 && !e.malformed) throw e;
      problems.push(e.message);
    }
  }
  throw new Error(`No valid configuration in ${giturl} (${branch}). ${problems.join(' | ')}`);
}

/**
 * Resolve where to load values.yaml from.
 *
 * Priority (highest to lowest):
 *  1. `?giturl=<url>&gitbranch=<branch>` — load from a git repository
 *     (stored in localStorage so reloads remember it)
 *  2. `?values=<path>` — a directly accessible HTTP path
 *  3. `/values.yaml` served alongside the dashboard
 *
 * Returns { url|null, gitinfo|null, valuesPath|null }
 * so the caller can also store the resolved giturl for later use.
 */
const LS_GITURL_KEY = 'epik8s-giturl';
const LS_GITBRANCH_KEY = 'epik8s-gitbranch';
const LS_GITTOKEN_KEY = 'epik8s-gittoken';
const LS_GITVALUESPATH_KEY = 'epik8s-git-values-path';

export function saveGitConfig(giturl, gitbranch, token, valuesPath) {
  if (giturl) localStorage.setItem(LS_GITURL_KEY, giturl);
  if (gitbranch) localStorage.setItem(LS_GITBRANCH_KEY, gitbranch);
  if (token) localStorage.setItem(LS_GITTOKEN_KEY, token);
  if (valuesPath !== undefined) localStorage.setItem(LS_GITVALUESPATH_KEY, valuesPath || '/values.yaml');
}

export function clearGitConfig() {
  localStorage.removeItem(LS_GITURL_KEY);
  localStorage.removeItem(LS_GITBRANCH_KEY);
  localStorage.removeItem(LS_GITTOKEN_KEY);
  localStorage.removeItem(LS_GITVALUESPATH_KEY);
}

export function loadStoredGitConfig() {
  return {
    giturl: localStorage.getItem(LS_GITURL_KEY) || '',
    gitbranch: localStorage.getItem(LS_GITBRANCH_KEY) || 'main',
    token: localStorage.getItem(LS_GITTOKEN_KEY) || '',
    valuesPath: localStorage.getItem(LS_GITVALUESPATH_KEY) || '/values.yaml',
  };
}

/**
 * Load an epik8s configuration and return it normalized. From a repository, all deployed value files are merged.
 *
 * @param {string} [valuesPath='/values.yaml'] - HTTP path; with a repository, a path in it (default: found automatically)
 * @param {Object} [opts]
 * @param {string} [opts.giturl]   - beamline git repo URL (takes priority)
 * @param {string} [opts.gitbranch='main']
 * @param {string} [opts.token]    - PAT for private repos
 * @returns {{ devices, cameras, zones, config, pvws, giturl, gitbranch }}
 */
export async function loadConfig(valuesPath = '/values.yaml', opts = {}) {
  let config;
  let files = null;
  let resolvedGiturl = opts.giturl || '';
  let resolvedBranch = opts.gitbranch || 'main';

  if (resolvedGiturl) {
    ({ config, files } = await loadFromRepository(resolvedGiturl, resolvedBranch, opts.token || null, valuesPath));
  } else {
    // Beside the dashboard lies what is deployed: the chart has already merged the files.
    const resp = await fetch(proxyUrl(valuesPath));
    if (!resp.ok) throw new Error(`Failed to load ${valuesPath}: ${resp.status}`);
    config = parseValues(await resp.text());
  }

  // Expose giturl/gitbranch from the YAML if not provided as opts
  if (!resolvedGiturl && config.giturl) {
    resolvedGiturl = config.giturl;
    resolvedBranch = config.gitrev || 'main';
  }
  // Attach resolved git info so downstream contexts can use it directly
  config._giturl = resolvedGiturl;
  config._gitbranch = resolvedBranch;
  config._files = files;

  // Extract pvws service config
  const services = config.epicsConfiguration?.services || {};
  let pvwsCfg = services.camarray?.pvws || null;
  if (!pvwsCfg) {
    for (const svc of Object.values(services)) {
      if (svc.pvws?.host) { pvwsCfg = svc.pvws; break; }
    }
  }
  pvwsCfg = pvwsCfg || {};
  const pvws = {
    host: pvwsCfg.host || '',
    port: pvwsCfg.port || 80,
  };

  const devices = parseDevices(config);
  const cameras = devices.filter((d) => d.streamEnabled);
  const configZones = (config.zones || []).map((z) => (typeof z === 'string' ? z : z.name));
  const deviceZones = [...new Set(devices.map((d) => d.zone).filter(Boolean))];
  const zones = configZones.length > 0 ? configZones : deviceZones;

  return { devices, cameras, zones, config, pvws };
}

// Legacy compat
export const loadCamerasFromConfig = loadConfig;
