/**
 * BeamlineLayout — graphical beamline layout editor on React Flow.
 *
 * A layout is a drawing (elements, modules, shapes, labels) whose elements are
 * linked to control-system devices. What it says about the machine is read and
 * written as an ARGUS beam model: see src/beamModel/.
 *
 * Edit mode: palette, drag and drop, copy/paste, align, undo/redo.
 * View mode: live status; a click on an element or module opens its devices.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ReactFlow, ReactFlowProvider, Background, Controls, MiniMap, Panel,
  useNodesState, useEdgesState, useReactFlow, addEdge,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  AlignCenterHorizontal, AlignCenterVertical, AlignHorizontalSpaceAround, AlignStartHorizontal, AlignStartVertical,
  AlignVerticalSpaceAround, ClipboardPaste, CloudDownload, CloudUpload, Copy, Download, FolderOpen, GitBranch,
  HardDrive, LoaderCircle, Lock, PanelLeft, Pencil, Redo2, RotateCw, Save, Shapes, Trash2, Undo2, Upload, Waypoints,
} from 'lucide-react';

import { useApp } from '../../context/AppContext.jsx';
import { useGitStorage } from '../../hooks/useGitStorage.js';
import { deviceToWidgetType, getWidgetComponent } from '../../widgets/registry.js';
import { deviceToWidgetConfig } from '../../models/dashboard.js';
import WidgetFrame from '../../widgets/WidgetFrame.jsx';
import { STATUS_COLORS } from '../glyphs/DeviceGlyphs.jsx';
import { Modal, useDialogs } from '../ui/Dialogs.jsx';
import { exportBeamModel, importBeamModel } from '../../beamModel/convert.js';
import { flowToLayout, layoutToFlow } from '../../beamModel/layoutFile.js';
import { absolutePosition, alignSelected, distributeSelected, removeSelected } from './layout/arrange.js';
import { CATEGORY_COLORS, getCategoryForGlyph, GLYPH_FAMILY_MAP, resolveDevices, resolveDevicesWithCatalog } from './layout/elements.js';
import ImportPreview from './layout/ImportPreview.jsx';
import { sortImportFiles } from './layout/importFiles.js';
import { ContextMenu, CustomGlyphModal, DevicePickerModal, LayoutManagerModal, NodePropsModal } from './layout/modals.jsx';
import { nodeTypes } from './layout/nodes.jsx';
import Palette from './layout/Palette.jsx';
import { freeLayoutName, lastLayoutName, listLayouts, loadNamedLayout, rememberLayoutName, saveNamedLayout } from './layout/storage.js';
import { useHistory } from './layout/useHistory.js';

const EDGE_LOOK = {
  type: 'default',
  style: { stroke: '#4488ff', strokeWidth: 2 },
  markerEnd: { type: 'arrowclosed', color: '#4488ff' },
};

const newId = (prefix) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

function download(name, data) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ToolButton({ icon: Icon, label, shortcut, ...props }) {
  return (
    <button type="button" className="ui-icon-btn" aria-label={label} title={shortcut ? `${label} (${shortcut})` : label} {...props}>
      <Icon size={16} aria-hidden="true" />
    </button>
  );
}

function LayoutEditor() {
  const { config, devices, pvwsClient, zones } = useApp();
  const { gitStorage, canSync, canWrite } = useGitStorage();
  const { confirm, prompt, choose, toast } = useDialogs();
  const beamline = config?.beamline || 'default';
  const { screenToFlowPosition, fitView } = useReactFlow();

  const [nodes, setNodes, applyNodeChanges] = useNodesState([]);
  const [edges, setEdges, applyEdgeChanges] = useEdgesState([]);
  // The beam model behind the drawing: { doc, drawn }, or null for a layout drawn by hand.
  const [model, setModel] = useState(null);
  const [currentLayout, setCurrentLayout] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [gitDirty, setGitDirty] = useState(false);
  const [gitRef, setGitRef] = useState(null); // version last seen in Git, to notice changes by others
  const [gitLayouts, setGitLayouts] = useState([]);
  const [syncing, setSyncing] = useState(false);

  const [editMode, setEditMode] = useState(true);
  const [showPalette, setShowPalette] = useState(true);
  const [schematicView, setSchematicView] = useState(false);
  const [selectedZone, setSelectedZone] = useState('');
  const [clipboard, setClipboard] = useState([]);
  const [find, setFind] = useState('');

  const [contextMenu, setContextMenu] = useState(null);
  const [detailDevices, setDetailDevices] = useState(null);
  const [pickerOpen, setPickerOpen] = useState(null);
  const [propsNode, setPropsNode] = useState(null);
  const [layoutManagerOpen, setLayoutManagerOpen] = useState(false);
  const [customGlyphModalOpen, setCustomGlyphModalOpen] = useState(false);
  const [glyphVersion, setGlyphVersion] = useState(0);
  const [importing, setImporting] = useState(null);
  const canvasRef = useRef(null);

  const restore = useCallback((s) => {
    setNodes(s.nodes);
    setEdges(s.edges);
    setModel(s.model);
    setDirty(true);
    setGitDirty(true);
  }, [setNodes, setEdges]);
  const history = useHistory({ nodes, edges, model }, restore);
  const { record, reset } = history;
  const markDirty = useCallback(() => { setDirty(true); setGitDirty(true); record(); }, [record]);

  // ─── Opening ─────────────────────────────────────────────────────

  const show = useCallback((name, { nodes: n = [], edges: e = [], model: m = null, gitRef: ref = null, gitDirty: gd = true }) => {
    setNodes(n);
    setEdges(e);
    setModel(m);
    setGitRef(ref);
    setGitDirty(gd);
    setDirty(false);
    setCurrentLayout(name);
    if (name) rememberLayoutName(beamline, name);
    reset({ nodes: n, edges: e, model: m });
    setTimeout(() => fitView({ padding: 0.1 }), 50);
  }, [beamline, setNodes, setEdges, reset, fitView]);

  // Come back to the layout last used on this beamline, locked so that a stray drag changes nothing.
  useEffect(() => {
    const name = lastLayoutName(beamline);
    show(name, (name && loadNamedLayout(beamline, name)) || {});
    if (name) setEditMode(false);
  }, [beamline, show]);

  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const availableLayouts = useMemo(() => listLayouts(beamline), [beamline, currentLayout, dirty]);

  const mayDiscard = useCallback(async () => !dirty || confirm({
    title: 'Discard unsaved changes?', message: `"${currentLayout || 'This drawing'}" has changes that are not saved.`, action: 'Discard', danger: true,
  }), [dirty, confirm, currentLayout]);

  const handleLoadLayout = useCallback(async (name) => {
    if (!await mayDiscard()) return;
    show(name, (name && loadNamedLayout(beamline, name)) || {});
    setLayoutManagerOpen(false);
  }, [mayDiscard, show, beamline]);

  const handleNewLayout = useCallback(async (name) => {
    if (!await mayDiscard()) return;
    const free = freeLayoutName(beamline, name);
    saveNamedLayout(beamline, free, { nodes: [], edges: [] });
    show(free, {});
    setEditMode(true);
    setLayoutManagerOpen(false);
  }, [mayDiscard, show, beamline]);

  // ─── Saving ──────────────────────────────────────────────────────

  const store = useCallback((name, state) => {
    if (saveNamedLayout(beamline, name, state)) return true;
    toast('The browser could not store this layout: its storage is full or blocked. Export it or push it to Git.', 'error');
    return false;
  }, [beamline, toast]);

  const handleSave = useCallback(async () => {
    const name = currentLayout || await prompt({ title: 'Save layout', label: 'Name', value: freeLayoutName(beamline, 'Layout 1'), action: 'Save' });
    if (!name || !store(name, { nodes, edges, model, gitRef, gitDirty })) return;
    setCurrentLayout(name);
    rememberLayoutName(beamline, name);
    setDirty(false);
  }, [beamline, currentLayout, nodes, edges, model, gitRef, gitDirty, prompt, store]);

  /** The drawing as files: layout with component ids, and the beam model. Keeps the ids on the canvas. */
  const buildFiles = useCallback(() => {
    const drawing = { ...flowToLayout({ beamline, name: currentLayout, nodes, edges }), drawnComponents: model?.drawn };
    const out = exportBeamModel(drawing, model?.doc);
    const component = new Map(out.layout.elements.map(e => [e.id, e.component]));
    const nextNodes = nodes.map(n => (component.get(n.id) && n.data.component !== component.get(n.id)
      ? { ...n, data: { ...n.data, component: component.get(n.id) } } : n));
    const nextModel = { doc: out.model, drawn: out.layout.drawnComponents };
    setNodes(nextNodes);
    setModel(nextModel);
    return { ...out, nodes: nextNodes, nextModel };
  }, [beamline, currentLayout, nodes, edges, model, setNodes]);

  const openRemote = useCallback(async (name, data, ref) => {
    const doc = await gitStorage.loadBeamModel(name).catch((err) => {
      toast(`The beam model of "${name}" could not be read: ${err.message}`, 'warning');
      return null;
    });
    const state = { ...layoutToFlow(data), model: doc ? { doc, drawn: data.drawnComponents || [] } : null, gitRef: ref, gitDirty: false };
    store(name, state);
    show(name, state);
  }, [gitStorage, store, show, toast]);

  const handleSyncToGit = useCallback(async () => {
    if (!canSync || !currentLayout) return;
    setSyncing(true);
    try {
      const check = await gitStorage.checkLayoutConflict(currentLayout, gitRef);
      if (check.conflict && !gitDirty) {
        await openRemote(currentLayout, check.remoteData, check.remoteRef);
        toast(`"${currentLayout}" updated from Git.`);
        return;
      }
      // Also when this layout never came from Git but Git has one with its name.
      if (check.conflict || (!gitRef && check.remoteData)) {
        const action = await choose({
          title: `"${currentLayout}" is different in Git`,
          message: 'Git has a version you have not seen, and you have changes of your own.',
          options: [
            { value: 'pull', label: 'Use the version in Git', detail: 'Your changes on this layout are lost.' },
            { value: 'push', label: 'Overwrite the version in Git', detail: 'The other changes stay in the Git history.', danger: true },
          ],
        });
        if (!action) return;
        if (action === 'pull') { await openRemote(currentLayout, check.remoteData, check.remoteRef); return; }
      } else if (!gitDirty) {
        toast(`"${currentLayout}" is up to date in Git.`, 'info');
        return;
      }
      const message = await prompt({ title: 'Save to Git', label: 'What changed', value: `Update layout: ${currentLayout}`, action: 'Commit' });
      if (!message) return;
      const files = buildFiles();
      const ref = await gitStorage.saveLayoutWithModel(currentLayout, files.layout, files.model, message);
      setGitRef(ref);
      setGitDirty(false);
      setDirty(false);
      store(currentLayout, { nodes: files.nodes, edges, model: files.nextModel, gitRef: ref, gitDirty: false });
      toast([`"${currentLayout}" and its beam model are in Git.`, ...files.report].join('\n'), files.report.length ? 'info' : 'success');
    } catch (err) {
      toast(`Git: ${err.message}`, 'error');
    } finally {
      setSyncing(false);
    }
  }, [canSync, currentLayout, gitStorage, gitRef, gitDirty, openRemote, choose, prompt, buildFiles, edges, store, toast]);

  const handleBrowseGit = useCallback(async () => {
    setSyncing(true);
    try {
      setGitLayouts(await gitStorage.listLayouts());
      setLayoutManagerOpen(true);
    } catch (err) {
      toast(`Git: ${err.message}`, 'error');
    } finally {
      setSyncing(false);
    }
  }, [gitStorage, toast]);

  const handleLoadFromGit = useCallback(async (name) => {
    if (!await mayDiscard()) return;
    setSyncing(true);
    try {
      const { data, ref } = await gitStorage.loadLayout(name);
      await openRemote(name, data, ref);
      setLayoutManagerOpen(false);
    } catch (err) {
      toast(`"${name}" could not be loaded from Git: ${err.message}`, 'error');
    } finally {
      setSyncing(false);
    }
  }, [mayDiscard, gitStorage, openRemote, toast]);

  // ─── Export / import ─────────────────────────────────────────────

  const handleExport = useCallback(async () => {
    const what = await choose({
      title: 'Export layout',
      options: [
        { value: 'both', label: 'Beam model and layout', detail: 'Two files. Import them together to get this exact drawing back.' },
        { value: 'model', label: 'Beam model only (.beam.json)', detail: 'What is on the beam, in the Argus format.' },
        { value: 'layout', label: 'Layout only (.json)', detail: 'The drawing with its devices and PV prefixes.' },
      ],
    });
    if (!what) return;
    const { layout, model: doc, report } = buildFiles();
    const name = (currentLayout || 'layout').replace(/[^A-Za-z0-9_-]+/g, '_');
    if (what !== 'model') download(`${name}.json`, layout);
    if (what !== 'layout') {
      download(`${name}.beam.json`, doc);
      if (report.length) toast(report.join('\n'), 'info');
    }
  }, [choose, buildFiles, currentLayout, toast]);

  const handleImport = useCallback(() => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.multiple = true;
    input.onchange = async () => {
      try {
        const files = await Promise.all([...input.files].map(async f => ({ name: f.name, text: await f.text() })));
        if (!files.length) return;
        const { models, layout } = sortImportFiles(files);
        if (models.length === 0) {
          if (!await mayDiscard()) return;
          const name = freeLayoutName(beamline, layout.layout || files[0].name.replace(/\.json$/i, ''));
          const state = layoutToFlow(layout);
          store(name, state);
          show(name, state);
          toast(`Imported "${name}": ${state.nodes.length} elements, ${state.edges.length} links.`);
          return;
        }
        let doc = models[0];
        if (models.length > 1) {
          const id = await choose({ title: 'Which beam model?', options: models.map(m => ({
            value: m.model.id, label: m.model.name || m.model.id, detail: `${(m.components || []).length} components` })) });
          if (id === null) return;
          doc = models.find(m => m.model.id === id);
        }
        const fresh = importBeamModel(doc, layout);
        const drawing = { ...flowToLayout({ beamline, name: currentLayout, nodes, edges }), drawnComponents: model?.drawn };
        const merged = !layout && currentLayout && nodes.length ? importBeamModel(doc, drawing) : null;
        setImporting({ doc, fresh, merged });
      } catch (err) {
        toast(`Import failed: ${err.message}`, 'error');
      }
    };
    input.click();
  }, [beamline, choose, currentLayout, edges, mayDiscard, model, nodes, show, store, toast]);

  const importAsNew = useCallback(async () => {
    if (!await mayDiscard()) return;
    const { doc, fresh } = importing;
    const name = freeLayoutName(beamline, fresh.layout.layout || doc.model.id);
    const state = { ...layoutToFlow(fresh.layout), model: { doc, drawn: fresh.layout.drawnComponents } };
    store(name, state);
    show(name, state);
    setImporting(null);
  }, [mayDiscard, importing, beamline, store, show]);

  const importIntoCurrent = useCallback(() => {
    const { doc, merged } = importing;
    const flow = layoutToFlow(merged.layout);
    setNodes(flow.nodes);
    setEdges(flow.edges);
    setModel({ doc, drawn: merged.layout.drawnComponents });
    markDirty();
    setImporting(null);
    toast(`"${currentLayout}" updated from the beam model. Undo brings the old drawing back.`);
  }, [importing, setNodes, setEdges, markDirty, toast, currentLayout]);

  // ─── Adding elements ─────────────────────────────────────────────

  const addNode = useCallback((node) => {
    setNodes(nds => [...nds.map(n => (n.selected ? { ...n, selected: false } : n)), { ...node, selected: true }]);
    markDirty();
  }, [setNodes, markDirty]);

  /** The middle of what is on screen, slightly scattered so that repeated clicks do not pile up. */
  const middle = useCallback(() => {
    const box = canvasRef.current.getBoundingClientRect();
    const scatter = () => (Math.random() - 0.5) * 80;
    return screenToFlowPosition({ x: box.left + box.width / 2 + scatter(), y: box.top + box.height / 2 + scatter() });
  }, [screenToFlowPosition]);

  const addDevice = useCallback((dev, position, glyphType) => addNode({
    id: newId('dev'), type: 'device', position,
    data: {
      label: dev.name, sublabel: dev.iocName, family: dev.family,
      glyphType: glyphType || dev.template || dev.family,
      devices: [{ id: dev.id, name: dev.name, pvPrefix: dev.pvPrefix, family: dev.family, iocName: dev.iocName }],
      width: 90, height: 60, rotation: 0,
    },
  }), [addNode]);

  const addItem = useCallback(async (item, position) => {
    if (item.kind === 'shape') {
      const [type, data] = {
        line: ['shape-line', { width: 200, height: 4, color: '#22c55e', rotation: 0 }],
        rect: ['shape-rect', { width: 120, height: 60, color: '#ff8800', fill: 'rgba(255,136,0,0.15)', label: '', rotation: 0 }],
        circle: ['shape-circle', { size: 40, color: '#4488ff', fill: 'rgba(68,136,255,0.1)', label: '', rotation: 0 }],
        arc: ['shape-arc', { width: 80, height: 60, color: '#4488ff', sweep: 0, rotation: 0 }],
      }[item.shapeType];
      addNode({ id: newId('shape'), type, position, data });
    } else if (item.kind === 'annotation' && item.annotationType === 'beam') {
      addNode({ id: newId('ann'), type: 'annotation', position, data: { label: '', annotationType: 'beam', width: 200, rotation: 0 } });
    } else if (item.kind === 'annotation') {
      const label = await prompt({ title: 'New label', label: 'Text', action: 'Add' });
      if (label) addNode({ id: newId('ann'), type: 'annotation', position, data: { label, annotationType: 'label', fontSize: 14, color: '#aaaaaa', rotation: 0 } });
    } else if (item.kind === 'group') {
      const label = await prompt({ title: 'New module', label: 'Name', action: 'Add' });
      if (!label) return;
      // First in the list: it is drawn under the elements and before any it will hold.
      setNodes(nds => [{ id: newId('grp'), type: 'group', position, data: { label, width: 300, height: 200, shape: 'rounded', dashed: true }, style: { zIndex: -1 } }, ...nds]);
      markDirty();
    } else if (item.kind === 'device') {
      addDevice(item.device, position);
    } else if (item.kind === 'glyph') {
      setPickerOpen({ glyphType: item.glyphType, label: item.label, position, familyFilter: GLYPH_FAMILY_MAP[item.glyphType] || null });
    }
  }, [addDevice, addNode, markDirty, prompt, setNodes]);

  const placeUnlinked = useCallback(async () => {
    const { glyphType, label, position } = pickerOpen;
    setPickerOpen(null);
    const name = await prompt({ title: `New ${label}`, label: 'Name', value: label, action: 'Add' });
    if (name) addNode({ id: newId('el'), type: 'device', position, data: { label: name, glyphType, devices: [], width: 90, height: 60, rotation: 0 } });
  }, [pickerOpen, prompt, addNode]);

  const onDrop = useCallback((e) => {
    e.preventDefault();
    const raw = e.dataTransfer.getData('application/reactflow');
    if (raw && editMode) addItem(JSON.parse(raw), screenToFlowPosition({ x: e.clientX, y: e.clientY }));
  }, [addItem, editMode, screenToFlowPosition]);

  // ─── Editing ─────────────────────────────────────────────────────

  const selected = useMemo(() => nodes.filter(n => n.selected), [nodes]);

  const deleteSelected = useCallback(() => {
    if (!nodes.some(n => n.selected) && !edges.some(e => e.selected)) return;
    const left = removeSelected(nodes, edges);
    setNodes(left.nodes);
    setEdges(left.edges);
    markDirty();
  }, [nodes, edges, setNodes, setEdges, markDirty]);

  const handleCopy = useCallback(() => {
    if (selected.length) setClipboard(structuredClone(selected));
  }, [selected]);

  const handleCut = useCallback(() => { handleCopy(); deleteSelected(); }, [handleCopy, deleteSelected]);

  const handlePaste = useCallback(() => {
    if (clipboard.length === 0) return;
    const ids = new Map(clipboard.map(n => [n.id, newId(n.type)]));
    const present = new Set(nodes.map(n => n.id));
    const copies = clipboard.map((n) => {
      const { component: _own, ...data } = n.data; // a copy is another component
      const { parentId, ...rest } = n;
      const parent = ids.get(parentId) || (present.has(parentId) ? parentId : undefined);
      const shift = ids.has(parentId) ? 0 : 40;
      return { ...rest, ...(parent ? { parentId: parent } : {}), id: ids.get(n.id), selected: true, data,
        position: { x: n.position.x + shift, y: n.position.y + shift } };
    }).sort((a, b) => (a.parentId ? 1 : 0) - (b.parentId ? 1 : 0));
    setNodes(nds => [...nds.map(n => ({ ...n, selected: false })), ...copies]);
    markDirty();
  }, [clipboard, nodes, setNodes, markDirty]);

  const rotateSelected = useCallback(() => {
    setNodes(nds => nds.map((n) => {
      if (!n.selected) return n;
      const now = n.data.rotation ?? n.data.nodeRotation ?? n.data.glyphRotation ?? 0;
      return { ...n, data: { ...n.data, rotation: (now + 90) % 360 } };
    }));
    markDirty();
  }, [setNodes, markDirty]);

  const arrange = useCallback((fn, how) => { setNodes(nds => fn(nds, how)); markDirty(); }, [setNodes, markDirty]);

  useEffect(() => {
    const onKey = (e) => {
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || document.querySelector('dialog[open]')) return;
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (mod && key === 's') { e.preventDefault(); handleSave(); return; }
      if (!editMode) return;
      const action = mod
        ? { c: handleCopy, x: handleCut, v: handlePaste, z: e.shiftKey ? history.redo : history.undo, y: history.redo }[key]
        : { delete: deleteSelected, backspace: deleteSelected }[key];
      // Leave copy to the browser when text is selected.
      if (!action || (key === 'c' && String(window.getSelection()))) return;
      e.preventDefault();
      action();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  const onNodesChange = useCallback((changes) => {
    applyNodeChanges(changes);
    // Arrow keys move nodes too, without a drag.
    if (changes.some(c => c.type === 'position' && c.position && !c.dragging)) markDirty();
  }, [applyNodeChanges, markDirty]);

  const onConnect = useCallback((params) => {
    setEdges(eds => addEdge({ ...params, ...EDGE_LOOK }, eds));
    markDirty();
  }, [setEdges, markDirty]);

  /** An element dropped in a module joins it; dragged out, it leaves. */
  const onNodeDragStop = useCallback((_, dragged) => {
    markDirty();
    if (dragged.type === 'group') return;
    setNodes((nds) => {
      const node = nds.find(n => n.id === dragged.id);
      if (!node) return nds;
      const at = absolutePosition(node, nds);
      const target = nds.find(g => g.type === 'group' && g.id !== node.id
        && at.x >= g.position.x && at.x <= g.position.x + (g.data.width || 300)
        && at.y >= g.position.y && at.y <= g.position.y + (g.data.height || 200));
      if (target?.id === node.parentId) return nds;
      const { parentId: _old, ...rest } = node;
      const moved = target
        ? { ...rest, parentId: target.id, position: { x: at.x - target.position.x, y: at.y - target.position.y } }
        : { ...rest, position: at };
      // After its module in the list, as React Flow requires.
      return [...nds.filter(n => n.id !== node.id), moved];
    });
  }, [setNodes, markDirty]);

  const leaveModule = useCallback((id) => {
    setNodes(nds => nds.map((n) => {
      if (n.id !== id) return n;
      const { parentId: _old, ...rest } = n;
      return { ...rest, position: absolutePosition(n, nds) };
    }));
    markDirty();
  }, [setNodes, markDirty]);

  const onNodeContextMenu = useCallback((event, node) => {
    if (!editMode) return;
    event.preventDefault();
    const n = selected.length > 1 ? ` (${selected.length})` : '';
    setContextMenu({ x: event.clientX, y: event.clientY, items: [
      { label: 'Properties', action: () => setPropsNode(node) },
      ...(node.parentId ? [{ label: 'Take out of module', action: () => leaveModule(node.id) }] : []),
      { separator: true },
      { label: `Copy${n}`, shortcut: '⌘C', action: handleCopy, disabled: !selected.length },
      { label: `Cut${n}`, shortcut: '⌘X', action: handleCut, disabled: !selected.length },
      { label: 'Paste', shortcut: '⌘V', action: handlePaste, disabled: !clipboard.length },
      { separator: true },
      { label: `Delete${n}`, shortcut: '⌫', action: deleteSelected, disabled: !selected.length },
    ] });
  }, [editMode, selected, clipboard, leaveModule, handleCopy, handleCut, handlePaste, deleteSelected]);

  const onPaneContextMenu = useCallback((event) => {
    if (!editMode) return;
    event.preventDefault();
    setContextMenu({ x: event.clientX, y: event.clientY, items: [
      { label: 'Paste', shortcut: '⌘V', action: handlePaste, disabled: !clipboard.length },
      { label: 'Select all', action: () => setNodes(nds => nds.map(n => ({ ...n, selected: true }))) },
    ] });
  }, [editMode, clipboard, handlePaste, setNodes]);

  // ─── Looking ─────────────────────────────────────────────────────

  /** The devices behind an element, or behind everything in a module. */
  const devicesOf = useCallback((node) => {
    const parts = node.type === 'group' ? nodes.filter(n => n.parentId === node.id && n.type === 'device') : [node];
    const found = resolveDevicesWithCatalog(parts.flatMap(n => resolveDevices(n.data)), devices);
    return [...new Map(found.map(d => [d.id, d])).values()];
  }, [nodes, devices]);

  const onNodeClick = useCallback((_, node) => {
    if (editMode || (node.type !== 'device' && node.type !== 'group')) return;
    const found = devicesOf(node);
    if (found.length) setDetailDevices(found);
    else toast(`${node.data.label || 'This element'} is not linked to a device.`, 'info');
  }, [editMode, devicesOf, toast]);

  const onNodeDoubleClick = useCallback((_, node) => { if (editMode) setPropsNode(node); }, [editMode]);

  const saveNodeProps = useCallback((data) => {
    setNodes(nds => nds.map(n => (n.id === propsNode.id ? { ...n, data: { ...n.data, ...data } } : n)));
    setPropsNode(null);
    markDirty();
  }, [propsNode, setNodes, markDirty]);

  const findable = useMemo(() => {
    const byText = new Map();
    for (const n of nodes) {
      if (n.type !== 'device' && n.type !== 'group') continue;
      for (const text of [n.data.label, n.data.component, ...resolveDevices(n.data).flatMap(d => [d.name, d.pvPrefix])]) {
        if (text && !byText.has(text)) byText.set(text, n.id);
      }
    }
    return byText;
  }, [nodes]);

  const goTo = useCallback((text, partial) => {
    const q = text.trim().toLowerCase();
    if (!q) return;
    const id = findable.get(text) || (partial && [...findable].find(([t]) => t.toLowerCase().includes(q))?.[1]);
    if (!id) { if (partial) toast(`Nothing on this layout matches "${text}".`, 'info'); return; }
    setNodes(nds => nds.map(n => (Boolean(n.selected) === (n.id === id) ? n : { ...n, selected: n.id === id })));
    fitView({ nodes: [{ id }], duration: 400, maxZoom: 1.6, padding: 1.5 });
  }, [findable, fitView, setNodes, toast]);

  const unplacedDevices = useMemo(() => {
    const placed = new Set(nodes.flatMap(n => resolveDevices(n.data).flatMap(d => [d.id, d.name])));
    return devices.filter(d => !placed.has(d.id) && !placed.has(d.name)
      && (!selectedZone || d.zone === selectedZone || d.allZones?.includes(selectedZone)));
  }, [devices, nodes, selectedZone]);

  // ─── Render ──────────────────────────────────────────────────────

  const isMac = /Mac/.test(navigator.platform);
  const mod = isMac ? '⌘' : 'Ctrl+';
  const status = !currentLayout && !nodes.length ? null
    : dirty ? { icon: Pencil, text: 'Unsaved changes', kind: 'dirty' }
      : canSync && gitRef && !gitDirty ? { icon: GitBranch, text: 'Saved in Git', kind: 'git' }
        : { icon: HardDrive, text: canSync ? 'Saved in this browser, not in Git' : 'Saved in this browser', kind: 'local' };
  const StatusIcon = status?.icon;

  return (
    <div className={`bll-container${schematicView ? ' bll-container--schematic' : ''}`}>
      <div className="bll-toolbar" role="toolbar" aria-label="Layout">
        <div className="bll-toolbar-left">
          <button type="button" className="toolbar-btn" onClick={() => setLayoutManagerOpen(true)} title="Open, create, rename or delete layouts">
            <FolderOpen size={14} aria-hidden="true" /> {currentLayout || 'Open a layout'}
          </button>
          {status && (
            <span className={`bll-status bll-status--${status.kind}`}><StatusIcon size={13} aria-hidden="true" /> {status.text}</span>
          )}
          <button type="button" className={`toolbar-btn ${editMode ? 'active' : ''}`} aria-pressed={editMode} onClick={() => setEditMode(e => !e)}
            title={editMode ? 'Lock the layout: clicks open the devices' : 'Edit the layout'}>
            {editMode ? <Lock size={14} aria-hidden="true" /> : <Pencil size={14} aria-hidden="true" />} {editMode ? 'Done' : 'Edit'}
          </button>
          {!editMode && (
            <button type="button" className={`toolbar-btn ${schematicView ? 'active' : ''}`} aria-pressed={schematicView}
              onClick={() => setSchematicView(s => !s)} title="Symbols only, without boxes">
              <Waypoints size={14} aria-hidden="true" /> Schematic
            </button>
          )}
          {!editMode && availableLayouts.length > 1 && availableLayouts.length <= 6 && (
            <div className="bll-layout-nav">
              {availableLayouts.map(l => (
                <button type="button" key={l.name} className={`bll-layout-nav-btn${l.name === currentLayout ? ' active' : ''}`}
                  aria-current={l.name === currentLayout || undefined} onClick={() => handleLoadLayout(l.name)}>{l.name}</button>
              ))}
            </div>
          )}
          {editMode && (
            <div className="bll-tools">
              <ToolButton icon={PanelLeft} label="Palette" aria-pressed={showPalette} onClick={() => setShowPalette(s => !s)} />
              <span className="bll-tools-sep" />
              <ToolButton icon={Undo2} label="Undo" shortcut={`${mod}Z`} onClick={history.undo} disabled={!history.canUndo} />
              <ToolButton icon={Redo2} label="Redo" shortcut={isMac ? '⇧⌘Z' : 'Ctrl+Y'} onClick={history.redo} disabled={!history.canRedo} />
              <span className="bll-tools-sep" />
              <ToolButton icon={Copy} label="Copy" shortcut={`${mod}C`} onClick={handleCopy} disabled={!selected.length} />
              <ToolButton icon={ClipboardPaste} label="Paste" shortcut={`${mod}V`} onClick={handlePaste} disabled={!clipboard.length} />
              <ToolButton icon={RotateCw} label="Rotate 90°" onClick={rotateSelected} disabled={!selected.length} />
              <ToolButton icon={Trash2} label="Delete" shortcut="⌫" onClick={deleteSelected} disabled={!selected.length && !edges.some(e => e.selected)} />
              <span className="bll-tools-sep" />
              <ToolButton icon={AlignStartVertical} label="Align left" onClick={() => arrange(alignSelected, 'left')} disabled={selected.length < 2} />
              <ToolButton icon={AlignCenterVertical} label="Align centres in a column" onClick={() => arrange(alignSelected, 'center')} disabled={selected.length < 2} />
              <ToolButton icon={AlignStartHorizontal} label="Align top" onClick={() => arrange(alignSelected, 'top')} disabled={selected.length < 2} />
              <ToolButton icon={AlignCenterHorizontal} label="Align centres in a row" onClick={() => arrange(alignSelected, 'middle')} disabled={selected.length < 2} />
              <ToolButton icon={AlignHorizontalSpaceAround} label="Space evenly across" onClick={() => arrange(distributeSelected, 'x')} disabled={selected.length < 3} />
              <ToolButton icon={AlignVerticalSpaceAround} label="Space evenly down" onClick={() => arrange(distributeSelected, 'y')} disabled={selected.length < 3} />
              <span className="bll-tools-sep" />
              <ToolButton icon={Shapes} label="Custom symbols" onClick={() => setCustomGlyphModalOpen(true)} />
            </div>
          )}
        </div>
        <div className="bll-toolbar-right">
          <form onSubmit={(e) => { e.preventDefault(); goTo(find, true); }}>
            <input className="settings-input bll-find" type="search" list="bll-find-list" placeholder="Find on layout" aria-label="Find an element on the layout"
              value={find} onChange={(e) => { setFind(e.target.value); goTo(e.target.value, false); }} />
            <datalist id="bll-find-list">{[...findable.keys()].slice(0, 400).map(t => <option key={t} value={t} />)}</datalist>
          </form>
          {editMode && zones.length > 0 && (
            <select className="filter-select" aria-label="Zone of the devices in the palette" value={selectedZone} onChange={e => setSelectedZone(e.target.value)}>
              <option value="">All zones</option>
              {zones.map(z => <option key={z} value={z}>{z}</option>)}
            </select>
          )}
          <button type="button" className="bl-btn bl-btn--sm" onClick={handleImport} title="Import a beam model, a layout, or both files together">
            <Upload size={14} aria-hidden="true" /> Import
          </button>
          <button type="button" className="bl-btn bl-btn--sm" onClick={handleExport} disabled={!nodes.length}>
            <Download size={14} aria-hidden="true" /> Export
          </button>
          {canSync && (
            <>
              <button type="button" className="bl-btn bl-btn--sm" onClick={handleBrowseGit} disabled={syncing} title="Open a layout from the beamline repository">
                <CloudDownload size={14} aria-hidden="true" /> From Git
              </button>
              <button type="button" className="bl-btn bl-btn--sm" onClick={handleSyncToGit} disabled={syncing || !currentLayout || !canWrite}
                title={canWrite ? 'Save the layout and its beam model in the beamline repository' : 'Sign in under Settings to save to Git'}>
                {syncing ? <LoaderCircle size={14} className="ui-spin" aria-hidden="true" /> : <CloudUpload size={14} aria-hidden="true" />} To Git
              </button>
            </>
          )}
          <button type="button" className="bl-btn bl-btn--sm bl-btn--primary" onClick={handleSave} disabled={!dirty} title={`Save in this browser (${mod}S)`}>
            <Save size={14} aria-hidden="true" /> Save
          </button>
        </div>
      </div>

      <div className="bll-main">
        {editMode && showPalette && (
          <Palette unplacedDevices={unplacedDevices} glyphVersion={glyphVersion} onPick={item => addItem(item, middle())} />
        )}
        <div className="bll-canvas" ref={canvasRef} onDrop={onDrop}
          onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }}>
          <ReactFlow
            nodes={nodes} edges={edges} nodeTypes={nodeTypes}
            onNodesChange={onNodesChange} onEdgesChange={applyEdgeChanges}
            onConnect={editMode ? onConnect : undefined}
            onNodeDragStop={onNodeDragStop} onNodeClick={onNodeClick} onNodeDoubleClick={onNodeDoubleClick}
            onNodeContextMenu={onNodeContextMenu} onPaneContextMenu={onPaneContextMenu} onPaneClick={() => setContextMenu(null)}
            nodesDraggable={editMode} nodesConnectable={editMode} elementsSelectable={editMode}
            selectionOnDrag={editMode} panOnDrag={editMode ? [1, 2] : true} panOnScroll={editMode} selectionMode="partial"
            fitView minZoom={0.1} snapToGrid snapGrid={[10, 10]} deleteKeyCode={null} attributionPosition="bottom-left"
          >
            <Background color="var(--border)" gap={20} size={1} />
            <Controls showInteractive={false} />
            <MiniMap pannable zoomable maskColor="color-mix(in srgb, var(--bg) 70%, transparent)" style={{ background: 'var(--surface)' }}
              nodeColor={(node) => {
                if (node.type === 'group') return 'var(--border)';
                if (node.type?.startsWith('shape-')) return 'var(--text-dim)';
                return CATEGORY_COLORS[getCategoryForGlyph(node.data?.glyphType)]?.border || '#4488ff';
              }} />
            {!editMode && (
              <Panel position="top-right">
                <div className="bll-legend">
                  {Object.entries(STATUS_COLORS).map(([key, color]) => (
                    <span key={key} className="bll-legend-item"><span className="bll-legend-dot" style={{ background: color }} />{key}</span>
                  ))}
                </div>
              </Panel>
            )}
            {nodes.length === 0 && (
              <Panel position="top-center">
                <div className="bll-empty-hint">
                  {currentLayout
                    ? <p>This layout is empty. Drag elements in from the palette, or import a beam model.</p>
                    : <p>Open a layout, import a beam model from Argus, or start drawing.</p>}
                  <div className="bll-empty-actions">
                    {!currentLayout && <button type="button" className="bl-btn" onClick={() => setLayoutManagerOpen(true)}><FolderOpen size={14} aria-hidden="true" /> Open or create</button>}
                    <button type="button" className="bl-btn" onClick={handleImport}><Upload size={14} aria-hidden="true" /> Import beam model</button>
                    {canSync && <button type="button" className="bl-btn" onClick={handleBrowseGit}><CloudDownload size={14} aria-hidden="true" /> From Git</button>}
                  </div>
                </div>
              </Panel>
            )}
          </ReactFlow>
        </div>
      </div>

      {contextMenu && <ContextMenu {...contextMenu} onClose={() => setContextMenu(null)} />}
      {layoutManagerOpen && (
        <LayoutManagerModal beamline={beamline} currentLayout={currentLayout} onLoad={handleLoadLayout} onNew={handleNewLayout}
          onRenamed={(name) => { setCurrentLayout(name); rememberLayoutName(beamline, name); }}
          onDeleted={() => show(null, {})}
          onClose={() => setLayoutManagerOpen(false)} gitLayouts={gitLayouts} onLoadFromGit={handleLoadFromGit} />
      )}
      {pickerOpen && (
        <DevicePickerModal devices={devices} familyFilter={pickerOpen.familyFilter} onSkip={placeUnlinked} onCancel={() => setPickerOpen(null)}
          onSelect={(dev) => { addDevice(dev, pickerOpen.position, pickerOpen.glyphType); setPickerOpen(null); }} />
      )}
      {propsNode && (
        <NodePropsModal node={propsNode} allDevices={devices} allNodes={nodes} onSave={saveNodeProps} onCancel={() => setPropsNode(null)} />
      )}
      {customGlyphModalOpen && <CustomGlyphModal onClose={() => setCustomGlyphModalOpen(false)} onSave={() => setGlyphVersion(v => v + 1)} />}
      {importing && (
        <ImportPreview name={importing.doc.model.name || importing.doc.model.id} fresh={importing.fresh} merged={importing.merged}
          currentLayout={currentLayout} onNew={importAsNew} onMerge={importIntoCurrent} onCancel={() => setImporting(null)} />
      )}
      {detailDevices && (
        <Modal wide title={detailDevices.length === 1 ? detailDevices[0].name : `${detailDevices.length} devices`} onClose={() => setDetailDevices(null)}>
          <div className="bll-detail-devices">
            {detailDevices.map(dev => (
              <section key={dev.id} className="bll-detail-device-section">
                {detailDevices.length > 1 && <h3 className="bll-detail-device-title">{dev.name}</h3>}
                <DeviceDetail device={dev} client={pvwsClient} />
              </section>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}

function DeviceDetail({ device, client }) {
  const type = deviceToWidgetType(device);
  const Component = getWidgetComponent(type, device);
  const config = { ...deviceToWidgetConfig(device), viewMode: 'detail' };
  return (
    <WidgetFrame widget={{ id: `detail-${device.id}`, type, config }} editMode={false} client={client}>
      <Component config={config} client={client} />
    </WidgetFrame>
  );
}

export default function BeamlineLayout() {
  return (
    <ReactFlowProvider>
      <LayoutEditor />
    </ReactFlowProvider>
  );
}
