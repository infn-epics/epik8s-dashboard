import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Eraser, ExternalLink, LockKeyhole, LockKeyholeOpen, NotebookPen, Pause, Play, RefreshCw, RotateCcw, Sparkles } from 'lucide-react';
import yaml from 'js-yaml';
import { useAuth } from '../../context/AuthContext.jsx';
import { may } from '../../services/oidc.js';
import { useDialogs } from '../ui/Dialogs.jsx';
import AlarmMark from '../common/AlarmMark.jsx';
import { formatPv } from '../../opi/pvs.js';
import { getPodLogs, restartStatefulSet, syncApplication } from '../../services/k8sApi.js';
import { getChannelFinderUrl, getChannelsByPrefix } from '../../services/channelFinderApi.js';
import { pvWriteStatus, writePv } from '../../services/opiApi.js';
import { startEntry } from '../../services/logbookApi.js';
import { checkDescription } from '../../services/softiocApi.js';
import { KINDS, addressOf } from '../../softioc/inventory.js';
import { linksOf, readLogic } from '../../softioc/logic.js';
import LogicDiagram from './LogicDiagram.jsx';
import Bench from './Bench.jsx';
import { addressFor, useBench, useReadings } from './hooks.js';

const MAX_PVS = 200;

/** PVs with their live values. */
function PvTable({ hub, rows, caption }) {
  const read = useReadings(hub, rows.map((r) => r.pv));
  return (
    <table className="sio-table">
      <caption>{caption}</caption>
      <thead><tr><th scope="col">PV</th><th scope="col">Value</th>{rows.some((r) => r.role) && <th scope="col">Used</th>}</tr></thead>
      <tbody>
        {rows.map((r) => {
          const now = read(r.pv);
          return <tr key={`${r.pv}${r.role || ''}`}><td><code>{r.pv}</code></td><td className="sio-value"><AlarmMark severity={now.connected ? now.severity : 'UNDEFINED'} />{now.connected ? formatPv(now, { show_units: true }) : 'not connected'}</td>{r.role && <td>{r.role}</td>}</tr>;
        })}
      </tbody>
    </table>
  );
}

/** PVs of an IOC whose logic cannot be read here, as the channel directory lists them. */
function KnownPvs({ ioc, hub }) {
  const [found, setFound] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let on = true;
    setFound(null); setError('');
    if (!getChannelFinderUrl()) { setError('The channel directory (ChannelFinder) is not configured.'); return undefined; }
    const prefixes = [...new Set(ioc.devices.map((d) => d.prefix).filter(Boolean))];
    Promise.all(prefixes.map((p) => getChannelsByPrefix(`${p}:`, 0, MAX_PVS))).then((all) => on && setFound([...new Set(all.flatMap((a) => a.channels.map((c) => c.name)))].sort()), (e) => on && setError(e.message));
    return () => { on = false; };
  }, [ioc]);
  if (error) return <p className="opi-empty">{error}</p>;
  if (!found) return <p className="opi-empty">Looking up its PVs…</p>;
  if (!found.length) return <p className="opi-empty">The channel directory lists no PV starting with {ioc.devices.map((d) => `${d.prefix}:`).join(', ')}.</p>;
  return <PvTable hub={hub} caption={`${found.length > MAX_PVS ? `First ${MAX_PVS} of ${found.length}` : found.length} PVs`} rows={found.slice(0, MAX_PVS).map((pv) => ({ pv }))} />;
}

function Messages({ ioc, token }) {
  const [text, setText] = useState(null);
  const load = useCallback(() => getPodLogs(ioc.pod, token, { tailLines: 300 }).then((r) => setText(typeof r === 'string' ? r : r?.logs || ''), (e) => setText(`The messages cannot be read: ${e.message}`)), [ioc, token]);
  useEffect(() => { setText(null); load(); }, [load]);
  return (
    <div className="sio-pad">
      <button type="button" className="bl-btn" onClick={load}><RefreshCw size={14} aria-hidden="true" /> Read again</button>
      <pre className="sio-pre">{text === null ? 'Reading…' : text || 'No messages.'}</pre>
    </div>
  );
}

export default function SoftIocDetail({ ioc, state, hub, files, workshop, refresh }) {
  const { user, token } = useAuth();
  const dialogs = useDialogs();
  const [view, setView] = useState(null);
  const [control, setControl] = useState(false);
  const [source, setSource] = useState({ text: null, error: null });
  const [described, setDescribed] = useState(null);
  const bench = useBench();
  const { stop } = bench;
  const box = ioc.kind === 'box';

  useEffect(() => {
    let on = true;
    setSource({ text: null, error: null }); setDescribed(null); setControl(false); setView(null); stop();
    if (!box) return undefined;
    if (!ioc.here) { setSource({ text: null, error: `Its configuration is in another repository: ${ioc.repo}` }); return undefined; }
    if (!files) { setSource({ text: null, error: 'Its configuration is read through the dashboard backend, which is not configured.' }); return undefined; }
    files.text(`${ioc.folder}/config.yaml`).then((text) => on && setSource({ text, error: null }), (e) => on && setSource({ text: null, error: `${ioc.folder}/config.yaml cannot be read: ${e.message}` }));
    return () => { on = false; };
  }, [ioc, box, files, stop]);

  const { logic, problem } = useMemo(() => {
    if (!source.text) return { logic: null, problem: source.error };
    try { return { logic: readLogic(source.text), problem: null }; } catch (e) { return { logic: null, problem: `config.yaml cannot be read: ${e.message}` }; }
  }, [source]);

  // Its scenarios, if it has any, and what the workshop would leave out.
  const canTry = workshop?.workshop?.enabled;
  useEffect(() => {
    if (view !== 'try' || !canTry || !source.text || described) return undefined;
    let on = true;
    (async () => {
      const saved = await files.text(`${ioc.folder}/description.yaml`).then((t) => yaml.load(t), () => null);
      const made = await checkDescription(saved ? { description: saved } : { config: source.text, name: ioc.name });
      if (on) setDescribed({ body: saved ? { description: saved } : { config: source.text, name: ioc.name }, ...made, tests: made.tests || [] });
    })().catch((e) => on && setDescribed({ errors: [e.message], tests: [], lost: [] }));
    return () => { on = false; };
  }, [view, canTry, source, described, files, ioc]);

  const own = ioc.devices.filter((d) => d.prefix);
  const system = own.flatMap((d) => ['STATUS', 'MESSAGE', 'ENABLE'].map((n) => `${d.prefix}:${n}`));
  const read = useReadings(hub, [...system, ...(logic ? logic.pvs.flatMap((p) => [`${ioc.prefix}:${p.name}`, p.link]) : [])]);
  // What the soft IOC itself sees comes first; the linked PV stands in when the box does not answer.
  const readOwn = useCallback((name) => {
    const pv = logic?.pvs.find((p) => p.name === name);
    // A PV that is only written has no reading of its own: show the real one.
    if (pv?.writes && !pv.follows) return read(pv.link);
    const mine = read(`${ioc.prefix}:${name}`);
    // The box keeps the last value, or the default, of a PV it cannot reach. That must not look like a reading.
    if (mine.connected) return pv?.follows && !read(pv.link).connected ? { ...mine, severity: 'UNDEFINED', held: true } : mine;
    const link = pv?.follows && pv.link;
    return link ? read(link) : mine;
  }, [read, ioc, logic]);

  // Give the links a moment to connect before calling any of them silent.
  const [waited, setWaited] = useState(false);
  useEffect(() => { setWaited(false); const t = setTimeout(() => setWaited(true), 4000); return () => clearTimeout(t); }, [logic]);
  const links = logic ? [...new Set(logic.pvs.filter((p) => p.link).map((p) => p.link))] : [];
  const silent = waited ? links.filter((pv) => !read(pv).connected) : [];

  const enable = async () => {
    if (control) { setControl(false); return; }
    let status;
    try { status = await pvWriteStatus(); } catch (e) { dialogs.toast(`Control is not available: ${e.message}`, 'error'); return; }
    if (!status?.enabled) { dialogs.toast(`Control is not available: ${status?.reason || 'the backend does not accept writes'}`, 'warning'); return; }
    if (!may(user, 'pv.write')) { dialogs.toast('Your account may look at soft IOCs but not write PVs', 'warning'); return; }
    if (await dialogs.confirm({ title: 'Enable control?', message: `The buttons of ${ioc.name} will write to the control system. Every write is logged with your name.`, action: 'Enable control' })) setControl(true);
  };
  const navigate = useNavigate();
  /** Start a logbook entry with what this soft IOC shows now. */
  const note = () => {
    const lines = logic ? logic.pvs.slice(0, 40).map((p) => { const r = readOwn(p.name); return `| ${p.name} | ${r.connected ? String(formatPv(r)).replace(/\|/g, '\\|') : 'no answer'} |`; }) : [];
    const text = [`Soft IOC [${ioc.name}](${window.location.href}): ${state.text}${state.detail ? `, ${state.detail}` : ''}, ${new Date().toLocaleString()}.`, lines.length ? `| PV | Value |\n| --- | --- |\n${lines.join('\n')}` : ''].filter(Boolean).join('\n\n');
    navigate(startEntry({ title: `${ioc.name}: `, text, facts: `${ioc.description || ''}\n${text}` }));
  };
  const acts = logic ? linksOf(logic).writes : [];
  const write = async (device, name, value, question) => {
    const who = device.name || ioc.name;
    if (question && !await dialogs.confirm({ ...question, title: question.title.replace('%', who) })) return;
    try { await writePv(addressFor(hub, `${device.prefix}:${name}`), value); dialogs.toast(`${who}: ${name} written`); } catch (e) { dialogs.toast(`${name} was not written: ${e.message}`, 'error'); }
  };
  const manage = async (what) => {
    const restart = what === 'restart';
    const message = restart ? `It stops and starts again.${acts.length ? ` Meanwhile it does not act on ${acts.join(', ')}.` : ''}` : 'Argo CD applies what the repository says now. The soft IOC may start again.';
    if (!await dialogs.confirm({ title: `${restart ? 'Restart' : 'Apply the repository to'} ${ioc.name}?`, message, action: restart ? 'Restart' : 'Apply' })) return;
    try { await (restart ? restartStatefulSet(ioc.pod.replace(/-0$/, ''), token) : syncApplication(ioc.app, token)); dialogs.toast(restart ? `${ioc.name} is restarting` : `Argo CD is applying ${ioc.name}`); setTimeout(refresh, 2000); } catch (e) { dialogs.toast(e.message, 'error'); }
  };

  const tabs = box ? [['logic', 'Logic'], ['links', 'Connections'], ['try', 'Try it'], ['config', 'Configuration'], ['messages', 'Messages']]
    : [['pvs', 'PVs'], ['config', 'Configuration'], ['messages', 'Messages']];
  const at = view || tabs[0][0];
  const mayOperate = may(user, 'ioc.control');
  const address = addressOf(ioc.params) || [...new Set(ioc.devices.map(addressOf).filter(Boolean))].join(', ');
  const facts = [
    ['PVs', ioc.prefix && `${ioc.prefix}:…`], ['Group', ioc.group], ['Type', ioc.type], ['Talks to', address], ['Program', ioc.program || (ioc.kind === 'script' && ioc.folder)],
    ['Image', ioc.image], ['Declared in', ioc.files.join(', ')],
  ].filter(([, v]) => v);

  return (
    <article className="sio-detail">
      <header className="sio-head">
        <div className="sio-head-top">
          <h2>{ioc.name}</h2>
          <span className="sio-tag" title={KINDS[ioc.kind].about}>{KINDS[ioc.kind].label}</span>
          <span className="sio-state" title={state.detail || undefined}><AlarmMark severity={state.severity} />{state.text}{state.detail && <small>{state.detail}</small>}</span>
        </div>
        {ioc.description && <p>{ioc.description}</p>}
        <dl>{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        {!ioc.disabled && (
          <div className="sio-actions">
            {['box', 'device'].includes(ioc.kind) && <button type="button" className={`bl-btn opi-control${control ? ' opi-control--on' : ''}`} role="switch" aria-checked={control} onClick={enable}>{control ? <LockKeyholeOpen size={14} aria-hidden="true" /> : <LockKeyhole size={14} aria-hidden="true" />}{control ? 'Control enabled' : 'Enable control'}</button>}
            <button type="button" className="bl-btn" disabled={!mayOperate} title={mayOperate ? undefined : 'Needs the role ioc.control'} onClick={() => manage('restart')}><RotateCcw size={14} aria-hidden="true" /> Restart</button>
            <button type="button" className="bl-btn" disabled={!mayOperate} title={mayOperate ? 'Argo CD applies what the repository says' : 'Needs the role ioc.control'} onClick={() => manage('sync')}><RefreshCw size={14} aria-hidden="true" /> Apply repository</button>
            <button type="button" className="bl-btn" onClick={note}><NotebookPen size={14} aria-hidden="true" /> Write to the logbook</button>
            {(box || ioc.kind === 'procedure') && ioc.here && <Link className="bl-btn" to={{ pathname: '/softioc/new', search: `?${new URLSearchParams([...new URLSearchParams(window.location.search)].filter(([k]) => !['ioc', 'from', 'talk'].includes(k)).concat([['from', ioc.name]]))}` }}><Sparkles size={14} aria-hidden="true" /> Change it</Link>}
          </div>
        )}
        {ioc.kind !== 'script' && own.map((d) => {
          const status = read(`${d.prefix}:STATUS`);
          const on = read(`${d.prefix}:ENABLE`);
          const message = read(`${d.prefix}:MESSAGE`);
          if (!status.connected && !message.connected) return null;
          const running = Number(on.value) !== 0;
          return (
            <div className="sio-task" key={d.prefix}>
              {d.name && <b>{d.name}</b>}
              <span>{message.connected ? formatPv(message) : ''}</span>
              {control && on.connected && <button type="button" className="bl-btn" onClick={() => write(d, 'ENABLE', running ? 0 : 1, { title: running ? 'Pause %?' : 'Resume %?', message: running ? `It stops working out its rules until it is resumed.${acts.length ? ` It will not act on ${acts.join(', ')}.` : ''}` : `It starts again.${acts.length ? ` It may write ${acts.join(', ')} at once.` : ''}`, action: running ? 'Pause' : 'Resume', danger: running && acts.length > 0 })}>{running ? <Pause size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />} {running ? 'Pause' : 'Resume'}</button>}
              {control && <button type="button" className="bl-btn" onClick={() => write(d, 'CLEAR', 1, { title: 'Clear the latches of %?', message: 'Results that stay set go back to normal if their condition is over.', action: 'Clear' })}><Eraser size={14} aria-hidden="true" /> Clear</button>}
            </div>
          );
        })}
      </header>

      <div className="opi-tabbar" role="tablist" aria-label={ioc.name}>
        {tabs.map(([id, label]) => <span key={id} className={`opi-tab${at === id ? ' opi-tab--on' : ''}`}><button type="button" role="tab" aria-selected={at === id} onClick={() => setView(id)}>{label}</button></span>)}
      </div>
      <div className="sio-body">
        {box && ['logic', 'links', 'try'].includes(at) && !logic && <p className="opi-empty">{problem || 'Reading its configuration…'}</p>}
        {at === 'logic' && logic && (
          <>
            {silent.length > 0 && <p className="sio-remark sio-remark--bad" role="status"><b>{silent.length} of its {links.length} linked PVs do not answer.</b> It works with the last values it had, or with defaults: {silent.join(', ')}.</p>}
            {ioc.program && <p className="sio-remark">It also runs a program of its own, {ioc.program}, which may do more than is drawn here.</p>}
            {logic.mode === 'reactive' && <p className="sio-remark">It works out its rules only when a reading changes, so it does not act on a value that was already bad when it started.</p>}
            <LogicDiagram logic={logic} read={readOwn} />
          </>
        )}
        {at === 'links' && logic && <PvTable hub={hub} caption="PVs of other IOCs it is connected to" rows={logic.pvs.filter((p) => p.link).map((p) => ({ pv: p.link, role: `${p.follows ? 'read' : ''}${p.follows && p.writes ? ' and ' : ''}${p.writes ? 'written' : ''} as ${p.name}` }))} />}
        {at === 'try' && logic && (canTry && !described ? <p className="opi-empty">Preparing it…</p> : (
          <>
            {ioc.program && <p className="sio-remark">Only the rules of its config.yaml are tried here, not its program {ioc.program}.</p>}
            {described?.lost?.length > 0 && <p className="sio-remark">Left out: {described.lost.join('; ')}</p>}
            {described?.errors?.length ? <p className="opi-empty opib-bad">It cannot be tried: {described.errors.join('; ')}</p>
              : <Bench bench={bench} body={described?.body} logic={logic} tests={described?.tests || []} off={canTry ? may(user, 'config.edit') ? null : 'It needs the role config.edit.' : workshop?.workshop?.reason || 'Asking the backend…'} />}
          </>
        ))}
        {at === 'pvs' && <KnownPvs ioc={ioc} hub={hub} />}
        {at === 'messages' && <Messages ioc={ioc} token={token} />}
        {at === 'config' && (
          <div className="sio-pad">
            <h3>Entry in {ioc.files.at(-1) || 'the values file'}</h3>
            <pre className="sio-pre">{yaml.dump(ioc.entry, { lineWidth: 120 })}</pre>
            {box && source.text && <><h3>{ioc.folder}/config.yaml</h3><pre className="sio-pre">{source.text}</pre></>}
            {/^https?:/.test(ioc.repo) && ioc.folder && <a className="bl-btn" href={`${ioc.repo.replace(/\.git$/, '')}/-/tree/${ioc.branch || 'main'}/${ioc.folder}`.replace(/(github\.com\/.*)\/-\/tree/, '$1/tree')} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} aria-hidden="true" /> Open in the repository</a>}
          </div>
        )}
      </div>
    </article>
  );
}
