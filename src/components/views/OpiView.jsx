/**
 * Phoebus displays in the browser: file tree, tabs, zoom and links.
 *
 * Displays open read-only. Writing a PV needs "Enable control", which is asked again
 * on every visit, and goes through the backend's role check (services/opiApi.js).
 *
 * Where the backend has a display engine, displays run there with their Python scripts (opi/engine.js) as long as
 * control is off. With control on, or without an engine, they run in this browser.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft, ChevronRight, ExternalLink, FileX, Folder, FolderOpen, Home, Link2, LockKeyhole, LockKeyholeOpen, Maximize, NotebookPen,
  Monitor, PanelLeft, RefreshCw, Sparkles, Star, TriangleAlert, X, ZoomIn, ZoomOut,
} from 'lucide-react';
import { useApp } from '../../context/AppContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useDialogs } from '../ui/Dialogs.jsx';
import { getAccessToken } from '../../services/oidc.js';
import { buildBackendUrl, getBackendUrl, setBackendUrl } from '../../services/k8sApi.js';
import { startEntry } from '../../services/logbookApi.js';
import { SETTINGS_EVENT } from '../../services/accountSync.js';
import { aiStatus, dbwrUrl, engineStatus, opiBackend, pvWriteStatus, writePv } from '../../services/opiApi.js';
import { LiveDisplay, answerTo } from '../../opi/engine.js';
import { createOpiFiles } from '../../opi/files.js';
import { chooseLauncher, isMine, lasting, launcherKey, readMine, writeMine } from '../../opi/launcher.js';
import PvHub from '../../opi/pvs.js';
import { buttonScript } from '../../opi/scripts.js';
import { Runtime, useSize } from '../../opi/render/runtime.jsx';
import OpiDisplay, { LiveView } from '../../opi/render/OpiDisplay.jsx';
import '../../styles/opi.css';

const baseName = (p) => p.split('/').pop().replace(/\.bob$/, '');
/** Address parameters that select the site, without those of the open display. */
const buildSearch = (params, from) => {
  const next = new URLSearchParams([...params].filter(([k]) => !['file', 'tree', 'from'].includes(k) && !k.startsWith('m.')));
  if (from) next.set('from', from);
  return `?${next}`;
};
let nextId = 1;
/** `run` changes whenever the tab has to start its display anew; `ticket` lets the engine recall macros it gave out itself. */
const newTab = (file, macros = {}, title = '', ticket) => ({ id: nextId++, run: nextId++, file, macros, title, ticket, back: [] });

/** Folders and displays, folders first. Displays made in the dashboard get a folder of their own at the top. */
function buildTree(paths, root, created) {
  const top = { name: '', path: root, dirs: new Map(), files: [] };
  const mine = { name: 'Made in the dashboard', path: created, dirs: new Map(), files: [] };
  for (const p of paths) {
    if (created && p.startsWith(`${created}/`)) { mine.files.push(p); continue; }
    const parts = p.slice(root.length + 1).split('/');
    let at = top;
    for (const d of parts.slice(0, -1)) {
      if (!at.dirs.has(d)) at.dirs.set(d, { name: d, path: `${at.path}/${d}`, dirs: new Map(), files: [] });
      at = at.dirs.get(d);
    }
    at.files.push(p);
  }
  if (mine.files.length) top.dirs = new Map([[created, mine], ...top.dirs]);
  return top;
}

function Dir({ dir, active, onOpen, created, level = 0 }) {
  const holds = active?.startsWith(`${dir.path}/`);
  const [open, setOpen] = useState(level === 0 || holds);
  useEffect(() => { if (holds) setOpen(true); }, [holds]);
  const pad = { paddingLeft: 8 + level * 14 };
  return (
    <li>
      {level > 0 && (
        <button type="button" className="opi-tree-row" style={pad} aria-expanded={open} onClick={() => setOpen(!open)}>
          <ChevronRight size={14} className={open ? 'opi-turned' : ''} aria-hidden="true" />{open ? <FolderOpen size={14} aria-hidden="true" /> : <Folder size={14} aria-hidden="true" />}<span>{dir.name}</span>
        </button>
      )}
      {open && (
        <ul>
          {[...dir.dirs.values()].sort((a, b) => (b.path === created) - (a.path === created) || a.name.localeCompare(b.name)).map((d) => <Dir key={d.path} dir={d} created={created} active={active} onOpen={onOpen} level={level + 1} />)}
          {dir.files.map((f) => <FileRow key={f} path={f} active={f === active} onOpen={onOpen} style={{ paddingLeft: 8 + (level + 1) * 14 }} />)}
        </ul>
      )}
    </li>
  );
}
function FileRow({ path, active, onOpen, style, full }) {
  return (
    <button type="button" className={`opi-tree-row${active ? ' opi-tree-row--on' : ''}`} style={style} title={path} aria-current={active || undefined}
      onClick={(e) => onOpen(path, e.metaKey || e.ctrlKey)} onAuxClick={(e) => e.button === 1 && onOpen(path, true)}>
      <Monitor size={14} aria-hidden="true" /><span>{baseName(path)}{full && <small>{path.slice(0, path.lastIndexOf('/'))}</small>}</span>
    </button>
  );
}

function Tree({ tree, active, onOpen }) {
  const [query, setQuery] = useState('');
  const bobs = useMemo(() => tree.files.filter((f) => f.endsWith('.bob')), [tree]);
  const nested = useMemo(() => buildTree(bobs, tree.root, tree.created), [bobs, tree]);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = words.length ? bobs.filter((f) => words.every((w) => f.toLowerCase().includes(w))) : null;
  return (
    <nav className="opi-side" aria-label="Displays">
      <input type="search" className="search-input" placeholder={`Find among ${bobs.length} displays`} aria-label="Find a display" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="opi-tree">
        {hits ? (hits.length ? hits.slice(0, 200).map((f) => <FileRow key={f} path={f} full active={f === active} onOpen={onOpen} />) : <p className="opi-empty">No display matches “{query}”.</p>)
          : <ul><Dir dir={nested} created={tree.created} active={active} onOpen={onOpen} /></ul>}
        {hits?.length > 200 && <p className="opi-empty">{hits.length - 200} more. Type more to narrow it down.</p>}
      </div>
      {tree.missing.length > 0 && (
        <details className="opi-missing-list">
          <summary><FileX size={14} aria-hidden="true" /> {tree.missing.length} folder{tree.missing.length > 1 ? 's' : ''} not available</summary>
          <ul>{tree.missing.map((m) => <li key={m.path}><b>{m.path}</b>{m.repo ? ` (${m.repo})` : ''}: {m.reason}</li>)}</ul>
        </details>
      )}
    </nav>
  );
}

function Menu({ at, onClose, onCopy }) {
  const ref = useRef(null);
  useEffect(() => {
    ref.current?.querySelector('button')?.focus();
    const away = (e) => { if (!ref.current?.contains(e.target)) onClose(); };
    const key = (e) => {
      if (e.key === 'Escape') onClose();
      const all = [...(ref.current?.querySelectorAll('button') || [])];
      const i = all.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); all[(i + 1) % all.length]?.focus(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); all[(i - 1 + all.length) % all.length]?.focus(); }
    };
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', key); };
  }, [onClose]);
  const pick = (fn) => () => { onClose(); fn(); };
  return (
    <div ref={ref} className="opi-menu" role="menu" style={{ left: Math.min(at.x, window.innerWidth - 260), top: Math.min(at.y, window.innerHeight - 40 * (at.actions.length + 2)) }}>
      {at.actions.map((a, i) => <button key={i} type="button" role="menuitem" onClick={pick(a.run)}>{a.label}</button>)}
      {at.pv && <button type="button" role="menuitem" onClick={pick(() => onCopy(at.pv))}>Copy PV name <small>{at.pv}</small></button>}
    </div>
  );
}

/** What a display needs from Phoebus, and where to open it instead. */
function Issues({ issues, dbwr, live }) {
  const [open, setOpen] = useState(false);
  const n = issues.reduce((s, [, list]) => s + list.length, 0);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);
  if (!n) return null;
  return (
    <div className="opi-issues" ref={ref} onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}>
      <button type="button" className="bl-btn opi-warn" aria-expanded={open} onClick={() => setOpen(!open)}><TriangleAlert size={14} aria-hidden="true" /> {live ? `${n} script message${n > 1 ? 's' : ''}` : `${n} part${n > 1 ? 's' : ''} need${n > 1 ? '' : 's'} Phoebus`}</button>
      {open && (
        <div className="opi-issues-box">
          <p>{live ? 'Reported by the display while its scripts ran.' : 'These parts of the display do not work here. The rest is live.'}</p>
          {issues.map(([path, list]) => (
            <section key={path}>
              <h3>{path}</h3>
              <ul>{list.slice(0, 40).map((i, k) => <li key={k}>{i.widget && <b>{i.widget}: </b>}{i.text}</li>)}{list.length > 40 && <li>and {list.length - 40} more</li>}</ul>
            </section>
          ))}
          {dbwr && <a href={dbwr} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} aria-hidden="true" /> Open DBWR</a>}
        </div>
      )}
    </div>
  );
}

const NO_STATE = { status: 'opening' };
const noSubscribe = () => () => {};

/** Opening, or why the display stopped, with what can be done about it. */
function LiveStatus({ live, file, onAgain, onPlain }) {
  const state = useSyncExternalStore(live?.subscribe || noSubscribe, () => live?.state || NO_STATE);
  if (state.status === 'opening') return <div className="opi-blank" aria-busy="true"><div className="spinner" /><p>Starting {baseName(file)} with its scripts…</p></div>;
  if (state.status !== 'ended') return null;
  return (
    <div className={state.display ? 'opi-ended' : 'opi-blank'} role="alert">
      {!state.display && <h2>This display did not start</h2>}
      <p>{state.error}{state.display ? '. The values below are no longer up to date.' : ''}</p>
      <div className="opi-choices">
        {state.code !== 400 && <button type="button" className="bl-btn bl-btn--primary" onClick={onAgain}>Start again</button>}
        <button type="button" className="bl-btn" onClick={onPlain}>Open without Python scripts</button>
      </div>
    </div>
  );
}

const ZOOMS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 2, 3];
const RESERVED = 'm.';

export default function OpiView() {
  const { pvwsClient, archiverClient, config, cameras } = useApp();
  const { user, isAuthenticated } = useAuth();
  const dialogs = useDialogs();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const base = useMemo(() => {
    if (!getBackendUrl() && config) { const url = buildBackendUrl(config); if (url) setBackendUrl(url); }
    return opiBackend();
  }, [config]);
  const files = useMemo(() => (base ? createOpiFiles(base, getAccessToken) : null), [base]);
  const hub = useMemo(() => new PvHub(pvwsClient), [pvwsClient]);
  useEffect(() => () => hub.close(), [hub]);

  const [tree, setTree] = useState(null);
  const [error, setError] = useState(null);
  const [version, setVersion] = useState(0);
  const [tabs, setTabs] = useState([]);
  const [active, setActive] = useState(null);
  const [side, setSide] = useState(() => params.get('tree') !== '0');
  const [zoom, setZoom] = useState('fit');
  const [size, setSize] = useState(null);
  const [control, setControl] = useState(false);
  const [menu, setMenu] = useState(null);
  const [issues, setIssues] = useState(() => new Map());
  const [ai, setAi] = useState(false);
  const [engine, setEngine] = useState(null);   // null: not known yet
  const [lives, setLives] = useState(() => new Map());
  const tab = tabs.find((t) => t.id === active);
  useEffect(() => {
    if (!files) return undefined;
    let current = true;
    engineStatus().then((s) => current && setEngine(Boolean(s?.enabled)), () => current && setEngine(false));
    return () => { current = false; };
  }, [files, isAuthenticated]);
  useEffect(() => { if (files) aiStatus().then((s) => setAi(Boolean(s?.enabled)), () => setAi(false)); }, [files, isAuthenticated]);

  // ── Launcher ──
  const mineKey = launcherKey(config);
  const [mine, setMine] = useState(() => readMine(localStorage, mineKey));
  useEffect(() => {
    const read = () => setMine(readMine(localStorage, mineKey));
    read();
    // Another browser of this person may have changed it.
    window.addEventListener(SETTINGS_EVENT, read);
    return () => window.removeEventListener(SETTINGS_EVENT, read);
  }, [mineKey]);
  const home = useMemo(() => chooseLauncher(tree, { mine, beamline: config?.dashboard?.launcher }), [tree, mine, config]);
  const starred = isMine(mine, tab);
  const star = () => {
    const choice = starred ? null : { file: tab.file, macros: lasting(tab.macros) };
    try { writeMine(localStorage, mineKey, choice); } catch { dialogs.toast('The browser did not keep your choice', 'error'); return; }
    setMine(choice);
    const back = choice ? null : chooseLauncher(tree, { beamline: config?.dashboard?.launcher });
    dialogs.toast(choice ? `${baseName(choice.file)} is now your launcher` : `Your launcher is ${back ? `${baseName(back.file)} again` : 'no longer set'}`);
  };

  // ── Opening ──
  const show = useCallback((t) => { setTabs((all) => [...all, t]); setActive(t.id); }, []);
  useEffect(() => {
    if (!files) return undefined;
    let live = true;
    setError(null);
    files.tree().then((t) => {
      if (!live) return;
      setTree(t);
      setTabs((all) => {
        if (all.length) return all;
        const asked = params.get('file');
        const macros = Object.fromEntries([...params].filter(([k]) => k.startsWith(RESERVED)).map(([k, v]) => [k.slice(RESERVED.length), v]));
        const own = asked ? null : chooseLauncher(t, { mine: readMine(localStorage, mineKey), beamline: config?.dashboard?.launcher });
        if (!asked && !own) return all;
        const n = asked ? newTab(asked, macros) : newTab(own.file, own.macros);
        setActive(n.id);
        return [n];
      });
    }).catch((e) => live && setError(e.message));
    return () => { live = false; };
    // The address is read once; from then on it follows the open tab.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files, version, isAuthenticated]);

  useEffect(() => {
    if (!tab) return;
    setParams((old) => {
      const next = new URLSearchParams([...old].filter(([k]) => k !== 'file' && !k.startsWith(RESERVED)));
      next.set('file', tab.file);
      for (const [k, v] of Object.entries(tab.macros)) if (k !== 'DID' && k !== 'DNAME') next.set(RESERVED + k, v);
      return next;
    }, { replace: true });
  }, [tab?.id, tab?.file, tab?.macros, setParams]); // eslint-disable-line react-hooks/exhaustive-deps

  const change = useCallback((id, fn) => setTabs((all) => all.map((t) => (t.id === id ? { ...t, ...fn(t) } : t))), []);
  const go = useCallback((file, macros = {}, title = '', { ticket, id = active } = {}) => {
    setTabs((all) => all.map((t) => (t.id === id ? { ...t, run: nextId++, plain: false, file, macros, title, ticket, back: [...t.back, { file: t.file, macros: t.macros, title: t.title, ticket: t.ticket }].slice(-30) } : t)));
  }, [active]);
  const close = useCallback((id) => {
    const i = tabs.findIndex((t) => t.id === id);
    const rest = tabs.filter((t) => t.id !== id);
    setTabs(rest);
    if (id === active) setActive(rest[Math.min(i, rest.length - 1)]?.id ?? null);
  }, [tabs, active]);

  // ── Runtime for the widgets ──
  const write = useCallback(async (pv, value) => {
    if (pv.startsWith('loc://')) { hub.writeLocal(pv, value); return true; }
    if (/^(sim:\/\/|=)/.test(pv)) return false;
    if (!control) { dialogs.toast('Displays are read-only. Turn on “Enable control” to write.', 'warning'); return false; }
    try { await writePv(pv, value); return true; } catch (e) { dialogs.toast(`${pv} was not written: ${e.message}`, 'error'); return false; }
  }, [hub, control, dialogs]);

  const report = useCallback((path, list) => setIssues((old) => {
    if (!list.length && !old.has(path)) return old;
    const next = new Map(old);
    if (list.length) next.set(path, list); else next.delete(path);
    return next;
  }), []);

  const runtime = useMemo(() => files && {
    hub, files, control, write, dialogs, report, menu: setMenu, archiver: archiverClient,
    buttonScript: (s, pv) => buttonScript(s, hub, pv),
    closeDisplay: () => close(active),
    openDisplay: ({ file, from, macros, target, title, ticket, id }) => {
      const path = files.resolve(file, from);
      if (!path) { dialogs.toast(`${file} is outside the display folder`, 'error'); return; }
      if (/^https?:/i.test(path)) { dialogs.toast('Displays on other web servers are not opened here', 'warning'); return; }
      const clean = Object.fromEntries(Object.entries(macros).filter(([k]) => k !== 'DID' && k !== 'DNAME'));
      if (target === 'replace') { go(path, clean, title, { ticket, id }); return; }
      // Asking for a display that is open already brings its tab forward.
      const key = JSON.stringify(clean);
      const same = tabs.find((t) => t.file === path && JSON.stringify(t.macros) === key);
      if (same) setActive(same.id); else show(newTab(path, clean, title, ticket));
    },
    cameraStream: (pv) => {
      const name = String(pv || '').replace(/^(pva|ca):\/\//, '');
      return cameras?.find((c) => c.pvPrefix && name.startsWith(`${c.pvPrefix}:`))?.streamUrl || null;
    },
  }, [hub, files, control, write, dialogs, report, archiverClient, close, active, go, tabs, show, cameras]);

  // ── Displays that run on the server ──
  // One per open tab, also behind the others: scripts and local values go on, as in Phoebus.
  const onServer = engine === true && !control;
  const page = useRef(null);
  page.current = { runtime, dialogs, tabs, close, report };
  const kept = useRef(new Map());
  useEffect(() => {
    if (!tree) return;
    const wanted = new Map(onServer ? tabs.filter((t) => !t.plain).map((t) => [`${t.run}:${version}`, t]) : []);
    let changed = false;
    for (const [k, live] of kept.current) if (!wanted.has(k)) { live.close(); kept.current.delete(k); changed = true; }
    for (const [k, t] of wanted) {
      if (kept.current.has(k)) continue;
      const seen = [];
      const on = async (m, live) => {
        const now = page.current;
        const own = now.tabs.find((x) => x.id === t.id);
        const name = own?.title || baseName(t.file);
        if (m.t === 'ask') live.act({ do: 'answer', id: m.id, value: await answerTo(m, name, now.dialogs) });
        else if (m.t === 'toast') now.dialogs.toast(m.text, m.failed ? 'error' : 'warning');
        else if (m.t === 'open') now.runtime.openDisplay({ file: `/${m.file}`, from: '', macros: m.macros, target: m.target, title: m.title, ticket: m.key, id: t.id });
        else if (m.t === 'close') now.close(t.id);
        else if (m.t === 'web') {
          if (!/^https?:\/\//i.test(m.url)) now.dialogs.toast(`Not a web address: ${m.url}`, 'warning');
          else if (await now.dialogs.confirm({ title: 'Open this page?', message: m.url, action: 'Open' })) window.open(m.url, '_blank', 'noopener,noreferrer');
        } else if (m.t === 'problem') {
          if (seen.some((s) => s.text === m.text)) return;
          seen.push({ widget: '', text: m.text });
          if (seen.length > 50) seen.shift();
          live.problems = [...seen];
          setNews((n) => n + 1);
        }
      };
      kept.current.set(k, new LiveDisplay({ file: t.file, macros: t.macros, key: t.ticket, pvs: hub, on }));
      changed = true;
    }
    if (changed) setLives(new Map(kept.current));
  }, [tabs, tree, onServer, version, hub]);
  useEffect(() => { const all = kept.current; return () => { for (const live of all.values()) live.close(); all.clear(); }; }, []);
  const [, setNews] = useState(0);
  const isLive = Boolean(tab) && onServer && !tab.plain;
  const live = isLive ? lives.get(`${tab.run}:${version}`) : null;
  const liveRuntime = useMemo(() => (live ? { ...runtime, live, hub: live.hub } : null), [runtime, live]);

  /** Start a logbook entry with a link to this display and a picture of it. */
  const note = async () => {
    const files = [];
    try {
      const { default: html2canvas } = await import('html2canvas');
      const picture = await html2canvas(stage.current, { useCORS: true, scale: 1, logging: false });
      const blob = await new Promise((r) => { picture.toBlob(r, 'image/png'); });
      if (blob) files.push(new File([blob], `${tab.file.split('/').pop().replace(/\.[^.]*$/, '')}.png`, { type: 'image/png' }));
    } catch { dialogs.toast('The picture of the display could not be taken', 'warning'); }
    navigate(startEntry({ title: '', text: `Display [${tab.file}](${window.location.href}), ${new Date().toLocaleString()}.\n\n`, facts: `Display open: ${tab.file}`, files }));
  };
  const enable = async () => {
    if (control) { setControl(false); return; }
    let status;
    try { status = await pvWriteStatus(); } catch (e) { dialogs.toast(`Control is not available: ${e.message}`, 'error'); return; }
    if (!status?.enabled) { dialogs.toast(`Control is not available: ${status?.reason || 'the backend does not accept writes'}`, 'warning'); return; }
    if (user?.roles && !user.roles.some((r) => r === 'pv.write' || r === 'platform.admin')) { dialogs.toast('Your account may read displays but not write PVs', 'warning'); return; }
    if (await dialogs.confirm({ title: 'Enable control?', message: `Buttons and fields on the open displays will write to the control system. Every write is logged with your name.${engine ? ' Displays start again and run in this browser meanwhile, without the Python scripts that need Phoebus.' : ''}`, action: 'Enable control' })) setControl(true);
  };

  // ── Zoom ──
  const stage = useRef(null);
  const { w: boxW, h: boxH } = useSize(stage);
  const scale = zoom === 'fit' ? (size && boxW ? Math.min(boxW / size.w, boxH / size.h, 2) : 1) : zoom;
  const step = (d) => setZoom(d > 0 ? ZOOMS.find((z) => z > scale + 0.01) || 3 : [...ZOOMS].reverse().find((z) => z < scale - 0.01) || 0.25);

  const loaded = useCallback((d) => {
    setSize({ w: d.width, h: d.height });
    change(active, (t) => ({ title: [d.title, t.title].find((s) => s && !/^(open )?display$/i.test(s)) || baseName(d.path) }));
  }, [change, active]);
  useEffect(() => { setSize(null); setIssues(new Map()); }, [active, tab?.run, isLive]);

  const macros = useMemo(() => ({ ...(tab?.macros || {}), DID: `DP${active}`, DNAME: tab ? baseName(tab.file) : '' }), [tab?.macros, tab?.file, active]); // eslint-disable-line react-hooks/exhaustive-deps

  const copy = async (text, what) => { try { await navigator.clipboard.writeText(text); dialogs.toast(`${what} copied`); } catch { dialogs.toast('The browser did not allow copying', 'error'); } };
  const reload = () => { files.reload(); setVersion((v) => v + 1); };
  const goHome = () => (tab ? go(home.file, home.macros) : show(newTab(home.file, home.macros)));
  const homeTitle = home ? `${home.from === 'mine' ? 'Your launcher' : 'Launcher'}: ${home.file}${home.lost ? ` (${home.lost} was not found)` : ''}` : 'No launcher';

  if (!files) return <div className="opi-page"><div className="opi-blank"><h2>Displays need the backend</h2><p>Set its address with <code>?backend=</code>, or give <code>namespace</code> and <code>epik8namespace</code> in the values file.</p></div></div>;

  return (
    <Runtime.Provider value={runtime}>
      <div className={`opi-page${control ? ' opi-page--control' : ''}`}>
        <div className="opi-bar-top">
          <button type="button" className="ui-icon-btn" aria-label="Display list" aria-pressed={side} title="Display list" onClick={() => setSide(!side)}><PanelLeft size={16} /></button>
          <button type="button" className="ui-icon-btn" aria-label="Launcher" title={homeTitle} disabled={!home} onClick={goHome}><Home size={16} /></button>
          <button type="button" className="ui-icon-btn" aria-label="Back" title="Back" disabled={!tab?.back.length} onClick={() => change(tab.id, (t) => ({ ...t.back[t.back.length - 1], run: nextId++, plain: false, back: t.back.slice(0, -1) }))}><ArrowLeft size={16} /></button>
          <button type="button" className="ui-icon-btn" aria-label="Reload displays" title="Read the displays again" onClick={reload}><RefreshCw size={16} /></button>
          <span className="opi-path" title={tab?.file}>{tab?.file}</span>
          {tab && (
            <button type="button" className="ui-icon-btn opi-star" aria-label="Use as my launcher" aria-pressed={starred} onClick={star}
              title={starred ? 'This is your launcher. Click to go back to that of the beamline.' : 'Use as my launcher: the home button opens this display, for you only'}><Star size={16} /></button>
          )}
          {isLive && <span className="opi-live" title="Phoebus runs this display and its scripts on the server. It reads the control system and cannot write to it."><i aria-hidden="true" /> Scripts on</span>}
          <Issues key={isLive ? 'live' : 'plain'} live={isLive} issues={isLive ? (live?.problems ? [[tab.file, live.problems]] : []) : [...issues]} dbwr={isLive ? null : dbwrUrl(config)} />
          {ai && (
            <Link className="bl-btn" to={{ pathname: '/opi/new', search: buildSearch(params, tab && tree?.created && tab.file.startsWith(`${tree.created}/`) ? tab.file : null) }}>
              <Sparkles size={14} aria-hidden="true" /> {tab && tree?.created && tab.file.startsWith(`${tree.created}/`) ? 'Change with AI' : 'New with AI'}
            </Link>
          )}
          <div className="opi-zoom">
            <button type="button" className="ui-icon-btn" aria-label="Zoom out" title="Zoom out" onClick={() => step(-1)}><ZoomOut size={16} /></button>
            <button type="button" className="opi-zoom-value" title="Actual size" onClick={() => setZoom(1)}>{Math.round(scale * 100)}%</button>
            <button type="button" className="ui-icon-btn" aria-label="Zoom in" title="Zoom in" onClick={() => step(1)}><ZoomIn size={16} /></button>
            <button type="button" className="ui-icon-btn" aria-label="Fit to window" title="Fit to window" aria-pressed={zoom === 'fit'} onClick={() => setZoom('fit')}><Maximize size={16} /></button>
          </div>
          <button type="button" className="ui-icon-btn" aria-label="Write to the logbook" title="Write to the logbook, with a picture of this display" disabled={!tab} onClick={note}><NotebookPen size={16} /></button>
          <button type="button" className="ui-icon-btn" aria-label="Copy link" title="Copy a link to this display" disabled={!tab} onClick={() => copy(window.location.href, 'Link')}><Link2 size={16} /></button>
          <button type="button" className={`bl-btn opi-control${control ? ' opi-control--on' : ''}`} role="switch" aria-checked={control} onClick={enable}>
            {control ? <LockKeyholeOpen size={14} aria-hidden="true" /> : <LockKeyhole size={14} aria-hidden="true" />}{control ? 'Control enabled' : 'Enable control'}
          </button>
        </div>
        <div className="opi-main">
          {side && tree && <Tree tree={tree} active={tab?.file} onOpen={(f, extra) => (extra || !tab ? show(newTab(f)) : go(f))} />}
          <div className="opi-work">
            {tabs.length > 0 && (
              <div className="opi-tabbar" role="tablist" aria-label="Open displays">
                {tabs.map((t) => (
                  <span key={t.id} className={`opi-tab${t.id === active ? ' opi-tab--on' : ''}`} onAuxClick={(e) => e.button === 1 && close(t.id)}>
                    <button type="button" role="tab" aria-selected={t.id === active} title={t.file} onClick={() => setActive(t.id)}>{t.title || baseName(t.file)}</button>
                    <button type="button" aria-label={`Close ${t.title || baseName(t.file)}`} onClick={() => close(t.id)}><X size={12} /></button>
                  </span>
                ))}
              </div>
            )}
            <div className="opi-stage" ref={stage}>
              {error && <div className="opi-blank"><h2>Cannot list the displays</h2><p>{error}</p><button type="button" className="bl-btn bl-btn--primary" onClick={reload}>Try again</button></div>}
              {!error && !tree && <div className="opi-blank" aria-busy="true"><div className="spinner" /><p>Reading the display list…</p></div>}
              {!error && tree && !tab && <div className="opi-blank"><h2>No display open</h2><p>Pick one from the list{home ? ', or start from the launcher' : ''}.</p>{home && <button type="button" className="bl-btn bl-btn--primary" onClick={goHome}>Open launcher</button>}</div>}
              {isLive && tree && <LiveStatus live={live} file={tab.file} onAgain={() => change(tab.id, () => ({ run: nextId++ }))} onPlain={() => change(tab.id, () => ({ run: nextId++, plain: true }))} />}
              {tab && tree && engine !== null && (
                <div style={{ width: size ? size.w * scale : '100%', height: size ? size.h * scale : '100%' }}>
                  <div className="opi-scale-box" style={{ transform: `scale(${scale})` }}>
                    {liveRuntime && <Runtime.Provider value={liveRuntime}><LiveView key={`${tab.run}:${version}`} live={live} onLoad={loaded} /></Runtime.Provider>}
                    {!isLive && <OpiDisplay key={`${tab.id}:${tab.file}:${version}`} file={`/${tab.file}`} macros={macros} onLoad={loaded} />}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
        {menu && <Menu at={menu} onClose={() => setMenu(null)} onCopy={(pv) => copy(pv, 'PV name')} />}
      </div>
    </Runtime.Provider>
  );
}
