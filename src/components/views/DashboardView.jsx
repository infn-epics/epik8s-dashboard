import { useState, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import { useDashboard } from '../../context/DashboardContext.jsx';
import { useApp } from '../../context/AppContext.jsx';
import { useGitStorage } from '../../hooks/useGitStorage.js';
import DashboardGrid from '../../components/layout/DashboardGrid.jsx';
import WidgetFrame from '../../widgets/WidgetFrame.jsx';
import WidgetConfigPanel from '../../widgets/WidgetConfigPanel.jsx';
import WidgetPicker from '../../widgets/WidgetPicker.jsx';
import { getWidgetComponent, getWidgetType } from '../../widgets/registry.js';
import { exportDashboard, importDashboard } from '../../services/dashboardStorage.js';
import { generateId } from '../../models/dashboard.js';
import { useDialogs } from '../ui/Dialogs.jsx';
import Icon from '../common/Icon.jsx';

/**
 * DashboardView — main dashboard editor/viewer.
 * Renders the active dashboard with drag/drop widgets,
 * add widget picker, configuration panel, and export/import.
 */
export default function DashboardView() {
  const { choose, prompt, toast } = useDialogs();
  const {
    activeDashboard,
    editMode, setEditMode,
    addWidget, updateWidget, updateWidgetConfig, removeWidget, updateLayout,
    updateDashboard, refreshList, openDashboard,
  } = useDashboard();
  const { pvwsClient, devices } = useApp();
  const { gitStorage, canSync, canWrite } = useGitStorage();

  const [showPicker, setShowPicker] = useState(false);
  const [configWidget, setConfigWidget] = useState(null);
  const [renaming, setRenaming] = useState(false);
  const [nameInput, setNameInput] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [gitRef, setGitRef] = useState(null); // sha/blob_id for conflict detection

  const layout = useMemo(() => {
    if (!activeDashboard) return [];
    return activeDashboard.widgets.map((w) => ({
      i: w.id,
      x: w.layout.x,
      y: w.layout.y,
      w: w.layout.w,
      h: w.layout.h,
      minW: w.layout.minW || 2,
      minH: w.layout.minH || 2,
    }));
  }, [activeDashboard]);

  const handleLayoutChange = useCallback((newLayout) => {
    updateLayout(newLayout);
  }, [updateLayout]);

  const handleAddWidget = useCallback((type, config) => {
    const created = addWidget(type, config);
    if (created) {
      setConfigWidget(created);
    }
  }, [addWidget]);

  const handleConfigSave = useCallback((widgetId, newConfig) => {
    updateWidgetConfig(widgetId, newConfig);
  }, [updateWidgetConfig]);

  const handleReplaceWidget = useCallback((widgetId, newType, newConfig) => {
    const existing = activeDashboard?.widgets?.find((w) => w.id === widgetId);
    if (!existing) return;
    const typeDef = getWidgetType(newType);
    const minW = typeDef?.defaultSize?.minW || 1;
    const minH = typeDef?.defaultSize?.minH || 1;
    updateWidget(widgetId, {
      type: newType,
      config: newConfig,
      layout: {
        ...existing.layout,
        minW,
        minH,
      },
    });
    setConfigWidget(null);
  }, [activeDashboard, updateWidget]);

  const handleStripTextFrames = useCallback(() => {
    if (!activeDashboard) return;
    const updatedWidgets = activeDashboard.widgets.map((w) => {
      if (w.type === 'text-update' || w.type === 'text-entry') {
        return { ...w, config: { ...w.config, frameless: true } };
      }
      return w;
    });
    updateDashboard({ ...activeDashboard, widgets: updatedWidgets });
  }, [activeDashboard, updateDashboard]);

  const handleExport = () => {
    if (activeDashboard) exportDashboard(activeDashboard);
  };

  const handleImport = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.onchange = async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        console.info('[DashboardImport] Starting import from toolbar:', file.name);
        const dash = await importDashboard(file);
        // Always import as a new dashboard instance to avoid collisions.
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
    };
    input.click();
  };

  /** Push the current dashboard to the beamline git repository. */
  const handleSyncToGit = async () => {
    if (!canSync || !activeDashboard) return;
    if (!canWrite) {
      toast('Log in with a personal access token in Settings to save dashboards to Git.', 'warning');
      return;
    }
    const name = activeDashboard.name || 'untitled';
    setSyncing(true);
    try {
      // 1. Check for remote changes before pushing
      const check = await gitStorage.checkDashboardConflict(name, gitRef);
      if (check.conflict) {
        const action = await choose({
          title: `“${name}” has changed in Git`,
          message: 'Someone saved another version since you last loaded or saved it.',
          options: [
            { value: 'load', label: 'Load the Git version', detail: 'It opens as a new dashboard; yours stays in this browser.' },
            { value: 'overwrite', label: 'Overwrite the Git version', detail: 'Their changes stay only in the Git history.', danger: true },
          ],
        });
        if (action === 'load') {
          const data = check.remoteData;
          data.id = generateId();
          updateDashboard(data);
          refreshList();
          openDashboard(data.id);
          setGitRef(check.remoteRef);
          toast(`Loaded “${name}” from Git`);
          return;
        }
        if (action !== 'overwrite') return; // cancelled
      }
      // 2. Ask for commit message
      const msg = await prompt({ title: 'Save to Git', label: 'Commit message', value: `Update dashboard: ${name}`, action: 'Save' });
      if (!msg) return;
      // 3. Push with the correct remote ref
      const result = await gitStorage.saveDashboard(name, activeDashboard, msg, check.remoteRef || gitRef);
      setGitRef(result?.content?.sha || result?.file_path || null);
      toast(`Saved “${name}” to Git`);
    } catch (err) {
      console.error('[GitSync] Dashboard push failed:', err);
      toast(`Not saved to Git: ${err.message}`, 'error');
    } finally {
      setSyncing(false);
    }
  };

  /** Load a dashboard from the beamline git repository. */
  const handleLoadFromGit = async () => {
    if (!canSync) return;
    setSyncing(true);
    try {
      const list = await gitStorage.listDashboards();
      if (list.length === 0) {
        toast('There are no dashboards in the Git repository yet.', 'warning');
        return;
      }
      const choice = await choose({ title: 'Load a dashboard from Git', options: list.map(({ name }) => ({ value: name, label: name })) });
      if (!choice) return;
      const { data, ref } = await gitStorage.loadDashboard(choice);
      data.id = generateId();
      updateDashboard(data);
      refreshList();
      openDashboard(data.id);
      setGitRef(ref);
      const count = Array.isArray(data.widgets) ? data.widgets.length : 0;
      toast(`Loaded “${data.name || choice}” from Git (${count} widget${count === 1 ? '' : 's'})`);
    } catch (err) {
      console.error('[GitSync] Dashboard load failed:', err);
      toast(`Not loaded from Git: ${err.message}`, 'error');
    } finally {
      setSyncing(false);
    }
  };

  const startRename = () => {
    setNameInput(activeDashboard?.name || '');
    setRenaming(true);
  };

  const confirmRename = () => {
    if (nameInput.trim() && activeDashboard) {
      updateDashboard({ ...activeDashboard, name: nameInput.trim() });
    }
    setRenaming(false);
  };

  if (!activeDashboard) {
    return (
      <div className="view-empty dashboard-empty">
        <div className="empty-icon"><Icon name="chart" /></div>
        <h2>No Dashboard Selected</h2>
        <p>Select or create a dashboard from the sidebar, or say what you want to see and control.</p>
        <Link className="bl-btn" to={{ pathname: '/dashboard/ai', search: window.location.search }}><Sparkles size={14} aria-hidden="true" /> New with AI</Link>
      </div>
    );
  }

  return (
    <div className="dashboard-view">
      {/* Dashboard toolbar */}
      <div className="view-toolbar">
        <div className="dashboard-title-area">
          {renaming ? (
            <input
              className="dashboard-name-input"
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') confirmRename(); if (e.key === 'Escape') setRenaming(false); }}
              onBlur={confirmRename}
              autoFocus
            />
          ) : (
            <span className="view-toolbar-title" onDoubleClick={startRename}>
              {activeDashboard.name}
            </span>
          )}
          {activeDashboard.description && (
            <span className="dashboard-description">{activeDashboard.description}</span>
          )}
        </div>

        <div className="toolbar-controls">
          <button className="toolbar-btn toolbar-btn--accent" onClick={() => setShowPicker(true)}>
            + Add Widget
          </button>
          <Link className="toolbar-btn" to={{ pathname: '/dashboard/ai', search: `?${new URLSearchParams([...new URLSearchParams(window.location.search), ['from', activeDashboard.id]])}` }} title="Say what to change in this dashboard">
            <Sparkles size={14} aria-hidden="true" /> Change with AI
          </Link>
          <button
            className="toolbar-btn"
            onClick={handleStripTextFrames}
            title="Make Text Update/Text Entry widgets frameless"
          >
            Minimal Text
          </button>
          <button
            className={`toolbar-btn ${editMode ? 'active' : ''}`}
            onClick={() => setEditMode(!editMode)}
          >
            {editMode ? <><Icon name="lock" /> Lock</> : <><Icon name="unlock" /> Edit</>}
          </button>
          <button className="toolbar-btn" onClick={handleExport} title="Export dashboard JSON">
            ⬇ Export
          </button>
          <button className="toolbar-btn" onClick={handleImport} title="Import dashboard JSON">
            ⬆ Import
          </button>
          {canSync && (
            <>
              <button className="toolbar-btn" onClick={handleSyncToGit} disabled={syncing || !canWrite} title={canWrite ? 'Push dashboard to git' : 'Login with a PAT in Settings to push to git'}>
                {syncing ? '⏳' : <Icon name="cloud" />} Sync
              </button>
              <button className="toolbar-btn" onClick={handleLoadFromGit} disabled={syncing} title="Load dashboard from git">
                <Icon name="cloud" /> Load
              </button>
            </>
          )}
          <span className="toolbar-divider" />
          <span className="widget-count">{activeDashboard.widgets.length} widgets</span>
        </div>
      </div>

      {/* Widget grid */}
      <div className="view-content">
        {activeDashboard.widgets.length === 0 ? (
          <div className="view-empty">
            <p>This dashboard is empty. Click <strong>+ Add Widget</strong> to get started.</p>
          </div>
        ) : (
          <DashboardGrid
            layout={layout}
            onLayoutChange={handleLayoutChange}
            isDraggable={editMode}
            isResizable={editMode}
          >
            {activeDashboard.widgets.map((widget) => {
              const Component = getWidgetComponent(widget.type);
              return (
                <div key={widget.id}>
                  <WidgetFrame
                    widget={widget}
                    editMode={editMode}
                    client={pvwsClient}
                    onRemove={removeWidget}
                    onConfigure={setConfigWidget}
                    onUpdateConfig={handleConfigSave}
                  >
                    <Component
                      config={widget.config}
                      client={pvwsClient}
                    />
                  </WidgetFrame>
                </div>
              );
            })}
          </DashboardGrid>
        )}
      </div>

      {/* Widget Picker */}
      {showPicker && (
        <WidgetPicker
          onAdd={handleAddWidget}
          onClose={() => setShowPicker(false)}
          devices={devices}
        />
      )}

      {/* Config Panel */}
      {configWidget && (
        <WidgetConfigPanel
          widget={configWidget}
          onSave={handleConfigSave}
          onReplace={handleReplaceWidget}
          onClose={() => setConfigWidget(null)}
        />
      )}
    </div>
  );
}
