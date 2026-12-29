/** The soft IOCs of this beamline with their state, as the two soft IOC pages need them. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { mergeValues, parseValues, readDeployed } from '../../config/beamlineFiles.js';
import { createOpiFiles } from '../../opi/files.js';
import PvHub from '../../opi/pvs.js';
import { getAccessToken } from '../../services/oidc.js';
import { buildBackendUrl, getBackendUrl, listApplications, listPods, setBackendUrl } from '../../services/k8sApi.js';
import { buildChannelFinderUrl, getChannelFinderUrl, setChannelFinderUrl } from '../../services/channelFinderApi.js';
import { opiBackend } from '../../services/opiApi.js';
import { softIocStatus } from '../../services/softiocApi.js';
import { listSoftIocs } from '../../softioc/inventory.js';

const REFRESH_MS = 15000;

export function useSoftIocs({ states = true } = {}) {
  const { config, pvwsClient } = useApp();
  const { token, isAuthenticated } = useAuth();
  const base = useMemo(() => {
    if (config) {
      if (!getBackendUrl()) { const url = buildBackendUrl(config); if (url) setBackendUrl(url); }
      if (!getChannelFinderUrl()) setChannelFinderUrl(buildChannelFinderUrl(config));
    }
    return opiBackend();
  }, [config]);
  const [version, setVersion] = useState(0);
  // A new reader for every refresh: files are kept for the life of one.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const files = useMemo(() => (base ? createOpiFiles(base, getAccessToken) : null), [base, version]);
  const hub = useMemo(() => new PvHub(pvwsClient), [pvwsClient]);
  useEffect(() => () => hub.close(), [hub]);

  // The value files as they are in the repository now; the page's own configuration until they are read, or without them.
  const [repository, setRepository] = useState(null);
  const [workshop, setWorkshop] = useState(null);
  useEffect(() => {
    if (!config || !files) return undefined;
    let on = true;
    readDeployed({ dir: 'deploy/', read: async (p) => ({ text: await files.text(p) }) }).then(({ files: found }) => {
      const read = found.map((f) => ({ ...f, data: parseValues(f.text) || {} }));
      if (on) setRepository({ files: read, config: read.reduce((all, f) => mergeValues(all, f.data), {}), error: null });
    }).catch((e) => on && setRepository({ files: [], config: null, error: e.message }));
    softIocStatus().then((s) => on && setWorkshop(s), (e) => on && setWorkshop({ workshop: { enabled: false, reason: e.message }, ai: { enabled: false, reason: e.message, models: [] } }));
    return () => { on = false; };
  }, [config, files, isAuthenticated]);

  const merged = repository?.config || config;
  const repo = config?._giturl || config?.giturl || '';
  const list = useMemo(() => listSoftIocs(merged, { files: repository?.files || [], repo }), [merged, repository, repo]);

  const [cluster, setCluster] = useState({ pods: null, apps: null, error: null });
  const refresh = useCallback(async () => {
    try {
      const [pods, apps] = await Promise.all([listPods(token), listApplications(token)]);
      setCluster({ pods: new Map((pods?.items || []).map((p) => [p.metadata.name, p])), apps: new Map((apps?.items || (Array.isArray(apps) ? apps : [])).map((a) => [a.metadata.name, a])), error: null });
    } catch (e) { setCluster((c) => ({ ...c, error: e.message })); }
  }, [token]);
  useEffect(() => {
    if (!states || !base) return undefined;
    refresh();
    const timer = setInterval(() => { if (!document.hidden) refresh(); }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [states, base, refresh]);

  return {
    config: merged, repo, branch: config?._gitbranch || config?.gitrev || 'main', list, files, hub, cluster, refresh, workshop,
    valueFiles: repository?.files || [], error: base ? repository?.error : 'The dashboard backend is not configured: this list comes from the page\'s own configuration.',
    reload: () => { setVersion((v) => v + 1); refresh(); },
  };
}

/**
 * The state of a soft IOC in words, worst first.
 * @param read  live values; STATUS of its devices is looked at
 * @returns {{ severity: string, text: string, detail: string }}
 */
export function stateOf(ioc, { pods, apps }, read) {
  if (ioc.disabled) return { severity: 'NONE', text: 'Disabled', detail: 'Switched off in the values file', idle: true };
  const pod = pods?.get(ioc.pod);
  const c = pod?.status?.containerStatuses?.[0];
  const tasks = ioc.devices.map((d) => (d.prefix ? read(`${d.prefix}:STATUS`) : { connected: false })).filter((x) => x.connected).map((x) => Number(x.value));
  if (pods && !pod) return { severity: 'MAJOR', text: 'Not running', detail: apps?.has(ioc.app) ? 'Argo CD knows it, but it has no pod' : 'It is not deployed' };
  if (c?.state?.waiting) {
    const looping = c.state.waiting.reason === 'CrashLoopBackOff';
    return { severity: 'MAJOR', text: looping ? 'Keeps stopping' : 'Cannot start', detail: looping ? `Restarted ${c.restartCount.toLocaleString()} times` : c.state.waiting.reason };
  }
  if (tasks.includes(4)) return { severity: 'MAJOR', text: 'Error', detail: 'It reports an error: see MESSAGE' };
  if (pod && !c?.ready) return { severity: 'MINOR', text: 'Starting', detail: pod.status?.phase || '' };
  if (tasks.includes(2)) return { severity: 'MINOR', text: 'Paused', detail: 'Its ENABLE is off: it does nothing until it is resumed' };
  if (tasks.includes(3)) return { severity: 'MINOR', text: 'Finished', detail: '' };
  if (tasks.includes(1)) return { severity: 'NONE', text: 'Running', detail: '' };
  if (pod) return { severity: 'NONE', text: 'Running', detail: ioc.kind === 'script' ? '' : 'Its STATUS does not answer' };
  return { severity: 'UNDEFINED', text: 'Unknown', detail: 'Neither the cluster nor its STATUS answers' };
}
