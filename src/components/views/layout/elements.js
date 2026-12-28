/** What the layout editor knows about its elements: categories, colours, devices, handles. */
import { Position } from '@xyflow/react';
import { GLYPH_TYPES } from '../../glyphs/DeviceGlyphs.jsx';
import { customGlyphs } from './storage.js';

// ─── Glyph type → device family mapping (for picker filtering) ──────────
export const GLYPH_FAMILY_MAP = {
  quadrupole: 'mag', dipole: 'mag', corrector: 'mag', solenoid: 'mag', ps: 'mag',
  camera: 'cam',
  bpm: 'bpm',
  motor: 'mot',
  vac: 'vac', valve: 'vac', 'turbo-pump': 'vac',
  cooling: 'cool',
  io: 'io',
};

// ─── PPT-style category colors ──────────────────────────────────────────
export const CATEGORY_COLORS = {
  source:      { bg: '#ff660018', border: '#ff6600' },
  accelerator: { bg: '#ff880018', border: '#ff8800' },
  magnet:      { bg: '#4488ff18', border: '#4488ff' },
  optics:      { bg: '#534AB718', border: '#534AB7' },
  diagnostic:  { bg: '#00cccc18', border: '#00cccc' },
  detector:    { bg: '#3DD68C18', border: '#3DD68C' },
  vacuum:      { bg: '#88888818', border: '#999' },
  motion:      { bg: '#ccaa0018', border: '#ccaa00' },
  infra:       { bg: '#88668818', border: '#886688' },
  beamline:    { bg: '#22c55e18', border: '#22c55e' },
};

export function getCategoryForGlyph(glyphType) {
  const entry = GLYPH_TYPES.find(g => g.type === glyphType);
  if (entry) return entry.category;
  const custom = customGlyphs.find(g => g.type === glyphType);
  return custom?.category || 'infra';
}

// ─── Helper: map beamline glyphType to widget family code ──────────────
export const GLYPH_TO_FAMILY = {
  camera: 'cam',
  flag: 'mot',
  bpm: 'bpm',
  bcm: 'generic',
  'vacuum-gauge': 'vac',
  'vacuum-valve': 'vac',
  solenoid: 'mag',
  corrector: 'mag',
  quadrupole: 'mag',
  dipole: 'mag',
  'rf-cavity': 'rf',
  'turbo-pump': 'generic',
  'electron-gun': 'generic',
  io: 'io',
};

// ─── Helper: resolve devices array from node data (backward compat) ─────
export function resolveDevices(data) {
  if (data.devices?.length > 0) return data.devices;
  if (data.deviceId) return [{ id: data.deviceId, name: data.label, pvPrefix: data.pvPrefix, family: data.family, iocName: data.sublabel }];
  if (data.pvPrefix) return [{ id: data.id, name: data.label, pvPrefix: data.pvPrefix, family: data.family || GLYPH_TO_FAMILY[data.glyphType] || 'generic', iocName: data.sublabel }];
  return [];
}

export function resolveDevicesWithCatalog(layoutDevices, catalogDevices) {
  return layoutDevices
    .map((d) => {
      const byId = catalogDevices.find((dev) => dev.id === d.id);
      if (byId) return byId;
      const byName = d.name ? catalogDevices.find((dev) => dev.name === d.name) : null;
      return byName || d;
    })
    .filter((d) => d.pvPrefix || d.family);
}

export function toHandlePosition(value, fallback) {
  switch (String(value || '').toLowerCase()) {
    case 'left': return Position.Left;
    case 'right': return Position.Right;
    case 'top': return Position.Top;
    case 'bottom': return Position.Bottom;
    default: return fallback;
  }
}

export function getAutoHandlePositions(angle = 0) {
  const normalized = ((Number(angle) % 360) + 360) % 360;

  if (normalized >= 45 && normalized < 135) {
    return { target: Position.Top, source: Position.Bottom };
  }
  if (normalized >= 135 && normalized < 225) {
    return { target: Position.Right, source: Position.Left };
  }
  if (normalized >= 225 && normalized < 315) {
    return { target: Position.Bottom, source: Position.Top };
  }
  return { target: Position.Left, source: Position.Right };
}

export function resolveHandlePositions(data = {}) {
  const angle = data.rotation ?? data.nodeRotation ?? data.glyphRotation ?? 0;
  const auto = getAutoHandlePositions(angle);
  return {
    target: toHandlePosition(data.targetPosition, auto.target),
    source: toHandlePosition(data.sourcePosition, auto.source),
  };
}

export const PALETTE_CATEGORIES = [
  { key: 'source',      label: 'Source' },
  { key: 'accelerator', label: 'Accelerator' },
  { key: 'magnet',      label: 'Magnets' },
  { key: 'optics',      label: 'Optics' },
  { key: 'diagnostic',  label: 'Diagnostics' },
  { key: 'detector',    label: 'Detectors' },
  { key: 'vacuum',      label: 'Vacuum' },
  { key: 'beamline',    label: 'Beam Line' },
  { key: 'motion',      label: 'Motion' },
  { key: 'infra',       label: 'Infrastructure' },
];
