/**
 * Displays made with AI: describe a screen, look at it live, ask for changes, then open a merge request.
 *
 * The preview reads PVs and never writes them, and nothing is saved until the user downloads the
 * file or opens the merge request. See src/opi/ai/ for how a request becomes a display.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, CircleAlert, CircleCheck, Download, ExternalLink, GitPullRequest, Redo2, Send, Sparkles, Square, TriangleAlert, Undo2 } from 'lucide-react';
import { useApp } from '../../context/AppContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useAccount } from '../../context/AccountContext.jsx';
import { Modal, useDialogs } from '../ui/Dialogs.jsx';
import { getAccessToken } from '../../services/oidc.js';
import { buildBackendUrl, getBackendUrl, setBackendUrl } from '../../services/k8sApi.js';
import { buildChannelFinderUrl, getChannel, getChannelFinderUrl, setChannelFinderUrl } from '../../services/channelFinderApi.js';
import { aiStatus, askAi, opiBackend } from '../../services/opiApi.js';
import { parseGitUrl, proposeFile } from '../../services/gitApi.js';
import { createOpiFiles } from '../../opi/files.js';
import PvHub from '../../opi/pvs.js';
import { createCatalog, describe } from '../../opi/ai/catalog.js';
import { assemble, devicesIn, draftDisplay } from '../../opi/ai/draft.js';
import { readSpecOf } from '../../opi/ai/build.js';
import { readChat, saveChat } from '../../services/savedChats.js';
import { beamPaths } from '../../opi/ai/paths.js';
import { diffLines, outline, readSpec } from '../../opi/ai/spec.js';
import { Runtime, useSize } from '../../opi/render/runtime.jsx';
import OpiDisplay from '../../opi/render/OpiDisplay.jsx';
import { lastLayoutName, listLayouts, loadNamedLayout } from './layout/storage.js';
import '../../styles/opi.css';

const EXAMPLES = [
  'Overview of the vacuum: every gauge and pump with its pressure, and a trend of the last hour',
  'Quadrupoles of the LINAC with their panels, and a trend of their currents',
  'Motors that move the flags, with their positions and a button to open each one',
];
const slug = (s) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'display';
const LIVE_MS = 2500;

/** Does a PV connect? Resolves true, or false when it has not within a few seconds. */
const connects = (hub, pv) => new Promise((resolve) => {
  let timer; let off = () => {};
  const done = (v) => { clearTimeout(timer); off(); resolve(v); };
  timer = setTimeout(() => done(false), LIVE_MS);
  off = hub.subscribe(pv, () => { if (hub.peek(pv).connected) done(true); });
  if (hub.peek(pv).connected) done(true);
});

/** Is there a PV of this name? ChannelFinder decides when it answers; a live connection always proves it. */
function createLookup(hub) {
  let down = !getChannelFinderUrl();
  return async (pv) => {
    const live = connects(hub, pv);
    let found = null;
    if (!down) {
      try { await getChannel(pv.replace(/\.[A-Z0-9]+$/, '')); found = true; } catch (e) { if (/\(404\)/.test(e.message)) found = false; else down = true; }
    }
    return found === true || await live ? true : found;
  };
}

// ─── Choosing devices ─────────────────────────────────────────────────────

function Picker({ catalog, paths, picked, onChange }) {
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('');
  const [zone, setZone] = useState('');
  const zones = useMemo(() => [...new Set(catalog.devices.filter((d) => !group || d.group === group).flatMap((d) => d.zones))].filter((z) => z !== 'ALL').sort(), [catalog, group]);
  const groups = useMemo(() => [...new Set(catalog.devices.map((d) => d.group))], [catalog]);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const list = catalog.devices.filter((d) => (!group || d.group === group) && (!zone || d.zones.includes(zone)) && words.every((w) => `${d.name} ${d.id} ${d.type}`.toLowerCase().includes(w)));
  const chosen = new Set(picked);
  const toggle = (id) => onChange(chosen.has(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  return (
    <details className="opib-picker">
      <summary>{picked.length ? `${picked.length} device${picked.length > 1 ? 's' : ''} chosen` : 'Devices: the ones the request names'}</summary>
      {paths.length > 0 && (
        <label className="ui-label">Beam path
          <select className="search-input" value="" onChange={(e) => { const p = paths.find((x) => x.id === e.target.value); if (p) onChange(p.devices); }}>
            <option value="">Take the devices of a path…</option>
            {paths.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.devices.length})</option>)}
          </select>
        </label>
      )}
      <div className="opib-filters">
        <select className="search-input" aria-label="Device group" value={group} onChange={(e) => { setGroup(e.target.value); setZone(''); }}><option value="">All groups</option>{groups.map((g) => <option key={g}>{g}</option>)}</select>
        <select className="search-input" aria-label="Zone" value={zone} onChange={(e) => setZone(e.target.value)}><option value="">All zones</option>{zones.map((z) => <option key={z}>{z}</option>)}</select>
      </div>
      <input type="search" className="search-input" placeholder="Find a device" aria-label="Find a device" value={query} onChange={(e) => setQuery(e.target.value)} />
      <ul className="opib-devices">
        {list.slice(0, 300).map((d) => <li key={d.id}><label title={d.id}><input type="checkbox" checked={chosen.has(d.id)} onChange={() => toggle(d.id)} /> {d.name} <small>{d.group} {d.zones.filter((z) => z !== 'ALL').join(', ')}</small></label></li>)}
        {!list.length && <li className="opi-empty">No device matches.</li>}
      </ul>
      <div className="opib-filters">
        <button type="button" className="bl-btn" disabled={!list.length} onClick={() => onChange([...new Set([...picked, ...list.map((d) => d.id)])])}>Add these {list.length}</button>
        <button type="button" className="bl-btn" disabled={!picked.length} onClick={() => onChange([])}>Clear</button>
      </div>
    </details>
  );
}

// ─── Result ───────────────────────────────────────────────────────────────

function Checks({ version, live }) {
  const { errors, warnings } = version;
  const n = errors.length + warnings.length;
  return (
    <div className="opib-checks">
      {live && <p>{live.up} of {live.all} PVs connected in the preview</p>}
      {n === 0 ? <p className="opib-ok"><CircleCheck size={14} aria-hidden="true" /> All checks passed: PVs, files, macros, layout, and a question before every button that writes.</p> : (
        <details open={errors.length > 0}>
          <summary>{errors.length > 0 ? <CircleAlert size={14} className="opib-bad" aria-hidden="true" /> : <TriangleAlert size={14} className="opib-warn" aria-hidden="true" />} {errors.length ? `${errors.length} to correct` : ''}{errors.length && warnings.length ? ', ' : ''}{warnings.length ? `${warnings.length} to look at` : ''}</summary>
          <ul>{errors.map((e) => <li key={e}>{e}</li>)}{warnings.map((e) => <li key={e}>{e}</li>)}</ul>
        </details>
      )}
    </div>
  );
}

function Preview({ path, version, runtime }) {
  const stage = useRef(null);
  const { w } = useSize(stage);
  const [size, setSize] = useState(null);
  const scale = size && w ? Math.min(1, w / size.w) : 1;
  const loaded = useCallback((d) => setSize({ w: d.width, h: d.height }), []);
  const macros = useMemo(() => ({ DID: 'PREVIEW', DNAME: 'preview' }), []);
  return (
    <div className="opi-stage" ref={stage}>
      <div style={size ? { width: size.w * scale, height: size.h * scale } : undefined}>
        <div className="opi-scale-box" style={{ transform: `scale(${scale})` }}>
          <Runtime.Provider value={runtime}><OpiDisplay key={version.id} file={`/${path}`} macros={macros} onLoad={loaded} /></Runtime.Provider>
        </div>
      </div>
    </div>
  );
}

function Changes({ before, after }) {
  const lines = diffLines(outline(before), outline(after));
  if (!before) return <div className="opib-lines"><p className="opi-empty">A new display. It contains:</p><pre>{outline(after).join('\n')}</pre></div>;
  return (
    <div className="opib-lines">
      <p className="opi-empty">{lines.some((l) => l.sign !== ' ') ? 'Compared with the version before:' : 'Nothing changed from the version before.'}</p>
      <pre>{lines.map((l, i) => <span key={i} className={l.sign === '+' ? 'opib-add' : l.sign === '-' ? 'opib-del' : undefined}>{l.sign} {l.text}{'\n'}</span>)}</pre>
    </div>
  );
}

function ProposeDialog({ name, exists, title, errors, onClose, onSend }) {
  const [file, setFile] = useState(name);
  const [subject, setSubject] = useState(`${exists ? 'Update' : 'Add'} display ${title}`);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ok = /^[A-Za-z0-9][A-Za-z0-9_-]{0,80}$/.test(file);
  const send = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { await onSend({ file, subject, text }); } catch (err) { setError(err.message); setBusy(false); }
  };
  return (
    <Modal title="Open a merge request" onClose={onClose}>
      <form onSubmit={send}>
        <p className="ui-dialog-message">The display goes on a new branch for review. It appears in the display list once someone merges it.</p>
        {errors > 0 && <p className="opib-bad">{errors} check{errors > 1 ? 's have' : ' has'} not passed. The reviewer will see {errors > 1 ? 'them' : 'it'} in the description.</p>}
        <label className="ui-label">File name<input className="search-input ui-input" value={file} disabled={exists} onChange={(e) => setFile(e.target.value)} aria-invalid={!ok} /></label>
        {!ok && <p className="opib-bad">Use letters, digits, “-” and “_” only.</p>}
        <label className="ui-label">Title<input className="search-input ui-input" value={subject} onChange={(e) => setSubject(e.target.value)} /></label>
        <label className="ui-label">Notes for the reviewer (optional)<textarea className="search-input ui-input" rows={3} value={text} onChange={(e) => setText(e.target.value)} /></label>
        {error && <p className="opib-bad" role="alert">{error}</p>}
        <div className="ui-dialog-footer">
          <button type="button" className="bl-btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="bl-btn bl-btn--primary" disabled={busy || !ok || !subject.trim()}>{busy ? 'Opening…' : 'Open merge request'}</button>
        </div>
      </form>
    </Modal>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────

let versionId = 0;

export default function OpiBuilderView() {
  const { pvwsClient, archiverClient, config, cameras } = useApp();
  const { user, token, isAuthenticated } = useAuth();
  const dialogs = useDialogs();
  const [params, setParams] = useSearchParams();
  const from = params.get('from');
  const talkId = params.get('talk');
  const [opening, setOpening] = useState(talkId); // an earlier conversation to load
  const { mode, items } = useAccount();
  const beamline = config?.beamline || config?.namespace || '';
  const base = useMemo(() => {
    if (config) {
      if (!getBackendUrl()) { const url = buildBackendUrl(config); if (url) setBackendUrl(url); }
      if (!getChannelFinderUrl()) setChannelFinderUrl(buildChannelFinderUrl(config));
    }
    return opiBackend();
  }, [config]);
  const files = useMemo(() => (base ? createOpiFiles(base, getAccessToken) : null), [base]);
  const hub = useMemo(() => new PvHub(pvwsClient), [pvwsClient]);
  useEffect(() => () => hub.close(), [hub]);
  const lookup = useMemo(() => createLookup(hub), [hub]);

  const [status, setStatus] = useState(null);
  const [catalog, setCatalog] = useState(null);
  const [problem, setProblem] = useState('');
  const [picked, setPicked] = useState([]);
  const [text, setText] = useState('');
  const [model, setModel] = useState('');
  const [talk, setTalk] = useState([]);
  const [versions, setVersions] = useState([]);
  const [at, setAt] = useState(-1);
  const [view, setView] = useState('preview');
  const [busy, setBusy] = useState(null);
  const [asking, setAsking] = useState(false);
  const [sent, setSent] = useState(null);
  const [live, setLive] = useState(null);
  const run = useRef(null);
  const saved = useRef(null); // the conversation in the account: { id, rev, print }
  const version = versions[at];

  const [folder, setFolder] = useState('dashboard/displays');
  const path = from || `${folder}/new-display.bob`;

  useEffect(() => {
    if (!files || !config) return undefined;
    let on = true;
    setProblem('');
    (async () => {
      try {
        const s = await aiStatus();
        if (!on) return;
        setStatus(s); setModel((m) => m || s.models?.[0] || '');
        const tree = await files.tree();
        const full = await files.config('/deploy/values.yaml', '').catch(() => config);
        const cat = await createCatalog({ files, config: full, cameras });
        if (!on) return;
        setFolder(tree.created || 'dashboard/displays');
        const load = opening && saved.current?.id !== opening;
        const old = load ? await readChat(opening) : null;
        if (!on) return;
        if (load && !old) dialogs.toast('That conversation is no longer in your account', 'warning');
        if (old) {
          const { talk: said, versions: made, at: where, picked: devices } = old.data;
          const list = made.map((v) => ({ ...v, id: ++versionId }));
          saved.current = { id: opening, rev: old.rev, print: JSON.stringify([said, list.length, where]) };
          files.put(from || `${tree.created || 'dashboard/displays'}/new-display.bob`, list[where].text);
          setTalk(said); setVersions(list); setAt(where); setPicked(devices || []);
        } else if (from && !saved.current) {
          const old = await files.text(from);
          const { spec } = readSpec(readSpecOf(old));
          if (!spec) throw new Error(`${from} was drawn by hand or saved by Phoebus. Only displays made here can be changed here.`);
          const { known } = await describe(cat, { picked: devicesIn(spec, cat) });
          const made = await assemble(spec, { catalog: cat, files, known, lookup, path: from });
          if (!on) return;
          if (!made.text) throw new Error(`${from} uses devices this beamline no longer has.`);
          if (made.text !== old) made.warnings.push('The saved file differs from what this version builds: it was edited by hand, or its panels changed. Edits made by hand are not kept.');
          files.put(from, made.text);
          setVersions([{ ...made, id: ++versionId, saved: true }]); setAt(0);
        }
        setCatalog(cat);
      } catch (e) { if (on) setProblem(e.message); }
    })();
    return () => { on = false; };
  }, [files, config, cameras, from, opening, isAuthenticated, lookup, dialogs]);

  // Keep the conversation in the account after every answer, so that it can go on later or elsewhere.
  useEffect(() => {
    if (mode !== 'account' || busy || !versions.length || !talk.length) return undefined;
    const print = JSON.stringify([talk, versions.length, at]);
    if (print === saved.current?.print) return undefined;
    const timer = setTimeout(async () => {
      let first = Math.max(0, versions.length - 20);
      const data = () => ({ name: versions[at].spec.title, from, talk, picked, versions: versions.slice(first).map(({ id: _id, ...v }) => v), at: Math.max(0, at - first) });
      while (first < at && JSON.stringify(data()).length > 2_000_000) first++;
      const id = saved.current?.id || `opi-${crypto.randomUUID()}`;
      try {
        const { rev } = await saveChat(id, data(), saved.current?.rev ?? null);
        saved.current = { id, rev, print };
        if (talkId !== id) setParams((p) => { p.set('talk', id); return p; }, { replace: true });
      } catch (e) { dialogs.toast(`This conversation is not saved in your account: ${e.message}`, 'warning'); }
    }, 800);
    return () => clearTimeout(timer);
  }, [mode, busy, versions, talk, at, picked, from, talkId, setParams, dialogs]);
  const earlier = items.filter((i) => i.kind === 'chats' && i.id.startsWith('opi-')).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 8);

  const paths = useMemo(() => {
    if (!catalog) return [];
    try {
      const site = config?.beamline || 'default'; // as the layout editor files them
      const name = lastLayoutName(site) || listLayouts(site)[0]?.name;
      return name ? beamPaths(loadNamedLayout(site, name), catalog, { beamline, name }) : [];
    } catch { return []; }
  }, [catalog, beamline, config]);

  /** Show a version: the preview reads it from the file cache. */
  const show = useCallback((list, i) => { files.put(path, list[i].text); setVersions(list); setAt(i); setLive(null); }, [files, path]);

  const send = async (request) => {
    const ask = request.trim();
    if (!ask || busy || !catalog) return;
    const stop = new AbortController();
    run.current = stop;
    const history = talk.filter((t) => t.who === 'user').map((t) => t.text).slice(-10);
    setTalk((t) => [...t, { who: 'user', text: ask }]);
    setText(''); setSent(null); setBusy('Writing the display…');
    let what = 'Writing the display';
    try {
      const made = await draftDisplay({
        request: ask, spec: version?.spec || null, history, picked, beamline, catalog, files, lookup, path,
        ask: (body) => askAi({ ...body, model }, { signal: stop.signal, onProgress: (n) => setBusy(n ? `${what}… ${n.toLocaleString()} characters` : `${what}…`) }),
        onStep: ({ step, problems }) => { what = step === 'repair' ? `Correcting ${problems.length} problem${problems.length > 1 ? 's' : ''}` : 'Writing the display'; setBusy(step === 'check' ? 'Checking PVs, files and layout…' : `${what}…`); },
      });
      if (stop.signal.aborted) return;
      if (!made.spec) { setTalk((t) => [...t, { who: 'ai', bad: true, text: [made.reply, 'No usable display came back.', ...made.errors.slice(0, 5)].filter(Boolean).join(' ') }]); return; }
      const list = [...versions.slice(0, at + 1), { ...made, id: ++versionId }];
      show(list, list.length - 1);
      setView('preview');
      setTalk((t) => [...t, { who: 'ai', text: made.reply || 'The display is ready.' }]);
    } catch (e) {
      if (stop.signal.aborted) setTalk((t) => [...t, { who: 'ai', text: 'Stopped.' }]);
      else { setTalk((t) => [...t, { who: 'ai', bad: true, text: e.message }]); setText(ask); }
    } finally { run.current = null; setBusy(null); }
  };
  useEffect(() => () => run.current?.abort(), []);

  // How much of the preview is alive.
  useEffect(() => {
    if (!version || view !== 'preview') return undefined;
    const timer = setInterval(() => {
      const all = [...hub.pvs.values()].filter((e) => e.remote && e.listeners.size);
      setLive({ all: all.length, up: all.filter((e) => e.state.connected).length });
    }, 1500);
    return () => clearInterval(timer);
  }, [hub, version, view]);

  const runtime = useMemo(() => files && {
    hub, files, control: false, dialogs, archiver: archiverClient, report: () => {}, menu: () => {}, buttonScript: () => null, closeDisplay: () => {},
    write: async (pv, value) => {
      if (pv.startsWith('loc://')) { hub.writeLocal(pv, value); return true; }
      dialogs.toast('The preview never writes PVs', 'warning');
      return false;
    },
    openDisplay: ({ file, from: where }) => dialogs.toast(`This button opens ${files.resolve(file, where) || file}`, 'info'),
    cameraStream: (pv) => cameras?.find((c) => c.pvPrefix && String(pv).replace(/^(pva|ca):\/\//, '').startsWith(`${c.pvPrefix}:`))?.streamUrl || null,
  }, [files, hub, dialogs, archiverClient, cameras]);

  const download = () => {
    const url = URL.createObjectURL(new Blob([version.text], { type: 'application/xml' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: from ? from.split('/').pop() : `${slug(version.spec.title)}.bob` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const repo = parseGitUrl(config?._giturl || config?.giturl);
  const mayPropose = !repo ? 'The values file names no Git repository' : !token ? 'Log in to open a merge request'
    : user?.roles && !user.roles.some((r) => r === 'config.edit' || r === 'platform.admin') ? 'Your account may not change the configuration' : null;
  const propose = async ({ file, subject, text: notes }) => {
    const target = from || `${folder}/${file}.bob`;
    // Links between displays are relative to the folder, which stays the same whatever the name.
    const requests = talk.filter((t) => t.who === 'user').map((t) => `- ${t.text}`);
    const { url } = await proposeFile(repo, {
      path: target, content: version.text, ...(from ? { exists: true } : {}), base: config?._gitbranch || config?.gitrev || 'main',
      branch: `display/${file}-${new Date().toISOString().slice(0, 19).replace(/\D/g, '')}`, title: subject,
      description: [notes, `Display \`${target}\`, drafted with AI in the dashboard${version.model ? ` (${version.model})` : ''}.`, requests.length ? `Requests:\n${requests.join('\n')}` : '',
        version.errors.length ? `Checks not passed:\n${version.errors.map((e) => `- ${e}`).join('\n')}` : 'All automatic checks passed.',
        version.warnings.length ? `To look at:\n${version.warnings.map((e) => `- ${e}`).join('\n')}` : ''].filter(Boolean).join('\n\n'),
    }, token);
    setAsking(false); setSent(url);
    dialogs.toast('Merge request opened');
  };

  const back = `?${new URLSearchParams([...params].filter(([k]) => k !== 'from'))}`;
  const off = !files ? 'The AI builder needs the dashboard backend.' : status && !status.enabled ? status.reason
    : user?.roles && !user.roles.some((r) => r === 'config.edit' || r === 'platform.admin') ? 'Your account may open displays but not build them. It needs the role config.edit.' : problem;
  return (
    <div className="opi-page">
      <div className="opi-bar-top">
        <Link className="ui-icon-btn" to={{ pathname: '/opi', search: back }} aria-label="Back to displays" title="Back to displays"><ArrowLeft size={16} /></Link>
        <h1 className="opib-title">{version ? version.spec.title : 'New display'}</h1>
        {version && (
          <>
            <button type="button" className="ui-icon-btn" aria-label="Previous version" title="Previous version" disabled={at <= 0 || !!busy} onClick={() => show(versions, at - 1)}><Undo2 size={16} /></button>
            <span className="opib-count">Version {at + 1} of {versions.length}</span>
            <button type="button" className="ui-icon-btn" aria-label="Next version" title="Next version" disabled={at >= versions.length - 1 || !!busy} onClick={() => show(versions, at + 1)}><Redo2 size={16} /></button>
            <button type="button" className="bl-btn" onClick={download}><Download size={14} aria-hidden="true" /> Download</button>
            {sent ? <a className="bl-btn bl-btn--primary" href={sent} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} aria-hidden="true" /> See merge request</a>
              : <button type="button" className="bl-btn bl-btn--primary" disabled={!!mayPropose || !!busy || version.saved} title={mayPropose || (version.saved ? 'Nothing has changed yet' : undefined)} onClick={() => setAsking(true)}><GitPullRequest size={14} aria-hidden="true" /> Open merge request</button>}
          </>
        )}
      </div>
      <div className="opi-main">
        <section className="opib-side" aria-label="Requests">
          {off ? <div className="opi-empty" role="alert"><p>{off}</p></div> : (
            <>
              <div className="opib-talk" role="log" aria-live="polite">
                {!talk.length && (
                  <div className="opib-intro">
                    <p>{version ? 'Say what to change in this display.' : 'Say what the display should show, in your own words. Name devices, kinds or zones.'}</p>
                    {!version && EXAMPLES.map((e) => <button key={e} type="button" className="ui-choice" onClick={() => setText(e)}>{e}</button>)}
                    {!version && earlier.length > 0 && (
                      <>
                        <h2 className="opib-earlier">Continue an earlier one</h2>
                        {earlier.map((i) => <button key={i.id} type="button" className="ui-choice" onClick={() => { setOpening(i.id); setParams((p) => { p.set('talk', i.id); return p; }); }}>{i.name || 'Display'}<small>{new Date(i.updatedAt).toLocaleString()}</small></button>)}
                      </>
                    )}
                  </div>
                )}
                {talk.map((t, i) => <p key={i} className={`opib-said opib-said--${t.who}${t.bad ? ' opib-bad' : ''}`}>{t.text}</p>)}
                {busy && <p className="opib-said opib-said--ai" aria-busy="true"><Sparkles size={14} aria-hidden="true" /> {busy}</p>}
              </div>
              {catalog && <Picker catalog={catalog} paths={paths} picked={picked} onChange={setPicked} />}
              <form className="opib-ask" onSubmit={(e) => { e.preventDefault(); send(text); }}>
                <textarea className="search-input" rows={3} aria-label="Request" placeholder={version ? 'What should change?' : 'What should the display show?'} value={text} maxLength={4000}
                  onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(text); } }} />
                <div className="opib-filters">
                  {status?.models?.length > 1 && <select className="search-input" aria-label="AI model" value={model} onChange={(e) => setModel(e.target.value)}>{status.models.map((m) => <option key={m}>{m}</option>)}</select>}
                  {busy ? <button type="button" className="bl-btn" onClick={() => run.current?.abort()}><Square size={14} aria-hidden="true" /> Stop</button>
                    : <button type="submit" className="bl-btn bl-btn--primary" disabled={!text.trim() || !catalog}><Send size={14} aria-hidden="true" /> {version ? 'Change it' : 'Make display'}</button>}
                </div>
              </form>
            </>
          )}
        </section>
        <div className="opi-work">
          {version ? (
            <>
              <div className="opi-tabbar" role="tablist" aria-label="Result">
                {[['preview', 'Preview'], ['changes', 'Changes'], ['file', 'File']].map(([id, label]) => <span key={id} className={`opi-tab${view === id ? ' opi-tab--on' : ''}`}><button type="button" role="tab" aria-selected={view === id} onClick={() => setView(id)}>{label}</button></span>)}
              </div>
              <Checks version={version} live={view === 'preview' && live?.all ? live : null} />
              {view === 'preview' && <Preview path={path} version={version} runtime={runtime} />}
              {view === 'changes' && <Changes before={versions[at - 1]?.spec} after={version.spec} />}
              {view === 'file' && <div className="opib-lines"><pre>{version.text}</pre></div>}
            </>
          ) : <div className="opi-blank"><Sparkles size={28} aria-hidden="true" /><h2>The display appears here</h2><p>You see it with live values before anything is saved. The preview never writes PVs.</p></div>}
        </div>
      </div>
      {asking && <ProposeDialog name={from ? from.split('/').pop().replace(/\.bob$/, '') : slug(version.spec.title)} exists={!!from} title={version.spec.title} errors={version.errors.length} onClose={() => setAsking(false)} onSend={propose} />}
    </div>
  );
}
