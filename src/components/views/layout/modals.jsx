/** Dialogs and menus of the layout editor. */
import { useEffect, useMemo, useState } from 'react';
import { Check, Cloud, HardDrive, Pencil, Trash2, X } from 'lucide-react';
import { getGlyph, GLYPH_TYPES } from '../../glyphs/DeviceGlyphs.jsx';
import { Modal, useDialogs } from '../../ui/Dialogs.jsx';
import { PALETTE_CATEGORIES, resolveDevices } from './elements.js';
import { customGlyphs, deleteNamedLayout, listLayouts, renameNamedLayout, saveCustomGlyphs } from './storage.js';

// ─── Device Name Picker Modal ───────────────────────────────────────────

export function DevicePickerModal({ devices, familyFilter, onSelect, onSkip, onCancel }) {
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState(null);

  const filtered = useMemo(() => {
    let list = devices;
    if (familyFilter) list = list.filter(d => d.family === familyFilter);
    if (search) {
      const q = search.toLowerCase();
      list = list.filter(d =>
        d.name.toLowerCase().includes(q) ||
        d.pvPrefix?.toLowerCase().includes(q) ||
        d.iocName?.toLowerCase().includes(q)
      );
    }
    return list;
  }, [devices, familyFilter, search]);

  const handleConfirm = () => {
    const dev = devices.find(d => d.id === selectedId);
    if (dev) onSelect(dev);
  };

  return (
    <Modal title={<>Select device{familyFilter ? ` (${familyFilter})` : ''} from configuration</>} onClose={onCancel} className="bll-picker-modal">
          <input className="settings-input bll-picker-search" value={search}
            onChange={e => setSearch(e.target.value)} placeholder="Search devices..." autoFocus />
          <div className="bll-picker-list">
            {filtered.map(dev => (
              <button key={dev.id}
                className={`bll-picker-item ${selectedId === dev.id ? 'active' : ''}`}
                onClick={() => setSelectedId(dev.id)}
                onDoubleClick={() => onSelect(dev)}>
                <span className="bll-picker-item-name">{dev.name}</span>
                <span className="bll-picker-item-meta">{dev.family} · {dev.iocName}</span>
                {dev.zone && <span className="bl-chip-tag bl-chip-tag--zone">{dev.zone}</span>}
              </button>
            ))}
            {filtered.length === 0 && <div className="bll-picker-empty">No matching devices</div>}
          </div>
          <div className="bll-picker-actions">
            <button className="bl-btn bl-btn--sm" onClick={onSkip}>Skip (unlinked)</button>
            <button className="bl-btn bl-btn--sm" onClick={onCancel}>Cancel</button>
            <button className="bl-btn bl-btn--sm bl-btn--primary" onClick={handleConfirm} disabled={!selectedId}>
              Place device
            </button>
          </div>
    </Modal>
  );
}

// ─── Node Properties Editor ─────────────────────────────────────────────

export function NodePropsModal({ node, allDevices, allNodes, onSave, onCancel }) {
  const [props, setProps] = useState(() => ({ ...node.data }));
  const update = (key, val) => setProps(p => ({ ...p, [key]: val }));

  const isShape = node.type?.startsWith('shape-');
  const isDevice = node.type === 'device';
  const isAnnotation = node.type === 'annotation';
  const isGroup = node.type === 'group';
  const isBeamAnnotation = isAnnotation && props.annotationType === 'beam';
  const isConnectable = isDevice || isGroup || node.type === 'shape-line' || node.type === 'shape-arc' || isBeamAnnotation;
  const rotationValue = props.rotation ?? props.nodeRotation ?? props.glyphRotation ?? 0;
  const glyphRotationValue = props.glyphRotation ?? 0;

  // Multi-device management
  const [deviceSearch, setDeviceSearch] = useState('');
  const linkedDevices = props.devices?.length > 0 ? props.devices : resolveDevices(props);

  const removeDevice = (devId) => {
    const newDevices = linkedDevices.filter(d => d.id !== devId);
    setProps(p => ({ ...p, devices: newDevices }));
  };

  const addDevice = (dev) => {
    if (linkedDevices.some(d => d.id === dev.id)) return;
    const newDevices = [...linkedDevices, {
      id: dev.id, name: dev.name, pvPrefix: dev.pvPrefix, family: dev.family, iocName: dev.iocName,
    }];
    setProps(p => ({
      ...p,
      devices: newDevices,
      label: p.label || newDevices[0]?.name || '',
    }));
    setDeviceSearch('');
  };

  const searchResults = useMemo(() => {
    if (!deviceSearch || !allDevices) return [];
    const q = deviceSearch.toLowerCase();
    const existingIds = new Set(linkedDevices.map(d => d.id));
    return allDevices.filter(d =>
      !existingIds.has(d.id) &&
      (d.name.toLowerCase().includes(q) || d.pvPrefix?.toLowerCase().includes(q) || d.iocName?.toLowerCase().includes(q))
    ).slice(0, 10);
  }, [deviceSearch, allDevices, linkedDevices]);

  // All glyph types (built-in + custom) grouped by category
  const glyphsByCategory = useMemo(() => {
    const all = [...GLYPH_TYPES, ...customGlyphs.map(g => ({ type: g.type, label: g.label, icon: g.icon || '', category: g.category }))];
    const map = {};
    all.forEach(g => {
      if (!map[g.category]) map[g.category] = [];
      map[g.category].push(g);
    });
    return map;
  }, []);

  // Children of this group (for display)
  const groupChildren = useMemo(() => {
    if (!isGroup || !allNodes) return [];
    return allNodes.filter(n => n.parentId === node.id);
  }, [isGroup, allNodes, node.id]);

  // Glyph preview
  const PreviewGlyph = isDevice && props.glyphType ? getGlyph(props.glyphType) : null;

  return (
    <Modal title="Edit Properties" onClose={onCancel} className="bll-props-modal">
          {/* Label */}
          <div className="bl-tpl-field">
            <label className="bl-tpl-field-label">Label</label>
            <input className="settings-input" value={props.label || ''} onChange={e => update('label', e.target.value)} />
          </div>

          {/* Glyph type selector + preview (device only) */}
          {isDevice && (
            <div className="bl-tpl-field">
              <label className="bl-tpl-field-label">Glyph Type</label>
              <div className="bll-glyph-selector">
                <select className="settings-input" value={props.glyphType || ''}
                  onChange={e => update('glyphType', e.target.value)}>
                  <option value="">— auto —</option>
                  {Object.entries(glyphsByCategory).map(([cat, glyphs]) => (
                    <optgroup key={cat} label={cat.charAt(0).toUpperCase() + cat.slice(1)}>
                      {glyphs.map(g => (
                        <option key={g.type} value={g.type}>{g.label}</option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                {PreviewGlyph && (
                  <div className="bll-glyph-preview">
                    <PreviewGlyph status="ok" size={32} />
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Rotation / orientation */}
          <div className="bl-tpl-field">
            <label className="bl-tpl-field-label">Element Rotation (°)</label>
            <div className="bll-rotation-row">
              <input className="settings-input" type="number" value={rotationValue}
                onChange={e => update('rotation', Number(e.target.value))} style={{ width: 80 }} />
              <button className="bl-btn bl-btn--sm" type="button" onClick={() => update('rotation', (rotationValue + 90) % 360)}>+90°</button>
              <button className="bl-btn bl-btn--sm" type="button" onClick={() => update('rotation', (rotationValue - 90 + 360) % 360)}>-90°</button>
              <button className="bl-btn bl-btn--sm" type="button" onClick={() => update('rotation', 0)}>Reset</button>
            </div>
          </div>

          {(isDevice || isGroup) && (
            <div className="bl-tpl-field">
              <label className="bl-tpl-field-label">Glyph Fine Rotation (°)</label>
              <input className="settings-input" type="number" value={glyphRotationValue}
                onChange={e => update('glyphRotation', Number(e.target.value))} />
            </div>
          )}

          {isConnectable && (
            <div className="bl-tpl-field">
              <label className="bl-tpl-field-label">Connector Anchors</label>
              <div className="bll-rotation-row">
                <select className="settings-input" value={props.targetPosition || ''}
                  onChange={e => update('targetPosition', e.target.value || undefined)}>
                  <option value="">Input: Auto</option>
                  <option value="left">Input: Left</option>
                  <option value="right">Input: Right</option>
                  <option value="top">Input: Top</option>
                  <option value="bottom">Input: Bottom</option>
                </select>
                <select className="settings-input" value={props.sourcePosition || ''}
                  onChange={e => update('sourcePosition', e.target.value || undefined)}>
                  <option value="">Output: Auto</option>
                  <option value="left">Output: Left</option>
                  <option value="right">Output: Right</option>
                  <option value="top">Output: Top</option>
                  <option value="bottom">Output: Bottom</option>
                </select>
              </div>
            </div>
          )}

          {/* Width / Height */}
          {(isShape || isGroup) && props.width !== undefined && (
            <div className="bl-tpl-field">
              <label className="bl-tpl-field-label">Width</label>
              <input className="settings-input" type="number" value={props.width} onChange={e => update('width', Number(e.target.value))} />
            </div>
          )}
          {(isShape || isGroup) && props.height !== undefined && (
            <div className="bl-tpl-field">
              <label className="bl-tpl-field-label">Height</label>
              <input className="settings-input" type="number" value={props.height} onChange={e => update('height', Number(e.target.value))} />
            </div>
          )}
          {isShape && props.size !== undefined && (
            <div className="bl-tpl-field">
              <label className="bl-tpl-field-label">Size</label>
              <input className="settings-input" type="number" value={props.size} onChange={e => update('size', Number(e.target.value))} />
            </div>
          )}

          {/* Device: glyph size + border toggle */}
          {isDevice && (
            <>
              <div className="bl-tpl-field">
                <label className="bl-tpl-field-label">Glyph Size</label>
                <input className="settings-input" type="number" value={props.glyphSize || 36}
                  onChange={e => update('glyphSize', Number(e.target.value))} />
              </div>
              <label className="bl-tpl-field bl-tpl-field--check">
                <input type="checkbox" checked={props.showBorder !== false}
                  onChange={e => update('showBorder', e.target.checked)} />
                <span>Show Border</span>
              </label>
            </>
          )}

          {/* Linked Devices (device only) */}
          {isDevice && allDevices && (
            <div className="bl-tpl-field">
              <label className="bl-tpl-field-label">Linked Devices ({linkedDevices.length})</label>
              <div className="bll-linked-devices">
                {linkedDevices.map(d => (
                  <div key={d.id} className="bll-linked-device">
                    <span className="bll-linked-device-name">{d.name || d.id}</span>
                    <span className="bll-linked-device-meta">{d.family}</span>
                    <button className="bl-btn bl-btn--sm" onClick={() => removeDevice(d.id)} title="Remove" aria-label="Remove"><X size={14} /></button>
                  </div>
                ))}
                <div className="bll-device-adder">
                  <input className="settings-input" value={deviceSearch}
                    onChange={e => setDeviceSearch(e.target.value)} placeholder="Search device to add..." />
                  {searchResults.map(d => (
                    <button key={d.id} className="bll-picker-item" onClick={() => addDevice(d)}>
                      <span className="bll-picker-item-name">{d.name}</span>
                      <span className="bll-picker-item-meta">{d.family} · {d.iocName}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Group: shape, dashed, border color, children list */}
          {isGroup && (
            <>
              <div className="bl-tpl-field">
                <label className="bl-tpl-field-label">Shape</label>
                <select className="settings-input" value={props.shape || 'rect'} onChange={e => update('shape', e.target.value)}>
                  <option value="rect">Rectangle</option>
                  <option value="rounded">Rounded Rectangle</option>
                  <option value="oval">Oval</option>
                </select>
              </div>
              <label className="bl-tpl-field bl-tpl-field--check">
                <input type="checkbox" checked={props.dashed !== false}
                  onChange={e => update('dashed', e.target.checked)} />
                <span>Dashed Border</span>
              </label>
              <div className="bl-tpl-field">
                <label className="bl-tpl-field-label">Border Color</label>
                <input type="color" value={props.borderColor || '#555555'} onChange={e => update('borderColor', e.target.value)} />
              </div>
              {/* Show children inside this module */}
              <div className="bl-tpl-field">
                <label className="bl-tpl-field-label">Elements inside ({groupChildren.length})</label>
                <div className="bll-linked-devices">
                  {groupChildren.map(ch => {
                    const GlyphIcon = ch.type === 'device' ? getGlyph(ch.data.glyphType || 'generic') : null;
                    return (
                      <div key={ch.id} className="bll-linked-device">
                        {GlyphIcon && <GlyphIcon status="ok" size={18} />}
                        <span className="bll-linked-device-name">{ch.data.label || ch.id}</span>
                        <span className="bll-linked-device-meta">{ch.type}</span>
                      </div>
                    );
                  })}
                  {groupChildren.length === 0 && <span style={{ color: '#666', fontSize: 12 }}>Drag elements into this module on the canvas</span>}
                </div>
              </div>
            </>
          )}

          {/* Color */}
          {(isShape || isAnnotation) && (
            <div className="bl-tpl-field">
              <label className="bl-tpl-field-label">Color</label>
              <input type="color" value={props.color || '#4488ff'} onChange={e => update('color', e.target.value)} />
            </div>
          )}
          {/* Fill */}
          {(node.type === 'shape-rect' || node.type === 'shape-circle') && (
            <div className="bl-tpl-field">
              <label className="bl-tpl-field-label">Fill Color</label>
              <input type="color" value={props.fill?.startsWith('#') ? props.fill : '#112233'}
                onChange={e => update('fill', e.target.value + '33')} />
            </div>
          )}
          {/* Dashed */}
          {(node.type === 'shape-line' || node.type === 'shape-rect') && (
            <label className="bl-tpl-field bl-tpl-field--check">
              <input type="checkbox" checked={!!props.dashed} onChange={e => update('dashed', e.target.checked)} />
              <span>Dashed</span>
            </label>
          )}
          {/* Rounded */}
          {node.type === 'shape-rect' && (
            <label className="bl-tpl-field bl-tpl-field--check">
              <input type="checkbox" checked={!!props.rounded} onChange={e => update('rounded', e.target.checked)} />
              <span>Rounded Corners</span>
            </label>
          )}
          {/* Arc sweep */}
          {node.type === 'shape-arc' && (
            <div className="bl-tpl-field">
              <label className="bl-tpl-field-label">Arc Direction</label>
              <select className="settings-input" value={props.sweep || 0} onChange={e => update('sweep', Number(e.target.value))}>
                <option value={0}>Top arc</option>
                <option value={1}>Bottom arc</option>
              </select>
            </div>
          )}
          {/* Annotation specifics */}
          {isAnnotation && (
            <>
              <div className="bl-tpl-field">
                <label className="bl-tpl-field-label">Font Size</label>
                <input className="settings-input" type="number" value={props.fontSize || 14}
                  onChange={e => update('fontSize', Number(e.target.value))} />
              </div>
              <label className="bl-tpl-field bl-tpl-field--check">
                <input type="checkbox" checked={!!props.bold} onChange={e => update('bold', e.target.checked)} />
                <span>Bold</span>
              </label>
            </>
          )}

          <div className="bll-picker-actions">
            <button className="bl-btn bl-btn--sm" onClick={onCancel}>Cancel</button>
            <button className="bl-btn bl-btn--sm bl-btn--primary" onClick={() => onSave(props)}><Check size={14} aria-hidden="true" /> Apply</button>
          </div>
    </Modal>
  );
}

// ─── Right-click Context Menu ───────────────────────────────────────────

export function ContextMenu({ x, y, items, onClose }) {
  useEffect(() => {
    const handler = () => onClose();
    document.addEventListener('click', handler);
    return () => document.removeEventListener('click', handler);
  }, [onClose]);

  return (
    <div className="bll-context-menu" style={{ left: x, top: y }} onClick={e => e.stopPropagation()}>
      {items.map((item, i) => item.separator ? (
        <div key={i} className="bll-context-menu-sep" />
      ) : (
        <button key={i} className={`bll-context-menu-item${item.disabled ? ' disabled' : ''}`}
          onClick={() => { if (!item.disabled) { item.action(); onClose(); } }}
          disabled={item.disabled}>
          <span className="bll-context-menu-label">{item.label}</span>
          {item.shortcut && <span className="bll-context-menu-shortcut">{item.shortcut}</span>}
        </button>
      ))}
    </div>
  );
}

// ─── Layout Manager Modal ───────────────────────────────────────────────

export function LayoutManagerModal({ beamline, currentLayout, onLoad, onNew, onRenamed, onDeleted, onClose, gitLayouts, onLoadFromGit }) {
  const { confirm, toast } = useDialogs();
  const layouts = listLayouts(beamline);
  const [newName, setNewName] = useState('');
  const [renaming, setRenaming] = useState(null);
  const [renameValue, setRenameValue] = useState('');
  const [, forceUpdate] = useState(0);

  const handleCreate = () => {
    const name = newName.trim();
    if (!name) return;
    onNew(name);
    setNewName('');
  };

  const handleRename = (oldName) => {
    const name = renameValue.trim();
    if (renaming !== oldName || !name || name === oldName) { setRenaming(null); return; }
    if (layouts.some(l => l.name === name)) { toast(`There already is a layout "${name}".`, 'error'); return; }
    renameNamedLayout(beamline, oldName, name);
    if (currentLayout === oldName) onRenamed(name);
    setRenaming(null);
    forceUpdate(n => n + 1);
  };

  const handleDelete = async (name) => {
    if (!await confirm({ title: 'Delete layout', message: `Delete "${name}" from this browser? A copy in Git is not touched.`, action: 'Delete', danger: true })) return;
    deleteNamedLayout(beamline, name);
    if (currentLayout === name) onDeleted();
    forceUpdate(n => n + 1);
  };

  return (
    <Modal title="Layout Manager" onClose={onClose} className="bll-lm-modal">
          <div className="bll-lm-create">
            <input className="settings-input" value={newName}
              onChange={e => setNewName(e.target.value)}
              placeholder="New layout name..."
              onKeyDown={e => e.key === 'Enter' && handleCreate()} />
            <button className="bl-btn bl-btn--sm bl-btn--primary" onClick={handleCreate} disabled={!newName.trim()}>
              + Create
            </button>
          </div>

          {/* Git remote layouts */}
          {gitLayouts && gitLayouts.length > 0 && (
            <div className="bll-lm-section">
              <div className="bll-lm-section-title"><Cloud size={14} aria-hidden="true" /> Git repository</div>
              <div className="bll-lm-list">
                {gitLayouts.map(l => (
                  <div key={l.name} className="bll-lm-item">
                    <button className="bll-lm-name" onClick={() => onLoadFromGit(l.name)}>
                      <span>{l.name}</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Local layouts */}
          <div className="bll-lm-section">
            {gitLayouts && gitLayouts.length > 0 && (
              <div className="bll-lm-section-title"><HardDrive size={14} aria-hidden="true" /> This browser</div>
            )}
            <div className="bll-lm-list">
              {layouts.length === 0 && <div className="bll-picker-empty">No saved layouts yet</div>}
              {layouts.map(l => (
                <div key={l.name} className={`bll-lm-item ${l.name === currentLayout ? 'active' : ''}`}>
                  {renaming === l.name ? (
                    <input className="settings-input bll-lm-rename" value={renameValue} autoFocus
                      onChange={e => setRenameValue(e.target.value)}
                      onKeyDown={e => e.key === 'Enter' && handleRename(l.name)}
                      onBlur={() => handleRename(l.name)} />
                  ) : (
                    <button className="bll-lm-name" onClick={() => onLoad(l.name)}>
                      <span>{l.name}</span>
                      <span className="bll-lm-meta">{l.nodeCount} elements</span>
                    </button>
                  )}
                  <div className="bll-lm-actions">
                    <button className="bl-btn bl-btn--sm" onClick={() => { setRenaming(l.name); setRenameValue(l.name); }} title="Rename" aria-label={`Rename ${l.name}`}><Pencil size={14} /></button>
                    <button className="bl-btn bl-btn--sm" onClick={() => handleDelete(l.name)} title="Delete" aria-label={`Delete ${l.name}`}><Trash2 size={14} /></button>
                  </div>
                </div>
              ))}
            </div>
          </div>
    </Modal>
  );
}

// ─── Custom Glyph Modal ─────────────────────────────────────────────────

export function CustomGlyphModal({ onClose, onSave }) {
  const { toast } = useDialogs();
  const [glyphs, setGlyphs] = useState(() => [...customGlyphs]);
  const [editIdx, setEditIdx] = useState(-1);
  const [typeName, setTypeName] = useState('');
  const [label, setLabel] = useState('');
  const [category, setCategory] = useState('infra');
  const [svgCode, setSvgCode] = useState('');

  const startNew = () => { setEditIdx(-1); setTypeName(''); setLabel(''); setCategory('infra'); setSvgCode(''); };

  const startEdit = (idx) => {
    const g = glyphs[idx];
    setEditIdx(idx);
    setTypeName(g.type.replace(/^custom-/, ''));
    setLabel(g.label);
    setCategory(g.category);
    setSvgCode(g.svg);
  };

  const parsedSvg = useMemo(() => {
    let inner = svgCode.trim();
    const match = inner.match(/<svg[^>]*>([\s\S]*)<\/svg>/i);
    if (match) inner = match[1];
    return inner.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/on\w+\s*=/gi, '');
  }, [svgCode]);

  const handleSaveGlyph = () => {
    if (!typeName || !label || !svgCode) return;
    const t = `custom-${typeName.replace(/^custom-/, '').replace(/[^a-z0-9-]/gi, '-').toLowerCase()}`;
    const newGlyph = { type: t, label, category, svg: parsedSvg };
    let updated;
    if (editIdx >= 0) {
      updated = [...glyphs];
      updated[editIdx] = newGlyph;
    } else {
      if (glyphs.some(g => g.type === t)) { toast('A custom glyph with this type already exists.', 'error'); return; }
      updated = [...glyphs, newGlyph];
    }
    setGlyphs(updated);
    saveCustomGlyphs(updated);
    startNew();
    onSave();
  };

  const handleDeleteGlyph = (idx) => {
    const updated = glyphs.filter((_, i) => i !== idx);
    setGlyphs(updated);
    saveCustomGlyphs(updated);
    if (editIdx === idx) startNew();
    onSave();
  };

  return (
    <Modal title="Custom Glyph Icons" onClose={onClose} className="bll-custom-glyph-modal">
          <div className="bll-custom-layout">
            <div className="bll-custom-list">
              {glyphs.map((g, i) => (
                <div key={g.type} className={`bll-custom-item ${editIdx === i ? 'active' : ''}`}>
                  <button className="bll-custom-item-btn" onClick={() => startEdit(i)}>
                    <svg width={24} height={24} viewBox="0 0 48 48" fill="none"
                      dangerouslySetInnerHTML={{ __html: g.svg.replace(/<script[\s\S]*?<\/script>/gi, '') }} />
                    <span>{g.label}</span>
                  </button>
                  <button className="bl-btn bl-btn--sm" onClick={() => handleDeleteGlyph(i)} title="Delete" aria-label={`Delete ${g.label}`}><Trash2 size={14} /></button>
                </div>
              ))}
              {glyphs.length === 0 && <div className="bll-picker-empty">No custom glyphs yet</div>}
              <button className="bl-btn bl-btn--sm bl-btn--primary" onClick={startNew} style={{ marginTop: 8 }}>+ New Glyph</button>
            </div>
            <div className="bll-custom-editor">
              <div className="bl-tpl-field">
                <label className="bl-tpl-field-label">Type ID</label>
                <input className="settings-input" value={typeName} onChange={e => setTypeName(e.target.value)} placeholder="my-glyph" />
              </div>
              <div className="bl-tpl-field">
                <label className="bl-tpl-field-label">Display Label</label>
                <input className="settings-input" value={label} onChange={e => setLabel(e.target.value)} placeholder="My Custom Glyph" />
              </div>
              <div className="bl-tpl-field">
                <label className="bl-tpl-field-label">Category</label>
                <select className="settings-input" value={category} onChange={e => setCategory(e.target.value)}>
                  {PALETTE_CATEGORIES.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
                </select>
              </div>
              <div className="bl-tpl-field">
                <label className="bl-tpl-field-label">SVG Code (48×48 viewBox)</label>
                <textarea className="settings-input bll-custom-svg-input" rows={6} value={svgCode}
                  onChange={e => setSvgCode(e.target.value)}
                  placeholder={'<circle cx="24" cy="24" r="20" stroke="#4488ff" stroke-width="2" fill="rgba(68,136,255,0.2)"/>'} />
              </div>
              {parsedSvg && (
                <div className="bl-tpl-field">
                  <label className="bl-tpl-field-label">Preview</label>
                  <div className="bll-custom-preview">
                    <svg width={48} height={48} viewBox="0 0 48 48" fill="none"
                      dangerouslySetInnerHTML={{ __html: parsedSvg }} />
                  </div>
                </div>
              )}
              <button className="bl-btn bl-btn--sm bl-btn--primary" onClick={handleSaveGlyph}
                disabled={!typeName || !label || !svgCode}>
                {editIdx >= 0 ? 'Update glyph' : 'Add glyph'}
              </button>
            </div>
          </div>
    </Modal>
  );
}
