/**
 * Reading beam model documents: format detection, bundles, the v1 → v2
 * upgrade, and the checks that make a document usable by the layout editor.
 *
 * The upgrade follows argus-knowledge-hub backend/app/beam_model_core/upgrade.py.
 */
import { SCHEMA_V1, SCHEMA_V2, BUNDLE_V1, BUNDLE_V2, KNOWN_TYPES, normaliseType } from './vocabulary.js';

const versionOf = (doc) => (doc && typeof doc === 'object' && !Array.isArray(doc)
  ? String(doc.schema_version || doc.format || '') : '');

export function isBeamModel(doc) {
  return [SCHEMA_V1, SCHEMA_V2, BUNDLE_V1, BUNDLE_V2].includes(versionOf(doc));
}

/** Every model in a file, as v2. Throws on anything that is not a beam model. */
export function readBeamModels(doc) {
  const v = versionOf(doc);
  const models = v === BUNDLE_V1 || v === BUNDLE_V2 ? (doc.models || []) : [doc];
  if (models.length === 0) throw new Error('The bundle holds no beam model.');
  return models.map(upgrade);
}

const placementOf = (p) => (typeof p === 'string' ? { component: p } : p);
export const placementKey = (p) => (typeof p === 'string' ? p : p.id || p.component);
export const placementComponent = (p) => placementOf(p).component;

const V1_CAPS = { radiation: ['radiation_emission'], beam_dump: ['beam_destination', 'beam_interception'] };
const BEAM_FIELDS = ['species', 'charge', 'rest_mass', 'reference_energy', 'reference_momentum', 'wavelength'];

export function upgrade(doc) {
  const v = versionOf(doc);
  if (v === SCHEMA_V2) return structuredClone(doc);
  if (v !== SCHEMA_V1) throw new Error(`Unsupported beam model version "${v || '(none)'}": expected ${SCHEMA_V2} or ${SCHEMA_V1}.`);

  const d = structuredClone(doc);
  const systems = [];
  const beams = [];
  const photonSystems = new Set();
  for (const s of d.systems || []) {
    const own = s.beams || [];
    if (own.length && own.every(b => b.kind === 'photon')) photonSystems.add(s.id);
    for (const b of own) {
      const parameters = { ...(b.parameters || {}) };
      const beam = { id: b.id, ...(b.name ? { name: b.name } : {}), kind: b.kind || 'particle' };
      for (const f of BEAM_FIELDS) if (f in parameters) { beam[f] = parameters[f]; delete parameters[f]; }
      beam.systems = [s.id];
      if (Object.keys(parameters).length) beam.parameters = parameters;
      beams.push(beam);
    }
    systems.push({ id: s.id, ...(s.name ? { name: s.name } : {}), ...(s.kind ? { kind: s.kind } : {}),
      ...(own.length ? { beams: own.map(b => b.id) } : {}) });
  }

  const connections = [];
  const pathOf = {};
  const photonElements = new Set();
  const paths = (d.paths || []).map(({ elements = [], branches = [], ...p }) => {
    const photon = photonSystems.has(p.system);
    for (const e of elements) { pathOf[e] ??= p.id; if (photon) photonElements.add(e); }
    for (const b of branches) {
      connections.push({ kind: 'branch', from: { path: p.id, component: b.at }, to: { path: b.to_path } });
    }
    return { ...p, ...(photon ? { medium: 'photon' } : {}), placements: elements };
  });

  const model = d.model || {};
  const datasets = d.datasets || [];
  const components = (d.elements || []).map((e) => {
    const c = { id: e.id, type: normaliseType(e.type || 'generic') };
    if (e.name && e.name !== e.id) c.name = e.name;
    if (e.capabilities) {
      c.capabilities = [...new Set(e.capabilities.flatMap(cap => (cap === 'beam_transport'
        ? [photonElements.has(e.id) ? 'photon_transport' : 'particle_transport'] : V1_CAPS[cap] || [cap])))].sort();
    }
    if (e.observes?.length) c.observes = e.observes;
    const nativeFormat = e.native?.source || (e.native?.type ? model.simulator : null);
    if (e.native && (e.native.source || e.native.type)) {
      c.native = { ...(nativeFormat ? { format: nativeFormat } : {}), ...(e.native.type ? { type: e.native.type } : {}), name: e.id };
    }
    fileElementValues(e, pathOf[e.id], model, datasets);
    return c;
  });

  return {
    schema_version: SCHEMA_V2, model, systems, beams, paths, connections, components,
    ...(d.observables?.length ? { observables: d.observables } : {}),
    datasets, provenance: { upgraded_from: SCHEMA_V1 },
  };
}

/** v1 kept some values on the element: file them in a dataset of its path. */
function fileElementValues(e, pathId, model, datasets) {
  const own = {};
  for (const k of ['s', 'geometry', 'physics', 'optics']) {
    const v = e[k];
    if (v != null && !(typeof v === 'object' && Object.keys(v).length === 0)) own[k] = v;
  }
  if (e.native?.parameters) {
    own.native = { ...(e.native.source ? { format: e.native.source } : {}),
      ...(e.native.type ? { type: e.native.type } : {}), parameters: e.native.parameters };
  }
  if (!pathId || Object.keys(own).length === 0) return;
  const id = model.dataset || datasets.find(x => x.path === pathId)?.id
    || `${model.id}@${model.version || 'source'}:${pathId}`;
  let ds = datasets.find(x => x.id === id);
  if (!ds) {
    ds = { id, name: `${model.name || model.id} (as imported)`, kind: 'design', path: pathId, values: {} };
    datasets.push(ds);
  }
  ds.values ??= {};
  ds.values[e.id] ??= own;
}

/**
 * The reference checks the editor relies on. This is not the whole ARGUS
 * validation (the hub does that on import); it refuses what would draw wrong.
 */
export function checkBeamModel(doc) {
  const errors = [];
  const warnings = [];
  const list = (k) => (Array.isArray(doc[k]) ? doc[k] : []);
  if (!doc.model?.id) errors.push('The model has no id.');
  for (const [what, key] of [['component', 'components'], ['definition', 'definitions'], ['path', 'paths'], ['dataset', 'datasets']]) {
    const seen = new Set();
    for (const { id } of list(key)) {
      if (!id) errors.push(`A ${what} has no id.`);
      else if (seen.has(id)) errors.push(`Two ${what}s have the id ${id}.`);
      seen.add(id);
    }
  }
  const components = new Set(list('components').map(c => c.id));
  const definitions = new Map(list('definitions').map(d => [d.id, d]));
  const paths = new Map(list('paths').map(p => [p.id, p]));
  for (const c of list('components')) {
    if (c.definition && !definitions.has(c.definition)) errors.push(`Component ${c.id} names unknown definition ${c.definition}.`);
    const type = c.type || definitions.get(c.definition)?.type;
    if (!type) errors.push(`Component ${c.id} has no type.`);
    else if (!KNOWN_TYPES.has(normaliseType(type))) warnings.push(`${c.id}: type "${type}" is not in the vocabulary; drawn as a generic element.`);
    for (const rel of ['mounted_on', 'contained_in']) {
      if (c[rel] === c.id) errors.push(`Component ${c.id} is ${rel} itself.`);
      else if (c[rel] && !components.has(c[rel])) errors.push(`Component ${c.id}: ${rel} names unknown component ${c[rel]}.`);
    }
  }
  const placed = new Map();
  for (const p of paths.values()) {
    const keys = new Set();
    for (const pl of p.placements || []) {
      const cid = placementComponent(pl);
      if (!components.has(cid)) errors.push(`Path ${p.id} places unknown component ${cid}.`);
      const key = placementKey(pl);
      if (keys.has(key)) errors.push(`Path ${p.id} places ${key} twice without a placement id.`);
      keys.add(key);
      keys.add(cid);
    }
    placed.set(p.id, keys);
    if (!p.placements?.length) warnings.push(`Path ${p.id} is empty.`);
  }
  for (const c of list('connections')) {
    for (const end of [c.from, c.to]) {
      if (!paths.has(end?.path)) errors.push(`A ${c.kind} connection names unknown path ${end?.path}.`);
      else if (end.component && !placed.get(end.path).has(end.component)) {
        errors.push(`A ${c.kind} connection names ${end.component}, which is not on path ${end.path}.`);
      }
    }
  }
  for (const d of list('datasets')) {
    if (d.path && !paths.has(d.path)) errors.push(`Dataset ${d.id} names unknown path ${d.path}.`);
  }
  return { errors, warnings };
}
