/**
 * Layout ↔ beam model (`argus.beam-model/2`).
 *
 * Export writes what the drawing says about the machine. When the layout came
 * from a model, that model is the base: optics, bindings, girders and anything
 * else the canvas does not show are carried over.
 *
 * Import turns a model into a drawing. With the matching layout file (or the
 * layout already open) known components keep their place and look; the others
 * are laid out by survey coordinates, else by `s`, else in path order.
 */
import { SCHEMA_V2, UNDRAWN_TYPES, glyphOfComponent, normaliseType, tagsWithGlyph, typeOfGlyph } from './vocabulary.js';
import { checkBeamModel, placementComponent, placementKey } from './read.js';
import { linksOfModel, pathsOfLinks, sameLinks } from './topology.js';
import { elementDevices } from './layoutFile.js';

const slug = (s) => String(s || '').trim().replace(/[^A-Za-z0-9_.:-]+/g, '-').replace(/^-+|-+$/g, '');

export const componentTypeOf = (c, model) =>
  normaliseType(c.type || (model.definitions || []).find(d => d.id === c.definition)?.type || 'generic');

// ─── Export ─────────────────────────────────────────────────────────────

/** Component id per drawable element: the one it has, else device name, label, element id — whichever is unique. */
function assignIds(elements, reserved) {
  const ids = new Map();
  const used = new Set(reserved);
  for (const el of elements) if (el.component && !used.has(el.component)) { ids.set(el.id, el.component); used.add(el.component); }
  const count = (key) => {
    const m = new Map();
    for (const el of elements) { const k = key(el); if (k) m.set(k, (m.get(k) || 0) + 1); }
    return m;
  };
  const deviceName = (el) => { const d = elementDevices(el); return d.length === 1 ? slug(d[0].name || d[0].id) : ''; };
  const label = (el) => slug(el.label);
  const names = count(deviceName);
  const labels = count(label);
  for (const el of elements) {
    if (ids.has(el.id)) continue;
    const options = [names.get(deviceName(el)) === 1 && deviceName(el), labels.get(label(el)) === 1 && label(el), slug(el.id)];
    let id = options.find(o => o && !used.has(o)) || slug(el.id) || 'element';
    for (let n = 2; used.has(id); n++) id = `${slug(el.id) || 'element'}-${n}`;
    ids.set(el.id, id);
    used.add(id);
  }
  return ids;
}

/**
 * @param {object} layout  layout file contents (see layoutFile.js)
 * @param {object} [base]  the model this layout was imported from
 * @returns {{ model: object, layout: object, report: string[] }}
 *   `layout` is the same drawing with each element's `component` filled in.
 */
export function exportBeamModel(layout, base = null) {
  const report = [];
  const elements = layout.elements || [];
  const isBeamElement = (el) => el.type === 'device' && (el.component || typeOfGlyph(el.glyphType) !== null);
  const linked = new Set((layout.connections || []).flatMap(c => [c.from, c.to]));
  const inBeam = elements.filter(isBeamElement);
  const beamParents = new Set(inBeam.map(e => e.parentId).filter(Boolean));
  // A module is a component when beam elements sit in it or links go through it.
  const drawable = elements.filter(el => isBeamElement(el)
    || (el.type === 'group' && (beamParents.has(el.id) || linked.has(el.id) || el.component)));

  const drawnBefore = new Set(layout.drawnComponents || []);
  const baseComponents = new Map((base?.components || []).map(c => [c.id, c]));
  const onCanvas = new Set(drawable.map(e => e.component).filter(Boolean));
  const deleted = new Set([...drawnBefore].filter(id => baseComponents.has(id) && !onCanvas.has(id)));
  const kept = [...baseComponents.keys()].filter(id => !deleted.has(id) && !onCanvas.has(id));
  const ids = assignIds(drawable, kept);

  const leftOut = elements.filter(el => el.type === 'device' && !isBeamElement(el));
  if (leftOut.length) {
    report.push(`${leftOut.length} element${leftOut.length === 1 ? ' is' : 's are'} control equipment, kept in the layout file only: ${leftOut.map(e => e.label || e.id).slice(0, 8).join(', ')}${leftOut.length > 8 ? '…' : ''}.`);
  }
  if (deleted.size) report.push(`Removed from the model because they were deleted from the layout: ${[...deleted].join(', ')}.`);

  const byElement = new Map(elements.map(e => [e.id, e]));
  const drawnComponents = drawable.map((el) => {
    const id = ids.get(el.id);
    const old = baseComponents.get(id);
    const c = old ? structuredClone(old) : { id };
    const oldType = old ? componentTypeOf(old, base) : null;
    const glyph = el.glyphType || (el.type === 'group' ? null : 'generic');
    if (el.type === 'group' && !old) {
      c.type = glyph && glyph !== 'generic' ? typeOfGlyph(glyph) || 'generic' : 'generic';
      c.tags = [...tagsWithGlyph(c.tags, glyph, c.type).filter(t => t !== 'module'), 'module'];
    } else if (!old || (glyph && glyphOfComponent(old, oldType) !== glyph)) {
      const type = typeOfGlyph(glyph) || 'generic';
      if (old && type !== oldType) {
        report.push(`${id}: type changed from ${oldType} to ${type}.`);
        delete c.definition;
      }
      c.type = type;
      const tags = tagsWithGlyph(c.tags, glyph, type);
      if (tags.length) c.tags = tags; else delete c.tags;
    }
    if (el.label && el.label !== id && el.label !== c.name) c.name = el.label;
    const names = elementDevices(el).map(d => d.name || d.id).filter(n => n && n !== id && n !== c.name);
    if (names.length) c.aliases = [...new Set([...(c.aliases || []), ...names])];
    const parent = el.parentId && ids.get(el.parentId);
    // Where the module on the canvas is a component, it decides; a containment the canvas does not show is kept.
    if (parent) c.contained_in = parent;
    else if (c.contained_in && drawable.some(e => ids.get(e.id) === c.contained_in && e.type === 'group')) delete c.contained_in;
    if (el.parentId && !byElement.has(el.parentId)) delete c.contained_in;
    return c;
  });

  const modelId = base?.model?.id || slug(`${layout.beamline || 'beamline'}-${layout.layout || 'layout'}`).toLowerCase();
  const model = {
    ...(base ? structuredClone(base) : {}),
    schema_version: SCHEMA_V2,
    model: base?.model ? structuredClone(base.model) : { id: modelId, name: layout.layout || modelId, source: 'epik8s-dashboard' },
  };
  if (!base) {
    model.facility = { id: slug(layout.beamline).toLowerCase() || 'facility', name: layout.beamline || 'facility' };
    model.systems = [{ id: modelId, name: layout.layout || modelId, kind: 'Beamline' }];
    model.provenance = { converter: 'epik8s-dashboard' };
  }
  model.components = [
    ...drawnComponents,
    ...kept.map(id => dropReferences(structuredClone(baseComponents.get(id)), deleted)),
  ];
  for (const c of drawnComponents) dropReferences(c, deleted);

  const links = (layout.connections || [])
    .filter(c => ids.has(c.from) && ids.has(c.to))
    .map(c => [ids.get(c.from), ids.get(c.to)]);
  // Undrawn placements (drifts, markers) are bridged on the canvas, so compare with the bridged base.
  if (base && deleted.size === 0 && sameLinks(links, linksOfModel(withoutUndrawn(base, new Set(ids.values()))))) {
    // `model` already is a copy of the base: its paths stand as they are.
  } else {
    if (base?.paths?.length) report.push('The beam path was edited: paths were rebuilt from the links on the canvas.');
    rebuildPaths(model, links, base, modelId);
    if (base) pruneValues(model, report);
  }
  const free = drawnComponents.filter(c => !c.tags?.includes('module') && !c.contained_in
    && !(model.paths || []).some(p => p.placements.some(pl => placementComponent(pl) === c.id)));
  if (free.length) {
    report.push(`${free.length} component${free.length === 1 ? ' is' : 's are'} not linked, so not on a beam path: ${free.map(c => c.id).slice(0, 8).join(', ')}${free.length > 8 ? '…' : ''}.`);
  }

  const outLayout = {
    ...layout,
    elements: elements.map(el => (ids.has(el.id) ? { ...el, component: ids.get(el.id) } : el)),
    drawnComponents: [...ids.values()],
  };
  return { model, layout: outLayout, report };
}

function dropReferences(c, gone) {
  for (const rel of ['mounted_on', 'contained_in']) if (gone.has(c[rel])) delete c[rel];
  if (c.fiducials) c.fiducials = c.fiducials.filter(f => !gone.has(f));
  return c;
}

function rebuildPaths(model, links, base, modelId) {
  const { paths, connections } = pathsOfLinks(links);
  const free = new Map((base?.paths || []).map(p => [p.id, p]));
  const system = base?.paths?.[0]?.system || model.systems?.[0]?.id;
  const usedIds = new Set();
  const built = paths.map((p, i) => {
    // Keep the identity of the base path it shares most elements with.
    let best = null;
    let score = 0;
    for (const b of free.values()) {
      const common = b.placements.filter(pl => p.placements.includes(placementComponent(pl))).length;
      if (common > score) { best = b; score = common; }
    }
    if (best) free.delete(best.id);
    const old = new Map((best?.placements || []).map(pl => [placementComponent(pl), pl]));
    let id = best?.id || (paths.length === 1 ? `${modelId}-path` : `${modelId}-path-${i + 1}`);
    while (usedIds.has(id) || (!best && free.has(id))) id += '-new';
    usedIds.add(id);
    const { placements: _p, topology: _t, reference, length: _l, ...meta } = best || {};
    return {
      ...meta, id, ...(system && !meta.system ? { system } : {}), topology: p.topology,
      ...(reference && p.placements.includes(reference) ? { reference } : {}),
      placements: p.placements.map(c => old.get(c) || c),
    };
  });
  model.paths = built;
  model.connections = connections.map(c => ({
    kind: c.kind,
    from: { path: built[c.from[0]].id, ...(c.from[1] ? { component: c.from[1] } : {}) },
    to: { path: built[c.to[0]].id, ...(c.to[1] ? { component: c.to[1] } : {}) },
  }));
}

/** After an edit, drop what now points at nothing; the report says how much. */
function pruneValues(model, report) {
  const components = new Set(model.components.map(c => c.id));
  const placed = new Map(model.paths.map(p => [p.id, new Set(p.placements.flatMap(pl => [placementKey(pl), placementComponent(pl)]))]));
  let dropped = 0;
  const known = (b) => (!b.component || components.has(b.component)) && (!b.path || placed.has(b.path));
  model.datasets = (model.datasets || []).filter((d) => {
    if (d.path && !placed.has(d.path)) { dropped += Object.keys(d.values || {}).length || 1; return false; }
    for (const key of Object.keys(d.values || {})) {
      if (!(d.path ? placed.get(d.path).has(key) : components.has(key))) { delete d.values[key]; dropped++; }
    }
    if (d.fields) d.fields = d.fields.filter(f => placed.has(f.path));
    if (d.boundaries) d.boundaries = d.boundaries.filter(known);
    return true;
  });
  if (model.boundaries) model.boundaries = model.boundaries.filter(known);
  if (model.external_bindings) model.external_bindings = model.external_bindings.filter(b => components.has(b.component));
  if (dropped) report.push(`${dropped} dataset value${dropped === 1 ? '' : 's'} dropped: the element is no longer on that path.`);
}

// ─── Import ─────────────────────────────────────────────────────────────

const GAP_X = 130;
const ROW = 170;

/** The model with undrawn placements removed, so that links bridge drifts and markers. */
function withoutUndrawn(model, drawn) {
  const keep = (id) => drawn.has(id);
  return {
    paths: (model.paths || []).map(p => ({ ...p, placements: (p.placements || []).filter(pl => keep(placementComponent(pl))) })),
    connections: (model.connections || []).map(c => ({
      ...c,
      from: resolveEnd(model, c.from, keep, -1),
      to: resolveEnd(model, c.to, keep, 1),
    })),
  };
}

/** A connection end on an undrawn component moves to the nearest drawn one along the path. */
function resolveEnd(model, end, keep, step) {
  if (!end.component) return end;
  const pls = (model.paths || []).find(p => p.id === end.path)?.placements || [];
  let i = pls.findIndex(p => placementKey(p) === end.component || placementComponent(p) === end.component);
  while (i >= 0 && i < pls.length && !keep(placementComponent(pls[i]))) i += step;
  return pls[i] ? { path: end.path, component: placementKey(pls[i]) } : { path: end.path };
}

function shouldDraw(c, model, known) {
  return known.has(c.id) || !UNDRAWN_TYPES.has(componentTypeOf(c, model));
}

/** Where each component of a path is: { mode, at: Map(component → {x, y, s}) }. */
function coordinates(model) {
  const pose = new Map();
  const s = new Map();
  for (const p of model.paths || []) {
    for (const pl of p.placements || []) if (typeof pl === 'object' && pl.s != null) s.set(`${p.id}/${pl.component}`, pl.s);
  }
  const placementOf = new Map((model.paths || []).map(p => [p.id, new Map(p.placements.map(pl => [placementKey(pl), placementComponent(pl)]))]));
  // Design values win over measured ones; a survey over both for poses.
  const rank = (d) => (d.category === 'survey' ? 0 : d.kind === 'design' ? 1 : 2);
  for (const d of [...(model.datasets || [])].sort((a, b) => rank(a) - rank(b))) {
    for (const [key, v] of Object.entries(d.values || {})) {
      const id = placementOf.get(d.path)?.get(key) || key;
      if (v.geometry?.x != null && v.geometry?.y != null && !pose.has(id)) pose.set(id, [v.geometry.x, v.geometry.y]);
      if (v.s != null && !s.has(`${d.path}/${id}`)) s.set(`${d.path}/${id}`, v.s);
    }
  }
  for (const c of model.components || []) {
    const g = c.geometry?.placement;
    if (g?.x != null && g?.y != null && !pose.has(c.id)) pose.set(c.id, [g.x, g.y]);
  }
  return { pose, s };
}

function autoPositions(model, drawn) {
  const { pose, s } = coordinates(model);
  const at = new Map();
  const onPath = (model.paths || []).map(p => ({ ...p, ids: p.placements.map(placementComponent).filter(id => drawn.has(id)) }));
  const placed = new Set(onPath.flatMap(p => p.ids));

  const posed = [...placed].filter(id => pose.has(id));
  if (posed.length > 1 && posed.length >= placed.size / 2) {
    // A plan view. The scale opens the closest neighbours up; what still overlaps can be dragged apart.
    const steps = onPath.flatMap(p => p.ids.slice(1).map((id, i) => {
      const [a, b] = [pose.get(p.ids[i]), pose.get(id)];
      return a && b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : 0;
    })).filter(d => d > 1e-6).sort((a, b) => a - b);
    const xs = posed.map(id => pose.get(id)[0]);
    const ys = posed.map(id => pose.get(id)[1]);
    const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) || 1;
    if (steps.length) {
      const scale = Math.min(GAP_X / steps[Math.floor(steps.length / 4)], 12000 / span);
      const [x0, y0] = [Math.min(...xs), Math.max(...ys)];
      for (const id of posed) {
        const [x, y] = pose.get(id);
        at.set(id, { x: Math.round((x - x0) * scale), y: Math.round((y0 - y) * scale) });
      }
      // The survey may not cover every branch: what it misses goes beside the element it follows.
      const before = new Map(linksOfModel(withoutUndrawn(model, drawn)).map(([a, b]) => [b, a]));
      for (const p of onPath) for (const id of p.ids) {
        if (at.has(id)) continue;
        const near = at.get(before.get(id)) || { x: 0, y: 0 };
        at.set(id, { x: near.x + GAP_X, y: near.y + (p.ids[0] === id ? ROW : 0) });
      }
      return { at, mode: 'survey' };
    }
  }

  const hasS = onPath.some(p => p.ids.length > 1 && p.ids.every(id => s.has(`${p.id}/${id}`)));
  const starts = new Map(); // path id → x, row
  let rows = 0;
  const place = (p) => {
    if (starts.has(p.id)) return;
    const origin = { x: 0, row: null };
    starts.set(p.id, origin);
    const into = (model.connections || []).find(c => c.to?.path === p.id && !c.to.component && c.from?.path !== p.id);
    const source = into && onPath.find(q => q.id === into.from.path);
    if (source) {
      place(source);
      const comp = into.from.component && source.placements.find(pl => placementKey(pl) === into.from.component);
      const anchor = at.get(comp ? placementComponent(comp) : source.ids.at(-1));
      if (anchor) {
        origin.x = anchor.x + GAP_X;
        if (into.kind === 'continue' && !into.from.component && ![...starts].some(([id, o]) => id !== p.id && o.continues === source.id)) {
          origin.row = starts.get(source.id).row;
          origin.continues = source.id;
        }
      }
    }
    if (origin.row === null) origin.row = rows++;
    const values = p.ids.map(id => s.get(`${p.id}/${id}`));
    const useS = values.length > 1 && values.every(v => v != null);
    const gaps = useS ? values.slice(1).map((v, i) => v - values[i]).filter(g => g > 1e-6).sort((a, b) => a - b) : [];
    const scale = gaps.length ? GAP_X / gaps[Math.floor(gaps.length / 4)] : 0;
    let x = origin.x - GAP_X;
    p.ids.forEach((id, i) => {
      // Proportional to s, but never overlapping and never a gap wider than three elements.
      const step = i > 0 && scale ? Math.min(Math.max((values[i] - values[i - 1]) * scale, GAP_X), GAP_X * 3) : GAP_X;
      x += step;
      if (!at.has(id)) at.set(id, { x: Math.round(x), y: origin.row * ROW });
    });
  };
  onPath.forEach(place);
  return { at, mode: hasS ? 's' : 'order' };
}

/**
 * @param {object} model   a v2 document (see readBeamModels)
 * @param {object} [known] a layout file to take positions, looks and devices from
 * @returns {{ layout: object, mode: string, summary: object, warnings: string[] }}
 */
export function importBeamModel(model, known = null) {
  const { errors, warnings } = checkBeamModel(model);
  if (errors.length) throw new Error(`The beam model is not consistent: ${errors.slice(0, 5).join(' ')}${errors.length > 5 ? ` (+${errors.length - 5} more)` : ''}`);

  // A known drawing matches by component id; one never exported matches by the ids an export would give it.
  const drawing = known?.elements?.length ? exportBeamModel(known).layout : null;
  const byComponent = new Map((drawing?.elements || []).filter(e => e.component).map(e => [e.component, e]));
  const components = (model.components || []).filter(c => shouldDraw(c, model, byComponent));
  const drawn = new Set(components.map(c => c.id));
  const { at, mode } = autoPositions(model, drawn);

  const absolute = (el) => {
    const parent = el.parentId && drawing.elements.find(e => e.id === el.parentId);
    return parent ? { x: el.x + parent.x, y: el.y + parent.y } : { x: el.x, y: el.y };
  };
  const bottom = Math.max(0, ...[...at.values()].map(p => p.y));
  const perContainer = new Map();
  let tray = 0;
  const elements = [];
  const added = [];
  const idOf = new Map();
  for (const c of components) {
    const old = byComponent.get(c.id);
    const type = componentTypeOf(c, model);
    if (old) {
      const glyph = old.glyphType && typeOfGlyph(old.glyphType) === type ? old.glyphType : glyphOfComponent(c, type);
      const label = old.label || c.name || c.id;
      elements.push(old.type === 'group' ? { ...old, label } : { ...old, label, glyphType: glyph });
      idOf.set(c.id, old.id);
      continue;
    }
    let pos = at.get(c.id);
    if (!pos && c.contained_in && at.has(c.contained_in)) {
      const host = at.get(c.contained_in);
      const n = (perContainer.get(c.contained_in) || 0) + 1;
      perContainer.set(c.contained_in, n);
      pos = { x: host.x, y: host.y + n * 80 };
    }
    // Not on a path: a tray under the drawing.
    pos ||= { x: (tray % 12) * GAP_X, y: bottom + ROW + Math.floor(tray++ / 12) * 90 };
    const id = `c-${slug(c.id)}`;
    elements.push({ id, type: 'device', component: c.id, label: c.name || c.id, glyphType: glyphOfComponent(c, type),
      devices: [], width: 90, height: 60, rotation: 0, x: pos.x, y: pos.y });
    idOf.set(c.id, id);
    added.push(c.id);
  }

  // The rest of the known drawing: shapes, labels, control equipment. Beam elements the model lacks are dropped.
  const removed = [];
  for (const el of drawing?.elements || []) {
    if (el.component) { if (!idOf.has(el.component)) removed.push(el.component); } else elements.push(el);
  }
  const present = new Set(elements.map(e => e.id));
  const layoutElements = elements.map((el) => {
    if (!el.parentId || present.has(el.parentId)) return el;
    const { parentId: _gone, ...rest } = el;
    return { ...rest, ...absolute(el) };
  });

  // Links between control equipment are not the model's: keep them.
  const connections = linksOfModel(withoutUndrawn(model, drawn))
    .filter(([a, b]) => idOf.has(a) && idOf.has(b))
    .map(([a, b]) => ({ from: idOf.get(a), to: idOf.get(b) }));
  const equipment = new Set((drawing?.elements || []).filter(e => !e.component).map(e => e.id));
  for (const c of drawing?.connections || []) {
    if ((equipment.has(c.from) || equipment.has(c.to)) && present.has(c.from) && present.has(c.to)) connections.push(c);
  }

  const undrawn = (model.components || []).length - components.length;
  return {
    layout: {
      ...(known ? { beamline: known.beamline, layout: known.layout } : { beamline: model.facility?.name || model.facility?.id, layout: model.model.name || model.model.id }),
      elements: layoutElements,
      connections,
      drawnComponents: [...drawn],
    },
    mode,
    summary: { components: components.length, added, removed, kept: components.length - added.length,
      undrawn, paths: (model.paths || []).length, links: connections.length },
    warnings,
  };
}

