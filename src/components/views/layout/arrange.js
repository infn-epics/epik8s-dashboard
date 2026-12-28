/** Geometry of the layout editor: absolute positions, align, distribute, removal. Pure functions on React Flow nodes. */

const sizeOf = (n) => ({
  w: n.measured?.width ?? n.data?.width ?? 90,
  h: n.measured?.height ?? n.data?.height ?? 60,
});

export function absolutePosition(node, nodes) {
  const parent = node.parentId && nodes.find(n => n.id === node.parentId);
  return parent
    ? { x: node.position.x + parent.position.x, y: node.position.y + parent.position.y }
    : { ...node.position };
}

/** Move nodes to absolute positions, given as Map(id → {x?, y?}). */
function moveTo(nodes, targets) {
  return nodes.map((n) => {
    const to = targets.get(n.id);
    if (!to) return n;
    const at = absolutePosition(n, nodes);
    return { ...n, position: {
      x: n.position.x + ((to.x ?? at.x) - at.x),
      y: n.position.y + ((to.y ?? at.y) - at.y),
    } };
  });
}

/** The selected nodes, without those whose module is selected too (they move with it). */
function movable(nodes) {
  const selected = new Set(nodes.filter(n => n.selected).map(n => n.id));
  return nodes.filter(n => n.selected && !selected.has(n.parentId))
    .map(n => ({ id: n.id, ...absolutePosition(n, nodes), ...sizeOf(n) }));
}

export function alignSelected(nodes, how) {
  const boxes = movable(nodes);
  if (boxes.length < 2) return nodes;
  const targets = new Map();
  const left = Math.min(...boxes.map(b => b.x));
  const right = Math.max(...boxes.map(b => b.x + b.w));
  const top = Math.min(...boxes.map(b => b.y));
  const bottom = Math.max(...boxes.map(b => b.y + b.h));
  for (const b of boxes) {
    if (how === 'left') targets.set(b.id, { x: left });
    else if (how === 'center') targets.set(b.id, { x: Math.round((left + right - b.w) / 2) });
    else if (how === 'top') targets.set(b.id, { y: top });
    else if (how === 'middle') targets.set(b.id, { y: Math.round((top + bottom - b.h) / 2) });
  }
  return moveTo(nodes, targets);
}

/** Equal gaps between the selected nodes along one axis; the outer two stay. */
export function distributeSelected(nodes, axis) {
  const size = axis === 'x' ? 'w' : 'h';
  const boxes = movable(nodes).sort((a, b) => a[axis] - b[axis]);
  if (boxes.length < 3) return nodes;
  const last = boxes.at(-1);
  const free = last[axis] + last[size] - boxes[0][axis] - boxes.reduce((sum, b) => sum + b[size], 0);
  const gap = free / (boxes.length - 1);
  const targets = new Map();
  let at = boxes[0][axis];
  for (const b of boxes) {
    targets.set(b.id, { [axis]: Math.round(at) });
    at += b[size] + gap;
  }
  return moveTo(nodes, targets);
}

/** Remove the selected nodes and links, and links left without an end. Elements of a removed module stay in place. */
export function removeSelected(nodes, edges) {
  const gone = new Set(nodes.filter(n => n.selected).map(n => n.id));
  const kept = nodes.filter(n => !gone.has(n.id)).map((n) => {
    if (!gone.has(n.parentId)) return n;
    const { parentId: _gone, ...rest } = n;
    return { ...rest, position: absolutePosition(n, nodes) };
  });
  return { nodes: kept, edges: edges.filter(e => !e.selected && !gone.has(e.source) && !gone.has(e.target)) };
}
