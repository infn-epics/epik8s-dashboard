/**
 * Dashboards made with AI: say what to see and control, look at it live, ask for changes, then save it.
 *
 * The preview reads PVs and never writes them. Nothing is saved until the user says so, and then as an ordinary
 * dashboard, to be edited by hand like any other. See src/dashboards/ai/ for how a request becomes widgets.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, CircleAlert, CircleCheck, Redo2, Save, Send, Sparkles, Square, TriangleAlert, Undo2 } from 'lucide-react';
import { useApp } from '../../context/AppContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useDashboard } from '../../context/DashboardContext.jsx';
import { useDialogs } from '../ui/Dialogs.jsx';
import { getAccessToken } from '../../services/oidc.js';
import { buildBackendUrl, getBackendUrl, setBackendUrl } from '../../services/k8sApi.js';
import { buildChannelFinderUrl, getChannelFinderUrl, setChannelFinderUrl } from '../../services/channelFinderApi.js';
import { askDashboard, dashboardAiStatus, opiBackend } from '../../services/opiApi.js';
import { readOnlyClient } from '../../services/readOnlyClient.js';
import { getDashboard } from '../../services/dashboardStorage.js';
import { createDashboard, createWidget } from '../../models/dashboard.js';
import { createOpiFiles } from '../../opi/files.js';
import PvHub from '../../opi/pvs.js';
import { createLookup } from '../../opi/ai/lookup.js';
import { draftDisplay } from '../../opi/ai/draft.js';
import { diffLines, outline } from '../../opi/ai/spec.js';
import { buildWidgets, dashboardCatalog, dashboardFormat, specOf } from '../../dashboards/ai/build.js';
import { getWidgetComponent } from '../../widgets/registry.js';
import WidgetFrame from '../../widgets/WidgetFrame.jsx';
import DashboardGrid from '../layout/DashboardGrid.jsx';
import DevicePicker from '../common/DevicePicker.jsx';
import AiModelSelect from '../common/AiModelSelect.jsx';
import '../../styles/opi.css';

const EXAMPLES = [
  'All vacuum gauges with their pressures, and a trend of the last six hours',
  'The quadrupoles, with their controls, and a trend of their currents',
  'The cameras side by side, with the motors that move the flags below',
];
const NO_PATHS = [];
let versionId = 0;

function Checks({ errors, warnings }) {
  if (!errors.length && !warnings.length) return <div className="opib-checks"><p className="opib-ok"><CircleCheck size={14} aria-hidden="true" /> All devices and PVs exist.</p></div>;
  return (
    <div className="opib-checks">
      <details open={errors.length > 0}>
        <summary>{errors.length > 0 ? <CircleAlert size={14} className="opib-bad" aria-hidden="true" /> : <TriangleAlert size={14} className="opib-warn" aria-hidden="true" />} {[errors.length && `${errors.length} left out or to correct`, warnings.length && `${warnings.length} to look at`].filter(Boolean).join(', ')}</summary>
        <ul>{[...errors, ...warnings].map((e) => <li key={e}>{e}</li>)}</ul>
      </details>
    </div>
  );
}

function Preview({ version, client }) {
  const layout = useMemo(() => version.widgets.map((w) => ({ i: w.id, ...w.layout })), [version]);
  return (
    <div className="dashb-preview" key={version.id}>
      <DashboardGrid layout={layout} onLayoutChange={() => {}} isDraggable={false} isResizable={false}>
        {version.widgets.map((w) => {
          const Component = getWidgetComponent(w.type);
          return <div key={w.id}><WidgetFrame widget={w} client={client}><Component config={w.config} client={client} /></WidgetFrame></div>;
        })}
      </DashboardGrid>
    </div>
  );
}

function Changes({ before, after }) {
  const lines = before ? diffLines(outline(before), outline(after)) : outline(after).map((text) => ({ sign: ' ', text }));
  return (
    <div className="opib-lines">
      <p className="opi-empty">{!before ? 'It contains:' : lines.some((l) => l.sign !== ' ') ? 'Compared with the version before:' : 'Nothing changed from the version before.'}</p>
      <pre>{lines.map((l, i) => <span key={i} className={l.sign === '+' ? 'opib-add' : l.sign === '-' ? 'opib-del' : undefined}>{before ? `${l.sign} ` : ''}{l.text}{'\n'}</span>)}</pre>
    </div>
  );
}

export default function DashboardBuilderView() {
  const { pvwsClient, config, devices } = useApp();
  const { isAuthenticated } = useAuth();
  const { updateDashboard, openDashboard } = useDashboard();
  const dialogs = useDialogs();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const from = params.get('from');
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
  const client = useMemo(() => readOnlyClient(pvwsClient, () => dialogs.toast('The preview never writes PVs', 'warning')), [pvwsClient, dialogs]);

  const [status, setStatus] = useState(null);
  const [catalog, setCatalog] = useState(null);
  const [picked, setPicked] = useState([]);
  const [text, setText] = useState('');
  const [talk, setTalk] = useState([]);
  const [versions, setVersions] = useState([]);
  const [at, setAt] = useState(-1);
  const [view, setView] = useState('preview');
  const [busy, setBusy] = useState(null);
  const run = useRef(null);
  const version = versions[at];
  const original = useMemo(() => (from ? getDashboard(from) : null), [from]);

  useEffect(() => {
    let on = true;
    dashboardAiStatus().then((s) => on && setStatus(s), (e) => on && setStatus({ enabled: false, reason: e.status === 404 ? 'This backend is too old to make dashboards with AI' : e.message }));
    return () => { on = false; };
  }, [isAuthenticated, base]);

  useEffect(() => {
    if (!config) return undefined;
    let on = true;
    dashboardCatalog({ files, config, devices }).then((c) => {
      if (!on) return;
      setCatalog(c);
      if (!original) return;
      const { spec, lost } = specOf(original, c);
      if (!spec) return;
      setVersions((v) => (v.length ? v : [{ id: ++versionId, saved: true, spec, widgets: buildWidgets(spec, c), errors: [], warnings: lost.map((n) => `“${n}” cannot be described to the assistant and is missing here.`) }]));
      setAt((i) => Math.max(i, 0));
    }, (e) => on && setStatus({ enabled: false, reason: e.message }));
    return () => { on = false; };
  }, [files, config, devices, original]);

  const send = async (request) => {
    const ask = request.trim();
    if (!ask || busy || !catalog) return;
    const stop = new AbortController();
    run.current = stop;
    const history = talk.filter((t) => t.who === 'user').map((t) => t.text).slice(-10);
    setTalk((t) => [...t, { who: 'user', text: ask }]);
    setText(''); setBusy('Composing the dashboard…');
    let what = 'Composing the dashboard';
    try {
      const made = await draftDisplay({
        request: ask, spec: version?.spec || null, history, picked, beamline, catalog, files, lookup, format: dashboardFormat,
        ask: (body) => askDashboard(body, { signal: stop.signal, onProgress: (n) => setBusy(n ? `${what}… ${n.toLocaleString()} characters` : `${what}…`) }),
        onStep: ({ step, problems }) => { what = step === 'repair' ? `Correcting ${problems.length} problem${problems.length > 1 ? 's' : ''}` : 'Composing the dashboard'; setBusy(step === 'check' ? 'Checking devices and PVs…' : `${what}…`); },
      });
      if (stop.signal.aborted) return;
      if (!made.spec) { setTalk((t) => [...t, { who: 'ai', bad: true, text: [made.reply, 'No usable dashboard came back.', ...made.errors.slice(0, 5)].filter(Boolean).join(' ') }]); return; }
      const list = [...versions.slice(0, at + 1), { ...made, id: ++versionId }];
      setVersions(list); setAt(list.length - 1); setView('preview');
      setTalk((t) => [...t, { who: 'ai', text: made.reply || 'The dashboard is ready.' }]);
    } catch (e) {
      if (stop.signal.aborted) setTalk((t) => [...t, { who: 'ai', text: 'Stopped.' }]);
      else { setTalk((t) => [...t, { who: 'ai', bad: true, text: e.message }]); setText(ask); }
    } finally { run.current = null; setBusy(null); }
  };
  useEffect(() => () => run.current?.abort(), []);

  const save = useCallback((into) => {
    const widgets = version.widgets.map((w) => createWidget(w.type, w.config, w.layout));
    const dash = into ? { ...into, widgets } : { ...createDashboard(version.spec.title), widgets };
    updateDashboard(dash);
    openDashboard(dash.id);
    dialogs.toast(`Saved “${dash.name}”`);
    navigate({ pathname: '/dashboard', search: `?${new URLSearchParams([...params].filter(([k]) => k !== 'from'))}` });
  }, [version, updateDashboard, openDashboard, dialogs, navigate, params]);
  const replace = async () => {
    if (await dialogs.confirm({ title: `Replace “${original.name}”?`, message: 'Its widgets are replaced by those shown here, with their places and settings.', action: 'Replace', danger: true })) save(original);
  };

  const back = `?${new URLSearchParams([...params].filter(([k]) => k !== 'from'))}`;
  const off = status && !status.enabled ? status.reason : '';
  const idle = !version || version.saved || !!busy;
  return (
    <div className="opi-page">
      <div className="opi-bar-top">
        <Link className="ui-icon-btn" to={{ pathname: '/dashboard', search: back }} aria-label="Back to dashboards" title="Back to dashboards"><ArrowLeft size={16} /></Link>
        <h1 className="opib-title">{version ? version.spec.title : 'New dashboard with AI'}</h1>
        {version && (
          <>
            <button type="button" className="ui-icon-btn" aria-label="Previous version" title="Previous version" disabled={at <= 0 || !!busy} onClick={() => setAt(at - 1)}><Undo2 size={16} /></button>
            <span className="opib-count">Version {at + 1} of {versions.length}</span>
            <button type="button" className="ui-icon-btn" aria-label="Next version" title="Next version" disabled={at >= versions.length - 1 || !!busy} onClick={() => setAt(at + 1)}><Redo2 size={16} /></button>
            {original && <button type="button" className="bl-btn" disabled={idle} onClick={replace}>Replace the original</button>}
            <button type="button" className="bl-btn bl-btn--primary" disabled={idle} title={version.saved ? 'Nothing has changed yet' : undefined} onClick={() => save(null)}><Save size={14} aria-hidden="true" /> {original ? 'Save as a new one' : 'Save dashboard'}</button>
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
                    <p>{version ? 'Say what to change in this dashboard.' : 'Say what you want to see and control, in your own words. Name devices, kinds or zones.'}</p>
                    {!version && EXAMPLES.map((e) => <button key={e} type="button" className="ui-choice" onClick={() => setText(e)}>{e}</button>)}
                  </div>
                )}
                {talk.map((t, i) => <p key={i} className={`opib-said opib-said--${t.who}${t.bad ? ' opib-bad' : ''}`}>{t.text}</p>)}
                {busy && <p className="opib-said opib-said--ai" aria-busy="true"><Sparkles size={14} aria-hidden="true" /> {busy}</p>}
              </div>
              {catalog && <DevicePicker catalog={catalog} paths={NO_PATHS} picked={picked} onChange={setPicked} />}
              <form className="opib-ask" onSubmit={(e) => { e.preventDefault(); send(text); }}>
                <textarea className="search-input" rows={3} aria-label="Request" placeholder={version ? 'What should change?' : 'What do you want to see and control?'} value={text} maxLength={4000}
                  onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(text); } }} />
                <div className="opib-filters">
                  <AiModelSelect models={status?.models} />
                  {busy ? <button type="button" className="bl-btn" onClick={() => run.current?.abort()}><Square size={14} aria-hidden="true" /> Stop</button>
                    : <button type="submit" className="bl-btn bl-btn--primary" disabled={!text.trim() || !catalog || !status}><Send size={14} aria-hidden="true" /> {version ? 'Change it' : 'Make dashboard'}</button>}
                </div>
              </form>
            </>
          )}
        </section>
        <div className="opi-work">
          {version ? (
            <>
              <div className="opi-tabbar" role="tablist" aria-label="Result">
                {[['preview', 'Preview'], ['changes', 'Contents']].map(([id, label]) => <span key={id} className={`opi-tab${view === id ? ' opi-tab--on' : ''}`}><button type="button" role="tab" aria-selected={view === id} onClick={() => setView(id)}>{label}</button></span>)}
              </div>
              <Checks errors={version.errors} warnings={version.warnings} />
              {view === 'preview' ? <Preview version={version} client={client} /> : <Changes before={versions[at - 1]?.spec} after={version.spec} />}
            </>
          ) : <div className="opi-blank"><Sparkles size={28} aria-hidden="true" /><h2>The dashboard appears here</h2><p>You see it with live values before it is saved. The preview never writes PVs.</p></div>}
        </div>
      </div>
    </div>
  );
}
