/**
 * The soft IOCs of a beamline, whatever way they are declared:
 *   box     `softiocs:`: logic over PVs of other IOCs, in the shared soft IOC image
 *   procedure  `softiocs:` too: steps with a start and an end, made with epik8s-pyioc
 *   device  an IOC started with `pyioc-run`: one made with epik8s-pyioc for a device
 *   script  an IOC that runs a program of its own (devtype softioc, or the Python image)
 */
import { isMap, mergeValues } from '../config/beamlineFiles.js';
import { iocsToList } from '../models/iocs.js';

export const KINDS = {
  box: { label: 'Logic', plural: 'Logic boxes', about: 'Rules and expressions over PVs of other IOCs' },
  procedure: { label: 'Procedure', plural: 'Procedures', about: 'Steps that run once when they are started, such as a scan' },
  device: { label: 'Device', plural: 'Device IOCs', about: 'A device driven by an epik8s-pyioc project' },
  script: { label: 'Script', plural: 'Scripts', about: 'A program of its own; its logic is in its code' },
};
/** Keys of an entry that say how it is deployed, not what the IOC does. */
const DEPLOYMENT = new Set(['name', 'charturl', 'image', 'start', 'iocprefix', 'devtype', 'template', 'devgroup', 'description', 'devices', 'gitRepoConfig', 'imagePullPolicy', 'ioc_version', 'softiocType', 'usegateway', 'disable', 'opi', 'zones', 'asset', 'iocdir', 'iocroot', 'module', 'className', 'networks', 'nfsMounts', 'ca_server_port', 'pva_server_port', 'pva', 'autosync', 'targetRevision', 'resources', 'securityContext', 'nodeSelector', 'host', 'staticIp', 'enable_ingress', 'devfunc', 'iocparam', 'opi_debug']);
const off = (v) => String(v ?? '').toLowerCase() === 'true';
const imageOf = (e) => (isMap(e.image) ? [e.image.repository, e.image.tag].filter(Boolean).join(':') : e.image || '');
const sameRepo = (a, b) => { const n = (u) => String(u || '').toLowerCase().replace(/^[^@/:]+@([^:/]+):/, '$1/').replace(/^[a-z]+:\/\/([^@/]*@)?|\.git\/?$|\/+$/g, ''); return n(a) === n(b); };

function kindOf(ioc) {
  if (/(^|\/|\s)pyioc-run\b/.test([].concat(ioc.start || '').join(' '))) return 'device';
  if ([ioc.devtype, ioc.template].includes('softioc') || /epics-py-base|softioc/i.test(imageOf(ioc))) return 'script';
  return null;
}

/** Files that define an entry, in merge order: the last one wins. */
const whereIs = (files, has) => files.filter((f) => has(f.data)).map((f) => f.path);
const inList = (list, name) => (Array.isArray(list) ? list.some((x) => x?.name === name) : isMap(list) && (Object.hasOwn(list, name) || Object.values(list).some((x) => x?.name === name)));

/**
 * @param config  the merged configuration
 * @param files   [{ path, data }] of the value files, when they are known
 * @param repo    address of the beamline repository
 */
export function listSoftIocs(config, { files = [], repo = '' } = {}) {
  const beamline = String(config?.beamline || '').toLowerCase();
  const out = [];
  for (const raw of iocsToList(config?.softiocs)) {
    if (!raw?.name) continue;
    const e = mergeValues(config.softiocDefaults || {}, raw);
    const name = String(e.name).toLowerCase();
    const git = e.gitRepoConfig || {};
    out.push({
      id: `box/${e.name}`, kind: e.softiocType === 'procedure' || e.module === 'procedure' ? 'procedure' : 'box', name: e.name, prefix: e.iocprefix || '', description: e.description || '', group: e.devgroup || '', image: imageOf(e),
      disabled: off(e.disable), app: `${beamline}-${name}-softioc`, pod: `${name}-0`, entry: raw, merged: e,
      files: whereIs(files, (d) => inList(d?.softiocs, e.name)),
      folder: String(git.path || e.gitpath || `config/softiocs/${name}`).replace(/^\/+|\/+$/g, ''), repo: git.url || repo, branch: git.branch || git.revision || '',
      here: !git.url || sameRepo(git.url, repo),
      // A module of its own may do more than its config.yaml says.
      program: e.module && e.module !== 'iocmng.declarative' ? `${e.module}${e.className ? `.${e.className}` : ''}` : null,
      devices: [{ name: '', prefix: e.iocprefix || '' }],
    });
  }
  for (const raw of iocsToList(config?.epicsConfiguration?.iocs)) {
    const e = mergeValues(config.iocDefaults?.[raw.template || raw.devtype || ''] || {}, raw);
    const kind = raw?.name && kindOf(e);
    if (!kind) continue;
    const name = String(e.name).toLowerCase();
    const prefix = e.iocprefix || '';
    const devices = (Array.isArray(e.devices) ? e.devices : []).filter((d) => d?.name).map((d) => ({ ...d, name: String(d.name), prefix: [prefix, d.name].filter(Boolean).join(':') }));
    const params = { ...Object.fromEntries(Object.entries(e).filter(([k]) => !DEPLOYMENT.has(k))), ...Object.fromEntries((Array.isArray(e.iocparam) ? e.iocparam : []).filter((p) => p?.name).map((p) => [p.name, p.value])) };
    out.push({
      id: `ioc/${e.name}`, kind, name: e.name, prefix, description: e.description || e.asset || '', group: e.devgroup || '', type: e.devtype || e.template || '', image: imageOf(e),
      disabled: off(e.disable), app: `${beamline}-${name}-ioc`, pod: `${name}-0`, entry: raw, merged: e,
      files: whereIs(files, (d) => inList(d?.epicsConfiguration?.iocs, e.name)),
      folder: kind === 'script' ? String(e.gitRepoConfig?.path || `config/iocs/${e.iocdir || e.name}`) : '', repo: e.gitRepoConfig?.url || repo, branch: e.gitRepoConfig?.branch || '',
      here: !e.gitRepoConfig?.url || sameRepo(e.gitRepoConfig.url, repo), params, devices: devices.length ? devices : [{ name: '', prefix }],
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** What a device IOC talks to: "server:port" of the entry or of a device, when it says so. */
export function addressOf(params = {}) {
  const host = params.server ?? params.host ?? params.ip ?? params.address ?? params.url;
  return host ? `${host}${params.port && !String(host).includes(':') ? `:${params.port}` : ''}` : '';
}
