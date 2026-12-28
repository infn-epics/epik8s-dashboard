import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { getGlyph, GLYPH_TYPES } from '../../glyphs/DeviceGlyphs.jsx';
import { PALETTE_CATEGORIES } from './elements.js';
import { customGlyphs } from './storage.js';

const SHAPES = [
  { shapeType: 'line', label: 'Line', icon: <line x1="2" y1="9" x2="22" y2="9" stroke="#22c55e" strokeWidth="3" /> },
  { shapeType: 'rect', label: 'Rectangle', icon: <rect x="1" y="1" width="22" height="16" rx="2" fill="rgba(255,136,0,0.15)" stroke="#ff8800" strokeWidth="1.5" /> },
  { shapeType: 'circle', label: 'Circle', icon: <circle cx="12" cy="9" r="8" fill="rgba(68,136,255,0.1)" stroke="#4488ff" strokeWidth="1.5" /> },
  { shapeType: 'arc', label: 'Arc', icon: <path d="M2,16 Q12,0 22,16" fill="none" stroke="#4488ff" strokeWidth="1.5" /> },
];

function Section({ title, startOpen = true, children }) {
  const [open, setOpen] = useState(startOpen);
  const Caret = open ? ChevronDown : ChevronRight;
  return (
    <section className="bll-palette-section">
      <button type="button" className="bll-palette-title" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <Caret size={12} aria-hidden="true" /> {title}
      </button>
      {open && children}
    </section>
  );
}

function Item({ payload, onPick, label, children }) {
  return (
    <button type="button" className="bll-palette-item" draggable title={`${label}: drag onto the canvas, or click to add`}
      onDragStart={(e) => {
        e.dataTransfer.setData('application/reactflow', JSON.stringify(payload));
        e.dataTransfer.effectAllowed = 'move';
      }}
      onClick={() => onPick(payload)}>
      {children}
      <span className="bll-palette-label">{label}</span>
    </button>
  );
}

function GlyphIcon({ glyph }) {
  if (glyph.svg) {
    return <svg width={24} height={24} viewBox="0 0 48 48" fill="none" aria-hidden="true" dangerouslySetInnerHTML={{ __html: glyph.svg }} />;
  }
  const Glyph = getGlyph(glyph.type);
  return <Glyph status="ok" size={24} />;
}

/**
 * Elements to put on the canvas. `onPick(payload)` runs on a click; a drag
 * carries the same payload.
 */
export default function Palette({ unplacedDevices, glyphVersion, onPick }) {
  const [search, setSearch] = useState('');
  const q = search.trim().toLowerCase();
  const matches = (...texts) => !q || texts.some(t => t?.toLowerCase().includes(q));

  const byCategory = useMemo(() => {
    const map = {};
    for (const g of [...GLYPH_TYPES, ...customGlyphs]) (map[g.category || 'infra'] ||= []).push(g);
    return map;
    // customGlyphs is module state: glyphVersion says when it changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [glyphVersion]);

  const devices = unplacedDevices.filter(d => matches(d.name, d.pvPrefix, d.iocName, d.family));
  return (
    <aside className="bll-palette" aria-label="Palette">
      <input className="settings-input bll-palette-search" type="search" placeholder="Find an element or device"
        aria-label="Find an element or device" value={search} onChange={e => setSearch(e.target.value)} />
      {!q && (
        <>
          <Section title="Shapes">
            <div className="bll-palette-grid">
              {SHAPES.map(s => (
                <Item key={s.shapeType} label={s.label} payload={{ kind: 'shape', shapeType: s.shapeType }} onPick={onPick}>
                  <svg width="24" height="18" aria-hidden="true">{s.icon}</svg>
                </Item>
              ))}
            </div>
          </Section>
          <Section title="Labels and modules">
            <div className="bll-palette-grid">
              <Item label="Label" payload={{ kind: 'annotation', annotationType: 'label' }} onPick={onPick}><span className="bll-palette-icon">Aa</span></Item>
              <Item label="Beam" payload={{ kind: 'annotation', annotationType: 'beam' }} onPick={onPick}><span className="bll-palette-icon">→</span></Item>
              <Item label="Module" payload={{ kind: 'group' }} onPick={onPick}><span className="bll-palette-icon">▢</span></Item>
            </div>
          </Section>
        </>
      )}
      {PALETTE_CATEGORIES.map(({ key, label }) => {
        const items = (byCategory[key] || []).filter(g => matches(g.label, g.type));
        return items.length > 0 && (
          <Section key={key} title={label}>
            <div className="bll-palette-grid">
              {items.map(g => (
                <Item key={g.type} label={g.label} payload={{ kind: 'glyph', glyphType: g.type, label: g.label }} onPick={onPick}>
                  <GlyphIcon glyph={g} />
                </Item>
              ))}
            </div>
          </Section>
        );
      })}
      {devices.length > 0 && (
        <Section title={`Devices not on the layout (${devices.length})`}>
          <div className="bll-palette-devlist">
            {devices.slice(0, 50).map((dev) => {
              const Glyph = getGlyph(dev.template || dev.family);
              const payload = { kind: 'device', device: { id: dev.id, name: dev.name, iocName: dev.iocName, family: dev.family, template: dev.template, pvPrefix: dev.pvPrefix, zone: dev.zone } };
              return (
                <button type="button" key={dev.id} className="bll-palette-dev" draggable title={`${dev.pvPrefix} (${dev.family})`}
                  onDragStart={(e) => {
                    e.dataTransfer.setData('application/reactflow', JSON.stringify(payload));
                    e.dataTransfer.effectAllowed = 'move';
                  }}
                  onClick={() => onPick(payload)}>
                  <Glyph status="ok" size={16} />
                  <span className="bll-palette-dev-name">{dev.name}</span>
                </button>
              );
            })}
            {devices.length > 50 && <span className="bll-palette-more">{devices.length - 50} more: search to narrow the list</span>}
          </div>
        </Section>
      )}
    </aside>
  );
}
