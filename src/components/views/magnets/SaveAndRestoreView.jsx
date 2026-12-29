import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import {
  askSaveRestore, connectSaveAndRestore,
  createConfiguration, createFolder, deleteNodes, getChildren, getCompositeItems, getConfiguration, getNode, getRoot,
  getSaveAndRestoreUrl, getSaveAndRestoreUser, getSnapshotItems, isSaveAndRestoreLoggedIn,
  importMagnetRowsToConfiguration, importMagnetRowsToFolder,
  login, logoutSaveAndRestore, searchNodes, takeSnapshot, updateConfiguration, updateNode,
} from '../../../services/saveAndRestoreApi.js';
import { may } from '../../../services/oidc.js';
import { useAuth } from '../../../context/AuthContext.jsx';
import { useDialogs } from '../../ui/Dialogs.jsx';
import SnapshotPanel from '../../saverestore/SnapshotPanel.jsx';
import { parseMagnetFile } from '../../../services/magnetProcedures.js';
import '../../../styles/opi.css';
import '../../../styles/softioc.css';
import '../../../styles/tools.css';
import { FilePicker, ProcedureFrame, StatusBox, useMagnets } from './MagnetParts.jsx';

const baseName = (fileName) => fileName.replace(/\.[^./\\]+$/, '');

const NODE_ICON = { FOLDER: '📁', CONFIGURATION: '🗂', SNAPSHOT: '📸', COMPOSITE_SNAPSHOT: '🗃' };

function formatDate(ms) {
  if (!ms) return '';
  try { return new Date(ms).toLocaleString(); } catch { return ''; }
}

/** Small inline "username / password / Login" form, or a "Logged in as X · Logout" line. */
function LoginBar({ user, onChange }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (user) {
    return (
      <div className="sar-login">
        <span>Logged in to save-and-restore as <strong>{user}</strong></span>
        <button type="button" className="mag-proc-btn" onClick={() => { logoutSaveAndRestore(); onChange(); }}>
          Logout
        </button>
      </div>
    );
  }

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await login(username, password);
      setPassword('');
      onChange();
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="sar-login" onSubmit={submit}>
      <span>Not logged in (read-only)</span>
      <input className="mag-proc-input" placeholder="username" autoComplete="username"
        value={username} onChange={(e) => setUsername(e.target.value)} />
      <input className="mag-proc-input" type="password" placeholder="password" autoComplete="current-password"
        value={password} onChange={(e) => setPassword(e.target.value)} />
      <button type="submit" className="mag-proc-btn" disabled={busy || !username || !password}>
        {busy ? 'Logging in...' : 'Login'}
      </button>
      {error && <span className="sar-login-error">{error}</span>}
    </form>
  );
}

/** New folder / new configuration form, shown under the currently open folder. */
function CreateForm({ kind, onCreate, onCancel }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [pvName, setPvName] = useState('');
  const [pvs, setPvs] = useState([]); // configuration only: [{ pvName, readbackPvName }]
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const addPv = () => {
    const trimmed = pvName.trim();
    if (!trimmed) return;
    setPvs((p) => [...p, { pvName: trimmed, readbackPvName: '' }]);
    setPvName('');
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError('');
    try {
      await onCreate(name.trim(), description.trim(), pvs);
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="sar-create" onSubmit={submit}>
      <div className="mag-proc-toolbar">
        <input className="mag-proc-input" placeholder="name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        <input className="mag-proc-input" style={{ flex: 1 }} placeholder="description (optional)"
          value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>
      {kind === 'CONFIGURATION' && (
        <>
          <div className="mag-proc-toolbar">
            <input className="mag-proc-input" style={{ flex: 1 }} placeholder="PV name, e.g. BTF:MAG:EEI:QUATB201:CURRENT_SP"
              value={pvName} onChange={(e) => setPvName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addPv(); } }} />
            <button type="button" className="mag-proc-btn" onClick={addPv}>Add PV</button>
          </div>
          {pvs.length > 0 && (
            <ul className="sar-pv-list">
              {pvs.map((p, i) => (
                <li key={p.pvName}>
                  <span>{p.pvName}</span>
                  <button type="button" className="mag-proc-btn mag-proc-btn--sm"
                    onClick={() => setPvs((cur) => cur.filter((_, j) => j !== i))}>Remove</button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {error && <div className="mag-proc-status mag-proc-status--error">{error}</div>}
      <div className="mag-proc-toolbar">
        <button type="submit" className="mag-proc-btn mag-proc-btn--primary" disabled={busy || !name.trim()}>
          {busy ? 'Creating...' : `Create ${kind === 'FOLDER' ? 'folder' : 'configuration'}`}
        </button>
        <button type="button" className="mag-proc-btn" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

/**
 * Import a magnet snapshot/dataset file (the same csv Save Snapshot produces, or a .dat
 * dataset) as a configuration + snapshot.
 *
 *   mode="folder"        creates a new CONFIGURATION under `targetFolder`, and a new
 *                         SNAPSHOT under it, reproducing `folderPath` first if given
 *                         (any segment that doesn't exist yet is created, mkdir -p style)
 *   mode="configuration"  merges the file's PVs into `configNode`'s existing PV list
 *                         (its own entries win on a clash) and adds a new SNAPSHOT to it
 */
function ImportFileForm({ mode, magnets, targetFolder, configNode, onImported, onCancel }) {
  const dialogs = useDialogs();
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState(null);
  const [skipped, setSkipped] = useState([]);
  const [folderPath, setFolderPath] = useState('');
  const [configName, setConfigName] = useState('');
  const [snapshotName, setSnapshotName] = useState('');
  const [snapshotComment, setSnapshotComment] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const loadFile = async (file) => {
    setError('');
    setRows(null);
    try {
      const { rows: parsed, skipped: skippedRows } = parseMagnetFile(file.name, await file.text(), magnets);
      if (!parsed.length) {
        setError(`No devices found in ${file.name}${skippedRows.length ? ` (${skippedRows.length} skipped)` : ''}`);
        return;
      }
      setFileName(file.name);
      setRows(parsed);
      setSkipped(skippedRows);
      setConfigName(baseName(file.name));
      setSnapshotName(baseName(file.name));
    } catch (err) {
      setError(`Cannot read ${file.name}: ${err.message || err}`);
    }
  };

  const ready = rows?.length && snapshotName.trim() && (mode === 'configuration' || configName.trim());

  const submit = async () => {
    const target = mode === 'folder'
      ? `"${configName.trim()}" under ${[targetFolder.name, ...folderPath.split('/').map((s) => s.trim()).filter(Boolean)].join(' / ')}`
      : `configuration "${configNode.name}"`;
    if (!await dialogs.confirm({ title: `Import ${rows.length} devices?`, message: `From "${fileName}" into ${target}. Nothing is written to the machine.`, action: 'Import' })) return;

    setBusy('Importing...');
    setError('');
    try {
      if (mode === 'folder') {
        await importMagnetRowsToFolder({
          folderId: targetFolder.id, folderPath, configName: configName.trim(),
          configDescription: `Imported from ${fileName}`, snapshotName: snapshotName.trim(),
          snapshotComment: snapshotComment.trim(), rows,
        });
      } else {
        await importMagnetRowsToConfiguration({
          configNode, snapshotName: snapshotName.trim(), snapshotComment: snapshotComment.trim(), rows,
        });
      }
      onImported(`Imported ${rows.length} devices from "${fileName}"${skipped.length ? ` (${skipped.length} skipped)` : ''}.`);
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="sar-create">
      <div className="mag-proc-toolbar">
        <FilePicker onFile={loadFile} disabled={!!busy} label="Choose snapshot / dataset..." />
        <span className="mag-proc-filename">{fileName || 'no file loaded'}</span>
      </div>
      {rows?.length > 0 && (
        <>
          <p className="mag-proc-empty">
            {rows.length} devices parsed{skipped.length ? `, ${skipped.length} skipped: ${skipped.slice(0, 5).join(', ')}${skipped.length > 5 ? ', ...' : ''}` : ''}
          </p>
          {mode === 'folder' && (
            <div className="mag-proc-toolbar">
              <label className="mag-proc-field" title="Extra sub-folders to create (or reuse) under the current folder before placing the configuration, e.g. Quads/2026">
                Sub-folder (optional)
                <input className="mag-proc-input" style={{ width: 180 }} placeholder={targetFolder.name}
                  value={folderPath} onChange={(e) => setFolderPath(e.target.value)} />
              </label>
              <label className="mag-proc-field">
                Configuration name
                <input className="mag-proc-input" value={configName} onChange={(e) => setConfigName(e.target.value)} />
              </label>
            </div>
          )}
          <div className="mag-proc-toolbar">
            <label className="mag-proc-field">
              Snapshot name
              <input className="mag-proc-input" value={snapshotName} onChange={(e) => setSnapshotName(e.target.value)} />
            </label>
            <label className="mag-proc-field">
              Comment
              <input className="mag-proc-input" style={{ flex: 1 }} placeholder="optional"
                value={snapshotComment} onChange={(e) => setSnapshotComment(e.target.value)} />
            </label>
          </div>
        </>
      )}
      {error && <div className="mag-proc-status mag-proc-status--error">{error}</div>}
      <div className="mag-proc-toolbar">
        <button type="button" className="mag-proc-btn mag-proc-btn--primary" disabled={!ready || !!busy} onClick={submit}>
          {busy || 'Import'}
        </button>
        <button type="button" className="mag-proc-btn" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

/** Right-pane editor for a CONFIGURATION: its PV list, plus "take a snapshot now". */
function ConfigurationPanel({ node, pvList, loggedIn, magnets, onSaved, onSnapshotTaken, onImported }) {
  const [rows, setRows] = useState(pvList);
  const [pvName, setPvName] = useState('');
  const [snapName, setSnapName] = useState('');
  const [snapComment, setSnapComment] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState(null);

  // pvList is a fresh array from every fetch (initial open, or a refresh after import/save
  // elsewhere), so this also picks up a switch to a different configuration.
  useEffect(() => { setRows(pvList); }, [pvList]);

  const addPv = () => {
    const trimmed = pvName.trim();
    if (!trimmed) return;
    setRows((r) => [...r, { pvName: trimmed, readbackPvName: '' }]);
    setPvName('');
  };

  const save = async () => {
    setBusy('Saving...');
    setMessage(null);
    try {
      await updateConfiguration(node, rows);
      setMessage({ tone: 'ok', text: 'Configuration saved.' });
      onSaved?.(rows);
    } catch (err) {
      setMessage({ tone: 'error', text: err.message || String(err) });
    } finally {
      setBusy('');
    }
  };

  const snapshot = async () => {
    if (!snapName.trim()) {
      setMessage({ tone: 'warn', text: 'Enter a name for the new snapshot.' });
      return;
    }
    setBusy('Capturing live values...');
    setMessage(null);
    try {
      const snap = await takeSnapshot(node.uniqueId, snapName.trim(), snapComment.trim());
      setSnapName('');
      setSnapComment('');
      setMessage({ tone: 'ok', text: `Snapshot "${snap.snapshotNode?.name}" saved.` });
      onSnapshotTaken?.();
    } catch (err) {
      setMessage({ tone: 'error', text: err.message || String(err) });
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="sar-panel">
      <h3>{NODE_ICON.CONFIGURATION} {node.name}</h3>
      {node.description && <p className="mag-proc-empty">{node.description}</p>}

      <table className="mag-proc-table">
        <thead><tr><th>PV name</th><th>Readback PV</th><th /></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td>{r.pvName}</td>
              <td>
                <input className="mag-proc-input" style={{ width: '100%' }} value={r.readbackPvName || ''}
                  disabled={!loggedIn}
                  onChange={(e) => setRows((cur) => cur.map((x, j) => (j === i ? { ...x, readbackPvName: e.target.value } : x)))} />
              </td>
              <td>
                <button type="button" className="mag-proc-btn mag-proc-btn--sm" disabled={!loggedIn}
                  onClick={() => setRows((cur) => cur.filter((_, j) => j !== i))}>Remove</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="mag-proc-toolbar">
        <input className="mag-proc-input" style={{ flex: 1 }} placeholder="add PV name..." value={pvName}
          disabled={!loggedIn} onChange={(e) => setPvName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addPv(); } }} />
        <button type="button" className="mag-proc-btn" disabled={!loggedIn} onClick={addPv}>Add PV</button>
        <button type="button" className="mag-proc-btn mag-proc-btn--primary" disabled={!loggedIn || !!busy} onClick={save}>
          Save configuration
        </button>
      </div>

      <h4>Take a snapshot now</h4>
      <p className="mag-proc-empty">Captures the live value of every PV above, read directly by save-and-restore.</p>
      <div className="mag-proc-toolbar">
        <input className="mag-proc-input" placeholder="snapshot name" value={snapName}
          disabled={!loggedIn} onChange={(e) => setSnapName(e.target.value)} />
        <input className="mag-proc-input" style={{ flex: 1 }} placeholder="comment (optional)" value={snapComment}
          disabled={!loggedIn} onChange={(e) => setSnapComment(e.target.value)} />
        <button type="button" className="mag-proc-btn mag-proc-btn--primary" disabled={!loggedIn || !!busy} onClick={snapshot}>
          Take snapshot
        </button>
      </div>

      <h4>Import from a file</h4>
      <p className="mag-proc-empty">
        Add the file's PVs to the list above (its own entries are kept on a clash) and save a new snapshot with the file's values.
      </p>
      {!importOpen ? (
        <button type="button" className="mag-proc-btn" disabled={!loggedIn} onClick={() => setImportOpen(true)}
          title={loggedIn ? '' : 'You cannot change this configuration'}>
          Import from file...
        </button>
      ) : (
        <ImportFileForm
          mode="configuration"
          magnets={magnets}
          configNode={node}
          onCancel={() => setImportOpen(false)}
          onImported={(text) => {
            setImportOpen(false);
            setMessage({ tone: 'ok', text });
            onImported?.();
          }}
        />
      )}

      <StatusBox message={message} busy={busy} />
    </div>
  );
}

/**
 * Save & Restore: folders, configurations (lists of PVs) and snapshots (their values at one moment).
 *
 * Where the backend has an account of its own, the dashboard login is enough, and a snapshot can be compared
 * with the machine and restored. Elsewhere reading works as before, and editing needs a save-and-restore login.
 */
export default function SaveAndRestoreView() {
  const url = getSaveAndRestoreUrl();
  const magnets = useMagnets();
  const dialogs = useDialogs();
  const { user: person, isAuthenticated } = useAuth();
  const [params, setParams] = useSearchParams();
  const [connection, setConnection] = useState(null);
  const [, forceUpdate] = useState(0); // re-render after login()/logoutSaveAndRestore() (module-level state)
  const own = Boolean(connection?.enabled);
  const canEdit = own ? may(person, 'config.edit') : isSaveAndRestoreLoggedIn();
  const mayRestore = own && may(person, 'pv.write');

  const [query, setQuery] = useState('');
  const [path, setPath] = useState([]); // [{ id, name, nodeType }], from the root folder
  const [results, setResults] = useState(null); // { nodes, words } | { found, reply } while a search is shown
  const [items, setItems] = useState(null);
  const [loading, setLoading] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(null); // 'FOLDER' | 'CONFIGURATION' | 'IMPORT' | null
  const [selected, setSelected] = useState(null); // { node, pvList } | { node, items }
  const [message, setMessage] = useState(null);

  const currentFolder = path[path.length - 1] || null;
  const crumb = (node) => ({ id: node.uniqueId, name: node.name, nodeType: node.nodeType });

  const withLoading = async (fn) => {
    setLoading(true);
    setError('');
    try {
      await fn();
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setLoading(false);
    }
  };

  const open = async (node) => {
    if (node.nodeType === 'CONFIGURATION') setSelected({ type: 'CONFIGURATION', node, pvList: await getConfiguration(node.uniqueId) });
    else setSelected({ type: 'SNAPSHOT', node, items: node.nodeType === 'SNAPSHOT' ? await getSnapshotItems(node.uniqueId) : await getCompositeItems(node.uniqueId) });
  };

  const linked = params.get('node');
  const first = useRef(linked);
  useEffect(() => {
    let current = true;
    connectSaveAndRestore().then((c) => {
      if (!current) return;
      setConnection(c);
      if (!c.enabled && !url) return;
      withLoading(async () => {
        const root = await getRoot();
        const children = await getChildren(root.uniqueId);
        if (!current) return;
        setPath([crumb(root)]);
        setItems(children);
        if (/^[A-Za-z0-9-]{1,64}$/.test(first.current || '')) { const node = await getNode(first.current); if (current && node.nodeType !== 'FOLDER') await open(node); }
      });
    });
    return () => { current = false; };
  }, [url, isAuthenticated]); // eslint-disable-line react-hooks/exhaustive-deps

  const point = (id) => setParams((p) => { if (id) p.set('node', id); else p.delete('node'); return p; }, { replace: true });

  const runSearch = (e) => {
    e?.preventDefault();
    const q = query.trim();
    if (!q) { setResults(null); return; }
    withLoading(async () => {
      setCreating(null);
      setResults({ nodes: await searchNodes(q.includes('*') ? q : `*${q}*`) });
    });
  };
  const askFind = async () => {
    setThinking(true);
    setError('');
    try { setCreating(null); setResults(await askSaveRestore({ task: 'find', request: query.trim() })); } catch (err) { setError(err.message); } finally { setThinking(false); }
  };

  const enter = async (node) => {
    const children = await getChildren(node.uniqueId);
    setResults(null);
    setPath((p) => [...(results ? p.slice(0, 1) : p), crumb(node)]);
    setItems(children);
  };

  const refreshCurrent = () => withLoading(async () => {
    if (currentFolder) setItems(await getChildren(currentFolder.id));
  });

  const goTo = (index) => withLoading(async () => {
    const target = path[index];
    setResults(null);
    setCreating(null);
    setPath(path.slice(0, index + 1));
    setItems(await getChildren(target.id));
  });

  // A configuration opens on the right, and its snapshots on the left.
  const click = (node) => withLoading(async () => {
    setCreating(null);
    if (node.nodeType === 'FOLDER') { await enter(node); return; }
    await open(node);
    point(node.uniqueId);
    if (node.nodeType === 'CONFIGURATION' && currentFolder?.id !== node.uniqueId) await enter(node);
  });

  const reopen = () => withLoading(async () => {
    if (selected) await open(await getNode(selected.node.uniqueId));
    if (currentFolder) setItems(await getChildren(currentFolder.id));
  });

  const create = async (kind, name, description, pvs) => {
    if (kind === 'FOLDER') await createFolder(currentFolder.id, name, description);
    else await createConfiguration(currentFolder.id, name, description, pvs);
    setCreating(null);
    await refreshCurrent();
  };

  const rename = async (node) => {
    const name = await dialogs.prompt({ title: `Rename “${node.name}”`, label: 'New name', value: node.name, action: 'Rename' });
    if (!name || name === node.name) return;
    withLoading(async () => {
      await updateNode({ ...node, name });
      await refreshCurrent();
    });
  };

  const remove = async (node) => {
    const inside = node.nodeType === 'SNAPSHOT' ? '' : ' Everything inside it is deleted too.';
    if (!await dialogs.confirm({ title: `Delete “${node.name}”?`, message: `This cannot be undone.${inside}`, action: 'Delete', danger: true })) return;
    withLoading(async () => {
      await deleteNodes([node.uniqueId]);
      if (selected?.node.uniqueId === node.uniqueId) { setSelected(null); point(null); }
      await refreshCurrent();
    });
  };

  if (connection && !own && !url) {
    return (
      <ProcedureFrame title="Save & Restore" subtitle="Keep the settings of the machine, compare them and put them back.">
        <p className="mag-proc-empty">save-and-restore is not configured for this beamline.</p>
      </ProcedureFrame>
    );
  }

  const list = results ? (results.nodes || (results.snapshots || []).map((s) => ({ ...s.node, why: s.why }))) : items;
  const editTitle = canEdit ? '' : own ? 'Needs the role config.edit' : 'Log in to change this';

  return (
    <ProcedureFrame
      title="Save & Restore"
      subtitle="Keep the settings of the machine as snapshots, compare them with what it has now, and put them back."
    >
      {connection && !own && <LoginBar user={getSaveAndRestoreUser()} onChange={() => forceUpdate((n) => n + 1)} />}
      <StatusBox message={message} />

      <div className="sar-manager">
        <div className="sar-manager-browse">
          <form className="mag-proc-toolbar" onSubmit={runSearch}>
            <input className="mag-proc-input" style={{ flex: 1, minWidth: 0 }} type="search" aria-label="Find a folder, configuration or snapshot"
              placeholder={connection?.ai?.enabled ? 'Name, or what you are looking for' : 'Find by name'} value={query}
              onChange={(e) => { setQuery(e.target.value); if (!e.target.value) setResults(null); }} />
            <button type="submit" className="mag-proc-btn">Search</button>
            {connection?.ai?.enabled && (
              <button type="button" className="mag-proc-btn" disabled={!query.trim() || thinking} onClick={askFind} title="The assistant reads names, dates and descriptions of the snapshots">
                <Sparkles size={13} aria-hidden="true" /> {thinking ? 'Looking…' : 'Ask'}
              </button>
            )}
          </form>

          {path.length > 0 && (
            <nav className="sar-breadcrumb" aria-label="Folder">
              {path.map((p, i) => (
                <span key={p.id}>
                  {i > 0 && <span className="sar-crumb-sep">/</span>}
                  <button type="button" className="sar-crumb" onClick={() => goTo(i)}>{i ? p.name : 'All'}</button>
                </span>
              ))}
              {results && <span><span className="sar-crumb-sep">/</span> Search</span>}
            </nav>
          )}

          {!results && currentFolder?.nodeType === 'FOLDER' && !creating && (
            <div className="mag-proc-toolbar">
              <button type="button" className="mag-proc-btn" disabled={!canEdit} onClick={() => setCreating('FOLDER')} title={editTitle}>
                + Folder
              </button>
              <button type="button" className="mag-proc-btn" disabled={!canEdit || path.length < 2} onClick={() => setCreating('CONFIGURATION')}
                title={editTitle || (path.length < 2 ? 'Open a folder first' : '')}>
                + Configuration
              </button>
              <button type="button" className="mag-proc-btn" disabled={!canEdit || path.length < 2} onClick={() => setCreating('IMPORT')}
                title={editTitle || (path.length < 2 ? 'Open a folder first' : '')}>
                Import from file...
              </button>
            </div>
          )}
          {(creating === 'FOLDER' || creating === 'CONFIGURATION') && (
            <CreateForm
              kind={creating}
              onCreate={(name, description, pvs) => create(creating, name, description, pvs)}
              onCancel={() => setCreating(null)}
            />
          )}
          {creating === 'IMPORT' && (
            <ImportFileForm
              mode="folder"
              magnets={magnets}
              targetFolder={currentFolder}
              onCancel={() => setCreating(null)}
              onImported={(text) => {
                setCreating(null);
                setMessage({ tone: 'ok', text });
                refreshCurrent();
              }}
            />
          )}

          {error && <div className="mag-proc-status mag-proc-status--error" role="alert">{error}</div>}
          {loading && <div className="mag-proc-status mag-proc-status--info">Loading...</div>}
          {results?.reply && <p className="snp-remark">{results.reply}</p>}

          {list && (
            list.length === 0 ? (
              <p className="mag-proc-empty">{results ? 'Nothing found.' : currentFolder?.nodeType === 'CONFIGURATION' ? 'No snapshot yet: take one on the right.' : 'This folder is empty.'}</p>
            ) : (
              <ul className="sar-node-list">
                {list.map((node) => (
                  <li key={node.uniqueId}>
                    <button
                      type="button"
                      className={`sar-node ${selected?.node.uniqueId === node.uniqueId ? 'active' : ''}`}
                      onClick={() => click(node)}
                      title={node.description || ''}
                    >
                      <span className="sar-node-icon" aria-hidden="true">{NODE_ICON[node.nodeType] || '•'}</span>
                      <span className="sar-node-name">{node.name}{node.tags?.some((t) => t.name === 'golden') ? ' ★' : ''}</span>
                      <span className="sar-node-meta">{formatDate(node.lastModified)}</span>
                      {node.why && <span className="sar-node-why">{node.why}</span>}
                    </button>
                    {canEdit && (
                      <span className="sar-node-actions">
                        <button type="button" className="mag-proc-btn mag-proc-btn--sm" onClick={() => rename(node)}>Rename</button>
                        <button type="button" className="mag-proc-btn mag-proc-btn--sm" onClick={() => remove(node)}>Delete</button>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )
          )}
        </div>

        <div className="sar-manager-detail">
          {!selected && <p className="mag-proc-empty">Open a snapshot to compare it with the machine, or a configuration to see its PVs and take a new snapshot.</p>}
          {selected?.type === 'CONFIGURATION' && (
            <ConfigurationPanel
              key={selected.node.uniqueId}
              node={selected.node}
              pvList={selected.pvList}
              loggedIn={canEdit}
              magnets={magnets}
              onSaved={(pvList) => setSelected({ ...selected, pvList })}
              onSnapshotTaken={refreshCurrent}
              onImported={reopen}
            />
          )}
          {selected?.type === 'SNAPSHOT' && (
            <SnapshotPanel
              key={selected.node.uniqueId}
              node={selected.node}
              items={selected.items}
              connection={connection}
              canEdit={canEdit}
              mayRestore={mayRestore}
              onChanged={reopen}
            />
          )}
        </div>
      </div>
    </ProcedureFrame>
  );
}
