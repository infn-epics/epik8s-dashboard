import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import yaml from 'js-yaml';
import { useApp } from '../../context/AppContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { parseGitUrl, getFile, commitFiles, listGitFolder } from '../../services/gitApi.js';
import { IOC_TEMPLATES, getTemplateKeys, resolveTemplate } from '../../models/iocTemplates.js';
import { applyForm, iocToForm, newIoc } from '../../models/iocForm.js';
import { uniqueCopyName } from '../../models/iocs.js';
import { mergeValues, readDeployed } from '../../config/beamlineFiles.js';
import { addEntry, removeEntry, setEntry } from '../../config/editValues.js';
import { entriesOf, iocToWrite, isChanged, keyAfter, openFile, reviewFiles, withText } from '../../config/entries.js';
import { lineDiff } from '../../config/lineDiff.js';
import { Modal, useDialogs } from '../ui/Dialogs.jsx';
import Icon from '../common/Icon.jsx';

const FOLDERS = ['deploy/', ''];
const shortName = (path) => path.slice(path.lastIndexOf('/') + 1).replace(/\.ya?ml$/, '');

/** Every deployed value file of the repository, ready to edit. */
async function openRepository(repo, branch, token) {
  const read = async (path) => {
    const f = await getFile(repo, path, branch, token);
    return { text: f.content, ref: f.sha || f.last_commit_id || null };
  };
  const list = (folder) => listGitFolder(repo, folder, branch, token);
  for (const dir of FOLDERS) {
    try {
      const found = await readDeployed({ dir, read, list });
      const deployed = new Set([...found.files.map((f) => f.path), ...found.missing]);
      const unused = (await list(dir)).filter((n) => /^values(-.*)?\.ya?ml$/.test(n) && !deployed.has(dir + n)).map((n) => dir + n);
      return { files: found.files.map(openFile), template: found.template, missing: found.missing, unused };
    } catch (e) {
      if (e.status !== 404) throw e;
    }
  }
  throw new Error('No values.yaml in this repository, neither in deploy/ nor at the top');
}

/**
 * BeamlineEditor — edit the IOCs and services of the beamline repository.
 *
 * The configuration may be split over several value files; which ones, and in which order they
 * count, comes from the repository itself. Every entry is written back to the file it is in,
 * and only its own lines change. All changed files go into one commit.
 */
export default function BeamlineEditor() {
  const { toast, confirm } = useDialogs();
  const { config } = useApp();
  const { token, isAuthenticated, user, hasRole, provider } = useAuth();

  const giturl = config?._giturl || config?.giturl;
  const repoInfo = useMemo(() => parseGitUrl(giturl), [giturl]);
  const branch = config?._gitbranch || config?.gitrev || 'main';

  const [repo, setRepo] = useState(null); // { template, missing, unused }
  const [files, setFiles] = useState([]);
  const [fetchError, setFetchError] = useState(null);
  const [fetching, setFetching] = useState(false);
  const [loads, setLoads] = useState(0);

  const [viewMode, setViewMode] = useState('visual'); // 'visual' | 'yaml'
  const [shown, setShown] = useState(null); // path of one file, or null for all
  const [showCommit, setShowCommit] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [commitError, setCommitError] = useState(null);

  const [editing, setEditing] = useState(null); // { section: 'ioc' | 'service', id }
  const [addingSection, setAddingSection] = useState(null); // 'ioc' | 'service' | null
  const [sidebarOpen, setSidebarOpen] = useState(true);

  const tokenRef = useRef(token); // renewed every few minutes with Keycloak: not a reason to load again
  tokenRef.current = token;

  const load = useCallback(async () => {
    if (!repoInfo || !tokenRef.current) return;
    setFetching(true);
    setFetchError(null);
    try {
      const { files: opened, ...rest } = await openRepository(repoInfo, branch, tokenRef.current);
      setFiles(opened);
      setRepo(rest);
      setLoads((n) => n + 1);
      setShown((p) => (opened.some((f) => f.path === p) ? p : null));
      setEditing(null);
      setAddingSection(null);
    } catch (err) {
      setFetchError(err.message);
    } finally {
      setFetching(false);
    }
  }, [repoInfo, branch]);

  useEffect(() => { if (isAuthenticated) load(); }, [isAuthenticated, load]);

  // ─── What the files say ───────────────────────────────────────
  const changed = files.filter(isChanged);
  const several = files.length > 1;
  const review = useMemo(() => reviewFiles(files), [files]);
  const iocs = useMemo(() => entriesOf(files, 'iocs'), [files]);
  const services = useMemo(() => entriesOf(files, 'services'), [files]);
  const merged = useMemo(() => files.reduce((all, f) => mergeValues(all, f.data), {}), [files]);
  const inView = (rows) => (shown ? rows.filter((r) => r.file === shown) : rows);
  const [iocsShown, servicesShown] = [inView(iocs), inView(services)];
  const edited = editing && (editing.section === 'ioc' ? iocs : services).find((r) => r.id === editing.id);
  const yamlFile = files.find((f) => f.path === shown) || files[0];
  const target = shown || files[0]?.path;
  const prefix = merged.namespace?.toUpperCase() || 'BEAMLINE';

  useEffect(() => {
    if (!changed.length) return undefined;
    const warn = (e) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [changed.length]);

  // ─── Changing them ────────────────────────────────────────────
  /** Run `edit` on the text of one file. False, with a message, when it cannot be done. */
  const change = (path, edit) => {
    const file = files.find((f) => f.path === path);
    try {
      const next = withText(file, edit(file.text));
      setFiles((all) => all.map((f) => (f.path === path ? next : f)));
      return true;
    } catch (err) {
      toast(err.message, 'error');
      return false;
    }
  };
  /** Files are merged by name: the same name in two files would become one IOC. */
  const isFree = (name, rows, kind) => {
    if (!name) { toast(`${kind === 'IOC' ? 'An IOC' : 'A service'} needs a name`, 'warning'); return false; }
    const other = rows.find((r) => r.key === name);
    if (other) toast(`There is already ${kind === 'IOC' ? 'an IOC' : 'a service'} “${name}” in ${shortName(other.file)}`, 'warning');
    return !other;
  };

  const updateIoc = (entry, data) => {
    const name = String(data.name ?? '').trim();
    const key = keyAfter(entry, name);
    if (key !== entry.key && !isFree(key, iocs, 'IOC')) return;
    if (change(entry.file, (t) => setEntry(t, 'iocs', entry.key, iocToWrite(entry, { ...data, name }), key))) setEditing(null);
  };
  const addIoc = (data, path) => {
    const name = String(data.name ?? '').trim();
    if (!isFree(name, iocs, 'IOC')) return false;
    if (!change(path, (t) => addEntry(t, 'iocs', name, { ...data, name }))) return false;
    setAddingSection(null);
    return true;
  };
  const cloneIoc = (entry) => {
    const name = uniqueCopyName(Object.fromEntries(iocs.map((r) => [r.key, true])), entry.key);
    const copy = iocToWrite(entry, { ...structuredClone(entry.data), name });
    if (change(entry.file, (t) => addEntry(t, 'iocs', name, copy, entry.key))) setEditing({ section: 'ioc', id: `${entry.file}#${name}` });
  };
  const updateService = (entry, data) => {
    if (change(entry.file, (t) => setEntry(t, 'services', entry.key, data))) setEditing(null);
  };
  const addService = (key, data, path = target) => {
    if (!isFree(key, services, 'service')) return false;
    if (!change(path, (t) => addEntry(t, 'services', key, data))) return false;
    setAddingSection(null);
    return true;
  };
  const remove = (section) => (entry) => {
    if (change(entry.file, (t) => removeEntry(t, section, entry.key))) setEditing(null);
  };

  const reload = async () => {
    if (changed.length && !await confirm({
      title: 'Discard your changes?', message: `${changed.map((f) => f.name).join(', ')} will be read again from the repository.`, action: 'Discard', danger: true,
    })) return;
    load();
  };

  // ─── Commit ───────────────────────────────────────────────────
  const mayCommit = hasRole(provider === 'keycloak' ? 'expert' : 'operator');
  const blocked = !changed.length ? 'Nothing has changed'
    : review.errors.length ? 'Correct the errors first'
      : !mayCommit ? 'Your account may not change the configuration' : '';

  const commit = async (message) => {
    setCommitting(true);
    setCommitError(null);
    try {
      for (const f of changed) {
        const now = await getFile(repoInfo, f.path, branch, token);
        if (now.content !== f.original) throw new Error(`${f.name} was changed in the repository since you opened it. Nothing was committed: note your changes, then reload.`);
      }
      await commitFiles(repoInfo, changed.map((f) => ({ path: f.path, content: f.text, ref: f.ref })), branch, message, token);
      setShowCommit(false);
      toast(`Committed ${changed.map((f) => f.name).join(', ')}`, 'success');
      await load();
    } catch (err) {
      const refused = provider === 'keycloak' && /commit failed \((401|403|404)\)/.test(err.message);
      setCommitError(refused ? 'The repository refused the commit: this backend has no Git token that may write (gitTokenSecret in the chart).' : err.message);
    } finally {
      setCommitting(false);
    }
  };

  // ─── Render ──────────────────────────────────────────────────
  const fileOf = several ? (entry) => shortName(entry.file) : () => null;
  return (
    <div className="bl-editor">
      <div className="bl-editor-header">
        <h3 className="bl-editor-title"><Icon name="note" /> Beamline Configuration Editor</h3>
        {repoInfo && <span className="bl-editor-repo"><Icon name="git" /> {repoInfo.projectPath} ({branch})</span>}
      </div>

      {!repoInfo ? (
        <div className="bl-editor-notice">
          No git repository URL found in configuration (<code>giturl</code>).
        </div>
      ) : isAuthenticated ? (
        <div className="bl-editor-pat-bar">
          <span className="bl-editor-auth-status">
            <Icon name="check" /> Authenticated as <strong>{user?.name}</strong> (@{user?.login})
          </span>
          {!files.length && (
            <button className="bl-btn bl-btn--primary bl-btn--sm" onClick={load} disabled={fetching}>
              {fetching ? '⟳ Loading…' : <><Icon name="refresh" /> Fetch</>}
            </button>
          )}
          {fetchError && <span className="bl-editor-error" role="alert">{fetchError}</span>}
        </div>
      ) : (
        <div className="bl-editor-pat-bar">
          <span className="bl-editor-hint">
            <Icon name="key" /> Please log in under <a href="#/settings">Settings → Authentication</a> to edit
          </span>
        </div>
      )}

      {files.length > 0 && (
        <>
          <ValidationBar review={review} changed={changed} repo={repo} several={several} />

          <div className="bl-editor-toolbar">
            <div className="toolbar-toggle-group">
              <button className={`toolbar-btn ${viewMode === 'visual' ? 'active' : ''}`} aria-pressed={viewMode === 'visual'} onClick={() => setViewMode('visual')}>
                <Icon name="list" /> Visual
              </button>
              <button className={`toolbar-btn ${viewMode === 'yaml' ? 'active' : ''}`} aria-pressed={viewMode === 'yaml'} onClick={() => { setViewMode('yaml'); setEditing(null); }}>
                <Icon name="file" /> YAML
              </button>
            </div>
            <div className="bl-editor-toolbar-actions">
              <button className="bl-btn" onClick={reload} disabled={fetching}>↻ Reload</button>
              <button className="bl-btn bl-btn--primary" onClick={() => { setCommitError(null); setShowCommit(true); }} disabled={!!blocked} title={blocked}>
                <Icon name="save" /> Review &amp; commit{changed.length > 1 ? ` (${changed.length} files)` : ''}
              </button>
            </div>
          </div>

          {several && (
            <div className="bl-files" role="group" aria-label="Files">
              {viewMode === 'visual' && (
                <button className="bl-file" aria-pressed={!shown} onClick={() => { setShown(null); setEditing(null); }}>All files <span className="bl-file-count">{iocs.length}</span></button>
              )}
              {files.map((f) => (
                <button key={f.path} className="bl-file" title={f.path} aria-pressed={viewMode === 'yaml' ? f === yamlFile : f.path === shown} onClick={() => { setShown(f.path); setEditing(null); }}>
                  {isChanged(f) && <span className="bl-file-dot" role="img" aria-label="changed" />}
                  {shortName(f.path)}
                  {f.error ? <Icon name="warning" /> : <span className="bl-file-count">{iocs.filter((r) => r.file === f.path).length}</span>}
                </button>
              ))}
            </div>
          )}

          {viewMode === 'visual' ? (
            <div className="bl-editor-visual-layout">
              <div className="bl-editor-main">
                <section className="bl-section">
                  <div className="bl-section-header">
                    <h4 className="bl-section-title"><Icon name="plug" /> Services ({servicesShown.length})</h4>
                  </div>
                  {edited && editing.section === 'service' ? (
                    <ItemYamlEditor
                      key={edited.id}
                      initialData={edited.data}
                      onSave={(data) => updateService(edited, data)}
                      onCancel={() => setEditing(null)}
                      label={`Service: ${edited.key}${several ? ` · ${edited.file}` : ''}`}
                    />
                  ) : (
                    <div className="bl-chip-grid">
                      {servicesShown.map((r) => (
                        <ServiceChip key={r.id} name={r.key} data={r.data} file={fileOf(r)} onEdit={() => setEditing({ section: 'service', id: r.id })} onRemove={() => remove('services')(r)} />
                      ))}
                    </div>
                  )}
                  {addingSection === 'service' && (
                    <AddServiceForm onSave={addService} onCancel={() => setAddingSection(null)} />
                  )}
                </section>

                <section className="bl-section">
                  <div className="bl-section-header">
                    <h4 className="bl-section-title"><Icon name="settings" /> IOCs ({iocsShown.length})</h4>
                  </div>
                  {edited && editing.section === 'ioc' ? (
                    <IocForm
                      key={edited.id}
                      entry={edited}
                      several={several}
                      onSave={(data) => updateIoc(edited, data)}
                      onCancel={() => setEditing(null)}
                    />
                  ) : (
                    <IocTree entries={iocsShown} fileOf={fileOf} onEdit={(r) => setEditing({ section: 'ioc', id: r.id })} onClone={cloneIoc} onRemove={remove('iocs')} />
                  )}
                  {addingSection === 'ioc' && (
                    <AddIocForm beamlinePrefix={prefix} files={files} target={target} onSave={addIoc} onCancel={() => setAddingSection(null)} />
                  )}
                </section>
              </div>

              <TemplateSidebar
                open={sidebarOpen}
                onToggle={() => setSidebarOpen((s) => !s)}
                addingSection={addingSection}
                setAddingSection={setAddingSection}
                beamlinePrefix={prefix}
                files={files}
                target={target}
                onSaveIoc={addIoc}
                onSaveService={addService}
              />
            </div>
          ) : (
            <FileYamlEditor key={`${yamlFile.path}#${loads}`} file={yamlFile} onChange={(text) => change(yamlFile.path, () => text)} />
          )}
        </>
      )}

      {showCommit && (
        <CommitDialog
          changed={changed}
          where={`${repoInfo.projectPath}, branch ${branch}`}
          committing={committing}
          error={commitError}
          onCommit={commit}
          onClose={() => { if (!committing) setShowCommit(false); }}
          user={user}
        />
      )}
    </div>
  );
}

// ─── Commit dialog ──────────────────────────────────────────────────────

function CommitDialog({ changed, where, committing, error, onCommit, onClose, user }) {
  const suggestion = `Update ${changed.map((f) => f.name).join(', ')} via EPIK8s Dashboard (${user?.login || 'unknown'})`;
  const [message, setMessage] = useState('');
  const diffs = useMemo(() => changed.map((f) => ({ file: f, ...lineDiff(f.original, f.text) })), [changed.map((f) => f.text).join('\0')]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Modal
      title="Review and commit"
      onClose={onClose}
      wide
      footer={(
        <>
          <button className="bl-btn" onClick={onClose} disabled={committing}>Cancel</button>
          <button className="bl-btn bl-btn--primary" onClick={() => onCommit(message.trim() || suggestion)} disabled={committing}>
            {committing ? '⟳ Committing…' : <><Icon name="deploy" /> Commit</>}
          </button>
        </>
      )}
    >
      <p className="bl-commit-where"><Icon name="git" /> {where}. Argo CD deploys what is committed there.</p>
      {diffs.map(({ file, added, removed, hunks }) => (
        <details key={file.path} className="bl-diff" open={added + removed <= 200}>
          <summary><code>{file.path}</code> <span className="bl-diff-add">+{added}</span> <span className="bl-diff-del">−{removed}</span></summary>
          <div className="bl-diff-body" tabIndex={0}>
            {hunks.map((h) => (
              <div key={h.line} className="bl-diff-hunk">
                <div className="bl-diff-line">line {h.line}</div>
                {h.rows.map((r, i) => <div key={i} className={r.kind === '+' ? 'bl-diff-add' : r.kind === '-' ? 'bl-diff-del' : ''}>{r.kind} {r.text}</div>)}
              </div>
            ))}
          </div>
        </details>
      ))}
      <label className="settings-label" htmlFor="bl-commit-message">Commit message</label>
      <textarea id="bl-commit-message" className="bl-commit-msg" value={message} onChange={(e) => setMessage(e.target.value)} placeholder={suggestion} rows={2} />
      {error && <div className="bl-editor-flash bl-editor-flash--err" role="alert">{error}</div>}
    </Modal>
  );
}

// ─── Validation Bar ─────────────────────────────────────────────────────

function ValidationBar({ review, changed, repo, several }) {
  const { errors } = review;
  const notes = [
    ...review.warnings,
    ...(repo?.missing || []).map((p) => ({ file: null, text: `${p} is listed in ${repo.template} but does not exist` })),
    ...(repo?.unused || []).map((p) => ({ file: null, text: `${p} is not deployed: ${repo.template || 'the Application'} does not list it` })),
  ];
  const line = (e, i) => <li key={i}>{several && e.file ? <><code>{shortName(e.file)}</code> </> : null}{e.text}</li>;
  return (
    <>
      {errors.length > 0 ? (
        <div className="bl-validation bl-validation--err" role="alert">
          <strong><Icon name="warning" /> {errors.length === 1 ? '1 error' : `${errors.length} errors`}</strong>
          <ul className="bl-validation-list">{errors.map(line)}</ul>
        </div>
      ) : (
        <div className="bl-validation bl-validation--ok">
          <Icon name="success" /> The configuration is valid{changed.length ? `. Not committed yet: ${changed.map((f) => f.name).join(', ')}` : ''}
        </div>
      )}
      {notes.length > 0 && (
        <details className="bl-notes">
          <summary>{notes.length === 1 ? '1 remark' : `${notes.length} remarks`}</summary>
          <ul className="bl-validation-list">{notes.map(line)}</ul>
        </details>
      )}
    </>
  );
}

/** Where a new entry goes, when there is a choice. */
function FileSelect({ files, value, onChange }) {
  if (files.length < 2) return null;
  return (
    <label className="bl-file-select">
      <span className="bl-tpl-field-label">Add to file</span>
      <select className="settings-input" value={value} onChange={(e) => onChange(e.target.value)}>
        {files.map((f) => <option key={f.path} value={f.path} disabled={!!f.error}>{f.path}</option>)}
      </select>
    </label>
  );
}

/** One file as text. Typing is not held up by the check of a long file. */
function FileYamlEditor({ file, onChange }) {
  const [text, setText] = useState(file.text);
  const latest = useRef({ text, onChange, file });
  latest.current = { text, onChange, file };
  useEffect(() => {
    if (text === file.text) return undefined;
    const t = setTimeout(() => latest.current.onChange(text), 400);
    return () => clearTimeout(t);
  }, [text]); // eslint-disable-line react-hooks/exhaustive-deps
  // Leaving the page within those 400 ms must not lose the last words.
  useEffect(() => () => { const l = latest.current; if (l.text !== l.file.text) l.onChange(l.text); }, []);
  return <SmartYamlEditor value={text} onChange={setText} errors={file.error ? [file.error] : []} />;
}

// ─── IOC form ───────────────────────────────────────────────────────────

function IocForm({ entry, several, onSave, onCancel }) {
  const { data } = entry;
  const tpl = resolveTemplate(data);
  const [mode, setMode] = useState(tpl ? 'form' : 'yaml');
  const [start] = useState(() => (tpl ? iocToForm(data, tpl) : null));
  const [formData, setFormData] = useState(start?.form || {});
  const [devices, setDevices] = useState(start?.devices || []);
  const others = entry.files.filter((f) => f !== entry.file);
  const label = `${data.name}${several ? ` · ${entry.file}` : ''}`;
  const shared = others.length > 0 && (
    <p className="bl-shared">
      <Icon name="file" /> Also written in {others.map(shortName).join(' and ')}. They are merged, and where they differ {shortName(entry.files.at(-1))} counts.
    </p>
  );

  if (mode === 'yaml') {
    return (
      <>
        {shared}
        <ItemYamlEditor
          initialData={tpl ? applyForm(data, tpl, formData, devices) : data}
          onSave={onSave}
          onCancel={onCancel}
          label={`IOC: ${label}`}
          extraActions={tpl ? <button className="bl-btn bl-btn--sm" onClick={() => setMode('form')}><Icon name="list" /> Form</button> : null}
        />
      </>
    );
  }
  return (
    <div className="bl-row bl-row--editing">
      <div className="bl-row-edit-header">
        <span className="bl-row-edit-label"><Icon name={tpl.icon} /> {label}</span>
        <div className="bl-row-edit-actions">
          <button className="bl-btn bl-btn--sm" onClick={() => setMode('yaml')}><Icon name="file" /> YAML</button>
          <button className="bl-btn bl-btn--sm bl-btn--primary" onClick={() => onSave(applyForm(data, tpl, formData, devices))}><Icon name="check" /> Save</button>
          <button className="bl-btn bl-btn--sm" onClick={onCancel}><Icon name="close" /> Cancel</button>
        </div>
      </div>
      {shared}
      <IocFormFields tplDef={tpl} formData={formData} setFormData={setFormData} devices={devices} setDevices={setDevices} />
    </div>
  );
}

// ─── Service Chip (compact) ─────────────────────────────────────────────

function ServiceChip({ name, data, file, onEdit, onRemove }) {
  const { confirm } = useDialogs();
  return (
    <div className="bl-chip" title={data.asset || name}>
      <span className="bl-chip-icon"><Icon name="plug" /></span>
      <span className="bl-chip-name">{name}</span>
      {file && <span className="bl-chip-tag">{file}</span>}
      {data.enable_ingress && <span className="bl-chip-tag">ingress</span>}
      {data.autosync && <span className="bl-chip-tag bl-chip-tag--sync">sync</span>}
      <button className="bl-chip-action" onClick={onEdit} title="Edit" aria-label={`Edit ${name}`}><Icon name="edit" /></button>
      <button className="bl-chip-action bl-chip-action--danger" onClick={async () => { if (await confirm({ title: `Remove “${name}”?`, action: 'Remove', danger: true })) onRemove(); }} title="Remove" aria-label={`Remove ${name}`}><Icon name="close" /></button>
    </div>
  );
}

// ─── IOC Tree (hierarchical: template → devtype → iocs) ────────────────

function IocTree({ entries, fileOf, onEdit, onClone, onRemove }) {
  const [collapsed, setCollapsed] = useState({});
  const toggle = (key) => setCollapsed((p) => ({ ...p, [key]: !p[key] }));

  // Build hierarchy: template → devtype → entries
  const tree = useMemo(() => {
    const m = {};
    entries.forEach((entry) => {
      const ioc = entry.data;
      const tpl = ioc.template || 'custom';
      const dt = ioc.devtype || 'default';
      if (!m[tpl]) m[tpl] = {};
      if (!m[tpl][dt]) m[tpl][dt] = [];
      m[tpl][dt].push(entry);
    });
    return m;
  }, [entries]);

  return (
    <div className="bl-tree">
      {Object.entries(tree).map(([tpl, devtypes]) => {
        const tplDef = IOC_TEMPLATES[tpl];
        const icon = tplDef?.icon || 'package';
        const tplKey = `tpl:${tpl}`;
        const tplCount = Object.values(devtypes).reduce((s, arr) => s + arr.length, 0);
        const isTplCollapsed = collapsed[tplKey];
        return (
          <div key={tpl} className="bl-tree-group">
            <div className="bl-tree-header" onClick={() => toggle(tplKey)}>
              <span className="bl-tree-toggle">{isTplCollapsed ? '▸' : '▾'}</span>
              <span className="bl-tree-icon"><Icon name={icon} /></span>
              <span className="bl-tree-label">{tplDef?.label || tpl}</span>
              <span className="bl-tree-count">{tplCount}</span>
            </div>
            {!isTplCollapsed && Object.entries(devtypes).map(([dt, items]) => {
              const dtKey = `dt:${tpl}:${dt}`;
              const isDtCollapsed = collapsed[dtKey];
              const showDtLevel = Object.keys(devtypes).length > 1 || dt !== 'default';
              return (
                <div key={dt} className="bl-tree-subgroup">
                  {showDtLevel && (
                    <div className="bl-tree-subheader" onClick={() => toggle(dtKey)}>
                      <span className="bl-tree-toggle">{isDtCollapsed ? '▸' : '▾'}</span>
                      <span className="bl-tree-sublabel">{dt}</span>
                      <span className="bl-tree-count">{items.length}</span>
                    </div>
                  )}
                  {(!showDtLevel || !isDtCollapsed) && items.map((r) => (
                    <IocChip key={r.id} data={r.data} file={fileOf(r)} shared={r.files.length > 1} onEdit={() => onEdit(r)} onClone={() => onClone(r)} onRemove={() => onRemove(r)} />
                  ))}
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

// ─── IOC Chip (compact) ─────────────────────────────────────────────────

function IocChip({ data, file, shared, onEdit, onClone, onRemove }) {
  const { confirm } = useDialogs();
  const devCount = data.devices?.length || 0;
  const zones = Array.isArray(data.zones) ? data.zones : (data.zones ? [data.zones] : []);

  return (
    <div className="bl-ioc-chip" title={`${data.name} — ${devCount} device(s)`}>
      <span className="bl-ioc-chip-name">{data.name}</span>
      <span className="bl-ioc-chip-devs">{devCount}d</span>
      {zones.map((z) => <span key={z} className="bl-chip-tag bl-chip-tag--zone">{z}</span>)}
      {file && <span className={`bl-chip-tag${shared ? ' bl-chip-tag--shared' : ''}`} title={shared ? 'Written in several files' : undefined}>{file}</span>}
      <button className="bl-chip-action" onClick={onEdit} title="Edit" aria-label={`Edit ${data.name}`}><Icon name="edit" /></button>
      <button className="bl-chip-action" onClick={onClone} title="Clone" aria-label={`Clone ${data.name}`}><Icon name="list" /></button>
      <button className="bl-chip-action bl-chip-action--danger" onClick={async () => { if (await confirm({ title: `Remove IOC “${data.name}”${file ? ` from ${file}` : ''}?`, action: 'Remove', danger: true })) onRemove(); }} title="Remove" aria-label={`Remove ${data.name}`}><Icon name="close" /></button>
    </div>
  );
}

// ─── Smart YAML Editor (with line numbers, auto-indent, Tab) ────────────

function SmartYamlEditor({ value, onChange, errors }) {
  const taRef = useRef(null);
  const lineCount = value.split('\n').length;

  const handleKeyDown = (e) => {
    const ta = taRef.current;
    if (!ta) return;
    const { selectionStart, selectionEnd } = ta;

    // Tab → insert 2 spaces
    if (e.key === 'Tab') {
      e.preventDefault();
      const before = value.slice(0, selectionStart);
      const after = value.slice(selectionEnd);
      const newVal = before + '  ' + after;
      onChange(newVal);
      requestAnimationFrame(() => { ta.selectionStart = ta.selectionEnd = selectionStart + 2; });
      return;
    }

    // Enter → auto-indent (carry forward leading spaces of current line)
    if (e.key === 'Enter') {
      e.preventDefault();
      const before = value.slice(0, selectionStart);
      const after = value.slice(selectionEnd);
      const currentLine = before.split('\n').pop();
      const indent = currentLine.match(/^(\s*)/)[1];
      // If line ends with ':', add 2 extra spaces
      const extra = currentLine.trimEnd().endsWith(':') ? '  ' : '';
      const newVal = before + '\n' + indent + extra + after;
      const cursor = selectionStart + 1 + indent.length + extra.length;
      onChange(newVal);
      requestAnimationFrame(() => { ta.selectionStart = ta.selectionEnd = cursor; });
    }
  };

  return (
    <div className="bl-smart-yaml">
      <div className="bl-smart-yaml-gutter" aria-hidden>
        {Array.from({ length: lineCount }, (_, i) => (
          <div key={i} className="bl-smart-yaml-line-no">{i + 1}</div>
        ))}
      </div>
      <textarea
        ref={taRef}
        className="bl-smart-yaml-textarea"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={handleKeyDown}
        spellCheck={false}
      />
      {errors.length > 0 && (
        <div className="bl-smart-yaml-errors">
          {errors.map((e, i) => <div key={i} className="bl-smart-yaml-err">{e}</div>)}
        </div>
      )}
    </div>
  );
}

// ─── Template-aware IOC Form (inline YAML or structured) ────────────────

function IocFormFields({ tplDef, formData, setFormData, devices, setDevices }) {
  const updateField = (key, val) => setFormData((prev) => ({ ...prev, [key]: val }));
  const allFields = [...(tplDef.iocFields || []), ...(tplDef.iocExtras || [])];

  const addDevice = () => {
    const defaults = {};
    (tplDef.deviceFields || []).forEach((f) => {
      if (f.default !== undefined) defaults[f.key] = f.default;
    });
    setDevices((prev) => [...prev, defaults]);
  };

  const updateDevice = (idx, key, val) => {
    setDevices((prev) => {
      const next = prev.map((d, i) => i === idx ? { ...d, [key]: val } : d);
      return next;
    });
  };

  const removeDevice = (idx) => setDevices((prev) => prev.filter((_, i) => i !== idx));

  return (
    <>
      {/* IOC-level fields */}
      <div className="bl-tpl-fields">
        {allFields.map((f) => (
          <TemplateField key={f.key} def={f} value={formData[f.key]} onChange={(v) => updateField(f.key, v)} />
        ))}

        {/* Devtype selector */}
        {tplDef.devtypes.length > 1 && (
          <div className="bl-tpl-field">
            <label className="bl-tpl-field-label">Device Type</label>
            <select className="settings-input" value={formData._devtype || tplDef.defaultDevtype || ''} onChange={(e) => updateField('_devtype', e.target.value)}>
              {tplDef.devtypes.map((dt) => <option key={dt} value={dt}>{dt}</option>)}
            </select>
          </div>
        )}
      </div>

      {/* Devices */}
      <div className="bl-tpl-devices">
        <div className="bl-tpl-devices-header">
          <strong>Devices ({devices.length})</strong>
          <button className="bl-btn bl-btn--sm" onClick={addDevice}>+ Device</button>
        </div>
        {devices.map((dev, idx) => (
          <div key={idx} className="bl-tpl-device-row">
            <span className="bl-tpl-device-num">#{idx + 1}</span>
            <div className="bl-tpl-device-fields">
              {(tplDef.deviceFields || []).map((f) => (
                <TemplateField key={f.key} def={f} value={dev[f.key]} onChange={(v) => updateDevice(idx, f.key, v)} compact />
              ))}
            </div>
            <button className="bl-btn bl-btn--sm bl-btn--danger" onClick={() => removeDevice(idx)} title="Remove device"><Icon name="close" /></button>
          </div>
        ))}
      </div>
    </>
  );
}

/** Single field renderer for template forms */
function TemplateField({ def, value, onChange, compact }) {
  const { key, label, type, placeholder, options, help, required } = def;
  const val = value ?? def.default ?? '';

  const cls = compact ? 'bl-tpl-field bl-tpl-field--compact' : 'bl-tpl-field';

  if (type === 'boolean') {
    return (
      <label className={`${cls} bl-tpl-field--check`}>
        <input type="checkbox" checked={!!val} onChange={(e) => onChange(e.target.checked)} />
        <span>{label}</span>
      </label>
    );
  }

  if (type === 'select') {
    return (
      <div className={cls}>
        {!compact && <label className="bl-tpl-field-label">{label}{required && ' *'}</label>}
        <select className="settings-input" value={val} onChange={(e) => onChange(e.target.value)}>
          <option value="">—</option>
          {(options || []).map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
        {compact && <span className="bl-tpl-field-hint">{label}</span>}
      </div>
    );
  }

  if (type === 'textarea') {
    return (
      <div className={cls}>
        <label className="bl-tpl-field-label">{label}{required && ' *'}</label>
        <textarea
          className="bl-yaml-textarea bl-yaml-textarea--inline"
          value={String(val)}
          onChange={(e) => onChange(e.target.value)}
          rows={3}
          placeholder={placeholder}
          spellCheck={false}
        />
      </div>
    );
  }

  if (type === 'keyvalue') {
    const kvArr = Array.isArray(val) ? val : [];
    return (
      <div className={cls}>
        <label className="bl-tpl-field-label">{label}{required && ' *'}</label>
        <KeyValueEditor value={kvArr} onChange={onChange} />
      </div>
    );
  }

  // text / number
  return (
    <div className={cls}>
      {!compact && <label className="bl-tpl-field-label">{label}{required && ' *'}</label>}
      <input
        className="settings-input"
        type={type === 'number' ? 'number' : 'text'}
        value={val}
        onChange={(e) => onChange(type === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value)}
        placeholder={placeholder}
        required={required}
        step={type === 'number' ? 'any' : undefined}
      />
      {compact && <span className="bl-tpl-field-hint">{label}</span>}
      {help && !compact && <span className="bl-tpl-field-help">{help}</span>}
    </div>
  );
}

// ─── Item YAML Editor (inline, with smart editing) ──────────────────────

function ItemYamlEditor({ initialData, onSave, onCancel, label, extraActions }) {
  const [text, setText] = useState(() => yaml.dump(initialData, { lineWidth: 120, noRefs: true }));
  const [error, setError] = useState(null);
  const taRef = useRef(null);

  const handleKeyDown = (e) => {
    const ta = taRef.current;
    if (!ta) return;
    const { selectionStart, selectionEnd } = ta;

    if (e.key === 'Tab') {
      e.preventDefault();
      const before = text.slice(0, selectionStart);
      const after = text.slice(selectionEnd);
      const newVal = before + '  ' + after;
      setText(newVal);
      requestAnimationFrame(() => { ta.selectionStart = ta.selectionEnd = selectionStart + 2; });
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      const before = text.slice(0, selectionStart);
      const after = text.slice(selectionEnd);
      const currentLine = before.split('\n').pop();
      const indent = currentLine.match(/^(\s*)/)[1];
      const extra = currentLine.trimEnd().endsWith(':') ? '  ' : '';
      const listPrefix = currentLine.match(/^(\s*)-\s/) ? '- ' : '';
      const newVal = before + '\n' + indent + extra + listPrefix + after;
      const cursor = selectionStart + 1 + indent.length + extra.length + listPrefix.length;
      setText(newVal);
      requestAnimationFrame(() => { ta.selectionStart = ta.selectionEnd = cursor; });
    }
  };

  const handleSave = () => {
    try {
      const parsed = yaml.load(text);
      if (!parsed || typeof parsed !== 'object') {
        setError('Must be a YAML mapping');
        return;
      }
      setError(null);
      onSave(parsed);
    } catch (e) {
      setError(e.message);
    }
  };

  return (
    <div className="bl-row bl-row--editing">
      <div className="bl-row-edit-header">
        <span className="bl-row-edit-label">{label}</span>
        <div className="bl-row-edit-actions">
          {extraActions}
          <button className="bl-btn bl-btn--sm bl-btn--primary" onClick={handleSave}><Icon name="check" /> Save</button>
          <button className="bl-btn bl-btn--sm" onClick={onCancel}><Icon name="close" /> Cancel</button>
        </div>
      </div>
      {error && <div className="bl-editor-error">{error}</div>}
      <textarea
        ref={taRef}
        className="bl-yaml-textarea bl-yaml-textarea--inline"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={handleKeyDown}
        spellCheck={false}
        rows={Math.min(30, text.split('\n').length + 2)}
      />
    </div>
  );
}

// ─── Add IOC Form (template-aware wizard) ───────────────────────────────

function AddIocForm({ beamlinePrefix, files, target, onSave, onCancel }) {
  const [path, setPath] = useState(target);
  const [step, setStep] = useState('select'); // 'select' | 'configure' | 'yaml'
  const [selectedTpl, setSelectedTpl] = useState(null);
  const [formData, setFormData] = useState({});
  const [devices, setDevices] = useState([]);
  const [yamlText, setYamlText] = useState('');
  const [error, setError] = useState(null);

  const tplKeys = getTemplateKeys();

  const selectTemplate = (key) => {
    const tpl = IOC_TEMPLATES[key];
    setSelectedTpl(key);
    setFormData({
      name: '',
      iocprefix: `${beamlinePrefix}:`,
      zones: '',
      asset: '',
      _server: '',
      _port: '',
      _devtype: tpl.defaultDevtype || tpl.devtypes[0] || '',
    });
    setDevices([]);
    setStep('configure');
    setError(null);
  };

  const buildIocObject = () => newIoc(IOC_TEMPLATES[selectedTpl], formData, devices);

  const handleFormSave = () => {
    if (!formData.name?.trim()) { setError('IOC name is required'); return; }
    try {
      onSave(buildIocObject(), path);
    } catch (e) {
      setError(e.message);
    }
  };

  const handleYamlSave = () => {
    try {
      const parsed = yaml.load(yamlText);
      if (!parsed?.name) { setError('IOC must have a name field'); return; }
      onSave(parsed, path);
    } catch (e) { setError(e.message); }
  };

  const showYamlPreview = () => {
    try {
      const ioc = buildIocObject();
      setYamlText(yaml.dump(ioc, { lineWidth: 120, noRefs: true }));
      setStep('yaml');
    } catch (e) {
      setError(e.message);
    }
  };

  // ─── Template selector ─────────────────────────────────────
  if (step === 'select') {
    return (
      <div className="bl-row bl-row--editing">
        <div className="bl-row-edit-header">
          <span className="bl-row-edit-label">Add IOC — Select Template</span>
          <div className="bl-row-edit-actions">
            <button className="bl-btn bl-btn--sm" onClick={() => { setStep('yaml'); setYamlText('name: "my-ioc"\ntemplate: "motor"\ndevices: []'); }}>
              <Icon name="file" /> Raw YAML
            </button>
            <button className="bl-btn bl-btn--sm" onClick={onCancel}><Icon name="close" /> Cancel</button>
          </div>
        </div>
        <div className="bl-tpl-grid">
          {tplKeys.map((key) => {
            const t = IOC_TEMPLATES[key];
            return (
              <button key={key} className="bl-tpl-card" onClick={() => selectTemplate(key)}>
                <span className="bl-tpl-card-icon"><Icon name={t.icon} /></span>
                <span className="bl-tpl-card-label">{t.label}</span>
                <span className="bl-tpl-card-help">{t.devtypes.length} type(s)</span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  // ─── Raw YAML mode ─────────────────────────────────────────
  if (step === 'yaml') {
    return (
      <div className="bl-row bl-row--editing">
        <div className="bl-row-edit-header">
          <span className="bl-row-edit-label">Add IOC — YAML</span>
          <div className="bl-row-edit-actions">
            {selectedTpl && <button className="bl-btn bl-btn--sm" onClick={() => setStep('configure')}><Icon name="list" /> Form</button>}
            <button className="bl-btn bl-btn--sm" onClick={() => setStep('select')}>← Templates</button>
            <button className="bl-btn bl-btn--sm bl-btn--primary" onClick={handleYamlSave}><Icon name="check" /> Add</button>
            <button className="bl-btn bl-btn--sm" onClick={onCancel}><Icon name="close" /> Cancel</button>
          </div>
        </div>
        {error && <div className="bl-editor-error">{error}</div>}
        <FileSelect files={files} value={path} onChange={setPath} />
        <SmartYamlEditor
          value={yamlText}
          onChange={setYamlText}
          errors={(() => { try { yaml.load(yamlText); return []; } catch (e) { return [e.message]; } })()}
        />
      </div>
    );
  }

  // ─── Structured form mode ──────────────────────────────────
  const tplDef = IOC_TEMPLATES[selectedTpl];
  return (
    <div className="bl-row bl-row--editing">
      <div className="bl-row-edit-header">
        <span className="bl-row-edit-label"><Icon name={tplDef.icon} /> Add {tplDef.label} IOC</span>
        <div className="bl-row-edit-actions">
          <button className="bl-btn bl-btn--sm" onClick={() => setStep('select')}>← Templates</button>
          <button className="bl-btn bl-btn--sm" onClick={showYamlPreview}><Icon name="file" /> Preview YAML</button>
          <button className="bl-btn bl-btn--sm bl-btn--primary" onClick={handleFormSave}><Icon name="check" /> Add</button>
          <button className="bl-btn bl-btn--sm" onClick={onCancel}><Icon name="close" /> Cancel</button>
        </div>
      </div>
      {tplDef.help && <div className="bl-tpl-help">{tplDef.help}</div>}
      {error && <div className="bl-editor-error">{error}</div>}
      <FileSelect files={files} value={path} onChange={setPath} />
      <IocFormFields
        tplDef={tplDef}
        formData={formData}
        setFormData={setFormData}
        devices={devices}
        setDevices={setDevices}
      />
    </div>
  );
}

// ─── Add Service Form ───────────────────────────────────────────────────

function AddServiceForm({ onSave, onCancel }) {
  const [key, setKey] = useState('');
  const [useYaml, setUseYaml] = useState(false);
  const [yamlText, setYamlText] = useState('');
  const [error, setError] = useState(null);

  const handleSave = () => {
    if (useYaml) {
      try {
        const parsed = yaml.load(yamlText);
        if (!key.trim()) { setError('Service key is required'); return; }
        if (!parsed || typeof parsed !== 'object') { setError('Must be a YAML mapping'); return; }
        onSave(key.trim(), parsed);
      } catch (e) { setError(e.message); }
    } else {
      if (!key.trim()) { setError('Service key is required'); return; }
      onSave(key.trim(), { asset: '', enable_ingress: false, autosync: false });
    }
  };

  return (
    <div className="bl-row bl-row--editing">
      <div className="bl-row-edit-header">
        <span className="bl-row-edit-label">Add new Service</span>
        <div className="bl-row-edit-actions">
          <button className="bl-btn bl-btn--sm" onClick={() => setUseYaml((u) => !u)}>
            {useYaml ? <><Icon name="list" /> Form</> : <><Icon name="file" /> YAML</>}
          </button>
          <button className="bl-btn bl-btn--sm bl-btn--primary" onClick={handleSave}><Icon name="check" /> Add</button>
          <button className="bl-btn bl-btn--sm" onClick={onCancel}><Icon name="close" /> Cancel</button>
        </div>
      </div>
      {error && <div className="bl-editor-error">{error}</div>}
      <div className="settings-field">
        <label className="settings-label">Service key (e.g. archiver, pvws)</label>
        <input className="settings-input" value={key} onChange={(e) => setKey(e.target.value)} placeholder="my-service" />
      </div>
      {useYaml && (
        <textarea
          className="bl-yaml-textarea bl-yaml-textarea--inline"
          value={yamlText}
          onChange={(e) => setYamlText(e.target.value)}
          placeholder={'asset: "My Service"\nenable_ingress: true\nautosync: false'}
          spellCheck={false}
          rows={8}
        />
      )}
    </div>
  );
}

// ─── Key-Value Editor with +/- buttons ──────────────────────────────────

function KeyValueEditor({ value, onChange }) {
  const items = Array.isArray(value) ? value : [];

  const addItem = () => onChange([...items, { name: '', value: '' }]);
  const removeItem = (idx) => onChange(items.filter((_, i) => i !== idx));
  const updateItem = (idx, field, val) => {
    onChange(items.map((item, i) => i === idx ? { ...item, [field]: val } : item));
  };

  return (
    <div className="bl-kv-editor">
      {items.map((item, idx) => (
        <div key={idx} className="bl-kv-row">
          <input
            className="settings-input bl-kv-input"
            value={item.key ?? item.name ?? ''}
            onChange={(e) => updateItem(idx, 'key' in item ? 'key' : 'name', e.target.value)}
            placeholder="Name"
          />
          <input
            className="settings-input bl-kv-input"
            value={item.value ?? item.val ?? ''}
            onChange={(e) => updateItem(idx, 'value', e.target.value)}
            placeholder="Value"
          />
          <button className="bl-btn bl-btn--sm bl-btn--danger bl-kv-remove" onClick={() => removeItem(idx)} title="Remove">−</button>
        </div>
      ))}
      <button className="bl-btn bl-btn--sm bl-kv-add" onClick={addItem}>+ Add parameter</button>
    </div>
  );
}

// ─── Template Sidebar (vertical bar with IOC + service templates) ───────

const SERVICE_TEMPLATES = [
  { key: 'pvagateway', label: 'PVA Gateway', icon: 'web' },
  { key: 'gateway', label: 'CA Gateway', icon: 'link' },
  { key: 'archiver', label: 'Archiver', icon: 'save' },
  { key: 'pvws', label: 'PVWS', icon: 'signal' },
  { key: 'dbwr', label: 'Display Builder WR', icon: 'monitor' },
  { key: 'alarm', label: 'Alarm Server', icon: 'bell' },
  { key: 'console', label: 'IOC Console', icon: 'console' },
];

function TemplateSidebar({ open, onToggle, addingSection, setAddingSection, beamlinePrefix, files, target, onSaveIoc, onSaveService }) {
  const [path, setPath] = useState(target);
  useEffect(() => { setPath(target); }, [target]);
  const tplKeys = getTemplateKeys();
  const [activeTab, setActiveTab] = useState('ioc'); // 'ioc' | 'service'

  // For IOC add flow
  const [selectedTpl, setSelectedTpl] = useState(null);
  const [formData, setFormData] = useState({});
  const [devices, setDevices] = useState([]);
  const [error, setError] = useState(null);

  // For service add flow
  const [svcKey, setSvcKey] = useState('');
  const [svcError, setSvcError] = useState(null);

  const selectIocTemplate = (key) => {
    const tpl = IOC_TEMPLATES[key];
    setSelectedTpl(key);
    setFormData({
      name: '',
      iocprefix: `${beamlinePrefix}:`,
      zones: '',
      asset: '',
      _server: '',
      _port: '',
      _devtype: tpl.defaultDevtype || tpl.devtypes[0] || '',
    });
    setDevices([]);
    setError(null);
  };

  const handleSaveIoc = () => {
    if (!selectedTpl) return;
    const tpl = IOC_TEMPLATES[selectedTpl];
    if (!formData.name?.trim()) { setError('IOC name is required'); return; }
    try {
      if (!onSaveIoc(newIoc(tpl, formData, devices), path)) return;
      setSelectedTpl(null);
      setFormData({});
      setDevices([]);
    } catch (e) { setError(e.message); }
  };

  const handleAddService = (key) => {
    onSaveService(key, { charturl: '', enable_ingress: false, autosync: false });
  };

  const handleAddCustomService = () => {
    if (!svcKey.trim()) { setSvcError('Service key is required'); return; }
    onSaveService(svcKey.trim(), { charturl: '', enable_ingress: false, autosync: false });
    setSvcKey('');
    setSvcError(null);
  };

  if (!open) {
    return (
      <div className="bl-sidebar bl-sidebar--collapsed">
        <button className="bl-sidebar-toggle" onClick={onToggle} title="Open template panel">◀</button>
      </div>
    );
  }

  return (
    <div className="bl-sidebar">
      <div className="bl-sidebar-header">
        <span className="bl-sidebar-title">Templates</span>
        <button className="bl-sidebar-toggle" onClick={onToggle} title="Close template panel">▶</button>
      </div>

      {/* Tab toggle */}
      <div className="bl-sidebar-tabs">
        <button className={`bl-sidebar-tab ${activeTab === 'ioc' ? 'active' : ''}`} onClick={() => setActiveTab('ioc')}>
          <Icon name="settings" /> IOCs
        </button>
        <button className={`bl-sidebar-tab ${activeTab === 'service' ? 'active' : ''}`} onClick={() => setActiveTab('service')}>
          <Icon name="plug" /> Services
        </button>
      </div>

      <div className="bl-sidebar-content">
        {activeTab === 'ioc' && !selectedTpl && (
          <div className="bl-sidebar-list">
            {tplKeys.map((key) => {
              const t = IOC_TEMPLATES[key];
              return (
                <button key={key} className="bl-sidebar-item" onClick={() => selectIocTemplate(key)}>
                  <span className="bl-sidebar-item-icon"><Icon name={t.icon} /></span>
                  <span className="bl-sidebar-item-label">{t.label}</span>
                  <span className="bl-sidebar-item-count">{t.devtypes.length} type(s)</span>
                </button>
              );
            })}
          </div>
        )}

        {activeTab === 'ioc' && selectedTpl && (
          <div className="bl-sidebar-form">
            <div className="bl-sidebar-form-header">
              <button className="bl-btn bl-btn--sm" onClick={() => setSelectedTpl(null)}>← Back</button>
              <span><Icon name={IOC_TEMPLATES[selectedTpl].icon} /> {IOC_TEMPLATES[selectedTpl].label}</span>
            </div>
            {error && <div className="bl-editor-error">{error}</div>}
            <FileSelect files={files} value={path} onChange={setPath} />
            <IocFormFields
              tplDef={IOC_TEMPLATES[selectedTpl]}
              formData={formData}
              setFormData={setFormData}
              devices={devices}
              setDevices={setDevices}
            />
            <div className="bl-sidebar-form-actions">
              <button className="bl-btn bl-btn--sm" onClick={() => setSelectedTpl(null)}>Cancel</button>
              <button className="bl-btn bl-btn--sm bl-btn--primary" onClick={handleSaveIoc}><Icon name="check" /> Add IOC</button>
            </div>
          </div>
        )}

        {activeTab === 'service' && (
          <div className="bl-sidebar-list">
            {SERVICE_TEMPLATES.map((svc) => (
              <button key={svc.key} className="bl-sidebar-item" onClick={() => handleAddService(svc.key)}>
                <span className="bl-sidebar-item-icon"><Icon name={svc.icon} /></span>
                <span className="bl-sidebar-item-label">{svc.label}</span>
              </button>
            ))}
            <div className="bl-sidebar-custom-svc">
              <span className="bl-tpl-field-label">Custom service</span>
              <div className="bl-sidebar-custom-svc-row">
                <input
                  className="settings-input"
                  value={svcKey}
                  onChange={(e) => setSvcKey(e.target.value)}
                  placeholder="service-key"
                  onKeyDown={(e) => e.key === 'Enter' && handleAddCustomService()}
                />
                <button className="bl-btn bl-btn--sm bl-btn--primary" onClick={handleAddCustomService}>+</button>
              </div>
              {svcError && <div className="bl-editor-error">{svcError}</div>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
