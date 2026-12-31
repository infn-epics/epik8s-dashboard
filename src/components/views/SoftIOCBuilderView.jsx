/**
 * Soft IOCs and procedures made with AI, one step at a time: say what it should do, answer what the assistant asks,
 * read the plan and approve it, let its tests run, try it by hand, then open a merge request or take the project home.
 *
 * The model writes a description, not a program. epik8s-pyioc generates the soft IOC from it, and the tests run
 * the real thing in the workshop, which cannot reach the beamline. No test runs, and no correction is made after a
 * test, before a person says so. See src/softioc/draft.js.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, CircleAlert, CircleCheck, Download, ExternalLink, GitPullRequest, Puzzle, Redo2, Send, Sparkles, Square, TriangleAlert, Undo2 } from 'lucide-react';
import yaml from 'js-yaml';
import { useApp } from '../../context/AppContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { may } from '../../services/oidc.js';
import { useAccount } from '../../context/AccountContext.jsx';
import { Modal, useDialogs } from '../ui/Dialogs.jsx';
import DevicePicker from '../common/DevicePicker.jsx';
import AiModelSelect from '../common/AiModelSelect.jsx';
import Bench, { Tests } from '../softioc/Bench.jsx';
import LogicDiagram from '../softioc/LogicDiagram.jsx';
import ProcedureBench from '../softioc/ProcedureBench.jsx';
import ProcedurePlan from '../softioc/ProcedurePlan.jsx';
import Questions from '../softioc/Questions.jsx';
import { useBench } from '../softioc/hooks.js';
import { useSoftIocs } from '../softioc/useSoftIocs.js';
import { lineDiff } from '../../config/lineDiff.js';
import { createCatalog } from '../../opi/ai/catalog.js';
import { createLookup } from '../../opi/ai/lookup.js';
import { parseGitUrl, proposeFiles } from '../../services/gitApi.js';
import { readChat, saveChat } from '../../services/savedChats.js';
import { actOnBench, askSoftIoc, checkDescription, openBench } from '../../services/softiocApi.js';
import { assemble, behaviourOf, draftSoftIoc, failuresOf, problemsOf, runScenarios, testChanges } from '../../softioc/draft.js';
import { readLogic } from '../../softioc/logic.js';
import { filesOf, saveAs, suggestPrefix, targetFile, validName, validPrefix, zipOf } from '../../softioc/proposal.js';
import '../../styles/opi.css';
import '../../styles/softioc.css';

const EXAMPLES = [
  'Procedure: scan the current of a quadrupole, measure the beam size on a camera at each point, and find the smallest',
  'Interlock: when the pressure of a gauge stays above a limit for 5 seconds, latch an alarm and close a valve',
  'Average of the last 60 readings of a temperature, with an alarm when it drifts more than 2 degrees from a setting',
  'New device: a chiller on TCP port 4001 with temperature, setpoint, on/off and an overheat alarm',
];
const configOf = (files) => (files ? files['config.yaml'] || Object.entries(files).find(([p]) => /^src\/[^/]+\/config\.yaml$/.test(p))?.[1] : null);
/** What the parameters of a device IOC are when its entry does not set them. */
const defaultsOf = (d) => Object.fromEntries(Object.entries({ ...d.parameters, ...d.device_parameters }).map(([n, p]) => [n, p !== null && typeof p === 'object' ? p.default : p]));
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
let versionId = 0;

/** Where the version stands, and the one thing to decide now. */
function Checks({ version, before, approved, busy, canAsk, onApprove, onCorrect }) {
  const { errors, warnings, tests } = version;
  const bad = problemsOf(version);
  const what = version.kind === 'procedure' ? 'plan' : 'logic';
  const changed = testChanges(before?.description, version.description);
  const amount = (version.scenarios || version.description?.tests || []).length;
  const correct = canAsk && <button type="button" className="bl-btn" disabled={busy} onClick={onCorrect}><Sparkles size={14} aria-hidden="true" /> Let the AI correct it</button>;
  return (
    <div className="opib-checks">
      {!errors.length && !tests && amount > 0 && (
        <div className="sio-approve">
          <p>{approved ? `You have approved this ${what}. Its tests have not run since.` : `Read the ${what} below. Its ${count(amount, 'test')} run on simulated values once you approve it; nothing reaches the beamline.`}</p>
          <button type="button" className="bl-btn bl-btn--primary" disabled={busy} onClick={onApprove}><CircleCheck size={14} aria-hidden="true" /> {approved ? 'Run the tests' : `Approve the ${what} and run the tests`}</button>
        </div>
      )}
      {bad.length > 0 && <div className="sio-approve"><p>{errors.length ? 'epik8s-pyioc does not accept it yet.' : 'Not every test passed.'} {canAsk ? 'Let the AI correct it, or say yourself what to change.' : 'Correct it under “Description”.'}</p>{correct}</div>}
      {!bad.length && tests?.results.length > 0 && <p className="opib-ok"><CircleCheck size={14} aria-hidden="true" /> epik8s-pyioc accepts it, and {tests.results.length === 1 ? 'its test' : `all ${tests.results.length} tests`} passed on the running soft IOC.</p>}
      {!bad.length && !tests?.results.length && (tests || !amount) && <p><TriangleAlert size={14} className="opib-warn" aria-hidden="true" /> epik8s-pyioc accepts it, but no test has run.</p>}
      {changed.length > 0 && (
        <div className="sio-tests-changed"><p>Its tests are not the same as in the version before. Check that they still ask the right thing.</p><ul>{changed.map((c) => <li key={c}>{c}</li>)}</ul></div>
      )}
      {(bad.length > 0 || warnings.length > 0) && (
        <details key={version.id} open={bad.length > 0 || !approved}>
          <summary>{bad.length > 0 ? <CircleAlert size={14} className="opib-bad" aria-hidden="true" /> : <TriangleAlert size={14} className="opib-warn" aria-hidden="true" />} {[bad.length && `${bad.length} to correct`, warnings.length && `${warnings.length} to look at`].filter(Boolean).join(', ')}</summary>
          <ul>{[...bad, ...warnings].map((e) => <li key={e}>{e}</li>)}</ul>
        </details>
      )}
    </div>
  );
}

function Changes({ from, to }) {
  const { hunks } = from !== undefined && from !== to ? lineDiff(from, to) : { hunks: [] };
  return hunks.length > 0 && <details open><summary>Changed from the version before</summary><pre>{hunks.flatMap((h) => h.rows).map((r, i) => <span key={i} className={r.kind === '+' ? 'opib-add' : r.kind === '-' ? 'opib-del' : undefined}>{r.kind} {r.text}{'\n'}</span>)}</pre></details>;
}

/** The logic as text, without its tests: the differences a diagram does not show. */
const logicText = (v) => yaml.dump(JSON.parse(behaviourOf(v.description)), { lineWidth: 140, noRefs: true, flowLevel: 2 });

function Files({ files, before }) {
  const names = Object.keys(files);
  const first = names.find((n) => /config\.yaml$/.test(n)) || names[0];
  const [at, setAt] = useState(first);
  const name = files[at] === undefined ? first : at;
  return (
    <div className="sio-files">
      <ul aria-label="Files">{names.map((n) => <li key={n}><button type="button" aria-current={n === name || undefined} onClick={() => setAt(n)}>{n}</button></li>)}</ul>
      <div className="opib-lines">
        <Changes from={before?.[name]} to={files[name]} />
        <pre>{files[name]}</pre>
      </div>
    </div>
  );
}

function ProposeDialog({ version, existing, beamline, taken, target, onClose, onSend }) {
  const d = version.description;
  const [name, setName] = useState(existing?.name || String(d.name).replace(/_/g, '-'));
  const [prefix, setPrefix] = useState(existing?.prefix || suggestPrefix(beamline, d.devgroup, d.name));
  const [subject, setSubject] = useState(`${existing ? 'Change' : 'Add'} soft IOC ${existing?.name || d.name}`);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const wrong = existing ? null : !validName(name) ? 'The name needs lower case letters, digits and “-”, and starts with a letter.'
    : taken.some((s) => s.name.toLowerCase() === name) ? `There is already a soft IOC “${name}”.`
      : !validPrefix(prefix) ? 'The PV prefix has letters, digits, “_” and “-” between colons, 40 characters at most.'
        : taken.some((s) => s.prefix === prefix && s.kind !== 'device') ? `${prefix} is already the prefix of another soft IOC.` : null;
  const problems = version.errors.length + failuresOf(version.tests).length;
  const send = async (e) => {
    e.preventDefault(); setBusy(true); setError('');
    try { await onSend({ name, prefix, subject, notes }); } catch (err) { setError(err.message); setBusy(false); }
  };
  return (
    <Modal title="Open a merge request" onClose={onClose}>
      <form onSubmit={send}>
        <p className="ui-dialog-message">{existing ? `It changes ${existing.folder}/config.yaml on a new branch. Comments written in that file are not kept. Its program, start script and entry stay as they are.` : `It adds the soft IOC under config/softiocs and an entry to ${target?.path || 'the values file'}, on a new branch. Argo CD starts it once someone merges the request.`}</p>
        {problems > 0 && <p className="opib-bad">{count(problems, 'check')} {problems === 1 ? 'has' : 'have'} not passed. The reviewer will see {problems === 1 ? 'it' : 'them'} in the description.</p>}
        {!existing && <label className="ui-label">Name<input className="search-input ui-input" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={!validName(name)} /></label>}
        {!existing && <label className="ui-label">PV prefix<input className="search-input ui-input" value={prefix} onChange={(e) => setPrefix(e.target.value)} aria-invalid={!validPrefix(prefix)} /></label>}
        <label className="ui-label">Title<input className="search-input ui-input" value={subject} onChange={(e) => setSubject(e.target.value)} /></label>
        <label className="ui-label">Notes for the reviewer (optional)<textarea className="search-input ui-input" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
        {(wrong || error) && <p className="opib-bad" role="alert">{wrong || error}</p>}
        <div className="ui-dialog-footer">
          <button type="button" className="bl-btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="bl-btn bl-btn--primary" disabled={busy || Boolean(wrong) || !subject.trim()}>{busy ? 'Opening…' : 'Open merge request'}</button>
        </div>
      </form>
    </Modal>
  );
}

export default function SoftIOCBuilderView() {
  const { cameras } = useApp();
  const { user, token } = useAuth();
  const { mode, items } = useAccount();
  const dialogs = useDialogs();
  const [params, setParams] = useSearchParams();
  const from = params.get('from');
  const talkId = params.get('talk');
  const [opening, setOpening] = useState(talkId); // an earlier conversation to load
  const { config, repo, branch, list, files, hub, workshop, valueFiles } = useSoftIocs({ states: false });
  const beamline = config?.beamline || config?.namespace || '';
  const existing = useMemo(() => (from ? list.find((s) => s.name === from && ['box', 'procedure'].includes(s.kind)) || null : null), [from, list]);
  const lookup = useMemo(() => createLookup(hub), [hub]);

  const [catalog, setCatalog] = useState(null);
  const [problem, setProblem] = useState('');
  const [picked, setPicked] = useState([]);
  const [text, setText] = useState('');
  const [talk, setTalk] = useState([]);
  const [versions, setVersions] = useState([]);
  const [at, setAt] = useState(-1);
  const [view, setView] = useState('logic');
  const [busy, setBusy] = useState(null);
  const [progress, setProgress] = useState(null);
  const [asking, setAsking] = useState(false);
  const [sent, setSent] = useState(null);
  const run = useRef(null);
  const saved = useRef(null); // the conversation in the account: { id, rev, print }
  const loaded = useRef(null);
  const bench = useBench();
  const version = versions[at];
  const ready = workshop?.workshop?.enabled;

  useEffect(() => {
    if (!files || !config || !valueFiles.length) return undefined;
    let on = true;
    createCatalog({ files, config, cameras }).then((c) => on && setCatalog(c), (e) => on && setProblem(e.message));
    return () => { on = false; };
  }, [files, config, cameras, valueFiles]);

  // An earlier conversation, or a soft IOC that exists already, becomes the first version.
  useEffect(() => {
    const key = opening ? `talk ${opening}` : existing ? `ioc ${existing.id}` : null;
    if (!ready || !key || loaded.current === key || opening === saved.current?.id) return undefined;
    let on = true;
    setProblem('');
    (async () => {
      try {
        if (opening) {
          const old = await readChat(opening);
          if (!on) return;
          loaded.current = key;
          if (!old) { dialogs.toast('That conversation is no longer in your account', 'warning'); setOpening(null); return; }
          const { talk: said, versions: made, at: where, picked: devices } = old.data;
          saved.current = { id: opening, rev: old.rev, print: JSON.stringify([said, made.length, where]) };
          setTalk(said); setVersions(made.map((v) => ({ ...v, id: ++versionId }))); setAt(where); setPicked(devices || []);
          return;
        }
        const description = await files.text(`${existing.folder}/description.yaml`).then((t) => yaml.load(t), () => null);
        const body = description ? { description } : { config: await files.text(`${existing.folder}/config.yaml`), name: existing.name, about: existing.description, devgroup: existing.group };
        const made = await checkDescription(body);
        if (!on) return;
        loaded.current = key;
        const lost = [...(made.warnings || []), ...(made.lost || []).map((l) => `Not kept when you change it: ${l}`)];
        if (existing.program) lost.push(`Its program ${existing.program} is not changed and not tried here.`);
        setVersions([{ id: ++versionId, description: made.description, kind: made.kind || null, files: made.files || null, entry: made.entry || null, defaults: null, plan: made.plan || null, pvs: made.normalized?.pvs || null, scenarios: made.tests || null, errors: made.errors, warnings: lost, tests: null, log: [], saved: true }]);
        setAt(0);
      } catch (e) { if (on) setProblem(e.message); }
    })();
    return () => { on = false; };
  }, [ready, opening, existing, files, dialogs]);

  // Keep the conversation in the account after every answer, so that it can go on later or elsewhere.
  useEffect(() => {
    if (mode !== 'account' || busy || !versions.length || !talk.length) return undefined;
    const print = JSON.stringify([talk, versions.length, at]);
    if (print === saved.current?.print) return undefined;
    const timer = setTimeout(async () => {
      const first = Math.max(0, Math.min(at, versions.length - 20));
      const id = saved.current?.id || `softioc-${crypto.randomUUID()}`;
      try {
        const { rev } = await saveChat(id, { name: versions[at].description.name, from, talk, picked, versions: versions.slice(first).map(({ id: _id, log: _log, ...v }) => v), at: at - first }, saved.current?.rev ?? null);
        saved.current = { id, rev, print };
        if (talkId !== id) setParams((p) => { p.set('talk', id); return p; }, { replace: true });
      } catch (e) { dialogs.toast(`This conversation is not saved in your account: ${e.message}`, 'warning'); }
    }, 800);
    return () => clearTimeout(timer);
  }, [mode, busy, versions, talk, at, picked, from, talkId, setParams, dialogs]);
  const earlier = items.filter((i) => i.kind === 'chats' && i.id.startsWith('softioc-')).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 8);

  useEffect(() => () => run.current?.abort(), []);
  const { stop: stopBench, clear: clearBench } = bench;
  const show = useCallback((all, i) => { setVersions(all); setAt(i); clearBench(); }, [clearBench]);
  /** One long task at a time, with a button that stops it. */
  const work = async (fn) => {
    const stop = new AbortController();
    run.current = stop;
    stopBench();
    try { await fn(stop.signal); } catch (e) {
      setTalk((t) => [...t, stop.signal.aborted ? { who: 'ai', text: 'Stopped.' } : { who: 'ai', bad: true, text: e.message }]);
      return !stop.signal.aborted;
    } finally { run.current = null; setBusy(null); setProgress(null); }
    return false;
  };

  /** One turn of the conversation. `problems` are what the assistant must correct in the version on show. */
  const send = async (request, problems = []) => {
    const ask = request.trim();
    if (!ask || busy || !catalog) return;
    setTalk((t) => [...t, { who: 'user', text: ask }]);
    setText(''); setSent(null); setBusy('Thinking about it…');
    let what = 'Thinking about it';
    const failed = await work(async (signal) => {
      const made = await draftSoftIoc({
        request: ask, description: version?.description || null, problems, talk, picked, beamline, others: list.filter((s) => s.name !== from), catalog, lookup, signal,
        check: checkDescription,
        ask: (body) => askSoftIoc(body, { signal, onProgress: (n) => setBusy(n ? `${what}… ${n.toLocaleString()} characters` : `${what}…`) }),
        onStep: ({ step, problems: found }) => {
          if (step === 'check') { setBusy('Generating it with epik8s-pyioc and checking its PVs…'); return; }
          what = step === 'repair' ? `Correcting ${count(found.length, 'problem')}` : 'Thinking about it';
          setBusy(`${what}…`);
        },
      });
      if (signal.aborted) return;
      const answer = { who: 'ai', text: made.reply || (made.description ? 'The plan is ready.' : made.questions?.length ? 'I need to know a little more.' : 'The model did not write a soft IOC. Say more about what it should do.'), ...(made.questions?.length ? { questions: made.questions } : {}) };
      if (!made.description) { setTalk((t) => [...t, answer]); return; }
      const next = [...versions.slice(0, at + 1), { ...made, id: ++versionId }];
      show(next, next.length - 1);
      setView('logic');
      setTalk((t) => [...t, answer]);
    });
    if (failed) setText(ask);
  };

  /** The person approves the version on show: only now its tests run. */
  /** What nobody has approved does not run, not even by hand. One that the beamline already runs has been approved. */
  const approvedNow = Boolean(version) && versions.slice(0, at + 1).some((v) => v.approved && behaviourOf(v.description) === behaviourOf(version.description));
  const mayTry = approvedNow || Boolean(version?.saved) || !(version?.scenarios || version?.description?.tests || []).length;
  const test = () => {
    setBusy('Running it on simulated values…'); setView('tests');
    setVersions((all) => all.map((v) => (v.id === version.id ? { ...v, approved: true } : v)));
    return work(async (signal) => {
      const tests = await runScenarios(version.description, { scenarios: version.scenarios || undefined, bench: openBench, act: actOnBench, signal, onStep: (r) => setProgress([...r]) });
      setVersions((all) => all.map((v) => (v.id === version.id ? { ...v, tests, log: tests.log } : v)));
    });
  };

  /** Take a description edited by hand as a new version. */
  const edited = (yamlText) => {
    let description;
    try { description = yaml.load(yamlText); } catch (e) { dialogs.toast(`This is not YAML: ${e.message}`, 'error'); return Promise.resolve(); }
    setBusy('Checking your changes…');
    return work(async (signal) => {
      const made = await assemble(description, { check: checkDescription, lookup, request: yamlText, signal });
      const next = [...versions.slice(0, at + 1), { ...made, reply: '', id: ++versionId }];
      show(next, next.length - 1);
    });
  };

  const { logic, wrong } = useMemo(() => {
    const config_ = configOf(version?.files);
    if (!config_) return { logic: null, wrong: null };
    try { return { logic: readLogic(config_, defaultsOf(version.description)), wrong: null }; } catch (e) { return { logic: null, wrong: e.message }; }
  }, [version]);

  const gitRepo = parseGitUrl(repo);
  const target = targetFile(valueFiles);
  const mayPropose = version?.kind === 'procedure' ? 'Merge requests for procedures come later: download it for now' : version?.kind !== 'box' ? 'A device IOC is a project of its own: download it, complete its driver, and build its image' : !version.files ? 'epik8s-pyioc does not accept it yet'
    : !gitRepo ? 'The values file names no Git repository' : !token ? 'Log in to open a merge request' : !may(user, 'config.edit') ? 'Your account may not change the configuration'
      : !existing && !target ? 'The values files cannot be read' : version.saved ? 'Nothing has changed yet' : null;
  const propose = async ({ name, prefix, subject, notes }) => {
    const changes = filesOf({ version, name, prefix, repo, branch, defaults: config.softiocDefaults, existing, values: target });
    const requests = talk.filter((t) => t.who === 'user').map((t) => `- ${t.text}`);
    const failed = failuresOf(version.tests);
    const { url } = await proposeFiles(gitRepo, {
      files: changes, base: existing?.branch || branch, branch: `softioc/${name}-${new Date().toISOString().slice(0, 19).replace(/\D/g, '')}`, title: subject,
      description: [notes, `Soft IOC \`${name}\`, ${version.model ? `drafted with AI in the dashboard (${version.model})` : 'made in the dashboard'} and generated by epik8s-pyioc.`, requests.length ? `Requests:\n${requests.join('\n')}` : '',
        user && approvedNow ? `${user.name || 'The author'} approved its logic before the tests ran.` : '',
        version.errors.length ? `Checks not passed:\n${version.errors.map((e) => `- ${e}`).join('\n')}` : '',
        version.tests ? `Tests on simulated inputs: ${version.tests.results.filter((r) => r.state === 'passed').length} of ${version.tests.results.length} passed.${failed.length ? `\n${failed.map((e) => `- ${e}`).join('\n')}` : ''}` : 'No test has run.',
        version.warnings.length ? `To look at:\n${version.warnings.map((e) => `- ${e}`).join('\n')}` : ''].filter(Boolean).join('\n\n'),
    }, token);
    setAsking(false); setSent(url);
    dialogs.toast('Merge request opened');
  };
  const download = async () => { const name = String(version.description.name); saveAs(await zipOf(version.files, name), `${name}.zip`); };

  const back = `?${new URLSearchParams([...params].filter(([k]) => k !== 'from' && k !== 'talk').concat(from ? [['ioc', from]] : []))}`;
  const off = !files ? 'The assistant needs the dashboard backend.' : workshop && !ready ? workshop.workshop.reason
    : !may(user, 'config.edit') ? 'Your account may look at soft IOCs but not build them. It needs the role config.edit.' : problem || (from && list.length && !existing ? `There is no logic box “${from}”. Only those can be changed here.` : '');
  const mute = workshop && ready && !workshop.ai.enabled ? workshop.ai.reason : '';
  const procedure = version?.kind === 'procedure' && version.plan && version.pvs;
  const last = talk.at(-1);
  const tests = progress || version?.tests?.results || (version?.scenarios || version?.description?.tests || []).map((t) => ({ name: t.name, state: 'waiting', why: '' }));
  return (
    <div className="opi-page">
      <div className="opi-bar-top">
        <Link className="ui-icon-btn" to={{ pathname: '/softioc', search: back }} aria-label="Back to the soft IOCs" title="Back to the soft IOCs"><ArrowLeft size={16} /></Link>
        <h1 className="opib-title">{version ? version.description.name : from || 'New soft IOC'}{version?.kind === 'device' && <span className="sio-tag">Device IOC</span>}{version?.kind === 'procedure' && <span className="sio-tag">Procedure</span>}</h1>
        {version && (
          <>
            <button type="button" className="ui-icon-btn" aria-label="Previous version" title="Previous version" disabled={at <= 0 || !!busy} onClick={() => show(versions, at - 1)}><Undo2 size={16} /></button>
            <span className="opib-count">Version {at + 1} of {versions.length}</span>
            <button type="button" className="ui-icon-btn" aria-label="Next version" title="Next version" disabled={at >= versions.length - 1 || !!busy} onClick={() => show(versions, at + 1)}><Redo2 size={16} /></button>
            <button type="button" className="bl-btn" disabled={!version.files} onClick={download}><Download size={14} aria-hidden="true" /> Download</button>
            {sent ? <a className="bl-btn bl-btn--primary" href={sent} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} aria-hidden="true" /> See merge request</a>
              : <button type="button" className="bl-btn bl-btn--primary" disabled={Boolean(mayPropose) || !!busy} title={mayPropose || undefined} onClick={() => setAsking(true)}><GitPullRequest size={14} aria-hidden="true" /> Open merge request</button>}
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
                    <p>{version ? 'Say what to change in it.' : 'Say in your own words what you want: something that always watches, or a procedure that starts, does its steps and ends. The assistant asks what is missing, and nothing runs before you approve it.'}</p>
                    {!version && EXAMPLES.map((e) => <button key={e} type="button" className="ui-choice" onClick={() => setText(e)}>{e}</button>)}
                    {!version && earlier.length > 0 && (
                      <>
                        <h2 className="opib-earlier">Continue an earlier one</h2>
                        {earlier.map((i) => <button key={i.id} type="button" className="ui-choice" onClick={() => { setOpening(i.id); setParams((p) => { p.set('talk', i.id); return p; }); }}>{i.name || 'Soft IOC'}<small>{new Date(i.updatedAt).toLocaleString()}</small></button>)}
                      </>
                    )}
                  </div>
                )}
                {talk.map((t, i) => <p key={i} className={`opib-said opib-said--${t.who}${t.bad ? ' opib-bad' : ''}`}>{t.text}{t.questions && t !== last ? t.questions.map((q) => `\n• ${q.text}`).join('') : ''}</p>)}
                {!busy && !mute && last?.questions && <Questions key={talk.length} questions={last.questions} busy={!!busy} onSend={send} />}
                {busy && <p className="opib-said opib-said--ai" aria-busy="true"><Sparkles size={14} aria-hidden="true" /> {busy}</p>}
                {busy && view !== 'tests' && progress?.length > 0 && <Tests tests={progress} title="Tests" />}
              </div>
              {mute && <p className="opi-empty" role="status">{mute}. You can still write the description yourself, under “Description”.</p>}
              {!mute && catalog && <DevicePicker catalog={catalog} paths={[]} picked={picked} onChange={setPicked} />}
              <form className="opib-ask" onSubmit={(e) => { e.preventDefault(); send(text); }}>
                {!mute && <textarea className="search-input" rows={4} aria-label="Request" placeholder={version ? 'What should change?' : last?.questions ? 'Or say it in your own words' : 'What should it do?'} value={text} maxLength={4000}
                  onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(text); } }} />}
                <div className="opib-filters">
                  <AiModelSelect models={workshop?.ai?.models} />
                  {busy ? <button type="button" className="bl-btn" onClick={() => run.current?.abort()}><Square size={14} aria-hidden="true" /> Stop</button>
                    : !mute && <button type="submit" className="bl-btn bl-btn--primary" disabled={!text.trim() || !catalog || !ready}><Send size={14} aria-hidden="true" /> {version ? 'Change it' : 'Send'}</button>}
                </div>
              </form>
            </>
          )}
        </section>
        <div className="opi-work">
          {version ? (
            <>
              <div className="opi-tabbar" role="tablist" aria-label="Result">
                {[['logic', procedure ? 'Plan' : 'Logic'], ['tests', 'Tests'], ['try', 'Try it'], ['description', 'Description'], ['files', 'Files']].map(([id, label]) => <span key={id} className={`opi-tab${view === id ? ' opi-tab--on' : ''}`}><button type="button" role="tab" aria-selected={view === id} onClick={() => setView(id)}>{label}</button></span>)}
              </div>
              {!busy && <Checks version={version} before={versions[at - 1]} approved={approvedNow} busy={!!busy} canAsk={!mute && Boolean(catalog)} onApprove={test}
                onCorrect={() => send(version.errors.length ? 'Correct what epik8s-pyioc does not accept.' : 'Some tests failed. Correct it, and say what was wrong.', problemsOf(version))} />}
              <div className="sio-body">
                {['logic', 'try'].includes(view) && !logic && !procedure && <p className="opi-empty">{wrong || 'It appears here once epik8s-pyioc accepts the description.'}</p>}
                {view === 'logic' && procedure && <ProcedurePlan plan={version.plan} pvs={version.pvs} before={versions[at - 1]} />}
                {view === 'try' && (logic || procedure) && !mayTry && <p className="opi-empty">Read and approve the {procedure ? 'plan' : 'logic'} first. Then you can run it here on simulated values.</p>}
                {view === 'try' && procedure && mayTry && <ProcedureBench key={version.id} bench={bench} version={version} />}
                {view === 'logic' && logic && !procedure && <>{versions[at - 1]?.description && <div className="opib-lines sio-logic-changes"><Changes from={logicText(versions[at - 1])} to={logicText(version)} /></div>}<LogicDiagram logic={logic} /></>}
                {view === 'try' && logic && !procedure && mayTry && <Bench key={version.id} bench={bench} body={{ description: version.description }} logic={logic} tests={version.description.tests || []} />}
                {view === 'tests' && (
                  <div className="sio-pad">
                    {version.tests && <button type="button" className="bl-btn" disabled={!!busy || !version.files || !tests.length} onClick={test}>Run the tests again</button>}
                    {tests.length ? <Tests tests={tests} title={count(tests.length, 'test')} /> : <p className="opi-empty">It has no tests. Ask for them, or add them to the description.</p>}
                    {version.log?.length > 0 && <details className="sio-log"><summary>Messages of the soft IOC ({version.log.length})</summary><pre>{version.log.join('\n')}</pre></details>}
                  </div>
                )}
                {view === 'description' && <DescriptionEditor key={version.id} description={version.description} busy={!!busy} onUse={edited} />}
                {view === 'files' && (version.files ? <Files files={version.files} before={versions[at - 1]?.files} /> : <p className="opi-empty">No files yet: the description has errors.</p>)}
              </div>
            </>
          ) : mute && !off && !from ? <DescriptionEditor description={null} busy={!!busy} onUse={edited} />
            : <div className="opi-blank"><Puzzle size={28} aria-hidden="true" /><h2>{from && !off ? `Reading ${from}…` : 'The plan appears here'}</h2><p>You read it and approve it, then epik8s-pyioc tests it on simulated values. Nothing reaches the beamline until a merge request is accepted.</p></div>}
        </div>
      </div>
      {asking && <ProposeDialog version={version} existing={existing} beamline={beamline} taken={list} target={target} onClose={() => setAsking(false)} onSend={propose} />}
    </div>
  );
}

const STARTER = `name: my-interlock
description: What it does, in one sentence
devgroup: vac
interval: 1
parameters: {limit: 1.0e-7}
pvs:
  - {name: Pressure, type: float, unit: mbar, precision: 3, default: 1.0e-9, source: {link: "FULL:PV:NAME"}}
  - {name: Tripped, type: bool, source: soft, choices: [OK, TRIPPED], latch: true, alarm_on: MAJOR}
rule_defaults: {Tripped: 0}
rules:
  - {id: TOO_HIGH, condition: "Pressure > limit", tolerance: 5, outputs: {Tripped: 1}}
tests:
  - {name: normal, set: {Pressure: 2.0e-9}, expect: {Tripped: OK}, hold: 3}
  - {name: too high, set: {Pressure: 5.0e-7}, expect: {Tripped: TRIPPED}}
`;

function DescriptionEditor({ description, busy, onUse }) {
  const original = useMemo(() => (description ? yaml.dump(description, { lineWidth: 140, noRefs: true, flowLevel: 3 }) : STARTER), [description]);
  const [text, setText] = useState(original);
  return (
    <div className="sio-pad sio-editor">
      <p className="sio-note">What the soft IOC is generated from. You can change it by hand.</p>
      <textarea className="search-input" aria-label="Description" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
      <div className="opib-filters">
        {text !== original && <button type="button" className="bl-btn" onClick={() => setText(original)}>Undo changes</button>}
        <button type="button" className="bl-btn bl-btn--primary" disabled={busy || (description && text === original)} onClick={() => onUse(text)}>Check it</button>
      </div>
    </div>
  );
}
