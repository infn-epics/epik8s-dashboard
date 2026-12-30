import { useState, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import { offerMenu } from '../../services/pageMenu.js';
import { useDashboard } from '../../context/DashboardContext.jsx';
import { importDashboard, exportAllDashboards } from '../../services/dashboardStorage.js';
import { generateId } from '../../models/dashboard.js';
import { useDialogs } from '../ui/Dialogs.jsx';
import Icon from '../common/Icon.jsx';
import AccountStatus, { AccountOffer } from '../common/AccountStatus.jsx';

/**
 * Sidebar — Grafana-like sidebar with dashboard list and navigation.
 *
 * Props:
 *  - collapsed: boolean
 *  - onToggle: () => void
 */
export default function Sidebar({ collapsed, onToggle }) {
  const { toast } = useDialogs();
  const navigate = useNavigate();
  const askAi = (from) => { const q = new URLSearchParams(window.location.search); if (from) q.set('from', from); navigate({ pathname: '/dashboard/ai', search: `?${q}` }); };
  const {
    dashboards,
    activeDashboard,
    openDashboard,
    addDashboard,
    removeDashboard,
    duplicateDashboard,
    refreshList,
    updateDashboard,
  } = useDashboard();

  const [renaming, setRenaming] = useState(null); // dashboard id
  const [renameValue, setRenameValue] = useState('');
  const fileRef = useRef(null);

  const handleNew = () => {
    addDashboard('New Dashboard');
  };

  const handleContextMenu = (e, dash) => offerMenu(e, { items: [
    { label: 'Rename', run: () => handleStartRename(dash.id, dash.name) },
    { label: 'Change with AI', run: () => askAi(dash.id) },
    { label: 'Duplicate', run: () => duplicateDashboard(dash.id) },
    { label: 'Delete', danger: true, run: () => removeDashboard(dash.id) },
  ] });

  const handleStartRename = (id, name) => {
    setRenaming(id);
    setRenameValue(name);
  };

  const handleConfirmRename = (id) => {
    if (renameValue.trim()) {
      const dash = dashboards.find((d) => d.id === id);
      if (dash) {
        updateDashboard({ ...dash, name: renameValue.trim() });
      }
    }
    setRenaming(null);
  };

  const handleImport = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      console.info('[DashboardImport] Starting import from sidebar:', file.name);
      const dash = await importDashboard(file);
      // Assign new id to avoid conflicts
      dash.id = generateId();
      updateDashboard(dash);
      refreshList();
      openDashboard(dash.id);
      const count = Array.isArray(dash.widgets) ? dash.widgets.length : 0;
      console.info('[DashboardImport] Imported dashboard:', { name: dash.name, id: dash.id, widgets: count });
      toast(`Imported “${dash.name}” (${count} widget${count === 1 ? '' : 's'})`);
    } catch (err) {
      console.error('[DashboardImport] Import failed:', err);
      toast(`Import failed: ${err.message}`, 'error');
    }
    e.target.value = '';
  };

  if (collapsed) {
    return (
      <aside className="sidebar sidebar--collapsed">
        <button className="sidebar-toggle" onClick={onToggle} title="Expand sidebar" aria-label="Expand sidebar">
          ▶
        </button>
        <div className="sidebar-icons">
          <button className="sidebar-icon-btn" onClick={handleNew} title="New dashboard">+</button>
        </div>
      </aside>
    );
  }

  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <span className="sidebar-title">Dashboards</span>
        <button className="sidebar-toggle" onClick={onToggle} title="Collapse sidebar" aria-label="Collapse sidebar">
          ◀
        </button>
      </div>

      <div className="sidebar-actions">
        <button className="sidebar-btn sidebar-btn--primary" onClick={handleNew}>
          + New Dashboard
        </button>
        <button className="sidebar-btn" onClick={() => askAi()} title="Describe what you want to see and control">
          <Sparkles size={14} aria-hidden="true" /> New with AI
        </button>
        <div className="sidebar-btn-group">
          <button className="sidebar-btn" onClick={() => fileRef.current?.click()} title="Import JSON">
            ⬆ Import
          </button>
          <button className="sidebar-btn" onClick={exportAllDashboards} title="Export all">
            ⬇ Export All
          </button>
        </div>
        <input ref={fileRef} type="file" accept=".json" style={{ display: 'none' }} onChange={handleImport} />
      </div>

      <AccountOffer />

      <div className="sidebar-list">
        {dashboards.length === 0 ? (
          <div className="sidebar-empty">
            No dashboards yet.<br />Click <strong>+ New Dashboard</strong> to create one.
          </div>
        ) : (
          dashboards.map((dash) => (
            <div
              key={dash.id}
              className={`sidebar-item ${activeDashboard?.id === dash.id ? 'active' : ''}`}
              onClick={() => openDashboard(dash.id)}
              onContextMenu={(e) => handleContextMenu(e, dash)}
            >
              <span className="sidebar-item-icon"><Icon name="chart" /></span>
              {renaming === dash.id ? (
                <input
                  className="sidebar-rename-input"
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleConfirmRename(dash.id);
                    if (e.key === 'Escape') setRenaming(null);
                  }}
                  onBlur={() => handleConfirmRename(dash.id)}
                  onClick={(e) => e.stopPropagation()}
                  autoFocus
                />
              ) : (
                <span className="sidebar-item-name">{dash.name}</span>
              )}
              <span className="sidebar-item-count">{dash.widgets.length}</span>
            </div>
          ))
        )}
      </div>

      <div className="sidebar-footer">
        <span className="sidebar-footer-text">
          {dashboards.length} dashboard{dashboards.length !== 1 ? 's' : ''}
        </span>
        <AccountStatus />
      </div>
    </aside>
  );
}
