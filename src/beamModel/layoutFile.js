/**
 * The layout file (dashboard/layouts/<name>.json) ↔ React Flow nodes and edges.
 *
 * The file holds the drawing: positions, colours, groups, labels, PV prefixes.
 * What exists along the beam and how it is connected is also written as a
 * beam model next to it (<name>.beam.json); an element's `component` names
 * its component there.
 */

const EDGE_LOOK = {
  type: 'default',
  style: { stroke: '#4488ff', strokeWidth: 2 },
  markerEnd: { type: 'arrowclosed', color: '#4488ff' },
};

/** Devices of an element, from any of the forms older files used. */
export function elementDevices(el) {
  if (el.devices?.length > 0) return el.devices;
  if (el.deviceId) return [{ id: el.deviceId, name: el.label, pvPrefix: el.pvPrefix, family: el.family, iocName: el.sublabel }];
  if (el.device) return [{ id: el.device, name: el.label }];
  if (el.pvPrefix) return [{ id: el.id, name: el.label, pvPrefix: el.pvPrefix, family: el.family }];
  return [];
}

const randomId = () => `el-${Math.random().toString(36).slice(2, 8)}`;

/** Fields that live on the React Flow node; a copy inside `data` would go stale. */
const NODE_FIELDS = ['id', 'type', 'parentId', 'x', 'y'];

function withoutNodeFields(data) {
  const rest = { ...data };
  for (const f of NODE_FIELDS) delete rest[f];
  return rest;
}

export function layoutToFlow(layout) {
  const elements = layout.elements || [];
  const nodes = elements.map((el) => {
    const type = el.type || 'device';
    return {
      id: el.id || randomId(),
      type,
      position: { x: Number(el.x) || 0, y: Number(el.y) || 0 },
      ...(el.parentId ? { parentId: el.parentId } : {}),
      ...(type === 'group' ? { style: { zIndex: -1 } } : {}),
      data: {
        ...withoutNodeFields(el),
        ...(type === 'device' ? { label: el.label ?? '?', glyphType: el.glyphType || 'generic' } : {}),
        ...(el.device && !el.devices ? { devices: [{ id: el.device, name: el.label }] } : {}),
      },
    };
  });
  // React Flow needs a parent before its children; a missing parent would hide the child.
  const ids = new Set(nodes.map(n => n.id));
  for (const n of nodes) if (n.parentId && !ids.has(n.parentId)) delete n.parentId;
  nodes.sort((a, b) => (a.parentId ? 1 : 0) - (b.parentId ? 1 : 0));
  const edges = (layout.connections || [])
    .filter(c => ids.has(c.from) && ids.has(c.to))
    .map((c, i) => ({ id: `e-${i}-${c.from}-${c.to}`, source: c.from, target: c.to, ...EDGE_LOOK }));
  return { nodes, edges };
}

export function flowToLayout({ beamline, name, nodes, edges }) {
  return {
    beamline,
    layout: name || 'untitled',
    elements: nodes.map(n => ({
      id: n.id,
      type: n.type,
      ...(n.parentId ? { parentId: n.parentId } : {}),
      ...withoutNodeFields(n.data || {}),
      x: Math.round(n.position.x),
      y: Math.round(n.position.y),
    })),
    connections: edges.map(e => ({ from: e.source, to: e.target })),
  };
}
